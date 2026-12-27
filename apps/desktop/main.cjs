'use strict';

const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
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
  const tryEnsureWritable = (dir) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.write-probe-${process.pid}`);
      fs.writeFileSync(probe, 'ok', 'utf8');
      fs.rmSync(probe, { force: true });
      return dir;
    } catch {
      return null;
    }
  };

  if (IS_SMOKE_TEST) {
    const smokeBase = process.env.LEARNING_OS_VAULT_DIR || process.env.VAULT_DIR;
    if (smokeBase && smokeBase.trim()) {
      const smokeUserData = path.join(path.resolve(smokeBase.trim()), '.electron-user-data');
      const ok = tryEnsureWritable(smokeUserData);
      if (ok) return ok;
    }
  }

  if (process.env.LEARNING_OS_USER_DATA_DIR && process.env.LEARNING_OS_USER_DATA_DIR.trim()) {
    const explicit = path.resolve(process.env.LEARNING_OS_USER_DATA_DIR.trim());
    const ok = tryEnsureWritable(explicit);
    if (ok) return ok;
  }

  // Portable mode: if `portable.flag` or `MarkLoopData/` exists beside the packaged executable,
  // keep ALL Electron userData, caches, boot logs, and vault strictly beside the executable.
  if (app.isPackaged) {
    const exeDir = path.dirname(process.execPath);
    const portableFlag = path.join(exeDir, 'portable.flag');
    const portableDataDir = path.join(exeDir, 'MarkLoopData');
    if (fs.existsSync(portableFlag) || fs.existsSync(portableDataDir)) {
      const ok = tryEnsureWritable(portableDataDir);
      if (ok) return ok;
    }
  }

  const candidates = [];
  if (process.env.APPDATA && process.env.APPDATA.trim()) {
    candidates.push(path.join(process.env.APPDATA.trim(), 'MarkLoop'));
  }
  if (app.isPackaged) {
    candidates.push(path.join(path.dirname(process.execPath), 'markloop-userdata'));
  } else {
    candidates.push(path.resolve(__dirname, '.smoke-tmp/markloop-userdata'));
    candidates.push(path.resolve(__dirname, '../../.tmp/markloop-userdata'));
  }
  candidates.push(path.join(os.tmpdir(), 'markloop-userdata'));

  for (const dir of candidates) {
    const ok = tryEnsureWritable(dir);
    if (ok) return ok;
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
let petWindow = null;
let petWindowReady = false;
let currentPetState = null;
let petClosingSilently = false;
let appTray = null;
let embeddedServerHandle = null;
let serverPort = PREFERRED_PORT;
let activeVaultDir = null;
let currentCloseBehavior = 'ask';
let mainAppLoaded = false;
let closeDialogPending = false;
let isQuitting = false;
let quitPromise = null;
let isShuttingDown = false;
let selectedCaptureSourceId = null;

function normalizeCloseBehavior(value) {
  if (value === 'tray' || value === 'quit' || value === 'ask') {
    return value;
  }
  return 'ask';
}

function getPreferencesFilePath() {
  return path.join(activeVaultDir || resolveVaultDir(), 'preferences.json');
}

function readPreferencesFromDisk() {
  const prefPath = getPreferencesFilePath();
  try {
    if (!fs.existsSync(prefPath)) return {};
    const raw = fs.readFileSync(prefPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readCloseBehaviorFromDisk() {
  const prefs = readPreferencesFromDisk();
  const normalized = normalizeCloseBehavior(prefs.closeBehavior);
  currentCloseBehavior = normalized;
  return normalized;
}

function readLocaleFromDisk() {
  const prefs = readPreferencesFromDisk();
  return prefs.locale === 'en' ? 'en' : 'zh-CN';
}

function writeCloseBehaviorToDisk(behavior) {
  const normalized = normalizeCloseBehavior(behavior);
  const prefPath = getPreferencesFilePath();
  try {
    fs.mkdirSync(path.dirname(prefPath), { recursive: true });
    const existing = readPreferencesFromDisk();
    const next = { ...existing, closeBehavior: normalized };
    const serialized = `${JSON.stringify(next, null, 2)}\n`;
    const tmpPath = `${prefPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, prefPath);
    } catch {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore temp cleanup error
      }
      fs.writeFileSync(prefPath, serialized, 'utf8');
    }
  } catch (err) {
    bootLog('PREF_WRITE_ERR', err instanceof Error ? err.message : String(err));
  }
  currentCloseBehavior = normalized;
  refreshTrayMenu();
  return normalized;
}

function notifyRendererCloseBehaviorChanged(behavior) {
  const normalized = normalizeCloseBehavior(behavior);
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed()
  ) {
    try {
      mainWindow.webContents.send('desktop:close-behavior-changed', normalized);
    } catch {
      // Ignore send race during teardown
    }
  }
}

function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  } catch {
    // Ignore focus race
  }
}

function bringAllStickiesToFront() {
  for (const win of Array.from(stickyWindows.values())) {
    if (!win || win.isDestroyed()) continue;
    try {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.moveTop();
    } catch {
      // Ignore sticky focus race
    }
  }
}

function createTrayIcon() {
  const iconPath = resolveWindowIcon();
  if (!iconPath) return nativeImage.createEmpty();
  try {
    const img = nativeImage.createFromPath(iconPath);
    if (img.isEmpty()) return img;
    return img.resize({ width: 16, height: 16 });
  } catch (err) {
    bootLog('TRAY_ICON_ERR', err instanceof Error ? err.message : String(err));
    return nativeImage.createEmpty();
  }
}

function setCloseBehaviorFromTray(nextBehavior) {
  const saved = writeCloseBehaviorToDisk(nextBehavior);
  notifyRendererCloseBehaviorChanged(saved);
  bootLog('TRAY_CLOSE_BEHAVIOR', saved);
}

function buildTrayMenu() {
  const behavior = readCloseBehaviorFromDisk();
  const isEn = readLocaleFromDisk() === 'en';
  const stickyCount = stickyWindows.size;
  const template = [
    {
      label: isEn ? 'Open MarkLoop' : '打开主窗口',
      click: () => showAndFocusMainWindow(),
    },
    {
      label: isDesktopPetOpen()
        ? isEn
          ? 'Hide Desktop Pet'
          : '隐藏桌面桌宠'
        : isEn
          ? 'Summon Desktop Pet'
          : '召唤桌面桌宠',
      click: () => {
        if (isDesktopPetOpen()) {
          closeDesktopPetWindow();
        } else {
          openOrUpdateDesktopPetWindow(currentPetState || {}, { createIfClosed: true });
        }
      },
    },
  ];

  if (stickyCount > 0) {
    template.push({
      label: isEn
        ? `Show All Floating Stickies (${stickyCount})`
        : `显示所有桌面便签 (${stickyCount})`,
      click: () => bringAllStickiesToFront(),
    });
  }

  template.push(
    { type: 'separator' },
    {
      label: isEn ? 'When Closing Window' : '关闭窗口时',
      submenu: [
        {
          label: isEn ? 'Ask Every Time' : '每次询问',
          type: 'radio',
          checked: behavior === 'ask',
          click: () => setCloseBehaviorFromTray('ask'),
        },
        {
          label: isEn ? 'Hide to System Tray' : '隐藏到托盘',
          type: 'radio',
          checked: behavior === 'tray',
          click: () => setCloseBehaviorFromTray('tray'),
        },
        {
          label: isEn ? 'Quit Immediately' : '直接退出',
          type: 'radio',
          checked: behavior === 'quit',
          click: () => setCloseBehaviorFromTray('quit'),
        },
      ],
    },
    { type: 'separator' },
    {
      label: isEn ? 'Quit MarkLoop' : '退出圈圈划划',
      click: () => {
        performFullQuit();
      },
    },
  );

  return Menu.buildFromTemplate(template);
}

function refreshTrayMenu() {
  if (!appTray || appTray.isDestroyed()) return;
  try {
    appTray.setContextMenu(buildTrayMenu());
  } catch (err) {
    bootLog('TRAY_MENU_ERR', err instanceof Error ? err.message : String(err));
  }
}

function ensureTray() {
  if (IS_SMOKE_TEST) return null;
  if (appTray && !appTray.isDestroyed()) {
    refreshTrayMenu();
    return appTray;
  }
  try {
    appTray = new Tray(createTrayIcon());
    appTray.setToolTip('圈圈划划 · MarkLoop');
    appTray.setContextMenu(buildTrayMenu());
    appTray.on('click', () => showAndFocusMainWindow());
    appTray.on('double-click', () => showAndFocusMainWindow());
    bootLog('TRAY_READY', 'System tray initialized.');
    return appTray;
  } catch (err) {
    bootLog('TRAY_ERR', err instanceof Error ? err.message : String(err));
    appTray = null;
    return null;
  }
}

function destroyTray() {
  if (!appTray) return;
  try {
    if (!appTray.isDestroyed()) {
      appTray.destroy();
    }
  } catch {
    // Ignore tray teardown race
  }
  appTray = null;
}

function performFullQuit() {
  if (quitPromise) return quitPromise;
  isQuitting = true;
  isShuttingDown = true;
  bootLog('APP_QUIT', 'Full application quit initiated.');
  closeAllStickyWindows();
  closeDesktopPetWindow({ silent: true });
  destroyTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.destroy();
    } catch {
      // Ignore teardown race
    }
    mainWindow = null;
  }
  quitPromise = stopEmbeddedServerAsync()
    .catch(() => {})
    .finally(() => {
      app.quit();
    });
  return quitPromise;
}

function handleCloseDecision(decision) {
  const action = decision && typeof decision.action === 'string' ? decision.action : 'cancel';
  const remember = Boolean(decision && decision.remember);

  if (action === 'cancel') {
    bootLog('CLOSE_CANCELLED', 'User cancelled window close.');
    return;
  }

  if (action === 'tray') {
    if (remember) {
      const saved = writeCloseBehaviorToDisk('tray');
      notifyRendererCloseBehaviorChanged(saved);
    }
    ensureTray();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
    bootLog('WINDOW_HIDE_TO_TRAY', JSON.stringify({ remember, stickyCount: stickyWindows.size }));
    return;
  }

  if (action === 'quit') {
    if (remember) {
      const saved = writeCloseBehaviorToDisk('quit');
      notifyRendererCloseBehaviorChanged(saved);
    }
    performFullQuit();
  }
}

