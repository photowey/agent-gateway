import http from 'node:http';
import https from 'node:https';
import { DEFAULT_TIMEOUT } from '../config/defaults';
import { stripHeaders } from './headers';

class UpstreamTimeoutError extends Error {}

function connectionError(err: unknown) {
  if (err instanceof UpstreamTimeoutError) return err.message;
  return 'Connection failed (' + ((err as NodeJS.ErrnoException | undefined)?.code || 'request error') + ')';
}

function createUpstreamClient(buildTargetUrl) {
  const agents = {
    'http:': new http.Agent({ keepAlive: true, maxFreeSockets: 8 }),
    'https:': new https.Agent({ keepAlive: true, maxFreeSockets: 8 }),
  };

  function forwardOnce(up, client, url, raw, signal) {
    return new Promise((resolve, reject) => {
      const target = buildTargetUrl(up, url);
      const mod = target.protocol === 'https:' ? https : http;
      const headers = stripHeaders(client.headers);
      delete headers['accept-encoding'];
      delete headers.cookie;
      delete headers['content-length'];
      headers.host = target.host;
      headers.authorization = 'Bearer ' + (up.api_key || '');
      if (raw.length) {
        headers['content-length'] = raw.length;
        headers['content-type'] ||= 'application/json';
      }

      const timeout = up.timeout_ms || DEFAULT_TIMEOUT;
      const req = mod.request(target, {
        method: client.method, headers, agent: agents[target.protocol], signal,
      });
      const expire = () => req.destroy(new UpstreamTimeoutError('Upstream timed out (' + timeout + 'ms)'));
      // Use a deadline before response headers to cover DNS and connection setup, then time socket inactivity.
      const timer = setTimeout(expire, timeout);
      req.once('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      req.once('response', res => {
        clearTimeout(timer);
        res.setTimeout(timeout, expire);
        resolve(res);
      });
      req.end(raw);
    });
  }

  function close() {
    for (const agent of Object.values(agents)) agent.destroy();
  }

  return { forwardOnce, close };
}

export { createUpstreamClient, connectionError };
