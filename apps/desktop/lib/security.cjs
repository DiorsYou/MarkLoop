'use strict';

const fs = require('node:fs');
const path = require('node:path');

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validates and normalizes a `#RRGGBB` hex color string.
 */
function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.toUpperCase();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInlineJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Exact origin equality check using URL parsing (immune to prefix bypasses
 * such as `http://127.0.0.1:3456.evil.com`).
 */
function isExactOriginMatch(urlStr, expectedOrigin) {
  if (typeof urlStr !== 'string' || typeof expectedOrigin !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(urlStr);
    const expected = new URL(expectedOrigin);
    return parsed.origin === expected.origin;
  } catch {
    return false;
  }
}

/**
 * Returns normalized `http:` / `https:` URL string suitable for `shell.openExternal`,
 * or `null` if invalid or non-HTTP(S) scheme.
 */
function parseSafeExternalHttpUrl(urlStr) {
  if (typeof urlStr !== 'string') return null;
  const trimmed = urlStr.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Detects Windows UNC network shares (`\\server\share`, `//server/share`) and
 * Win32 device namespace paths (`\\?\...`, `\\.\...`) which must never be
 * passed to `shell.showItemInFolder` (prevents SMB/NTLM leaks & device access).
 */
function isUncOrDevicePath(rawPath) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return true;
  if (/^(?:\\\\|\/\/)/.test(trimmed)) return true;
  if (/^\\\\[?.]\\/.test(trimmed)) return true;
  return false;
}

function normalizeForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function tryRealpath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function isPathWithinDir(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const normTarget = normalizeForCompare(targetPath);
  const normRoot = normalizeForCompare(rootDir);
  if (normTarget === normRoot) return true;
  const rel = path.relative(normRoot, normTarget);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Reads all registered zero-copy linked local reference roots from
 * `<vaultDir>/references/<pluginId>/_links.json`.
 */
function collectVaultLinkedRoots(vaultDir) {
  const roots = [];
  if (!vaultDir) return roots;
  const refsRoot = path.join(vaultDir, 'references');
  let pluginDirs = [];
  try {
    if (!fs.existsSync(refsRoot)) return roots;
    pluginDirs = fs.readdirSync(refsRoot, { withFileTypes: true });
  } catch {
    return roots;
  }

  for (const entry of pluginDirs) {
    if (!entry.isDirectory()) continue;
    const linksFile = path.join(refsRoot, entry.name, '_links.json');
    try {
      if (!fs.existsSync(linksFile)) continue;
      const parsed = JSON.parse(fs.readFileSync(linksFile, 'utf8'));
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item.localPath !== 'string') continue;
        const p = item.localPath.trim();
        if (!p || isUncOrDevicePath(p)) continue;
        roots.push({
          path: p,
          kind: item.kind === 'file' ? 'file' : 'directory',
        });
      }
    } catch {
      // Skip unreadable/corrupted _links.json cleanly
    }
  }

  return roots;
}

/**
 * Validates a local path requested by `desktop:reveal`:
 * - Rejects non-strings, NUL bytes, UNC network shares, and Win32 device paths.
 * - Requires the path to exist on disk.
 * - Requires canonical realpath to match or lie within an allowed root
 *   (vaultDir, userDataDir, user-picked paths from native dialogs, or
 *   vault-registered linked references).
 */
function validateRevealPath(rawPath, options = {}) {
  if (typeof rawPath !== 'string') {
    return { ok: false, reason: 'invalid-type' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || isUncOrDevicePath(trimmed)) {
    return { ok: false, reason: 'unc-or-invalid' };
  }

  const resolved = path.resolve(trimmed);
  if (isUncOrDevicePath(resolved)) {
    return { ok: false, reason: 'unc-resolved' };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, reason: 'not-found' };
  }

  const targetReal = tryRealpath(resolved);
  if (isUncOrDevicePath(targetReal)) {
    return { ok: false, reason: 'unc-realpath' };
  }

  const allowedDirs = [];
  const allowedFiles = [];

  if (options.vaultDir) allowedDirs.push(options.vaultDir);
  if (options.userDataDir) allowedDirs.push(options.userDataDir);

  if (options.pickedPaths && typeof options.pickedPaths[Symbol.iterator] === 'function') {
    for (const p of options.pickedPaths) {
      if (typeof p !== 'string' || !p.trim() || isUncOrDevicePath(p)) continue;
      try {
        const st = fs.statSync(p);
        if (st.isDirectory()) {
          allowedDirs.push(p);
        } else if (st.isFile()) {
          allowedFiles.push(p);
        }
      } catch {
        // Ignore vanished picked path
      }
    }
  }

  const linkedRoots = collectVaultLinkedRoots(options.vaultDir);
  for (const root of linkedRoots) {
    if (root.kind === 'file') {
      allowedFiles.push(root.path);
    } else {
      allowedDirs.push(root.path);
    }
  }

  const normTarget = normalizeForCompare(targetReal);
  for (const fileRoot of allowedFiles) {
    if (normalizeForCompare(tryRealpath(fileRoot)) === normTarget) {
      return { ok: true, resolvedPath: targetReal };
    }
  }
  for (const dirRoot of allowedDirs) {
    if (isPathWithinDir(targetReal, tryRealpath(dirRoot))) {
      return { ok: true, resolvedPath: targetReal };
    }
  }

  return { ok: false, reason: 'outside-allowed-roots' };
}

const ALLOWED_LOCAL_PERMISSIONS = new Set([
  'media',
  'audioCapture',
  'display-capture',
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
  'pointerLock',
]);

function isAllowedLocalPermission(permission, requestingOrigin, localOrigin) {
  if (!localOrigin || !ALLOWED_LOCAL_PERMISSIONS.has(permission)) {
    return false;
  }
  return isExactOriginMatch(requestingOrigin, localOrigin);
}

module.exports = {
  ALLOWED_LOCAL_PERMISSIONS,
  normalizeHexColor,
  escapeHtml,
  safeInlineJson,
  isExactOriginMatch,
  parseSafeExternalHttpUrl,
  isUncOrDevicePath,
  isPathWithinDir,
  collectVaultLinkedRoots,
  validateRevealPath,
  isAllowedLocalPermission,
};
