import { login } from '../test-support/session';
import { databaseRow } from '../test-support/database';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveEnvironment } from '../src/config/environment';
import { hookCommand } from '../src/agents/codex/hooks';
import { windowsArguments } from '../scripts/autostart/windows';

const ROOT = path.resolve(__dirname, '..');
const windows = process.platform === 'win32';

for (const [platform, home, paths] of [
  ['Windows', 'C:\\Users\\Test User', path.win32],
  ['Linux', '/home/test user', path.posix],
  ['macOS', '/Users/test user', path.posix],
] as const) {
  test(platform + ' derives default subdirectories and supports independent path overrides', () => {
    const env = resolveEnvironment({}, home, paths);
    assert.deepEqual(env, {
      AGENT_GATEWAY_HOME: paths.join(home, '.agent-gateway'),
      AGENT_GATEWAY_CODEX_HOME: paths.join(home, '.agent-gateway', 'codex'),
      AGENT_GATEWAY_CODEX_CONFIG: paths.join(home, '.agent-gateway', 'codex', 'config.json'),
      AGENT_GATEWAY_CODEX_DB: paths.join(home, '.agent-gateway', 'codex', 'app.db'),
      AGENT_GATEWAY_CODEX_PORT: '8899',
    });
    const custom: NodeJS.ProcessEnv = { AGENT_GATEWAY_HOME: '~/网关 A', AGENT_GATEWAY_CODEX_PORT: '9111' };
    assert.equal(resolveEnvironment(custom, home, paths).AGENT_GATEWAY_CODEX_CONFIG,
      paths.join(home, '网关 A', 'codex', 'config.json'));
    custom.AGENT_GATEWAY_CODEX_HOME = paths.join(home, '工作 B');
    assert.equal(resolveEnvironment(custom, home, paths).AGENT_GATEWAY_CODEX_CONFIG,
      paths.join(home, '工作 B', 'config.json'));
    custom.AGENT_GATEWAY_CODEX_CONFIG = paths.join(home, 'work.json');
    custom.AGENT_GATEWAY_CODEX_DB = paths.join(home, 'work.db');
    assert.deepEqual(resolveEnvironment(custom, home, paths), {
      ...custom, AGENT_GATEWAY_HOME: paths.join(home, '网关 A'),
    });
  });
}

test('Reject invalid ports', () => {
  for (const port of ['-1', '123abc', '65536', '1.1']) {
    assert.throws(() => resolveEnvironment({ AGENT_GATEWAY_CODEX_PORT: port }), /AGENT_GATEWAY_CODEX_PORT/);
  }
});

test('Windows hook quotes paths and arguments containing spaces', () => {
  const env = resolveEnvironment({}, 'C:\\Users\\Test User', path.win32);
  const command = hookCommand(env, 'win32', 'C:\\Program Files\\node.exe', 'D:\\Tool Kit\\scripts\\gateway-cli.js');
  assert.ok(command.startsWith('cmd.exe /d /s /c ""C:\\Program Files\\node.exe" "D:\\Tool Kit\\scripts\\gateway-cli.js"'));
  assert.ok(command.includes('"AGENT_GATEWAY_CODEX_HOME=C:\\Users\\Test User\\.agent-gateway\\codex"'));
});

test('The Windows task runs the server directly and accepts paths with spaces or trailing backslashes', () => {
  const args = windowsArguments(['D:\\Agent Gateway\\src\\server.js'], {
    AGENT_GATEWAY_HOME: 'D:\\', AGENT_GATEWAY_CODEX_PORT: '9111',
  });
  assert.equal(args, '"D:\\Agent Gateway\\src\\server.js" "AGENT_GATEWAY_HOME=D:\\\\" "AGENT_GATEWAY_CODEX_PORT=9111"');
});

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex gw ' 测试-"));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: path.join(dir, '.config') };
  for (const key of Object.keys(env)) if (/^AGENT_GATEWAY_/i.test(key)) delete env[key];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return { dir, env };
}

function runScript(name, env, ...options) {
  const exec = windows ? (process.env.ComSpec || 'cmd.exe') : 'bash';
  const script = path.join(ROOT, 'scripts', name + (windows ? '.cmd' : '.sh'));
  const args = windows ? ['/d', '/s', '/c', '""' + script + '" ' + options.join(' ') + '"'] : [script, ...options];
  return spawnSync(exec, args, {
    cwd: env.HOME, env, windowsVerbatimArguments: windows, encoding: 'utf8', timeout: 12000,
  });
}

