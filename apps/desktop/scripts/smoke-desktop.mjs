import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
let exePath = '';
let allowNoSandbox = false;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--exe' && args[i + 1]) {
    exePath = path.resolve(args[i + 1]);
    i += 1;
  } else if (arg.startsWith('--exe=')) {
    exePath = path.resolve(arg.slice('--exe='.length));
  } else if (arg === '--no-sandbox') {
    allowNoSandbox = true;
  }
}

if (!exePath) {
  const releaseExe = path.join(desktopDir, 'release', 'win-unpacked', '圈圈划划.exe');
  if (fs.existsSync(releaseExe)) {
    exePath = releaseExe;
  } else {
    const devElectron = path.join(
      desktopDir,
      'node_modules',
      'electron',
      'dist',
      process.platform === 'win32' ? 'electron.exe' : 'electron',
    );
    exePath = devElectron;
  }
}

if (!fs.existsSync(exePath)) {
  console.error(`[desktop:smoke] Executable not found: ${exePath}`);
  process.exit(1);
}

const isDevElectron = path.basename(exePath).toLowerCase().startsWith('electron');

// Never write to C:\Users\...\AppData\Local\Temp (can trigger EPERM in restricted sandboxes).
const baseTmpRoot = process.env.MARKLOOP_SMOKE_BASE_DIR
  ? path.resolve(process.env.MARKLOOP_SMOKE_BASE_DIR)
  : path.join(desktopDir, '.smoke-tmp');
fs.mkdirSync(baseTmpRoot, { recursive: true });
const smokeRoot = fs.mkdtempSync(path.join(baseTmpRoot, 'run-'));
const smokeVault = path.join(smokeRoot, 'vault');
const smokeChildTmp = path.join(smokeRoot, 'tmp');
const smokeOut = path.join(smokeRoot, 'smoke.out');
fs.mkdirSync(smokeVault, { recursive: true });
fs.mkdirSync(smokeChildTmp, { recursive: true });

const spawnArgs = [];
if (isDevElectron) {
  spawnArgs.push(desktopDir);
}
if (allowNoSandbox) {
  spawnArgs.push('--no-sandbox');
}

let result;
let rawOut = '';
try {
  result = spawnSync(exePath, spawnArgs, {
    cwd: isDevElectron ? desktopDir : path.dirname(exePath),
    encoding: 'utf8',
    timeout: 45_000,
    env: {
      ...process.env,
      TEMP: smokeChildTmp,
      TMP: smokeChildTmp,
      LEARNING_OS_SMOKE_TEST: '1',
      LEARNING_OS_VAULT_DIR: smokeVault,
      LEARNING_OS_SMOKE_OUT: smokeOut,
    },
  });

  rawOut = fs.existsSync(smokeOut)
    ? fs.readFileSync(smokeOut, 'utf8').trim()
    : `${result.stdout || ''}\n${result.stderr || ''}`.trim();
} finally {
  try {
    fs.rmSync(smokeRoot, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
  try {
    if (
      !process.env.MARKLOOP_SMOKE_BASE_DIR &&
      fs.existsSync(baseTmpRoot) &&
      fs.readdirSync(baseTmpRoot).length === 0
    ) {
      fs.rmSync(baseTmpRoot, { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup
  }
}

let parsed = null;
const okPrefix = '[DESKTOP_SMOKE_OK] ';
const failPrefix = '[DESKTOP_SMOKE_FAIL] ';
for (const line of rawOut.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (trimmed.startsWith(okPrefix)) {
    parsed = JSON.parse(trimmed.slice(okPrefix.length));
    break;
  }
  if (trimmed.startsWith(failPrefix)) {
    parsed = JSON.parse(trimmed.slice(failPrefix.length));
    break;
  }
}

const checks = {
  exitCodeZero: Boolean(result && result.status === 0),
  ok: Boolean(parsed && parsed.ok === true),
  consoleErrorCountZero: Boolean(parsed && parsed.consoleErrorCount === 0),
  rootTextOk: Boolean(parsed && typeof parsed.rootTextLen === 'number' && parsed.rootTextLen >= 120),
  hasFloatSticky: Boolean(parsed && parsed.hasFloatSticky === true),
  floatStickyIpcOk: Boolean(parsed && parsed.floatStickyIpcOk === true),
  stickyPinToggleOk: Boolean(parsed && parsed.stickyPinToggleOk === true),
  hasDesktopPetBridge: Boolean(parsed && parsed.hasDesktopPetBridge === true),
  desktopPetIpcOk: Boolean(parsed && parsed.desktopPetIpcOk === true),
  desktopPetFallbackSvgOk: Boolean(parsed && parsed.desktopPetFallbackSvgOk === true),
  desktopPetCustomPngOk: Boolean(parsed && parsed.desktopPetCustomPngOk === true),
  closeBehaviorIpcOk: Boolean(parsed && parsed.closeBehaviorIpcOk === true),
};

const allPass = Object.values(checks).every(Boolean);
console.log(
  JSON.stringify(
    {
      pass: allPass,
      exitCode: result ? result.status : null,
      checks,
      summary: parsed,
    },
    null,
    2,
  ),
);

process.exit(allPass ? 0 : 1);
