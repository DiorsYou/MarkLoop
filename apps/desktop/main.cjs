'use strict';

const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  screen,
  session,
  shell,
} = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const IS_SMOKE_TEST = process.env.LEARNING_OS_SMOKE_TEST === '1';
const PREFERRED_PORT = Number(process.env.LEARNING_OS_PORT || process.env.PORT || 3456);

function safeStdout(text) {
  try {
    if (process.stdout && process.stdout.writable) {
      process.stdout.write(text);
    }
  } catch {
    // Windows GUI executables launched from Explorer have no attached console stdout
  }
}

function safeStderr(text) {
  try {
    if (process.stderr && process.stderr.writable) {
      process.stderr.write(text);
    }
  } catch {
    // Ignore detached stderr write errors in GUI mode
  }
}

/**
 * Resolve a guaranteed-writable `userData` directory using pure Node fs BEFORE
 * calling `app.getPath('userData')` (which can abort in Electron 35 if default
 * `%APPDATA%` is restricted/unwritable).
 */
function resolveWritableUserDataDir() {
  if (IS_SMOKE_TEST) {
    const smokeBase = process.env.LEARNING_OS_VAULT_DIR || process.env.VAULT_DIR;
    if (smokeBase && smokeBase.trim()) {
      const smokeUserData = path.join(path.resolve(smokeBase.trim()), '.electron-user-data');
      fs.mkdirSync(smokeUserData, { recursive: true });
      return smokeUserData;
    }
  }

  if (process.env.LEARNING_OS_USER_DATA_DIR && process.env.LEARNING_OS_USER_DATA_DIR.trim()) {
    const explicit = path.resolve(process.env.LEARNING_OS_USER_DATA_DIR.trim());
    fs.mkdirSync(explicit, { recursive: true });
    return explicit;
  }

  // Portable mode: if `portable.flag` or `MarkLoopData/` exists beside the packaged executable,
  // keep ALL Electron userData, caches, boot logs, and vault strictly beside the executable.
  if (app.isPackaged) {
    const exeDir = path.dirname(process.execPath);
    const portableFlag = path.join(exeDir, 'portable.flag');
    const portableDataDir = path.join(exeDir, 'MarkLoopData');
    if (fs.existsSync(portableFlag) || fs.existsSync(portableDataDir)) {
      try {
        fs.mkdirSync(portableDataDir, { recursive: true });
        const probe = path.join(portableDataDir, `.write-probe-${process.pid}`);
        fs.writeFileSync(probe, 'ok', 'utf8');
        fs.rmSync(probe, { force: true });
        return portableDataDir;
      } catch {
        // Fall through to standard candidates if executable directory is read-only
      }
    }
  }

  const candidates = [];
  if (process.env.APPDATA && process.env.APPDATA.trim()) {
    candidates.push(path.join(process.env.APPDATA.trim(), 'MarkLoop'));
  }
  if (app.isPackaged) {
    candidates.push(path.join(path.dirname(process.execPath), 'markloop-userdata'));
  } else {
    candidates.push(path.resolve(__dirname, '../../.tmp/markloop-userdata'));
  }
  candidates.push(path.join(os.tmpdir(), 'markloop-userdata'));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.write-probe-${process.pid}`);
      fs.writeFileSync(probe, 'ok', 'utf8');
      fs.rmSync(probe, { force: true });
      return dir;
    } catch {
      // Try next fallback location
    }
  }
  return null;
}

const resolvedUserDataDir = resolveWritableUserDataDir();
if (resolvedUserDataDir) {
  app.setPath('userData', resolvedUserDataDir);
}

const bootLogPath = resolvedUserDataDir
  ? path.join(resolvedUserDataDir, 'desktop-boot.log')
  : null;
const exeFallbackLogPath = app.isPackaged
  ? path.join(path.dirname(process.execPath), 'desktop-boot.log')
  : path.join(__dirname, 'desktop-boot.log');

function bootLog(tag, message) {
  const line = `${new Date().toISOString()} [${tag}] ${String(message || '')}\n`;
  if (bootLogPath) {
    try {
      fs.appendFileSync(bootLogPath, line, 'utf8');
      return;
    } catch {
      // Fall through to executable-directory log fallback
    }
  }
  try {
    fs.appendFileSync(exeFallbackLogPath, line, 'utf8');
  } catch {
    // Best-effort diagnostics only
  }
}

bootLog(
  'BOOT_START',
  JSON.stringify({
    pid: process.pid,
    packaged: app.isPackaged,
    smoke: IS_SMOKE_TEST,
    userData: resolvedUserDataDir,
    electron: process.versions.electron,
    node: process.versions.node,
  }),
);

function reportFatalError(kind, err) {
  const detail = err instanceof Error ? err.stack || err.message : String(err);
  bootLog(kind, detail);
  if (!IS_SMOKE_TEST && !isShuttingDown) {
    try {
      dialog.showErrorBox(
        '圈圈划划 启动异常',
        `${err instanceof Error ? err.message : String(err)}\n\n详细日志: ${bootLogPath || exeFallbackLogPath}`,
      );
    } catch {
      // Ignore if dialog cannot open before app init
    }
  }
}

process.on('uncaughtException', (err) => {
  reportFatalError('UNCAUGHT_EXCEPTION', err);
});

process.on('unhandledRejection', (reason) => {
  reportFatalError('UNHANDLED_REJECTION', reason);
});

let mainWindow = null;
const stickyWindows = new Map();
let embeddedServerHandle = null;
let serverPort = PREFERRED_PORT;
let isShuttingDown = false;
let selectedCaptureSourceId = null;

/**
 * Resolve the `app-bundle` directory both in dev (`npm run desktop`) and inside
 * the packaged standalone `.exe` (`process.resourcesPath/app-bundle`).
 */
function resolveBundleRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app-bundle');
  }
  return path.join(__dirname, 'app-bundle');
}

/**
 * Resolve VAULT_DIR:
 * - Explicit `LEARNING_OS_VAULT_DIR` or `VAULT_DIR` env override wins
 * - Packaged `.exe` defaults to `<userData>/vault` so it works anywhere on Windows
 * - Workspace dev mode (`apps/desktop`) defaults to `<repoRoot>/vault`
 */
function resolveVaultDir() {
  const override = process.env.LEARNING_OS_VAULT_DIR || process.env.VAULT_DIR;
  if (override && override.trim()) {
    return path.resolve(override.trim());
  }
  if (app.isPackaged) {
    return path.join(resolvedUserDataDir || app.getPath('userData'), 'vault');
  }
  return path.resolve(__dirname, '../../vault');
}

/**
 * Automatically read Windows Machine/User-scope `oc_api` ONLY when process env
 * does not already provide `oc_api` or `OC_API`. NEVER logs or prints the value.
 */
function detectWindowsOcApiKey() {
  if (process.env.oc_api && process.env.oc_api.trim()) return null;
  if (process.env.OC_API && process.env.OC_API.trim()) return null;
  if (process.platform !== 'win32') return null;

  const regTargets = [
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
    'HKCU\\Environment',
  ];

  for (const keyPath of regTargets) {
    try {
      const stdout = execFileSync('reg', ['query', keyPath, '/v', 'oc_api'], {
        encoding: 'utf8',
        timeout: 1500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = stdout.match(/^\s*oc_api\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im);
      if (match && match[1] && match[1].trim()) {
        return match[1].trim();
      }
    } catch {
      // Key not present in this hive
    }
  }

  try {
    const psOut = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "[Environment]::GetEnvironmentVariable('oc_api','Machine')",
      ],
      {
        encoding: 'utf8',
        timeout: 2500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const trimmed = psOut.trim();
    if (trimmed) return trimmed;
  } catch {
    // Best-effort lookup only
  }

  return null;
}

function tryBindPort(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once('error', () => resolve(null));
    tester.listen({ port, host: '0.0.0.0', exclusive: true }, () => {
      const addr = tester.address();
      const boundPort = addr && typeof addr === 'object' ? addr.port : port;
      tester.close(() => resolve(boundPort));
    });
  });
}

async function pickServerPort(preferredPort) {
  if (Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort < 65536) {
    const exact = await tryBindPort(preferredPort);
    if (exact !== null) return exact;
  }
  const ephemeral = await tryBindPort(0);
  if (ephemeral !== null) return ephemeral;
  throw new Error('Unable to find an available local TCP port for MarkLoop server.');
}

function httpGetJson(url, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(body);
        } catch {
          json = null;
        }
        resolve({ statusCode: res.statusCode || 0, body, json });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('HTTP request timed out'));
    });
    req.on('error', reject);
  });
}

async function stopEmbeddedServerAsync() {
  const handle = embeddedServerHandle;
  embeddedServerHandle = null;
  if (!handle || typeof handle.close !== 'function') {
    return;
  }
  try {
    await Promise.race([
      handle.close(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    bootLog('SERVER_STOPPED', 'In-process server closed cleanly.');
  } catch (err) {
    bootLog('SERVER_STOP_WARN', err instanceof Error ? err.message : String(err));
  }
}

async function startInProcessServer() {
  const bundleRoot = resolveBundleRoot();
  const serverScript = path.join(bundleRoot, 'server.mjs');
  const webDistDir = path.join(bundleRoot, 'web');
  const samplesDir = path.join(bundleRoot, 'samples');
  const extractorPath = path.join(bundleRoot, 'extract_file.py');
  const vaultDir = resolveVaultDir();

  if (!fs.existsSync(serverScript)) {
    throw new Error(
      `Bundled server missing at ${serverScript}. Run "npm run desktop:prepare" first.`,
    );
  }

  fs.mkdirSync(vaultDir, { recursive: true });
  serverPort = await pickServerPort(PREFERRED_PORT);

  const detectedOcApi = detectWindowsOcApiKey();

  const activeBootLogPath = bootLogPath || exeFallbackLogPath;

  // Set env BEFORE dynamic ESM import so module-level singletons resolve exact paths
  process.env.LEARNING_OS_EMBEDDED = '1';
  process.env.HOST = '0.0.0.0';
  process.env.PORT = String(serverPort);
  process.env.SERVE_WEB = '1';
  process.env.WEB_DIST_DIR = webDistDir;
  process.env.VAULT_DIR = vaultDir;
  process.env.LEARNING_OS_VAULT_DIR = vaultDir;
  process.env.SAMPLES_DIR = samplesDir;
  process.env.PYTHON_EXTRACTOR_PATH = extractorPath;
  if (activeBootLogPath) {
    process.env.MARKLOOP_BOOT_LOG_PATH = activeBootLogPath;
  }
  if (detectedOcApi) {
    process.env.oc_api = detectedOcApi;
  }

  bootLog(
    'SERVER_IMPORT',
    JSON.stringify({ serverScript, port: serverPort, vaultDir, webDistDir, samplesDir }),
  );

  const mod = await import(pathToFileURL(serverScript).href);
  if (typeof mod.startServer !== 'function') {
    throw new Error('Bundled server.mjs does not export startServer(options).');
  }

  const handle = await mod.startServer({
    host: '0.0.0.0',
    port: serverPort,
    webDistDir,
    vaultDir,
    samplesDir,
    pythonExtractorPath: extractorPath,
  });

  embeddedServerHandle = handle;
  const activePort = handle && typeof handle.port === 'number' ? handle.port : serverPort;
  serverPort = activePort;

  const health = await httpGetJson(`http://127.0.0.1:${activePort}/api/health`, 3000);
  if (health.statusCode !== 200) {
    throw new Error(`Embedded server health check returned HTTP ${health.statusCode}`);
  }

  bootLog('SERVER_READY', `In-process Hono server listening on http://127.0.0.1:${activePort}`);
  return { port: activePort, vaultDir, bundleRoot, health: health.json };
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:pick-files', async () => {
    const owner = BrowserWindow.getFocusedWindow() || mainWindow || undefined;
    const result = await dialog.showOpenDialog(owner, {
      title: '选择本地参考资料（零拷贝挂载）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '学习资料与音视频图片',
          extensions: [
            'pdf',
            'epub',
            'docx',
            'xlsx',
            'xls',
            'csv',
            'html',
            'htm',
            'md',
            'txt',
            'srt',
            'vtt',
            'png',
            'jpg',
            'jpeg',
            'webp',
            'gif',
            'mp3',
            'wav',
            'm4a',
            'ogg',
            'flac',
            'mp4',
            'avi',
            'webm',
            'mkv',
            'mov',
          ],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('desktop:pick-folder', async () => {
    const owner = BrowserWindow.getFocusedWindow() || mainWindow || undefined;
    const result = await dialog.showOpenDialog(owner, {
      title: '选择本地资料目录（零拷贝挂载）',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipcMain.handle('desktop:reveal', async (_event, localPath) => {
    if (typeof localPath !== 'string' || !localPath.trim()) {
      return;
    }
    const resolved = path.resolve(localPath.trim());
    if (!fs.existsSync(resolved)) {
      return;
    }
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle('desktop:float-sticky', async (_event, rawSticky) => {
    openOrUpdateStickyWindow(rawSticky);
  });

  ipcMain.handle('desktop:list-capture-sources', async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: false,
      });

      const ownMediaIds = new Set();
      for (const win of [mainWindow, ...stickyWindows.values()]) {
        if (!win || win.isDestroyed()) continue;
        try {
          const mediaId = win.getMediaSourceId();
          if (mediaId) ownMediaIds.add(mediaId);
        } catch {
          // Ignore unavailable media source id
        }
      }

      const mapped = [];
      for (const src of sources) {
        if (!src || !src.id) continue;
        const kind = src.id.startsWith('screen:') ? 'screen' : 'window';
        if (kind === 'window') {
          if (ownMediaIds.has(src.id)) continue;
          const trimmedName = (src.name || '').trim();
          if (!trimmedName || trimmedName === '圈圈划划') continue;
        }
        const thumbnailDataUrl =
          src.thumbnail && !src.thumbnail.isEmpty() ? src.thumbnail.toDataURL() : '';
        mapped.push({
          id: src.id,
          name: (src.name || '').trim() || (kind === 'screen' ? '整个屏幕' : '未命名窗口'),
          kind,
          thumbnailDataUrl,
        });
      }

      // Present application windows first (course players / browsers), then full screens
      mapped.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'window' ? -1 : 1;
        return a.name.localeCompare(b.name, 'zh-CN');
      });
      return mapped;
    } catch (err) {
      bootLog('CAPTURE_SOURCES_ERR', err instanceof Error ? err.message : String(err));
      return [];
    }
  });

  ipcMain.handle('desktop:select-capture-source', async (_event, sourceId) => {
    selectedCaptureSourceId =
      typeof sourceId === 'string' && sourceId.trim() ? sourceId.trim() : null;
  });
}

function registerDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 1, height: 1 },
        });
        if (!sources || sources.length === 0) {
          callback({});
          return;
        }

        let chosen = null;
        if (selectedCaptureSourceId) {
          chosen = sources.find((s) => s.id === selectedCaptureSourceId) || null;
        }
        if (!chosen) {
          chosen = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
        }

        const grant = { video: chosen };
        if (request.audioRequested && process.platform === 'win32') {
          grant.audio = 'loopback';
        }
        callback(grant);
      } catch (err) {
        bootLog('DISPLAY_MEDIA_ERR', err instanceof Error ? err.message : String(err));
        callback({});
      }
    },
    { useSystemPicker: false },
  );
}