test('Installing and updating both startup hooks preserves other handlers', t => {
  const { dir, env } = sandbox(t);
  const hooksPath = path.join(dir, '.codex', 'hooks.json');
  fs.mkdirSync(path.dirname(hooksPath));
  const original = { hooks: [{ type: 'command', command: 'echo existing' }] };
  const oldCommand = hookCommand(resolveEnvironment({ AGENT_GATEWAY_CODEX_PORT: '9000' }, dir));
  const previous = { matcher: '', hooks: [{ type: 'command', command: oldCommand }] };
  fs.writeFileSync(hooksPath, JSON.stringify({ hooks: { SessionStart: [previous, original], UserPromptSubmit: [original] } }));
  for (const port of ['9001', '9001', '9234']) {
    env.AGENT_GATEWAY_CODEX_PORT = port;
    env.AGENT_GATEWAY_MASTER_KEY = '8'.repeat(64);
    const result = runScript('install-hook', env);
    assert.equal(result.status, 0, result.stderr);
    const { SessionStart, UserPromptSubmit } = JSON.parse(fs.readFileSync(hooksPath, 'utf8')).hooks;
    assert.equal(SessionStart.length, 2);
    assert.equal(UserPromptSubmit.length, 2);
    assert.deepEqual(SessionStart[1], original);
    assert.deepEqual(UserPromptSubmit[0], original);
    const command = SessionStart[0].hooks[0].command;
    assert.equal(UserPromptSubmit[1].hooks[0].command, command);
    assert.ok(command.includes('AGENT_GATEWAY_CODEX_PORT=' + port));
    assert.ok(command.includes('AGENT_GATEWAY_CODEX_DB='));
    assert.doesNotMatch(command, /AGENT_GATEWAY_MASTER_KEY/);
    assert.ok(command.includes(path.join('scripts', 'gateway-cli.js')));
  }
  fs.writeFileSync(hooksPath, 'invalid JSON');
  assert.notEqual(runScript('install-hook', env).status, 0);
  assert.equal(fs.readFileSync(hooksPath, 'utf8'), 'invalid JSON');
});

test('Uninstall removes only the gateway startup hooks and leaves the file untouched on repeat', t => {
  const { dir, env } = sandbox(t);
  const file = path.join(dir, '.codex', 'hooks.json');
  assert.equal(runScript('install-hook', env, 'uninstall').status, 0);
  assert.equal(fs.existsSync(file), false);
  assert.equal(runScript('install-hook', env).status, 0);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const other = { type: 'command', command: 'echo unrelated' };
  const [gateway] = data.hooks.SessionStart;
  data.hooks.SessionStart.push({ matcher: 'resume', hooks: [gateway.hooks[0], other] });
  assert.equal(data.hooks.UserPromptSubmit?.length, 1);
  data.hooks.UserPromptSubmit.push({ hooks: [other] });
  data.hooks.Stop = [gateway];
  fs.writeFileSync(file, JSON.stringify(data));
  for (let i = 0; i < 2; i++) {
    const result = runScript('install-hook', env, 'uninstall');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks, {
      SessionStart: [{ matcher: 'resume', hooks: [other] }], Stop: [gateway],
      UserPromptSubmit: [{ hooks: [other] }],
    });
  }
});

test('Startup ignores configuration in the source directory and rejects corrupt configuration without exposing it', t => {
  const { dir, env } = sandbox(t);
  const codexHome = path.join(dir, '.agent-gateway', 'codex');
  fs.mkdirSync(codexHome, { recursive: true });
  const file = path.join(codexHome, 'config.json');
  fs.writeFileSync(file, '{"api_key":"local-secret", bad}');
  const result = spawnSync(process.execPath, ['src/server.js'], {
    env: { ...env, AGENT_GATEWAY_CODEX_PORT: '0' }, cwd: ROOT, encoding: 'utf8', timeout: 3000,
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /local-secret/);
  assert.ok(result.stderr.includes(file));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"api_key":"local-secret", bad}');
  const errors = fs.readFileSync(path.join(codexHome, 'logs', 'gateway.err.log'), 'utf8');
  assert.match(errors, /Configuration read failed/);
  assert.doesNotMatch(errors, /local-secret/);
});

async function freePort() {
  const reserve = net.createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const address = reserve.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise(resolve => reserve.close(resolve));
  return String(address.port);
}

test('Task Scheduler can pass a custom config, directory, and port to the foreground entry point', t => {
  const { dir, env } = sandbox(t);
  const config = path.join(dir, 'custom config.json');
  const home = path.join(dir, 'gw 日志');
  fs.writeFileSync(config, 'invalid JSON');
  const result = spawnSync(process.execPath, [path.join(ROOT, 'src/server.js'),
    'AGENT_GATEWAY_CODEX_HOME=' + home, 'AGENT_GATEWAY_CODEX_CONFIG=' + config, 'AGENT_GATEWAY_CODEX_PORT=0',
  ], { env, encoding: 'utf8', timeout: 2000 });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(fs.readFileSync(path.join(home, 'logs/gateway.err.log'), 'utf8').includes(config));
});

