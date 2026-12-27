import path from 'node:path';
import { readdirSync } from 'node:fs';
import esbuild from 'esbuild';

const absWorkingDir = path.resolve(__dirname, '..');
const sourceDirs = ['src', 'scripts', 'test', 'test-support'];
const nodeEntries = Object.fromEntries(sourceDirs.flatMap(dir =>
  readdirSync(path.join(absWorkingDir, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => {
      const source = path.relative(absWorkingDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      return [source.slice(0, -3), source];
    }),
));
nodeEntries['scripts/gateway-cli'] = 'cli/gateway-cli.ts';

async function build() {
  await Promise.all([
    esbuild.build({
      absWorkingDir,
      entryPoints: nodeEntries,
      outdir: '.',
      platform: 'node',
      format: 'cjs',
      target: 'node22',
    }),
    esbuild.build({
      absWorkingDir,
      entryPoints: { dashboard: 'web/dashboard.ts', admin: 'web/admin.tsx' },
      outdir: 'public/assets',
      outExtension: { '.js': '.mjs' },
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      bundle: true,
      minify: true,
      legalComments: 'eof',
      define: { 'process.env.NODE_ENV': '"production"' },
    }),
  ]);
}

build().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
