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
import { upgrade } from '../scripts/upgrade';

type Environment = ReturnType<typeof launchEnvironment>;
type ServiceAction = 'start' | 'status' | 'install' | 'uninstall';
type ServiceStatus = { enabled: boolean; active: boolean; port: number };

const agent = resolveAgent();
const help = [
  'Usage: agent-gateway [command] (alias: aga)',
  '',
  '  serve                         Run in the foreground (default)',
  '  start                         Start in the background',
  '  import [config.json]          Import legacy configuration into a new SQLite database',
  '  upgrade                      Install a newer release from npm',
  '  hook <install|uninstall>        Manage Codex gateway startup hooks',
  '  autostart <install|uninstall|status>',
  '                                Manage system login startup',
  '  --help                        Show this help',
  '  --version                     Show the package version',
].join('\n');
const importUsage = 'Usage: agent-gateway import [config.json]';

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
    default: throw new Error('Login autostart is not supported on ' + process.platform);
  }
}

// Confirm the gateway owns the port by probing its local health endpoint.
function isRunning(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const busy = () => reject(new Error('Port ' + port + ' is in use by another service or the gateway is unresponsive'));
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
  if (!port) throw new Error('Background startup requires a fixed port');
  if (await isRunning(port)) return console.error('[gateway] Already running at ' + address);
  // Prefer the installed login service. Fall back to on-demand startup if the session cannot reach it.
  let managed = false;
  try { managed = service('start', env) === true; }
  catch (err) { console.error('[gateway] System service unavailable, trying background startup. ' + (err as Error).message); }
  if (managed && await waitForGateway(port)) return console.error('[gateway] System service started at ' + address);
  const files = logPaths(dir);
  fs.mkdirSync(files.directory, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, serverArgs, {
    detached: true, windowsHide: true, stdio: 'ignore', cwd: dir,
    env: { ...process.env, ...env },
  });
  await once(child, 'spawn');
  child.unref();
  if (!await waitForGateway(port, child)) throw new Error('Startup failed. Check ' + files.error);
  console.error('[gateway] Started at ' + address + (child.exitCode === null ? ' pid=' + child.pid : ''));
}

async function status(env: Environment) {
  const { registrations } = readHook();
  const ports = new Set<number>();
  for (const { event, current } of registrations) {
    const port = Number(current?.command.match(/['"]AGENT_GATEWAY_CODEX_PORT=(\d+)['"]/)?.[1]);
    if (port) ports.add(port);
    console.log(agent.name + ' ' + event + ' ' + (current ? 'registered' : 'not registered'));
  }
  const state = service('status', env);
  if (!state) console.log('Login autostart is not installed');
  else console.log('Login autostart is ' + (state.enabled ? 'enabled' : 'disabled') +
    '. Managed service is ' + (state.active ? 'running' : 'stopped'));
  if (state?.port) ports.add(state.port);
  if (!ports.size) ports.add(Number(env.AGENT_GATEWAY_CODEX_PORT));
  for (const port of ports) {
    const healthy = port && await isRunning(port);
    console.log('http://127.0.0.1:' + port + (healthy ? ' reachable' : ' not running'));
  }
}

async function autostart(action: string, env: Environment) {
  if (action === 'status') return status(env);
  if (action === 'uninstall') {
    service('uninstall', env);
    return console.error('[gateway] Login autostart removed');
  }
  if (action !== 'install') throw new Error('Autostart supports install, uninstall, or status');
  const port = Number(env.AGENT_GATEWAY_CODEX_PORT);
  if (!port) throw new Error('Login autostart requires a fixed port');
  const running = await isRunning(port);
  service('install', env, running);
  if (!await waitForGateway(port)) throw new Error('Login autostart is registered, but the gateway is not ready. Check the service status and logs.');
  console.error('[gateway] Login autostart enabled at http://127.0.0.1:' + port);
}

async function importConfig(args: string[], env: Environment) {
  const [file, extra] = args.filter(arg => !/^AGENT_GATEWAY_[A-Z_]+=/.test(arg));
  if (extra === undefined && (file === '--help' || file === '-h')) return console.log(importUsage);
  if (extra !== undefined || file === '' || file?.startsWith('-')) throw new Error(importUsage);
  const dbPath = env.AGENT_GATEWAY_CODEX_DB;
  const configPath = file === undefined ? env.AGENT_GATEWAY_CODEX_CONFIG : path.resolve(file);
  const authPath = path.join(path.dirname(configPath), 'web-auth.json');
  const { openGatewayDatabase } = await import('../src/config/database.js');
  openGatewayDatabase({ dbPath, configPath, authPath, requireLegacyImport: true }).close();
  console.log('Imported %s into %s', configPath, dbPath);
}

async function main([action, ...args]: string[]) {
  if (action === '--help' || action === '-h') return console.log(help);
  if (action === '--version' || action === '-v') return console.log(version);
  if (action === 'upgrade') return upgrade(args);
  if (!action || action === 'serve') {
    const { main: serve } = await import('../src/server.js');
    return serve(args);
  }
  const env = launchEnvironment(args);
  const operation = args.find(arg => !arg.startsWith('AGENT_GATEWAY_')) || 'install';
  switch (action) {
    case 'start': return start(env);
    case 'import': return importConfig(args, env);
    case 'hook':
    case 'install-hook':
      if (!['install', 'uninstall'].includes(operation)) throw new Error('Hook supports install or uninstall');
      return manageHook(env, operation === 'uninstall');
    case 'install-macos':
      if (process.platform !== 'darwin') throw new Error('launchd is only available on macOS');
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
