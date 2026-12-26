<div align="center">

# 圈圈划划 · MarkLoop

A local-first personal learning workspace and desktop app with an integrated AI study assistant.

[English](./README.md) · [简体中文](./README.zh-CN.md) · [`llms.txt`](./llms.txt)

</div>

---

**MarkLoop (圈圈划划)** is an open-source, local-first learning workspace with built-in Chinese / English (`中文` / `EN`) UI switching. Your workspaces, cards, annotations, study plans, sticky notes, and reference indexes stay locally on disk, while you connect whichever model API you prefer (BYOK) and sync across desktop, iPad, and Android.

## Screenshots

**Home Workspace**
![Home Workspace](./docs/images/home-en.png)

**Three-Column Study Workbench**
![Three-Column Study Workbench](./docs/images/workbench-en.png)

**Dark Chalk Theme**
![Dark Chalk Theme](./docs/images/workbench-dark-en.png)

## Features

- **Unified Vector Ink Annotation & Automatic AI Awareness**
  - Sketch and annotate directly over Markdown cards, local PDF pages, interactive HTML cards, and paused video frames using a collapsible **4-edge magnetic ink dock** (drag to snap to left, right, top, or bottom; starts tucked cleanly on the edge).
  - Includes distinct **pencil**, **gel pen**, **highlighter**, shapes (`line`, `arrow`, `ellipse`, `rect`), whole-stroke **eraser**, 5 colors, 3 stroke widths, Undo/Redo, and **Apple Pencil / stylus palm rejection** (`pointerType === 'pen'` draws immediately while fingers scroll).
  - Markdown and PDF text selections open a floating bubble for 4-color highlights, **highlight / underline / wavy** styles, inline margin notes, sticky pinning, or sending to chat—with no permanent bar blocking the reading view.
  - The AI assistant automatically perceives your circled excerpts, margin notes, and strokes on the active card (`read_card_annotations` tool + automatic vision snapshot when a vision-capable model is configured), without requiring a manual send button.

- **Offline Local PDF Reader & Video Companion**
  - Open any mounted local `.pdf` directly inside the workbench via an offline bundled `pdfjs-dist` worker (zero external CDN requests) with HTTP `206 Range` streaming, lazy high-DPI page rendering, outline navigation, selectable text, and zero-offset normalized page-level ink (`pdf:<cardId>:p<n>`).
  - Play mounted local videos (`.mp4`, `.webm`, `.mkv`, `.mov`, `.avi`) via `206 Range` streaming with `.srt`/`.vtt` notes, pause to circle formulas/diagrams on the current frame and send to the assistant, or capture a desktop course window/screen directly in Electron with optional frame-change auto-notes and Whisper speech-to-text.

- **Subject Workspaces & Resizable Card Grid**
  - Organize study materials by subject inside a resizable 3-column workbench: reading/PDF/interactive/video surface on the left, AI assistant in the middle, and a flexible card grid with a spacious card creator modal on the right.
  - Cards support Markdown with highlights/notes, local PDF reader cards, interactive HTML cards (persistent state, AI-assisted live patching, 1-click revision rollback), and video companion cards.
  - Adjust card grid sizes (`1×1`, `2×1`, `1×2`, `2×2`), rotate through all 4 sizes (`R` while dragging), pin important cards in place, drag to reorder, and tidy empty grid gaps with one click.

- **Local Multimedia & Online Reference Library**
  - Link local files or entire directories directly without copying (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `HTML`, `Markdown`, `SRT`, `PNG`, `JPG`, `GIF`, `WEBP`, `MP3`, `WAV`, `M4A`, `MP4`, `AVI`, `MKV`, `MOV`, `WEBM`, etc.), with a collapsed-by-default deduplicated reference bar and 1-click `Read PDF` / `Video Companion` entry buttons.
  - Import webpages, `llms.txt` documentation indexes, and GitHub repositories as offline Markdown snapshots (with SSRF protection against private network targets), or let the assistant save structured notes into any library via `save_reference_note`.
  - Search across enabled references using a hybrid SQLite FTS5 / BM25 index, toggle individual sources per question, and optionally restrict answers to the reference library with inline `[n: source · location]` citations.

