import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createGateway, HOST } from '../src/app';
import { createConfigStore } from '../src/config/store';
import { login } from '../test-support/session';
import type { Upstream } from '../src/config/types';

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

async function listen(server) {
  assert.equal(server.listening, false);
  server.listen(0, HOST);
  await once(server, 'listening');
  return 'http://' + HOST + ':' + server.address().port;
}

async function close(server) {
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
}

test('同进程两个实例各自管理配置、页面和日志', async t => {
  const home = workspace(t);
  const other = path.join(home, 'other');
  fs.writeFileSync(path.join(home, 'index.html'), '<h1>custom</h1>');
  const logA: string[] = [];
  const logB: string[] = [];
  const first = createGateway({ home, writeLog: line => logA.push(line) });
  const second = createGateway({ home: other, writeLog: line => logB.push(line) });
  const a = await listen(first);
  const b = await listen(second);
  try {
    const sessionA = await login(a);
    const sessionB = await login(b);
    assert.equal(await (await fetch(a, { headers: sessionA })).text(), '<h1>custom</h1>');
    const page = await (await fetch(b, { headers: sessionB })).text();
    assert.match(page, /<title data-i18n="dashboardTitle">Agent Gateway<\/title>/);
    assert.match(page, /class="brand".*Agent Gateway<\/div>/);
    assert.doesNotMatch(page, /Codex Gateway/i);
    const stylesheet = await fetch(b + '/assets/dashboard.css');
    assert.match(stylesheet.headers.get('content-type') || '', /^text\/css/);
    assert.match(await stylesheet.text(), /--foreground/);
    const script = await fetch(b + '/assets/dashboard.mjs');
    assert.match(script.headers.get('content-type') || '', /^text\/javascript/);
    assert.match(await script.text(), /\/api\/config/);
    const privateFile = await fetch(a + '/assets/config.json');
    assert.equal(privateFile.status, 404);
    const added = await fetch(a + '/api/upstreams', {
      method: 'POST',
      headers: sessionA,
      body: JSON.stringify({ name: 'only-first', base_url: 'http://127.0.0.1/v1' }),
    });
    assert.equal(added.status, 200);
    assert.equal((await (await fetch(a + '/api/config', { headers: sessionA })).json()).upstreams.length, 1);
    assert.deepEqual((await (await fetch(b + '/api/config', { headers: sessionB })).json()).upstreams, []);
    assert.match(logA.join('\n'), /only-first/);
    assert.doesNotMatch(logB.join('\n'), /only-first/);
    assert.doesNotMatch(await (await fetch(b + '/api/logs', { headers: sessionB })).text(), /only-first/);
    assert.equal(fs.existsSync(path.join(other, 'config.json')), false);
  } finally {
    await Promise.all([close(first), close(second)]);
  }
});

test('配置错误只影响当前实例，不退出宿主进程或泄漏配置内容', t => {
  const home = workspace(t);
  fs.writeFileSync(path.join(home, 'config.json'), 'private-content');
  assert.throws(() => createGateway({ home }), err => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /配置读取失败/);
    assert.doesNotMatch(err.message, /private-content/);
    return true;
  });
});

test('合并健康状态变更时保持路由引用，忽略已删除上游的迟到结果', t => {
  const file = path.join(workspace(t), 'config.json');
  const store = createConfigStore(file, () => {});
  const up: Upstream = { id: 'a', base_url: 'http://127.0.0.1', name: 'A' };
  const route = { ...store.current, active: 'a', upstreams: [up] };
  assert.ok(store.save(route));
  store.recordHealth(up, 'HTTP 503');
  store.recordHealth(up, 'HTTP 502');
  assert.equal(store.current, route);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).upstreams[0].fail_count, undefined);
  store.flush();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).upstreams[0].fail_count, 2);
  assert.ok(store.save({ ...route, active: null, upstreams: [] }));
  store.recordHealth(up);
  assert.equal(up.fail_count, 2);
  assert.deepEqual(store.current.upstreams, []);
});
