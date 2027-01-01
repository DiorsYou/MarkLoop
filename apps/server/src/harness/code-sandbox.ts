import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CodeSandboxRunRequest,
  CodeSandboxRunResult,
  SandboxLanguage,
} from '@learning-os/shared';
import { buildSafeToolEnv } from './custom-tools.js';

export const SANDBOX_MAX_FILES = 24;
export const SANDBOX_MAX_TOTAL_BYTES = 256 * 1024;
export const SANDBOX_MAX_STDIN_BYTES = 64 * 1024;
export const SANDBOX_MAX_OUTPUT_BYTES = 96 * 1024;
export const SANDBOX_DEFAULT_TIMEOUT_MS = 8_000;
export const SANDBOX_MIN_TIMEOUT_MS = 1_000;
export const SANDBOX_MAX_TIMEOUT_MS = 10_000;
export const SANDBOX_MAX_CONCURRENT = 2;
export const SANDBOX_RUNS_DIRNAME = '.sandbox-runs';

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const VALID_LANGUAGES: ReadonlySet<SandboxLanguage> = new Set([
  'python',
  'javascript',
  'typescript',
  'cpp',
  'c',
]);

const DEFAULT_ENTRY_CANDIDATES: Record<SandboxLanguage, string[]> = {
  python: ['main.py', 'app.py', 'index.py'],
  javascript: ['main.js', 'main.mjs', 'index.js', 'index.mjs'],
  typescript: ['main.ts', 'main.mts', 'index.ts', 'index.mts'],
  cpp: ['main.cpp', 'main.cc', 'main.cxx'],
  c: ['main.c'],
};

const LANGUAGE_EXTENSIONS: Record<SandboxLanguage, string[]> = {
  python: ['.py'],
  javascript: ['.js', '.mjs', '.cjs'],
  typescript: ['.ts', '.mts', '.cts'],
  cpp: ['.cpp', '.cc', '.cxx'],
  c: ['.c'],
};

// Runs user Python script under strict `-I -B` isolated mode while still allowing
// sibling multi-file imports inside the ephemeral runDir.
const PYTHON_ISOLATED_BOOTSTRAP = [
  'import os, runpy, sys',
  'entry = sys.argv[1]',
  'sys.argv = [entry]',
  'cwd = os.getcwd()',
  'if cwd not in sys.path: sys.path.insert(0, cwd)',
  'entry_dir = os.path.dirname(os.path.abspath(entry))',
  'if entry_dir and entry_dir not in sys.path: sys.path.insert(0, entry_dir)',
  'runpy.run_path(entry, run_name="__main__")',
].join('\n');

// Server-wide concurrency semaphore (max 2 concurrent sandbox runs)
let activeSandboxRuns = 0;
const sandboxWaitQueue: Array<() => void> = [];

async function acquireSandboxSlot(): Promise<void> {
  if (activeSandboxRuns < SANDBOX_MAX_CONCURRENT) {
    activeSandboxRuns += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    sandboxWaitQueue.push(resolve);
  });
  activeSandboxRuns += 1;
}

function releaseSandboxSlot(): void {
  activeSandboxRuns = Math.max(0, activeSandboxRuns - 1);
  const next = sandboxWaitQueue.shift();
  if (next) next();
}

function isPathInsideDir(targetPath: string, parentDir: string): boolean {
  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedParent, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function validateRelativePosixPath(rawPath: string): { ok: true; relPath: string } | { ok: false; error: string } {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, error: 'Sandbox filename must be a non-empty string' };
  }
  if (rawPath !== rawPath.trim()) {
    return { ok: false, error: `Sandbox path cannot have leading or trailing spaces: "${rawPath}"` };
  }
  if (rawPath.length > 160) {
    return { ok: false, error: `Sandbox path exceeds 160 characters: "${rawPath.slice(0, 40)}..."` };
  }
  if (rawPath.includes('\0') || /[\x00-\x1f]/.test(rawPath)) {
    return { ok: false, error: `Sandbox path contains illegal control or null bytes: "${rawPath}"` };
  }
  if (rawPath.includes('\\')) {
    return { ok: false, error: `Sandbox path must use forward slashes (no backslashes): "${rawPath}"` };
  }
  if (rawPath.startsWith('/') || rawPath.endsWith('/') || rawPath.includes('//')) {
    return { ok: false, error: `Sandbox path must be a normalized relative POSIX path: "${rawPath}"` };
  }
  if (/^[a-zA-Z]:/.test(rawPath)) {
    return { ok: false, error: `Sandbox path cannot contain Windows drive prefixes: "${rawPath}"` };
  }

  const segments = rawPath.split('/');
  if (segments.length > 8) {
    return { ok: false, error: `Sandbox path nesting exceeds 8 levels: "${rawPath}"` };
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { ok: false, error: `Sandbox path traversal segment is forbidden: "${rawPath}"` };
    }
    if (!SAFE_SEGMENT_RE.test(seg)) {
      return { ok: false, error: `Sandbox path contains unsupported characters: "${rawPath}"` };
    }
  }

  return { ok: true, relPath: rawPath };
}

