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
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
} = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  rotateBootLogIfNeeded,
  detectWindowsOcApiKeyAsync,
  pickServerPort,
  httpGetJson,
  httpPutJson,
} = require('./lib/boot-utils.cjs');
const {
  normalizeHexColor,
  isExactOriginMatch,
  parseSafeExternalHttpUrl,
  validateRevealPath,
  isAllowedLocalPermission,
} = require('./lib/security.cjs');
const {
  DEFAULT_BG_COLOR,
  MIN_MAIN_WIDTH,
  MIN_MAIN_HEIGHT,
  atomicWriteJson,
  resolveInitialMainWindowState,
  writeMainWindowState,
  ensureWindowOnVisibleDisplay,
} = require('./lib/window-state.cjs');
const {
  STICKY_ACCENTS,
  PET_WIN_WIDTH,
  PET_WIN_HEIGHT,
  PET_CHAT_WIDTH,
  PET_CHAT_HEIGHT,
  buildSplashHtml,
  buildStickyHtml,
  buildDesktopPetHtml,
} = require('./lib/templates.cjs');
const { createTunnelManager } = require('./lib/tunnel-manager.cjs');

const IS_SMOKE_TEST = process.env.LEARNING_OS_SMOKE_TEST === '1';
const PREFERRED_PORT = Number(process.env.LEARNING_OS_PORT || process.env.PORT || 3456);
const APP_USER_MODEL_ID = 'com.diorsyou.markloop';

if (typeof app.setAppUserModelId === 'function') {
  try {
    app.setAppUserModelId(APP_USER_MODEL_ID);
  } catch {
    // Ignore on platforms that do not support AppUserModelId
  }
}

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

let portableWriteFailure = null;

/**
 * Resolve a guaranteed-writable `userData` directory using pure Node fs BEFORE
 * calling `app.getPath('userData')` (which can abort in Electron 35 if default
 * `%APPDATA%` is restricted/unwritable).
 *
 * When `portable.flag` (or `MarkLoopData/`) exists beside the packaged executable
 * and is NOT writable, refuse to silently leak data into `%APPDATA%` and record
 * `portableWriteFailure` so we can warn the user clearly once `app` is ready.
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
    const isPortable = fs.existsSync(portableFlag) || fs.existsSync(portableDataDir);
    if (isPortable) {
      const ok = tryEnsureWritable(portableDataDir);
      if (ok) return ok;
      portableWriteFailure = {
        exeDir,
        portableDataDir,
        hasFlag: fs.existsSync(portableFlag),
      };
      return null;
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

// Rotate oversized (>512 KB) boot log on startup before writing new entries
rotateBootLogIfNeeded(bootLogPath || exeFallbackLogPath);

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
    portableBlocked: Boolean(portableWriteFailure),
    electron: process.versions.electron,
    node: process.versions.node,
  }),
);

if (portableWriteFailure) {
  bootLog('PORTABLE_UNWRITABLE', JSON.stringify(portableWriteFailure));
}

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
const stickyReadyIds = new Set();
const stickyPendingStates = new Map();
const sessionPickedPaths = new Set();
let petWindow = null;
let petWindowReady = false;
let petChatExpanded = false;
let currentPetState = null;
let petClosingSilently = false;
let appTray = null;
let embeddedServerHandle = null;
let tunnelManager = null;
let serverPort = PREFERRED_PORT;
let activeLocalOrigin = null;
let activeVaultDir = null;
let currentCloseBehavior = 'ask';
let currentWindowBgColor = DEFAULT_BG_COLOR;
let mainWindowStateSaveTimer = null;
let mainAppLoaded = false;
let closeDialogPending = false;
let recoveryDialogPending = false;
let unresponsiveDialogPending = false;
let isQuitting = false;
let quitFinalized = false;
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

function writeCloseBehaviorToDiskDirect(normalized) {
  const prefPath = getPreferencesFilePath();
  try {
    const existing = readPreferencesFromDisk();
    atomicWriteJson(prefPath, { ...existing, closeBehavior: normalized });
  } catch (err) {
    bootLog('PREF_WRITE_ERR', err instanceof Error ? err.message : String(err));
  }
}

/**
 * Single-source-of-truth closeBehavior writer:
 * When the embedded server is running, routes persistence through local
 * `PUT /api/preferences` so `VaultStore` remains the sole writer of
 * `preferences.json` (eliminating dual-writer race conditions on Windows).
 * Falls back to direct atomic disk write only when the server is not active.
 */
async function writeCloseBehavior(behavior) {
  const normalized = normalizeCloseBehavior(behavior);
  currentCloseBehavior = normalized;
  refreshTrayMenu();

  if (embeddedServerHandle && Number.isInteger(serverPort) && serverPort > 0) {
    try {
      const res = await httpPutJson(
        `http://127.0.0.1:${serverPort}/api/preferences`,
        { closeBehavior: normalized },
        2000,
      );
      if (res && res.statusCode >= 200 && res.statusCode < 300) {
        refreshTrayMenu();
        return normalized;
      }
      bootLog('PREF_HTTP_WARN', `PUT /api/preferences returned HTTP ${res ? res.statusCode : 0}`);
    } catch (err) {
      bootLog('PREF_HTTP_FALLBACK', err instanceof Error ? err.message : String(err));
    }
  }

  writeCloseBehaviorToDiskDirect(normalized);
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

function notifyRendererTunnelStatusChanged(status) {
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed()
  ) {
    try {
      mainWindow.webContents.send('desktop:tunnel-status-changed', status);
    } catch {
      // Ignore send race during teardown
    }
  }
}

function ensureTunnelManager() {
  if (!tunnelManager) {
    tunnelManager = createTunnelManager({
      getPort: () => serverPort,
      getVaultDir: () => activeVaultDir || resolveVaultDir(),
      log: bootLog,
      onStatusChange: (status) => {
        notifyRendererTunnelStatusChanged(status);
        refreshTrayMenu();
      },
    });
  }
  return tunnelManager;
}

