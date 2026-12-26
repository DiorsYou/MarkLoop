import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '../..');
const tmpDir = path.join(repoRoot, '.tmp', 'electron-builder');
const releaseDir = path.join(desktopDir, 'release');

fs.mkdirSync(tmpDir, { recursive: true });
fs.rmSync(releaseDir, { recursive: true, force: true });

const require = createRequire(import.meta.url);
const builderPkgPath = require.resolve('electron-builder/package.json');
const builderBin = path.join(path.dirname(builderPkgPath), 'out', 'cli', 'cli.js');

const isCi = process.env.CI === 'true';
const args = process.argv.slice(2);
const builderEnv = {
  ...process.env,
  TEMP: tmpDir,
  TMP: tmpDir,
  TMPDIR: tmpDir,
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
};
if (!isCi) {
  builderEnv.ELECTRON_MIRROR =
    process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
  builderEnv.ELECTRON_CUSTOM_DIR = process.env.ELECTRON_CUSTOM_DIR || '{{ version }}';
  builderEnv.ELECTRON_BUILDER_BINARIES_MIRROR =
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||
    'https://npmmirror.com/mirrors/electron-builder-binaries/';
}

const result = spawnSync(process.execPath, [builderBin, ...args], {
  cwd: desktopDir,
  stdio: 'inherit',
  env: builderEnv,
});

if (result.error) {
  console.error('[desktop:pack] Failed to spawn electron-builder:', result.error);
  process.exit(1);
}

process.exit(result.status ?? 0);
