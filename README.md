<div align="center">

# 圈圈划划 · MarkLoop

One local desk for everything you want to learn — ask AI to organize new topics into your library as you study, or use it purely offline as a local study notebook even without an API key.

✨ Directed & stress-tested by a human · **Built with Gemini Neon**

[English](./README.md) · [简体中文](./README.zh-CN.md) · [`llms.txt`](./llms.txt)

</div>

---

> 🚧 **Early WIP**: MarkLoop is a freshly built early prototype just beginning real daily use—expect rough edges while we refine it. Desktop & local web are the core focus; Android APK, multi-device sync, and video companion notes are early experiments.

**MarkLoop (圈圈划划)** is an open-source, local-first learning workspace and desktop app with built-in Chinese / English (`中文` / `EN`) switching. Your libraries, cards, local file indexes, ink notes, chat histories, plans, and sticky notes stay on your own disk. Without an API key, it works cleanly offline as a personal study notebook and PDF reader; connect any model API you prefer (BYOK), and it becomes a controllable study Harness that organizes new topics into your library, answers questions when you get stuck, and grows new interactive cards and reusable tools as you need them.

## Screenshots

**Home Workspace**
![Home Workspace](./docs/images/home-en.png)

**Three-Column Study Workbench**
![Three-Column Study Workbench](./docs/images/workbench-en.png)

**Dark Chalk Theme**
![Dark Chalk Theme](./docs/images/workbench-dark-en.png)

## Key Features

- **One Local Desk for Everything You Learn (Works Offline Without AI Too)**
  - Organize subjects into dedicated libraries and a resizable card grid (`1×1`, `2×1`, `1×2`, `2×2`, press `R` while dragging to cycle sizes, pin cards in place, tidy gaps with one click), alongside daily study plans, desktop-pinnable sticky notes, and FSRS spaced repetition.
  - **Vertically resizable & 1-click collapsible card header**: drag the horizontal splitter between the card header and reading surface (or double-click / click the collapse toggle) to switch into a slim 1-row bar and reclaim vertical reading and lab space.
  - **Fully usable offline without any API key**: create libraries, write Markdown cards, read local PDFs, sketch ink annotations, track plans, and review cards entirely locally.
  - When you connect your own model API, use the Home Command Bar (`Ctrl+K`) or a subject workbench to have AI organize new material straight into cards or reference notes, and ask follow-up questions whenever something doesn't click.

- **Sketch as You Read, Ask AI Across Cards or Per Card**
  - Annotate directly on Markdown cards, local PDF pages, or interactive cards with a collapsible **4-edge magnetic ink dock** (snap to left/right/top/bottom; cursor and pen modes are decoupled so collapsing the dock keeps your pen ready; includes pencil, gel pen, highlighter, basic shapes, and a whole-stroke eraser).
  - Highlight text in 4 colors (**highlight / underline / wavy**) with inline margin notes from a floating selection bubble that hides as soon as selection clears (AI can also annotate key passages directly via `add_card_highlight`).
  - **No manual screenshotting & seamless cross-card continuity**: your AI tutor automatically perceives what you circled, underlined, and noted on the active card. Switch between **Card** and **Library** (`plugin-<id>`) continuous chat modes without losing context as you move across cards; browse **multi-session history grouped by card** (`/resume`) and **1-click Quote** past insights into a new card, with clickable AI clarification choice cards (`ask_user_choices`), live thinking stream, `Esc` stop, `Enter` mid-stream steer, `Ctrl+Enter` queue, and 1-click live model discovery across DeepSeek, OpenAI, Claude, Gemini, Ollama, and OpenAI-compatible endpoints.