- **Controllable AI Study Assistant, MCP Client & Custom Tools**
  - Live thinking-stream viewer with elapsed timer and real-time tool-drafting activity badges; stop generation anytime (`Esc`, restoring unsent prompts), steer mid-stream (`Enter`), or queue the next turn (`Ctrl+Enter`). Adjust per-turn thinking effort (`low` / `medium` / `high`), edit and resend, regenerate, rewind, or save any reply as a card or sticky note.
  - Built-in `/` slash commands (`/card`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/compact`, `/clear`), custom commands from `vault/skills/*.md`, `@` mentions, and safe workspace UI actions.
  - Connect external HTTP or stdio **MCP servers** (API keys stripped from stdio child processes), or let the assistant draft approval-gated custom Python tools in `vault/tools/` (see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py) for a multi-source stdin/stdout JSON example).
  - Automatically queries `/v1/models` to detect context limits and vision support across DeepSeek, OpenAI-compatible endpoints, OpenAI, Anthropic Claude, Google Gemini, and local Ollama.

- **Desktop App, System Tray, iPad PWA, Android APK & Delta Sync**
  - Standalone Windows Electron desktop app with portable mode (storing all data beside the `.exe`), **system tray** with configurable close behavior (`Ask` / `Hide to Tray` / `Quit`), always-on-top floating desktop sticky notes with live pin toggle, and FSRS spaced repetition.
  - **Bidirectional Delta Sync & Offline IndexedDB**: incremental revision tracking (`GET /api/sync/snapshot`, `GET /api/sync/changes`, `POST /api/sync/push`) with conflict-safe **stroke-set union merge** so simultaneous PC and iPad/mobile annotations merge cleanly instead of overwriting each other.
  - **iPad Fullscreen PWA**: open your PC's LAN URL (via QR code) or your remote HTTPS URL in iPad Safari and tap **Share → Add to Home Screen** for fullscreen standalone mode, offline reading/sketching, and Apple Pencil ergonomics.
  - **Android `.apk` & Windows Releases**: packaged automatically in GitHub Actions (`.github/workflows/release.yml`) on every push to `main` or `v*` tag, publishing `MarkLoop-Windows-Setup.exe`, `MarkLoop-Windows-Portable.zip`, and `MarkLoop-Android.apk` directly to GitHub Releases; set your PC LAN URL or remote HTTPS URL in Settings to sync.

## Project Structure

```text
MarkLoop/
├── packages/shared/       # Shared TypeScript types (workspaces, cards, ink annotations, sync DTOs, desktop bridge)
├── apps/server/           # Hono + Node.js local server, VaultStore, delta sync, 206 Range media streaming, and agent loop
│   └── src/
│       ├── vault/         # File-based storage, annotations, sync-meta, SQLite FTS5 index, FSRS scheduling, revisions, preferences, vault/tools
│       ├── llm/           # Multi-provider BYOK router and model capability detection
│       └── harness/       # Context assembly, tool/skill/custom-tool registries, MCP client, diagnostics, extractors, library index, web ingestor, transcriber
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand frontend + offline PDF reader + PWA + IndexedDB sync client
│   ├── public/            # Web App Manifest, Service Worker, and touch icons for iPad/mobile PWA
│   └── src/locales/       # Decoupled Chinese / English i18n dictionaries (os & workbench)
├── apps/desktop/          # Electron desktop shell (in-process server, system tray, native dialogs, window capture, floating stickies)
├── apps/mobile/           # Capacitor Android shell config wrapping apps/web/dist
├── .github/workflows/     # GitHub Actions Windows + Android Release workflow (release.yml)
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
Copy `.env.example` to `.env`, or enter your API key in the **Settings** dialog after launching:
```bash
cp .env.example .env
```
Fresh clones start with an empty workspace. If you want to explore sample content, click **Load Demo Workspace** on the empty home screen.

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
For portable mode on any drive (storing all cache and vault data inside `<dir>\MarkLoopData` without writing to `AppData`):
```bash
node apps/desktop/scripts/install-local.mjs --dir D:\MarkLoop --portable
```

### 6. iPad PWA & Android APK
- **iPad**: Open MarkLoop's LAN or remote HTTPS URL in Safari → **Share** → **Add to Home Screen** to launch fullscreen with Apple Pencil support and offline IndexedDB sync.
- **Android APK**: Run the **Build Android APK** workflow manually under the repository's **Actions** tab (or push a `v*` tag to attach `MarkLoop-Android.apk` to a GitHub Release), install the APK, and enter your PC's LAN or remote HTTPS address in **Settings → Sync & Remote Access**.

## Custom Slash Commands (`vault/skills/*.md`)

Add any Markdown file to `<vault>/skills/<name>.md` to register a `/<name>` command:

```markdown
# Mistake Review
Summarize the 3 most common edge-case pitfalls from the current card and my highlights, then ask 2 short check questions.
```

## License

MIT
