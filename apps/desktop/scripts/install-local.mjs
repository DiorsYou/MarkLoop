import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const sourceDir = path.join(desktopDir, 'release', 'win-unpacked');

const localAppData = process.env.LOCALAPPDATA;
if (!localAppData) {
  console.error('[desktop:install] LOCALAPPDATA is not set. This installer script targets Windows.');
  process.exit(1);
}

if (!fs.existsSync(sourceDir)) {
  console.error(
    `[desktop:install] Unpacked release missing at ${sourceDir}. Run "npm run desktop:pack" first.`,
  );
  process.exit(1);
}

const targetDir = path.join(localAppData, 'Programs', 'MarkLoop');
fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });
fs.cpSync(sourceDir, targetDir, { recursive: true });

const exePath = path.join(targetDir, '圈圈划划.exe');
console.log(`[desktop:install] Installed MarkLoop (圈圈划划) to ${targetDir}`);
if (fs.existsSync(exePath)) {
  console.log(`[desktop:install] Ready to launch: ${exePath}`);
}