const STICKY_ACCENTS = {
  cream: { bg: '#FDF0C4', header: '#F7E19C' },
  mint: { bg: '#D4F3E4', header: '#B9EBD3' },
  sky: { bg: '#D4ECFD', header: '#B8DFFA' },
  lilac: { bg: '#E8DDFD', header: '#D7C4FB' },
  coral: { bg: '#FCDFD8', header: '#F8C7BC' },
  paper: { bg: '#FFFDF8', header: '#F2EAD9' },
};

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSplashHtml(subtitle, errorMessage) {
  const safeSubtitle = escapeHtml(subtitle || '正在启动本地知识引擎...');
  const safeError = errorMessage ? escapeHtml(errorMessage) : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>圈圈划划</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: #FAF6EC;
    background-image: radial-gradient(#CFC7B6 1px, transparent 1px);
    background-size: 16px 16px;
    color: #1E1D1B;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  }
  .card {
    width: min(460px, 88vw);
    background: #FFFDF8;
    border: 2.5px solid #1E1D1B;
    border-radius: 16px;
    box-shadow: 5px 5px 0 #1E1D1B;
    padding: 26px 28px;
  }
  .pill {
    display: inline-block;
    padding: 4px 10px;
    border: 2px solid #1E1D1B;
    border-radius: 999px;
    background: #FDF0C4;
    font-size: 12px;
    font-weight: 800;
    margin-bottom: 12px;
  }
  h1 {
    margin: 0 0 8px 0;
    font-size: 24px;
    font-weight: 900;
    letter-spacing: -0.02em;
  }
  p {
    margin: 0;
    font-size: 14px;
    color: #5A564E;
    line-height: 1.55;
  }
  .err {
    margin-top: 14px;
    padding: 10px 12px;
    background: #FCDFD8;
    border: 2px solid #1E1D1B;
    border-radius: 10px;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
    color: #1E1D1B;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="pill">MarkLoop</div>
    <h1>圈圈划划</h1>
    <p>${safeSubtitle}</p>
    ${safeError ? `<div class="err">${safeError}</div>` : ''}
  </div>
</body>
</html>`;
}

function buildStickyHtml(sticky) {
  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;
  const safeTitle = escapeHtml(sticky.title || '悬浮便签');
  const safeBody = escapeHtml(sticky.text || '');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${palette.bg};
    color: #1E1D1B;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
  }
  .frame {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    border: 2px solid #1E1D1B;
    background-color: ${palette.bg};
    background-image: radial-gradient(rgba(30, 29, 27, 0.12) 1px, transparent 1px);
    background-size: 14px 14px;
  }
  .tape-bar {
    -webkit-app-region: drag;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    background: ${palette.header};
    border-bottom: 2px solid #1E1D1B;
    user-select: none;
    flex-shrink: 0;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #1E1D1B;
  }
  .close-btn {
    -webkit-app-region: no-drag;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF8;
    color: #1E1D1B;
    font-size: 15px;
    font-weight: 900;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    padding: 0;
  }
  .close-btn:hover {
    background: #1E1D1B;
    color: #FAF6EC;
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px;
  }
  .title {
    margin: 0 0 8px 0;
    font-size: 15px;
    font-weight: 900;
    line-height: 1.3;
    letter-spacing: -0.01em;
    word-break: break-word;
  }
  .text {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
    color: #2A2825;
  }
  .footer {
    padding: 5px 12px;
    border-top: 1.5px dashed rgba(30, 29, 27, 0.25);
    font-size: 10px;
    font-weight: 700;
    color: rgba(30, 29, 27, 0.65);
    display: flex;
    justify-content: space-between;
    user-select: none;
    flex-shrink: 0;
  }
</style>
</head>
<body>
  <div class="frame">
    <div class="tape-bar">
      <span class="badge">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#1E1D1B" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 17v5"/>
          <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>
        </svg>
        桌面置顶便签
      </span>
      <button class="close-btn" type="button" title="关闭悬浮便签" onclick="window.close()">×</button>
    </div>
    <div class="body">
      <h1 class="title">${safeTitle}</h1>
      <p class="text">${safeBody}</p>
    </div>
    <div class="footer">
      <span>圈圈划划 · MarkLoop</span>
      <span>拖动顶部胶带移动</span>
    </div>
  </div>
</body>
</html>`;
}

function openOrUpdateStickyWindow(rawSticky) {
  if (!rawSticky || typeof rawSticky !== 'object') return;
  const stickyId =
    typeof rawSticky.id === 'string' && rawSticky.id.trim()
      ? rawSticky.id.trim()
      : 'sticky-default';
  const sticky = {
    id: stickyId,
    title: typeof rawSticky.title === 'string' ? rawSticky.title : '悬浮便签',
    text: typeof rawSticky.text === 'string' ? rawSticky.text : '',
    accent:
      typeof rawSticky.accent === 'string' && STICKY_ACCENTS[rawSticky.accent]
        ? rawSticky.accent
        : 'cream',
  };

  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildStickyHtml(sticky))}`;

  const existing = stickyWindows.get(stickyId);
  if (existing && !existing.isDestroyed()) {
    existing.setTitle(sticky.title || '悬浮便签');
    existing.setBackgroundColor(palette.bg);
    existing.loadURL(dataUrl).catch(() => {});
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return;
  }

  let x;
  let y;
  try {
    const display = screen.getPrimaryDisplay();
    const area = display.workArea;
    const offset = (stickyWindows.size % 6) * 28;
    x = Math.max(area.x + 24, area.x + area.width - 340 - offset);
    y = Math.max(area.y + 24, area.y + 36 + offset);
  } catch {
    x = undefined;
    y = undefined;
  }

  const stickyWin = new BrowserWindow({
    width: 310,
    height: 260,
    minWidth: 240,
    minHeight: 180,
    maxWidth: 640,
    maxHeight: 680,
    x,
    y,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    show: !IS_SMOKE_TEST,
    backgroundColor: palette.bg,
    title: sticky.title || '悬浮便签',
    icon: resolveWindowIcon(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  stickyWin.setAlwaysOnTop(true, 'floating');
  stickyWin.loadURL(dataUrl).catch(() => {});
  stickyWindows.set(stickyId, stickyWin);

  stickyWin.on('closed', () => {
    if (stickyWindows.get(stickyId) === stickyWin) {
      stickyWindows.delete(stickyId);
    }
  });
}

function closeAllStickyWindows() {
  for (const win of Array.from(stickyWindows.values())) {
    if (win && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // Ignore teardown race
      }
    }
  }
  stickyWindows.clear();
}

/**
 * Prefer `assets/icon.png` for BrowserWindow icons because Electron's
 * `nativeImage` reads PNG reliably from inside `app.asar` on Windows (whereas
 * `.ico` inside `app.asar` logs a load warning; `.ico` is still embedded in the
 * PE executable resource by electron-builder).
 */
function resolveWindowIcon() {
  const pngPath = path.join(__dirname, 'assets', 'icon.png');
  if (fs.existsSync(pngPath)) {
    return pngPath;
  }
  const icoPath = path.join(__dirname, 'assets', 'icon.ico');
  if (fs.existsSync(icoPath)) {
    return icoPath;
  }
  return undefined;
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    center: true,
    title: '圈圈划划',
    backgroundColor: '#FAF6EC',
    autoHideMenuBar: true,
    show: !IS_SMOKE_TEST,
    icon: resolveWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setMenuBarVisibility(false);

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      closeAllStickyWindows();
    }
  });

  mainWindow = win;
  return win;
}

function bindNavigationGuards(win, localOrigin) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(localOrigin)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(localOrigin) && !url.startsWith('data:text/html')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => {});
      }
    }
  });
}

async function runSmokeProbe(win, serverInfo) {
  const probeScript = `
    (async () => {
      const deadline = Date.now() + 8000;
      let stableText = '';
      while (Date.now() < deadline) {
        const root = document.getElementById('root');
        const txt = root && root.innerText ? root.innerText.trim() : '';
        if (txt.length > 0) {
          stableText = txt;
          if (txt.length >= 120) break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      const bridge = window.learningOSDesktop || null;
      return {
        title: document.title,
        isDesktop: Boolean(bridge && bridge.isDesktop === true),
        platform: bridge ? bridge.platform : null,
        hasPickFiles: Boolean(bridge && typeof bridge.pickFiles === 'function'),
        hasPickFolder: Boolean(bridge && typeof bridge.pickFolder === 'function'),
        hasReveal: Boolean(bridge && typeof bridge.revealInExplorer === 'function'),
        hasFloatSticky: Boolean(bridge && typeof bridge.floatSticky === 'function'),
        hasListCaptureSources: Boolean(bridge && typeof bridge.listCaptureSources === 'function'),
        hasSelectCaptureSource: Boolean(bridge && typeof bridge.selectCaptureSource === 'function'),
        rootTextLen: stableText.length,
      };
    })()
  `;

  const probe = await win.webContents.executeJavaScript(probeScript, true);

  let floatStickyIpcOk = false;
  if (probe && probe.hasFloatSticky) {
    try {
      await win.webContents.executeJavaScript(
        `window.learningOSDesktop.floatSticky({ id: '__smoke_sticky__', title: 'Smoke Pin', text: 'Desktop floating sticky IPC check', accent: 'cream' })`,
        true,
      );
      floatStickyIpcOk = stickyWindows.has('__smoke_sticky__');
      closeAllStickyWindows();
    } catch {
      floatStickyIpcOk = false;
    }
  }

  const [netRes, pluginsRes] = await Promise.all([
    httpGetJson(`http://127.0.0.1:${serverInfo.port}/api/network`, 2000).catch(() => null),
    httpGetJson(`http://127.0.0.1:${serverInfo.port}/api/plugins`, 2000).catch(() => null),
  ]);

  const plugins =
    pluginsRes && Array.isArray(pluginsRes.json)
      ? pluginsRes.json
      : pluginsRes && pluginsRes.json && Array.isArray(pluginsRes.json.plugins)
        ? pluginsRes.json.plugins
        : [];

  const ok = Boolean(
    probe &&
      probe.isDesktop === true &&
      probe.hasPickFiles &&
      probe.hasPickFolder &&
      probe.hasReveal &&
      probe.hasFloatSticky &&
      probe.hasListCaptureSources &&
      probe.hasSelectCaptureSource &&
      floatStickyIpcOk &&
      probe.rootTextLen > 0 &&
      pluginsRes &&
      pluginsRes.statusCode === 200 &&
      Array.isArray(plugins),
  );

  const summary = {
    ok,
    packaged: app.isPackaged,
    inProcess: true,
    port: serverInfo.port,
    title: probe ? probe.title : '',
    isDesktop: probe ? probe.isDesktop : false,
    platform: probe ? probe.platform : null,
    hasFloatSticky: probe ? probe.hasFloatSticky : false,
    hasCaptureBridge: Boolean(probe && probe.hasListCaptureSources && probe.hasSelectCaptureSource),
    floatStickyIpcOk,
    rootTextLen: probe ? probe.rootTextLen : 0,
    pluginCount: plugins.length,
    vaultDir: serverInfo.vaultDir,
    lanUrls: netRes && netRes.json && Array.isArray(netRes.json.lanUrls) ? netRes.json.lanUrls : [],
  };

  const line = `${ok ? '[DESKTOP_SMOKE_OK]' : '[DESKTOP_SMOKE_FAIL]'} ${JSON.stringify(summary)}\n`;
  bootLog(ok ? 'SMOKE_OK' : 'SMOKE_FAIL', JSON.stringify(summary));
  if (process.env.LEARNING_OS_SMOKE_OUT) {
    try {
      fs.writeFileSync(process.env.LEARNING_OS_SMOKE_OUT, line, 'utf8');
    } catch {
      // Ignore optional output file error
    }
  }
  if (ok) {
    safeStdout(line);
  } else {
    safeStderr(line);
  }

  return ok;
}