test('Background startup and registered hooks reuse one gateway with the expected log and database paths', async t => {
  const { dir, env } = sandbox(t);
  const port = await freePort();
  env.AGENT_GATEWAY_CODEX_PORT = port;
  env.AGENT_GATEWAY_MASTER_KEY = '7'.repeat(64);
  env.AGENT_GATEWAY_CODEX_DB = path.join(dir, 'custom app.db');
  const result = runScript('auto-start', env);
  assert.equal(result.status, 0, result.stderr);
  const pid = Number(result.stderr.match(/pid=(\d+)/)?.[1]);
  assert.ok(pid > 0);
  try {
    const base = 'http://127.0.0.1:' + port;
    const home = path.join(dir, '.agent-gateway', 'codex');
    assert.match(fs.readFileSync(path.join(home, 'logs', 'gateway.log'), 'utf8'), /Dashboard:/);
    assert.ok(fs.existsSync(path.join(home, 'logs', 'gateway.err.log')));
    assert.match(await (await fetch(base)).text(), /Agent Gateway/);
    const session = await login(base);
    assert.deepEqual((await (await fetch(base + '/api/config', { headers: session })).json()).upstreams, []);
    const saved = await fetch(base + '/api/settings', { method: 'POST', headers: session, body: '{"mode":"manual"}' });
    assert.equal(saved.status, 200);
    assert.equal(databaseRow(env.AGENT_GATEWAY_CODEX_DB, 'SELECT mode FROM gateway_settings')?.mode, 'manual');
    assert.equal(fs.existsSync(path.join(home, 'config.json')), false);
    const added = await fetch(base + '/api/upstreams', {
      method: 'POST', headers: session,
      body: JSON.stringify({ name: 'Fixture', base_url: 'https://example.test/v1', api_key: 'fixture-startup-key' }),
    });
    assert.equal(added.status, 200);
    assert.doesNotMatch(fs.readFileSync(env.AGENT_GATEWAY_CODEX_DB).toString('latin1'), /fixture-startup-key/);
    assert.ok(fs.existsSync(env.AGENT_GATEWAY_CODEX_DB + '.keys.db'));
    const repeated = runScript('auto-start', env);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.doesNotMatch(repeated.stderr, /pid=/);
    const installed = runScript('install-hook', env);
    assert.equal(installed.status, 0, installed.stderr);
    const status = runScript('install-autostart', { ...env, AGENT_GATEWAY_CODEX_PORT: '1' }, 'status');
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /SessionStart registered/);
    assert.match(status.stdout, /UserPromptSubmit registered/);
    assert.match(status.stdout, /Login autostart is not installed/);
    assert.ok(status.stdout.includes(base + ' reachable'));
    const hooks = JSON.parse(fs.readFileSync(path.join(dir, '.codex', 'hooks.json'), 'utf8')).hooks;
    const command = hooks.SessionStart[0].hooks[0].command;
    assert.ok(command.includes('AGENT_GATEWAY_CODEX_DB='));
    assert.doesNotMatch(command, /AGENT_GATEWAY_MASTER_KEY/);
    const invoked = spawnSync(command, {
      shell: true, cwd: dir, env: { ...env, AGENT_GATEWAY_CODEX_PORT: '0' }, encoding: 'utf8', timeout: 8000,
    });
    assert.equal(invoked.status, 0, invoked.stderr);
    assert.doesNotMatch(invoked.stderr, /pid=/);
    assert.equal(invoked.stdout, '');
  } finally {
    process.kill(pid);
    await delay(150);
  }
});

