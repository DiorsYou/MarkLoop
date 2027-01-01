import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SANDBOX_MAX_FILES,
  SANDBOX_MAX_TOTAL_BYTES,
  SANDBOX_RUNS_DIRNAME,
  cleanupStaleSandboxRuns,
  runCodeSandbox,
  validateSandboxFiles,
} from '../src/harness/code-sandbox.js';

describe('Ephemeral Multi-File Code Sandbox (code-sandbox.ts)', () => {
  let tmpVaultDir: string;

  beforeEach(() => {
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-sandbox-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpVaultDir, { recursive: true, force: true });
  });

  it('validateSandboxFiles rejects traversal, absolute paths, drive prefixes, backslashes, null bytes, empty, file-count, and size limits', () => {
    expect(validateSandboxFiles({}).ok).toBe(false);
    expect(validateSandboxFiles({ '../escape.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'sub/../../escape.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ '/etc/passwd': 'x' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'C:/evil.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'C:\\evil.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'a\\b.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'bad\0.py': 'print(1)' }).ok).toBe(false);
    expect(validateSandboxFiles({ 'Main.py': '1', 'main.py': '2' }).ok).toBe(false);

    const tooMany: Record<string, string> = {};
    for (let i = 0; i < SANDBOX_MAX_FILES + 1; i++) {
      tooMany[`f${i}.py`] = 'pass';
    }
    expect(validateSandboxFiles(tooMany).ok).toBe(false);

    expect(
      validateSandboxFiles({
        'huge.py': 'a'.repeat(SANDBOX_MAX_TOTAL_BYTES + 1),
      }).ok,
    ).toBe(false);

    const valid = validateSandboxFiles({
      'main.py': 'import helper\nprint(helper.add(2, 3))\n',
      'helper.py': 'def add(a, b): return a + b\n',
      'pkg/math_util.py': 'PI = 3.14\n',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.normalized).toHaveLength(3);
    }
  });

  it('rejects traversal before touching disk and leaves zero .sandbox-runs directories', async () => {
    const res = await runCodeSandbox(tmpVaultDir, {
      language: 'python',
      files: { '../settings.json': 'print("escape")' },
    });
    expect(res.ok).toBe(false);
    expect(res.runtime).toBe('validator');
    expect(res.error).toBeTruthy();
    expect(fs.existsSync(path.join(tmpVaultDir, SANDBOX_RUNS_DIRNAME))).toBe(false);
  });

  it('executes multi-file Python with stdin and multi-file JS/TS, strips secret env vars, and isolates TEMP/TMP to runDir', async () => {
    const prevOpenAi = process.env.OPENAI_API_KEY;
    const prevDeepSeek = process.env.DEEPSEEK_API_KEY;
    const prevTunnel = process.env.TUNNEL_TOKEN;
    process.env.OPENAI_API_KEY = 'sk-secret-openai-sandbox-test';
    process.env.DEEPSEEK_API_KEY = 'sk-secret-deepseek-sandbox-test';
    process.env.TUNNEL_TOKEN = 'eyJsecret-tunnel-token-test';

    try {
      // 1. Multi-file Python importing sibling + nested module + reading stdin + checking env
      const pyRes = await runCodeSandbox(tmpVaultDir, {
        language: 'python',
        files: {
          'main.py': [
            'import json, os, sys',
            'import helper',
            'from pkg.scale import triple',
            'raw = sys.stdin.read().strip()',
            'print(json.dumps({',
            '  "sum": helper.add(10, 5),',
            '  "tripled": triple(int(raw)),',
            '  "openai": os.environ.get("OPENAI_API_KEY"),',
            '  "deepseek": os.environ.get("DEEPSEEK_API_KEY"),',
            '  "tunnel": os.environ.get("TUNNEL_TOKEN"),',
            '  "temp_is_cwd": os.path.normcase(os.path.abspath(os.environ.get("TEMP", ""))) == os.path.normcase(os.path.abspath(os.getcwd())),',
            '}))',
          ].join('\n'),
          'helper.py': 'def add(a, b):\n    return a + b\n',
          'pkg/scale.py': 'def triple(x):\n    return x * 3\n',
        },
        stdin: '7\n',
      });

      expect(pyRes.ok).toBe(true);
      expect(pyRes.exitCode).toBe(0);
      expect(pyRes.timedOut).toBe(false);
      const parsedPy = JSON.parse(pyRes.stdout.trim()) as Record<string, unknown>;
      expect(parsedPy.sum).toBe(15);
      expect(parsedPy.tripled).toBe(21);
      expect(parsedPy.openai).toBeNull();
      expect(parsedPy.deepseek).toBeNull();
      expect(parsedPy.tunnel).toBeNull();
      expect(parsedPy.temp_is_cwd).toBe(true);

      // 2. Multi-file JavaScript ESM importing sibling module + checking stripped secrets
      const jsRes = await runCodeSandbox(tmpVaultDir, {
        language: 'javascript',
        files: {
          'main.mjs': [
            'import { greet } from "./util.mjs";',
            'console.log(JSON.stringify({',
            '  msg: greet("MarkLoop"),',
            '  openai: process.env.OPENAI_API_KEY ?? null,',
            '  tunnel: process.env.TUNNEL_TOKEN ?? null,',
            '}));',
          ].join('\n'),
          'util.mjs': 'export function greet(name) { return `Hello, ${name}!`; }\n',
        },
      });
      expect(jsRes.ok).toBe(true);
      expect(jsRes.exitCode).toBe(0);
      const parsedJs = JSON.parse(jsRes.stdout.trim()) as Record<string, unknown>;
      expect(parsedJs.msg).toBe('Hello, MarkLoop!');
      expect(parsedJs.openai).toBeNull();
      expect(parsedJs.tunnel).toBeNull();

      // 3. TypeScript execution via Node --experimental-strip-types (Node 22.6+/24)
      const tsRes = await runCodeSandbox(tmpVaultDir, {
        language: 'typescript',
        files: {
          'main.ts': [
            'const nums: number[] = [1, 2, 3, 4];',
            'const total: number = nums.reduce((acc: number, n: number) => acc + n, 0);',
            'console.log(`ts-sum=${total}`);',
          ].join('\n'),
        },
      });
      expect(tsRes.ok).toBe(true);
      expect(tsRes.stdout.trim()).toBe('ts-sum=10');
    } finally {
      if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenAi;
      if (prevDeepSeek === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevDeepSeek;
      if (prevTunnel === undefined) delete process.env.TUNNEL_TOKEN;
      else process.env.TUNNEL_TOKEN = prevTunnel;
    }

    // Zero leftover directories under <vaultDir>/.sandbox-runs
    const runsRoot = path.join(tmpVaultDir, SANDBOX_RUNS_DIRNAME);
    const leftovers = fs.existsSync(runsRoot) ? fs.readdirSync(runsRoot) : [];
    expect(leftovers).toEqual([]);
  });

  it('kills infinite-loop processes on timeout and cleans up ephemeral runDir with zero leftovers', async () => {
    const res = await runCodeSandbox(tmpVaultDir, {
      language: 'python',
      files: {
        'main.py': 'while True:\n    pass\n',
      },
      timeoutMs: 1000,
    });
    expect(res.ok).toBe(false);
    expect(res.timedOut).toBe(true);
    expect(res.error).toMatch(/timed out/i);

    const runsRoot = path.join(tmpVaultDir, SANDBOX_RUNS_DIRNAME);
    const leftovers = fs.existsSync(runsRoot) ? fs.readdirSync(runsRoot) : [];
    expect(leftovers).toEqual([]);
  });

  it('handles cpp cleanly (executes if g++ is available, otherwise returns actionable missing-compiler error)', async () => {
    const res = await runCodeSandbox(tmpVaultDir, {
      language: 'cpp',
      files: {
        'main.cpp': [
          '#include <iostream>',
          'int main() {',
          '  std::cout << "cpp-ok-42" << std::endl;',
          '  return 0;',
          '}',
        ].join('\n'),
      },
      timeoutMs: 5000,
    });

    if (res.ok) {
      expect(res.exitCode).toBe(0);
      expect(res.stdout.trim()).toBe('cpp-ok-42');
    } else {
      expect(res.error).toMatch(/g\+\+/i);
    }

    const runsRoot = path.join(tmpVaultDir, SANDBOX_RUNS_DIRNAME);
    const leftovers = fs.existsSync(runsRoot) ? fs.readdirSync(runsRoot) : [];
    expect(leftovers).toEqual([]);
  });

  it('cleanupStaleSandboxRuns removes stale run directories older than maxAgeMs while keeping fresh ones', () => {
    const runsRoot = path.join(tmpVaultDir, SANDBOX_RUNS_DIRNAME);
    const oldDir = path.join(runsRoot, 'run-stale-old');
    const freshDir = path.join(runsRoot, 'run-fresh-now');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(freshDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'main.py'), 'print(1)', 'utf8');
    fs.writeFileSync(path.join(freshDir, 'main.py'), 'print(2)', 'utf8');

    const oldDate = new Date(Date.now() - 20 * 60 * 1000);
    fs.utimesSync(oldDir, oldDate, oldDate);

    const removed = cleanupStaleSandboxRuns(tmpVaultDir, 10 * 60 * 1000);
    expect(removed).toBe(1);
    expect(fs.existsSync(oldDir)).toBe(false);
    expect(fs.existsSync(freshDir)).toBe(true);
  });
});