async function showNativeCloseFallbackDialog(win) {
  if (closeDialogPending) return;
  closeDialogPending = true;
  try {
    const isEn = readLocaleFromDisk() === 'en';
    const result = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'question',
      title: isEn ? 'Close MarkLoop' : '关闭圈圈划划',
      message: isEn ? 'What would you like to do when closing the window?' : '关闭主窗口时要做什么？',
      detail: isEn
        ? 'Hiding to system tray keeps floating desktop stickies and LAN phone sync running. Quitting closes the app and all floating stickies together.'
        : '隐藏到托盘会继续保留桌面悬浮便签与手机局域网同步；直接退出会一并关闭应用与所有桌面便签。',
      buttons: isEn
        ? ['Hide to Tray', 'Quit', 'Cancel']
        : ['隐藏到托盘', '直接退出', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      checkboxLabel: isEn
        ? 'Remember my choice (can be changed in Settings)'
        : '记住我的选择，不再提醒（可在设置里修改）',
      checkboxChecked: false,
    });
    const action = result.response === 0 ? 'tray' : result.response === 1 ? 'quit' : 'cancel';
    handleCloseDecision({ action, remember: Boolean(result.checkboxChecked) });
  } catch (err) {
    bootLog('CLOSE_DIALOG_ERR', err instanceof Error ? err.message : String(err));
  } finally {
    closeDialogPending = false;
  }
}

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
  activeVaultDir = vaultDir;
  currentCloseBehavior = readCloseBehaviorFromDisk();
  refreshTrayMenu();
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
    return openOrUpdateStickyWindow(rawSticky);
  });

  ipcMain.handle('desktop:sticky-set-pinned', async (event, pinned) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false, pinned: false };
    let isSticky = false;
    for (const candidate of stickyWindows.values()) {
      if (candidate === win) {
        isSticky = true;
        break;
      }
    }
    if (!isSticky) return { ok: false, pinned: false };
    const nextPinned = Boolean(pinned);
    try {
      win.setAlwaysOnTop(nextPinned, nextPinned ? 'pop-up-menu' : 'normal');
      if (nextPinned) {
        win.moveTop();
      }
      return { ok: true, pinned: nextPinned };
    } catch (err) {
      bootLog('STICKY_PIN_ERR', err instanceof Error ? err.message : String(err));
      return { ok: false, pinned: win.isAlwaysOnTop() };
    }
  });

  ipcMain.handle('desktop:sticky-close', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    for (const candidate of stickyWindows.values()) {
      if (candidate === win) {
        win.close();
        return;
      }
    }
  });

  ipcMain.handle('desktop:get-close-behavior', async () => {
    return readCloseBehaviorFromDisk();
  });

  ipcMain.handle('desktop:set-close-behavior', async (_event, behavior) => {
    return writeCloseBehaviorToDisk(behavior);
  });

  ipcMain.handle('desktop:respond-close-request', async (_event, decision) => {
    handleCloseDecision(decision);
  });

  ipcMain.handle('desktop:pet-open', async (_event, rawPet) => {
    return openOrUpdateDesktopPetWindow(rawPet, { createIfClosed: true });
  });

  ipcMain.handle('desktop:pet-update-state', async (_event, rawPet) => {
    return openOrUpdateDesktopPetWindow(rawPet, { createIfClosed: false });
  });

  ipcMain.handle('desktop:pet-close-from-main', async () => {
    closeDesktopPetWindow({ silent: true });
    return { ok: true, open: false };
  });

  ipcMain.handle('desktop:pet-is-open', async () => {
    return isDesktopPetOpen();
  });

  ipcMain.on('desktop:pet-set-position', (event, coords) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    if (!coords || typeof coords !== 'object') return;
    const rawX = Number(coords.x);
    const rawY = Number(coords.y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
    try {
      const clamped = clampPetDragPosition(rawX, rawY);
      petWindow.setBounds({
        x: clamped.x,
        y: clamped.y,
        width: PET_WIN_WIDTH,
        height: PET_WIN_HEIGHT,
      });
    } catch {
      // Ignore rapid drag bounds errors
    }
  });

  ipcMain.handle('desktop:pet-get-position', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return getDefaultPetPosition();
    }
    try {
      const [x, y] = petWindow.getPosition();
      return { x, y };
    } catch {
      return getDefaultPetPosition();
    }
  });

  ipcMain.handle('desktop:pet-save-position', async (event, coords) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return getDefaultPetPosition();
    }
    let rawX = coords && Number.isFinite(Number(coords.x)) ? Number(coords.x) : NaN;
    let rawY = coords && Number.isFinite(Number(coords.y)) ? Number(coords.y) : NaN;
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      try {
        const [x, y] = petWindow.getPosition();
        rawX = x;
        rawY = y;
      } catch {
        const def = getDefaultPetPosition();
        rawX = def.x;
        rawY = def.y;
      }
    }
    const saved = savePetPosition(rawX, rawY);
    try {
      petWindow.setBounds({
        x: saved.x,
        y: saved.y,
        width: PET_WIN_WIDTH,
        height: PET_WIN_HEIGHT,
      });
    } catch {
      // Ignore teardown race
    }
    return saved;
  });

  ipcMain.handle('desktop:pet-context-menu', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    showDesktopPetContextMenu();
  });

  ipcMain.handle('desktop:pet-focus-main', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    showAndFocusMainWindow();
    emitDesktopPetEvent({ type: 'focus_main' });
  });

  ipcMain.handle('desktop:pet-close', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    closeDesktopPetWindow();
  });

  ipcMain.on('desktop:pet-poked', (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    emitDesktopPetEvent({ type: 'poked' });
  });

  ipcMain.handle('desktop:pet-switch-next', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return { ok: false };
    }
    return switchToNextDesktopPetMascot();
  });

  ipcMain.handle('desktop:list-capture-sources', async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: false,
      });

      const ownMediaIds = new Set();
      for (const win of [mainWindow, petWindow, ...stickyWindows.values()]) {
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

const SAFE_MASCOT_BASENAME_RE = /^[a-z0-9-]+\.(webp|png|jpg)$/;
const INLINE_MASCOT_DATA_URI_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_MASCOT_DATA_URI_LEN = 350_000;
const MAX_MASCOT_FILE_BYTES = 260_000;

function resolveStickyMascotDataUri(rawImageSrc) {
  if (typeof rawImageSrc !== 'string') return null;
  const trimmed = rawImageSrc.trim();
  if (!trimmed) return null;

  if (trimmed.length <= MAX_MASCOT_DATA_URI_LEN && INLINE_MASCOT_DATA_URI_RE.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }

  try {
    const cleanPath = trimmed.split(/[?#]/)[0];
    if (cleanPath.includes('..')) return null;
    const normalized = cleanPath.replace(/\\/g, '/');
    let relAfter = null;
    if (/^(?:\.\/|\/)?mascots\/([^/]+)$/.test(normalized)) {
      relAfter = normalized.replace(/^(?:\.\/|\/)?mascots\//, '');
    } else if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/mascots\/([^/]+)$/i.test(normalized)) {
      relAfter = normalized.replace(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/mascots\//i, '');
    }
    if (!relAfter || !SAFE_MASCOT_BASENAME_RE.test(relAfter)) return null;

    const candidateDirs = [
      path.join(resolveBundleRoot(), 'web', 'mascots'),
      path.resolve(__dirname, '../web/dist/mascots'),
      path.resolve(__dirname, '../web/public/mascots'),
    ];

    for (const dir of candidateDirs) {
      const resolvedDir = path.resolve(dir);
      const candidateFile = path.resolve(resolvedDir, relAfter);
      if (path.dirname(candidateFile) !== resolvedDir) continue;
      if (!fs.existsSync(candidateFile)) continue;
      const stat = fs.statSync(candidateFile);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_MASCOT_FILE_BYTES) continue;
      const ext = path.extname(relAfter).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' ? 'image/jpeg' : 'image/webp';
      const b64 = fs.readFileSync(candidateFile).toString('base64');
      const uri = `data:${mime};base64,${b64}`;
      if (uri.length <= MAX_MASCOT_DATA_URI_LEN) {
        return uri;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeStickyMascot(rawMascot) {
  if (!rawMascot || typeof rawMascot !== 'object') return null;
  const imageDataUri = resolveStickyMascotDataUri(rawMascot.imageSrc);
  if (!imageDataUri) return null;
  const name = typeof rawMascot.name === 'string' ? rawMascot.name.trim().slice(0, 40) : '';
  const quote = typeof rawMascot.quote === 'string' ? rawMascot.quote.trim().slice(0, 120) : '';
  return { name, quote, imageDataUri };
}

function buildStickyHtml(sticky) {
  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;
  const isEn = sticky.locale === 'en';
  const defaultTitle = isEn ? 'Floating Sticky' : '悬浮便签';
  const safeTitle = escapeHtml(sticky.title || defaultTitle);
  const safeBody = escapeHtml(sticky.text || '');
  const htmlLang = isEn ? 'en' : 'zh-CN';
  const badgeText = isEn ? 'Desktop Sticky' : '桌面便签';
  const pinLabelOn = isEn ? '📌 Pinned' : '📌 已置顶';
  const pinLabelOff = isEn ? '📌 Pin' : '📌 置顶';
  const pinTitle = isEn ? 'Toggle Always on Top' : '切换窗口置顶状态';
  const closeTitle = isEn ? 'Close floating sticky (Esc)' : '关闭悬浮便签 (Esc)';
  const footerLeft = isEn ? 'MarkLoop' : '圈圈划划 · MarkLoop';
  const footerRight = isEn ? 'Drag top bar · Esc close' : '拖动顶部移动 · Esc 关闭';
  const mascot = sticky.mascot && sticky.mascot.imageDataUri ? sticky.mascot : null;
  const mascotToggleHideTitle = isEn ? 'Hide mini mascot' : '隐藏角落小搭档';
  const mascotToggleShowTitle = isEn ? 'Show mini mascot' : '显示角落小搭档';
  const mascotTooltip = mascot
    ? [mascot.name, mascot.quote].filter(Boolean).join(' · ') || (isEn ? 'Study Buddy' : '学习小搭档')
    : '';

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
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
    position: relative;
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
    padding: 6px 9px;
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
    white-space: nowrap;
  }
  .controls {
    -webkit-app-region: no-drag;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .mascot-btn {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF8;
    color: #1E1D1B;
    font-size: 12px;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    padding: 0;
  }
  .mascot-btn.off {
    opacity: 0.55;
    box-shadow: none;
  }
  .mascot-btn:hover {
    background: #FDF0C4;
  }
  .pin-btn {
    height: 24px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #1E1D1B;
    color: #FAF6EC;
    font-size: 11px;
    font-weight: 800;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    box-shadow: 1.5px 1.5px 0 rgba(30, 29, 27, 0.35);
    white-space: nowrap;
  }
  .pin-btn.unpinned {
    background: #FFFDF8;
    color: #1E1D1B;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
  }
  .pin-btn:hover {
    opacity: 0.9;
  }
  .close-btn {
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
  .body.has-mascot {
    padding-bottom: 52px;
  }
  .frame.mascot-hidden .body.has-mascot {
    padding-bottom: 12px;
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
  .mascot-badge {
    position: absolute;
    right: 10px;
    bottom: 31px;
    width: 42px;
    height: 42px;
    border-radius: 10px;
    border: 2px solid #1E1D1B;
    background: #FFFDF8;
    box-shadow: 2px 2px 0 #1E1D1B;
    overflow: hidden;
    z-index: 5;
    user-select: none;
    transition: transform 120ms ease;
  }
  .mascot-badge:hover {
    transform: translate(-1px, -1px);
  }
  .mascot-badge img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    pointer-events: none;
  }
  .frame.mascot-hidden .mascot-badge {
    display: none;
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
  <div id="stickyFrame" class="frame">
    <div class="tape-bar">
      <span class="badge">${escapeHtml(badgeText)}</span>
      <div class="controls">
        ${mascot ? `<button id="mascotToggleBtn" class="mascot-btn" type="button" title="${escapeHtml(mascotToggleHideTitle)}" aria-label="${escapeHtml(mascotToggleHideTitle)}" aria-pressed="true">🐾</button>` : ''}
        <button id="pinBtn" class="pin-btn" type="button" title="${escapeHtml(pinTitle)}" aria-pressed="true">${escapeHtml(pinLabelOn)}</button>
        <button id="closeBtn" class="close-btn" type="button" title="${escapeHtml(closeTitle)}" aria-label="${escapeHtml(closeTitle)}">×</button>
      </div>
    </div>
    <div class="body${mascot ? ' has-mascot' : ''}">
      <h1 class="title">${safeTitle}</h1>
      <p class="text">${safeBody}</p>
    </div>
    ${mascot ? `<div id="mascotBadge" class="mascot-badge" title="${escapeHtml(mascotTooltip)}"><img src="${mascot.imageDataUri}" alt="${escapeHtml(mascot.name || 'Mascot')}" /></div>` : ''}
    <div class="footer">
      <span>${escapeHtml(footerLeft)}</span>
      <span>${escapeHtml(footerRight)}</span>
    </div>
  </div>
  <script>
    (function () {
      var pinned = true;
      var mascotVisible = true;
      var frameEl = document.getElementById('stickyFrame');
      var mascotToggleBtn = document.getElementById('mascotToggleBtn');
      var pinBtn = document.getElementById('pinBtn');
      var closeBtn = document.getElementById('closeBtn');
      var labelOn = ${JSON.stringify(pinLabelOn)};
      var labelOff = ${JSON.stringify(pinLabelOff)};
      var mascotHideTitle = ${JSON.stringify(mascotToggleHideTitle)};
      var mascotShowTitle = ${JSON.stringify(mascotToggleShowTitle)};

      function closeSelf() {
        if (window.markloopSticky && typeof window.markloopSticky.close === 'function') {
          window.markloopSticky.close().catch(function () { window.close(); });
        } else {
          window.close();
        }
      }

      function renderPinState() {
        if (!pinBtn) return;
        pinBtn.textContent = pinned ? labelOn : labelOff;
        pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        if (pinned) {
          pinBtn.classList.remove('unpinned');
        } else {
          pinBtn.classList.add('unpinned');
        }
      }

      if (mascotToggleBtn && frameEl) {
        mascotToggleBtn.addEventListener('click', function () {
          mascotVisible = !mascotVisible;
          if (mascotVisible) {
            frameEl.classList.remove('mascot-hidden');
            mascotToggleBtn.classList.remove('off');
            mascotToggleBtn.setAttribute('aria-pressed', 'true');
            mascotToggleBtn.setAttribute('title', mascotHideTitle);
            mascotToggleBtn.setAttribute('aria-label', mascotHideTitle);
          } else {
            frameEl.classList.add('mascot-hidden');
            mascotToggleBtn.classList.add('off');
            mascotToggleBtn.setAttribute('aria-pressed', 'false');
            mascotToggleBtn.setAttribute('title', mascotShowTitle);
            mascotToggleBtn.setAttribute('aria-label', mascotShowTitle);
          }
        });
      }

      if (pinBtn) {
        pinBtn.addEventListener('click', function () {
          var next = !pinned;
          if (window.markloopSticky && typeof window.markloopSticky.setAlwaysOnTop === 'function') {
            window.markloopSticky.setAlwaysOnTop(next).then(function (res) {
              pinned = res && typeof res.pinned === 'boolean' ? res.pinned : next;
              renderPinState();
            }).catch(function () {
              pinned = next;
              renderPinState();
            });
          } else {
            pinned = next;
            renderPinState();
          }
        });
      }

      if (closeBtn) {
        closeBtn.addEventListener('click', closeSelf);
      }

      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeSelf();
        }
      });
    })();
  </script>
</body>
</html>`;
}

function openOrUpdateStickyWindow(rawSticky) {
  if (!rawSticky || typeof rawSticky !== 'object') {
    return { ok: false, windowCount: stickyWindows.size };
  }
  const locale =
    rawSticky.locale === 'en'
      ? 'en'
      : rawSticky.locale === 'zh-CN'
        ? 'zh-CN'
        : readLocaleFromDisk();
  const stickyId =
    typeof rawSticky.id === 'string' && rawSticky.id.trim()
      ? rawSticky.id.trim()
      : 'sticky-default';
  const defaultTitle = locale === 'en' ? 'Floating Sticky' : '悬浮便签';
  const sticky = {
    id: stickyId,
    title: typeof rawSticky.title === 'string' && rawSticky.title.trim() ? rawSticky.title : defaultTitle,
    text: typeof rawSticky.text === 'string' ? rawSticky.text : '',
    accent:
      typeof rawSticky.accent === 'string' && STICKY_ACCENTS[rawSticky.accent]
        ? rawSticky.accent
        : 'cream',
    locale,
    mascot: normalizeStickyMascot(rawSticky.mascot),
  };

  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildStickyHtml(sticky))}`;

  try {
    const existing = stickyWindows.get(stickyId);
    if (existing && !existing.isDestroyed()) {
      existing.setTitle(sticky.title);
      existing.setBackgroundColor(palette.bg);
      existing.setAlwaysOnTop(true, 'pop-up-menu');
      existing.loadURL(dataUrl).catch((err) => {
        bootLog('STICKY_ERR', `reload failed (${stickyId}): ${err instanceof Error ? err.message : String(err)}`);
      });
      if (!IS_SMOKE_TEST) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.moveTop();
        existing.focus();
      }
      refreshTrayMenu();
      bootLog(
        'STICKY_OPEN',
        JSON.stringify({ id: stickyId, updated: true, smoke: IS_SMOKE_TEST, windowCount: stickyWindows.size }),
      );
      return { ok: true, windowCount: stickyWindows.size };
    }

    const winWidth = 320;
    const winHeight = 270;
    let x;
    let y;
    try {
      let display = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          display = screen.getDisplayMatching(mainWindow.getBounds());
        } catch {
          display = null;
        }
      }
      if (!display) {
        display = screen.getPrimaryDisplay();
      }
      const area = display.workArea;
      const offset = (stickyWindows.size % 6) * 28;
      x = Math.round(
        Math.max(
          area.x + 20,
          Math.min(area.x + area.width - winWidth - 20, area.x + area.width - winWidth - 24 - offset),
        ),
      );
      y = Math.round(
        Math.max(
          area.y + 20,
          Math.min(area.y + area.height - winHeight - 20, area.y + 32 + offset),
        ),
      );
    } catch {
      x = undefined;
      y = undefined;
    }

    const stickyWin = new BrowserWindow({
      width: winWidth,
      height: winHeight,
      minWidth: 250,
      minHeight: 190,
      maxWidth: 640,
      maxHeight: 680,
      x,
      y,
      frame: false,
      resizable: true,
      minimizable: true,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: false,
      alwaysOnTop: true,
      show: false,
      backgroundColor: palette.bg,
      title: sticky.title,
      icon: resolveWindowIcon(),
      webPreferences: {
        preload: path.join(__dirname, 'sticky-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    stickyWin.setAlwaysOnTop(true, 'pop-up-menu');
    stickyWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    attachContextMenu(stickyWin, { includeAiActions: false });
    stickyWindows.set(stickyId, stickyWin);
    refreshTrayMenu();

    let revealed = false;
    const revealSticky = (reason) => {
      if (revealed || stickyWin.isDestroyed() || IS_SMOKE_TEST) return;
      revealed = true;
      try {
        stickyWin.setAlwaysOnTop(true, 'pop-up-menu');
        stickyWin.show();
        stickyWin.moveTop();
        stickyWin.focus();
        bootLog(
          'STICKY_OPEN',
          JSON.stringify({
            id: stickyId,
            reason,
            bounds: stickyWin.getBounds(),
            windowCount: stickyWindows.size,
          }),
        );
      } catch (err) {
        bootLog('STICKY_ERR', `reveal failed (${stickyId}): ${err instanceof Error ? err.message : String(err)}`);
      }
    };

    if (!IS_SMOKE_TEST) {
      stickyWin.once('ready-to-show', () => revealSticky('ready-to-show'));
      const fallbackTimer = setTimeout(() => revealSticky('fallback-250ms'), 250);
      stickyWin.once('closed', () => clearTimeout(fallbackTimer));
    } else {
      bootLog(
        'STICKY_OPEN',
        JSON.stringify({ id: stickyId, smoke: true, windowCount: stickyWindows.size }),
      );
    }

    stickyWin.loadURL(dataUrl).catch((err) => {
      bootLog('STICKY_ERR', `loadURL failed (${stickyId}): ${err instanceof Error ? err.message : String(err)}`);
    });

    stickyWin.on('closed', () => {
      if (stickyWindows.get(stickyId) === stickyWin) {
        stickyWindows.delete(stickyId);
      }
      refreshTrayMenu();
    });

    return { ok: true, windowCount: stickyWindows.size };
  } catch (err) {
    bootLog('STICKY_ERR', `create failed (${stickyId}): ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, windowCount: stickyWindows.size };
  }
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

const PET_WIN_WIDTH = 240;
const PET_WIN_HEIGHT = 240;
const VALID_PET_MOODS = new Set(['idle', 'thinking', 'celebrate', 'encourage', 'focus_done', 'error']);

const DEFAULT_PET_PROFILE = {
  id: 'default',
  nameZh: '桌宠',
  nameEn: 'Desktop Pet',
  imageSrc: '',
  accent: 'lilac',
};

function isDesktopPetOpen() {
  return Boolean(petWindow && !petWindow.isDestroyed());
}

function emitDesktopPetEvent(payload) {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    !mainWindow.webContents ||
    mainWindow.webContents.isDestroyed()
  ) {
    return;
  }
  try {
    mainWindow.webContents.send('desktop:pet-event', payload);
  } catch {
    // Ignore teardown race
  }
}

function getDesktopPetPosFilePath() {
  return path.join(resolvedUserDataDir || app.getPath('userData'), 'desktop-pet-pos.json');
}

function getDefaultPetPosition() {
  try {
    const area = screen.getPrimaryDisplay().workArea;
    return {
      x: Math.round(area.x + area.width - PET_WIN_WIDTH - 24),
      y: Math.round(area.y + area.height - PET_WIN_HEIGHT - 16),
    };
  } catch {
    return { x: 80, y: 80 };
  }
}

function clampPetPosition(x, y) {
  try {
    const cx = Math.round(x + PET_WIN_WIDTH / 2);
    const cy = Math.round(y + PET_WIN_HEIGHT / 2);
    const display = screen.getDisplayNearestPoint({ x: cx, y: cy }) || screen.getPrimaryDisplay();
    const area = display.workArea;
    const minX = area.x;
    const maxX = Math.max(area.x, area.x + area.width - PET_WIN_WIDTH);
    const minY = area.y;
    const maxY = Math.max(area.y, area.y + area.height - PET_WIN_HEIGHT);
    return {
      x: Math.round(Math.min(maxX, Math.max(minX, x))),
      y: Math.round(Math.min(maxY, Math.max(minY, y))),
    };
  } catch {
    return { x: Math.round(x), y: Math.round(y) };
  }
}

function clampPetDragPosition(x, y) {
  try {
    const cx = Math.round(x + PET_WIN_WIDTH / 2);
    const cy = Math.round(y + PET_WIN_HEIGHT / 2);
    const display = screen.getDisplayNearestPoint({ x: cx, y: cy }) || screen.getPrimaryDisplay();
    const area = display.workArea;
    const margin = 48;
    const minX = area.x - PET_WIN_WIDTH + margin;
    const maxX = area.x + area.width - margin;
    const minY = area.y - 24;
    const maxY = area.y + area.height - margin;
    return {
      x: Math.round(Math.min(maxX, Math.max(minX, x))),
      y: Math.round(Math.min(maxY, Math.max(minY, y))),
    };
  } catch {
    return { x: Math.round(x), y: Math.round(y) };
  }
}

function readSavedPetPosition() {
  const posPath = getDesktopPetPosFilePath();
  try {
    if (fs.existsSync(posPath)) {
      const parsed = JSON.parse(fs.readFileSync(posPath, 'utf8'));
      if (
        parsed &&
        typeof parsed === 'object' &&
        Number.isFinite(Number(parsed.x)) &&
        Number.isFinite(Number(parsed.y))
      ) {
        return clampPetPosition(Number(parsed.x), Number(parsed.y));
      }
    }
  } catch {
    // Ignore corrupted position file and fall back to default
  }
  return getDefaultPetPosition();
}

function savePetPosition(x, y) {
  const clamped = clampPetPosition(x, y);
  const posPath = getDesktopPetPosFilePath();
  try {
    fs.mkdirSync(path.dirname(posPath), { recursive: true });
    const serialized = `${JSON.stringify({ x: clamped.x, y: clamped.y }, null, 2)}\n`;
    const tmpPath = `${posPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, posPath);
    } catch {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore temp cleanup race
      }
      fs.writeFileSync(posPath, serialized, 'utf8');
    }
  } catch (err) {
    bootLog('PET_POS_WRITE_ERR', err instanceof Error ? err.message : String(err));
  }
  return clamped;
}

function normalizeDesktopPetPayload(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const locale =
    src.locale === 'en'
      ? 'en'
      : src.locale === 'zh-CN'
        ? 'zh-CN'
        : currentPetState && currentPetState.locale
          ? currentPetState.locale
          : readLocaleFromDisk();
  const isEn = locale === 'en';

  const id =
    typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 40)
      : currentPetState && currentPetState.id
        ? currentPetState.id
        : DEFAULT_PET_PROFILE.id;

  const name =
    typeof src.name === 'string' && src.name.trim()
      ? src.name.trim().slice(0, 40)
      : isEn
        ? DEFAULT_PET_PROFILE.nameEn
        : DEFAULT_PET_PROFILE.nameZh;

  const hasExplicitImageSrc = Object.prototype.hasOwnProperty.call(src, 'imageSrc');
  let imageDataUri = resolveStickyMascotDataUri(src.imageSrc) || '';
  if (!hasExplicitImageSrc && !imageDataUri && currentPetState && currentPetState.id === id && currentPetState.imageDataUri) {
    imageDataUri = currentPetState.imageDataUri;
  }

  const accent =
    typeof src.accent === 'string' && STICKY_ACCENTS[src.accent]
      ? src.accent
      : DEFAULT_PET_PROFILE.accent;

  const mood =
    typeof src.mood === 'string' && VALID_PET_MOODS.has(src.mood) ? src.mood : 'idle';

  const fallbackQuotes = isEn
    ? [
        'Poke! Upload a local transparent PNG/WebP in Settings to customize me!',
        'One small card at a time — you got this!',
        'Double-click me anytime to jump back to MarkLoop!',
      ]
    : [
        '戳我干嘛～在设置里上传本地透明 PNG/WebP 就能换上你的专属立绘哦！',
        '一张一张来，我已经把荧光笔准备好啦！',
        '双击我就能随时唤回圈圈划划主窗口哦～',
      ];

  const rawQuotes = Array.isArray(src.quotes)
    ? src.quotes
        .filter((q) => typeof q === 'string' && q.trim().length > 0)
        .map((q) => q.trim().slice(0, 140))
        .slice(0, 12)
    : [];
  const quotes = rawQuotes.length > 0 ? rawQuotes : fallbackQuotes;

  const bubbleText =
    typeof src.bubbleText === 'string' && src.bubbleText.trim()
      ? src.bubbleText.trim().slice(0, 140)
      : '';

  const focusTimerText =
    typeof src.focusTimerText === 'string' && src.focusTimerText.trim()
      ? src.focusTimerText.trim().slice(0, 32)
      : '';

  const availableMascots = Array.isArray(src.availableMascots)
    ? src.availableMascots
        .filter((m) => m && typeof m === 'object' && typeof m.id === 'string' && m.id.trim())
        .map((m) => ({
          id: m.id.trim().slice(0, 40),
          name:
            typeof m.name === 'string' && m.name.trim()
              ? m.name.trim().slice(0, 40)
              : m.id.trim().slice(0, 40),
        }))
        .slice(0, 16)
    : [];

  return {
    id,
    name,
    imageDataUri,
    accent,
    locale,
    quotes,
    bubbleText,
    mood,
    focusTimerText,
    availableMascots,
  };
}

function safeInlineJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildDesktopPetHtml(initialState) {
  const isEn = initialState.locale === 'en';
  const htmlLang = isEn ? 'en' : 'zh-CN';
  const initialJson = safeInlineJson(initialState);

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<title>${escapeHtml(initialState.name || 'MarkLoop Pet')}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: ${PET_WIN_WIDTH}px;
    height: ${PET_WIN_HEIGHT}px;
    background: transparent !important;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
    color: #1E1D1B;
  }
  .pet-root {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    padding: 6px 8px 6px 8px;
  }
  .bubble-slot {
    width: 100%;
    min-height: 64px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 6px;
    pointer-events: none;
  }
  .speech-bubble {
    position: relative;
    max-width: 214px;
    padding: 6px 10px;
    border-radius: 12px;
    border: 2px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 3px 3px 0 #1E1D1B;
    font-size: 12px;
    line-height: 1.36;
    font-weight: 600;
    color: #1E1D1B;
    text-align: center;
    cursor: pointer;
    pointer-events: auto;
    opacity: 0;
    transform: translateY(6px) scale(0.92);
    transition: opacity 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    visibility: hidden;
    word-break: break-word;
  }
  .speech-bubble.visible {
    opacity: 1;
    transform: translateY(0) scale(1);
    visibility: visible;
  }
  .speech-bubble::before {
    content: "";
    position: absolute;
    left: 50%;
    bottom: -9px;
    transform: translateX(-50%);
    border-width: 8px 7px 0 7px;
    border-style: solid;
    border-color: #1E1D1B transparent transparent transparent;
  }
  .speech-bubble::after {
    content: "";
    position: absolute;
    left: 50%;
    bottom: -6px;
    transform: translateX(-50%);
    border-width: 6px 5px 0 5px;
    border-style: solid;
    border-color: #FFFDF7 transparent transparent transparent;
  }
  .bubble-text {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .pet-interactive {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
  }
  .pet-stage {
    position: relative;
    width: 128px;
    height: 128px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    touch-action: none;
  }
  .pet-root.dragging .pet-stage {
    cursor: grabbing;
  }
  .pet-avatar,
  .pet-fallback {
    width: 128px;
    height: 128px;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    filter: drop-shadow(0 4px 6px rgba(30, 29, 27, 0.28));
    animation: petFloat 3.2s ease-in-out infinite;
    transform-origin: center bottom;
    will-change: transform;
  }
  .pet-avatar {
    object-fit: contain;
    display: block;
  }
  .pet-avatar.hidden,
  .pet-fallback.hidden {
    display: none;
  }
  .pet-stage.poked .pet-avatar,
  .pet-stage.poked .pet-fallback {
    animation: petPoke 460ms cubic-bezier(0.22, 1, 0.36, 1) 1;
  }
  .mood-spark {
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 16px;
    line-height: 1;
    pointer-events: none;
    opacity: 0;
    transform: scale(0.7);
    transition: opacity 180ms ease, transform 180ms ease;
    filter: drop-shadow(0 1px 1px rgba(30, 29, 27, 0.35));
  }
  .mood-spark.visible {
    opacity: 1;
    transform: scale(1);
  }
  @keyframes petFloat {
    0%, 100% { transform: translateY(0px); }
    50% { transform: translateY(-4px); }
  }
  @keyframes petPoke {
    0% { transform: scale(1, 1) translateY(0px); }
    22% { transform: scale(1.12, 0.88) translateY(4px); }
    52% { transform: scale(0.93, 1.09) translateY(-10px); }
    78% { transform: scale(1.04, 0.96) translateY(1px); }
    100% { transform: scale(1, 1) translateY(0px); }
  }
  .foot-strip {
    position: relative;
    height: 28px;
    margin-top: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
  }
  .timer-pill {
    display: none;
    align-items: center;
    gap: 4px;
    padding: 2px 9px;
    border-radius: 999px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 2px 2px 0 #1E1D1B;
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    color: #1E1D1B;
    white-space: nowrap;
    transition: opacity 150ms ease;
  }
  .timer-pill.active {
    display: inline-flex;
  }
  .hover-bar {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    opacity: 0;
    pointer-events: none;
    transform: translateY(4px);
    transition: opacity 150ms ease, transform 150ms ease;
  }
  .pet-interactive:hover .hover-bar {
    opacity: 1;
    pointer-events: auto;
    transform: translateY(0);
  }
  .pet-interactive:hover .timer-pill.active {
    opacity: 0;
    pointer-events: none;
  }
  .pet-root.dragging .hover-bar {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .pill-btn {
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF7;
    color: #1E1D1B;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 90ms ease, background 120ms ease;
    white-space: nowrap;
  }
  .pill-btn:hover {
    background: #FDF0C4;
    transform: translate(-0.5px, -0.5px);
  }
  .pill-btn:active {
    transform: translate(1px, 1px);
    box-shadow: none;
  }
  .pill-btn.hidden {
    display: none;
  }
</style>
</head>
<body>
  <div id="petRoot" class="pet-root">
    <div class="bubble-slot">
      <div id="speechBubble" class="speech-bubble" role="status" aria-live="polite">
        <span id="bubbleText" class="bubble-text"></span>
      </div>
    </div>
    <div class="pet-interactive">
      <div id="petStage" class="pet-stage">
        <span id="moodSpark" class="mood-spark" aria-hidden="true"></span>
        <img id="petAvatar" class="pet-avatar${initialState.imageDataUri ? '' : ' hidden'}" draggable="false"${initialState.imageDataUri ? ` src="${initialState.imageDataUri}"` : ''} alt="${escapeHtml(initialState.name)}" />
        <div id="petFallbackSvg" class="pet-fallback${initialState.imageDataUri ? ' hidden' : ''}" aria-hidden="true">
          <svg width="108" height="108" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="14" y="16" width="84" height="84" rx="28" fill="#1E1D1B" opacity="0.92" />
            <rect x="10" y="12" width="84" height="84" rx="28" fill="#FFFDF7" stroke="#1E1D1B" stroke-width="3.5" />
            <rect x="17" y="19" width="70" height="70" rx="22" stroke="#1E1D1B" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.32" />
            <path d="M52 24 C55 39 63 47 78 50 C63 53 55 61 52 76 C49 61 41 53 26 50 C41 47 49 39 52 24 Z" fill="#FDF0C4" stroke="#1E1D1B" stroke-width="3" stroke-linejoin="round" />
            <circle cx="46" cy="49" r="2.6" fill="#1E1D1B" />
            <circle cx="58" cy="49" r="2.6" fill="#1E1D1B" />
            <path d="M49 55 Q52 58 55 55" stroke="#1E1D1B" stroke-width="2.2" stroke-linecap="round" fill="none" />
            <circle cx="41.5" cy="53" r="2.6" fill="#F8C7BC" />
            <circle cx="62.5" cy="53" r="2.6" fill="#F8C7BC" />
            <path d="M77 25 L79 31 L85 33 L79 35 L77 41 L75 35 L69 33 L75 31 Z" fill="#E8DDFD" stroke="#1E1D1B" stroke-width="2" stroke-linejoin="round" />
            <path d="M29 68 L30.5 72 L34.5 73.5 L30.5 75 L29 79 L27.5 75 L23.5 73.5 L27.5 72 Z" fill="#D4F3E4" stroke="#1E1D1B" stroke-width="1.8" stroke-linejoin="round" />
          </svg>
        </div>
      </div>
      <div class="foot-strip">
        <span id="timerPill" class="timer-pill"></span>
        <div id="hoverBar" class="hover-bar">
          <button id="btnMain" class="pill-btn" type="button"></button>
          <button id="btnSwap" class="pill-btn" type="button"></button>
          <button id="btnHide" class="pill-btn" type="button"></button>
        </div>
      </div>
    </div>
  </div>
  <script>
    (function () {
      var state = ${initialJson};
      var rootEl = document.getElementById('petRoot');
      var bubbleEl = document.getElementById('speechBubble');
      var bubbleTextEl = document.getElementById('bubbleText');
      var stageEl = document.getElementById('petStage');
      var avatarEl = document.getElementById('petAvatar');
      var fallbackEl = document.getElementById('petFallbackSvg');
      var sparkEl = document.getElementById('moodSpark');
      var timerPillEl = document.getElementById('timerPill');
      var btnMain = document.getElementById('btnMain');
      var btnSwap = document.getElementById('btnSwap');
      var btnHide = document.getElementById('btnHide');

      var bubbleTimer = null;
      var pokeTimer = null;
      var quoteIdx = -1;
      var lastBubbleShown = '';

      function showBubble(text) {
        var clean = typeof text === 'string' ? text.trim() : '';
        if (!clean) return;
        bubbleTextEl.textContent = clean;
        bubbleEl.classList.add('visible');
        lastBubbleShown = clean;
        if (bubbleTimer) clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(function () {
          bubbleEl.classList.remove('visible');
        }, 5500);
      }

      function hideBubble() {
        if (bubbleTimer) {
          clearTimeout(bubbleTimer);
          bubbleTimer = null;
        }
        bubbleEl.classList.remove('visible');
      }

      function triggerPokeAnimation() {
        stageEl.classList.remove('poked');
        void stageEl.offsetWidth;
        stageEl.classList.add('poked');
        if (pokeTimer) clearTimeout(pokeTimer);
        pokeTimer = setTimeout(function () {
          stageEl.classList.remove('poked');
        }, 480);
      }

      function pickNextQuote() {
        var list = Array.isArray(state.quotes) && state.quotes.length > 0 ? state.quotes : [];
        if (list.length === 0) return state.name || '';
        quoteIdx = (quoteIdx + 1) % list.length;
        return list[quoteIdx];
      }

      function updateSpark(mood) {
        var icon = '';
        if (mood === 'celebrate') icon = '✨';
        else if (mood === 'thinking') icon = '💭';
        else if (mood === 'focus_done') icon = '🎉';
        else if (mood === 'encourage') icon = '💪';
        else if (mood === 'error') icon = '⚡';
        sparkEl.textContent = icon;
        if (icon) sparkEl.classList.add('visible');
        else sparkEl.classList.remove('visible');
      }

      function applyState(next, isInitial) {
        var prevId = state ? state.id : '';
        var prevMood = state ? state.mood : 'idle';
        state = next || state;
        var isEn = state.locale === 'en';
        document.documentElement.lang = isEn ? 'en' : 'zh-CN';
        document.title = state.name || 'MarkLoop Pet';

        if (state.imageDataUri) {
          if (avatarEl.getAttribute('src') !== state.imageDataUri) {
            avatarEl.setAttribute('src', state.imageDataUri);
          }
          avatarEl.classList.remove('hidden');
          if (fallbackEl) fallbackEl.classList.add('hidden');
        } else {
          if (avatarEl.hasAttribute('src')) {
            avatarEl.removeAttribute('src');
          }
          avatarEl.classList.add('hidden');
          if (fallbackEl) fallbackEl.classList.remove('hidden');
        }
        avatarEl.setAttribute('alt', state.name || 'Desktop Pet');
        stageEl.setAttribute(
          'title',
          isEn
            ? (state.name || 'Desktop Pet') + ' · Click to poke · Drag to move · Double-click for MarkLoop'
            : (state.name || '桌宠') + ' · 点我戳一戳 · 拖拽移动 · 双击唤回主窗'
        );

        btnMain.textContent = isEn ? 'Main' : '主窗';
        btnSwap.textContent = isEn ? 'Swap' : '换只';
        btnHide.textContent = isEn ? 'Hide' : '收起';
        var canSwap = Array.isArray(state.availableMascots) && state.availableMascots.length > 1;
        btnSwap.classList.toggle('hidden', !canSwap);

        if (state.focusTimerText) {
          timerPillEl.textContent = '⏱ ' + state.focusTimerText;
          timerPillEl.classList.add('active');
        } else {
          timerPillEl.textContent = '';
          timerPillEl.classList.remove('active');
        }

        updateSpark(state.mood);

        if (state.bubbleText && (isInitial || state.bubbleText !== lastBubbleShown || prevId !== state.id || prevMood !== state.mood)) {
          showBubble(state.bubbleText);
          if (!isInitial && (state.mood === 'celebrate' || state.mood === 'focus_done' || prevId !== state.id)) {
            triggerPokeAnimation();
          }
        } else if (!isInitial && prevId && state.id && prevId !== state.id) {
          quoteIdx = -1;
          triggerPokeAnimation();
          showBubble(pickNextQuote());
        }
      }

      bubbleEl.addEventListener('click', function (e) {
        e.stopPropagation();
        hideBubble();
      });

      btnMain.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.focusMain();
      });

      btnSwap.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.switchNextMascot();
      });

      btnHide.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.closePet();
      });

      // Pointer drag (zero DPI drift via screenX/screenY delta from DIP window position) + poke click
      var pointerActive = false;
      var activePointerId = null;
      var dragged = false;
      var startScreenX = 0;
      var startScreenY = 0;
      var startWinX = 0;
      var startWinY = 0;
      var latestTargetX = 0;
      var latestTargetY = 0;
      var rafScheduled = false;

      stageEl.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        pointerActive = true;
        activePointerId = e.pointerId;
        dragged = false;
        startScreenX = e.screenX;
        startScreenY = e.screenY;
        startWinX = window.screenX;
        startWinY = window.screenY;
        latestTargetX = startWinX;
        latestTargetY = startWinY;
        try {
          stageEl.setPointerCapture(e.pointerId);
        } catch (err) {}
        if (window.petBridge && typeof window.petBridge.getPosition === 'function') {
          window.petBridge.getPosition().then(function (pos) {
            if (!pointerActive || dragged) return;
            if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
              startWinX = pos.x;
              startWinY = pos.y;
              latestTargetX = pos.x;
              latestTargetY = pos.y;
            }
          }).catch(function () {});
        }
      });

      stageEl.addEventListener('pointermove', function (e) {
        if (!pointerActive || e.pointerId !== activePointerId) return;
        var dx = Math.round(e.screenX - startScreenX);
        var dy = Math.round(e.screenY - startScreenY);
        if (!dragged && Math.hypot(dx, dy) >= 4) {
          dragged = true;
          rootEl.classList.add('dragging');
        }
        if (dragged) {
          latestTargetX = startWinX + dx;
          latestTargetY = startWinY + dy;
          if (!rafScheduled) {
            rafScheduled = true;
            requestAnimationFrame(function () {
              rafScheduled = false;
              if (pointerActive && dragged && window.petBridge) {
                window.petBridge.setPosition(latestTargetX, latestTargetY);
              }
            });
          }
        }
      });

      function finishPointer(e, canceled) {
        if (!pointerActive || (activePointerId !== null && e.pointerId !== activePointerId)) return;
        var wasDragged = dragged;
        pointerActive = false;
        activePointerId = null;
        dragged = false;
        rootEl.classList.remove('dragging');
        try {
          stageEl.releasePointerCapture(e.pointerId);
        } catch (err) {}
        if (wasDragged) {
          if (window.petBridge && typeof window.petBridge.savePosition === 'function') {
            window.petBridge.savePosition(latestTargetX, latestTargetY);
          }
        } else if (!canceled) {
          triggerPokeAnimation();
          showBubble(pickNextQuote());
          if (window.petBridge && typeof window.petBridge.notifyPoked === 'function') {
            window.petBridge.notifyPoked();
          }
        }
      }

      stageEl.addEventListener('pointerup', function (e) { finishPointer(e, false); });
      stageEl.addEventListener('pointercancel', function (e) { finishPointer(e, true); });

      stageEl.addEventListener('dblclick', function (e) {
        e.preventDefault();
        if (window.petBridge && typeof window.petBridge.focusMain === 'function') {
          window.petBridge.focusMain();
        }
      });

      document.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (window.petBridge && typeof window.petBridge.openContextMenu === 'function') {
          window.petBridge.openContextMenu();
        }
      });

      if (window.petBridge && typeof window.petBridge.onUpdate === 'function') {
        window.petBridge.onUpdate(function (nextState) {
          applyState(nextState, false);
        });
      }

      applyState(state, true);
    })();
  </script>
