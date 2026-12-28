import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { login } from '../test-support/session';
import { databaseRow } from '../test-support/database';
import type { Upstream } from '../src/config/types';
import { summarizeRequests } from '../src/api/stats';

const HOST = '127.0.0.1';
const SERVER = path.resolve(__dirname, '../src/server.js');
const json = data => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
type UpstreamCall = { id: string; url: string; headers: http.IncomingHttpHeaders; body: Buffer };

async function waitFor(check) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail('Timed out waiting for the gateway state to change');
}

// Isolate tests from user upstreams and keys with a separate process, an assigned port, and temporary configuration.
async function gateway(t, handlers, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-gateway-'));
  const legacyFile = path.join(dir, 'config.json');
  const file = path.join(dir, 'app.db');
  const calls: UpstreamCall[] = [];
  const upstreams: Upstream[] = [];
  const servers: http.Server[] = [];
  let child;
  t.after(async () => {
    if (child && child.exitCode == null && child.signalCode == null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const [i, handle] of handlers.entries()) {
    const id = 'u' + i;
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const call = { id, url: req.url || '/', headers: req.headers, body: Buffer.concat(chunks) };
      calls.push(call);
      handle(req, res, call);
    });
    servers.push(server);
    server.listen(0, HOST);
    await once(server, 'listening');
    const local = server.address();
    assert.ok(local && typeof local !== 'string');
    upstreams.push({
      id, name: id, base_url: 'http://' + HOST + ':' + local.port + '/v1',
      api_key: 'local-test-token-' + i, enabled: true, timeout_ms: 1500,
      fail_count: 0, last_error: null, last_error_at: null,
    });
  }
  fs.writeFileSync(legacyFile, JSON.stringify({
    active: 'u0', mode: 'auto', auto_failover: true,
    inject_cache_key: true, inject_breakpoint: false, upstreams, ...settings,
  }));
  child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, AGENT_GATEWAY_CODEX_PORT: '0',
      AGENT_GATEWAY_HOME: dir, AGENT_GATEWAY_CODEX_HOME: dir, AGENT_GATEWAY_CODEX_CONFIG: legacyFile,
      AGENT_GATEWAY_CODEX_DB: file,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const address = () => output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  await waitFor(() => {
    if (child.exitCode !== null) assert.fail(output);
    return address();
  });
  const base = address();
  assert.ok(base);
  const session = await login(base);
  const request = (url: string, opts?: RequestInit) => fetch(base + url, {
    signal: AbortSignal.timeout(4000), ...opts,
    headers: { ...(url.startsWith('/api/') ? session : {}), ...opts?.headers },
  });
  const config = async () => (await request('/api/config')).json();
  return { calls, request, config, file, upstreams };
}

const ok = (_, res) => res.end('ok');
const down = (_, res) => res.writeHead(503).end('unavailable');
const disconnect = (_, res) => res.destroy();

test('After a 5xx, the successful fallback becomes the persisted active upstream', async t => {
  const g = await gateway(t, [down, ok]);
  const res = await g.request('/v1/responses', json({ input: 'hi' }));
  assert.equal(await res.text(), 'ok');
  assert.deepEqual(g.calls.map(c => c.id), ['u0', 'u1']);
  const cfg = await g.config();
  assert.equal(cfg.active, 'u1');
  assert.equal(cfg.upstreams[0].fail_count, 1);
  assert.equal(databaseRow(g.file, 'SELECT active_upstream_id FROM gateway_settings')?.active_upstream_id, 'u1');
  assert.equal(g.calls[1].headers.authorization, 'Bearer local-test-token-1');
});

test('Upstream error logs retain long response details and redact credentials during failover', async t => {
  const message = 'started ' + 'z'.repeat(4000) + ' completion marker';
  const detail = JSON.stringify({
    error: { message, api_key: 'local-test-token-0', authorization: 'Bearer other-secret' },
  });
  const g = await gateway(t, [(_, res) => res.writeHead(503).end(detail), ok]);
  assert.equal(await (await g.request('/v1/models')).text(), 'ok');
  let result = '';
  await waitFor(async () => {
    result = await (await g.request('/api/logs')).text();
    return result.includes('completion marker');
  });
  assert.ok(result.includes(message));
  assert.doesNotMatch(result, /local-test-token-0|other-secret/);
});

