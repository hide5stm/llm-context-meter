import { access, cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { build, context } from 'esbuild';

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
  await cp('LICENSE', path.join(outdir, 'LICENSE'));
  await cp('THIRD_PARTY_LICENSES.txt', path.join(outdir, 'THIRD_PARTY_LICENSES.txt'));
  await cp('src/popup/popup.html', path.join(outdir, 'popup.html'));
  await cp('src/popup/popup.css', path.join(outdir, 'popup.css'));
  await cp('src/importer/importer.html', path.join(outdir, 'importer.html'));
  await cp('src/importer/importer.css', path.join(outdir, 'importer.css'));
  if (await exists('icons')) {
    await cp('icons', path.join(outdir, 'icons'), { recursive: true });
  }
}

const options = {
  entryPoints: {
    content: 'src/content/index.ts',
    background: 'src/background/index.ts',
    popup: 'src/popup/popup.ts',
    importer: 'src/importer/importer.ts',
    'importer-worker': 'src/importer/worker.ts',
  },
  bundle: true,
  outdir,
  format: 'iife',
  platform: 'browser',
  target: ['chrome114'],
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  legalComments: 'eof',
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