function persistMainWindowState(win, immediate = false) {
  if (IS_SMOKE_TEST || !resolvedUserDataDir || !win || win.isDestroyed()) return;

  const commit = () => {
    if (!win || win.isDestroyed()) return;
    try {
      const isMaximized = win.isMaximized();
      const bounds =
        typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
      writeMainWindowState(
        resolvedUserDataDir,
        {
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
          isMaximized,
          backgroundColor: currentWindowBgColor,
        },
        bootLog,
      );
    } catch {
      // Ignore window teardown race
    }
  };

  if (mainWindowStateSaveTimer) {
    clearTimeout(mainWindowStateSaveTimer);
    mainWindowStateSaveTimer = null;
  }

  if (immediate) {
    commit();
  } else {
    mainWindowStateSaveTimer = setTimeout(() => {
      mainWindowStateSaveTimer = null;
      commit();
    }, 300);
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
  void writeCloseBehavior(nextBehavior).then((saved) => {
    notifyRendererCloseBehaviorChanged(saved);
    bootLog('TRAY_CLOSE_BEHAVIOR', saved);
  });
}

function buildTrayMenu() {
  const behavior = currentCloseBehavior || readCloseBehaviorFromDisk();
  const isEn = readLocaleFromDisk() === 'en';
  const stickyCount = stickyWindows.size;
  const tunnelStatus = tunnelManager ? tunnelManager.getCachedStatus() : null;
  const tunnelActive = Boolean(
    tunnelStatus && (tunnelStatus.state === 'running' || tunnelStatus.state === 'starting'),
  );
  const tunnelLabel =
    tunnelStatus && tunnelStatus.state === 'running'
      ? isEn
        ? 'Stop Public Tunnel (Online)'
        : '停止公网隧道 (在线)'
      : tunnelStatus && tunnelStatus.state === 'starting'
        ? isEn
          ? 'Stop Public Tunnel (Starting…)'
          : '停止公网隧道 (启动中…)'
        : isEn
          ? 'Start Public Tunnel'
          : '开启公网隧道';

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
    {
      label: tunnelLabel,
      click: () => {
        const mgr = ensureTunnelManager();
        if (tunnelActive) {
          void mgr.stop();
        } else {
          void mgr.start();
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
        void performFullQuit();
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

  if (mainWindow && !mainWindow.isDestroyed()) {
    persistMainWindowState(mainWindow, true);
  }
  if (mainWindowStateSaveTimer) {
    clearTimeout(mainWindowStateSaveTimer);
    mainWindowStateSaveTimer = null;
  }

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

  quitPromise = Promise.allSettled([
    tunnelManager ? tunnelManager.stop() : Promise.resolve(),
    stopEmbeddedServerAsync(3500),
  ])
    .catch(() => {})
    .finally(() => {
      quitFinalized = true;
      app.quit();
    });
  return quitPromise;
}

async function handleCloseDecision(decision) {
  const action = decision && typeof decision.action === 'string' ? decision.action : 'cancel';
  const remember = Boolean(decision && decision.remember);

  if (action === 'cancel') {
    bootLog('CLOSE_CANCELLED', 'User cancelled window close.');
    return;
  }

  if (action === 'tray') {
    if (remember) {
      const saved = await writeCloseBehavior('tray');
      notifyRendererCloseBehaviorChanged(saved);
    }
    ensureTray();
    if (mainWindow && !mainWindow.isDestroyed()) {
      persistMainWindowState(mainWindow, true);
      mainWindow.hide();
    }
    bootLog('WINDOW_HIDE_TO_TRAY', JSON.stringify({ remember, stickyCount: stickyWindows.size }));
    return;
  }

  if (action === 'quit') {
    if (remember) {
      const saved = await writeCloseBehavior('quit');
      notifyRendererCloseBehaviorChanged(saved);
    }
    await performFullQuit();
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
    await handleCloseDecision({ action, remember: Boolean(result.checkboxChecked) });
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

async function stopEmbeddedServerAsync(timeoutMs = 3000) {
  const handle = embeddedServerHandle;
  embeddedServerHandle = null;
  if (!handle || typeof handle.close !== 'function') {
    return;
  }
  let timer = null;
  try {
    await Promise.race([
      handle.close(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    bootLog('SERVER_STOPPED', 'In-process server closed cleanly.');
  } catch (err) {
    bootLog('SERVER_STOP_WARN', err instanceof Error ? err.message : String(err));
  } finally {
    if (timer) clearTimeout(timer);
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

  // Run deterministic port probe & async Windows registry key lookup in parallel (non-blocking!)
  const [pickedPort, detectedOcApi] = await Promise.all([
    pickServerPort(PREFERRED_PORT),
    detectWindowsOcApiKeyAsync(),
  ]);
  serverPort = pickedPort;
  if (pickedPort !== PREFERRED_PORT) {
    bootLog(
      'SERVER_PORT_FALLBACK',
      JSON.stringify({ preferredPort: PREFERRED_PORT, selectedPort: pickedPort }),
    );
  }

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
    if (result.canceled || !Array.isArray(result.filePaths)) return [];
    for (const p of result.filePaths) {
      if (typeof p === 'string' && p.trim()) {
        sessionPickedPaths.add(p.trim());
      }
    }
    return result.filePaths;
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
    const chosen = result.filePaths[0];
    if (typeof chosen === 'string' && chosen.trim()) {
      sessionPickedPaths.add(chosen.trim());
    }
    return chosen;
  });

  ipcMain.handle('desktop:reveal', async (event, localPath) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return;
    }
    const check = validateRevealPath(localPath, {
      vaultDir: activeVaultDir || resolveVaultDir(),
      userDataDir: resolvedUserDataDir,
      pickedPaths: sessionPickedPaths,
    });
    if (!check.ok) {
      bootLog('REVEAL_BLOCKED', JSON.stringify({ reason: check.reason }));
      return;
    }
    shell.showItemInFolder(check.resolvedPath);
  });

  ipcMain.handle('desktop:set-window-bg', async (event, hex) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return { ok: false };
    }
    const normalized = normalizeHexColor(hex);
    if (!normalized) {
      return { ok: false };
    }
    try {
      currentWindowBgColor = normalized;
      mainWindow.setBackgroundColor(normalized);
      persistMainWindowState(mainWindow, false);
      return { ok: true, color: normalized };
    } catch (err) {
      bootLog('WIN_BG_ERR', err instanceof Error ? err.message : String(err));
      return { ok: false };
    }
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
    return writeCloseBehavior(behavior);
  });

  ipcMain.handle('desktop:respond-close-request', async (_event, decision) => {
    await handleCloseDecision(decision);
  });

  ipcMain.handle('desktop:tunnel-status', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return ensureTunnelManager().getStatus();
    }
    return ensureTunnelManager().getStatus();
  });

  ipcMain.handle('desktop:tunnel-start', async (event, opts) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return ensureTunnelManager().getStatus();
    }
    return ensureTunnelManager().start(opts);
  });

  ipcMain.handle('desktop:tunnel-stop', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return ensureTunnelManager().getStatus();
    }
    return ensureTunnelManager().stop();
  });

  ipcMain.handle('desktop:tunnel-pick-binary', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return null;
    }
    const isEn = readLocaleFromDisk() === 'en';
    const owner = BrowserWindow.getFocusedWindow() || mainWindow || undefined;
    const result = await dialog.showOpenDialog(owner, {
      title: isEn ? 'Select cloudflared Executable' : '选择 cloudflared 可执行文件',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [
              { name: isEn ? 'cloudflared Executable' : 'cloudflared 可执行文件', extensions: ['exe'] },
              { name: isEn ? 'All Files' : '所有文件', extensions: ['*'] },
            ]
          : [{ name: isEn ? 'All Files' : '所有文件', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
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

  ipcMain.handle('desktop:pet-chat', async (event, rawPayload) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return { ok: false, mode: 'offline', reply: '' };
    }
    return requestLocalPetChat(rawPayload);
  });

  ipcMain.handle('desktop:pet-set-chat-expanded', async (event, expanded) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return { ok: false, expanded: false };
    }
    return setDesktopPetChatExpanded(Boolean(expanded));
  });

  ipcMain.handle('desktop:pet-open-settings', async (event) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) {
      return { ok: false };
    }
    showAndFocusMainWindow();
    emitDesktopPetEvent({ type: 'open_settings' });
    return { ok: true };
  });

  ipcMain.on('desktop:pet-set-position', (event, coords) => {
    if (!petWindow || petWindow.isDestroyed() || event.sender !== petWindow.webContents) return;
    if (!coords || typeof coords !== 'object') return;
    const rawX = Number(coords.x);
    const rawY = Number(coords.y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
    try {
      const clamped = clampPetDragPosition(rawX, rawY);
      // Use setPosition instead of setBounds to avoid mixed-DPI width/height drift on Windows
      petWindow.setPosition(clamped.x, clamped.y, false);
    } catch {
      // Ignore rapid drag errors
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
      const size = getCurrentPetSize();
      const clampedForCurrent = clampPetPositionForSize(rawX, rawY, size.width, size.height);
      petWindow.setPosition(clampedForCurrent.x, clampedForCurrent.y, false);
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

  ipcMain.handle('desktop:capture-app-view', async (event) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.webContents ||
      mainWindow.webContents.isDestroyed() ||
      event.sender !== mainWindow.webContents
    ) {
      return { ok: false, error: 'Main window unavailable' };
    }
    try {
      // Privacy-safe: strictly captures MarkLoop's own webContents viewport (never external OS windows)
      let image = await mainWindow.webContents.capturePage();
      if (!image || image.isEmpty()) {
        return { ok: false, error: 'Captured image is empty' };
      }
      const size = image.getSize();
      const MAX_CAPTURE_WIDTH = 1440;
      if (size && size.width > MAX_CAPTURE_WIDTH) {
        image = image.resize({ width: MAX_CAPTURE_WIDTH, quality: 'good' });
      }
      const jpegBuffer = image.toJPEG(82);
      if (!jpegBuffer || jpegBuffer.length === 0) {
        return { ok: false, error: 'Failed to encode capture' };
      }
      const finalSize = image.getSize();
      return {
        ok: true,
        dataUrl: `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`,
        width: finalSize.width,
        height: finalSize.height,
      };
    } catch (err) {
      bootLog('CAPTURE_APP_VIEW_ERR', err instanceof Error ? err.message : String(err));
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

function registerPermissionHandlers() {
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (webContents && mainWindow && !mainWindow.isDestroyed() && webContents !== mainWindow.webContents) {
      return false;
    }
    const candidateOrigin =
      (typeof requestingOrigin === 'string' && requestingOrigin) ||
      (webContents && !webContents.isDestroyed() ? webContents.getURL() : '');
    return isAllowedLocalPermission(permission, candidateOrigin, activeLocalOrigin);
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (webContents && mainWindow && !mainWindow.isDestroyed() && webContents !== mainWindow.webContents) {
      callback(false);
      return;
    }
    const candidateOrigin =
      (details && typeof details.requestingUrl === 'string' && details.requestingUrl) ||
      (details && typeof details.securityOrigin === 'string' && details.securityOrigin) ||
      (webContents && !webContents.isDestroyed() ? webContents.getURL() : '');
    callback(isAllowedLocalPermission(permission, candidateOrigin, activeLocalOrigin));
  });
}

function registerDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const frameUrl =
          request && request.frame && typeof request.frame.url === 'string'
            ? request.frame.url
            : '';
        if (activeLocalOrigin && frameUrl && !isExactOriginMatch(frameUrl, activeLocalOrigin)) {
          callback({});
          return;
        }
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
    pinned: true,
  };

  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;

  try {
    const existing = stickyWindows.get(stickyId);
    if (existing && !existing.isDestroyed()) {
      existing.setTitle(sticky.title);
      existing.setBackgroundColor(palette.bg);
      existing.setAlwaysOnTop(true, 'pop-up-menu');
      if (stickyReadyIds.has(stickyId) && existing.webContents && !existing.webContents.isDestroyed()) {
        // Update live via IPC without full data: URL reload flash
        existing.webContents.send('desktop:sticky-update', sticky);
      } else {
        stickyPendingStates.set(stickyId, sticky);
      }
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
    stickyWin.webContents.on('will-navigate', (event, url) => {
      if (stickyReadyIds.has(stickyId) || !url.startsWith('data:text/html')) {
        event.preventDefault();
      }
    });
    stickyWin.webContents.once('did-finish-load', () => {
      if (stickyWindows.get(stickyId) !== stickyWin || stickyWin.isDestroyed()) return;
      stickyReadyIds.add(stickyId);
      const pending = stickyPendingStates.get(stickyId);
      if (pending) {
        stickyPendingStates.delete(stickyId);
        try {
          stickyWin.webContents.send('desktop:sticky-update', pending);
        } catch {
          // Ignore teardown race
        }
      }
    });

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

    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildStickyHtml(sticky))}`;
    stickyWin.loadURL(dataUrl).catch((err) => {
      bootLog('STICKY_ERR', `loadURL failed (${stickyId}): ${err instanceof Error ? err.message : String(err)}`);
    });

    stickyWin.on('closed', () => {
      if (stickyWindows.get(stickyId) === stickyWin) {
        stickyWindows.delete(stickyId);
      }
      stickyReadyIds.delete(stickyId);
      stickyPendingStates.delete(stickyId);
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
  stickyReadyIds.clear();
  stickyPendingStates.clear();
}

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

function sendPetPowerState(paused) {
  if (
    !petWindow ||
    petWindow.isDestroyed() ||
    !petWindowReady ||
    !petWindow.webContents ||
    petWindow.webContents.isDestroyed()
  ) {
    return;
  }
  try {
    petWindow.webContents.send('desktop:pet-power', { paused: Boolean(paused) });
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

function getCurrentPetSize() {
  return petChatExpanded
    ? { width: PET_CHAT_WIDTH, height: PET_CHAT_HEIGHT }
    : { width: PET_WIN_WIDTH, height: PET_WIN_HEIGHT };
}

function clampPetPositionForSize(x, y, width, height) {
  try {
    const cx = Math.round(x + width / 2);
    const cy = Math.round(y + height / 2);
    const display = screen.getDisplayNearestPoint({ x: cx, y: cy }) || screen.getPrimaryDisplay();
    const area = display.workArea;
    const minX = area.x;
    const maxX = Math.max(area.x, area.x + area.width - width);
    const minY = area.y;
    const maxY = Math.max(area.y, area.y + area.height - height);
    return {
      x: Math.round(Math.min(maxX, Math.max(minX, x))),
      y: Math.round(Math.min(maxY, Math.max(minY, y))),
    };
  } catch {
    return { x: Math.round(x), y: Math.round(y) };
  }
}

function clampPetPosition(x, y) {
  return clampPetPositionForSize(x, y, PET_WIN_WIDTH, PET_WIN_HEIGHT);
}

function clampPetDragPosition(x, y) {
  try {
    const size = getCurrentPetSize();
    const cx = Math.round(x + size.width / 2);
    const cy = Math.round(y + size.height / 2);
    const display = screen.getDisplayNearestPoint({ x: cx, y: cy }) || screen.getPrimaryDisplay();
    const area = display.workArea;
    const margin = 48;
    const minX = area.x - size.width + margin;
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
  // Always persist the compact 240x240 bottom-right-anchored coordinates so cold launches restore consistently
  const compactX = petChatExpanded ? x + (PET_CHAT_WIDTH - PET_WIN_WIDTH) : x;
  const compactY = petChatExpanded ? y + (PET_CHAT_HEIGHT - PET_WIN_HEIGHT) : y;
  const clamped = clampPetPosition(compactX, compactY);
  const posPath = getDesktopPetPosFilePath();
  try {
    atomicWriteJson(posPath, { x: clamped.x, y: clamped.y });
  } catch (err) {
    bootLog('PET_POS_WRITE_ERR', err instanceof Error ? err.message : String(err));
  }
  return clamped;
}

function httpPostJson(url, payload, timeoutMs = 18000) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(payload || {}), 'utf8');
    const req = http.request(
      url,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.byteLength,
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 256_000) {
            body += chunk;
          }
        });
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(body);
          } catch {
            json = null;
          }
          resolve({ statusCode: res.statusCode || 0, json });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('HTTP POST timed out'));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function requestLocalPetChat(rawPayload) {
  if (!embeddedServerHandle || !Number.isInteger(serverPort) || serverPort <= 0) {
    return { ok: false, mode: 'offline', reply: '' };
  }
  const src = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const trigger =
    src.trigger === 'chat' || src.trigger === 'poke' || src.trigger === 'study_event'
      ? src.trigger
      : 'chat';
  const locale =
    src.locale === 'en'
      ? 'en'
      : src.locale === 'zh-CN'
        ? 'zh-CN'
        : (currentPetState && currentPetState.locale) || readLocaleFromDisk();
  const message =
    typeof src.message === 'string' && src.message.trim()
      ? src.message.trim().slice(0, 300)
      : undefined;
  const history = Array.isArray(src.history)
    ? src.history
        .filter(
          (item) =>
            item &&
            typeof item === 'object' &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.content === 'string' &&
            item.content.trim().length > 0,
        )
        .slice(-12)
        .map((item) => ({
          role: item.role,
          content: item.content.trim().slice(0, 300),
        }))
    : undefined;

  const body = {
    trigger,
    locale,
    ...(message ? { message } : {}),
    ...(currentPetState && currentPetState.activeContext
      ? { context: currentPetState.activeContext }
      : {}),
    ...(history && history.length > 0 ? { history } : {}),
  };

  try {
    const res = await httpPostJson(`http://127.0.0.1:${serverPort}/api/pet/chat`, body, 18000);
    if (res && res.statusCode >= 200 && res.statusCode < 300 && res.json && typeof res.json === 'object') {
      const reply = typeof res.json.reply === 'string' ? res.json.reply.trim().slice(0, 600) : '';
      const mode = res.json.mode === 'ai' ? 'ai' : 'offline';
      const mood =
        typeof res.json.mood === 'string' && VALID_PET_MOODS.has(res.json.mood)
          ? res.json.mood
          : undefined;
      return {
        ok: Boolean(res.json.ok),
        mode,
        reply,
        ...(mood ? { mood } : {}),
      };
    }
    return { ok: false, mode: 'offline', reply: '' };
  } catch (err) {
    bootLog('PET_CHAT_ERR', err instanceof Error ? err.message : 'pet chat failed');
    return { ok: false, mode: 'offline', reply: '' };
  }
}

