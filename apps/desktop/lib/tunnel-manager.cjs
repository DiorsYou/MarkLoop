'use strict';

const { execFile, execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_RECENT_LOGS = 12;
const QUICK_TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const NAMED_READY_RE = /Registered tunnel connection|Connection\s+[a-f0-9-]+\s+registered/i;
const ANSI_ESCAPE_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
const JWT_TOKEN_RE = /eyJ[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*/g;

/**
 * Extracts a clean Cloudflare Tunnel token from either a raw token string
 * or a pasted Cloudflare Zero Trust CLI command:
 *   - `cloudflared.exe service install eyJ...`
 *   - `cloudflared tunnel run --token eyJ...`
 *   - `cloudflared tunnel run --token=eyJ...`
 * Returns `''` for empty strings, `'__CLEAR__'`, or masked placeholders (`•••` / `***`).
 */
function extractCloudflareToken(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '__CLEAR__') return '';
  if (trimmed.includes('•') || trimmed.includes('***')) return '';

  const flagMatch = trimmed.match(/--token(?:=|\s+)["']?([^\s"']+)["']?/i);
  if (flagMatch && flagMatch[1]) {
    const candidate = flagMatch[1].trim();
    if (candidate && !candidate.includes('•') && !candidate.includes('***')) {
      return candidate;
    }
  }

  const serviceMatch = trimmed.match(/service\s+install\s+["']?([^\s"']+)["']?/i);
  if (serviceMatch && serviceMatch[1]) {
    const candidate = serviceMatch[1].trim();
    if (candidate && !candidate.includes('•') && !candidate.includes('***')) {
      return candidate;
    }
  }

  const unquoted = trimmed.replace(/^["']|["']$/g, '').trim();
  if (!unquoted || /\s/.test(unquoted)) return '';
  return unquoted;
}

/**
 * Redacts Cloudflare JWT tokens and `--token` / `TUNNEL_TOKEN` secrets from any log line.
 */
function sanitizeTunnelLogLine(rawLine) {
  if (typeof rawLine !== 'string') return '';
  const cleaned = rawLine
    .replace(ANSI_ESCAPE_RE, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .replace(JWT_TOKEN_RE, '[REDACTED]')
    .replace(/(--token(?:=|\s+))["']?[^\s"']+["']?/gi, '$1[REDACTED]')
    .replace(/(TUNNEL_TOKEN=)["']?[^\s"']+["']?/gi, '$1[REDACTED]')
    .replace(/(service\s+install\s+)["']?[^\s"']+["']?/gi, '$1[REDACTED]')
    .slice(0, 280);
}

/**
 * Normalizes a custom domain / public URL (`https://study.example.com`), stripping trailing slashes.
 */
function normalizePublicUrl(raw) {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function isExistingFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  try {
    const stat = fs.statSync(filePath.trim());
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Cross-platform `cloudflared` binary lookup:
 * 1. Explicit `binaryPath` (must exist & be a file)
 * 2. PATH lookup via `where cloudflared` (Windows) / `which cloudflared` (Unix)
 * 3. Standard OS install locations (never hardcodes user-specific paths)
 */
function resolveCloudflaredBinary(explicitPath) {
  if (typeof explicitPath === 'string' && explicitPath.trim()) {
    const resolvedExplicit = path.resolve(explicitPath.trim());
    if (isExistingFile(resolvedExplicit)) {
      return { binaryFound: true, binaryPath: resolvedExplicit };
    }
  }

  const isWin = process.platform === 'win32';
  const lookupCmd = isWin ? 'where.exe' : 'which';
  try {
    const out = execFileSync(lookupCmd, ['cloudflared'], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const lines = String(out || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const candidate of lines) {
      if (isExistingFile(candidate)) {
        return { binaryFound: true, binaryPath: candidate };
      }
    }
  } catch {
    // Not on PATH — continue to standard fallback install directories
  }

  const fallbackCandidates = isWin
    ? [
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
        path.join(
          process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
          'cloudflared',
          'cloudflared.exe',
        ),
        path.join(
          process.env.ProgramData || 'C:\\ProgramData',
          'chocolatey',
          'bin',
          'cloudflared.exe',
        ),
        ...(process.env.LOCALAPPDATA
          ? [
              path.join(
                process.env.LOCALAPPDATA,
                'Microsoft',
                'WinGet',
                'Links',
                'cloudflared.exe',
              ),
            ]
          : []),
      ]
    : ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];

  for (const candidate of fallbackCandidates) {
    if (isExistingFile(candidate)) {
      return { binaryFound: true, binaryPath: candidate };
    }
  }

  return { binaryFound: false, binaryPath: null };
}

function forceKillProcessTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.killed) {
      resolve();
      return;
    }
    const pid = child.pid;
    if (!pid) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      execFile(
        'taskkill',
        ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true, timeout: 3000 },
        () => resolve(),
      );
      return;
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // Ignore already-exited race
    }
    resolve();
  });
}