- **Self-Evolving Study Harness: Interactive Labs, Memory, Tools & Batch Jobs**
  - **Self-healing `/lab` interactive cards & bidirectional `LearningBridge`**: Type `/lab` to craft offline sketch-style interactive labs (simulators, SVG/Canvas visualizers, debuggers, trackers). Every generated/patched lab runs through an automatic `vm.Script` syntax validator (`html-validator.ts`), supports surgical multi-edit patching (`patch_card_html` with `edits[]`) plus 1-click revision rollback, captures in-iframe runtime errors for **1-click AI repair**, and talks bidirectionally with the workspace via `window.LearningBridge` (`openCard`, `pinSticky`, `addPlan`, `recordReview`, `askAI`, `reportState`, and AI-to-widget `onCommand` / `dispatch_widget_command`).
  - **Transparent long-term learner memory (`vault/memory.md`)**: AI reads and updates cross-library study preferences and weak spots in `vault/memory.md` (injected as a dynamic tail so your KV-cache system prefix stays stable), and you can inspect, edit, or clear it anytime in **Settings → Local Tools**.
  - **Self-authored skills, persona & reusable Python tools (approval-gated)**: AI can author/manage custom `vault/skills/*.md` commands, update library metadata/persona (`update_plugin`), and draft or upgrade standalone Python tools persisted in `vault/tools/` after your source review and approval (guarded by static safety checks and env-stripped execution; see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)).
  - **Cancellable background batch extraction & full visibility (Skills / MCP / X-Ray)**: Queue multi-reference card extraction jobs (`start_batch_card_extract`) with a live header progress pill and 1-click cancel that preserves already-created cards; includes **12 built-in `/` commands** (`/card`, `/lab`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/resume`, `/compact`, `/clear`), external HTTP/stdio MCP servers, and a live **X-Ray** inspector synced to your configured context budget and compaction threshold.

- **Local Library Mounting, Cross-Library Search & Offline PDF Reading**
  - Link local files or whole directories (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `Markdown`, `SRT`, images, audio, and video) **without copying files**, import webpages / `llms.txt` / GitHub repos as offline Markdown snapshots (`import_web_url`), and run hybrid SQLite FTS5 / BM25 search within a library or across **all libraries** (`search_library('*')`) with inline citations.
  - Built-in offline PDF reader with lazy high-DPI page rendering, table of contents navigation, selectable text, and zoom-locked per-page ink annotations.
  - Also includes an experimental local video / course-window frame-note companion (with paused-frame circling and per-frame deletion, still being refined).

- **Desktop App & Experimental Mobile Sync**
  - **Windows Desktop App (Core Focus)**: includes portable mode (keeps all data & cache beside the `.exe` in `MarkLoopData`, zero `AppData` writes), system tray with configurable close behavior (`Ask` / `Hide to Tray` / `Quit`), always-on-top floating sticky notes, auto-hiding one-time remote passwords, and a context-aware native right-click menu (standard cut/copy/paste in inputs and settings dialogs; non-editable study-area selections add **Quote & Ask AI** and **Save as Sticky Note**).
  - **Android `.apk` & Mobile Browser Sync (Early Experimental Preview)**: implements phone bottom-tab pagination (4 tabs on Home, 3 tabs in Workbench), offline caching, and incremental stroke-merging sync, currently at an early experimental stage with limited real-device testing so far. Any phone or tablet browser can also open your PC's LAN QR link or personal remote HTTPS URL directly to try it out.

## Architecture

```mermaid
flowchart LR
  subgraph clients["Clients & Shells"]
    C1["Windows Electron Desktop (Core)"]
    C2["Local Web Workspace"]
    C3["Android APK / Mobile Web (Experimental)"]
  end

  subgraph surfaces["Study Surfaces & Bidirectional LearningBridge"]
    S1["Markdown / Offline PDF Readers + Resizable Header"]
    S2["Sandboxed Interactive Labs (openCard / pinSticky / addPlan / recordReview / askAI / onCommand + Runtime Error Capture)"]
    S3["4-Edge Magnetic Vector Ink Dock"]
    S4["Per-Card & Cross-Card Continuous Chat + Card-Grouped History"]
  end

  subgraph harness["Self-Evolving AI Harness (apps/server/src/harness)"]
    H1["KV-Cache Context Engine + Dynamic vault/memory.md Tail"]
    H2["ToolRegistry + html-validator.ts (vm.Script) + Multi-Edit patch_card_html"]
    H3["Cross-Library search_library('*') + ask_user_choices + Cancellable BatchJobManager"]
    H4["Self-Authored vault/skills/*.md + Approval-Gated vault/tools/*.py + MCP Client"]
  end

  subgraph vault["Local-First Vault & BYOK Router"]
    V1["MarkLoopData (Cards / Revisions / Chat Sessions / memory.md)"]
    V2["SQLite FTS5 Search + FSRS Scheduling + Delta Sync"]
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
├── packages/shared/       # Shared TypeScript contracts (workspaces, cards, chat sessions, choices, batch jobs, memory, widget bus, ink, sync, desktop bridge)
├── apps/server/           # Hono + Node.js local server, VaultStore, delta sync, local media streaming, and agent loop
│   └── src/
│       ├── vault/         # File-based storage, chat-sessions, annotations, memory.md, sync-meta, SQLite FTS5, FSRS, revisions, vault/tools
│       ├── llm/           # Multi-provider BYOK router and live model discovery
│       └── harness/       # Context engine, html-validator.ts, batch-jobs.ts, 12 built-in skills + /lab spec, MCP client, custom tools, extractors, library index
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand frontend, offline PDF reader, PWA & IndexedDB sync
│   ├── public/            # Web App Manifest, Service Worker, and app icons
│   └── src/locales/       # Decoupled typed i18n dictionaries (os & workbench)
├── apps/desktop/          # Electron desktop shell (in-process server, system tray, context menu, dialogs, floating stickies)
├── apps/mobile/           # Capacitor Android shell config & launcher icon generator wrapping apps/web/dist
├── .github/workflows/     # Windows & Android release packaging workflows
├── examples/tools/        # Standalone example scripts showing the custom Python tool contract
└── docs/images/           # Bilingual documentation screenshots (EN & zh-CN)
```

## Prerequisites

- **Node.js 22+** (Node 24 recommended for built-in `node:sqlite` FTS5 support)
- **Python 3.10+** (optional; enables structured extraction for `PDF`, `EPUB`, `DOCX`, `XLSX`, image metadata, and approved custom tools)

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
- **Android APK (Early Experimental Preview, Debug-Signed)**: `MarkLoop-Android.apk` is also available on Releases for early testing; after installing, open **Settings → Sync & Remote Access** and enter your PC's LAN or remote HTTPS address to try syncing (mobile/tablet browsers can also open the same URL directly).

## Custom Slash Commands (`vault/skills/*.md`)

Drop any Markdown file into `<vault>/skills/<name>.md` to register a `/<name>` command:

```markdown
# Mistake Review
Summarize the 3 most common edge-case pitfalls from the current card and my highlights, then ask 2 short check questions.
```

## Add Your Own UI Language

MarkLoop ships with Simplified Chinese and English out of the box, and every UI string lives in strongly typed dictionaries under `apps/web/src/locales/` (`os.<lang>.ts` and `workbench.<lang>.ts`)—making it straightforward to localize a fork or contribute a new language (e.g. Japanese, Korean, French, Spanish, German):

1. **Copy and translate the two English dictionaries**:
   - `apps/web/src/locales/os.en.ts` → `apps/web/src/locales/os.<lang>.ts` (typed as `OsMessages`)
   - `apps/web/src/locales/workbench.en.ts` → `apps/web/src/locales/workbench.<lang>.ts` (typed as `WorkbenchMessages`)
   - Keep `{placeholder}` tokens (such as `{count}` or `{title}`) intact.
2. **Add your locale code to `AppLocale`** in `packages/shared/src/index.ts` (for example, `'zh-CN' | 'en' | 'ja'`).
3. **Register the dictionaries and locale helpers**:
   - `apps/web/src/lib/i18nCore.ts` (`normalizeLocale`, `hasStoredLocale`, `getStoredLocale`, `tOs`)
   - `apps/web/src/lib/i18n.ts` (`createScopedI18n<OsMessages>({ ... })`)
   - `apps/web/src/components/workbench/workbenchI18n.ts` (`createScopedI18n<WorkbenchMessages>({ ... })`)
   - Add a language option to the switcher controls in `apps/web/src/App.tsx` and `apps/web/src/components/modals/SettingsModal.tsx`.
4. **Verify 100% key coverage with TypeScript**:
   ```bash
   npm run typecheck
   ```
   TypeScript will flag any missing or misspelled key automatically. Pull requests adding new UI languages are warmly welcome!

## About This Project

MarkLoop started from a simple everyday goal: keeping everything you want to learn in one local place instead of bouncing between readers, note apps, and chat tabs. When something new catches your interest, you can treat it as a controllable study Harness—asking AI to organize topics into your library, grow new interactive cards and reusable tools as needed, and help whenever you get stuck—or skip AI completely and just use it offline as a clean local study notebook. This first working prototype was rapidly built side-by-side by a human and **Gemini Neon**, and is now entering real daily study use to surface rough edges and iterate from there—MIT open-source and ready for you to fork and adapt.

## Notice & Disclaimer

- **Local Open-Source Tool & Test Builds**: MarkLoop runs without any official cloud server and collects no user data. Prebuilt packages on GitHub Releases (including debug-signed Android APKs) are provided **AS IS** for personal study and testing (Android's "unknown source" prompt when installing an APK outside an app store is expected).
- **BYOK & Content Responsibility**: Model API keys, linked local files, imported webpages, and third-party MCP servers are configured by the user, who remains responsible for applicable copyright and compliance obligations. AI responses can be inaccurate—please verify important facts independently.
- **Local Tools & Remote Access Security**: Always review the source code of any AI-drafted Python tool before approving it. If you expose your local server beyond your LAN, use a strong remote access password and HTTPS.
- **Limitation of Liability**: This software is a personal study aid and does not provide legal, medical, financial, or other professional advice. The authors are not liable for any direct or indirect damages arising from its use or misconfiguration.

## License

MIT
