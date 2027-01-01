<div align="center">

# 圈圈划划 · MarkLoop

One local desk for everything you want to learn — ask AI to organize new topics into your library as you study, or use it purely offline as a local study notebook even without an API key.

✨ Directed & stress-tested by a human · **Built with Gemini Neon**

[English](./README.md) · [简体中文](./README.zh-CN.md) · [`llms.txt`](./llms.txt)

</div>

---

> 🚧 **Early WIP**: MarkLoop is an actively evolving early prototype entering real daily use—expect rough edges while we refine it. Desktop & local web are the core focus; Android APK, standalone mobile offline sync, and video companion notes are early experiments.

**MarkLoop (圈圈划划)** is an open-source, local-first learning workspace and desktop app with built-in Chinese / English (`中文` / `EN`) switching. Your libraries, cards, local file indexes, ink notes, chat histories, plans, and sticky notes stay on your own disk. Without an API key, it works cleanly offline as a personal study notebook and PDF reader; connect any model API you prefer (BYOK), and it becomes a controllable study Harness that organizes new topics into your library, answers questions when you get stuck, and grows new interactive cards, code labs, and reusable local tools as you need them.

## Screenshots

**Home Workspace**
![Home Workspace](./docs/images/home-en.png)

**Three-Column Study Workbench**
![Three-Column Study Workbench](./docs/images/workbench-en.png)

**Dark Chalk Theme**
![Dark Chalk Theme](./docs/images/workbench-dark-en.png)

## Key Features

- **One Local Desk for Everything You Learn (Works Offline Without AI Too)**
  - Organize subjects into dedicated libraries and a resizable card grid (`1×1`, `2×1`, `1×2`, `2×2`, press `R` while dragging to cycle sizes, pin cards in place, tidy gaps with one click), alongside daily study plans, desktop-pinnable sticky notes, FSRS spaced repetition, and offline KaTeX math rendering.
  - **Study Ergonomics & Safe Recovery**: vertically resizable & 1-click collapsible card header, Apple-style **Trash Bin** (soft-delete and restore cards without losing work) with **Card-Chat decoupling** (deleting or swapping cards keeps your conversation history intact), plus local **vintage study stamps** tracking daily streaks and milestones with numeric progress badges.
  - **Fully usable offline without any API key**: create libraries, write Markdown/KaTeX cards, read local PDFs, sketch ink annotations, track plans, and review cards entirely locally.
  - When you connect your own model API, use the Home Command Bar (`Ctrl+K`) or a subject workbench to have AI organize new material straight into cards or reference notes, and ask follow-up questions whenever something doesn't click.

- **Sketch as You Read, Ask AI Across Cards or Per Card**
  - Annotate directly on Markdown cards, local PDF pages, or interactive cards with a collapsible **4-edge magnetic ink dock** (snap to left/right/top/bottom; cursor and pen modes are decoupled so collapsing the dock keeps your pen ready; includes pencil, gel pen, highlighter, basic shapes, and a **GoodNotes-style dual-mode 3-size eraser** supporting both whole-stroke and partial pixel/segment erasing).
  - Highlight text in 4 colors (**highlight / underline / wavy**) with inline margin notes from a floating selection bubble that hides as soon as selection clears (AI can also annotate key passages directly via `add_card_highlight`).
  - **No manual screenshotting & seamless cross-card continuity**: your AI tutor automatically perceives what you circled, underlined, and noted on the active card. Switch between **Card** and **Library** (`plugin-<id>`) continuous chat modes without losing context as you move across cards; browse **multi-session history grouped by card** (`/resume`) and **1-click Quote** past insights into a new card, with clickable AI clarification choice cards (`ask_user_choices`), live thinking stream, `Esc` stop, `Enter` mid-stream steer, `Ctrl+Enter` queue, and 1-click live model discovery across DeepSeek, OpenAI, Claude, Gemini, Ollama, and OpenAI-compatible endpoints.