</body>
</html>`;
}

function switchToNextDesktopPetMascot() {
  const list =
    currentPetState &&
    Array.isArray(currentPetState.availableMascots) &&
    currentPetState.availableMascots.length > 0
      ? currentPetState.availableMascots
      : [];
  if (list.length <= 1) return { ok: false };
  const currentId = currentPetState ? currentPetState.id : list[0].id;
  const idx = list.findIndex((m) => m.id === currentId);
  const next = list[(idx + 1) % list.length];
  if (!next || !next.id) return { ok: false };

  emitDesktopPetEvent({ type: 'switch_mascot', mascotId: next.id });
  return { ok: true, mascotId: next.id };
}

function showDesktopPetContextMenu() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const locale = (currentPetState && currentPetState.locale) || readLocaleFromDisk();
  const isEn = locale === 'en';
  const list =
    currentPetState &&
    Array.isArray(currentPetState.availableMascots) &&
    currentPetState.availableMascots.length > 0
      ? currentPetState.availableMascots
      : [];
  const activeId = currentPetState ? currentPetState.id : DEFAULT_PET_PROFILE.id;

  const template = [
    {
      label: isEn ? 'Show MarkLoop Main Window' : '打开圈圈划划主窗口',
      click: () => {
        showAndFocusMainWindow();
        emitDesktopPetEvent({ type: 'focus_main' });
      },
    },
    ...(list.length > 1
      ? [
          {
            label: isEn ? 'Switch Companion' : '切换学习小搭档',
            submenu: list.map((m) => ({
              label: m.name,
              type: 'radio',
              checked: m.id === activeId,
              click: () => {
                emitDesktopPetEvent({ type: 'switch_mascot', mascotId: m.id });
              },
            })),
          },
        ]
      : []),
    {
      label: isEn ? 'View Study Stamps' : '查看学习印章',
      click: () => {
        showAndFocusMainWindow();
        emitDesktopPetEvent({ type: 'open_stamps' });
      },
    },
    { type: 'separator' },
    {
      label: isEn ? 'Hide Desktop Pet' : '收起桌面桌宠',
      click: () => {
        closeDesktopPetWindow();
      },
    },
  ];

  try {
    Menu.buildFromTemplate(template).popup({ window: petWindow });
  } catch (err) {
    bootLog('PET_MENU_ERR', err instanceof Error ? err.message : String(err));
  }
}

function openOrUpdateDesktopPetWindow(rawPayload, options = {}) {
  const createIfClosed = options.createIfClosed !== false;
  const nextState = normalizeDesktopPetPayload(rawPayload);
  currentPetState = nextState;

  if (petWindow && !petWindow.isDestroyed()) {
    try {
      petWindow.setTitle(nextState.name || '圈圈划划');
      if (petWindowReady && petWindow.webContents && !petWindow.webContents.isDestroyed()) {
        petWindow.webContents.send('desktop:pet-update', nextState);
      }
      if (!IS_SMOKE_TEST) {
        petWindow.setAlwaysOnTop(true, 'floating');
        if (!petWindow.isVisible()) {
          petWindow.showInactive();
        }
      }
      refreshTrayMenu();
      return { ok: true, open: true };
    } catch (err) {
      bootLog('PET_UPDATE_ERR', err instanceof Error ? err.message : String(err));
      return { ok: false, open: isDesktopPetOpen() };
    }
  }

  if (!createIfClosed) {
    return { ok: true, open: false };
  }

  try {
    const pos = readSavedPetPosition();
    const win = new BrowserWindow({
      width: PET_WIN_WIDTH,
      height: PET_WIN_HEIGHT,
      x: pos.x,
      y: pos.y,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      show: false,
      title: nextState.name || '圈圈划划',
      icon: resolveWindowIcon(),
      webPreferences: {
        preload: path.join(__dirname, 'pet-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    petWindow = win;
    petWindowReady = false;
    win.setAlwaysOnTop(true, 'floating');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('data:text/html')) {
        event.preventDefault();
      }
    });

    win.webContents.once('did-finish-load', () => {
      if (petWindow !== win || win.isDestroyed()) return;
      petWindowReady = true;
      try {
        // Re-assert topmost after transparent layered HWND initialization on Windows
        win.setAlwaysOnTop(true, 'floating');
      } catch {
        // Ignore teardown race
      }
      if (currentPetState && currentPetState !== nextState) {
        try {
          win.webContents.send('desktop:pet-update', currentPetState);
        } catch {
          // Ignore sync race
        }
      }
    });

    let revealed = false;
    const revealPet = (reason) => {
      if (revealed || win.isDestroyed() || IS_SMOKE_TEST) return;
      revealed = true;
      try {
        win.setAlwaysOnTop(true, 'floating');
        win.showInactive();
        bootLog('PET_OPEN', JSON.stringify({ id: nextState.id, reason, bounds: win.getBounds() }));
      } catch (err) {
        bootLog('PET_REVEAL_ERR', err instanceof Error ? err.message : String(err));
      }
    };

    if (!IS_SMOKE_TEST) {
      win.once('ready-to-show', () => revealPet('ready-to-show'));
      const fallbackTimer = setTimeout(() => revealPet('fallback-250ms'), 250);
      win.once('closed', () => clearTimeout(fallbackTimer));
    } else {
      bootLog('PET_OPEN', JSON.stringify({ id: nextState.id, smoke: true }));
    }

    win.on('closed', () => {
      const wasSilent = petClosingSilently;
      if (petWindow === win) {
        petWindow = null;
        petWindowReady = false;
      }
      refreshTrayMenu();
      if (!wasSilent && !isQuitting && !isShuttingDown) {
        emitDesktopPetEvent({ type: 'closed' });
      }
    });

    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildDesktopPetHtml(nextState))}`;
    win.loadURL(dataUrl).catch((err) => {
      bootLog('PET_LOAD_ERR', err instanceof Error ? err.message : String(err));
    });

    refreshTrayMenu();
    return { ok: true, open: true };
  } catch (err) {
    bootLog('PET_CREATE_ERR', err instanceof Error ? err.message : String(err));
    petWindow = null;
    petWindowReady = false;
    return { ok: false, open: false };
  }
}

