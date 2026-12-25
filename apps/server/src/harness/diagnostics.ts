import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type {
  DiagnosticErrorEntry,
  DiagnosticsBundle,
  HarnessTraceEvent,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_RECENT_TRACES = 40;
const BOOT_LOG_TAIL_LINES = 80;
const DIAGNOSTIC_ERROR_LIMIT = 30;

/**
 * Redacts API keys, Bearer tokens, remote access tokens, and common secret assignments
 * before any log line, error message, stack trace, or diagnostic bundle leaves the server.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return '';
  return input
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, 'Bearer ***REDACTED***')
    .replace(/\b(X-MarkLoop-Token)\s*[:=]\s*[^\s,"';}\]]+/gi, '$1: ***REDACTED***')
    .replace(/\b(sk|oc|ghp|gho|ghu|ghs|xoxb|xoxp|AIza)[-_A-Za-z0-9]{10,}\b/g, '$1-***REDACTED***')
    .replace(
      /\b(oc_api|OC_API|DEEPSEEK_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|VISION_API_KEY|TRANSCRIPTION_API_KEY|MARKLOOP_REMOTE_TOKEN|api[_-]?key|access[_-]?token|secret|password|authorization)\s*([:=])\s*["']?([^\s"',;}\]]{4,})["']?/gi,
      '$1$2***REDACTED***',
    );
}

/**
 * In-memory ring buffer of recent HarnessTraceEvents for runtime diagnostics.
 */
export class RecentTraceBuffer {
  private readonly items: HarnessTraceEvent[] = [];

  push(evt: HarnessTraceEvent): void {
    this.items.push({
      ...evt,
      summary: redactSensitiveText(evt.summary),
    });
    if (this.items.length > MAX_RECENT_TRACES) {
      this.items.splice(0, this.items.length - MAX_RECENT_TRACES);
    }
  }

  list(limit = 30): HarnessTraceEvent[] {
    const cap = Math.max(1, Math.min(MAX_RECENT_TRACES, Math.floor(limit)));
    return this.items.slice(-cap);
  }

  clear(): void {
    this.items.length = 0;
  }
}

export const recentTraceBuffer = new RecentTraceBuffer();

function resolveAppVersion(): string {
  const candidates = [
    path.resolve(__dirname, '../../package.json'),
    path.resolve(__dirname, '../../../package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const pkg = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: unknown };
      if (typeof pkg.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    } catch {
      // try next candidate
    }
  }
  return '0.1.0';
}

function readSanitizedBootLogTail(bootLogPath?: string): string[] {
  const target = (bootLogPath ?? process.env.MARKLOOP_BOOT_LOG_PATH ?? '').trim();
  if (!target || !fs.existsSync(target)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(target, 'utf8');
    const lines = raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    return lines.slice(-BOOT_LOG_TAIL_LINES).map((line) => redactSensitiveText(line));
  } catch {
    return [];
  }
}

async function readDevGitInfo(
  cwd: string,
): Promise<NonNullable<DiagnosticsBundle['gitInfo']>> {
  try {
    const { stdout: topRaw } = await execFileAsync(
      'git',
      ['rev-parse', '--show-toplevel'],
      { cwd, timeout: 2000, windowsHide: true },
    );
    const repoRoot = topRaw.trim();
    if (!repoRoot) {
      return { available: false };
    }
    const [{ stdout: branchRaw }, { stdout: statusRaw }] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: repoRoot,
        timeout: 2000,
        windowsHide: true,
      }),
      execFileAsync('git', ['status', '--porcelain'], {
        cwd: repoRoot,
        timeout: 2000,
        windowsHide: true,
      }),
    ]);
    return {
      available: true,
      branch: branchRaw.trim() || undefined,
      clean: statusRaw.trim().length === 0,
      repoRoot,
    };
  } catch {
    return { available: false };
  }
}

function sanitizeErrorEntry(entry: DiagnosticErrorEntry): DiagnosticErrorEntry {
  return {
    ...entry,
    message: redactSensitiveText(entry.message),
    ...(entry.stack ? { stack: redactSensitiveText(entry.stack) } : {}),
  };
}

/**
 * Builds a strictly read-only, secret-redacted `DiagnosticsBundle` for Settings copy/export
 * and the `inspect_app_diagnostics` Harness tool. Never mutates application files.
 */
export async function buildDiagnosticsBundle(
  store: VaultStore,
  recentTraces?: HarnessTraceEvent[],
  options?: {
    bootLogPath?: string;
    includeGit?: boolean;
    cwd?: string;
  },
): Promise<DiagnosticsBundle> {
  const bootLogTail = readSanitizedBootLogTail(options?.bootLogPath);
  const traces = (recentTraces ?? recentTraceBuffer.list(30)).slice(-30).map((t) => ({
    ...t,
    summary: redactSensitiveText(t.summary),
  }));
  const recentErrors = store
    .listDiagnosticErrors(DIAGNOSTIC_ERROR_LIMIT)
    .map(sanitizeErrorEntry);

  const includeGit = options?.includeGit !== false;
  const gitInfo = includeGit
    ? await readDevGitInfo(options?.cwd ?? process.cwd())
    : { available: false };

  return {
    generatedAt: new Date().toISOString(),
    appVersion: resolveAppVersion(),
    platform: `${process.platform}-${process.arch}`,
    nodeVersion: process.version,
    vaultDir: store.getVaultDir(),
    bootLogTail,
    recentTraces: traces,
    recentErrors,
    gitInfo,
  };
}
