import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { createGateway } from '../src/app';
import { provisionGatewayMasterKey } from '../src/config/database';

function fixture(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-sqlite-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  const dbPath = path.join(home, 'app.db');
  const configPath = path.join(home, 'config.json');
  const config = JSON.stringify({
    active: 'second', mode: 'manual', log_limit: 77,
    upstreams: [
      { id: 'first', name: 'First', base_url: 'https://example.test/v1', enabled: false },
      { id: 'second', name: 'Second', base_url: 'https://example.test/v1', enabled: true, api_key: 'fixture-upstream-secret' },
    ],
  });
  fs.writeFileSync(configPath, config);
  return { home, dbPath, configPath, config, authPath: path.join(home, 'web-auth.json'), keyDb: path.join(home, 'keys.db') };
}

function query(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all().map(row => ({ ...row })); }
  finally { db.close(); }
}

function close(server: ReturnType<typeof createGateway>) {
  return new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

function runImport(input: ReturnType<typeof fixture>, ...args: string[]) {
  const cli = path.join(__dirname, '../scripts/gateway-cli.js');
  return spawnSync(process.execPath, [cli, 'import', ...args], {
    cwd: input.home, encoding: 'utf8', timeout: 10000,
    env: {
      ...process.env, AGENT_GATEWAY_HOME: input.home, AGENT_GATEWAY_CODEX_HOME: input.home,
      AGENT_GATEWAY_CODEX_CONFIG: input.configPath, AGENT_GATEWAY_CODEX_DB: input.dbPath, AGENT_GATEWAY_CODEX_PORT: '0',
    },
  });
}

test('The CLI imports a legacy JSON directory once into the postinstall-provisioned database', t => {
  const input = fixture(t);
  const relativeSource = path.join('old runtime', 'config.json');
  const source = path.join(input.home, relativeSource);
  fs.mkdirSync(path.dirname(source));
  fs.renameSync(input.configPath, source);
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync('fixture-cli-password', salt, 64).toString('hex');
  const authPath = path.join(path.dirname(source), 'web-auth.json');
  const credentials = JSON.stringify({ salt, hash });
  fs.writeFileSync(authPath, credentials);
  provisionGatewayMasterKey(input);
  const keyFile = fs.readFileSync(input.keyDb);

  const imported = runImport(input, relativeSource);
  assert.equal(imported.status, 0, imported.stderr);
  assert.match(imported.stdout, /Imported/);
  assert.match(imported.stdout, /app\.db/);
  assert.deepEqual(query(input.dbPath, 'SELECT id FROM upstreams ORDER BY sort_order'), [{ id: 'first' }, { id: 'second' }]);
  assert.deepEqual(query(input.dbPath, 'SELECT active_upstream_id, log_limit FROM gateway_settings'),
    [{ active_upstream_id: 'second', log_limit: 77 }]);
  assert.deepEqual(query(input.dbPath, 'SELECT upstream_id FROM upstream_api_keys'), [{ upstream_id: 'second' }]);
  assert.deepEqual(query(input.dbPath, 'SELECT password_hash_hex FROM web_credentials'), [{ password_hash_hex: hash }]);
  assert.deepEqual(fs.readFileSync(input.keyDb), keyFile);
  assert.doesNotMatch(fs.readFileSync(input.dbPath).toString('latin1'), /fixture-upstream-secret/);
  assert.equal(fs.readFileSync(source, 'utf8'), input.config);
  assert.equal(fs.readFileSync(authPath, 'utf8'), credentials);

  const database = fs.readFileSync(input.dbPath);
  fs.writeFileSync(source, JSON.stringify({ upstreams: [], log_limit: 10 }));
  const repeated = runImport(input, relativeSource);
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stderr, /already initialized/i);
  assert.deepEqual(fs.readFileSync(input.dbPath), database);
});

test('The CLI requires a valid JSON source and can retry with the default path', t => {
  const input = fixture(t);
  provisionGatewayMasterKey(input);
  fs.unlinkSync(input.configPath);

  const missing = runImport(input);
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /not found/i);

  fs.writeFileSync(input.configPath, '{"api_key":"fixture-invalid-secret",');
  const malformed = runImport(input);
  assert.equal(malformed.status, 1, malformed.stderr);
  assert.match(malformed.stderr, /Configuration read failed/);
  assert.doesNotMatch(malformed.stderr, /fixture-invalid-secret/);
  assert.deepEqual(query(input.dbPath, 'PRAGMA user_version'), [{ user_version: 0 }]);

  fs.writeFileSync(input.configPath, input.config);
  const recovered = runImport(input);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.deepEqual(query(input.dbPath, 'SELECT uses_default_password FROM web_credentials'), [{ uses_default_password: 1 }]);
});