export function validateSandboxFiles(
  files: Record<string, string>,
): { ok: true; normalized: Array<{ relPath: string; content: string }> } | { ok: false; error: string } {
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    return { ok: false, error: 'files must be a non-empty object mapping relative paths to source code' };
  }

  const entries = Object.entries(files);
  if (entries.length === 0) {
    return { ok: false, error: 'At least 1 source file is required' };
  }
  if (entries.length > SANDBOX_MAX_FILES) {
    return { ok: false, error: `Too many files (${entries.length}); maximum allowed is ${SANDBOX_MAX_FILES}` };
  }

  let totalBytes = 0;
  const seenLower = new Set<string>();
  const normalized: Array<{ relPath: string; content: string }> = [];

  for (const [rawPath, content] of entries) {
    const pathCheck = validateRelativePosixPath(rawPath);
    if (!pathCheck.ok) return pathCheck;

    const lowerKey = pathCheck.relPath.toLowerCase();
    if (seenLower.has(lowerKey)) {
      return { ok: false, error: `Duplicate case-insensitive sandbox file path: "${pathCheck.relPath}"` };
    }
    seenLower.add(lowerKey);

    if (typeof content !== 'string') {
      return { ok: false, error: `File content must be a string for "${pathCheck.relPath}"` };
    }
    totalBytes += Buffer.byteLength(content, 'utf8');
    if (totalBytes > SANDBOX_MAX_TOTAL_BYTES) {
      return {
        ok: false,
        error: `Total source size exceeds ${Math.round(SANDBOX_MAX_TOTAL_BYTES / 1024)} KB limit`,
      };
    }

    normalized.push({ relPath: pathCheck.relPath, content });
  }

  return { ok: true, normalized };
}

function resolveEntryFile(
  language: SandboxLanguage,
  normalized: Array<{ relPath: string; content: string }>,
  requestedEntry?: string,
): { ok: true; entry: string } | { ok: false; error: string } {
  if (requestedEntry !== undefined && requestedEntry.trim().length > 0) {
    const check = validateRelativePosixPath(requestedEntry.trim());
    if (!check.ok) return check;
    const found = normalized.find((f) => f.relPath === check.relPath);
    if (!found) {
      return { ok: false, error: `Entry file "${check.relPath}" was not found in files` };
    }
    return { ok: true, entry: found.relPath };
  }

  for (const candidate of DEFAULT_ENTRY_CANDIDATES[language]) {
    const exact = normalized.find((f) => f.relPath === candidate);
    if (exact) return { ok: true, entry: exact.relPath };
  }

  const exts = LANGUAGE_EXTENSIONS[language];
  const byExt = normalized.find((f) => exts.some((ext) => f.relPath.toLowerCase().endsWith(ext)));
  if (byExt) return { ok: true, entry: byExt.relPath };

  return { ok: true, entry: normalized[0].relPath };
}

