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
  test(platform + ' 默认目录、子目录派生和独立覆盖', () => {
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

test('拒绝无效端口', () => {
  for (const port of ['-1', '123abc', '65536', '1.1']) {
    assert.throws(() => resolveEnvironment({ AGENT_GATEWAY_CODEX_PORT: port }), /AGENT_GATEWAY_CODEX_PORT/);
  }
});

test('Windows Hook 为路径和带空格的参数加引号', () => {
  const env = resolveEnvironment({}, 'C:\\Users\\Test User', path.win32);
  const command = hookCommand(env, 'win32', 'C:\\Program Files\\node.exe', 'D:\\Tool Kit\\scripts\\gateway-cli.js');
  assert.ok(command.startsWith('cmd.exe /d /s /c ""C:\\Program Files\\node.exe" "D:\\Tool Kit\\scripts\\gateway-cli.js"'));
  assert.ok(command.includes('"AGENT_GATEWAY_CODEX_HOME=C:\\Users\\Test User\\.agent-gateway\\codex"'));
});

test('Windows 计划任务直接运行服务入口，路径支持空格和反斜杠结尾', () => {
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

test('重复注册 Hook 保留其他配置，目录与端口更新后仍只有一条', t => {
  const { dir, env } = sandbox(t);
  const hooksPath = path.join(dir, '.codex', 'hooks.json');
  fs.mkdirSync(path.dirname(hooksPath));
  const original = { hooks: [{ type: 'command', command: 'echo existing' }] };
  fs.writeFileSync(hooksPath, JSON.stringify({ hooks: { SessionStart: [original] } }));
  for (const port of ['9001', '9001', '9234']) {
    env.AGENT_GATEWAY_CODEX_PORT = port;
    env.AGENT_GATEWAY_MASTER_KEY = '8'.repeat(64);
    const result = runScript('install-hook', env);
    assert.equal(result.status, 0, result.stderr);
    const entries = JSON.parse(fs.readFileSync(hooksPath, 'utf8')).hooks.SessionStart;
    assert.equal(entries.length, 2);
    assert.deepEqual(entries[0], original);
    const command = entries[1].hooks[0].command;
    assert.ok(command.includes('AGENT_GATEWAY_CODEX_PORT=' + port));
    assert.ok(command.includes('AGENT_GATEWAY_CODEX_DB='));
    assert.doesNotMatch(command, /AGENT_GATEWAY_MASTER_KEY/);
    assert.ok(command.includes(path.join('scripts', 'gateway-cli.js')));
  }
  fs.writeFileSync(hooksPath, 'invalid JSON');
  assert.notEqual(runScript('install-hook', env).status, 0);
  assert.equal(fs.readFileSync(hooksPath, 'utf8'), 'invalid JSON');
});

test('按需卸载只清理 Gateway 的 SessionStart 命令，重复卸载不写入文件', t => {
  const { dir, env } = sandbox(t);
  const file = path.join(dir, '.codex', 'hooks.json');
  assert.equal(runScript('install-hook', env, 'uninstall').status, 0);
  assert.equal(fs.existsSync(file), false);
  assert.equal(runScript('install-hook', env).status, 0);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const other = { type: 'command', command: 'echo unrelated' };
  const [gateway] = data.hooks.SessionStart;
  data.hooks.SessionStart.push({ matcher: 'resume', hooks: [gateway.hooks[0], other] });
  data.hooks.Stop = [gateway];
  fs.writeFileSync(file, JSON.stringify(data));
  for (let i = 0; i < 2; i++) {
    const result = runScript('install-hook', env, 'uninstall');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks, {
      SessionStart: [{ matcher: 'resume', hooks: [other] }], Stop: [gateway],
    });
  }
});

test('缺省路径不读取源码目录的配置，损坏配置拒绝启动且不回显内容', t => {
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
  assert.match(errors, /配置读取失败/);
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

test('任务计划程序可通过前台入口传递独立配置、路径和端口', t => {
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

test('后台启动、重复启动和已注册 Hook 共用网关，验证默认日志和配置位置', async t => {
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
    assert.match(fs.readFileSync(path.join(home, 'logs', 'gateway.log'), 'utf8'), /管理界面/);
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
    assert.match(status.stdout, /SessionStart.*已注册/);
    assert.match(status.stdout, /登录自启未安装/);
    assert.ok(status.stdout.includes(base + ' 可访问'));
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

test('Linux 登录自启支持更新、托管启动、状态查询与重复卸载', { skip: process.platform !== 'linux' }, async t => {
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
    assert.ok(fs.existsSync(pidFile), '已安装服务时应通过 systemd 拉起');
    const status = runScript('install-autostart', { ...env, AGENT_GATEWAY_CODEX_PORT: '1' }, 'status');
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /已启用/);
    assert.match(status.stdout, /运行中/);
    assert.ok(status.stdout.includes('127.0.0.1:' + env.AGENT_GATEWAY_CODEX_PORT));
    assert.match(status.stdout, /可访问/);
    for (let i = 0; i < 2; i++) {
      const removed = runScript('install-autostart', env, 'uninstall');
      assert.equal(removed.status, 0, removed.stderr);
      assert.equal(fs.existsSync(unit), false);
      assert.equal(fs.existsSync(path.join(dir, 'enabled')), false);
    }
    fs.writeFileSync(unit, '# user service\n');
    for (const operation of ['install', 'uninstall']) {
      assert.notEqual(runScript('install-autostart', env, operation).status, 0);
      assert.equal(fs.readFileSync(unit, 'utf8'), '# user service\n');
    }
  } finally { stopManaged(); }
});

test('macOS 安装脚本生成有效 plist 并传递自定义目录及端口', { skip: process.platform !== 'darwin' }, async t => {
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
