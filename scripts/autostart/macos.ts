import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import writeFile from '../write-file';

// Reuse the existing LaunchAgent label to keep a single registration across upgrades.
const label = 'com.codex.gateway';

export default function macos(action, { env, serverPath }) {
  const domain = 'gui/' + process.getuid?.();
  const target = domain + '/' + label;
  const file = path.join(os.homedir(), 'Library', 'LaunchAgents', label + '.plist');
  const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!previous && action !== 'install') return null;
  const old = previous && JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
  if (old && (old.Label !== label || !old.EnvironmentVariables?.AGENT_GATEWAY_CODEX_PORT)) {
    throw new Error('A service with the same name is managed by another program: ' + file);
  }
  const state = spawnSync('launchctl', ['print', target], { encoding: 'utf8' });
  if (state.error) throw state.error;
  const loaded = state.status === 0;
  const port = Number(old?.EnvironmentVariables.AGENT_GATEWAY_CODEX_PORT);
  if (action === 'status') return { enabled: loaded, active: /state = running/.test(state.stdout), port };
  if (action === 'start') {
    if (!loaded || port !== Number(env.AGENT_GATEWAY_CODEX_PORT)) return false;
    execFileSync('launchctl', ['kickstart', target]);
    return true;
  }
  if (action === 'uninstall') {
    if (loaded) execFileSync('launchctl', ['bootout', target]);
    fs.rmSync(file, { force: true });
    return;
  }

  const dir = env.AGENT_GATEWAY_CODEX_HOME;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const plist = {
    Label: label, ProgramArguments: [process.execPath, serverPath],
    RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, WorkingDirectory: dir,
    EnvironmentVariables: env,
  };
  const next = execFileSync('plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(plist) });
  if (loaded && previous?.equals(next)) {
    if (!/state = running/.test(state.stdout)) execFileSync('launchctl', ['kickstart', target]);
    return;
  }
  if (loaded && previous) execFileSync('launchctl', ['bootout', target]);
  try {
    writeFile(file, next);
    execFileSync('launchctl', ['bootstrap', domain, file]);
  } catch (err) {
    if (previous) writeFile(file, previous);
    else fs.rmSync(file, { force: true });
    if (loaded && previous) execFileSync('launchctl', ['bootstrap', domain, file]);
    throw err;
  }
}