function closeDesktopPetWindow(options = {}) {
  const silent = Boolean(options && options.silent);
  const win = petWindow;
  if (!win) {
    refreshTrayMenu();
    return;
  }
  petWindow = null;
  petWindowReady = false;
  const prevSilent = petClosingSilently;
  if (silent) {
    petClosingSilently = true;
  }
  try {
    if (!win.isDestroyed()) {
      win.destroy();
    }
  } catch {
    // Ignore teardown race
  } finally {
    petClosingSilently = prevSilent;
    refreshTrayMenu();
    if (!silent && !isQuitting && !isShuttingDown) {
      emitDesktopPetEvent({ type: 'closed' });
    }
  }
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

async function isInsideNoAiContext(win, x, y) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
    return false;
  }
  const safeX = Number.isFinite(x) ? Math.round(x) : -1;
  const safeY = Number.isFinite(y) ? Math.round(y) : -1;
  const script = `(() => {
    const selAttr = '[data-no-ai-context="true"]';
    const hasBlockedAncestor = (node) => {
      if (!node) return false;
      const el = node.nodeType === 1 ? node : node.parentElement;
      return Boolean(el && typeof el.closest === 'function' && el.closest(selAttr));
    };
    const x = ${safeX};
    const y = ${safeY};
    if (x >= 0 && y >= 0) {
      if (typeof document.elementsFromPoint === 'function') {
        const stack = document.elementsFromPoint(x, y);
        for (const el of stack) {
          if (hasBlockedAncestor(el)) return true;
        }
      } else if (typeof document.elementFromPoint === 'function') {
        if (hasBlockedAncestor(document.elementFromPoint(x, y))) return true;
      }
    }
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel && (hasBlockedAncestor(sel.anchorNode) || hasBlockedAncestor(sel.focusNode))) {
      return true;
    }
    const blockedNodes = document.querySelectorAll(selAttr);
    for (const node of blockedNodes) {
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) {
        if (x < 0 || y < 0) return true;
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return true;
        }
      }
    }
    return false;
  })()`;

  try {
    const result = await Promise.race([
      win.webContents.executeJavaScript(script, true),
      new Promise((resolve) => setTimeout(() => resolve(false), 150)),
    ]);
    return Boolean(result);
  } catch {
    return false;
  }
}

