import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createGateway, HOST } from '../src/app';
import { databaseRow } from '../test-support/database';

async function listen(servers: ReturnType<typeof createGateway>[], home: string) {
  const server = createGateway({ home });
  servers.push(server);
  server.listen(0, HOST);
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return 'http://' + HOST + ':' + address.port;
}

function send(base: string, endpoint: string, body: object, cookie?: string, method = 'POST') {
  return fetch(base + endpoint, {
    method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

test('Web login protects management and password changes revoke sessions', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-gateway-auth-'));
  const servers: ReturnType<typeof createGateway>[] = [];
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const base = await listen(servers, home);
  assert.match(await (await fetch(base)).text(), /id="login-root"/);
  assert.equal((await fetch(base + '/api/config')).status, 401);
  assert.equal((await fetch(base + '/api/agents')).status, 401);
  assert.equal((await fetch(base + '/api/stats')).status, 401);
  assert.equal((await send(base, '/api/settings', { mode: 'manual' })).status, 401);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.equal((await fetch(base + '/v1/models')).status, 503);
  assert.deepEqual(await (await fetch(base + '/api/auth/session')).json(), {
    authenticated: false, defaultCredentials: true,
  });
  const rejectedLogin = await send(base, '/api/auth/login', { username: 'admin', password: 'wrong' });
  assert.equal(rejectedLogin.status, 401);
  assert.deepEqual(await rejectedLogin.json(), {
    error: { code: 'invalidCredentials', message: '用户名或密码不正确' },
  });
  const login = await send(base, '/api/auth/login', { username: 'admin', password: 'admin' });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie');
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(';')[0];
  const headers = { cookie };
  assert.equal((await fetch(base + '/api/config', { headers })).status, 200);
  const agents = await fetch(base + '/api/agents', { headers });
  assert.equal(agents.status, 200);
  assert.deepEqual(await agents.json(), {
    current: 'codex',
    agents: [{ id: 'codex', name: 'Codex', dashboard: '/' }],
  });
  assert.match(await (await fetch(base, { headers })).text(), /id="stationTable"/);
  const rejectedSetting = await send(base, '/api/settings', { auto_failover: 1 }, cookie);
  assert.equal(rejectedSetting.status, 400);
  assert.deepEqual(await rejectedSetting.json(), {
    error: { code: 'expectedBoolean', field: 'auto_failover', message: 'auto_failover 必须是布尔值' },
  });
  const savedKey = await send(base, '/api/upstreams', {
    name: 'Test upstream', base_url: 'https://example.test/v1', api_key: 'fixture-key',
  }, cookie);
  assert.equal(savedKey.status, 200);
  assert.doesNotMatch(await savedKey.text(), /fixture-key/);
  assert.equal((await send(base, '/api/auth/password', {
    currentPassword: 'wrong', newPassword: 'new-gateway-password',
  }, cookie, 'PUT')).status, 403);
  assert.equal((await send(base, '/api/auth/password', {
    currentPassword: 'admin', newPassword: 'new-gateway-password',
  }, cookie, 'PUT')).status, 200);
  assert.equal((await fetch(base + '/api/config', { headers })).status, 401);
  assert.equal((await fetch(base + '/api/auth/session').then(res => res.json())).defaultCredentials, false);
  const file = path.join(home, 'app.db');
  assert.equal(databaseRow(file, 'SELECT uses_default_password FROM web_credentials')?.uses_default_password, 0);
  assert.doesNotMatch(fs.readFileSync(file).toString('latin1'), /new-gateway-password/);
  assert.equal(fs.existsSync(path.join(home, 'web-auth.json')), false);

  const reopened = await listen(servers, home);
  assert.equal((await send(reopened, '/api/auth/login', { username: 'admin', password: 'admin' })).status, 401);
  const changedLogin = await send(reopened, '/api/auth/login', { username: 'admin', password: 'new-gateway-password' });
  assert.equal(changedLogin.status, 200);
  const changedHeader = changedLogin.headers.get('set-cookie');
  assert.ok(changedHeader);
  const changedCookie = changedHeader.split(';')[0];
  assert.equal((await send(reopened, '/api/auth/logout', {}, changedCookie)).status, 200);
  assert.equal((await fetch(reopened + '/api/config', { headers: { cookie: changedCookie } })).status, 401);
});

test('The agent selection accepts Codex and rejects unsupported agents', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-gateway-adapter-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const server = createGateway({ home, agent: 'codex' });
  assert.throws(() => createGateway({ home, agent: 'other' }), /Unsupported agent/);
  await new Promise<void>(resolve => server.close(() => resolve()));
});
