import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import writeFile from '../write-file';

const unit = 'agent-gateway.service';
const marker = '# Managed by Agent Gateway';

function systemctl(...args) {
  const env = { ...process.env };
  // Non-login shells launched by desktop apps may lack the user bus directory.
  const runtime = '/run/user/' + process.getuid?.();
  if (!env.XDG_RUNTIME_DIR && fs.existsSync(runtime + '/bus')) env.XDG_RUNTIME_DIR = runtime;
  return execFileSync('systemctl', ['--user', ...args], {
    env, encoding: 'utf8', stdio: 'pipe', timeout: 10000,
  });
}

function definition(serverPath, env) {
  // systemd expands percent specifiers in all fields and dollar variables only in ExecStart arguments.
  const quote = value => JSON.stringify(value.replaceAll('%', '%%'));
  const command = [process.execPath, serverPath].map(arg => quote(arg).replaceAll('$', () => '$$'));
  const variables = Object.entries(env).map(([key, value]) => 'Environment=' + quote(key + '=' + value));
  return [
    marker, '[Unit]', 'Description=Agent Gateway', '',
    '[Service]', 'Type=exec', 'ExecStart=' + command.join(' '), ...variables,
    'Restart=on-failure', 'RestartSec=3', '',
    '[Install]', 'WantedBy=default.target', '',
  ].join('\n');
}

export default function linux(action, { env, serverPath, running }) {
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const file = path.join(config, 'systemd', 'user', unit);
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (previous === null && action !== 'install') return null;
  if (previous !== null && !previous.startsWith(marker + '\n')) {
    throw new Error('A service with the same name is managed by another program: ' + file);
  }
  const state = systemctl('show', unit, '--property=UnitFileState,ActiveState,FragmentPath');
  const source = /^FragmentPath=(.+)$/m.exec(state)?.[1];
  if (source && source !== file) throw new Error('A service with the same name already exists: ' + source);
  const enabled = /^UnitFileState=enabled$/m.test(state);
  const active = /^ActiveState=(active|activating)$/m.test(state);
  const port = Number(/^Environment="AGENT_GATEWAY_CODEX_PORT=(\d+)"$/m.exec(previous || '')?.[1]);

  if (action === 'status') return { enabled, active, port };
  if (action === 'start') {
    if (!enabled || port !== Number(env.AGENT_GATEWAY_CODEX_PORT)) return false;
    systemctl('start', unit);
    return true;
  }
  if (action === 'uninstall') {
    systemctl('disable', '--now', unit);
    fs.rmSync(file, { force: true });
    systemctl('daemon-reload');
    return;
  }

  const next = definition(serverPath, env);
  writeFile(file, next);
  let reloaded = false;
  try {
    systemctl('daemon-reload');
    reloaded = true;
    systemctl('enable', unit);
    if (active && previous !== next) systemctl('restart', unit);
    else if (!running) systemctl('start', unit);
  } catch (err) {
    // Restore the previous unit definition and enablement state so installation can be retried.
    try {
      if (reloaded && !enabled) systemctl('disable', unit);
    } finally {
      if (previous === null) fs.rmSync(file, { force: true });
      else writeFile(file, previous);
    }
    if (!reloaded) throw err;
    systemctl('daemon-reload');
    if (active) systemctl('start', unit);
    throw err;
  }
}