- **Self-Evolving Study Harness: Micro-Plugin Substrate, `/codelab`, Memory & Local Tools**
  - **Self-healing `/lab` & `/codelab` interactive micro-plugins**: Type `/lab` or `/codelab` to craft offline sketch-style interactive labs (multi-file code runners, simulators, SVG/Canvas visualizers, debuggers, trackers). Every generated or patched card runs through an automatic `vm.Script` syntax validator (`html-validator.ts`), supports surgical multi-edit patching (`patch_card_html` with `edits[]`) plus 1-click revision rollback, and captures in-iframe runtime errors for **1-click AI repair**.
  - **Isolated Ephemeral Code Sandbox & Zero-Token `LearningBridge` RPC**: `apps/server/src/harness/code-sandbox.ts` executes multi-file `python`, `javascript`, `typescript`, `cpp`, and `c` programs inside vault-local `.sandbox-runs/` directories with strict path-traversal guards, stripped environment variables (zero API key/token exposure), process-tree timeout termination, and guaranteed cleanup. Interactive cards invoke `window.LearningBridge.runCode(...)` and `window.LearningBridge.callTool(...)` directly (zero LLM tokens on Run) while automatically syncing compact `lastRun` telemetry back to the AI tutor—alongside `openCard`, `pinSticky`, `addPlan`, `recordReview`, `askAI`, `reportState`, and AI-to-widget `onCommand` (`dispatch_widget_command`). AI can also verify code directly via the `run_code_sandbox` tool.
  - **High-freedom reusable Python tools (with toggleable Tier-2 review gate)**: AI can author/manage `vault/skills/*.md` commands, update library metadata/persona (`update_plugin`), and install or upgrade standalone Python tools in `vault/tools/`. In the default high-freedom mode (`permissionGateEnabled: false`), newly authored tools install and activate directly (with static safety scans, env-stripped execution, and full inspect/toggle/delete controls in **Settings → Local Tools**; see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)). Users who prefer explicit code sign-off can toggle **Strict Review Gate** on in Settings to pause for Tier-2 approval popups.
  - **Transparent long-term learner memory (`vault/memory.md`) & batch jobs**: AI reads and updates cross-library study preferences in `vault/memory.md` (injected as a dynamic tail so KV-cache prefixes stay stable; editable/clearable in Settings). Queue cancellable multi-reference card extraction jobs (`start_batch_card_extract`), use **13 built-in `/` commands** (`/card`, `/lab`, `/codelab`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/resume`, `/compact`, `/clear`), connect external HTTP/stdio MCP servers, and monitor live context budget and traces in **X-Ray**.

- **Local Library Mounting, Cross-Library Search & Offline PDF Reading**
  - Link local files or whole directories (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `Markdown`, `SRT`, images, audio, and video) **without copying files**, import webpages / `llms.txt` / GitHub repos as offline Markdown snapshots (`import_web_url`), and run hybrid SQLite FTS5 / BM25 search within a library or across **all libraries** (`search_library('*')`) with inline citations.
  - Built-in offline PDF reader with lazy high-DPI page rendering, table of contents navigation, selectable text, and zoom-locked per-page ink annotations.
  - Also includes an experimental local video / course-window frame-note companion (with paused-frame circling and per-frame deletion, still being refined).

- **Desktop App, One-Click Cloudflare Tunnel, Opt-in Companion & Mobile Offline Mode**
  - **Windows Desktop App (Core Focus)**: portable mode (keeps all data & cache beside the `.exe` in `MarkLoopData`, zero `AppData` writes), flicker-free theme-matched startup reveal, system tray with configurable close behavior (`Ask` / `Hide to Tray` / `Quit`), always-on-top floating sticky notes, auto-hiding one-time remote passwords, and a context-aware native right-click menu (standard cut/copy/paste in inputs and settings; non-editable study selections add **Quote & Ask AI** and **Save as Sticky Note**).
  - **One-Click Desktop Cloudflare Tunnel (`cloudflared`)**: built-in desktop tunnel manager in **Settings → Mobile & Remote Access** supporting **Named Tunnel** (permanent custom domain, secret `TUNNEL_TOKEN` passed strictly via environment variable rather than CLI arguments, smart paste extraction from Cloudflare CLI install commands, and local JSON config import/export) and zero-account **Quick Tunnel** (`https://*.trycloudflare.com`), with optional auto-start on launch, system tray toggle, sanitized log viewer, and automatic live QR code switching.
  - **Opt-in Floating Desktop Pet (Empty Default, Zero Bundled Art)**: disabled by default with no bundled anime/character assets in the repository. If you choose to enable it, upload your own local transparent PNG/WebP companion image (stored locally only) for a corner dock or floating Windows desktop pet with offline ambient study sounds; optionally turn on **AI Interactive Pet Chat** (off by default for zero quota usage, supporting either your primary API or a dedicated lightweight API plus customizable personas).
  - **Standalone Offline Mobile / Browser Mode & Experimental Android APK**: runs purely locally in mobile/tablet browsers via IndexedDB (`apps/web/src/storage/` + `apps/web/src/runtime/`) with optional selective per-library PC sync, native-smooth `SwipeTabPager`, unified back stack, bottom mobile ink toolbar, pull-to-refresh sync (`PullToRefresh`), and an isolated Blob Web Worker JS fallback when offline without a server. Any phone or tablet browser can also connect directly over LAN QR or your Cloudflare Tunnel URL.

## Architecture

```mermaid
flowchart LR
  subgraph clients["Clients & Shells"]
    C1["Windows Electron Desktop (Tray / Tunnel Manager / Opt-in Pet)"]
    C2["Local Web Workspace (Server Mode)"]
    C3["Mobile Web / PWA / Android APK (Standalone IndexedDB + Selective Sync)"]
  end

  subgraph surfaces["Study Surfaces, Mobile Gestures & LearningBridge"]
    S1["Markdown / Offline PDF / KaTeX + Trash Bin + Card-Chat Decoupling"]
    S2["Interactive Labs & Code-Lab (LearningBridge.runCode / callTool / onCommand)"]
    S3["4-Edge Magnetic Ink Dock + Dual-Mode 3-Size Eraser + Mobile Bottom Ink Bar"]
    S4["Per-Card & Cross-Card Chat + SwipeTabPager + PullToRefresh"]
  end

  subgraph harness["Self-Evolving AI Harness (apps/server/src/harness)"]
    H1["KV-Cache Context Engine + Dynamic vault/memory.md Tail"]
    H2["ToolRegistry + code-sandbox.ts (py / js / ts / cpp / c) + html-validator.ts"]
    H3["13 Built-in Skills (/lab /codelab) + Cross-Library search_library('*') + BatchJobManager"]
    H4["High-Freedom / Tier-2 vault/tools/*.py + vault/skills/*.md + MCP Client"]
  end

  subgraph vault["Local-First Storage, Sync & BYOK Router"]
    V1["MarkLoopData (Cards / Trash / Revisions / Chat Sessions / memory.md)"]
    V2["SQLite FTS5 Search + FSRS + Selective Delta Sync + Browser IndexedDB"]
    V3["6-Provider BYOK Router (DeepSeek / OpenAI / Claude / Gemini / Ollama / Compatible)"]
  end

  C1 --> S1
  C2 --> S1
  C3 --> S4
  S1 --> S4
  S2 <--> H2
  S3 --> H1
  S4 <--> H1
  H1 --> H2
  H2 --> H3
  H2 --> H4
  H1 --> V3
  H3 --> V2
  H4 --> V1
  V1 <--> V2
```

## Project Structure

```text
MarkLoop/
├── packages/shared/       # Shared TS contracts (cards, sandbox, tunnel, pet AI, ink, sync)
├── apps/server/           # Hono + Node.js server, VaultStore, delta sync & agent loop
│   └── src/
│       ├── vault/         # Storage, chat-sessions, annotations, memory.md, FTS5, FSRS, tools
│       ├── llm/           # 6-provider BYOK router & live model discovery
│       └── harness/       # Context engine, code-sandbox.ts, html-validator, batch-jobs, skills, MCP, tools
├── apps/web/              # React 19 + Vite + Tailwind + Zustand UI, PDF/KaTeX & offline PWA
│   ├── public/            # Web App Manifest, Service Worker & app icons
│   └── src/
│       ├── mobile/        # SwipeTabPager, PullToRefresh, unified back stack & bottom sheets
│       ├── runtime/       # WorkspaceDriver (serverDriver & standalone localDriver + JS worker)
│       ├── storage/       # Native IndexedDB offline vault, selective peer sync & storage cleanup
│       └── locales/       # Typed UI dictionaries (os & workbench; add your own language here)
├── apps/desktop/          # Electron shell (tray, context menu, floating stickies & opt-in pet)
│   └── lib/               # tunnel-manager.cjs (cloudflared Named/Quick manager) & HTML templates
├── apps/mobile/           # Capacitor Android config & icon generator (wraps apps/web/dist)
├── .github/workflows/     # Windows & Android release workflows
├── examples/tools/        # Example custom Python tool contract script
└── docs/images/           # Bilingual documentation screenshots
```

> To localize MarkLoop into another language for your own use, copy `apps/web/src/locales/os.en.ts` and `apps/web/src/locales/workbench.en.ts`, extend `AppLocale` in `packages/shared/src/index.ts`, register them in `apps/web/src/lib/i18n.ts` (`i18nCore.ts` & `workbenchI18n.ts`), and run `npm run typecheck` to verify full key coverage.

## Prerequisites

- **Node.js 22+** (Node 24 recommended for built-in `node:sqlite` FTS5 support)
- **Python 3.10+** (optional; enables structured extraction for `PDF`, `EPUB`, `DOCX`, `XLSX`, custom Python tools, and Python execution in `/codelab`)
- **`cloudflared`** (optional; enables the built-in One-Click Cloudflare Tunnel manager on Windows Desktop)

## Quickstart

### 1. Clone and install
```bash
git clone https://github.com/DiorsYou/MarkLoop.git
cd MarkLoop
npm install
```

### 2. Configure an API key (Optional, BYOK)
MarkLoop works offline without an API key. To enable the AI assistant, copy `.env.example` to `.env`, or enter your API key in **Settings** after launching:
```bash
cp .env.example .env
```
Fresh clones start with an empty desk. To try the sample workspaces, click **Load Demo Workspace** on the empty home screen.

### 3. Run in development mode
```bash
npm run dev
```
- Web UI: `http://localhost:5173`
- API Server: `http://localhost:3456`

### 4. Typecheck, test, and build
```bash
npm run typecheck
npm test
npm run build
```

### 5. Desktop app (Electron)
```bash
npm --prefix apps/desktop install
npm run desktop          # Launch desktop app from workspace
npm run desktop:pack     # Build unpacked Windows executable in apps/desktop/release/win-unpacked/
npm run desktop:install  # Build and install to %LOCALAPPDATA%\Programs\MarkLoop\
```
For portable mode on any drive (storing all cache and vault data inside `<dir>\MarkLoopData` without touching `AppData`):
```bash
node apps/desktop/scripts/install-local.mjs --dir D:\MarkLoop --portable
```

### 6. Prebuilt Downloads (Windows Primary / Experimental Android Preview)
- **Windows Desktop (Recommended Primary)**: Download **`MarkLoop-Windows-Setup.exe`** (installer) or **`MarkLoop-Windows-Portable.zip`** (unzip-and-run portable edition with `portable.flag` enabled) directly from [GitHub Releases](https://github.com/DiorsYou/MarkLoop/releases).
- **Android APK (Early Experimental Preview, Debug-Signed)**: `MarkLoop-Android.apk` is also available on Releases for early testing; it works standalone offline out of the box, or you can open **Settings → Mobile & Remote Access** to pair with your PC over LAN or a Cloudflare Tunnel URL.

## Custom Slash Commands (`vault/skills/*.md`)

Drop any Markdown file into `<vault>/skills/<name>.md` to register a `/<name>` command:

```markdown
# Mistake Review
Summarize the 3 most common edge-case pitfalls from the current card and my highlights, then ask 2 short check questions.
```

## About This Project

MarkLoop started from a simple everyday goal: keeping everything you want to learn in one local place instead of bouncing between readers, note apps, and chat tabs. When something new catches your interest, you can treat it as a controllable study Harness—asking AI to organize topics into your library, grow new interactive cards, code labs, and reusable tools as needed, and help whenever you get stuck—or skip AI completely and just use it offline as a clean local study notebook. This working prototype was built side-by-side by a human and **Gemini Neon**, and is being iterated through real daily study use—MIT open-source and ready for you to fork and adapt.

## Notice & Disclaimer

- **Local Open-Source Tool & Test Builds**: MarkLoop runs without any official cloud server and collects no user data. Prebuilt packages on GitHub Releases (including debug-signed Android APKs) are provided **AS IS** for personal study and testing (Android's "unknown source" prompt when installing an APK outside an app store is expected).
- **BYOK & Content Responsibility**: Model API keys, linked local files, imported webpages, and third-party MCP servers are configured by the user, who remains responsible for applicable copyright and compliance obligations. AI responses can be inaccurate—please verify important facts independently.
- **Local Tools, Sandbox & Remote Access Security**: By default, high-freedom mode allows AI-created custom Python tools to install directly with static safety scans and env-stripped execution; you can inspect, disable, or delete any tool in **Settings → Local Tools** or turn on **Strict Review Gate** for explicit Tier-2 code review before saving. Whenever you expose your local server beyond your LAN (including via Cloudflare Tunnel), enable a strong remote access password and keep exported tunnel JSON files private.
- **Limitation of Liability**: This software is a personal study aid and does not provide legal, medical, financial, or other professional advice. The authors are not liable for any direct or indirect damages arising from its use or misconfiguration.

## License

[MIT License](./LICENSE)
