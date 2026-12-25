import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { CustomToolDefinition, PendingToolProposal } from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';

export interface CustomToolExecutionResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  parsed?: unknown;
  error?: string;
}

const CUSTOM_TOOL_TIMEOUT_MS = 15_000;
const CUSTOM_TOOL_MAX_OUTPUT_BYTES = 96 * 1024;

const SAFETY_RULES: Array<{ pattern: RegExp; warning: string }> = [
  {
    pattern: /\b(?:subprocess|os\.system|os\.popen|os\.spawn\w*|popen2)\b/,
    warning: '包含系统命令调用（subprocess / os.system），请确认脚本来源与命令内容安全',
  },
  {
    pattern: /(?<!\.)\b(?:eval|exec|__import__|compile)\s*\(/,
    warning: '包含动态代码执行（eval / exec / __import__），请仔细审查代码逻辑',
  },
  {
    pattern: /\b(?:shutil\.rmtree|os\.remove|os\.unlink|os\.rmdir|pathlib\.Path\([^)]*\)\.unlink)\b|\.unlink\s*\(/,
    warning: '包含本地文件或目录删除操作（rmtree / remove / unlink）',
  },
  {
    pattern: /\b(?:urllib|requests|httpx|aiohttp|socket|http\.client|ftplib|smtplib)\b/,
    warning: '包含网络访问模块（urllib / requests / socket）',
  },
  {
    pattern: /\b(?:os\.environ|os\.getenv)\b/,
    warning: '脚本尝试读取环境变量（运行沙箱已自动剥离所有 API 密钥与口令）',
  },
  {
    pattern: /\bopen\s*\([^)]*,\s*['"][wa+]/,
    warning: '包含本地文件写入操作（open 写入/追加模式）',
  },
];

/**
 * Static safety analyzer for AI-proposed Python tools.
 * Surfaces human-readable warnings on the Tier-2 approval card before user consent.
 */
export function scanCustomToolCode(scriptCode: string): string[] {
  const warnings: string[] = [];
  for (const rule of SAFETY_RULES) {
    if (rule.pattern.test(scriptCode)) {
      warnings.push(rule.warning);
    }
  }
  return warnings;
}

/**
 * Builds a minimal, stripped environment for isolated custom Python tool execution.
 * Explicitly excludes ALL API keys, access tokens, and user secrets!
 */
export function buildSafeToolEnv(): NodeJS.ProcessEnv {
  const safeKeys = [
    'PATH',
    'Path',
    'SYSTEMROOT',
    'SystemRoot',
    'COMSPEC',
    'ComSpec',
    'WINDIR',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'PATHEXT',
  ];
  const env: NodeJS.ProcessEnv = {
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
  for (const key of safeKeys) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }
  return env;
}

function spawnPythonWithCap(
  cmd: string,
  args: string[],
  stdinJson: string,
  env: NodeJS.ProcessEnv,
): Promise<CustomToolExecutionResult & { spawnError?: NodeJS.ErrnoException }> {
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

    const child = spawn(cmd, args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
    }, CUSTOM_TOOL_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= CUSTOM_TOOL_MAX_OUTPUT_BYTES) {
        stdoutTruncated = true;
        return;
      }
      const remaining = CUSTOM_TOOL_MAX_OUTPUT_BYTES - stdoutBytes;
      if (chunk.byteLength > remaining) {
        stdoutChunks.push(chunk.subarray(0, remaining));
        stdoutBytes += remaining;
        stdoutTruncated = true;
      } else {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.byteLength;
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes >= CUSTOM_TOOL_MAX_OUTPUT_BYTES) {
        stderrTruncated = true;
        return;
      }
      const remaining = CUSTOM_TOOL_MAX_OUTPUT_BYTES - stderrBytes;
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
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - startedAt,
        stdout: '',
        stderr: err.message,
        error: err.message,
        spawnError: err,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let stdout = Buffer.concat(stdoutChunks, stdoutBytes).toString('utf8');
      let stderr = Buffer.concat(stderrChunks, stderrBytes).toString('utf8');
      if (stdoutTruncated) stdout += '\n...[stdout truncated at 96KB]';
      if (stderrTruncated) stderr += '\n...[stderr truncated at 96KB]';

      let parsed: unknown;
      const trimmedOut = stdout.trim();
      if (trimmedOut && !stdoutTruncated) {
        try {
          parsed = JSON.parse(trimmedOut);
        } catch {
          parsed = undefined;
        }
      }

      const ok = !timedOut && code === 0;
      resolve({
        ok,
        exitCode: code,
        timedOut,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr,
        ...(parsed !== undefined ? { parsed } : {}),
        ...(timedOut
          ? { error: `自定义工具执行超时（超过 ${CUSTOM_TOOL_TIMEOUT_MS / 1000} 秒限制）` }
          : !ok
            ? { error: stderr.trim() || `自定义工具退出码 ${String(code)}` }
            : {}),
      });
    });

    try {
      child.stdin.write(stdinJson, 'utf8');
      child.stdin.end();
    } catch {
      // Ignore EPIPE if child closed stdin early
    }
  });
}

/**
 * Executes an approved custom Python tool inside an isolated env-stripped subprocess
 * with JSON args on stdin, 15s hard timeout, and 96 KB stdout/stderr cap.
 */
export async function executeCustomTool(
  store: VaultStore,
  tool: CustomToolDefinition,
  args: Record<string, unknown> = {},
): Promise<CustomToolExecutionResult> {
  const scriptPath = store.getCustomToolScriptPath(tool.id);
  if (!fs.existsSync(scriptPath)) {
    fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
    fs.writeFileSync(scriptPath, tool.scriptCode, 'utf8');
  }

  const stdinJson = JSON.stringify(args ?? {});
  const safeEnv = buildSafeToolEnv();

  const pythonCommands: Array<{ cmd: string; prefixArgs: string[] }> =
    process.platform === 'win32'
      ? [
          { cmd: 'python', prefixArgs: [] },
          { cmd: 'py', prefixArgs: ['-3'] },
          { cmd: 'python3', prefixArgs: [] },
        ]
      : [
          { cmd: 'python3', prefixArgs: [] },
          { cmd: 'python', prefixArgs: [] },
        ];

  let lastResult: CustomToolExecutionResult | null = null;
  for (const { cmd, prefixArgs } of pythonCommands) {
    const res = await spawnPythonWithCap(cmd, [...prefixArgs, scriptPath], stdinJson, safeEnv);
    if (res.spawnError && res.spawnError.code === 'ENOENT') {
      lastResult = res;
      continue;
    }
    const { spawnError: _ignored, ...clean } = res;
    return clean;
  }

  return (
    lastResult ?? {
      ok: false,
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: 'Python 解释器不可用',
      error: 'Python 解释器不可用',
    }
  );
}

/**
 * In-memory queue of Tier-2 AI-proposed tools awaiting explicit user approval.
 */
export class PendingProposalStore {
  private readonly proposals = new Map<string, PendingToolProposal>();

  add(proposal: PendingToolProposal): PendingToolProposal {
    this.proposals.set(proposal.proposalId, proposal);
    return proposal;
  }

  get(proposalId: string): PendingToolProposal | undefined {
    return this.proposals.get(proposalId);
  }

  list(): PendingToolProposal[] {
    return Array.from(this.proposals.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  remove(proposalId: string): boolean {
    return this.proposals.delete(proposalId);
  }

  clear(): void {
    this.proposals.clear();
  }
}

export const pendingProposalStore = new PendingProposalStore();
