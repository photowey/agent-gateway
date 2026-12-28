import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json';

test('The npm CLI exposes help and version outside the project directory', () => {
  const root = path.resolve(__dirname, '..');
  const cli = path.join(root, 'scripts', 'gateway-cli.js');
  assert.equal(path.resolve(root, pkg.bin['agent-gateway']), cli);
  assert.equal(path.resolve(root, pkg.bin.aga), cli);
  assert.equal(pkg.publishConfig?.access, 'public');
  const checks: [string, RegExp][] = [
    ['--help', /agent-gateway.*import \[config\.json\].*upgrade.*autostart/s],
    ['--version', new RegExp(pkg.version)],
  ];
  for (const [arg, expected] of checks) {
    const result = spawnSync(process.execPath, [cli, arg], { cwd: __dirname, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, expected);
  }
});

test('The CLI upgrades only its own global npm installation and skips equal or older versions', t => {
  const root = path.resolve(__dirname, '..');
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway upgrade '));
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 }));
  const bin = path.join(sandbox, 'bin');
  const modules = path.join(sandbox, 'global', 'node_modules');
  const installed = path.join(modules, pkg.name);
  const cli = path.join(installed, pkg.bin.aga);
  const manifest = path.join(installed, 'package.json');
  const log = path.join(sandbox, 'npm.jsonl');
  fs.mkdirSync(bin);
  fs.mkdirSync(installed, { recursive: true });
  for (const folder of ['scripts', 'src']) fs.cpSync(path.join(root, folder), path.join(installed, folder), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), manifest);
  const mock = path.join(bin, 'npm');
  fs.writeFileSync(mock, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FIXTURE_NPM_LOG, JSON.stringify(args) + '\\n');
switch (args[0]) {
  case 'root':
    console.log(process.env.FIXTURE_NPM_ROOT);
    break;
  case 'view':
    console.log(JSON.stringify(process.env.FIXTURE_NPM_LATEST));
    break;
  case 'install': {
    const file = path.join(process.env.FIXTURE_NPM_ROOT, ${JSON.stringify(pkg.name)}, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    pkg.version = process.env.FIXTURE_NPM_LATEST;
    fs.writeFileSync(file, JSON.stringify(pkg));
    break;
  }
  default: process.exitCode = 1;
}
`, { mode: 0o755 });
  fs.writeFileSync(mock + '.cmd', '@"' + process.execPath + '" "%~dp0npm" %*\r\n');
  const env = { ...process.env, HOME: sandbox, USERPROFILE: sandbox, FIXTURE_NPM_ROOT: modules, FIXTURE_NPM_LOG: log };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  const run = (entry: string, latest: string) => spawnSync(process.execPath, [entry, 'upgrade'], {
    cwd: sandbox, encoding: 'utf8', timeout: 10000,
    env: { ...env, PATH: bin + path.delimiter + process.env.PATH, FIXTURE_NPM_LATEST: latest },
  });
  const npmCalls = (): string[][] => fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));

  const local = run(path.join(root, pkg.bin.aga), pkg.version);
  assert.equal(local.status, 1, local.stderr);
  assert.match(local.stderr, /global npm installation/i);
  assert.deepEqual(npmCalls().map(args => args[0]), ['root']);

  for (const latest of [pkg.version, '0.0.0']) {
    const unchanged = run(cli, latest);
    assert.equal(unchanged.status, 0, unchanged.stderr);
    assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, pkg.version);
    assert.equal(npmCalls().some(args => args[0] === 'install'), false);
  }

  const newer = (Number(pkg.version.split('.')[0]) + 1) + '.0.0';
  const upgraded = run(cli, newer);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.match(upgraded.stdout, new RegExp('Upgraded.*' + newer.replaceAll('.', '\\.')));
  const install = npmCalls().filter(args => args[0] === 'install');
  assert.equal(install.length, 1);
  assert.ok(install[0].includes('--global'));
  assert.ok(install[0].includes(pkg.name + '@' + newer));
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, newer);
});