function createTunnelManager(options = {}) {
  const getPort = typeof options.getPort === 'function' ? options.getPort : () => 3456;
  const getVaultDir = typeof options.getVaultDir === 'function' ? options.getVaultDir : () => '';
  const log = typeof options.log === 'function' ? options.log : () => {};
  const onStatusChange =
    typeof options.onStatusChange === 'function' ? options.onStatusChange : () => {};

  let activeChild = null;
  let stoppingExpected = false;
  let namedFallbackTimer = null;
  let logEmitTimer = null;
  let opQueue = Promise.resolve();

  const status = {
    state: 'stopped',
    mode: 'named',
    publicUrl: null,
    binaryFound: false,
    binaryPath: null,
    pid: null,
    startedAt: null,
    lastError: null,
    recentLogs: [],
  };

  function readStoredSettings() {
    const vaultDir = getVaultDir();
    if (!vaultDir) return {};
    const settingsPath = path.join(vaultDir, 'settings.json');
    try {
      if (!fs.existsSync(settingsPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function snapshot() {
    return {
      state: status.state,
      mode: status.mode,
      publicUrl: status.publicUrl,
      binaryFound: status.binaryFound,
      binaryPath: status.binaryPath,
      pid: status.pid,
      startedAt: status.startedAt,
      lastError: status.lastError,
      recentLogs: status.recentLogs.slice(-MAX_RECENT_LOGS),
    };
  }

  function emitStatusNow() {
    if (logEmitTimer) {
      clearTimeout(logEmitTimer);
      logEmitTimer = null;
    }
    try {
      onStatusChange(snapshot());
    } catch {
      // Ignore listener errors
    }
  }

  function scheduleLogEmit() {
    if (logEmitTimer) return;
    logEmitTimer = setTimeout(() => {
      logEmitTimer = null;
      try {
        onStatusChange(snapshot());
      } catch {
        // Ignore listener errors
      }
    }, 180);
  }

  function clearTimers() {
    if (namedFallbackTimer) {
      clearTimeout(namedFallbackTimer);
      namedFallbackTimer = null;
    }
    if (logEmitTimer) {
      clearTimeout(logEmitTimer);
      logEmitTimer = null;
    }
  }

  function refreshBinaryDetection(explicitPath) {
    const stored = readStoredSettings();
    const storedTunnel = stored && stored.tunnel && typeof stored.tunnel === 'object' ? stored.tunnel : {};
    const preferred =
      typeof explicitPath === 'string' && explicitPath.trim()
        ? explicitPath.trim()
        : typeof storedTunnel.binaryPath === 'string'
          ? storedTunnel.binaryPath.trim()
          : '';
    const resolved = resolveCloudflaredBinary(preferred);
    status.binaryFound = resolved.binaryFound;
    status.binaryPath = resolved.binaryPath;
    if (!activeChild && (storedTunnel.mode === 'quick' || storedTunnel.mode === 'named')) {
      status.mode = storedTunnel.mode;
    }
    return resolved;
  }

  function appendLogLine(rawLine) {
    const clean = sanitizeTunnelLogLine(rawLine);
    if (!clean) return '';
    status.recentLogs.push(clean);
    if (status.recentLogs.length > MAX_RECENT_LOGS) {
      status.recentLogs = status.recentLogs.slice(-MAX_RECENT_LOGS);
    }
    return clean;
  }

  function getStatus() {
    if (!activeChild) {
      refreshBinaryDetection();
    }
    return snapshot();
  }

  function shouldAutoStart() {
    const stored = readStoredSettings();
    const t = stored && stored.tunnel && typeof stored.tunnel === 'object' ? stored.tunnel : null;
    if (!t || t.autoStart !== true) return false;
    if (t.mode === 'quick') return true;
    return Boolean(extractCloudflareToken(t.tunnelToken));
  }

  async function stopInternal() {
    clearTimers();
    const child = activeChild;
    if (!child) {
      const changed =
        status.state !== 'stopped' ||
        status.pid !== null ||
        status.publicUrl !== null ||
        status.startedAt !== null;
      status.state = 'stopped';
      status.pid = null;
      status.startedAt = null;
      status.publicUrl = null;
      status.lastError = null;
      if (changed) emitStatusNow();
      return snapshot();
    }

    stoppingExpected = true;
    const pid = child.pid;
    log('TUNNEL_STOP', JSON.stringify({ pid, mode: status.mode }));

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        clearTimeout(finalTimer);
        resolve();
      };

      const onExit = () => done();
      child.once('exit', onExit);
      child.once('close', onExit);

      try {
        child.kill();
      } catch {
        // Proceed to fallback check
      }

      const killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          void forceKillProcessTree(child).finally(() => {
            setTimeout(done, 150);
          });
        } else {
          done();
        }
      }, 1200);

      const finalTimer = setTimeout(done, 3000);
    });

    if (activeChild === child) {
      activeChild = null;
    }
    stoppingExpected = false;
    status.state = 'stopped';
    status.pid = null;
    status.startedAt = null;
    status.publicUrl = null;
    status.lastError = null;
    emitStatusNow();
    return snapshot();
  }

  async function startInternal(opts = {}) {
    const req = opts && typeof opts === 'object' ? opts : {};
    const stored = readStoredSettings();
    const storedTunnel =
      stored && stored.tunnel && typeof stored.tunnel === 'object' ? stored.tunnel : {};
    const storedRemote =
      stored && stored.remoteAccess && typeof stored.remoteAccess === 'object'
        ? stored.remoteAccess
        : {};

    const mode =
      req.mode === 'quick' || req.mode === 'named'
        ? req.mode
        : storedTunnel.mode === 'quick'
          ? 'quick'
          : 'named';

    const customDomainRaw =
      typeof req.customDomain === 'string' && req.customDomain.trim()
        ? req.customDomain
        : typeof storedTunnel.customDomain === 'string' && storedTunnel.customDomain.trim()
          ? storedTunnel.customDomain
          : typeof storedRemote.publicUrl === 'string'
            ? storedRemote.publicUrl
            : '';
    const customDomain = normalizePublicUrl(customDomainRaw);

    const resolvedBin = refreshBinaryDetection(req.binaryPath);
    status.mode = mode;

    if (activeChild) {
      await stopInternal();
      status.mode = mode;
    }

    if (!resolvedBin.binaryFound || !resolvedBin.binaryPath) {
      status.state = 'error';
      status.pid = null;
      status.startedAt = null;
      status.publicUrl = null;
      status.lastError =
        '未找到 cloudflared 可执行文件，请先安装（winget install Cloudflare.cloudflared）或手动选择程序路径。';
      log('TUNNEL_ERR', 'cloudflared binary not found');
      emitStatusNow();
      return snapshot();
    }

    let token = '';
    if (mode === 'named') {
      token =
        extractCloudflareToken(req.tunnelToken) ||
        extractCloudflareToken(storedTunnel.tunnelToken);
      if (!token) {
        status.state = 'error';
        status.pid = null;
        status.startedAt = null;
        status.publicUrl = null;
        status.lastError = 'Named Tunnel 缺少 Cloudflare Tunnel Token，请先在设置中填写并保存。';
        log('TUNNEL_ERR', 'named tunnel token missing');
        emitStatusNow();
        return snapshot();
      }
    }

    const port = Number(getPort()) || 3456;
    const spawnEnv = { ...process.env };
    let spawnArgs;
    if (mode === 'named') {
      // Security: NEVER pass tunnelToken in CLI argv — pass strictly via child env!
      spawnEnv.TUNNEL_TOKEN = token;
      spawnArgs = ['tunnel', '--no-autoupdate', 'run'];
    } else {
      delete spawnEnv.TUNNEL_TOKEN;
      spawnArgs = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
    }

    status.state = 'starting';
    status.publicUrl = mode === 'named' ? customDomain : null;
    status.lastError = null;
    status.recentLogs = [];
    status.startedAt = new Date().toISOString();
    stoppingExpected = false;

    let child;
    try {
      child = spawn(resolvedBin.binaryPath, spawnArgs, {
        env: spawnEnv,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      status.state = 'error';
      status.pid = null;
      status.startedAt = null;
      status.publicUrl = null;
      status.lastError = sanitizeTunnelLogLine(err instanceof Error ? err.message : String(err));
      log('TUNNEL_SPAWN_ERR', status.lastError);
      emitStatusNow();
      return snapshot();
    }

    activeChild = child;
    status.pid = typeof child.pid === 'number' ? child.pid : null;
    log('TUNNEL_START', JSON.stringify({ mode, pid: status.pid, port }));
    emitStatusNow();

    let lastStderrErrHint = '';
    const attachStream = (stream) => {
      if (!stream) return;
      let remainder = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        if (activeChild !== child) return;
        remainder += chunk;
        const parts = remainder.split(/\r?\n/);
        remainder = parts.pop() || '';
        let stateChanged = false;

        for (const rawLine of parts) {
          const clean = appendLogLine(rawLine);
          if (!clean) continue;

          if (/\bERR\b|error|failed|unauthorized|invalid/i.test(clean)) {
            lastStderrErrHint = clean;
          }

          if (mode === 'quick') {
            const urlMatch = clean.match(QUICK_TUNNEL_URL_RE);
            if (urlMatch && urlMatch[0]) {
              const foundUrl = urlMatch[0].toLowerCase();
              if (status.publicUrl !== foundUrl || status.state !== 'running') {
                status.publicUrl = foundUrl;
                status.state = 'running';
                status.lastError = null;
                stateChanged = true;
                log('TUNNEL_READY', JSON.stringify({ mode: 'quick', publicUrl: foundUrl }));
              }
            }
          } else if (mode === 'named' && status.state === 'starting' && NAMED_READY_RE.test(clean)) {
            status.state = 'running';
            status.lastError = null;
            if (namedFallbackTimer) {
              clearTimeout(namedFallbackTimer);
              namedFallbackTimer = null;
            }
            stateChanged = true;
            log('TUNNEL_READY', JSON.stringify({ mode: 'named', hasDomain: Boolean(status.publicUrl) }));
          }
        }

        if (stateChanged) {
          emitStatusNow();
        } else {
          scheduleLogEmit();
        }
      });
    };

    attachStream(child.stdout);
    attachStream(child.stderr);

    if (mode === 'named') {
      namedFallbackTimer = setTimeout(() => {
        namedFallbackTimer = null;
        if (activeChild === child && child.exitCode === null && status.state === 'starting') {
          status.state = 'running';
          status.lastError = null;
          log('TUNNEL_READY', JSON.stringify({ mode: 'named', fallback: true }));
          emitStatusNow();
        }
      }, 4000);
    }

    child.once('error', (err) => {
      if (activeChild !== child) return;
      clearTimers();
      activeChild = null;
      status.state = 'error';
      status.pid = null;
      status.startedAt = null;
      status.publicUrl = null;
      status.lastError = sanitizeTunnelLogLine(err instanceof Error ? err.message : String(err));
      log('TUNNEL_PROC_ERR', status.lastError);
      emitStatusNow();
    });

    child.once('exit', (code, signal) => {
      if (activeChild !== child) return;
      clearTimers();
      activeChild = null;
      const expected = stoppingExpected;
      stoppingExpected = false;

      status.pid = null;
      status.startedAt = null;

      if (expected || code === 0) {
        status.state = 'stopped';
        status.publicUrl = null;
        status.lastError = null;
      } else {
        status.state = 'error';
        status.publicUrl = null;
        status.lastError =
          lastStderrErrHint ||
          `cloudflared 异常退出 (code=${code !== null ? code : 'null'}${signal ? `, signal=${signal}` : ''})`;
      }
      log(
        'TUNNEL_EXIT',
        JSON.stringify({ expected, code, signal, state: status.state }),
      );
      emitStatusNow();
    });

    return snapshot();
  }

  function enqueue(fn) {
    const next = opQueue.then(fn, fn);
    opQueue = next.catch(() => {});
    return next;
  }

  return {
    getStatus,
    getCachedStatus: snapshot,
    shouldAutoStart,
    start: (opts) => enqueue(() => startInternal(opts)),
    stop: () => enqueue(() => stopInternal()),
  };
}

module.exports = {
  createTunnelManager,
  extractCloudflareToken,
  sanitizeTunnelLogLine,
  normalizePublicUrl,
  resolveCloudflaredBinary,
};
