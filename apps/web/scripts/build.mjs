import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webDir, '../..');
const tmpDir = path.join(repoRoot, '.tmp', 'vite-build');

fs.mkdirSync(tmpDir, { recursive: true });

const require = createRequire(import.meta.url);
const vitePkgPath = require.resolve('vite/package.json');
const viteBin = path.join(path.dirname(vitePkgPath), 'bin', 'vite.js');

const result = spawnSync(process.execPath, [viteBin, 'build', ...process.argv.slice(2)], {
  cwd: webDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    TEMP: tmpDir,
    TMP: tmpDir,
    TMPDIR: tmpDir,
  },
});

try {
  fs.rmSync(tmpDir, { recursive: true, force: true });
} catch {
  // Best-effort cleanup of local build temp dir
}

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 0);