test('Linux login autostart supports updates, managed startup, status, and repeat uninstall', { skip: process.platform !== 'linux' }, async t => {
  const { dir, env } = sandbox(t);
  const unit = path.join(dir, '.config', 'systemd/user/agent-gateway.service');
  const pidFile = path.join(dir, 'managed.pid');
  env.PATH = dir + path.delimiter + env.PATH;
  env.AGENT_GATEWAY_HOME = path.join(dir, 'data %h $HOME "测试"');
  env.AGENT_GATEWAY_CODEX_PORT = await freePort();
  env.TEST_SERVER = path.join(ROOT, 'src/server.js');
  // Isolate the user bus and let the mock service manager start the real gateway on a temporary port.
  fs.writeFileSync(path.join(dir, 'systemctl'), String.raw`#!/bin/sh
set -eu
test "$1" = --user
case "$2" in
  show)
    if test -e "$HOME/enabled"; then echo UnitFileState=enabled; else echo UnitFileState=disabled; fi
    if test -e "$HOME/managed.pid"; then echo ActiveState=active; else echo ActiveState=inactive; fi ;;
  daemon-reload) test -z "$FAIL_RELOAD" ;;
  enable) test -z "$FAIL_ENABLE" && touch "$HOME/enabled" ;;
  start|restart)
    test -e "$HOME/enabled"
    node "$TEST_SERVER" </dev/null >/dev/null 2>&1 &
    echo $! >"$HOME/managed.pid" ;;
  disable) test -z "$FAIL_RELOAD" && rm -f "$HOME/enabled" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  env.FAIL_ENABLE = '';
  env.FAIL_RELOAD = '';
  function stopManaged() {
    if (!fs.existsSync(pidFile)) return;
    process.kill(Number(fs.readFileSync(pidFile)));
    fs.unlinkSync(pidFile);
  }
  try {
    for (const failure of ['FAIL_ENABLE', 'FAIL_RELOAD']) {
      const failed = runScript('install-autostart', { ...env, [failure]: '1' });
      assert.notEqual(failed.status, 0);
      assert.equal(fs.existsSync(unit), false, failure);
    }
    const installed = runScript('install-autostart', env);
    assert.equal(installed.status, 0, installed.stderr);
    const definition = fs.readFileSync(unit, 'utf8');
    assert.ok(definition.includes(path.join(ROOT, 'src/server.js')));
    assert.ok(definition.includes('data %%h $HOME \\"测试\\"'));
    assert.match(definition, /WantedBy=default.target/);
    assert.match(definition, /Restart=on-failure/);
    assert.ok(fs.existsSync(pidFile));
    stopManaged();
    env.AGENT_GATEWAY_CODEX_PORT = await freePort();
    const updated = runScript('install-autostart', env);
    assert.equal(updated.status, 0, updated.stderr);
    assert.ok(fs.readFileSync(unit, 'utf8').includes('AGENT_GATEWAY_CODEX_PORT=' + env.AGENT_GATEWAY_CODEX_PORT));
    stopManaged();
    await delay(100);
    const started = runScript('auto-start', env);
    assert.equal(started.status, 0, started.stderr);
    assert.ok(fs.existsSync(pidFile), 'The installed service should start through systemd');
    const status = runScript('install-autostart', { ...env, AGENT_GATEWAY_CODEX_PORT: '1' }, 'status');
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /Login autostart is enabled/);
    assert.match(status.stdout, /Managed service is running/);
    assert.ok(status.stdout.includes('127.0.0.1:' + env.AGENT_GATEWAY_CODEX_PORT));
    assert.match(status.stdout, /reachable/);
    for (let i = 0; i < 2; i++) {
      const removed = runScript('install-autostart', env, 'uninstall');
      assert.equal(removed.status, 0, removed.stderr);
      assert.equal(fs.existsSync(unit), false);
      assert.equal(fs.existsSync(path.join(dir, 'enabled')), false);
    }
    fs.writeFileSync(unit, '# user service\n');
    for (const operation of ['install', 'uninstall']) {
      const conflict = runScript('install-autostart', env, operation);
      assert.equal(conflict.status, 1);
      assert.match(conflict.stderr, /A service with the same name is managed by another program/);
      assert.equal(fs.readFileSync(unit, 'utf8'), '# user service\n');
    }
  } finally { stopManaged(); }
});

test('The macOS installer writes a valid plist with the custom directory and port', { skip: process.platform !== 'darwin' }, async t => {
  const { dir, env } = sandbox(t);
  // The stub records commands without registering anything with launchd.
  const fake = path.join(dir, 'launchctl');
  fs.writeFileSync(fake, '#!/bin/sh\necho "$@" >> "$HOME/launchctl.log"\n', { mode: 0o755 });
  env.PATH = dir + path.delimiter + env.PATH;
  env.AGENT_GATEWAY_HOME = path.join(dir, 'root & custom');
  env.AGENT_GATEWAY_CODEX_PORT = await freePort();
  const started = runScript('auto-start', env);
  assert.equal(started.status, 0, started.stderr);
  const pid = Number(started.stderr.match(/pid=(\d+)/)?.[1]);
  try {
    const result = runScript('install-macos', env);
    assert.equal(result.status, 0, result.stderr);
  } finally { process.kill(pid); }
  const plist = path.join(dir, 'Library', 'LaunchAgents', 'com.codex.gateway.plist');
  const data = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }));
  assert.deepEqual(data.EnvironmentVariables, resolveEnvironment(env, dir));
  assert.equal(data.ProgramArguments[1], path.join(ROOT, 'src', 'server.js'));
  assert.equal(data.WorkingDirectory, path.join(env.AGENT_GATEWAY_HOME, 'codex'));
  assert.equal(data.StandardOutPath, undefined);
  assert.equal(data.StandardErrorPath, undefined);
  assert.match(fs.readFileSync(path.join(dir, 'launchctl.log'), 'utf8'), /bootstrap/);
  const removed = runScript('install-autostart', env, 'uninstall');
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(fs.existsSync(plist), false);
});
