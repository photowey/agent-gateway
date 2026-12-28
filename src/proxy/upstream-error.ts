import type { IncomingMessage } from 'node:http';
import type { Upstream } from '../config/types';

const MAX_ERROR_BYTES = 64 * 1024;
const DISCARD_DEADLINE_MS = 1000;

function redact(text: string, apiKey?: string) {
  const safe = apiKey ? text.replaceAll(apiKey, '[redacted]') : text;
  return safe
    .replace(/("(?:authorization|api[_-]?key|password|access[_-]?token|refresh[_-]?token|secret|token)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[redacted]"')
    .replace(/\bBearer[ \t]+[^\s",;]+/gi, 'Bearer [redacted]');
}

function captureUpstreamError(
  response: IncomingMessage,
  upstream: Upstream,
  log: (line: string, maxLength?: number) => void,
  discard = false,
) {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  let reported = false;
  let deadline: NodeJS.Timeout | undefined;

  function report() {
    if (reported) return;
    reported = true;
    clearTimeout(deadline);
    const body = response.headers['content-encoding'] ? '' : Buffer.concat(chunks).toString('utf8').trim();
    const suffix = truncated || !response.complete ? ' (error response was not read in full)' : '';
    const detail = body ? ' ' + redact(body, upstream.api_key) : ' (no response body to display)';
    log('[Upstream error] ' + upstream.name + ' HTTP ' + response.statusCode + detail + suffix, MAX_ERROR_BYTES + 1024);
  }

  response.once('end', report);
  response.once('close', report);
  response.once('error', report);
  response.on('data', (chunk: Buffer) => {
    const remaining = MAX_ERROR_BYTES - size;
    if (remaining > 0) {
      const captured = chunk.subarray(0, remaining);
      chunks.push(captured);
      size += captured.length;
    }
    if (chunk.length > remaining) {
      truncated = true;
      if (discard) response.destroy();
    }
  });
  if (discard) deadline = setTimeout(() => response.destroy(), DISCARD_DEADLINE_MS).unref();
}

export { captureUpstreamError };
