import { sendError } from '../http/messages';
import { connectionError } from './client';
import { relayResponse, formatUsage } from './response';
import { candidatesFor, canRetry } from './routing';
import { captureUpstreamError } from './upstream-error';

function createProxyHandler({ store, client, logger, prepareBody }) {
  const { log } = logger;

  async function requestUpstream(up, req, url, body, signal) {
    const response = await client.forwardOnce(up, req, url, body.raw, signal);
    const rejected = response.statusCode === 400 || response.statusCode === 422;
    if (!rejected || body.raw === body.original) return response;

    // Retry a modified request with the original body at most once per upstream.
    log('[Compatibility] ' + up.name + ' HTTP ' + response.statusCode + ', retrying with the original request');
    captureUpstreamError(response, up, log, true);
    return client.forwardOnce(up, req, url, body.original, signal);
  }

  function recordSuccess(up, route, isFallback) {
    store.recordHealth(up);
    // Preserve routing changes the user made while the request was in flight.
    if (isFallback && store.current === route && store.save({ ...route, active: up.id })) {
      log('[Auto switch] Active upstream changed to ' + up.name);
    }
  }

  return async function handleProxy(req, res, url, raw) {
    const route = store.current;
    const candidates = candidatesFor(route);
    if (!candidates.length) {
      return sendError(res, 503, route.mode === 'manual'
        ? 'Select an enabled upstream in manual mode' : 'No upstream available. Add and enable an upstream first.');
    }

    const body = prepareBody(req, url, raw, route);
    const controller = new AbortController();
    const { signal } = controller;
    let upstreamInterrupted = false;
    // Watch for cancellation before the first byte and distinguish client disconnects from upstream failures.
    res.once('close', () => {
      if (!res.writableFinished && !upstreamInterrupted) {
        controller.abort();
        log('[Client disconnected] Upstream request canceled');
      }
    });

    let lastError = 'No upstream available';
    const available = up => canRetry(store.current, up);
    for (const [idx, up] of candidates.entries()) {
      if (signal.aborted || res.destroyed) return;
      if (idx > 0 && !available(up)) continue;
      const start = Date.now();
      log('[Forwarded] ' + up.name + (idx ? ' [Failover #' + idx + ']' : '') + ' | ' + body.summary);

      let upRes;
      try {
        upRes = await requestUpstream(up, req, url, body, signal);
      } catch (err) {
        if (signal.aborted || res.destroyed) return;
        lastError = connectionError(err);
        store.recordHealth(up, lastError);
        continue;
      }

      const status = upRes.statusCode;
      const firstByte = Date.now() - start;
      if (status >= 500) {
        lastError = 'HTTP ' + status;
        store.recordHealth(up, lastError);
        // Forward the last upstream's HTTP error body to the caller.
        if (candidates.slice(idx + 1).some(available)) {
          captureUpstreamError(upRes, up, log, true);
          continue;
        }
      }
      if (status >= 400) captureUpstreamError(upRes, up, log);

      let usage;
      upRes.once('error', () => { upstreamInterrupted = true; });
      try {
        usage = await relayResponse(upRes, res);
      } catch (err) {
        // Once relaying starts, avoid replaying the request or appending a JSON error to the SSE stream.
        if (!signal.aborted && status < 500) {
          store.recordHealth(up, 'Upstream interrupted (' + ((err as NodeJS.ErrnoException).code || 'response error') + ')');
        }
        if (!res.destroyed) res.destroy();
        return;
      }
      log('[Completed] ' + up.name + ' ' + status + ' first_byte=' + firstByte + 'ms total=' + (Date.now() - start) + 'ms' + formatUsage(usage));
      if (usage.failed && status < 500) store.recordHealth(up, 'SSE stream returned a failure event');
      else if (status >= 200 && status < 300) recordSuccess(up, route, idx > 0);
      return;
    }
    sendError(res, 502, (route.mode === 'manual' ? 'The active upstream is unavailable in manual mode' : 'Upstream unavailable') + ': ' + lastError);
  };
}

export { createProxyHandler };
