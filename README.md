<div align="center">

# 圈圈划划 · MarkLoop

A local-first study desk for people who think with a pen — circle what confuses you, and let your AI tutor follow along.

✨ Directed & stress-tested by a human · **Built with Gemini Neon**

[English](./README.md) · [简体中文](./README.zh-CN.md) · [`llms.txt`](./llms.txt)

</div>

---

**MarkLoop (圈圈划划)** is an open-source, local-first learning workspace and desktop app with instant Chinese / English (`中文` / `EN`) switching. Your notebooks, papers, ink scribbles, chat histories, study plans, and sticky notes stay right on your own disk—bring any model API key you like (BYOK), and sync smoothly across Windows, iPad, and Android.

## Screenshots

**Home Workspace**
![Home Workspace](./docs/images/home-en.png)

**Three-Column Study Workbench**
![Three-Column Study Workbench](./docs/images/workbench-en.png)

**Dark Chalk Theme**
![Dark Chalk Theme](./docs/images/workbench-dark-en.png)

## What Studying Feels Like Here

- **Circle Anything, Skip the Screenshots**
  - Scribble directly on Markdown notes, local PDF pages, interactive cards, or paused video frames with a collapsible **4-edge magnetic ink dock**—drag it to whichever edge stays out of your way, and tuck it neatly aside without losing your active pen.
  - Switch between **cursor** (read/select), **pencil**, **gel pen**, **highlighter**, quick shapes (line, arrow, ellipse, box), and a whole-stroke **eraser**—plus **Apple Pencil palm rejection** so your stylus writes while your fingers scroll naturally.
  - Highlight text in 4 colors (**highlight / underline / wavy**) with inline margin notes from a lightweight selection bubble that vanishes the moment you stop selecting.
  - Best part: **no manual "screenshot & upload" dance.** Just circle a tricky formula or paragraph and ask your question—your AI tutor automatically sees what you circled, underlined, and noted on the page.