let shouldBoot = true;
if (!IS_SMOKE_TEST) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    bootLog('SINGLE_INSTANCE', 'Another instance is already running; exiting cleanly.');
    shouldBoot = false;
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) mainWindow.show();
        mainWindow.focus();
      }
    });
  }
}

app.on('before-quit', () => {
  isShuttingDown = true;
  closeAllStickyWindows();
  stopEmbeddedServerAsync().catch(() => {});
});

app.on('window-all-closed', () => {
  isShuttingDown = true;
  closeAllStickyWindows();
  stopEmbeddedServerAsync()
    .catch(() => {})
    .finally(() => {
      app.quit();
    });
});

process.on('SIGINT', () => {
  isShuttingDown = true;
  closeAllStickyWindows();
  stopEmbeddedServerAsync()
    .catch(() => {})
    .finally(() => {
      app.exit(0);
    });
});

process.on('SIGTERM', () => {
  isShuttingDown = true;
  closeAllStickyWindows();
  stopEmbeddedServerAsync()
    .catch(() => {})
    .finally(() => {
      app.exit(0);
    });
});

if (shouldBoot) {
  app.whenReady().then(async () => {
    registerIpcHandlers();
    registerDisplayMediaHandler();

    // Open visible manga splash window immediately so double-clicking gives instant response (<300ms)
    const win = createMainWindow();
    if (!IS_SMOKE_TEST) {
      const splashUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
        buildSplashHtml('正在启动本地手账与 AI 引擎，马上就好...'),
      )}`;
      win.loadURL(splashUrl).catch(() => {});
      win.show();
      win.focus();
      bootLog('WINDOW_SHOWN', 'Initial manga splash window displayed.');
    }

    try {
      const serverInfo = await startInProcessServer();
      const localOrigin = `http://127.0.0.1:${serverInfo.port}`;
      bindNavigationGuards(win, localOrigin);
      await win.loadURL(localOrigin);

      if (!IS_SMOKE_TEST && !win.isDestroyed()) {
        if (!win.isVisible()) win.show();
        win.focus();
      }

      bootLog(
        'BOOT_OK',
        JSON.stringify({
          packaged: app.isPackaged,
          port: serverInfo.port,
          url: localOrigin,
          visible: !win.isDestroyed() && win.isVisible(),
          vaultDir: serverInfo.vaultDir,
        }),
      );

      if (IS_SMOKE_TEST) {
        const ok = await runSmokeProbe(win, serverInfo);
        if (!win.isDestroyed()) {
          win.destroy();
        }
        await stopEmbeddedServerAsync();
        app.exit(ok ? 0 : 1);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      bootLog('BOOT_ERROR', err instanceof Error ? err.stack || message : message);
      await stopEmbeddedServerAsync();

      if (IS_SMOKE_TEST) {
        const failLine = `[DESKTOP_SMOKE_FAIL] ${JSON.stringify({ ok: false, error: message })}\n`;
        if (process.env.LEARNING_OS_SMOKE_OUT) {
          try {
            fs.writeFileSync(process.env.LEARNING_OS_SMOKE_OUT, failLine, 'utf8');
          } catch {
            // Ignore
          }
        }
        safeStderr(failLine);
        app.exit(1);
        return;
      }

      if (!isShuttingDown) {
        if (!win.isDestroyed()) {
          const errUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
            buildSplashHtml('本地引擎启动失败，请查看下方错误信息（日志已写入 desktop-boot.log）：', message),
          )}`;
          win.loadURL(errUrl).catch(() => {});
          win.show();
        }
        dialog.showErrorBox('圈圈划划 启动失败', message);
      }
      app.exit(1);
    }
  });
}
