import { build, context } from 'esbuild';
import { cp, mkdir, rm, access } from 'node:fs/promises';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const outdir = 'dist';

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyStatic() {
  await mkdir(outdir, { recursive: true });
  await cp('manifest.json', path.join(outdir, 'manifest.json'));
  await cp('src/popup/popup.html', path.join(outdir, 'popup.html'));
  await cp('src/popup/popup.css', path.join(outdir, 'popup.css'));
  if (await exists('icons')) {
    await cp('icons', path.join(outdir, 'icons'), { recursive: true });
  }
}

const options = {
  entryPoints: {
    content: 'src/content/index.ts',
    background: 'src/background/index.ts',
    popup: 'src/popup/popup.ts',
  },
  bundle: true,
  outdir,
  format: 'iife',
  platform: 'browser',
  target: ['chrome114'],
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  legalComments: 'none',
  logLevel: 'info',
};

if (watch) {
  await copyStatic();
  const ctx = await context(options);
  await ctx.watch();
  console.log('\nWatching for changes... (popup.html / popup.css changes require a rebuild)');
} else {
  await rm(outdir, { recursive: true, force: true });
  await copyStatic();
  await build(options);
  console.log('\nBuilt extension into ./dist');
}
