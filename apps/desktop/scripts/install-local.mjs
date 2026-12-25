import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const sourceDir = path.join(desktopDir, 'release', 'win-unpacked');

const args = process.argv.slice(2);
let customDir = process.env.MARKLOOP_INSTALL_DIR || '';
let portable = false;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--dir' && args[i + 1]) {
    customDir = args[i + 1];
    i += 1;
  } else if (arg.startsWith('--dir=')) {
    customDir = arg.slice('--dir='.length);
  } else if (arg === '--portable') {
    portable = true;
  }
}

if (!fs.existsSync(sourceDir)) {
  console.error(
    `[desktop:install] Unpacked release missing at ${sourceDir}. Run "npm run desktop:pack" first.`,
  );
  process.exit(1);
}

let targetDir = customDir ? path.resolve(customDir) : '';
if (!targetDir) {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    console.error(
      '[desktop:install] Pass --dir <path> (or set MARKLOOP_INSTALL_DIR / LOCALAPPDATA).',
    );
    process.exit(1);
  }
  targetDir = path.join(localAppData, 'Programs', 'MarkLoop');
}

fs.mkdirSync(targetDir, { recursive: true });

// Preserve portable user data (MarkLoopData/ and portable.flag) across in-place upgrades
for (const entry of fs.readdirSync(targetDir)) {
  if (entry === 'MarkLoopData' || entry === 'portable.flag') continue;
  try {
    fs.rmSync(path.join(targetDir, entry), { recursive: true, force: true });
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
      console.error(
        `[desktop:install] Target file is in use (${entry}). Close any running "圈圈划划" window and retry.`,
      );
      process.exit(1);
    }
    throw err;
  }
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

copyDirRecursive(sourceDir, targetDir);

if (portable) {
  fs.mkdirSync(path.join(targetDir, 'MarkLoopData'), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, 'portable.flag'),
    'MarkLoop portable mode: userData and vault stay inside ./MarkLoopData\n',
    'utf8',
  );
}

const exePath = path.join(targetDir, '圈圈划划.exe');
console.log(`[desktop:install] Installed MarkLoop (圈圈划划) to ${targetDir}`);
if (portable) {
  console.log(`[desktop:install] Portable mode enabled: data stored in ${path.join(targetDir, 'MarkLoopData')}`);
}
if (fs.existsSync(exePath)) {
  console.log(`[desktop:install] Ready to launch: ${exePath}`);
}
