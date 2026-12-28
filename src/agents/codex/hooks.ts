import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import writeFile from '../../../scripts/write-file';
import { windowsArguments } from '../../../scripts/autostart/windows';

const cliPath = path.resolve(__dirname, '../../../scripts/gateway-cli.js');
const gatewayHookEvents = ['SessionStart', 'UserPromptSubmit'] as const;

// Save absolute paths at install time so hooks work from any directory or a non-login shell.
function hookCommand(env, platform = process.platform, node = process.execPath, cli = cliPath) {
  const command = [node, cli, 'start'];
  if (platform === 'win32') {
    return 'cmd.exe /d /s /c "' + windowsArguments(command, env) + '"';
  }
  const args = [...command, ...Object.entries(env).map(([key, value]) => key + '=' + value)];
  return args.map(arg => "'" + arg.replaceAll("'", "'\\''") + "'").join(' ');
}

function isGatewayHook(hook) {
  return hook.type === 'command' && /[/\\]gateway-cli\.js['"]\s+['"]start['"]/.test(hook.command) &&
    hook.command.includes('AGENT_GATEWAY_CODEX_HOME=');
}

function readHook() {
  const file = path.join(os.homedir(), '.codex', 'hooks.json');
  const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}';
  let data;
  try { data = JSON.parse(content); }
  catch { throw new Error('Invalid JSON in ' + file); }
  const hooks = (data.hooks ??= {});
  const registrations = gatewayHookEvents.map(event => {
    const entries = hooks[event] ?? [];
    const current = entries.flatMap(entry => entry.hooks || []).find(isGatewayHook);
    return { event, entries, current };
  });
  return { file, data, hooks, registrations };
}

function manageHook(env, uninstall) {
  const { file, data, hooks, registrations } = readHook();
  const command = hookCommand(env);
  let changed = false;
  for (const { event, entries, current } of registrations) {
    if (uninstall) {
      if (!current) continue;
      hooks[event] = entries.filter(entry => {
        if (!entry.hooks?.some(isGatewayHook)) return true;
        entry.hooks = entry.hooks.filter(hook => !isGatewayHook(hook));
        return entry.hooks.length > 0;
      });
    } else {
      if (current?.command === command) continue;
      if (current) current.command = command;
      else hooks[event] = [...entries, { matcher: '', hooks: [{ type: 'command', command }] }];
    }
    changed = true;
  }
  if (!changed) return console.error('[hook] ' + (uninstall ? 'Not installed' : 'Already installed'));
  writeFile(file, JSON.stringify(data, null, 2) + '\n');
  console.error('[hook] ' + (uninstall ? 'Removed' : 'Registered') + ' Agent Gateway ' + gatewayHookEvents.join(', ') + ' ' + file);
}

export { hookCommand, manageHook, readHook };
