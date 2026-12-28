'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeHexColor } = require('./security.cjs');

const DEFAULT_MAIN_WIDTH = 1440;
const DEFAULT_MAIN_HEIGHT = 900;
const MIN_MAIN_WIDTH = 1024;
const MIN_MAIN_HEIGHT = 560;
const DEFAULT_BG_COLOR = '#FAF6EC';

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup race
    }
    fs.writeFileSync(filePath, serialized, 'utf8');
  }
}

function getMainWindowStateFilePath(userDataDir) {
  return path.join(userDataDir, 'window-state.json');
}

function readMainWindowState(userDataDir) {
  if (!userDataDir) return {};
  const filePath = getMainWindowStateFilePath(userDataDir);
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeMainWindowState(userDataDir, state, bootLog) {
  if (!userDataDir) return;
  try {
    atomicWriteJson(getMainWindowStateFilePath(userDataDir), state);
  } catch (err) {
    if (typeof bootLog === 'function') {
      bootLog('WIN_STATE_WRITE_ERR', err instanceof Error ? err.message : String(err));
    }
  }
}

function rectsIntersectArea(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

/**
 * Clamps a window rect into the best matching visible display's `workArea`
 * (or primary display if no display intersects, e.g. after monitor unplug).
 */
function clampBoundsToDisplays(screenApi, rect, minWidth, minHeight) {
  const fallback = {
    x: undefined,
    y: undefined,
    width: Math.max(minWidth, Math.round(rect.width || DEFAULT_MAIN_WIDTH)),
    height: Math.max(minHeight, Math.round(rect.height || DEFAULT_MAIN_HEIGHT)),
  };
  if (!screenApi) return fallback;

  try {
    const primary = screenApi.getPrimaryDisplay();
    const displays = screenApi.getAllDisplays();
    let targetDisplay = primary;

    const hasPos = Number.isFinite(rect.x) && Number.isFinite(rect.y);
    if (hasPos && Array.isArray(displays) && displays.length > 0) {
      let bestArea = 0;
      const probeRect = {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.max(200, Math.round(rect.width || DEFAULT_MAIN_WIDTH)),
        height: Math.max(200, Math.round(rect.height || DEFAULT_MAIN_HEIGHT)),
      };
      for (const disp of displays) {
        if (!disp || !disp.workArea) continue;
        const area = rectsIntersectArea(probeRect, disp.workArea);
        if (area > bestArea) {
          bestArea = area;
          targetDisplay = disp;
        }
      }
      // Require meaningful overlap (at least 100x80 DIP) so mostly-offscreen windows re-center cleanly
      if (bestArea < 8000) {
        targetDisplay = primary;
      }
    }

    const work = targetDisplay.workArea;
    const effMinW = Math.min(minWidth, Math.max(320, work.width));
    const effMinH = Math.min(minHeight, Math.max(240, work.height));
    const width = Math.round(
      Math.min(work.width, Math.max(effMinW, rect.width || DEFAULT_MAIN_WIDTH)),
    );
    const height = Math.round(
      Math.min(work.height, Math.max(effMinH, rect.height || DEFAULT_MAIN_HEIGHT)),
    );

    let x;
    let y;
    if (hasPos && targetDisplay) {
      const maxX = Math.max(work.x, work.x + work.width - width);
      const maxY = Math.max(work.y, work.y + work.height - height);
      x = Math.round(Math.min(maxX, Math.max(work.x, rect.x)));
      y = Math.round(Math.min(maxY, Math.max(work.y, rect.y)));
    } else {
      x = Math.round(work.x + Math.max(0, (work.width - width) / 2));
      y = Math.round(work.y + Math.max(0, (work.height - height) / 2));
    }

    return {
      x,
      y,
      width,
      height,
      minWidth: effMinW,
      minHeight: effMinH,
    };
  } catch {
    return {
      ...fallback,
      minWidth,
      minHeight,
    };
  }
}

/**
 * Resolves initial main window geometry + background color safely clamped
 * to the active display workArea (prevents oversized 1440x900 on 720p/150% DPI laptops).
 */
function resolveInitialMainWindowState(screenApi, userDataDir) {
  const saved = readMainWindowState(userDataDir);
  const rawRect = {
    x: Number.isFinite(Number(saved.x)) ? Number(saved.x) : undefined,
    y: Number.isFinite(Number(saved.y)) ? Number(saved.y) : undefined,
    width:
      Number.isFinite(Number(saved.width)) && Number(saved.width) > 0
        ? Number(saved.width)
        : DEFAULT_MAIN_WIDTH,
    height:
      Number.isFinite(Number(saved.height)) && Number(saved.height) > 0
        ? Number(saved.height)
        : DEFAULT_MAIN_HEIGHT,
  };

  const clamped = clampBoundsToDisplays(screenApi, rawRect, MIN_MAIN_WIDTH, MIN_MAIN_HEIGHT);
  const backgroundColor = normalizeHexColor(saved.backgroundColor) || DEFAULT_BG_COLOR;

  return {
    x: clamped.x,
    y: clamped.y,
    width: clamped.width,
    height: clamped.height,
    minWidth: clamped.minWidth ?? MIN_MAIN_WIDTH,
    minHeight: clamped.minHeight ?? MIN_MAIN_HEIGHT,
    isMaximized: Boolean(saved.isMaximized),
    backgroundColor,
  };
}

/**
 * Clamps a live BrowserWindow's bounds into visible displays when monitors
 * change or DPI metrics shift (skips minimized/maximized windows).
 */
function ensureWindowOnVisibleDisplay(screenApi, win, minWidth, minHeight) {
  if (!win || win.isDestroyed()) return;
  try {
    if (win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
    const current = win.getBounds();
    const clamped = clampBoundsToDisplays(screenApi, current, minWidth, minHeight);
    if (
      clamped.x !== current.x ||
      clamped.y !== current.y ||
      clamped.width !== current.width ||
      clamped.height !== current.height
    ) {
      win.setBounds({
        x: clamped.x,
        y: clamped.y,
        width: clamped.width,
        height: clamped.height,
      });
    }
  } catch {
    // Ignore display transition races
  }
}

module.exports = {
  DEFAULT_MAIN_WIDTH,
  DEFAULT_MAIN_HEIGHT,
  MIN_MAIN_WIDTH,
  MIN_MAIN_HEIGHT,
  DEFAULT_BG_COLOR,
  atomicWriteJson,
  readMainWindowState,
  writeMainWindowState,
  clampBoundsToDisplays,
  resolveInitialMainWindowState,
  ensureWindowOnVisibleDisplay,
};
