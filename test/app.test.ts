import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createGateway, HOST } from '../src/app';
import { createConfigStore } from '../src/config/store';
import { openGatewayDatabase } from '../src/config/database';
import { login } from '../test-support/session';
import { databaseRow } from '../test-support/database';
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

test('Two gateways in one process keep separate configuration, dashboards, and logs', async t => {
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

test('Invalid configuration affects only its gateway and does not exit the host or expose secrets', t => {
  const home = workspace(t);
  fs.writeFileSync(path.join(home, 'config.json'), 'private-content');
  assert.throws(() => createGateway({ home }), err => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /Configuration read failed/);
    assert.doesNotMatch(err.message, /private-content/);
    return true;
  });
});

test('Health updates preserve the routing snapshot and ignore late results for removed upstreams', t => {
  const home = workspace(t);
  const dbPath = path.join(home, 'app.db');
  const database = openGatewayDatabase({
    dbPath, configPath: path.join(home, 'config.json'), authPath: path.join(home, 'web-auth.json'),
  });
  const store = createConfigStore(database, () => {});
  const up: Upstream = { id: 'a', base_url: 'http://127.0.0.1', name: 'A' };
  const route = { ...store.current, active: 'a', upstreams: [up] };
  try {
    assert.ok(store.save(route));
    store.recordHealth(up, 'HTTP 503');
    store.recordHealth(up, 'HTTP 502');
    assert.equal(store.current, route);
    assert.equal(databaseRow(dbPath, 'SELECT fail_count FROM upstreams')?.fail_count, 0);
    store.flush();
    assert.equal(databaseRow(dbPath, 'SELECT fail_count FROM upstreams')?.fail_count, 2);
    assert.ok(store.save({ ...route, active: null, upstreams: [] }));
    store.recordHealth(up);
    assert.equal(up.fail_count, 2);
    assert.deepEqual(store.current.upstreams, []);
  } finally { database.close(); }
});

test('A stale configuration snapshot does not overwrite an update from another connection', t => {
  const home = workspace(t);
  const dbPath = path.join(home, 'app.db');
  const database = openGatewayDatabase({
    dbPath, configPath: path.join(home, 'config.json'), authPath: path.join(home, 'web-auth.json'),
  });
  const store = createConfigStore(database, () => {});
  const writer = new DatabaseSync(dbPath);
  try {
    writer.exec('UPDATE gateway_settings SET log_limit = 17 WHERE id = 1');
    assert.equal(store.save({ ...store.current, mode: 'manual' }), false);
    assert.equal(store.current.log_limit, 17);
    assert.equal(store.current.mode, 'auto');
    assert.ok(store.save({ ...store.current, mode: 'manual' }));
    const row = databaseRow(dbPath, 'SELECT mode, log_limit FROM gateway_settings');
    assert.equal(row?.mode, 'manual');
    assert.equal(row?.log_limit, 17);
  } finally {
    writer.close();
    database.close();
  }
});
