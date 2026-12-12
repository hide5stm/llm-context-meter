import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';

const outdir = 'dist-test';
await rm(outdir, { recursive: true, force: true });

await build({
  entryPoints: ['tests/run.ts'],
  bundle: true,
  outfile: `${outdir}/run.mjs`,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  logLevel: 'warning',
});

const result = spawnSync(process.execPath, [`${outdir}/run.mjs`], { stdio: 'inherit' });
process.exit(result.status ?? 1);
