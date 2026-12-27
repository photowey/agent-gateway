import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pkg from '../package.json';

test('The npm CLI exposes help and version outside the project directory', () => {
  const root = path.resolve(__dirname, '..');
  const cli = path.join(root, 'scripts', 'gateway-cli.js');
  assert.equal(path.resolve(root, pkg.bin['agent-gateway']), cli);
  assert.equal(path.resolve(root, pkg.bin.aga), cli);
  assert.equal(pkg.publishConfig?.access, 'public');
  const checks: [string, RegExp][] = [['--help', /agent-gateway.*autostart/s], ['--version', new RegExp(pkg.version)]];
  for (const [arg, expected] of checks) {
    const result = spawnSync(process.execPath, [cli, arg], { cwd: __dirname, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, expected);
  }
});