test('Log retention defaults to 1000 and can be changed from the management API', async t => {
  const g = await gateway(t, [ok]);
  assert.equal((await g.config()).log_limit, 1000);
  assert.equal((await g.request('/api/settings', json({ log_limit: 3 }))).status, 200);
  assert.equal((await g.request('/api/settings', json({ log_limit: 0 }))).status, 400);
  assert.equal(databaseRow(g.file, 'SELECT log_limit FROM gateway_settings')?.log_limit, 3);
  for (let i = 0; i < 5; i++) assert.equal((await g.request('/v1/models')).status, 200);
  const logs = await (await g.request('/api/logs?n=1000')).json();
  assert.equal(logs.length, 3);
  assert.match(logs.at(-1).msg, /\[Completed\]/);
  const logsFolder = path.join(path.dirname(g.file), 'logs');
  assert.ok(fs.existsSync(path.join(logsFolder, 'gateway.log.1')));
  const active = fs.readFileSync(path.join(logsFolder, 'gateway.log'), 'utf8');
  assert.ok(active.trim().split('\n').length <= 3);
});

test('Overview reports finalized HTTP responses without counting failover attempts', async t => {
  const g = await gateway(t, [down, (_, res, call) => {
    if (call.url.includes('error')) return res.writeHead(429).end('limited');
    res.end('ok');
  }]);
  const requestStats = async (range = '24h') => {
    const response = await g.request('/api/stats?range=' + range);
    assert.equal(response.status, 200);
    return response.json();
  };
  const empty = await requestStats();
  assert.equal(empty.total, 0);
  assert.equal(empty.averageFirstByteMs, null);
  assert.equal(empty.buckets.length, 24);
  assert.equal((await g.request('/v1/models')).status, 200);
  assert.equal((await g.request('/v1/models?error')).status, 429);
  let stats = empty;
  await waitFor(async () => {
    stats = await requestStats('1h');
    return stats.total === 2;
  });
  assert.equal(stats.successful, 1);
  assert.equal(stats.httpErrors, 1);
  assert.ok(stats.averageFirstByteMs >= 0);
  assert.ok(stats.averageDurationMs >= stats.averageFirstByteMs);
  assert.equal(stats.buckets.length, 12);
  assert.equal(stats.buckets.reduce((sum, bucket) => sum + bucket.total, 0), 2);
  assert.equal(stats.buckets.reduce((sum, bucket) => sum + bucket.httpErrors, 0), 1);
  assert.deepEqual(stats.topUpstreams, [{ name: 'u1', total: 2 }]);

  assert.equal((await g.request('/api/settings', json({ log_limit: 1 }))).status, 200);
  assert.equal((await requestStats()).total, 0);
});

test('Request statistics cover both log formats and distinguish time ranges, redirects, and non-completion lines', () => {
  const now = new Date('2026-12-28T12:00:15').getTime();
  const entries = [
    { time: '2026-12-27 11:30:00', msg: '[完成] Primary 200 首包=50ms 总计=80ms' },
    { time: '2026-12-28 10:05:00', msg: '[完成] Primary 503 首包=150ms 总计=250ms' },
    { time: '2026-12-28 11:12:00', msg: '[Completed] Backup 307 first_byte=10ms total=15ms' },
    { time: '2026-12-28 12:00:15', msg: '[Completed] Primary 204 first_byte=50ms total=55ms | input:70 cached:30 output:1' },
    { time: '2026-12-28 12:00:15', msg: '[转发] Backup | local test' },
    { time: '2026-12-28 12:05:00', msg: '[Completed] Backup 500 first_byte=4ms total=8ms' },
  ];
  const hourly = summarizeRequests(entries, '1h', now);
  const daily = summarizeRequests(entries, '24h', now);
  assert.equal(hourly.total, 2);
  assert.equal(hourly.successful, 1);
  assert.equal(hourly.httpErrors, 0);
  assert.equal(hourly.averageFirstByteMs, 30);
  assert.equal(hourly.averageDurationMs, 35);
  assert.equal(hourly.buckets.at(-1)?.total, 1);
  assert.equal(daily.total, 3);
  assert.equal(daily.httpErrors, 1);
  assert.deepEqual(daily.topUpstreams, [{ name: 'Primary', total: 2 }, { name: 'Backup', total: 1 }]);
});

for (const settings of [{ mode: 'manual' }, { auto_failover: false }]) {
  test('Only the active upstream receives requests when failover is off ' + JSON.stringify(settings), async t => {
    const g = await gateway(t, [disconnect, ok], settings);
    const res = await g.request('/v1/models');
    assert.equal(res.status, 502);
    assert.deepEqual(g.calls.map(c => c.id), ['u0']);
  });
}

