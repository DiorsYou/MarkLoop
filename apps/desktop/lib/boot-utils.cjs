'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const MAX_BOOT_LOG_BYTES = 512 * 1024;
const KEEP_BOOT_LOG_BYTES = 128 * 1024;
const DETERMINISTIC_PORT_SPAN = 10;

/**
 * Truncates `desktop-boot.log` in-place when it exceeds 512 KB, retaining the
 * trailing ~128 KB aligned to a newline so diagnostics stay fresh without
 * unbounded disk/memory growth.
 */
function rotateBootLogIfNeeded(logPath) {
  if (!logPath) return;
  try {
    if (!fs.existsSync(logPath)) return;
    const stat = fs.statSync(logPath);
    if (!stat.isFile() || stat.size <= MAX_BOOT_LOG_BYTES) return;

    const fd = fs.openSync(logPath, 'r');
    let tailText = '';
    try {
      const readLen = Math.min(stat.size, KEEP_BOOT_LOG_BYTES);
      const buf = Buffer.allocUnsafe(readLen);
      const bytesRead = fs.readSync(fd, buf, 0, readLen, stat.size - readLen);
      tailText = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }

    const firstNewline = tailText.indexOf('\n');
    const alignedTail = firstNewline >= 0 ? tailText.slice(firstNewline + 1) : tailText;
    const header = `${new Date().toISOString()} [LOG_ROTATED] Truncated boot log from ${stat.size} bytes\n`;
    fs.writeFileSync(logPath, `${header}${alignedTail}`, 'utf8');
  } catch {
    // Best-effort log rotation only
  }
}

/**
 * Non-blocking Windows registry lookup for Machine/User `oc_api` ONLY when
 * process env does not already provide `oc_api` or `OC_API`. NEVER logs value.
 * Skips slow PowerShell fallback unless `reg.exe` itself cannot be executed.
 */
async function detectWindowsOcApiKeyAsync() {
  if (process.env.oc_api && process.env.oc_api.trim()) return null;
  if (process.env.OC_API && process.env.OC_API.trim()) return null;
  if (process.platform !== 'win32') return null;

  const regTargets = [
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
    'HKCU\\Environment',
  ];

  let regBinaryMissing = true;
  const queries = await Promise.allSettled(
    regTargets.map((keyPath) =>
      execFileAsync('reg', ['query', keyPath, '/v', 'oc_api'], {
        encoding: 'utf8',
        timeout: 1200,
        windowsHide: true,
      }),
    ),
  );

  for (const outcome of queries) {
    if (outcome.status === 'fulfilled') {
      regBinaryMissing = false;
      const stdout = outcome.value && outcome.value.stdout ? String(outcome.value.stdout) : '';
      const match = stdout.match(/^\s*oc_api\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im);
      if (match && match[1] && match[1].trim()) {
        return match[1].trim();
      }
    } else {
      const err = outcome.reason;
      // Exit code 1 means reg.exe ran normally and the value simply does not exist
      if (err && err.code !== 'ENOENT') {
        regBinaryMissing = false;
      }
    }
  }

  // Only invoke PowerShell if `reg.exe` itself was unavailable (ENOENT)
  if (!regBinaryMissing) {
    return null;
  }

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "[Environment]::GetEnvironmentVariable('oc_api','Machine')",
      ],
      {
        encoding: 'utf8',
        timeout: 1800,
        windowsHide: true,
      },
    );
    const trimmed = String(stdout || '').trim();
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

/**
 * Probes a deterministic consecutive port range (`preferredPort .. preferredPort + 9`,
 * e.g. `3456..3465`) before falling back to an OS ephemeral port so mobile sync
 * bookmarks and local tunnels remain predictable across restarts.
 */
async function pickServerPort(preferredPort) {
  if (Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort < 65536) {
    const endPort = Math.min(65535, preferredPort + DETERMINISTIC_PORT_SPAN - 1);
    for (let candidate = preferredPort; candidate <= endPort; candidate += 1) {
      const bound = await tryBindPort(candidate);
      if (bound !== null) {
        return bound;
      }
    }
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

function httpPutJson(url, payload, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request(
      url,
      {
        method: 'PUT',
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
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('HTTP PUT request timed out'));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

module.exports = {
  MAX_BOOT_LOG_BYTES,
  DETERMINISTIC_PORT_SPAN,
  rotateBootLogIfNeeded,
  detectWindowsOcApiKeyAsync,
  tryBindPort,
  pickServerPort,
  httpGetJson,
  httpPutJson,
};
