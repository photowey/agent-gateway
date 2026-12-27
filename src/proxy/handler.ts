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
    log('[兼容性] ' + up.name + ' HTTP ' + response.statusCode + '，使用原始请求重试');
    captureUpstreamError(response, up, log, true);
    return client.forwardOnce(up, req, url, body.original, signal);
  }

  function recordSuccess(up, route, isFallback) {
    store.recordHealth(up);
    // Preserve routing changes the user made while the request was in flight.
    if (isFallback && store.current === route && store.save({ ...route, active: up.id })) {
      log('[自动切换] 活跃上游切换为 ' + up.name);
    }
  }

  return async function handleProxy(req, res, url, raw) {
    const route = store.current;
    const candidates = candidatesFor(route);
    if (!candidates.length) {
      return sendError(res, 503, route.mode === 'manual'
        ? '手动模式下请先选择一个已启用的中转站' : '没有可用上游，请先添加并启用中转站');
    }

    const body = prepareBody(req, url, raw, route);
    const controller = new AbortController();
    const { signal } = controller;
    let upstreamInterrupted = false;
    // Watch for cancellation before the first byte and distinguish client disconnects from upstream failures.
    res.once('close', () => {
      if (!res.writableFinished && !upstreamInterrupted) {
        controller.abort();
        log('[客户端断开] 已取消上游请求');
      }
    });

    let lastError = '没有可用上游';
    const available = up => canRetry(store.current, up);
    for (const [idx, up] of candidates.entries()) {
      if (signal.aborted || res.destroyed) return;
      if (idx > 0 && !available(up)) continue;
      const start = Date.now();
      log('[转发] ' + up.name + (idx ? ' [故障转移 #' + idx + ']' : '') + ' | ' + body.summary);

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
          store.recordHealth(up, '上游中断 (' + ((err as NodeJS.ErrnoException).code || '响应异常') + ')');
        }
        if (!res.destroyed) res.destroy();
        return;
      }
      log('[完成] ' + up.name + ' ' + status + ' 首包=' + firstByte + 'ms 总计=' + (Date.now() - start) + 'ms' + formatUsage(usage));
      if (usage.failed && status < 500) store.recordHealth(up, 'SSE 返回失败事件');
      else if (status >= 200 && status < 300) recordSuccess(up, route, idx > 0);
      return;
    }
    sendError(res, 502, (route.mode === 'manual' ? '手动模式，当前上游不可用' : '上游不可用') + '，' + lastError);
  };
}

export { createProxyHandler };