test('SQLite imports ordered upstreams, encrypted keys and the existing Web password once', async t => {
  const input = fixture(t);
  const authFile = path.join(input.home, 'web-auth.json');
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync('fixture-admin-password', salt, 64).toString('hex');
  fs.writeFileSync(authFile, JSON.stringify({ salt, hash }));
  provisionGatewayMasterKey(input);
  const [keyRecord] = query(input.keyDb, 'SELECT key FROM master_key');
  const masterKey = keyRecord.key;
  assert.ok(masterKey instanceof Uint8Array && masterKey.length === 32);
  assert.deepEqual(query(input.dbPath, 'PRAGMA user_version'), [{ user_version: 0 }]);
  const keyFile = fs.readFileSync(input.keyDb);
  provisionGatewayMasterKey(input);
  assert.ok(fs.readFileSync(input.keyDb).equals(keyFile));
  const gateway = createGateway(input);
  try {
    const dbBytes = fs.readFileSync(input.dbPath);
    assert.equal(dbBytes.includes(Buffer.from(masterKey)), false);
    assert.equal(fs.existsSync(path.join(input.home, 'master.key')), false);
    assert.deepEqual(query(input.dbPath, 'PRAGMA user_version'), [{ user_version: 1 }]);
    assert.deepEqual(query(input.dbPath, 'SELECT id, enabled FROM upstreams ORDER BY sort_order'), [
      { id: 'first', enabled: 0 }, { id: 'second', enabled: 1 },
    ]);
    assert.deepEqual(query(input.dbPath, 'SELECT active_upstream_id, mode, log_limit FROM gateway_settings'), [
      { active_upstream_id: 'second', mode: 'manual', log_limit: 77 },
    ]);
    assert.deepEqual(query(input.dbPath, 'SELECT upstream_id, length(nonce) AS nonce_size FROM upstream_api_keys'), [
      { upstream_id: 'second', nonce_size: 12 },
    ]);
    assert.deepEqual(query(input.dbPath, 'SELECT salt_hex, password_hash_hex, uses_default_password FROM web_credentials'), [
      { salt_hex: salt, password_hash_hex: hash, uses_default_password: 0 },
    ]);
    assert.equal(fs.readFileSync(input.configPath, 'utf8'), input.config);
    assert.doesNotMatch(fs.readFileSync(input.dbPath).toString('latin1'), /fixture-upstream-secret|fixture-admin-password/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(input.dbPath).mode & 0o777, 0o600);
    if (process.platform !== 'win32') assert.equal(fs.statSync(input.keyDb).mode & 0o777, 0o600);
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    const address = gateway.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    const signIn = (password: string) => fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password }),
    });
    const legacyDefault = await signIn('admin');
    assert.equal(legacyDefault.status, 401);
    await legacyDefault.text();
    const authenticated = await signIn('fixture-admin-password');
    assert.equal(authenticated.status, 200);
    const cookie = authenticated.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    await authenticated.text();
    const response = await fetch(base + '/api/upstreams/second/key', { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { api_key: 'fixture-upstream-secret' });
  } finally { await close(gateway); }

  fs.writeFileSync(input.configPath, 'invalid legacy config');
  fs.writeFileSync(authFile, 'invalid legacy password');
  const reopened = createGateway(input);
  await close(reopened);
  assert.ok(fs.readFileSync(input.keyDb).equals(keyFile));
});

test('A first start provisions keys and refuses to replace a missing, corrupt, or mismatched key database', async t => {
  const input = fixture(t);
  await close(createGateway(input));
  const keyFile = fs.readFileSync(input.keyDb);
  const other = fixture(t);
  provisionGatewayMasterKey(other);
  const database = fs.readFileSync(input.dbPath);
  fs.unlinkSync(input.keyDb);
  assert.throws(() => createGateway(input), /missing gateway key database/i);
  assert.throws(() => provisionGatewayMasterKey(input), /missing gateway key database/i);
  assert.equal(fs.existsSync(input.keyDb), false);
  fs.writeFileSync(input.keyDb, 'invalid key database', { mode: 0o600 });
  assert.throws(() => createGateway(input), /gateway key database/i);
  assert.equal(fs.readFileSync(input.keyDb, 'utf8'), 'invalid key database');
  fs.copyFileSync(other.keyDb, input.keyDb);
  assert.throws(() => createGateway(input), /different master key/i);
  assert.ok(fs.readFileSync(input.dbPath).equals(database));
  fs.writeFileSync(input.keyDb, keyFile);
  await close(createGateway(input));
});

test('Concurrent first starts use a single key database', async t => {
  const input = fixture(t);
  const run = promisify(execFile);
  const appPath = path.join(__dirname, '../src/app.js');
  const args = ['-e', 'require(process.argv[1]).createGateway({ home: process.argv[2] }).close()', appPath, input.home];
  await Promise.all(Array.from({ length: 4 }, () => run(process.execPath, args)));
  await close(createGateway(input));
  assert.equal(query(input.keyDb, 'SELECT id FROM master_key').length, 1);
  assert.equal(query(input.dbPath, 'SELECT upstream_id FROM upstream_api_keys').length, 1);
});

test('Malformed legacy credentials leave the schema and both JSON files intact', t => {
  const input = fixture(t);
  const authPath = path.join(input.home, 'web-auth.json');
  const content = '{"secret":"fixture-private-data",';
  fs.writeFileSync(authPath, content);
  assert.throws(() => createGateway(input), err => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /Configuration read failed/);
    assert.doesNotMatch(err.message, /fixture-private-data/);
    return true;
  });
  assert.deepEqual(query(input.dbPath, 'PRAGMA user_version'), [{ user_version: 0 }]);
  assert.equal(fs.readFileSync(authPath, 'utf8'), content);
  assert.equal(fs.readFileSync(input.configPath, 'utf8'), input.config);
});
