#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { launchEnvironment } from '../src/config/environment';
import { logPaths } from '../src/logger';
import { resolveAgent } from '../src/agents';
import { hookCommand, manageHook, readHook } from '../src/agents/codex/hooks';
import { version } from '../package.json';
import linux from '../scripts/autostart/linux';
import macos from '../scripts/autostart/macos';
import { windows } from '../scripts/autostart/windows';

type Environment = ReturnType<typeof launchEnvironment>;
type ServiceAction = 'start' | 'status' | 'install' | 'uninstall';
type ServiceStatus = { enabled: boolean; active: boolean; port: number };

const agent = resolveAgent();
const help = [
  'Usage: agent-gateway [command] (alias: aga)',
  '',
  '  serve                         Run in the foreground (default)',
  '  start                         Start in the background',
  '  hook <install|uninstall>        Manage the Codex SessionStart hook',
  '  autostart <install|uninstall|status>',
  '                                Manage system login startup',
  '  --help                        Show this help',
  '  --version                     Show the package version',
].join('\n');

const serverPath = path.join(__dirname, '..', 'src', 'server.js');
const serverArgs = [serverPath];

function service(action: 'status', env: Environment): ServiceStatus | null;
function service(action: 'start', env: Environment): boolean | null;
function service(action: 'install' | 'uninstall', env: Environment, running?: boolean): void;
function service(action: ServiceAction, env: Environment, running = false) {
  const options = { env, serverPath, running };
  switch (process.platform) {
    case 'linux': return linux(action, options);
    case 'darwin': return macos(action, options);
    case 'win32': return windows(action, options);
    default: throw new Error('当前平台不支持登录自启 ' + process.platform);
  }
}

// Confirm the gateway owns the port by probing its local health endpoint.
function isRunning(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const busy = () => reject(new Error('端口 ' + port + ' 已被其他服务占用或网关未响应'));
    const req = http.get({ host: '127.0.0.1', port, path: '/healthz', agent: false }, res => {
      let body = '';
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 1024) res.destroy();
      });
      res.on('error', busy);
      res.on('end', () => {
        if (res.statusCode === 200 && body === JSON.stringify({ service: agent.healthService })) resolve(true);
        else busy();
      });
    });
    req.setTimeout(1500, () => req.destroy());
    req.on('error', (err: NodeJS.ErrnoException) => err.code === 'ECONNREFUSED' ? resolve(false) : busy());
  });
}

async function waitForGateway(port: number, child?: ChildProcess) {
  for (let i = 0; i < 50; i++) {
    await delay(100);
    if (await isRunning(port)) return true;
    if (child && child.exitCode !== null) break;
  }
  return false;
}

async function start(env: Environment) {
  const port = Number(env.AGENT_GATEWAY_CODEX_PORT);
  const dir = env.AGENT_GATEWAY_CODEX_HOME;
  const address = 'http://127.0.0.1:' + port;
  if (!port) throw new Error('后台启动需使用固定端口');
  if (await isRunning(port)) return console.error('[gateway] 已运行 ' + address);
  // Prefer the installed login service. Fall back to on-demand startup if the session cannot reach it.
  let managed = false;
  try { managed = service('start', env) === true; }
  catch (err) { console.error('[gateway] 系统服务不可用，尝试后台启动 ' + (err as Error).message); }
  if (managed && await waitForGateway(port)) return console.error('[gateway] 系统服务已启动 ' + address);
  const files = logPaths(dir);
  fs.mkdirSync(files.directory, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, serverArgs, {
    detached: true, windowsHide: true, stdio: 'ignore', cwd: dir,
    env: { ...process.env, ...env },
  });
  await once(child, 'spawn');
  child.unref();
  if (!await waitForGateway(port, child)) throw new Error('启动失败，请检查 ' + files.error);
  console.error('[gateway] 启动成功 ' + address + (child.exitCode === null ? ' pid=' + child.pid : ''));
}

async function status(env: Environment) {
  const { current } = readHook();
  const hookPort = Number(current?.command.match(/['"]AGENT_GATEWAY_CODEX_PORT=(\d+)['"]/)?.[1]);
  console.log(agent.name + ' SessionStart ' + (current ? '已注册' : '未注册'));
  const state = service('status', env);
  if (!state) console.log('登录自启未安装');
  else console.log('登录自启' + (state.enabled ? '已启用' : '未启用') + '，托管进程' + (state.active ? '运行中' : '未运行'));
  const ports = new Set([hookPort, state?.port].filter((port): port is number => Boolean(port)));
  if (!ports.size) ports.add(Number(env.AGENT_GATEWAY_CODEX_PORT));
  for (const port of ports) {
    const healthy = port && await isRunning(port);
    console.log('http://127.0.0.1:' + port + (healthy ? ' 可访问' : ' 未运行'));
  }
}

async function autostart(action: string, env: Environment) {
  if (action === 'status') return status(env);
  if (action === 'uninstall') {
    service('uninstall', env);
    return console.error('[gateway] 已取消登录自启');
  }
  if (action !== 'install') throw new Error('登录自启支持 install、uninstall 或 status');
  const port = Number(env.AGENT_GATEWAY_CODEX_PORT);
  if (!port) throw new Error('登录自启需使用固定端口');
  const running = await isRunning(port);
  service('install', env, running);
  if (!await waitForGateway(port)) throw new Error('登录自启已注册，网关尚未就绪，请检查服务状态和日志');
  console.error('[gateway] 已启用登录自启 http://127.0.0.1:' + port);
}

async function main([action, ...args]: string[]) {
  if (action === '--help' || action === '-h') return console.log(help);
  if (action === '--version' || action === '-v') return console.log(version);
  if (!action || action === 'serve') {
    const { main: serve } = await import('../src/server.js');
    return serve(args);
  }
  const env = launchEnvironment(args);
  const operation = args.find(arg => !arg.startsWith('AGENT_GATEWAY_')) || 'install';
  switch (action) {
    case 'start': return start(env);
    case 'hook':
    case 'install-hook':
      if (!['install', 'uninstall'].includes(operation)) throw new Error('Hook 支持 install 或 uninstall');
      return manageHook(env, operation === 'uninstall');
    case 'install-macos':
      if (process.platform !== 'darwin') throw new Error('launchd 仅适用于 macOS');
      return autostart(operation, env);
    case 'autostart': return autostart(operation, env);
    default: throw new Error('Unknown command: ' + action + '\n' + help);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(err => {
    console.error('[gateway] ' + err.message);
    process.exitCode = 1;
  });
}

export { hookCommand };
