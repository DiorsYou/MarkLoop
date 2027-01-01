# Self-Evolving Micro-Plugin Substrate & Code-Lab Implementation Plan

> **For agentic workers:** Execute via our active `/swarm` (non-overlapping file boundaries across `vault-backend`, `frontend-workbench`, `frontend-os`, `verifier`, and `desktop-electron`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade MarkLoop's universal micro-plugin substrate (`LearningBridge.runCode`, `LearningBridge.callTool`, ephemeral multi-file `code-sandbox`, high-freedom direct plugin/tool installation, and `/codelab` built-in skill) so the internal AI can author, test-run, and iterate `code-lab` and any future interactive micro-plugin autonomously.

**Architecture:** Add a strictly isolated, env-stripped multi-file execution engine (`code-sandbox.ts`) under `<vaultDir>/.sandbox-runs/<runId>` exposed via `POST /api/sandbox/run`, direct approved-tool execution via `POST /api/custom-tools/:id/run`, an AI tool `run_code_sandbox`, high-freedom direct-install support on `propose_custom_tool`/`update_custom_tool` when `permissionGateEnabled === false` (default `false`), and promise-based RPC methods (`LearningBridge.runCode` & `LearningBridge.callTool`) in `InteractiveHtmlSandbox.tsx` with automatic `widgetTelemetry.lastRun` sync and a standalone browser Web Worker JS fallback.

**Tech Stack:** TypeScript, Hono, Zod, Node `child_process`, React 19, Zustand, Vitest, Electron 35.

**Spec:** [2027-01-01-self-evolving-plugin-sandbox-design.md](file:///d:/code/learning-os/docs/superpowers/specs/2027-01-01-self-evolving-plugin-sandbox-design.md)

## Global Constraints

- **Zero C-drive temp writes:** Ephemeral sandbox directories live strictly under `<vaultDir>/.sandbox-runs/<runId>` (and QA/smoke temp dirs strictly under D-drive `d:\code\learning-os\.tmp-qa` / `apps/desktop/.smoke-tmp`).
- **Zero secret leakage:** Every sandbox and custom-tool subprocess uses `buildSafeToolEnv()` — zero `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `TUNNEL_TOKEN`, or vault secrets; `TEMP`/`TMP` pointed at the run directory.
- **Strict bounds:** Max 24 files, max `256 * 1024` bytes total UTF-8 source, max `64 * 1024` bytes `stdin`, `timeoutMs` clamped `1_000..10_000` (default `8_000`), `96 * 1024` bytes stdout/stderr cap, max 2 concurrent server-wide sandbox runs, widget RPC rate-limited to max 1 in-flight + max 4 calls / 10s.
- **No external CDN / no Monaco bloat:** All plugins remain 100% offline single-file HTML+CSS+JS; zero new heavy editor npm dependencies.
- **Bilingual parity:** 100% key and placeholder parity across `os.{zh-CN,en}.ts` and `workbench.{zh-CN,en}.ts`, zero stray CJK in English.

## Review Focus

1. **Path traversal & malicious virtual filenames** (`../settings.json`, `C:\evil.py`, `/etc/passwd`, null bytes, Windows backslashes) -> `runCodeSandbox` MUST reject with `{ ok: false, error }` BEFORE creating any file on disk (pinned in Task 1).
2. **Runaway infinite loop & child process tree leak on Windows** (`while True:` or spawning grandchild process) -> `runCodeSandbox` MUST kill the entire process tree on timeout (`taskkill /PID /T /F` on win32), return `{ ok: false, timedOut: true }`, and delete `<runDir>` in `finally` with zero leftover files (pinned in Task 1).
3. **Unapproved or disabled custom tool invocation** (`POST /api/custom-tools/:id/run` called with disabled or nonexistent tool) -> MUST return HTTP `403`/`404` and NEVER execute (pinned in Task 2).
4. **High-freedom vs strict-review mode boundary** -> `permissionGateEnabled: false` (new default) auto-installs `propose_custom_tool` / `update_custom_tool` directly and makes the tool immediately callable via `LearningBridge.callTool`, while `permissionGateEnabled: true` preserves the Tier-2 `awaiting_user_approval` gate without writing to disk (pinned in Task 2).
5. **Cross-card RPC race & rate-limit flood** (widget spamming `LearningBridge.runCode` in a loop or switching cards while a run is in-flight) -> `InteractiveHtmlSandbox` MUST enforce max 1 in-flight + 4 runs / 10s per card and discard stale responses if `card.id` or iframe instance changed (pinned in Task 4).

---

### Task 1: Shared Types, Ephemeral Multi-File Sandbox Engine & Vault Default

**Files:**
- Modify: `packages/shared/src/index.ts`
- Create: `apps/server/src/harness/code-sandbox.ts`
- Modify: `apps/server/src/vault/store.ts`
- Test: `apps/server/test/code-sandbox.test.ts` (new), `apps/server/test/vault.test.ts`

**Interfaces:**
- Consumes: `buildSafeToolEnv` from `apps/server/src/harness/custom-tools.ts`.
- Produces:
  - `@learning-os/shared`: `SandboxLanguage`, `CodeSandboxRunRequest`, `CodeSandboxRunResult`, `CustomToolRunResult` (matching `CustomToolExecutionResult` shape), `WorkspaceStatePatch` (`'custom_tools_updated'` if not already present — verify existing patch kinds!).
  - `apps/server/src/harness/code-sandbox.ts`:
    - `export function validateSandboxFiles(files: Record<string, string>): { ok: true; normalized: Array<{ relPath: string; content: string }> } | { ok: false; error: string }`
    - `export function cleanupStaleSandboxRuns(vaultDir: string, maxAgeMs?: number): number`
    - `export async function runCodeSandbox(vaultDir: string, req: CodeSandboxRunRequest): Promise<CodeSandboxRunResult>`

- [ ] **Step 1: Add shared sandbox & custom-tool-run types in `packages/shared/src/index.ts` and build `@learning-os/shared`**
  - Export `SandboxLanguage = 'python' | 'javascript' | 'typescript' | 'cpp' | 'c'`, `CodeSandboxRunRequest`, `CodeSandboxRunResult`, and `CustomToolRunResult`.
  - Run: `npm run build -w @learning-os/shared` -> Expected: exit `0`.
- [ ] **Step 2: Write failing tests in `apps/server/test/code-sandbox.test.ts`**
  - Test `validateSandboxFiles` rejects `../escape.py`, `/abs.py`, `C:/abs.py`, `a\b.py`, `bad\0.py`, empty map, > 24 files, and > 256 KB total.
  - Test `runCodeSandbox` executes multi-file Python (`main.py` importing `helper.py` + reading `stdin`), multi-file JS (`main.mjs` importing `./util.mjs`), verifies secret env var (`process.env.OPENAI_API_KEY = 'sk-secret-test'`) is absent in child output, verifies timeout (`timeoutMs: 1000` on `while True: pass`) returns `timedOut: true` and cleans up `<vaultDir>/.sandbox-runs` completely (`0` leftover dirs), and tests `cpp` if `g++` is present (graceful error if unavailable).
  - Run: `npx vitest run apps/server/test/code-sandbox.test.ts` -> Expected: FAIL (module not found).
- [ ] **Step 3: Implement `apps/server/src/harness/code-sandbox.ts` and update `permissionGateEnabled` default to `false` in `apps/server/src/vault/store.ts`**
  - Implement strict path validation, `<vaultDir>/.sandbox-runs/<runId>` ephemeral workspace, `buildSafeToolEnv()` with `TEMP`/`TMP` pointed at `runDir`, server-wide semaphore (max 2 concurrent runs), `python -I -B`, `node`, `node --experimental-strip-types`, `g++ -std=c++17 -O2` / `gcc -std=c11 -O2`, process-tree kill on timeout (`taskkill /PID /T /F` on win32), 96 KB stdout/stderr cap, `finally` recursive cleanup, and `cleanupStaleSandboxRuns`.
  - Update `store.ts` default `permissionGateEnabled: false` and update `apps/server/test/vault.test.ts:320` to assert `false`.
- [ ] **Step 4: Run tests to verify pass**
  - Run: `npx vitest run apps/server/test/code-sandbox.test.ts apps/server/test/vault.test.ts` -> Expected: PASS.

---

### Task 2: REST Endpoints, `run_code_sandbox` AI Tool, High-Freedom Auto-Install & `/codelab` Skill

**Files:**
- Modify: `apps/server/src/index.ts`
- Modify: `apps/server/src/harness/tools.ts`
- Modify: `apps/server/src/harness/skills.ts`
- Test: `apps/server/test/harness.test.ts`

**Interfaces:**
- Consumes: `runCodeSandbox`, `cleanupStaleSandboxRuns` from `apps/server/src/harness/code-sandbox.ts`; `executeCustomTool`, `scanCustomToolCode` from `apps/server/src/harness/custom-tools.ts`; shared types from `@learning-os/shared`.
- Produces:
  - `POST /api/sandbox/run` -> `CodeSandboxRunResult` (Zod-validated, remote-auth protected).
  - `POST /api/custom-tools/:id/run` -> `CustomToolRunResult` (matches by `id` or exact `name`, requires `tool.enabled === true`, returns `404`/`403` otherwise, remote-auth protected).
  - AI tool `run_code_sandbox` (tier 0/sandboxed, zero approval interruption, available in agent & OS harness).
  - Direct auto-install in `propose_custom_tool` & `update_custom_tool` when `!ctx.settings.permissionGateEnabled` (saves & enables tool immediately, emits `tool_result` + `custom_tools_updated` state patch, optionally runs `sampleArgs`, returns `{ ok: true, status: 'installed_directly', toolId, name, safetyWarnings, sampleExecution? }`), while preserving `awaiting_user_approval` when `ctx.settings.permissionGateEnabled === true`.
  - Built-in `/codelab` skill (`zh-CN` & `en`) + updated `MARKLOOP_INTERACTIVE_LAB_SPEC` / `_EN` documenting `LearningBridge.runCode` & `LearningBridge.callTool`.

- [ ] **Step 1: Write failing tests in `apps/server/test/harness.test.ts`**
  - Update existing Wave-1 `update_custom_tool` strict-approval test (`harness.test.ts:4823`) to pass `{ ...store.getSettings(), permissionGateEnabled: true }` explicitly so strict Tier-2 mode remains pinned.
  - Add new test covering:
    1. `POST /api/sandbox/run` executing Python & rejecting path traversal (`400`/`ok: false`).
    2. `POST /api/custom-tools/:id/run` rejecting disabled/missing tools (`403`/`404`) and executing an enabled tool by name or id.
    3. `propose_custom_tool` & `update_custom_tool` with `permissionGateEnabled: false` installing directly (`status: 'installed_directly'`), immediately runnable via `POST /api/custom-tools/:id/run`.
    4. `run_code_sandbox` AI tool returning `ok: true`, `stdout`, `exitCode: 0`, and `/codelab` present in `listSkills('zh-CN')` and `listSkills('en')`.
- [ ] **Step 2: Implement REST endpoints (`index.ts`), `run_code_sandbox` & direct-install branch (`tools.ts`), and `/codelab` skill + Bridge spec (`skills.ts`)**
  - Call `cleanupStaleSandboxRuns(activeStore.getVaultDir())` on server boot.
  - Ensure `propose_custom_tool` & `update_custom_tool` descriptions clearly inform the AI that when high-freedom mode is active, newly created tools install immediately and can be paired right away with `LearningBridge.callTool(...)`.
- [ ] **Step 3: Run full server typecheck & test suite**
  - Run: `npm run typecheck -w @learning-os/server; npx vitest run apps/server/test/code-sandbox.test.ts apps/server/test/vault.test.ts apps/server/test/harness.test.ts apps/server/test/shared-and-selective-sync.test.ts` -> Expected: ALL PASS.

---

### Task 3: Web API / Runtime Drivers & Standalone JS Web Worker Fallback

**Files:**
- Modify: `apps/web/src/runtime/types.ts`
- Modify: `apps/web/src/runtime/serverDriver.ts`
- Modify: `apps/web/src/runtime/localDriver.ts`
- Modify: `apps/web/src/lib/api.ts`

**Interfaces:**
- Consumes: `CodeSandboxRunRequest`, `CodeSandboxRunResult`, `CustomToolRunResult` from `@learning-os/shared`.
- Produces:
  - `WorkspaceDriver.runCodeSandbox(req: CodeSandboxRunRequest): Promise<CodeSandboxRunResult>`
  - `WorkspaceDriver.runCustomTool(nameOrId: string, args?: Record<string, unknown>): Promise<CustomToolRunResult>`
  - Exported `api.runCodeSandbox` and `api.runCustomTool` in `apps/web/src/lib/api.ts`.

- [ ] **Step 1: Add methods to `WorkspaceDriver` (`runtime/types.ts`) and wire `serverDriver.ts` + `api.ts`**
  - `serverDriver.ts` calls `POST /api/sandbox/run` and `POST /api/custom-tools/${encodeURIComponent(nameOrId)}/run` via existing `requestJson`.
  - Update `localDriver.ts` default `permissionGateEnabled: false` to match server default.
- [ ] **Step 2: Implement isolated Blob Web Worker JS runner in `localDriver.ts`**
  - For `language === 'javascript'` in pure offline standalone mode: execute entry file inside a short-lived Blob `Worker` (capturing `console.log`/`warn`/`error`, hard `5_000ms` terminate timeout, revoking Blob URL in `finally`, zero DOM/`localStorage` access).
  - For `python` / `typescript` / `cpp` / `c` or `runCustomTool` in standalone mode: return clean `{ ok: false, error }` explaining that PC server / Cloudflare Tunnel connection is required.
- [ ] **Step 3: Verify web typecheck**
  - Run: `npm run typecheck -w @learning-os/web` -> Expected: exit `0`.

---

### Task 4: `LearningBridge` Async RPC (`runCode` & `callTool`), Telemetry & Settings Copy

**Files:**
- Modify: `apps/web/src/components/workbench/InteractiveHtmlSandbox.tsx`
- Modify: `apps/web/src/components/modals/SettingsModal.tsx`
- Modify: `apps/web/src/locales/os.zh-CN.ts`
- Modify: `apps/web/src/locales/os.en.ts`
- Modify: `apps/web/src/locales/workbench.zh-CN.ts`
- Modify: `apps/web/src/locales/workbench.en.ts`

**Interfaces:**
- Consumes: `api.runCodeSandbox`, `api.runCustomTool` from `apps/web/src/lib/api.ts`; `useOSStore.getState().setWidgetTelemetry`.
- Produces:
  - Injected `window.LearningBridge.runCode(req)` -> `Promise<CodeSandboxRunResult>` and `window.LearningBridge.callTool(nameOrId, args?)` -> `Promise<CustomToolRunResult>` inside `InteractiveHtmlSandbox.tsx`.
  - Automatic compact `lastRun` telemetry injection (`{ language, ok, exitCode, durationMs, stdoutTail, stderrTail, at }`, truncated <= 400 chars) merged into `widgetTelemetry` so right-pane AI sees fresh outputs/errors automatically.
  - Clear Settings copy for `permissionGateEnabled` explaining high-freedom default (OFF = AI-created custom tools & micro-plugins install directly; ON = require Tier-2 code review before saving Python tools).

- [ ] **Step 1: Implement `LEARNING_WIDGET_RPC_REQUEST` / `LEARNING_WIDGET_RPC_RESPONSE` in `InteractiveHtmlSandbox.tsx`**
  - Add per-card in-flight lock (`max 1`) + sliding-window rate limiter (`max 4 / 10_000ms`), strict `reqId` correlation, source window + `card.id` stale-response guard, and 15s client fallback timeout so widget promises never hang.
  - Merge compact `lastRun` summary into `setWidgetTelemetry(card.id, ...)` without clobbering existing widget `reportState` fields.
- [ ] **Step 2: Clarify `permissionGateEnabled` toggle copy in `SettingsModal.tsx` & all 4 locale files (`os.{zh-CN,en}.ts`, `workbench.{zh-CN,en}.ts`)**
  - Ensure default `SettingsModal` state reads `settings?.permissionGateEnabled ?? false`.
  - Keep 100% key and placeholder parity across `zh-CN` & `en`, zero stray CJK in English.
- [ ] **Step 3: Verify web typecheck & build**
  - Run: `npm run typecheck -w @learning-os/web; npm run build -w @learning-os/web` -> Expected: exit `0`.

---

### Task 5: End-to-End Verification, Local Commit & Desktop Package

**Files:**
- Verify only (zero leftover temp files; strictly D-drive `d:\code\learning-os\.tmp-qa` and `apps/desktop/.smoke-tmp`).

- [ ] **Step 1: Full workspace gates**
  - Run `npm run typecheck`, `npm test`, `npm run build`, and full i18n parity audit.
- [ ] **Step 2: Live Headless Edge CDP QA**
  - Boot freshly built server + web against D-drive `.tmp-qa` vault; create a multi-file `interactive-html` Code Lab plugin card using `LearningBridge.runCode` (Python + JS) & `LearningBridge.callTool` (AI-created direct-installed Python tool); click Run inside iframe -> verify real `stdout` + `exitCode: 0` with zero LLM call, verify `widgetTelemetry.lastRun` populated, verify `dispatch_widget_command` live-updates a file, verify `0px` overflow at `1440×900` & `390×844` and `0` console/page/HTTP errors.
- [ ] **Step 3: Commit cleanly locally on `main` (NO push) & pack/upgrade `D:\MarkLoop\圈圈划划.exe`**
  - Commit spec + plan + implementation cleanly on `main`.
  - Run `npm run desktop:pack` + hardened zero-flag D-drive `smoke-desktop.mjs`; check `USER_PROCS_BEFORE` (never force-kill running user app; overwrite `D:\MarkLoop` only if `0`).