function attachContextMenu(win, options = {}) {
  if (!win || win.isDestroyed() || !win.webContents) return;
  const includeAiActions = Boolean(options && options.includeAiActions);

  win.webContents.on('context-menu', async (_event, params) => {
    if (!win || win.isDestroyed() || !params) return;

    const isEn = readLocaleFromDisk() === 'en';
    const flags = params.editFlags || {};
    const sel = typeof params.selectionText === 'string' ? params.selectionText.trim() : '';
    const linkUrl =
      typeof params.linkURL === 'string' && /^https?:\/\//i.test(params.linkURL.trim())
        ? params.linkURL.trim()
        : '';

    const items = [];

    if (params.isEditable) {
      items.push(
        { label: isEn ? 'Undo' : '撤销', role: 'undo', enabled: Boolean(flags.canUndo) },
        { label: isEn ? 'Redo' : '重做', role: 'redo', enabled: Boolean(flags.canRedo) },
        { type: 'separator' },
        { label: isEn ? 'Cut' : '剪切', role: 'cut', enabled: Boolean(flags.canCut) },
        { label: isEn ? 'Copy' : '复制', role: 'copy', enabled: Boolean(flags.canCopy) },
        { label: isEn ? 'Paste' : '粘贴', role: 'paste', enabled: Boolean(flags.canPaste) },
        {
          label: isEn ? 'Paste as Plain Text' : '粘贴为纯文本',
          role: 'pasteAndMatchStyle',
          enabled: Boolean(flags.canPaste),
        },
        { label: isEn ? 'Select All' : '全选', role: 'selectAll', enabled: Boolean(flags.canSelectAll) },
      );
    } else if (sel.length > 0) {
      items.push({
        label: isEn ? 'Copy' : '复制',
        role: 'copy',
        enabled: flags.canCopy !== false,
      });

      if (includeAiActions) {
        const blockedByNoAiContext = await isInsideNoAiContext(win, params.x, params.y);
        if (win.isDestroyed()) return;
        if (!blockedByNoAiContext) {
          items.push(
            { type: 'separator' },
            {
              label: isEn ? 'Quote & Ask AI' : '引用并提问 AI',
              click: () => {
                if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                  win.webContents.send('desktop:context-action', {
                    action: 'ask-ai',
                    text: sel.slice(0, 1200),
                  });
                }
              },
            },
            {
              label: isEn ? 'Save as Sticky Note' : '存为便签',
              click: () => {
                if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                  win.webContents.send('desktop:context-action', {
                    action: 'pin-sticky',
                    text: sel.slice(0, 600),
                  });
                }
              },
            },
          );
        }
      }
    }

    if (linkUrl) {
      if (items.length > 0) {
        items.push({ type: 'separator' });
      }
      items.push(
        {
          label: isEn ? 'Open Link in Browser' : '在浏览器中打开链接',
          click: () => {
            shell.openExternal(linkUrl).catch(() => {});
          },
        },
        {
          label: isEn ? 'Copy Link Address' : '复制链接地址',
          click: () => {
            try {
              clipboard.writeText(linkUrl);
            } catch {
              // Ignore clipboard errors
            }
          },
        },
      );
    }

    if (items.length === 0 || win.isDestroyed()) return;
    try {
      Menu.buildFromTemplate(items).popup({ window: win });
    } catch (err) {
      bootLog('CONTEXT_MENU_ERR', err instanceof Error ? err.message : String(err));
    }
  });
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
  attachContextMenu(win, { includeAiActions: true });

  win.on('close', (event) => {
    if (isQuitting || isShuttingDown || IS_SMOKE_TEST) {
      closeAllStickyWindows();
      closeDesktopPetWindow({ silent: true });
      destroyTray();
      return;
    }

    const behavior = readCloseBehaviorFromDisk();
    if (behavior === 'tray') {
      event.preventDefault();
      ensureTray();
      win.hide();
      bootLog(
        'WINDOW_HIDE_TO_TRAY',
        JSON.stringify({ behavior: 'tray', stickyCount: stickyWindows.size, petOpen: isDesktopPetOpen() }),
      );
      return;
    }

    if (behavior === 'quit') {
      isQuitting = true;
      isShuttingDown = true;
      closeAllStickyWindows();
      closeDesktopPetWindow({ silent: true });
      destroyTray();
      return;
    }

    // behavior === 'ask'
    event.preventDefault();
    if (
      mainAppLoaded &&
      !win.isDestroyed() &&
      win.webContents &&
      !win.webContents.isDestroyed() &&
      !win.webContents.isLoadingMainFrame()
    ) {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.focus();
      win.webContents.send('desktop:close-requested');
      bootLog('CLOSE_ASK_RENDERER', 'Sent desktop:close-requested to renderer.');
    } else {
      showNativeCloseFallbackDialog(win).catch(() => {});
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      closeAllStickyWindows();
      closeDesktopPetWindow({ silent: true });
      destroyTray();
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

async function runSmokeProbe(win, serverInfo, smokeConsoleErrors = []) {
  const probeScript = `
    (async () => {
      const deadline = Date.now() + 8000;
      let latestText = '';
      while (Date.now() < deadline) {
        const root = document.getElementById('root');
        latestText = root && root.innerText ? root.innerText.trim() : '';
        if (latestText.length >= 120) {
          await new Promise((r) => setTimeout(r, 300));
          const confirmRoot = document.getElementById('root');
          latestText = confirmRoot && confirmRoot.innerText ? confirmRoot.innerText.trim() : '';
          break;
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
        hasGetCloseBehavior: Boolean(bridge && typeof bridge.getCloseBehavior === 'function'),
        hasSetCloseBehavior: Boolean(bridge && typeof bridge.setCloseBehavior === 'function'),
        hasOnCloseRequested: Boolean(bridge && typeof bridge.onCloseRequested === 'function'),
        hasRespondCloseRequest: Boolean(bridge && typeof bridge.respondCloseRequest === 'function'),
        hasOnCloseBehaviorChanged: Boolean(bridge && typeof bridge.onCloseBehaviorChanged === 'function'),
        hasContextActionBridge: Boolean(bridge && typeof bridge.onContextAction === 'function'),
        hasOpenDesktopPet: Boolean(bridge && typeof bridge.openDesktopPet === 'function'),
        hasUpdateDesktopPet: Boolean(bridge && typeof bridge.updateDesktopPet === 'function'),
        hasCloseDesktopPet: Boolean(bridge && typeof bridge.closeDesktopPet === 'function'),
        hasIsDesktopPetOpen: Boolean(bridge && typeof bridge.isDesktopPetOpen === 'function'),
        hasOnDesktopPetEvent: Boolean(bridge && typeof bridge.onDesktopPetEvent === 'function'),
        rootTextLen: latestText.length,
      };
    })()
  `;

  const probe = await win.webContents.executeJavaScript(probeScript, true);

  const hasCloseBridge = Boolean(
    probe &&
      probe.hasGetCloseBehavior &&
      probe.hasSetCloseBehavior &&
      probe.hasOnCloseRequested &&
      probe.hasRespondCloseRequest &&
      probe.hasOnCloseBehaviorChanged,
  );

  const hasDesktopPetBridge = Boolean(
    probe &&
      probe.hasOpenDesktopPet &&
      probe.hasUpdateDesktopPet &&
      probe.hasCloseDesktopPet &&
      probe.hasIsDesktopPetOpen &&
      probe.hasOnDesktopPetEvent,
  );

  let floatStickyIpcOk = false;
  let stickyPinToggleOk = false;
  if (probe && probe.hasFloatSticky) {
    try {
      const floatRes = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.floatSticky({ id: '__smoke_sticky__', title: 'Smoke Pin', text: 'Desktop floating sticky IPC check', accent: 'cream', locale: 'zh-CN' })`,
        true,
      );
      const stickyWin = stickyWindows.get('__smoke_sticky__');
      floatStickyIpcOk = Boolean(
        floatRes &&
          floatRes.ok === true &&
          floatRes.windowCount >= 1 &&
          stickyWin &&
          !stickyWin.isDestroyed() &&
          stickyWin.isAlwaysOnTop(),
      );
      if (stickyWin && !stickyWin.isDestroyed()) {
        if (stickyWin.webContents.isLoading()) {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 1500);
            stickyWin.webContents.once('did-finish-load', () => {
              clearTimeout(t);
              resolve();
            });
          });
        }
        const pinProbe = await stickyWin.webContents
          .executeJavaScript(
            `(async () => {
              if (!window.markloopSticky || typeof window.markloopSticky.setAlwaysOnTop !== 'function') {
                return { hasBridge: false };
              }
              const r1 = await window.markloopSticky.setAlwaysOnTop(false);
              const r2 = await window.markloopSticky.setAlwaysOnTop(true);
              return { hasBridge: true, r1, r2 };
            })()`,
            true,
          )
          .catch(() => null);
        stickyPinToggleOk = Boolean(
          pinProbe &&
            pinProbe.hasBridge === true &&
            pinProbe.r1 &&
            pinProbe.r1.ok === true &&
            pinProbe.r1.pinned === false &&
            pinProbe.r2 &&
            pinProbe.r2.ok === true &&
            pinProbe.r2.pinned === true &&
            stickyWin.isAlwaysOnTop(),
        );
      }
      closeAllStickyWindows();
    } catch {
      floatStickyIpcOk = false;
      stickyPinToggleOk = false;
    }
  }

  let desktopPetIpcOk = false;
  let desktopPetFallbackSvgOk = false;
  let desktopPetCustomPngOk = false;
  let desktopPetFallbackDetail = null;
  if (hasDesktopPetBridge) {
    try {
      // 1. Open with empty default slot (imageSrc: '') -> must render inline SVG sparkle fallback with 0 broken <img>
      const openRes = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.openDesktopPet({
          id: 'default',
          name: '桌宠',
          imageSrc: '',
          accent: 'lilac',
          locale: 'zh-CN',
          quotes: ['上传本地透明 PNG/WebP 即可自定义桌宠！'],
          bubbleText: '桌宠就位！',
          mood: 'celebrate',
          focusTimerText: '24:59'
        })`,
        true,
      );
      const isOpenAfterOpen = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.isDesktopPetOpen()`,
        true,
      );
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.on('console-message', (details, legacyLevel, legacyMessage) => {
          const isObj = details && typeof details === 'object' && 'level' in details;
          const isErr = isObj ? details.level === 'error' : legacyLevel >= 3;
          const msg = isObj ? String(details.message || '') : String(legacyMessage || '');
          if (isErr && msg) {
            smokeConsoleErrors.push(`[pet] ${msg.slice(0, 280)}`);
          }
        });
        if (!petWindowReady) {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 2500);
            petWindow.webContents.once('did-finish-load', () => {
              clearTimeout(t);
              resolve();
            });
          });
        }
        const fallbackProbe = await petWindow.webContents
          .executeJavaScript(
            `(async () => {
              const deadline = Date.now() + 1500;
              while (Date.now() < deadline && !document.getElementById('petFallbackSvg')) {
                await new Promise((r) => setTimeout(r, 25));
              }
              const img = document.getElementById('petAvatar');
              const fallback = document.getElementById('petFallbackSvg');
              const svg = fallback ? fallback.querySelector('svg') : null;
              return {
                hasBridge: Boolean(window.petBridge && typeof window.petBridge.setPosition === 'function' && typeof window.petBridge.openContextMenu === 'function'),
                imgHiddenWithoutSrc: Boolean(img && img.classList.contains('hidden') && !img.hasAttribute('src')),
                fallbackSvgVisible: Boolean(fallback && !fallback.classList.contains('hidden') && svg),
                hasBubble: Boolean(document.getElementById('speechBubble')),
                hasHoverBar: Boolean(document.getElementById('hoverBar')),
              };
            })()`,
            true,
          )
          .catch(() => null);
        const petAlwaysOnTop = petWindow.isAlwaysOnTop();
        desktopPetFallbackDetail = {
          fallbackProbe,
          petAlwaysOnTop,
          petWindowReady,
        };
        desktopPetFallbackSvgOk = Boolean(
          fallbackProbe &&
            fallbackProbe.hasBridge &&
            fallbackProbe.imgHiddenWithoutSrc &&
            fallbackProbe.fallbackSvgVisible &&
            fallbackProbe.hasBubble &&
            fallbackProbe.hasHoverBar &&
            petAlwaysOnTop,
        );
      }

      // 2. Update with a synthetic transparent PNG data URI -> must switch cleanly to <img> and hide SVG fallback
      const updateRes = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.updateDesktopPet({
          id: 'custom',
          name: 'Desktop Pet',
          imageSrc: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          accent: 'lilac',
          locale: 'en',
          mood: 'idle',
          focusTimerText: '19:00'
        })`,
        true,
      );
      if (petWindow && !petWindow.isDestroyed()) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        const customProbe = await petWindow.webContents
          .executeJavaScript(
            `(() => {
              const img = document.getElementById('petAvatar');
              const fallback = document.getElementById('petFallbackSvg');
              const src = img ? img.getAttribute('src') || '' : '';
              return {
                imgVisibleWithPng: Boolean(img && !img.classList.contains('hidden') && src.startsWith('data:image/png;base64,')),
                fallbackHidden: Boolean(fallback && fallback.classList.contains('hidden')),
              };
            })()`,
            true,
          )
          .catch(() => null);
        desktopPetCustomPngOk = Boolean(
          customProbe && customProbe.imgVisibleWithPng && customProbe.fallbackHidden,
        );
      }

      // 3. Close cleanly -> isDesktopPetOpen === false
      const closeRes = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.closeDesktopPet()`,
        true,
      );
      const isOpenAfterClose = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.isDesktopPetOpen()`,
        true,
      );
      desktopPetIpcOk = Boolean(
        openRes &&
          openRes.ok === true &&
          openRes.open === true &&
          isOpenAfterOpen === true &&
          desktopPetFallbackSvgOk &&
          updateRes &&
          updateRes.ok === true &&
          updateRes.open === true &&
          desktopPetCustomPngOk &&
          closeRes &&
          closeRes.ok === true &&
          closeRes.open === false &&
          isOpenAfterClose === false,
      );
    } catch {
      desktopPetIpcOk = false;
    } finally {
      closeDesktopPetWindow({ silent: true });
    }
  }

  let closeBehaviorIpcOk = false;
  if (hasCloseBridge) {
    try {
      const closeCheck = await win.webContents.executeJavaScript(
        `(async () => {
          const initial = await window.learningOSDesktop.getCloseBehavior();
          const setTray = await window.learningOSDesktop.setCloseBehavior('tray');
          const readTray = await window.learningOSDesktop.getCloseBehavior();
          const resetAsk = await window.learningOSDesktop.setCloseBehavior(initial || 'ask');
          return { initial, setTray, readTray, resetAsk };
        })()`,
        true,
      );
      closeBehaviorIpcOk = Boolean(
        closeCheck &&
          (closeCheck.initial === 'ask' ||
            closeCheck.initial === 'tray' ||
            closeCheck.initial === 'quit') &&
          closeCheck.setTray === 'tray' &&
          closeCheck.readTray === 'tray' &&
          closeCheck.resetAsk === (closeCheck.initial || 'ask'),
      );
    } catch {
      closeBehaviorIpcOk = false;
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
      hasCloseBridge &&
      Boolean(probe.hasContextActionBridge) &&
      hasDesktopPetBridge &&
      floatStickyIpcOk &&
      stickyPinToggleOk &&
      desktopPetIpcOk &&
      closeBehaviorIpcOk &&
      probe.rootTextLen >= 120 &&
      smokeConsoleErrors.length === 0 &&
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
    hasCloseBridge,
    hasContextActionBridge: Boolean(probe && probe.hasContextActionBridge),
    hasDesktopPetBridge,
    floatStickyIpcOk,
    stickyPinToggleOk,
    desktopPetIpcOk,
    desktopPetFallbackSvgOk,
    desktopPetCustomPngOk,
    ...(!desktopPetFallbackSvgOk && desktopPetFallbackDetail ? { desktopPetFallbackDetail } : {}),
    closeBehaviorIpcOk,
    rootTextLen: probe ? probe.rootTextLen : 0,
    consoleErrorCount: smokeConsoleErrors.length,
    ...(smokeConsoleErrors.length > 0 ? { consoleErrors: smokeConsoleErrors.slice(0, 5) } : {}),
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
      showAndFocusMainWindow();
    });
  }
}

