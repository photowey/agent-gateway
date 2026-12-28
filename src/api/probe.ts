import http from 'node:http';
import { connectionError } from '../proxy/client';
import { captureUpstreamError } from '../proxy/upstream-error';

class ProbeResponseTooLargeError extends Error {}

async function probeUpstream(client, up, { pathname, body }, signal, log) {
  const raw = Buffer.from(JSON.stringify(body));
  const start = Date.now();
  const request = { method: 'POST', headers: { 'content-type': 'application/json' } };
  let status = 0;
  let detail = '';
  try {
    const url = { pathname };
    const response = await client.forwardOnce(up, request, url, raw, signal);
    status = response.statusCode;
    if (status >= 400) captureUpstreamError(response, up, log);
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 100000) throw new ProbeResponseTooLargeError('Test response is too large');
    }
    if (status < 200 || status >= 300) detail = 'HTTP ' + status + ' ' + (http.STATUS_CODES[status] || '');
  } catch (err) {
    if (signal.aborted) return;
    detail = err instanceof ProbeResponseTooLargeError ? err.message : connectionError(err);
  }
  return { ok: !detail, name: up.name, status, latency_ms: Date.now() - start, detail: detail || 'Connection successful' };
}

export { probeUpstream };
