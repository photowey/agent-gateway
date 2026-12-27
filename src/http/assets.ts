import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { sendError } from './messages';

// Serve only bundled dashboard assets. The runtime directory contains private configuration.
const directory = path.join(__dirname, '../../public/assets');
const types = new Map([
  ['/assets/dashboard.css', 'text/css; charset=utf-8'],
  ['/assets/dashboard.mjs', 'text/javascript; charset=utf-8'],
  ['/assets/admin.css', 'text/css; charset=utf-8'],
  ['/assets/admin.mjs', 'text/javascript; charset=utf-8'],
  ['/assets/icons.svg', 'image/svg+xml'],
  ['/assets/logo.svg', 'image/svg+xml'],
  ['/assets/geist-latin.woff2', 'font/woff2'],
  ['/assets/Geist-LICENSE.txt', 'text/plain; charset=utf-8'],
  ['/assets/Tabler-LICENSE.txt', 'text/plain; charset=utf-8'],
]);

async function serveAsset(res, pathname) {
  const type = types.get(pathname);
  if (!type) return sendError(res, 404, 'Not Found');
  let data;
  try { data = await readFile(path.join(directory, path.basename(pathname))); }
  catch { return sendError(res, 404, 'Not Found'); }
  res.writeHead(200, {
    'content-type': type,
    'cache-control': 'no-cache',
    'content-length': data.length,
    'x-content-type-options': 'nosniff',
  });
  res.end(data);
}

export { serveAsset };