function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      });
      return;
    } catch {
      // fall through to child.kill
    }
  } else if (pid) {
    try {
      process.kill(-pid, 'SIGKILL');
      return;
    } catch {
      // fall through to child.kill
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

interface SpawnCapturedResult {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  spawnError?: NodeJS.ErrnoException;
}

function spawnCaptured(
  cmd: string,
  args: string[],
  opts: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdin?: string;
    timeoutMs: number;
  },
): Promise<SpawnCapturedResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let forceFinishTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (code: number | null, spawnError?: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (forceFinishTimer) clearTimeout(forceFinishTimer);

      let stdout = Buffer.concat(stdoutChunks, stdoutBytes).toString('utf8');
      let stderr = Buffer.concat(stderrChunks, stderrBytes).toString('utf8');
      if (stdoutTruncated) stdout += '\n...[stdout truncated at 96KB]';
      if (stderrTruncated) stderr += '\n...[stderr truncated at 96KB]';

      resolve({
        exitCode: code,
        timedOut,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr,
        ...(spawnError ? { spawnError } : {}),
      });
    };

    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      forceFinishTimer = setTimeout(() => {
        finish(null);
      }, 2500);
    }, opts.timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= SANDBOX_MAX_OUTPUT_BYTES) {
        stdoutTruncated = true;
        return;
      }
      const remaining = SANDBOX_MAX_OUTPUT_BYTES - stdoutBytes;
      if (chunk.byteLength > remaining) {
        stdoutChunks.push(chunk.subarray(0, remaining));
        stdoutBytes += remaining;
        stdoutTruncated = true;
      } else {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.byteLength;
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes >= SANDBOX_MAX_OUTPUT_BYTES) {
        stderrTruncated = true;
        return;
      }
      const remaining = SANDBOX_MAX_OUTPUT_BYTES - stderrBytes;
      if (chunk.byteLength > remaining) {
        stderrChunks.push(chunk.subarray(0, remaining));
        stderrBytes += remaining;
        stderrTruncated = true;
      } else {
        stderrChunks.push(chunk);
        stderrBytes += chunk.byteLength;
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      finish(null, err);
    });

    child.on('close', (code) => {
      finish(code);
    });

    try {
      if (opts.stdin !== undefined && opts.stdin.length > 0) {
        child.stdin?.write(opts.stdin, 'utf8');
      }
      child.stdin?.end();
    } catch {
      // Ignore EPIPE when child closes stdin immediately
    }
  });
}

async function removeDirWithRetry(dirPath: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      if (!fs.existsSync(dirPath)) return;
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {
    // Fail-soft on locked handle; startup cleanupStaleSandboxRuns will sweep it.
  }
}

