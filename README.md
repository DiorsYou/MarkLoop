# 圈圈划划 · MarkLoop

**MarkLoop (圈圈划划)** is a local-first AI Learning OS & transparent Mini Agent Harness built in a tactile Clean Manga Pencil-Ink aesthetic. Study from zero-copy local ebook folders, online URLs/GitHub docs, interactive HTML widgets, and video transcripts — with Coding-Agent-grade `/skills`, `@mentions`, interrupt-and-steer streaming, NotebookLM-style multi-source citations, and FSRS spaced repetition (`防遗忘复习`).

---

## Core Features

- **Level 0 Freeform OS Harness (`Ctrl+K` / `Cmd+K`)**
  - Direct OS-level AI command bar backed by 16 audited tools (`list_plugins`, `create_plugin`, `create_card` in native Markdown or self-contained `interactive-html`, `update_sticky_note`, `link_local_reference`, plan management, and more).
  - Turn any sticky note into a live knowledge plugin, study card, or interactive mini-app in one click (`交给 AI`) and automatically bind the sticky's `直达 ↗` portal.
- **3-Level Sticky Notes (`手账便签`)**
  - **Level 1**: Pin-to-top with delete lock (`Pin`) + inline **`挂接入口`** portal binder linking any sticky directly to a plugin or card.
  - **Level 2**: Workbench floating sticky popover (`固定便签`) accessible while studying.
  - **Level 3**: **`钉在桌面`** always-on-top floating manga sticky window (native frameless `alwaysOnTop` window in Electron Desktop, and Chrome/Edge Document Picture-in-Picture in browsers).
- **Tactical Backpack Bento Grid & Resizable 3-Column Workbench**
  - Smooth pointer-draggable 3-column workbench (`Knowledge Surface` | `Agent Pane` | `Bento Card Wall`) with iframe drag-shield and 1-click right-wall collapse.
  - Tactical Backpack inventory slots (`1×1`, `2×1`, `1×2`, `2×2`), live rotation (`R` while dragging), card pin/lock (`已钉住`), inline 2-click safe delete, drag-to-swap, and deterministic 2D bin-packing (`一键整理背包`).
- **NotebookLM-Grade Multi-Source Library & Strict Grounding**
  - **Zero-Copy Local Mounting**: Mount huge local folders or files (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `HTML`, `MD`, `SRT`, `MP4`, etc.) without duplicating gigabytes of data; token-safe TOC / search / chunk extraction via `extract_file.py`.
  - **Online URL Ingestor**: SSRF-guarded ingestion of webpages, `llms.txt` documentation indexes, and GitHub repositories as offline Markdown snapshots.
  - **Cross-Source Search & Citations**: Hybrid `node:sqlite` FTS5 + fail-soft JS BM25 `LibraryIndex`, per-source enable/disable checkboxes, `search_library` tool, and **`仅据资料库溯源`** strict grounding mode with inline `[n: source · location]` citations.
- **Coding-Agent Interaction & Dynamic 1M+ Model Capabilities**
  - Real `AbortSignal` mid-stream **`停止 (Esc)`** and seamless **Interrupt-and-Steer** (`Enter` to interrupt and redirect mid-reply, `Shift+Enter` for newline).
  - Pluggable **`/` Learning Skills** (`SkillRegistry` with 9 built-ins: `/card`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/clear` + custom user Markdown skills dropped into `vault/skills/*.md`).
  - **`@` Context Mentions** (`@卡片`, `@参考资料`, `@便签`) and inline clickable live tool activity pills opening the **X-Ray Harness Inspector** (context token budget, KV-cache prefix stability, and permission gate trace).
  - **Dynamic Capability Auto-Detect**: Queries `/v1/models` for physical context window (up to `1M+` tokens), max output, and native vision support (`主模型原生支持看图`), with 3-tier context budget presets (`敏捷 128K` / `长文 50%` / `吃满极限 100%`).
- **Spaced Repetition (`防遗忘复习`) & Standalone Windows Desktop + LAN Mobile PWA**
  - Built-in FSRS scheduling (`记忆巩固（防遗忘）`) with daily review queue.
  - Standalone Windows Electron executable (`apps/desktop`) with embedded in-process server, native OS file/folder pickers, and same-Wi-Fi LAN QR code sync on port `3456`.

---

## Architecture

```text
MarkLoop/
├── packages/shared/       # Shared TypeScript contracts (cards, plugins, skills, settings, desktop bridge)
├── apps/server/           # Hono + Node.js backend, local VaultStore, Mini Agent Harness
│   └── src/
│       ├── vault/         # File-based VaultStore + SQLite FTS5 card search + FSRS scheduling
│       ├── llm/           # Multi-provider router (OpenAI-compatible / DeepSeek / Anthropic / Google / Ollama) + capability auto-detect
│       └── harness/       # ContextEngine, ToolRegistry, SkillRegistry, ExtractorRegistry, LibraryIndex, web-ingestor, agent-loop
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand + @dnd-kit frontend (PWA)
└── apps/desktop/          # Standalone Electron desktop wrapper (in-process server, native dialogs, always-on-top stickies)
```

---

## Quickstart

### Prerequisites
- **Node.js 22+** (Node 24 recommended)
- **Python 3.10+** (optional, enables rich PDF / EPUB / DOCX / XLSX structured extraction via `extract_file.py`)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure API Key (BYOK)
Copy `.env.example` to `.env` (or configure directly inside the app's **设置** modal):
```bash
cp .env.example .env
```
Supported environment variables:
- `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_PRIMARY_MODEL`, `DEEPSEEK_REASONER_MODEL`
- Optional separate vision endpoint (auto-skipped when your primary model natively supports vision): `VISION_PROVIDER`, `VISION_API_KEY`, `VISION_BASE_URL`, `VISION_MODEL`
- Server binding: `PORT` (default `3456`), `HOST` (default `0.0.0.0`), `VAULT_DIR` (optional custom local data path)

> All user data (`vault/`) and `.env` files stay strictly local on your machine and are excluded from Git.

### 3. Run in Development Mode (Web + API)
```bash
npm run dev
```
- Web UI: `http://localhost:5173`
- API Server: `http://localhost:3456`

### 4. Typecheck, Test & Production Build
```bash
npm run typecheck
npm test
npm run build
```

### 5. Standalone Windows Desktop App (Electron)
Install desktop build dependencies once:
```bash
npm --prefix apps/desktop install
```
Launch desktop app directly:
```bash
npm run desktop
```
Package a standalone Windows executable into `apps/desktop/release/win-unpacked/`:
```bash
npm run desktop:pack
```
Install the packaged Windows app cleanly into `%LOCALAPPDATA%\Programs\MarkLoop\`:
```bash
npm run desktop:install
```

---

## Custom Learning Skills (`vault/skills/*.md`)

Drop any Markdown file into `<vault>/skills/<name>.md` to register a custom `/<name>` slash command automatically:

```markdown
# 错题本复盘
请结合当前卡片和我的划重点，总结 3 个最容易踩的边界陷阱，并生成 2 道变式自测题。
```

---

## License

MIT