test('Proxying preserves query parameters and binary bodies without writing configuration', async t => {
  const g = await gateway(t, [ok]);
  const before = fs.readFileSync(g.file);
  const data = Buffer.from([0xff, 0x00, 0x80, 0x01]);
  const res = await g.request('/v1/files?x=a%2Fb&x=2', { method: 'POST', body: data });
  assert.equal(await res.text(), 'ok');
  assert.equal(g.calls[0].url, '/v1/files?x=a%2Fb&x=2');
  assert.deepEqual(g.calls[0].body, data);
  assert.deepEqual(fs.readFileSync(g.file), before);
});

test('A rejected injected cache key triggers one retry with the original request body', async t => {
  const g = await gateway(t, [(_, res, call) => {
    if (JSON.parse(call.body).prompt_cache_key) res.writeHead(422).end('unsupported');
    else res.end('ok');
  }]);
  const body = '{ "model":"test", "input":"foo" }';
  const res = await g.request('/responses', { method: 'POST', body, headers: json({}).headers });
  assert.equal(await res.text(), 'ok');
  assert.equal(g.calls.length, 2);
  assert.equal(g.calls[1].body.toString(), body);
});

test('Breakpoint injection changes only user messages and the retry preserves the client cache key', async t => {
  const g = await gateway(t, [(_, res, call) => {
    if (call.body.includes('prompt_cache_breakpoint')) res.writeHead(400).end('unsupported');
    else res.end('ok');
  }], { inject_breakpoint: true });
  const body = {
    model: 'gpt-5.6', prompt_cache_key: 'client-key',
    input: ['system', 'user'].map(role => ({ role, type: 'message', content: [{ type: 'input_text', text: role }] })),
  };
  const res = await g.request('/v1/responses', json(body));
  assert.equal(await res.text(), 'ok');
  const { input } = JSON.parse(g.calls[0].body.toString('utf8'));
  assert.equal(input[0].content[0].prompt_cache_breakpoint, undefined);
  assert.deepEqual(input[1].content[0].prompt_cache_breakpoint, { mode: 'explicit' });
  assert.deepEqual(JSON.parse(g.calls[1].body.toString('utf8')), body);
});

test('Successful requests leave configuration unchanged and omit raw instructions and cache keys from logs', async t => {
  const g = await gateway(t, [ok]);
  const before = fs.statSync(g.file);
  const body = { model: 'test', instructions: 'private-instructions', prompt_cache_key: 'private-key' };
  await (await g.request('/v1/responses', json(body))).text();
  const after = fs.statSync(g.file);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.ino, before.ino);
  const logs = await (await g.request('/api/logs')).text();
  assert.doesNotMatch(logs, /private-instructions|private-key|local-test-token/);
});

test('When every upstream returns 5xx, the last response is relayed and the active upstream stays the same', async t => {
  const g = await gateway(t, [down, (_, res) => res.writeHead(502, { 'retry-after': '5' }).end('last')]);
  const res = await g.request('/v1/models');
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('retry-after'), '5');
  assert.equal(await res.text(), 'last');
  const cfg = await g.config();
  assert.equal(cfg.active, 'u0');
  assert.deepEqual(cfg.upstreams.map(u => u.fail_count), [1, 1]);
});

test('A 4xx without injection triggers no retry and a fallback 4xx stays inactive', async t => {
  const g = await gateway(t, [down, (_, res) => res.writeHead(400).end('invalid'), ok]);
  const body = { input: 'text', prompt_cache_key: 'own' };
  const res = await g.request('/responses', json(body));
  assert.equal(res.status, 400);
  assert.equal(await res.text(), 'invalid');
  assert.deepEqual(g.calls.map(c => c.id), ['u0', 'u1']);
  assert.equal((await g.config()).active, 'u0');
});

test('Failover continues after a rejected compatibility retry, with at most one retry per upstream', async t => {
  const rejectKey = (_, res, call) => {
    if (JSON.parse(call.body).prompt_cache_key) res.writeHead(400).end();
    else if (call.id === 'u0') res.destroy();
    else res.end('ok');
  };
  const g = await gateway(t, [rejectKey, rejectKey]);
  assert.equal(await (await g.request('/v1/responses', json({ model: 'test' }))).text(), 'ok');
  assert.deepEqual(g.calls.map(c => c.id), ['u0', 'u0', 'u1', 'u1']);
  assert.equal((await g.config()).active, 'u1');
});