export function cleanupStaleSandboxRuns(vaultDir: string, maxAgeMs = 10 * 60 * 1000): number {
  const runsRoot = path.join(path.resolve(vaultDir), SANDBOX_RUNS_DIRNAME);
  if (!fs.existsSync(runsRoot)) return 0;

  let removed = 0;
  const now = Date.now();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(runsRoot, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const entry of entries) {
    const target = path.join(runsRoot, entry.name);
    if (!isPathInsideDir(target, runsRoot)) continue;
    try {
      const stat = fs.lstatSync(target);
      if (maxAgeMs <= 0 || now - stat.mtimeMs >= maxAgeMs) {
        fs.rmSync(target, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // Skip entries we cannot inspect/remove
    }
  }
  return removed;
}

function clampTimeout(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return SANDBOX_DEFAULT_TIMEOUT_MS;
  return Math.min(SANDBOX_MAX_TIMEOUT_MS, Math.max(SANDBOX_MIN_TIMEOUT_MS, Math.round(raw)));
}

export async function runCodeSandbox(
  vaultDir: string,
  req: CodeSandboxRunRequest,
): Promise<CodeSandboxRunResult> {
  const language = req?.language;
  if (!VALID_LANGUAGES.has(language)) {
    return {
      ok: false,
      language: 'python',
      runtime: 'validator',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: '',
      error: `Unsupported sandbox language: "${String(language)}"`,
    };
  }

  const filesCheck = validateSandboxFiles(req.files);
  if (!filesCheck.ok) {
    return {
      ok: false,
      language,
      runtime: 'validator',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: '',
      error: filesCheck.error,
    };
  }

  const entryCheck = resolveEntryFile(language, filesCheck.normalized, req.entry);
  if (!entryCheck.ok) {
    return {
      ok: false,
      language,
      runtime: 'validator',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: '',
      error: entryCheck.error,
    };
  }

  if (req.stdin !== undefined) {
    if (typeof req.stdin !== 'string') {
      return {
        ok: false,
        language,
        runtime: 'validator',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: 'stdin must be a string',
      };
    }
    if (Buffer.byteLength(req.stdin, 'utf8') > SANDBOX_MAX_STDIN_BYTES) {
      return {
        ok: false,
        language,
        runtime: 'validator',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: `stdin exceeds ${Math.round(SANDBOX_MAX_STDIN_BYTES / 1024)} KB limit`,
      };
    }
  }

  const timeoutMs = clampTimeout(req.timeoutMs);
  const runsRoot = path.join(path.resolve(vaultDir), SANDBOX_RUNS_DIRNAME);
  const runId = `run-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const runDir = path.join(runsRoot, runId);

  await acquireSandboxSlot();
  const overallStartedAt = Date.now();
  try {
    fs.mkdirSync(runDir, { recursive: true });
    for (const file of filesCheck.normalized) {
      const absTarget = path.join(runDir, file.relPath);
      if (!isPathInsideDir(absTarget, runDir)) {
        return {
          ok: false,
          language,
          runtime: 'validator',
          exitCode: null,
          timedOut: false,
          durationMs: Date.now() - overallStartedAt,
          stdout: '',
          stderr: '',
          error: `Rejected path escaping sandbox root: "${file.relPath}"`,
        };
      }
      fs.mkdirSync(path.dirname(absTarget), { recursive: true });
      fs.writeFileSync(absTarget, file.content, 'utf8');
    }

    const baseEnv = buildSafeToolEnv();
    const safeEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      TEMP: runDir,
      TMP: runDir,
      TMPDIR: runDir,
      PYTHONDONTWRITEBYTECODE: '1',
    };

    if (language === 'python') {
      const pythonCandidates: Array<{ cmd: string; args: string[]; label: string }> =
        process.platform === 'win32'
          ? [
              { cmd: 'python', args: ['-I', '-B', '-c', PYTHON_ISOLATED_BOOTSTRAP, entryCheck.entry], label: 'python' },
              { cmd: 'py', args: ['-3', '-I', '-B', '-c', PYTHON_ISOLATED_BOOTSTRAP, entryCheck.entry], label: 'py -3' },
              { cmd: 'python3', args: ['-I', '-B', '-c', PYTHON_ISOLATED_BOOTSTRAP, entryCheck.entry], label: 'python3' },
            ]
          : [
              { cmd: 'python3', args: ['-I', '-B', '-c', PYTHON_ISOLATED_BOOTSTRAP, entryCheck.entry], label: 'python3' },
              { cmd: 'python', args: ['-I', '-B', '-c', PYTHON_ISOLATED_BOOTSTRAP, entryCheck.entry], label: 'python' },
            ];

      for (const candidate of pythonCandidates) {
        const res = await spawnCaptured(candidate.cmd, candidate.args, {
          cwd: runDir,
          env: safeEnv,
          stdin: req.stdin,
          timeoutMs,
        });
        if (res.spawnError && res.spawnError.code === 'ENOENT') {
          continue;
        }
        const ok = !res.timedOut && res.exitCode === 0;
        return {
          ok,
          language,
          runtime: candidate.label,
          exitCode: res.exitCode,
          timedOut: res.timedOut,
          durationMs: res.durationMs,
          stdout: res.stdout,
          stderr: res.stderr,
          ...(res.timedOut
            ? { error: `Execution timed out after ${timeoutMs}ms` }
            : !ok
              ? { error: res.stderr.trim() || res.spawnError?.message || `Exited with code ${String(res.exitCode)}` }
              : {}),
        };
      }

      return {
        ok: false,
        language,
        runtime: 'python',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - overallStartedAt,
        stdout: '',
        stderr: '',
        error: 'Python 3 runtime not found in PATH (install Python 3 to run Python code labs).',
      };
    }

    if (language === 'javascript' || language === 'typescript') {
      const nodeArgs =
        language === 'typescript'
          ? ['--experimental-strip-types', entryCheck.entry]
          : [entryCheck.entry];

      const nodeCandidates: Array<{ cmd: string; env: NodeJS.ProcessEnv; label: string }> = [
        { cmd: 'node', env: safeEnv, label: `node ${process.version}` },
        {
          cmd: process.execPath,
          env: { ...safeEnv, ELECTRON_RUN_AS_NODE: '1' },
          label: `node ${process.version}`,
        },
      ];

      for (const candidate of nodeCandidates) {
        const res = await spawnCaptured(candidate.cmd, nodeArgs, {
          cwd: runDir,
          env: candidate.env,
          stdin: req.stdin,
          timeoutMs,
        });
        if (res.spawnError && res.spawnError.code === 'ENOENT') {
          continue;
        }
        if (
          language === 'typescript' &&
          !res.timedOut &&
          res.exitCode !== 0 &&
          /bad option.*--experimental-strip-types/i.test(res.stderr)
        ) {
          return {
            ok: false,
            language,
            runtime: candidate.label,
            exitCode: res.exitCode,
            timedOut: false,
            durationMs: res.durationMs,
            stdout: res.stdout,
            stderr: res.stderr,
            error: 'Current Node.js runtime does not support --experimental-strip-types (Node 22.6+ required for TypeScript).',
          };
        }
        const ok = !res.timedOut && res.exitCode === 0;
        return {
          ok,
          language,
          runtime: candidate.label,
          exitCode: res.exitCode,
          timedOut: res.timedOut,
          durationMs: res.durationMs,
          stdout: res.stdout,
          stderr: res.stderr,
          ...(res.timedOut
            ? { error: `Execution timed out after ${timeoutMs}ms` }
            : !ok
              ? { error: res.stderr.trim() || res.spawnError?.message || `Exited with code ${String(res.exitCode)}` }
              : {}),
        };
      }

      return {
        ok: false,
        language,
        runtime: 'node',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - overallStartedAt,
        stdout: '',
        stderr: '',
        error: 'Node.js runtime not found in PATH.',
      };
    }

    // C++ / C compile-then-execute inside runDir
    const isCpp = language === 'cpp';
    const compilerCmd = isCpp ? 'g++' : 'gcc';
    const stdFlag = isCpp ? '-std=c++17' : '-std=c11';
    const srcExts = LANGUAGE_EXTENSIONS[language];
    const sourceFiles = filesCheck.normalized
      .map((f) => f.relPath)
      .filter((rel) => srcExts.some((ext) => rel.toLowerCase().endsWith(ext)));
    if (!sourceFiles.includes(entryCheck.entry)) {
      sourceFiles.unshift(entryCheck.entry);
    }

    const binName = process.platform === 'win32' ? '__sandbox_out.exe' : '__sandbox_out';
    const binPath = path.join(runDir, binName);
    const compileArgs = [stdFlag, '-O2', '-I.', ...sourceFiles, '-o', binPath];
    const compileRes = await spawnCaptured(compilerCmd, compileArgs, {
      cwd: runDir,
      env: safeEnv,
      timeoutMs: 8_000,
    });

    if (compileRes.spawnError && compileRes.spawnError.code === 'ENOENT') {
      return {
        ok: false,
        language,
        runtime: compilerCmd,
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - overallStartedAt,
        stdout: '',
        stderr: '',
        error: isCpp
          ? 'g++ compiler not found in PATH (install MinGW-w64 / GCC to run C++ code labs).'
          : 'gcc compiler not found in PATH (install MinGW-w64 / GCC to run C code labs).',
      };
    }

    if (compileRes.timedOut || compileRes.exitCode !== 0) {
      return {
        ok: false,
        language,
        runtime: compilerCmd,
        exitCode: compileRes.exitCode,
        timedOut: compileRes.timedOut,
        durationMs: Date.now() - overallStartedAt,
        stdout: compileRes.stdout,
        stderr: compileRes.stderr,
        error: compileRes.timedOut
          ? `Compilation timed out after 8000ms`
          : compileRes.stderr.trim() || `Compilation failed with code ${String(compileRes.exitCode)}`,
      };
    }

    const execRes = await spawnCaptured(binPath, [], {
      cwd: runDir,
      env: safeEnv,
      stdin: req.stdin,
      timeoutMs,
    });
    const ok = !execRes.timedOut && execRes.exitCode === 0;
    return {
      ok,
      language,
      runtime: compilerCmd,
      exitCode: execRes.exitCode,
      timedOut: execRes.timedOut,
      durationMs: Date.now() - overallStartedAt,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      ...(execRes.timedOut
        ? { error: `Execution timed out after ${timeoutMs}ms` }
        : !ok
          ? { error: execRes.stderr.trim() || execRes.spawnError?.message || `Exited with code ${String(execRes.exitCode)}` }
          : {}),
    };
  } finally {
    await removeDirWithRetry(runDir);
    releaseSandboxSlot();
  }
}
