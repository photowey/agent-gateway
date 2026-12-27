import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import writeFile from '../../scripts/write-file';
import { sendManagementError, sendJson } from './messages';

type Credentials = { salt: string; hash: string };
type Session = { salt: string | undefined; expires: number };

function derive(password: string, salt: string, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, length, (err, hash) => {
    if (err) reject(err);
    else resolve(hash);
  }));
}
const SESSION_SECONDS = 12 * 60 * 60;
const MAX_SESSIONS = 32;
const ATTEMPT_WINDOW = 60_000;

function cookieName(req: IncomingMessage) {
  // Browser cookies are shared across ports on the same host.
  return 'agent_gateway_session_' + req.socket.localPort;
}

function tokenFrom(req: IncomingMessage) {
  const prefix = cookieName(req) + '=';
  return req.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length) || '';
}

function setCookie(req: IncomingMessage, res: ServerResponse, token: string, maxAge: number) {
  res.setHeader('Set-Cookie', cookieName(req) + '=' + token +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge);
}

function parseBody(raw: Buffer) {
  try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
}

function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 256;
}

function createWebAuth(home: string) {
  const file = path.join(home, 'web-auth.json');
  const sessions = new Map<string, Session>();
  let attempts: number[] = [];

  function readCredentials(): Credentials | null {
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!record || !/^[\da-f]{32}$/.test(record.salt) || !/^[\da-f]{128}$/.test(record.hash)) {
        throw new Error('Invalid web credentials');
      }
      return record;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error('Cannot read web credentials', { cause: err });
    }
  }

  async function matches(password: string, record: Credentials | null) {
    if (!record) return password === 'admin';
    const expected = Buffer.from(record.hash, 'hex');
    return timingSafeEqual(await derive(password, record.salt, expected.length), expected);
  }

  function authenticated(req: IncomingMessage) {
    const token = tokenFrom(req);
    const session = sessions.get(token);
    if (!session) return false;
    if (session.expires > Date.now() && session.salt === readCredentials()?.salt) return true;
    sessions.delete(token);
    return false;
  }

  async function login(req, res, body) {
    if (typeof body?.username !== 'string' || !validPassword(body.password)) {
      return sendManagementError(res, 400, 'credentialsRequired');
    }
    const now = Date.now();
    attempts = attempts.filter(attempt => now - attempt < ATTEMPT_WINDOW);
    if (attempts.length >= 10) return sendManagementError(res, 429, 'loginRateLimited');
    attempts.push(now);
    const record = readCredentials();
    if (body.username !== 'admin' || !await matches(body.password, record) ||
        record?.salt !== readCredentials()?.salt) {
      return sendManagementError(res, 401, 'invalidCredentials');
    }
    if (res.destroyed) return;
    attempts = [];
    sessions.delete(tokenFrom(req));
    const oldest = sessions.keys().next().value;
    if (sessions.size >= MAX_SESSIONS && oldest) sessions.delete(oldest);
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, { salt: record?.salt, expires: now + SESSION_SECONDS * 1000 });
    setCookie(req, res, token, SESSION_SECONDS);
    sendJson(res, 200, { ok: true });
  }

  async function changePassword(req, res, body) {
    const { currentPassword, newPassword } = body || {};
    if (!validPassword(currentPassword) || !validPassword(newPassword) || newPassword.length < 8) {
      return sendManagementError(res, 400, 'invalidPasswordChange');
    }
    const record = readCredentials();
    if (!await matches(currentPassword, record)) return sendManagementError(res, 403, 'invalidCurrentPassword');
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(newPassword, salt, 64)).toString('hex');
    if (res.destroyed) return;
    if (record?.salt !== readCredentials()?.salt || !authenticated(req)) {
      return sendManagementError(res, 401, 'sessionExpired');
    }
    writeFile(file, JSON.stringify({ salt, hash }) + '\n');
    sessions.clear();
    setCookie(req, res, '', 0);
    sendJson(res, 200, { ok: true });
  }

  function handle(req, res, pathname, raw) {
    const route = req.method + ' ' + pathname;
    switch (route) {
      case 'GET /api/auth/session':
        return sendJson(res, 200, { authenticated: authenticated(req), defaultCredentials: !readCredentials() });
      case 'POST /api/auth/login':
        return login(req, res, parseBody(raw));
      case 'PUT /api/auth/password':
        return changePassword(req, res, parseBody(raw));
      case 'POST /api/auth/logout':
        sessions.delete(tokenFrom(req));
        setCookie(req, res, '', 0);
        return sendJson(res, 200, { ok: true });
      default:
        return sendManagementError(res, 404, 'unknownApi');
    }
  }

  return { authenticated, handle };
}

export { createWebAuth };