test('Other request paths, JSON primitives, and non-JSON bodies are forwarded unchanged', async t => {
  const g = await gateway(t, [ok], { inject_breakpoint: true });
  for (const [url, body] of [
    ['/v1/responses/compact', '{ "model": "gpt-5.6" }'],
    ['/v1/files', '{"input": "x"}'], ['/responses', 'null'], ['/responses', 'false'],
    ['/responses', 'not-json'], ['/responses', '[1, 2, 3]'],
  ]) {
    const res = await g.request(url, { method: 'POST', body, headers: json({}).headers });
    assert.equal(await res.text(), 'ok');
    assert.equal(g.calls.at(-1)?.body.toString(), body);
  }
});

test('A first-byte timeout closes the upstream connection and triggers failover', async t => {
  let closed = false;
  const g = await gateway(t, [(_, res) => res.once('close', () => { closed = true; }), ok]);
  await g.request('/api/upstreams/u0', { ...json({ timeout_ms: 60 }), method: 'PUT' });
  assert.equal(await (await g.request('/responses')).text(), 'ok');
  await waitFor(() => closed);
  const config = await g.config();
  assert.equal(config.active, 'u1');
  assert.equal(config.upstreams[0].last_error, 'Upstream timed out (60ms)');
});

test('Canceling before the first byte stops forwarding without recording an upstream failure', async t => {
  let closed = false;
  const g = await gateway(t, [(_, res) => res.once('close', () => { closed = true; }), ok]);
  const controller = new AbortController();
  const pending = g.request('/v1/models', { signal: controller.signal });
  await waitFor(() => g.calls.length === 1);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await waitFor(() => closed);
  assert.equal(g.calls.length, 1);
  const cfg = await g.config();
  assert.equal(cfg.upstreams[0].fail_count, 0);
  assert.equal(cfg.active, 'u0');
});

test('SSE streams immediately, counts tokens across chunks, and preserves a manual switch', async t => {
  let finish;
  const first = 'event: response.created\ndata: {"usage":{"input_tokens":0}}\n\n';
  const rest = 'event: response.completed\ndata: {"usage":{"input_tokens":456,"cached_tokens":123,"output_tokens":7}}\n\n';
  const g = await gateway(t, [down, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(first);
    finish = () => {
      res.write(rest.slice(0, rest.indexOf('tokens":123')));
      setTimeout(() => res.end(rest.slice(rest.indexOf('tokens":123'))), 15);
    };
  }, ok]);
  const response = await g.request('/v1/responses', json({ stream: true }));
  assert.ok(response.body);
  const reader = response.body.getReader();
  const { value } = await reader.read();
  assert.ok(value);
  assert.equal(Buffer.from(value).toString(), first);
  assert.equal((await g.config()).active, 'u0');
  assert.equal((await g.request('/api/upstreams/u2/activate', json({}))).status, 200);
  finish();
  let remaining = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    remaining += Buffer.from(chunk.value).toString();
  }
  assert.equal(remaining, rest);
  assert.equal((await g.config()).active, 'u2');
  assert.match(await (await g.request('/api/logs')).text(), /input:456 cached:123 output:7/);
});

test('An interrupted SSE stream is not replayed or promoted', async t => {
  const g = await gateway(t, [down, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: partial\n\n');
    setTimeout(() => res.destroy(), 40);
  }, ok]);
  const res = await g.request('/v1/responses', json({ stream: true }));
  await assert.rejects(res.text());
  assert.deepEqual(g.calls.map(c => c.id), ['u0', 'u1']);
  const cfg = await g.config();
  assert.equal(cfg.active, 'u0');
  assert.equal(cfg.upstreams[1].fail_count, 1);
});

test('An explicit SSE failure event records an upstream failure', async t => {
  const g = await gateway(t, [down, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('event: response.failed\ndata: {"type":"response.failed"}\n\n');
  }]);
  const res = await g.request('/responses', json({ stream: true }));
  assert.match(await res.text(), /response.failed/);
  const cfg = await g.config();
  assert.equal(cfg.active, 'u0');
  assert.equal(cfg.upstreams[1].fail_count, 1);
});

