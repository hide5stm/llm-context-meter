import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const version = String(pkg.version ?? '0.0.0');
const outDir = 'artifacts';
const zipPath = path.resolve(outDir, `llm-context-meter-v${version}.zip`);

if (!existsSync('dist')) {
  console.error('dist/ が見つかりません。先に `npm run build` を実行してください。');
  process.exit(1);
}

rmSync(zipPath, { force: true });
mkdirSync(outDir, { recursive: true });

try {
  execFileSync('zip', ['-r', zipPath, '.'], { cwd: 'dist', stdio: 'inherit' });
} catch (error) {
  console.error(
    'zip コマンドの実行に失敗しました。zip がインストールされているか確認してください。',
  );
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

console.log(`Created ${zipPath}`);
