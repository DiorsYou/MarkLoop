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
  - **Fully usable offline without any API key**: create libraries, write Markdown cards, read local PDFs, sketch ink annotations, track plans, and review cards entirely locally.
  - When you connect your own model API, use the Home Command Bar (`Ctrl+K`) or a subject workbench to have AI organize new material straight into cards or reference notes, and ask follow-up questions whenever something doesn't click.

- **Sketch as You Read, Ask AI When Stuck**
  - Annotate directly on Markdown cards, local PDF pages, or interactive cards with a collapsible **4-edge magnetic ink dock** (snap to left/right/top/bottom; cursor and pen modes are decoupled so collapsing the dock keeps your pen ready; includes pencil, gel pen, highlighter, basic shapes, and a whole-stroke eraser).
  - Highlight text in 4 colors (**highlight / underline / wavy**) with inline margin notes from a floating selection bubble that hides as soon as selection clears.
  - **No manual screenshotting**: your AI tutor automatically perceives what you circled, underlined, and noted on the active card. Both card chats and the Home Command Bar keep **multi-session history & `/resume`** (`/clear` archives the old chat instead of deleting it), with a live thinking stream, `Esc` stop, `Enter` mid-stream steer, `Ctrl+Enter` queue, and 1-click live model discovery across DeepSeek, OpenAI, Claude, Gemini, Ollama, and OpenAI-compatible endpoints.

- **Built as an Extensible Harness: AI That Builds Its Own Tools & Study Plugins**
  - **Self-authored reusable tools (approval-gated)**: When built-in capabilities aren't enough (e.g. multi-source paper lookup, custom data parsing, or domain utilities), ask AI to draft a standalone Python tool; once you review the source and approve it, the tool lives in `vault/tools/` for reuse (guarded by static safety checks and env-stripped execution; see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)), and results can be saved straight into your reference library with automatic indexing.
  - **On-demand workspaces & `/lab` interactive cards**: Ask AI to organize a new subject into a workspace or type `/lab` to craft offline sketch-style interactive labs (simulators, SVG/Canvas visualizers, debuggers, trackers) with live patching and 1-click revision rollback.
  - **Open extension & full visibility (Skills / MCP / X-Ray)**: Includes **12 built-in `/` commands** (`/card`, `/lab`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/resume`, `/compact`, `/clear`), custom Markdown commands in `vault/skills/*.md`, external HTTP/stdio MCP servers, and an **X-Ray** inspector showing live tool calls, arguments, and context budget usage.

- **Local Library Mounting & Offline PDF Reading**
  - Link local files or whole directories (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `Markdown`, `SRT`, images, audio, and video) **without copying files**, import webpages / `llms.txt` / GitHub repos as offline Markdown snapshots, and search across enabled sources with inline citations.
  - Built-in offline PDF reader with lazy high-DPI page rendering, table of contents navigation, selectable text, and zoom-locked per-page ink annotations.
  - Also includes an experimental local video / course-window frame-note companion (with paused-frame circling and per-frame deletion, still being refined).

- **Desktop App & Experimental Mobile Sync**
  - **Windows Desktop App (Core Focus)**: includes portable mode (keeps all data & cache beside the `.exe` in `MarkLoopData`, zero `AppData` writes), system tray with configurable close behavior (`Ask` / `Hide to Tray` / `Quit`), always-on-top floating sticky notes, auto-hiding one-time remote passwords, and a context-aware native right-click menu (standard cut/copy/paste in inputs; study-area selections add **Quote & Ask AI** and **Save as Sticky Note**).
  - **Android `.apk` & Mobile Browser Sync (Early Experimental Preview)**: implements phone bottom-tab pagination (4 tabs on Home, 3 tabs in Workbench), offline caching, and incremental stroke-merging sync, currently at an early experimental stage with limited real-device testing so far. Any phone or tablet browser can also open your PC's LAN QR link or personal remote HTTPS URL directly to try it out.

## Project Structure

```text
MarkLoop/
├── packages/shared/       # Shared TypeScript contracts (workspaces, cards, chat sessions, ink, sync, desktop bridge)
├── apps/server/           # Hono + Node.js local server, VaultStore, delta sync, local media streaming, and agent loop
│   └── src/
│       ├── vault/         # File-based storage, chat-sessions, annotations, sync-meta, SQLite FTS5, FSRS, revisions, vault/tools
│       ├── llm/           # Multi-provider BYOK router and live model discovery
│       └── harness/       # Context assembly, 12 built-in skills + /lab spec, MCP client, custom tools, extractors, library index
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand frontend, offline PDF reader, PWA & IndexedDB sync
│   ├── public/            # Web App Manifest, Service Worker, and app icons
│   └── src/locales/       # Decoupled Chinese / English i18n dictionaries (os & workbench)
├── apps/desktop/          # Electron desktop shell (in-process server, system tray, native context menu, dialogs, floating stickies)
├── apps/mobile/           # Capacitor Android shell config wrapping apps/web/dist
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

## About This Project

MarkLoop started from a simple everyday goal: keeping everything you want to learn in one local place instead of bouncing between readers, note apps, and chat tabs. When something new catches your interest, you can treat it as a controllable study Harness—asking AI to organize topics into your library, grow new interactive cards and reusable tools as needed, and help whenever you get stuck—or skip AI completely and just use it offline as a clean local study notebook. This first working prototype was rapidly built side-by-side by a human and **Gemini Neon**, and is now entering real daily study use to surface rough edges and iterate from there—MIT open-source and ready for you to fork and adapt.

## Notice & Disclaimer

- **Local Open-Source Tool & Test Builds**: MarkLoop runs without any official cloud server and collects no user data. Prebuilt packages on GitHub Releases (including debug-signed Android APKs) are provided **AS IS** for personal study and testing (Android's "unknown source" prompt when installing an APK outside an app store is expected).
- **BYOK & Content Responsibility**: Model API keys, linked local files, imported webpages, and third-party MCP servers are configured by the user, who remains responsible for applicable copyright and compliance obligations. AI responses can be inaccurate—please verify important facts independently.
- **Local Tools & Remote Access Security**: Always review the source code of any AI-drafted Python tool before approving it. If you expose your local server beyond your LAN, use a strong remote access password and HTTPS.
- **Limitation of Liability**: This software is a personal study aid and does not provide legal, medical, financial, or other professional advice. The authors are not liable for any direct or indirect damages arising from its use or misconfiguration.

## License

MIT
