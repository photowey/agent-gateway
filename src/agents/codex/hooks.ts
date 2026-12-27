import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import writeFile from '../../../scripts/write-file';
import { windowsArguments } from '../../../scripts/autostart/windows';

const cliPath = path.resolve(__dirname, '../../../scripts/gateway-cli.js');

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
  catch { throw new Error('请检查 hooks.json 格式 ' + file); }
  const hooks = (data.hooks ??= {});
  const entries = (hooks.SessionStart ??= []);
  const current = entries.flatMap(entry => entry.hooks || []).find(isGatewayHook);
  return { file, data, entries, current };
}

function manageHook(env, uninstall) {
  const { file, data, entries, current } = readHook();
  if (uninstall) {
    if (!current) return console.error('[hook] 未安装');
    data.hooks.SessionStart = entries.filter(entry => {
      if (!entry.hooks?.some(isGatewayHook)) return true;
      entry.hooks = entry.hooks.filter(hook => !isGatewayHook(hook));
      return entry.hooks.length > 0;
    });
  } else {
    const command = hookCommand(env);
    if (current?.command === command) return console.error('[hook] 已安装');
    if (current) current.command = command;
    else entries.push({ matcher: '', hooks: [{ type: 'command', command }] });
  }
  writeFile(file, JSON.stringify(data, null, 2) + '\n');
  console.error('[hook] ' + (uninstall ? '已卸载' : '已注册') + ' Agent Gateway SessionStart ' + file);
}

export { hookCommand, manageHook, readHook };
