import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatManagementError, type ManagementErrorCode } from '../i18n/management';

async function readBody(req: IncomingMessage, limit: number) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function sendJson(res: ServerResponse, code: number, obj: unknown) {
  if (res.destroyed || res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendError(res: ServerResponse, code: number, message: string) {
  sendJson(res, code, { error: { message } });
}

function sendManagementError(res: ServerResponse, status: number, code: ManagementErrorCode, field?: string) {
  sendJson(res, status, { error: { message: formatManagementError(code, 'zh-CN', field), code, field } });
}

export { readBody, sendJson, sendError, sendManagementError };
