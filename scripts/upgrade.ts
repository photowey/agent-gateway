import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { name, version } from '../package.json';

function runNpm(args: string[], inheritOutput = false) {
  const windows = process.platform === 'win32';
  // npm.cmd needs a shell on Windows. All arguments are fixed tokens or a validated release version.
  const result = spawnSync(windows ? ['npm.cmd', ...args].join(' ') : 'npm', windows ? [] : args, {
    cwd: os.homedir(),
    shell: windows,
    stdio: inheritOutput ? 'inherit' : 'pipe',
    timeout: inheritOutput ? undefined : 30_000,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = result.stderr?.trim();
    throw new Error(`npm ${args[0]} failed (${result.signal ?? result.status})${details ? '\n' + details : ''}`);
  }
  return result.stdout?.trim() ?? '';
}

function isNewerRelease(latest: string) {
  const [core, prerelease] = version.split('+', 1)[0].split('-', 2);
  const installed = core.split('.').map(Number);
  const candidate = latest.split('.').map(Number);
  const firstDifference = candidate.findIndex((part, index) => part !== installed[index]);
  if (firstDifference === -1) return prerelease !== undefined;
  return candidate[firstDifference] > installed[firstDifference];
}

export function upgrade(args: string[]) {
  const usage = 'Usage: agent-gateway upgrade';
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return console.log(usage);
  if (args.length) throw new Error(usage);

  const modules = runNpm(['root', '--global']);
  const installed = path.join(modules, name);
  if (!path.isAbsolute(modules) || !fs.lstatSync(installed, { throwIfNoEntry: false })?.isDirectory() ||
    fs.realpathSync.native(installed) !== fs.realpathSync.native(path.join(__dirname, '..'))) {
    throw new Error('Run aga upgrade from the active global npm installation of ' + name + '.');
  }

  const latest: unknown = JSON.parse(runNpm(['view', name + '@latest', 'version', '--global', '--json', '--prefer-online']));
  if (typeof latest !== 'string' || !/^\d+\.\d+\.\d+$/.test(latest)) {
    throw new Error('The npm latest tag must identify a stable release.');
  }
  if (!isNewerRelease(latest)) {
    console.log('No newer release available. Installed %s, npm latest %s.', version, latest);
    return;
  }

  console.log('Updating %s from %s to %s.', name, version, latest);
  runNpm(['install', '--global', '--engine-strict', name + '@' + latest], true);
  const updated = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
  if (updated.version !== latest) throw new Error('npm finished but the active global installation did not update.');
  console.log('Upgraded %s to %s. A running gateway loads the update on its next restart.', name, latest);
}