app.on('before-quit', () => {
  isQuitting = true;
  isShuttingDown = true;
  closeAllStickyWindows();
  closeDesktopPetWindow({ silent: true });
  destroyTray();
  stopEmbeddedServerAsync().catch(() => {});
});

app.on('window-all-closed', () => {
  if (!isQuitting && !IS_SMOKE_TEST && mainWindow && !mainWindow.isDestroyed()) {
    return;
  }
  performFullQuit();
});

process.on('SIGINT', () => {
  isQuitting = true;
  isShuttingDown = true;
  closeAllStickyWindows();
  closeDesktopPetWindow({ silent: true });
  destroyTray();
  stopEmbeddedServerAsync()
    .catch(() => {})
    .finally(() => {
      app.exit(0);
    });
});

process.on('SIGTERM', () => {
  isQuitting = true;
  isShuttingDown = true;
  closeAllStickyWindows();
  closeDesktopPetWindow({ silent: true });
  destroyTray();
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
    const smokeConsoleErrors = [];
    if (IS_SMOKE_TEST) {
      win.webContents.on('console-message', (details, legacyLevel, legacyMessage) => {
        const isObj = details && typeof details === 'object' && 'level' in details;
        const isErr = isObj ? details.level === 'error' : legacyLevel >= 3;
        const msg = isObj ? String(details.message || '') : String(legacyMessage || '');
        if (isErr && msg) {
          smokeConsoleErrors.push(msg.slice(0, 300));
        }
      });
    }
    if (!IS_SMOKE_TEST) {
      ensureTray();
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
      mainAppLoaded = true;
      refreshTrayMenu();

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
        const ok = await runSmokeProbe(win, serverInfo, smokeConsoleErrors);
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