- **Local PDF Papers & a Video Companion That Actually Pays Attention**
  - Open huge local `.pdf` textbooks and papers straight from disk—completely offline, crisp high-DPI lazy page loading, clickable table of contents, selectable text, and ink strokes that stay locked to the exact spot across every zoom level.
  - Watch local lectures or capture a live course window (Bilibili, YouTube, browser players) right beside your notes. Pause anytime to circle a diagram on the current frame and send it straight to chat.
  - Smart **4×3 active-region auto-capture** focuses on where the video is actually moving so static browser sidebars never fool it—working on both static slides and live motion demos, grabbing an instant opening frame plus a 1-click **Snap Now** button. Every saved frame shows up as a clickable timeline thumbnail (tap to annotate again, or hit the trash icon when a frame isn't worth keeping).

- **Hands-On Interactive Labs (`/lab`) & Time-Travel Rollback**
  - Sometimes a wall of prose just won't click. Type **`/lab`** (or let the tutor pitch the idea) and watch it craft an offline, hand-drawn interactive card tailored to the concept—step-by-step simulators, live SVG/Canvas visualizers, fault-diagnosis benches, code tracers, or practice trackers.
  - Want a tweak? Ask the AI to patch the card live—and if an experiment goes sideways, jump back in 1 click with built-in revision history. External links inside interactive cards open cleanly in your system browser.
  - Arrange your study cards freely across a resizable 3-column workbench (`1×1`, `2×1`, `1×2`, `2×2`, press `R` while dragging to cycle sizes, pin keepers in place, and tidy gaps in one click).

- **Mount Your Existing Library Without Duplicating Gigabytes**
  - Point MarkLoop at local files or whole book/course folders (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `Markdown`, `SRT`, images, audio, and video) with zero file copying—plus 1-click **Read PDF** and **Video Companion** launchers right in a tidy, collapsed-by-default source bar.
  - Pull in web articles, `llms.txt` docs, or GitHub repos as offline Markdown snapshots, search across everything with built-in full-text indexing, toggle sources per question, and ask for strict grounded answers with inline citations.

- **An AI Tutor That Remembers, Stops on a Dime, & Learns New Tricks**
  - **Multi-session chat history & `/resume`**: Both card chats and the Home Command Bar (`Ctrl+K`) keep full session histories—hit **+ New Chat** anytime, hop back into older threads from the **History** popover or `/resume`, and use `/clear` without fear because it quietly archives the previous chat instead of erasing it.
  - Watch the model's live thinking stream with an elapsed timer; hit `Esc` to stop (unsent prompts bounce right back to the box), `Enter` to steer mid-reply, or `Ctrl+Enter` to queue your next question.
  - **12 built-in `/` commands** (`/card`, `/lab`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/resume`, `/compact`, `/clear`), plus your own custom commands from `vault/skills/*.md`, `@` mentions, HTTP/stdio **MCP servers**, and approval-gated Python tools in `vault/tools/` (see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)).
  - **BYOK with zero lock-in**: Connect DeepSeek, OpenAI, Anthropic Claude, Google Gemini, local Ollama, or any OpenAI-compatible endpoint—with 1-click live **Fetch Models** for both primary and vision slots.

- **One Desk Across Windows, iPad & Android (Even Offline)**
  - Standalone Windows desktop app with zero-C-drive portable mode, a **system tray** with customizable close behavior (ask / hide to tray / quit), always-on-top floating desktop sticky notes with a live pin toggle, FSRS spaced repetition, and one-time remote passwords that auto-hide as soon as you copy them.
  - **iPad Fullscreen PWA**: Open MarkLoop's LAN QR link or your personal remote HTTPS URL in iPad Safari and tap **Share → Add to Home Screen** for fullscreen offline studying with Apple Pencil.
  - **Android `.apk` & Conflict-Safe Sync**: Install the Android app from GitHub Releases and point it at your PC. Sketch on your iPad offline on the subway while making edits on your PC—when they reconnect, ink strokes merge cleanly side-by-side instead of clobbering each other.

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
│   ├── public/            # Web App Manifest, Service Worker, and touch icons for iPad/mobile PWA
│   └── src/locales/       # Decoupled Chinese / English i18n dictionaries (os & workbench)
├── apps/desktop/          # Electron desktop shell (in-process server, system tray, native pickers, window capture, floating stickies)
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

### 2. Configure an API key (BYOK)
Copy `.env.example` to `.env`, or enter your API key in **Settings** after launching:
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

### 6. Prebuilt Downloads (Windows & Android) & iPad PWA
- **Windows & Android Downloads**: Grab **`MarkLoop-Windows-Setup.exe`** (installer), **`MarkLoop-Windows-Portable.zip`** (unzip-and-run portable edition with `portable.flag` enabled), or **`MarkLoop-Android.apk`** directly from [GitHub Releases](https://github.com/DiorsYou/MarkLoop/releases). On Android, open **Settings → Sync & Remote Access** and enter your PC's LAN or remote HTTPS address to sync.
- **iPad PWA**: Open MarkLoop's LAN or remote HTTPS URL in Safari → **Share** → **Add to Home Screen** for fullscreen Apple Pencil studying and offline sync.

## Custom Slash Commands (`vault/skills/*.md`)

Drop any Markdown file into `<vault>/skills/<name>.md` to register a `/<name>` command:

```markdown
# Mistake Review
Summarize the 3 most common edge-case pitfalls from the current card and my highlights, then ask 2 short check questions.
```

## About This Project

MarkLoop grew out of a real everyday study itch—wanting one quiet local desk where you can read papers, watch lectures, scribble all over the margins, and bounce ideas off an AI without juggling five tabs. It is a living desk built side-by-side by a human (setting direction, breaking things, and nitpicking every corner) and **Gemini Neon**, continuously evolving as we study with it—MIT open-source and ready for you to fork, tweak, and grow into your own.

## License

MIT
