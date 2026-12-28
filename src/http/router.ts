import { readFile } from 'node:fs/promises';
import { readBody, sendJson, sendError, sendManagementError } from './messages';
import { serveAsset } from './assets';

const HOST = '127.0.0.1';
const API_LIMIT = 1024 * 1024;
const PROXY_LIMIT = 50 * 1024 * 1024;

function isLocalManagementRequest(req) {
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return false;
  return !req.headers.origin || req.headers.origin === 'http://' + host;
}

async function serveIndex(res, indexPath) {
  let page;
  try { page = await readFile(indexPath); }
  catch { return sendError(res, 404, 'index.html was not found. The proxy is still available.'); }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
  });
  res.end(page);
}

function createRouter({ indexPath, loginPath, adapter, auth, handleApi, handleProxy, logger }) {
  async function dispatch(req, res) {
    let url;
    try { url = new URL(req.url, 'http://' + HOST); } catch { return sendError(res, 400, 'Invalid URL'); }
    if (req.method === 'GET' && url.pathname === '/healthz') {
      return sendJson(res, 200, { service: adapter.healthService });
    }
    const index = req.method === 'GET' && ['/', '/index.html'].includes(url.pathname);
    const asset = req.method === 'GET' && url.pathname.startsWith('/assets/');
    const api = url.pathname.startsWith('/api/');
    if ((index || asset || api) && !isLocalManagementRequest(req)) return sendManagementError(res, 403, 'localAccessOnly');
    if (asset) return serveAsset(res, url.pathname);
    if (index) return serveIndex(res, auth.authenticated(req) ? indexPath : loginPath);
    if (!api && !adapter.matchesProxyPath(url.pathname)) return sendError(res, 404, 'Not Found');

    const authRoute = api && url.pathname.startsWith('/api/auth/');
    const publicAuth = (req.method === 'GET' && url.pathname === '/api/auth/session') ||
      (req.method === 'POST' && url.pathname === '/api/auth/login');
    if (api && !publicAuth && !auth.authenticated(req)) return sendManagementError(res, 401, 'authenticationRequired');

    const raw = await readBody(req, authRoute ? 4096 : api ? API_LIMIT : PROXY_LIMIT);
    if (raw === null) {
      res.setHeader('connection', 'close');
      req.resume();
      if (api) return sendManagementError(res, 413, 'bodyTooLarge');
      return sendError(res, 413, 'Request body is too large');
    }
    if (res.destroyed) return;
    if (authRoute) return auth.handle(req, res, url.pathname, raw);
    return api ? handleApi(req, res, url, raw) : handleProxy(req, res, url, raw);
  }

  return function handleRequest(req, res) {
    dispatch(req, res).catch(err => {
      if (res.destroyed) return;
      logger.log('[Request failed] ' + (err.code || err.name));
      if (res.headersSent) res.destroy();
      else if (req.url?.startsWith('/api/')) sendManagementError(res, 500, 'requestProcessingFailed');
      else sendError(res, 500, 'The gateway could not process the request');
    });
  };
}

export { createRouter, HOST };