function setDesktopPetChatExpanded(expanded) {
  if (!petWindow || petWindow.isDestroyed()) {
    petChatExpanded = false;
    return { ok: false, expanded: false };
  }
  const nextExpanded = Boolean(expanded);
  const nextW = nextExpanded ? PET_CHAT_WIDTH : PET_WIN_WIDTH;
  const nextH = nextExpanded ? PET_CHAT_HEIGHT : PET_WIN_HEIGHT;

  try {
    const [curX, curY] = petWindow.getPosition();
    const [curW, curH] = petWindow.getSize();
    const anchorRight = curX + curW;
    const anchorBottom = curY + curH;
    const rawX = anchorRight - nextW;
    const rawY = anchorBottom - nextH;
    const clamped = clampPetPositionForSize(rawX, rawY, nextW, nextH);

    petChatExpanded = nextExpanded;
    petWindow.setResizable(true);
    petWindow.setBounds(
      { x: clamped.x, y: clamped.y, width: nextW, height: nextH },
      false,
    );
    petWindow.setResizable(false);
    petWindow.setAlwaysOnTop(true, 'floating');
    petWindow.setIgnoreMouseEvents(false);
    if (typeof petWindow.setFocusable === 'function') {
      petWindow.setFocusable(nextExpanded);
    }
    if (nextExpanded && !IS_SMOKE_TEST) {
      if (!petWindow.isVisible()) petWindow.show();
      petWindow.focus();
    }
    return {
      ok: true,
      expanded: petChatExpanded,
      bounds: petWindow.getBounds(),
    };
  } catch (err) {
    bootLog('PET_EXPAND_ERR', err instanceof Error ? err.message : String(err));
    return { ok: false, expanded: petChatExpanded };
  }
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

  const hasExplicitAiEnabled = Object.prototype.hasOwnProperty.call(src, 'aiEnabled');
  const aiEnabled = hasExplicitAiEnabled
    ? Boolean(src.aiEnabled)
    : Boolean(currentPetState && currentPetState.aiEnabled);

  const hasExplicitContext = Object.prototype.hasOwnProperty.call(src, 'activeContext');
  let activeContext = null;
  if (hasExplicitContext) {
    if (src.activeContext && typeof src.activeContext === 'object') {
      const pluginName =
        typeof src.activeContext.pluginName === 'string'
          ? src.activeContext.pluginName.trim().slice(0, 80)
          : '';
      const cardTitle =
        typeof src.activeContext.cardTitle === 'string'
          ? src.activeContext.cardTitle.trim().slice(0, 120)
          : '';
      const cardSnippet =
        typeof src.activeContext.cardSnippet === 'string'
          ? src.activeContext.cardSnippet.trim().slice(0, 320)
          : '';
      if (pluginName || cardTitle || cardSnippet) {
        activeContext = {
          ...(pluginName ? { pluginName } : {}),
          ...(cardTitle ? { cardTitle } : {}),
          ...(cardSnippet ? { cardSnippet } : {}),
        };
      }
    }
  } else if (currentPetState && currentPetState.activeContext) {
    activeContext = currentPetState.activeContext;
  }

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
    aiEnabled,
    activeContext,
  };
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

  const aiEnabled = Boolean(currentPetState && currentPetState.aiEnabled);

  const template = [
    {
      label: isEn ? 'Show MarkLoop Main Window' : '打开圈圈划划主窗口',
      click: () => {
        showAndFocusMainWindow();
        emitDesktopPetEvent({ type: 'focus_main' });
      },
    },
    aiEnabled
      ? {
          label: isEn ? 'Chat with Pet' : '聊两句',
          click: () => {
            if (petWindow && !petWindow.isDestroyed() && petWindow.webContents && !petWindow.webContents.isDestroyed()) {
              petWindow.webContents.send('desktop:pet-open-chat');
            }
          },
        }
      : {
          label: isEn ? 'Enable AI Pet Settings…' : '开启 AI 桌宠设置…',
          click: () => {
            showAndFocusMainWindow();
            emitDesktopPetEvent({ type: 'open_settings' });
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
    petChatExpanded = false;
    win.setAlwaysOnTop(true, 'floating');
    win.setIgnoreMouseEvents(false);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      if (petWindowReady || !url.startsWith('data:text/html')) {
        event.preventDefault();
      }
    });

    win.webContents.once('did-finish-load', () => {
      if (petWindow !== win || win.isDestroyed()) return;
      petWindowReady = true;
      try {
        // Re-assert topmost and ensure clicks/drags never fall through on Windows
        win.setAlwaysOnTop(true, 'floating');
        win.setIgnoreMouseEvents(false);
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
        win.setIgnoreMouseEvents(false);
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
        petChatExpanded = false;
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
  petChatExpanded = false;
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
    const linkUrl = parseSafeExternalHttpUrl(params.linkURL) || '';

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
        enabled: flags.canCopy !== false,
        click: () => {
          try {
            // Write clean plain text directly so focus shifts never drop Copy and rich HTML/tables don't paste as broken boxes
            clipboard.writeText(sel);
          } catch {
            if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
              win.webContents.copy();
            }
          }
        },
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

function attachCrashAndResponsivenessRecovery(win) {
  if (!win || win.isDestroyed()) return;

  win.webContents.on('render-process-gone', async (_event, details) => {
    const reason = details && details.reason ? String(details.reason) : 'unknown';
    const exitCode = details && typeof details.exitCode === 'number' ? details.exitCode : -1;
    bootLog('RENDERER_GONE', JSON.stringify({ reason, exitCode }));
    if (isQuitting || isShuttingDown || IS_SMOKE_TEST || reason === 'clean-exit') {
      return;
    }
    if (recoveryDialogPending || win.isDestroyed()) return;
    recoveryDialogPending = true;
    try {
      const isEn = readLocaleFromDisk() === 'en';
      const res = await dialog.showMessageBox(win, {
        type: 'warning',
        title: isEn ? 'MarkLoop Renderer Crashed' : '圈圈划划 界面进程异常退出',
        message: isEn
          ? 'The workspace renderer stopped unexpectedly. Your local vault data is safe.'
          : '界面渲染进程意外中断，你的本地知识库数据完好无损。',
        detail: isEn ? `Reason: ${reason}` : `退出原因: ${reason}`,
        buttons: isEn ? ['Reload Workspace', 'Quit'] : ['重新加载界面', '退出应用'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (res.response === 0 && !win.isDestroyed()) {
        if (activeLocalOrigin) {
          win.loadURL(activeLocalOrigin).catch((err) => {
            bootLog('RENDERER_RELOAD_ERR', err instanceof Error ? err.message : String(err));
          });
        } else {
          win.webContents.reload();
        }
      } else {
        await performFullQuit();
      }
    } catch (err) {
      bootLog('RECOVERY_DIALOG_ERR', err instanceof Error ? err.message : String(err));
    } finally {
      recoveryDialogPending = false;
    }
  });

  win.on('unresponsive', async () => {
    bootLog('WINDOW_UNRESPONSIVE', 'Main window became unresponsive.');
    if (isQuitting || isShuttingDown || IS_SMOKE_TEST || unresponsiveDialogPending || win.isDestroyed()) {
      return;
    }
    unresponsiveDialogPending = true;
    try {
      const isEn = readLocaleFromDisk() === 'en';
      const res = await dialog.showMessageBox(win, {
        type: 'warning',
        title: isEn ? 'MarkLoop Not Responding' : '圈圈划划 暂时无响应',
        message: isEn
          ? 'The window is not responding. Would you like to keep waiting or reload?'
          : '主窗口暂时无响应，要继续等待还是重新加载界面？',
        buttons: isEn ? ['Keep Waiting', 'Reload Window'] : ['继续等待', '重新加载'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (res.response === 1 && !win.isDestroyed()) {
        if (activeLocalOrigin) {
          win.loadURL(activeLocalOrigin).catch(() => {});
        } else {
          win.webContents.reload();
        }
      }
    } catch {
      // Ignore dialog errors
    } finally {
      unresponsiveDialogPending = false;
    }
  });

  win.on('responsive', () => {
    bootLog('WINDOW_RESPONSIVE', 'Main window recovered responsiveness.');
  });
}

function createMainWindow() {
  const initialState = resolveInitialMainWindowState(screen, resolvedUserDataDir);
  currentWindowBgColor = initialState.backgroundColor;

  const win = new BrowserWindow({
    width: initialState.width,
    height: initialState.height,
    minWidth: initialState.minWidth,
    minHeight: initialState.minHeight,
    ...(Number.isFinite(initialState.x) && Number.isFinite(initialState.y)
      ? { x: initialState.x, y: initialState.y }
      : { center: true }),
    title: '圈圈划划',
    backgroundColor: initialState.backgroundColor,
    autoHideMenuBar: true,
    show: false,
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
  attachCrashAndResponsivenessRecovery(win);

  let mainWindowRevealed = false;
  let revealFallbackTimer = null;
  const revealMainWindow = (reason) => {
    if (mainWindowRevealed || IS_SMOKE_TEST || win.isDestroyed()) return;
    mainWindowRevealed = true;
    if (revealFallbackTimer) {
      clearTimeout(revealFallbackTimer);
      revealFallbackTimer = null;
    }
    try {
      if (initialState.isMaximized) {
        win.maximize();
        if (!win.isVisible()) {
          win.show();
        }
      } else {
        win.show();
      }
      win.focus();
      bootLog(
        'WINDOW_SHOWN',
        JSON.stringify({
          reason,
          maximized: win.isMaximized(),
          bg: currentWindowBgColor,
        }),
      );
    } catch (err) {
      bootLog('WINDOW_REVEAL_ERR', err instanceof Error ? err.message : String(err));
    }
  };
  win._revealMainWindow = revealMainWindow;

  if (!IS_SMOKE_TEST) {
    win.once('ready-to-show', () => revealMainWindow('ready-to-show'));
    revealFallbackTimer = setTimeout(() => revealMainWindow('fallback-450ms'), 450);
    win.once('closed', () => {
      if (revealFallbackTimer) {
        clearTimeout(revealFallbackTimer);
        revealFallbackTimer = null;
      }
    });
  }

  win.on('resize', () => {
    if (mainWindowRevealed) persistMainWindowState(win, false);
  });
  win.on('move', () => {
    if (mainWindowRevealed) persistMainWindowState(win, false);
  });
  win.on('maximize', () => {
    if (mainWindowRevealed) persistMainWindowState(win, true);
  });
  win.on('unmaximize', () => {
    if (mainWindowRevealed) persistMainWindowState(win, true);
  });

  win.on('close', (event) => {
    persistMainWindowState(win, true);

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
      event.preventDefault();
      void performFullQuit();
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

function clampAllWindowsToVisibleDisplays() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    ensureWindowOnVisibleDisplay(screen, mainWindow, MIN_MAIN_WIDTH, MIN_MAIN_HEIGHT);
  }
  for (const stickyWin of Array.from(stickyWindows.values())) {
    ensureWindowOnVisibleDisplay(screen, stickyWin, 250, 190);
  }
  if (petWindow && !petWindow.isDestroyed()) {
    try {
      const [px, py] = petWindow.getPosition();
      const size = getCurrentPetSize();
      const clamped = clampPetPositionForSize(px, py, size.width, size.height);
      if (clamped.x !== px || clamped.y !== py) {
        petWindow.setPosition(clamped.x, clamped.y, false);
      }
    } catch {
      // Ignore pet display-clamp race
    }
  }
}

function registerDisplayAndPowerHandlers() {
  const onDisplayChanged = () => {
    clampAllWindowsToVisibleDisplays();
  };
  screen.on('display-removed', onDisplayChanged);
  screen.on('display-metrics-changed', onDisplayChanged);

  powerMonitor.on('suspend', () => {
    sendPetPowerState(true);
    bootLog('POWER_SUSPEND', 'System suspending; paused idle desktop pet animation.');
  });

  powerMonitor.on('lock-screen', () => {
    sendPetPowerState(true);
  });

  powerMonitor.on('unlock-screen', () => {
    sendPetPowerState(false);
  });

  powerMonitor.on('resume', () => {
    sendPetPowerState(false);
    clampAllWindowsToVisibleDisplays();
    refreshTrayMenu();
    if (activeLocalOrigin) {
      httpGetJson(`${activeLocalOrigin}/api/health`, 2500)
        .then((res) => {
          bootLog('POWER_RESUME', JSON.stringify({ healthStatus: res.statusCode }));
        })
        .catch((err) => {
          bootLog('POWER_RESUME_WARN', err instanceof Error ? err.message : String(err));
        });
    } else {
      bootLog('POWER_RESUME', 'System resumed.');
    }
  });
}

function bindNavigationGuards(win, localOrigin) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isExactOriginMatch(url, localOrigin)) {
      const safeExternal = parseSafeExternalHttpUrl(url);
      if (safeExternal) {
        shell.openExternal(safeExternal).catch(() => {});
      }
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (isExactOriginMatch(url, localOrigin)) {
      return;
    }
    if (!mainAppLoaded && typeof url === 'string' && url.startsWith('data:text/html')) {
      return;
    }
    event.preventDefault();
    const safeExternal = parseSafeExternalHttpUrl(url);
    if (safeExternal) {
      shell.openExternal(safeExternal).catch(() => {});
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
        hasCaptureCurrentView: Boolean(bridge && typeof bridge.captureCurrentView === 'function'),
        hasGetCloseBehavior: Boolean(bridge && typeof bridge.getCloseBehavior === 'function'),
        hasSetCloseBehavior: Boolean(bridge && typeof bridge.setCloseBehavior === 'function'),
        hasSetWindowBg: Boolean(bridge && typeof bridge.setWindowBackgroundColor === 'function'),
        hasOnCloseRequested: Boolean(bridge && typeof bridge.onCloseRequested === 'function'),
        hasRespondCloseRequest: Boolean(bridge && typeof bridge.respondCloseRequest === 'function'),
        hasOnCloseBehaviorChanged: Boolean(bridge && typeof bridge.onCloseBehaviorChanged === 'function'),
        hasContextActionBridge: Boolean(bridge && typeof bridge.onContextAction === 'function'),
        hasOpenDesktopPet: Boolean(bridge && typeof bridge.openDesktopPet === 'function'),
        hasUpdateDesktopPet: Boolean(bridge && typeof bridge.updateDesktopPet === 'function'),
        hasCloseDesktopPet: Boolean(bridge && typeof bridge.closeDesktopPet === 'function'),
        hasIsDesktopPetOpen: Boolean(bridge && typeof bridge.isDesktopPetOpen === 'function'),
        hasOnDesktopPetEvent: Boolean(bridge && typeof bridge.onDesktopPetEvent === 'function'),
        hasGetTunnelStatus: Boolean(bridge && typeof bridge.getTunnelStatus === 'function'),
        hasStartTunnel: Boolean(bridge && typeof bridge.startTunnel === 'function'),
        hasStopTunnel: Boolean(bridge && typeof bridge.stopTunnel === 'function'),
        hasPickTunnelBinary: Boolean(bridge && typeof bridge.pickTunnelBinary === 'function'),
        hasOnTunnelStatusChanged: Boolean(bridge && typeof bridge.onTunnelStatusChanged === 'function'),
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

  const hasTunnelBridge = Boolean(
    probe &&
      probe.hasGetTunnelStatus &&
      probe.hasStartTunnel &&
      probe.hasStopTunnel &&
      probe.hasPickTunnelBinary &&
      probe.hasOnTunnelStatusChanged,
  );

  let setWindowBgIpcOk = false;
  if (probe && probe.hasSetWindowBg) {
    try {
      const bgCheck = await win.webContents.executeJavaScript(
        `(async () => {
          const rDark = await window.learningOSDesktop.setWindowBackgroundColor('#17181B');
          const rBad = await window.learningOSDesktop.setWindowBackgroundColor('not-a-color');
          const rLight = await window.learningOSDesktop.setWindowBackgroundColor('#FAF6EC');
          return { rDark, rBad, rLight };
        })()`,
        true,
      );
      setWindowBgIpcOk = Boolean(
        bgCheck &&
          bgCheck.rDark &&
          bgCheck.rDark.ok === true &&
          bgCheck.rBad &&
          bgCheck.rBad.ok === false &&
          bgCheck.rLight &&
          bgCheck.rLight.ok === true,
      );
    } catch {
      setWindowBgIpcOk = false;
    }
  }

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
      const openRes = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.openDesktopPet({
          id: 'default',
          name: '桌宠',
          imageSrc: '',
          accent: 'lilac',
          locale: 'zh-CN',
          quotes: ['上传本地透明 PNG/WebP 即可自定义桌宠！'],
          bubbleText: '桌宠就位！这是一段用来验证多行长回复气泡头部不被裁切、底部小三角不被遮挡、滚动条清爽纤细的测试文案。\\n第一行重点回顾\\n第二行重点回顾\\n第三行重点回顾\\n第四行重点回顾\\n第五行重点回顾\\n第六行重点回顾\\n第七行重点回顾',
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
              const bubble = document.getElementById('speechBubble');
              const bubbleBody = document.getElementById('bubbleBody');
              const bubbleSlot = document.querySelector('.bubble-slot');
              const bubbleStyle = bubble ? getComputedStyle(bubble) : null;
              const bodyStyle = bubbleBody ? getComputedStyle(bubbleBody) : null;
              const slotRect = bubbleSlot ? bubbleSlot.getBoundingClientRect() : null;
              const bubbleRect = bubble ? bubble.getBoundingClientRect() : null;
              return {
                hasBridge: Boolean(
                  window.petBridge &&
                    typeof window.petBridge.setPosition === 'function' &&
                    typeof window.petBridge.openContextMenu === 'function' &&
                    typeof window.petBridge.sendChat === 'function' &&
                    typeof window.petBridge.setChatExpanded === 'function' &&
                    typeof window.petBridge.openSettings === 'function'
                ),
                imgHiddenWithoutSrc: Boolean(img && img.classList.contains('hidden') && !img.hasAttribute('src')),
                fallbackSvgVisible: Boolean(fallback && !fallback.classList.contains('hidden') && svg),
                hasBubble: Boolean(bubble && bubbleBody),
                bubbleOverflowVisible: Boolean(bubbleStyle && bubbleStyle.overflow === 'visible'),
                bubbleBodyScrollAuto: Boolean(bodyStyle && bodyStyle.overflowY === 'auto'),
                bubbleHeadroomOk: Boolean(slotRect && bubbleRect && slotRect.height >= bubbleRect.height),
                bubbleSlotHeight: slotRect ? Math.round(slotRect.height) : 0,
                bubbleOuterHeight: bubbleRect ? Math.round(bubbleRect.height) : 0,
                hasHoverBar: Boolean(document.getElementById('hoverBar')),
                hasChatBar: Boolean(document.getElementById('petChatBar') && document.getElementById('btnChat')),
              };
            })()`,
            true,
          )
          .catch(() => null);
        const expandRes = await petWindow.webContents
          .executeJavaScript(
            `(async () => {
              const r1 = await window.petBridge.setChatExpanded(true);
              const r2 = await window.petBridge.setChatExpanded(false);
              return { r1, r2 };
            })()`,
            true,
          )
          .catch(() => null);
        const expandOk = Boolean(
          expandRes &&
            expandRes.r1 &&
            expandRes.r1.ok === true &&
            expandRes.r1.expanded === true &&
            expandRes.r1.bounds &&
            Math.abs(expandRes.r1.bounds.width - PET_CHAT_WIDTH) <= 2 &&
            Math.abs(expandRes.r1.bounds.height - PET_CHAT_HEIGHT) <= 2 &&
            expandRes.r2 &&
            expandRes.r2.ok === true &&
            expandRes.r2.expanded === false &&
            expandRes.r2.bounds &&
            Math.abs(expandRes.r2.bounds.width - PET_WIN_WIDTH) <= 2 &&
            Math.abs(expandRes.r2.bounds.height - PET_WIN_HEIGHT) <= 2,
        );
        const petAlwaysOnTop = petWindow.isAlwaysOnTop();
        desktopPetFallbackDetail = {
          fallbackProbe,
          expandRes,
          expandOk,
          petAlwaysOnTop,
          petWindowReady,
        };
        desktopPetFallbackSvgOk = Boolean(
          fallbackProbe &&
            fallbackProbe.hasBridge &&
            fallbackProbe.imgHiddenWithoutSrc &&
            fallbackProbe.fallbackSvgVisible &&
            fallbackProbe.hasBubble &&
            fallbackProbe.bubbleOverflowVisible &&
            fallbackProbe.bubbleBodyScrollAuto &&
            fallbackProbe.bubbleHeadroomOk &&
            fallbackProbe.hasHoverBar &&
            fallbackProbe.hasChatBar &&
            expandOk &&
            petAlwaysOnTop,
        );
      }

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

  let tunnelStatusIpcOk = false;
  if (hasTunnelBridge) {
    try {
      const tStatus = await win.webContents.executeJavaScript(
        `window.learningOSDesktop.getTunnelStatus()`,
        true,
      );
      tunnelStatusIpcOk = Boolean(
        tStatus &&
          tStatus.state === 'stopped' &&
          (tStatus.mode === 'named' || tStatus.mode === 'quick') &&
          typeof tStatus.binaryFound === 'boolean' &&
          Array.isArray(tStatus.recentLogs),
      );
    } catch {
      tunnelStatusIpcOk = false;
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
      Boolean(probe.hasCaptureCurrentView) &&
      hasCloseBridge &&
      Boolean(probe.hasSetWindowBg) &&
      setWindowBgIpcOk &&
      Boolean(probe.hasContextActionBridge) &&
      hasDesktopPetBridge &&
      hasTunnelBridge &&
      floatStickyIpcOk &&
      stickyPinToggleOk &&
      desktopPetIpcOk &&
      tunnelStatusIpcOk &&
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
    hasCaptureCurrentView: Boolean(probe && probe.hasCaptureCurrentView),
    hasCloseBridge,
    hasSetWindowBg: Boolean(probe && probe.hasSetWindowBg),
    setWindowBgIpcOk,
    hasContextActionBridge: Boolean(probe && probe.hasContextActionBridge),
    hasDesktopPetBridge,
    hasTunnelBridge,
    floatStickyIpcOk,
    stickyPinToggleOk,
    desktopPetIpcOk,
    desktopPetFallbackSvgOk,
    desktopPetCustomPngOk,
    ...(!desktopPetFallbackSvgOk && desktopPetFallbackDetail ? { desktopPetFallbackDetail } : {}),
    tunnelStatusIpcOk,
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
    quitFinalized = true;
    app.quit();
  } else {
    app.on('second-instance', () => {
      showAndFocusMainWindow();
    });
  }
}

app.on('before-quit', (event) => {
  if (quitFinalized || IS_SMOKE_TEST) {
    return;
  }
  event.preventDefault();
  void performFullQuit();
});

app.on('window-all-closed', () => {
  if (!isQuitting && !IS_SMOKE_TEST && mainWindow && !mainWindow.isDestroyed()) {
    return;
  }
  void performFullQuit();
});

process.on('SIGINT', () => {
  void performFullQuit().finally(() => {
    app.exit(0);
  });
});

process.on('SIGTERM', () => {
  void performFullQuit().finally(() => {
    app.exit(0);
  });
});

if (shouldBoot) {
  app.whenReady().then(async () => {
    // Refuse to silently leak portable userData into %APPDATA% if portable directory is read-only
    if (portableWriteFailure && !IS_SMOKE_TEST) {
      dialog.showErrorBox(
        '圈圈划划 便携模式目录不可写 / Portable Folder Not Writable',
        `检测到便携模式标记（portable.flag / MarkLoopData），但以下数据目录无法写入：\n${portableWriteFailure.portableDataDir}\n\n为避免数据意外写入 %APPDATA%，应用已停止启动。请将整个便携目录移动到非只读位置（如 D:\\MarkLoop）或检查文件夹权限后重试。`,
      );
      quitFinalized = true;
      app.exit(1);
      return;
    }

    registerIpcHandlers();
    registerPermissionHandlers();
    registerDisplayMediaHandler();
    registerDisplayAndPowerHandlers();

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
        buildSplashHtml('正在启动本地手账与 AI 引擎，马上就好...', '', currentWindowBgColor),
      )}`;
      win.loadURL(splashUrl).catch(() => {});
    }

    try {
      const serverInfo = await startInProcessServer();
      const localOrigin = `http://127.0.0.1:${serverInfo.port}`;
      activeLocalOrigin = localOrigin;
      bindNavigationGuards(win, localOrigin);
      await win.loadURL(localOrigin);
      mainAppLoaded = true;
      refreshTrayMenu();

      if (!IS_SMOKE_TEST && !win.isDestroyed()) {
        if (typeof win._revealMainWindow === 'function') {
          win._revealMainWindow('app-ready');
        } else {
          if (!win.isVisible()) win.show();
          win.focus();
        }
      }

      if (!IS_SMOKE_TEST) {
        const mgr = ensureTunnelManager();
        if (mgr.shouldAutoStart()) {
          bootLog('TUNNEL_AUTOSTART', 'Auto-starting Cloudflare Tunnel in background.');
          void mgr.start().catch((err) => {
            bootLog('TUNNEL_AUTOSTART_ERR', err instanceof Error ? err.message : String(err));
          });
        }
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
        await stopEmbeddedServerAsync(3000);
        quitFinalized = true;
        app.exit(ok ? 0 : 1);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      bootLog('BOOT_ERROR', err instanceof Error ? err.stack || message : message);
      await stopEmbeddedServerAsync(3000);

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
        quitFinalized = true;
        app.exit(1);
        return;
      }

      if (!isShuttingDown) {
        if (!win.isDestroyed()) {
          const errUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
            buildSplashHtml(
              '本地引擎启动失败，请查看下方错误信息（日志已写入 desktop-boot.log）：',
              message,
              currentWindowBgColor,
            ),
          )}`;
          win.loadURL(errUrl).catch(() => {});
          if (typeof win._revealMainWindow === 'function') {
            win._revealMainWindow('boot-error');
          } else {
            win.show();
          }
        }
        dialog.showErrorBox('圈圈划划 启动失败', message);
      }
      quitFinalized = true;
      app.exit(1);
    }
  });
}
