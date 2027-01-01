# Design: DSH-Style Self-Evolving Micro-Plugin Substrate & Code-Lab Capability

Date: 2027-01-01
Status: Approved (incorporating user's high-freedom direct-install policy)

## 1. Intent & Why

MarkLoop already lets its internal AI author offline `interactive-html` widgets (`LearningBridge` + host-bridged `localStorage`), propose local Python `custom_tools` (Tier-2 user-approved), and persist reusable `skills`. However, interactive plugins currently hit a hard ceiling:

1. A widget's "Run" button cannot execute real Python / Node / TypeScript / C++ code or user-approved local `custom_tools` directly — it can only send a chat prompt to the AI, burning LLM tokens and adding multi-second latency on every click.
2. The AI Agent has no built-in ephemeral multi-file code runner to self-verify code experiments (red → green test loop) before or while teaching.

Instead of hardcoding a single monolithic `code-lab` React renderer, this design upgrades MarkLoop's **universal micro-plugin substrate** (DSH-style) so the internal AI can invent, execute, debug, and evolve **any** interactive learning plugin — starting with `code-lab`, and naturally extending to SQL labs, algorithm judges, benchmark runners, or custom local-tool frontends — without changing MarkLoop's host source code again.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Universal Plugin Execution Bridge**: Add two promise-based RPC methods to `window.LearningBridge` inside `InteractiveHtmlSandbox`:
  - `LearningBridge.runCode({ language, files, entry?, stdin?, timeoutMs? })` — runs multi-file code inside an isolated, ephemeral host sandbox with **zero LLM token cost**.
  - `LearningBridge.callTool(nameOrId, args?)` — invokes any **already user-approved & enabled** local `custom_tool` directly from widget UI at **zero LLM token cost**.
- **Controlled Ephemeral Sandbox (`code-sandbox.ts`)**:
  - Supports `python`, `javascript`, `typescript`, and `cpp` / `c` (auto-detects host runtimes; reports clean actionable error if a compiler/runtime is absent).
  - Strict isolation: ephemeral run directory under `<vaultDir>/.sandbox-runs/<runId>` (strictly D-drive / vault-local, never C-drive `os.tmpdir()`), strict relative-path jail (blocks `..`, drive letters, null bytes, symlinks), `buildSafeToolEnv()` stripping all API keys / tunnel tokens / secrets, hard timeout (`<= 10s`, default `8s`) with process-tree kill (`taskkill /PID /T /F` on Windows), `96 KB` stdout/stderr cap, guaranteed `finally` directory cleanup.
- **AI Agent Self-Verification Loop (`run_code_sandbox` tool)**:
  - Expose the same isolated multi-file runner as an AI tool in `apps/server/src/harness/tools.ts`, so the AI can write multi-file experiments, run tests until green, inspect `stdout/stderr/exitCode`, and live-patch open widgets via `dispatch_widget_command`.
- **Official `/codelab` Skill + Updated Plugin Spec**:
  - Upgrade `MARKLOOP_INTERACTIVE_LAB_SPEC` (`zh-CN` & `en`) to document `LearningBridge.runCode` & `LearningBridge.callTool`.
  - Add built-in `/codelab` skill guiding the AI to generate cohesive sketchbook-style multi-file Code Lab micro-plugins (file tree, line-numbered editable code viewer with AI diff highlight, collapsible `stdout/stderr/exitCode/durationMs` terminal, zero-token Run button, selection/error telemetry to right-pane AI via `reportState`, and live AI edits via `onCommand`).
- **Desktop + Mobile Compatibility**:
  - Desktop & Mobile connected to PC server/tunnel: full Python / JS / TS / C++ sandbox & approved custom tools via host server.
  - Pure offline Mobile Standalone (no PC server): `LearningBridge.runCode` executes `javascript` locally inside an isolated Blob Web Worker (`timeout <= 5s`), and returns a clear non-crashing message for server-only languages (`python`/`cpp`) or local Python tools.

### Non-Goals
- No Docker / VM / container runtime requirement.
- No Monaco / VS Code bundle bloat in MarkLoop's host bundle.
- No allowing AI to edit MarkLoop's own TypeScript/Electron source code or run arbitrary host shell commands (`bash`/`powershell`) outside the ephemeral sandbox.
- No raw host folder mounting in this phase (all plugin state stays portable inside the card & host-bridged widget KV so `CardRevisionPopover` snapshots and mobile sync keep working seamlessly).

### Anti-Goals (Failure Conditions)
- Any secret leakage (`OPENAI_API_KEY`, `TUNNEL_TOKEN`, vault `settings.json` keys) into sandbox subprocesses.
- Orphaned child processes or leftover `.sandbox-runs` directories after timeouts/errors.
- Unbounded widget click loops (must enforce concurrency + rate limits).
- Regressing existing `interactive-html` cards, selection/copy UX, or desktop/mobile layout stability.

## 3. Approaches Considered

1. **Approach A (Chosen): Universal Micro-Plugin Substrate (`LearningBridge.runCode` + `callTool` + `run_code_sandbox` + `/codelab` skill)**
   - Adds minimal, reusable host primitives (`~400` lines backend + `~180` lines bridge + skill spec).
   - Lets MarkLoop's internal AI build `code-lab` *and* any future domain plugin (SQLite lab, HTTP simulator, algorithm benchmarker, custom tool UI) by combining `interactive-html` + `LearningBridge` + approved `custom_tools`.
   - Trade-off: Each generated plugin's UI is authored by the AI (slightly higher initial generation tokens), mitigated cleanly by the `/codelab` skill specification + `onCommand` incremental file updates.
2. **Approach B (Rejected): Hardcoded Native `renderKind: 'code-lab'` React Card**
   - Consistent static React UI with lower per-card tokens, but locks the architecture to a single hardcoded card type and requires modifying MarkLoop source code for every new interactive tool idea.

## 4. Technical Architecture & Contracts

### 4.1 Shared Types (`packages/shared/src/index.ts`)
```ts
export type SandboxLanguage = 'python' | 'javascript' | 'typescript' | 'cpp' | 'c';

export interface CodeSandboxRunRequest {
  language: SandboxLanguage;
  files: Record<string, string>; // relative posix paths, max 24 files, <= 256 KB total
  entry?: string;                // defaults to main.py / main.js / main.ts / main.cpp / main.c
  stdin?: string;                // max 64 KB
  timeoutMs?: number;            // clamped to 1_000..10_000, default 8_000
}

export interface CodeSandboxRunResult {
  ok: boolean;
  language: SandboxLanguage;
  runtime: string;               // e.g. "python 3.12", "node 22", "g++", "browser-worker"
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  error?: string;
}
```

### 4.2 Server Sandbox & Endpoints (`apps/server/src/harness/code-sandbox.ts`, `apps/server/src/index.ts`)
- **`runCodeSandbox(vaultDir, req)`**:
  - Validates `files` (1..24 entries, total UTF-8 bytes <= `256 * 1024`, strict relative path regex rejecting `..`, leading `/`, `\`, drive prefixes, null bytes).
  - Creates ephemeral dir `<vaultDir>/.sandbox-runs/<timestamp>-<rand>` and writes files.
  - Uses `buildSafeToolEnv()` (no secrets; sets `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`, `TEMP`/`TMP` pointed to the run dir itself so even temp writes stay isolated!).
  - Runtime resolution:
    - `python`: `python` -> `py -3` -> `python3` (`-I -B` isolated mode, no `.pyc` clutter, `cwd = runDir`).
    - `javascript`: `node` (`cwd = runDir`).
    - `typescript`: `node --experimental-strip-types` (Node 22+), falling back cleanly to clear message if unsupported.
    - `cpp` / `c`: compile via `g++ -std=c++17 -O2` / `gcc -std=c11 -O2` inside `runDir` (compile timeout 8s) -> execute compiled binary (run timeout clamped <= 10s).
  - Concurrency cap: max 2 simultaneous sandbox runs server-wide; hard process-tree kill on timeout; `fs.rmSync(runDir, { recursive: true, force: true })` in `finally` (plus startup sweep of stale `.sandbox-runs` older than 10 min).
- **REST Endpoints** (protected by existing remote access auth middleware):
  - `POST /api/sandbox/run` — Zod-validated `CodeSandboxRunRequest` -> `CodeSandboxRunResult`.
  - `POST /api/custom-tools/:id/run` — looks up tool by `id` OR exact `name`; rejects unless `tool.enabled === true` (already Tier-2 approved by user!); executes via existing `executeCustomTool(store, tool, args)` and returns `CustomToolExecutionResult`.

### 4.3 AI Harness Tool & Skill (`apps/server/src/harness/tools.ts`, `apps/server/src/harness/skills.ts`)
- **`run_code_sandbox` tool**:
  - Available in agent & OS harness toolsets so the AI can write, execute, and verify multi-file code directly (including inside background `BatchJobManager` jobs and `/codelab` creation).
  - Always executes directly inside the ephemeral, secret-stripped, timeout-killed sandbox with zero modal interruption, returning full `stdout/stderr/exitCode`.
- **High-Freedom Direct Plugin & Tool Installation (`permissionGateEnabled` default `false`)**:
  - Per user approval, default `permissionGateEnabled` is `false` (high-freedom mode, toggleable back to `true` anytime in Settings for strict Tier-2 code review).
  - When `permissionGateEnabled === false`, `propose_custom_tool` and `update_custom_tool` install/update and enable the Python tool directly (`status: 'installed_directly'`), emit a `custom_tools_updated` workspace patch + full safety-scan audit trace, and optionally execute `sampleArgs` immediately — allowing the AI to build a backend tool AND its paired `interactive-html` micro-plugin UI in a single seamless turn with zero approval popup.
  - When `permissionGateEnabled === true`, the existing Tier-2 `awaiting_user_approval` review card flow remains fully intact.
  - All executed custom tools still run strictly inside `buildSafeToolEnv()` (no secrets), 15s hard timeout, and 96 KB output cap, and remain fully inspectable / toggleable / deletable in Settings → Local Tools.
- **`/codelab` built-in skill (`skills.ts`)**:
  - Category `'create'`, localized in `zh-CN` and `en`.
  - Guides the AI to: (1) optionally test-run its starter code + test suite via `run_code_sandbox` first to guarantee it passes/fails intentionally as designed, (2) create a cohesive sketchbook `interactive-html` card using `LearningBridge.runCode`, `LearningBridge.reportState` (active file, selected lines, last output/error), `LearningBridge.askAI`, and `LearningBridge.onCommand` (`update_file`, `create_file`, `highlight_lines`, `run`), and (3) persist edits via `localStorage` so edits survive card switches and mobile sync.

### 4.4 Bidirectional `LearningBridge` Async RPC (`InteractiveHtmlSandbox.tsx`, `api.ts`, `runtime/*`)
- Add promise-based `postMessage` RPC inside the injected `LearningBridge` shim (`LEARNING_WIDGET_RPC_REQUEST` / `LEARNING_WIDGET_RPC_RESPONSE` correlated by `reqId`):
  - `LearningBridge.runCode(opts)` -> host checks rate limit (max 1 in-flight per card + max 4 runs / 10s) -> calls `api.runCodeSandbox(opts)` -> posts structured `CodeSandboxRunResult` back to iframe -> also auto-caches compact `lastRun` summary into `widgetTelemetry` so the right-pane AI immediately sees any fresh error even if the user didn't click "Ask AI"!
  - `LearningBridge.callTool(nameOrId, args)` -> host checks rate limit -> calls `api.runApprovedCustomTool(nameOrId, args)` -> posts `CustomToolExecutionResult` back to iframe!
- **Standalone Offline Fallback (`localDriver.ts`)**:
  - For `javascript`, runs inside an isolated ephemeral Blob `Worker` (zero DOM/localStorage access, 5s timeout, captures `console.log`/`error` into `stdout`/`stderr`).
  - For `python`/`typescript`/`cpp`/`c` or `callTool`, returns `{ ok: false, error: <localized notice to connect PC server/tunnel> }` gracefully without crashing.

## 5. Verification Plan
- **Backend Unit Tests**: Path traversal rejection (`../`, absolute paths), secret env stripping (mock secret env var absent in child), timeout process kill + `.sandbox-runs` cleanup, Python & Node real execution, `POST /api/custom-tools/:id/run` rejecting disabled/unapproved tools and running enabled approved tools.
- **Live Headless Edge CDP QA** (strictly D-drive `.tmp-qa`, zero C-drive writes):
  - Create a real multi-file `interactive-html` Code Lab card using `LearningBridge.runCode` & `LearningBridge.callTool` against the live built server; click Run inside the iframe; verify real Python & JS `stdout`/`exitCode: 0` render inside the widget with ZERO LLM call, verify `widgetTelemetry` captures `lastRun`, verify `dispatch_widget_command` live-updates a file inside the iframe, verify 0 console/page errors and `0px` overflow at `1440×900` & `390×844`.
- **Desktop Packaging**: Verify `npm run typecheck`, `npm test`, `npm run build`, i18n parity, and zero-flag Electron smoke test.
