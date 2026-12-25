<div align="center">

# 圈圈划划 · MarkLoop

A local-first personal learning workspace and desktop app with an integrated AI study assistant.

[English](./README.md) · [简体中文](./README.zh-CN.md) · [`llms.txt`](./llms.txt)

</div>

---

**MarkLoop (圈圈划划)** is an open-source, local-first learning workspace and standalone Electron desktop app with built-in Chinese / English (`中文` / `EN`) UI switching. Your workspaces, cards, study plans, sticky notes, and reference indexes stay locally on disk, while you connect whichever model API you prefer (BYOK).

## Screenshots

**Home Workspace**
![Home Workspace](./docs/images/home-en.png)

**Three-Column Study Workbench**
![Three-Column Study Workbench](./docs/images/workbench-en.png)

**Dark Chalk Theme**
![Dark Chalk Theme](./docs/images/workbench-dark-en.png)

## Features

- **Subject Workspaces & Resizable Card Grid**
  - Organize study materials by subject inside a resizable 3-column workbench: reading/interactive view on the left, AI assistant in the middle, and a flexible card grid on the right.
  - Cards support Markdown with inline highlighter marks, interactive HTML cards (with persistent local state, AI-assisted live patching, and 1-click revision rollback), and video companion notes.
  - Adjust card grid sizes (`1×1`, `2×1`, `1×2`, `2×2`), rotate through all 4 sizes (`R` while dragging), pin important cards in place (preventing accidental moves or deletion), drag to reorder, and tidy empty grid gaps with one click.
  - Customize reading preferences (language `中文` / `EN`, font scale, line height, eye-care paper tints, highlight color, and default thinking effort) from Settings or directly via the assistant, with 1-click reset to defaults.

- **Local Multimedia & Online Reference Library**
  - Link local files or entire directories directly without copying (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `HTML`, `Markdown`, `SRT`, `PNG`, `JPG`, `GIF`, `WEBP`, `MP3`, `WAV`, `M4A`, `MP4`, `AVI`, `MKV`, `MOV`, `WEBM`, etc.). Large documents are inspected incrementally via table of contents, keyword search, and targeted chunks.
  - Import webpages, `llms.txt` documentation indexes, and GitHub repositories as offline Markdown snapshots (with SSRF protection against private network targets), or let the assistant save structured research notes into any library via `save_reference_note`.
  - Search across enabled references using a hybrid SQLite FTS5 / BM25 index, toggle individual sources on or off per question, and optionally restrict answers to the reference library with inline `[n: source · location]` citations.

- **Video & Window Capture Study Companion**
  - Play local videos with `.srt` / `.vtt` timestamped notes, or capture a desktop course window / screen directly inside the Electron app.
  - Optional frame-change detection automatically captures slides when the screen settles and asks the assistant to record timestamped highlight notes; optional Whisper speech-to-text transcribes audio slices into searchable notes.

- **Controllable AI Study Assistant, MCP Client & Custom Tools**
  - Stop generation at any time (`Esc`, restoring unsent prompts back to the input box), send a follow-up mid-stream (`Enter`) to redirect, or queue the next message (`Ctrl+Enter`) to send automatically when the current reply finishes (`Shift+Enter` for a new line). Adjust per-turn thinking effort (`low` / `medium` / `high`), edit and resend, regenerate, rewind to an earlier turn, or save any reply directly as a card or sticky note.
  - Built-in `/` slash commands (`/card`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/compact`, `/clear`), plus custom user commands loaded automatically from `vault/skills/*.md`.
  - Use `@` to explicitly reference cards, source files, or sticky notes. The assistant can also perform safe workspace UI actions (open a workspace/card, toggle theme, collapse the card grid, enter fullscreen focus, or start a focus timer).
  - Connect external HTTP or stdio **MCP servers** (with API keys stripped from stdio subprocesses) so their tools appear alongside built-in tools; when encountering an unsupported local format or external API query, the assistant can draft an approval-gated Python tool persisted in `vault/tools/` (see [`examples/tools/paper_search.py`](./examples/tools/paper_search.py) for a multi-source stdin/stdout JSON example) and save curated outputs via `save_reference_note`.
  - Tool calls, permission checks, token usage, and sanitized runtime diagnostics (recent error ring buffer and boot log tail) are inspectable from the X-Ray drawer and Settings.
  - Automatically queries `/v1/models` to detect model context limits and native image input support (BYOK: DeepSeek, OpenAI-compatible endpoints, OpenAI, Anthropic Claude, Google Gemini, and local Ollama).

- **Plans, Sticky Notes, Spaced Repetition & Remote Access**
  - Home screen includes a freeform AI command bar (`Ctrl+K`), daily checklist, and sticky notes that can be pinned, linked directly to any workspace or card, or popped out into always-on-top desktop windows.
  - Built-in spaced repetition review scheduling powered by FSRS.
  - Runs in the browser, as a standalone Windows Electron desktop app (including portable mode with all data stored beside the executable), over local Wi-Fi via QR code, or remotely over your own external URL (e.g., Tailscale, Cloudflare Tunnel, or a reverse proxy) protected by an access password.

## Project Structure

```text
MarkLoop/
├── packages/shared/       # Shared TypeScript types (workspaces, cards, skills, settings, desktop bridge)
├── apps/server/           # Hono + Node.js local server, VaultStore, reference extractors, and agent loop
│   └── src/
│       ├── vault/         # File-based storage, SQLite FTS5 card index, FSRS scheduling, revisions, preferences, vault/tools
│       ├── llm/           # Multi-provider BYOK router and model capability detection
│       └── harness/       # Context assembly, tool/skill/custom-tool registries, MCP client, diagnostics, extractors, library index, web ingestor, transcriber
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand frontend
│   └── src/locales/       # Decoupled Chinese / English i18n dictionaries (os & workbench)
├── apps/desktop/          # Electron desktop shell (in-process server, native dialogs, window capture, floating stickies)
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

## Custom Slash Commands (`vault/skills/*.md`)

Add any Markdown file to `<vault>/skills/<name>.md` to register a `/<name>` command:

```markdown
# Mistake Review
Summarize the 3 most common edge-case pitfalls from the current card and my highlights, then ask 2 short check questions.
```

## License

MIT