test('The management API rejects invalid input and preserves in-memory configuration on write failure', async t => {
  const g = await gateway(t, [ok, ok]);
  const original = await g.config();
  assert.equal(original.upstreams[0].api_key, 'loca****en-0');
  const fileBefore = fs.readFileSync(g.file);
  for (const [url, opts] of [
    ['/api/upstreams', json({ name: 'bad', base_url: 'file:///invalid' })],
    ['/api/upstreams/u0', { ...json({ timeout_ms: -1 }), method: 'PUT' }],
    ['/api/settings', json({ auto_failover: 'false' })],
    ['/api/settings', { method: 'POST', body: '{' }],
  ] as const) assert.equal((await g.request(url, opts)).status, 400);
  assert.deepEqual(fs.readFileSync(g.file), fileBefore);
  const lock = new DatabaseSync(g.file);
  try {
    lock.exec('BEGIN IMMEDIATE');
    assert.equal((await g.request('/api/upstreams/u1/activate', json({}))).status, 500);
  } finally { lock.close(); }
  assert.deepEqual(await g.config(), original);
  assert.deepEqual(fs.readFileSync(g.file), fileBefore);
});

test('An authenticated local administrator can reveal one upstream API key', async t => {
  const g = await gateway(t, [ok, ok]);
  const endpoint = '/api/upstreams/u0/key';
  assert.equal((await g.request(endpoint, { headers: { cookie: '' } })).status, 401);
  assert.equal((await g.request(endpoint, { headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await g.request('/api/upstreams/missing/key')).status, 404);
  assert.equal((await g.config()).upstreams[0].api_key, 'loca****en-0');

  const response = await g.request(endpoint);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { api_key: 'local-test-token-0' });
});

test('Disabling the active upstream in manual mode stops routing and preserves its API key', async t => {
  const g = await gateway(t, [ok, ok], { mode: 'manual' });
  assert.equal((await g.request('/api/upstreams/u0', { ...json({ enabled: false }), method: 'PUT' })).status, 200);
  assert.equal((await g.request('/api/upstreams/u0/activate', json({}))).status, 400);
  assert.equal((await g.request('/v1/models')).status, 503);
  assert.equal(g.calls.length, 0);
  const key = await (await g.request('/api/upstreams/u0/key')).json();
  assert.equal(key.api_key, 'local-test-token-0');
  assert.doesNotMatch(fs.readFileSync(g.file).toString('latin1'), /local-test-token-0/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(g.file).mode & 0o777, 0o600);
});

test('The management API rejects oversized requests and failed probes do not store raw upstream responses', async t => {
  const g = await gateway(t, [
    (_, res) => res.writeHead(401).end('local-test-token-0'),
    (_, res) => res.end('x'.repeat(100001)),
  ]);
  const large = await g.request('/api/settings', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) });
  assert.equal(large.status, 413);
  const check = await (await g.request('/api/upstreams/u0/test', json({}))).json();
  assert.equal(check.ok, false);
  assert.equal(check.status, 401);
  assert.doesNotMatch(check.detail, /local-test-token/);
  assert.doesNotMatch(JSON.stringify(await g.config()), /local-test-token/);

  const oversized = await (await g.request('/api/upstreams/u1/test', json({}))).json();
  assert.equal(oversized.ok, false);
  assert.equal(oversized.detail, 'Test response is too large');
});

test('Concurrent requests can recover from 5xx even after one request switches the active upstream', async t => {
  let release;
  const g = await gateway(t, [(_, res, call) => {
    if (call.url.includes('slow')) release = () => down(null, res);
    else down(null, res);
  }, ok]);
  const slow = g.request('/v1/models?slow');
  await waitFor(() => release);
  const fast = await g.request('/v1/models?fast');
  assert.equal(await fast.text(), 'ok');
  await waitFor(async () => (await g.config()).active === 'u1');
  release();
  assert.equal(await (await slow).text(), 'ok');
  assert.equal((await g.config()).active, 'u1');
});

test('An idle timeout during streaming closes the connection without trying another upstream', async t => {
  const g = await gateway(t, [(_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: started\n\n');
  }, ok]);
  await g.request('/api/upstreams/u0', { ...json({ timeout_ms: 150 }), method: 'PUT' });
  const response = await g.request('/responses', json({ stream: true }));
  await assert.rejects(response.text(), { name: 'TypeError' });
  assert.deepEqual(g.calls.map(call => call.id), ['u0']);
  await waitFor(async () => (await g.config()).upstreams[0].fail_count === 1);
});
