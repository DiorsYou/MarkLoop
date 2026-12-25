<div align="center">

# 圈圈划划 · MarkLoop

**Local-First AI Learning OS, Open-Source NotebookLM Alternative & Transparent Agent Harness**

[English](./README.md) · [**简体中文**](./README.zh-CN.md) · [AI / LLM Guide (`llms.txt`)](./llms.txt)

![Local-First](https://img.shields.io/badge/Local--First-100%25%20Private-1E1D1B?style=flat-square)
![Electron Desktop](https://img.shields.io/badge/Desktop-Electron%20%2B%20LAN%20PWA-2F80ED?style=flat-square)
![BYOK Multi-Model](https://img.shields.io/badge/Models-DeepSeek%20%7C%20OpenAI%20%7C%20Claude%20%7C%20Gemini%20%7C%20Ollama-27AE60?style=flat-square)
![License MIT](https://img.shields.io/badge/License-MIT-F2C94C?style=flat-square)

</div>

---

**MarkLoop (圈圈划划)** is an open-source, **local-first AI learning operating system** and standalone Electron desktop app built in a tactile Clean Manga Pencil-Ink sketchbook aesthetic.

Unlike static note apps or black-box AI chat wrappers, MarkLoop combines a **transparent Mini Agent Harness** (16 audited tools, X-Ray context/KV-cache inspector, Coding-Agent-style interrupt-and-steer, pluggable `/` Learning Skills & `@` mentions) with a **NotebookLM-grade multi-source library** (zero-copy local PDF/EPUB/book folders, webpages, `llms.txt`, and GitHub repos with SQLite FTS5 cross-source citations), **tactical backpack Bento knowledge cards**, **always-on-top desktop sticky notes**, and **FSRS spaced repetition**.

---

## Why MarkLoop? (Comparison)

| Capability | **MarkLoop (圈圈划划)** | Google NotebookLM | Obsidian + AI Plugins | Anki |
| :--- | :---: | :---: | :---: | :---: |
| **100% Local-First & Private Vault** | Yes (zero server, files stay on disk) | Cloud-only | Yes | Yes |
| **Zero-Copy Huge Book Folders (PDF/EPUB/DOCX/XLSX)** | Yes (TOC → Search → Chunk, no duplication) | Upload limit | Manual plugins | No |
| **Web / `llms.txt` / GitHub Repo Offline Library + Citations** | Yes (`SQLite FTS5` + `[n: source]` strict grounding) | Web & YouTube | Plugin-dependent | No |
| **Interactive AI-Forged Widgets (HTML Sandboxes & Labs)** | Yes (persistent `localStorage` bridge + live telemetry) | No | Limited | Limited |
| **Coding-Agent Interrupt, Steer, `/` Skills & `@` Mentions** | Yes (built-in + custom `vault/skills/*.md`) | No | Partial | No |
| **Transparent Agent Harness X-Ray (Tools, Gate, KV Cache)** | Yes | No | No | No |
| **FSRS Spaced Repetition + Always-on-Top Desktop Stickies** | Yes (built-in) | No | Plugin-dependent | Cards only |
| **BYOK Multi-Model (DeepSeek / 1M+ Context / Local Ollama)** | Yes (auto-detects `1M+` limits & native vision) | Gemini-only | Plugin-dependent | No |

---

## Core Features

### 1. Level-0 Freeform OS Harness (`Ctrl+K` / `Cmd+K`)
- Command your entire learning OS from a single freeform prompt bar backed by **16 audited tools** (`list_plugins`, `create_plugin`, `create_card` for native Markdown or self-contained `interactive-html` mini-apps, `update_sticky_note`, `link_local_reference`, study plan management, and more).
- **Sticky-to-Harness (`交给 AI`)**: Scribble a raw idea on any sticky note and click once to let the AI build a full knowledge card, interactive sandbox, or study plan — then automatically bind the sticky note's `直达 ↗` quick-jump portal to what it created.

### 2. NotebookLM-Style Multi-Source Library & Strict Grounding
- **Zero-Copy Local Mounting**: Select giant local folders or files (`PDF`, `EPUB`, `DOCX`, `XLSX`, `CSV`, `HTML`, `MD`, `SRT`, `MP4`, etc.) via native OS dialogs without copying gigabytes. The Harness reads huge books safely via `toc → search → chunk`.
- **Online Knowledge Ingestor**: SSRF-safe ingestion of webpages, documentation `llms.txt` / `llms-full.txt`, and GitHub repositories into clean offline Markdown libraries.
- **Cross-Source Search & Citations**: Hybrid `node:sqlite` FTS5 + fail-soft BM25 `LibraryIndex`, per-source enable/disable checkboxes, `search_library` tool, and **Strict Grounding (`仅据资料库溯源`)** mode with inline `[1: source · location]` citations.

### 3. Coding-Agent-Grade Study Copilot
- **Real Interrupt & Mid-Stream Steer**: Never locks the input box while streaming. Press `Esc` (or click Stop) to abort via real `AbortSignal` while preserving partial output, or simply type a correction and press `Enter` to interrupt and redirect mid-thought (`Shift+Enter` for newline).
- **Pluggable `/` Learning Skills (`SkillRegistry`)**: 9 built-in skills (`/card`, `/plan`, `/sticky`, `/quiz`, `/feynman`, `/compare`, `/deep`, `/review`, `/clear`) plus auto-discovered custom Markdown skills in `vault/skills/*.md`.
- **`@` Context Mentions & Inline Tool Pills**: Type `@` to target any `@card`, `@reference`, or `@sticky`. Live tool execution pills appear inline above the reply and jump directly into the **X-Ray Harness Inspector** (token budget, KV-cache prefix stability, Permission Gate audit).
- **Dynamic 1M+ Model Capability Auto-Detect**: Reads real `/v1/models` limits (`limit.context`, `context_length`, `max_model_len`) and native multimodal vision (`modalities.input` image support), offering 3 context presets (`Agile 128K` / `Deep 50%` / `Max 100%`) and automatic native vision for video frame capture.

### 4. Resizable 3-Column Sketchbook, Tactical Backpack Grid & 3-Level Stickies
- **Resizable 3-Column Workbench**: Smoothly drag the comic book spine and right divider (with iframe drag-shield, double-click reset, and 1-click right-wall collapse).
- **Tactical Backpack Inventory Grid**: Cards occupy discrete `1×1`, `2×1`, `1×2`, or `2×2` slots. Resize on click, **press `R` while dragging** to rotate `2×1 ↔ 1×2`, **`Pin` lock slots** so they never move or get deleted, drag-to-swap, and run 1-click **2D bin-packing Auto-Pack (`一键整理背包`)**.
- **3-Level Sticky Notes**: Pin-to-top with delete lock + inline portal binder (`挂接入口`), workbench quick-glance drawer, and **Always-on-Top Desktop Floating Stickies (`钉在桌面`)** via native Electron frameless windows (or Chrome/Edge Document Picture-in-Picture).
- **Built-in FSRS Spaced Repetition (`防遗忘复习`) & LAN Mobile PWA**: Review cards on an optimal forgetting curve, and scan a local QR code on port `3456` to study seamlessly on your phone over Wi-Fi.

---

## Ideal Use Cases

- **Algorithm & Coding Prep**: Import interactive HTML problem checklists or notes, pair with `/feynman` and `/quiz` coaching, and track weak patterns via FSRS.
- **Technical Books & Paper Research**: Mount a 10 GB folder of PDF/EPUB textbooks or import GitHub repos / `llms.txt` docs for cross-book cited Q&A.
- **Long Video Courses**: Watch local lecture videos side-by-side with timestamped `.srt` Map-Reduce summaries and single-frame multimodal visual Q&A.
- **Finance, Languages & Arbitrary Self-Study**: Highlight key passages with multi-color manga highlighters, pin formulas to your Windows desktop, and let AI forge custom interactive simulators.

---

## Architecture

```text
MarkLoop/
├── packages/shared/       # Shared TypeScript contracts (plugins, cards, skills, capabilities, desktop bridge)
├── apps/server/           # Hono + Node.js backend, local VaultStore, transparent Mini Agent Harness
│   └── src/
│       ├── vault/         # File-based VaultStore + SQLite FTS5 + FSRS scheduling + zero-copy link store
│       ├── llm/           # Multi-provider BYOK router + dynamic 1M/vision capability resolver
│       └── harness/       # ContextEngine, ToolRegistry (16 tools), SkillRegistry, ExtractorRegistry,
│                          # LibraryIndex (FTS5/BM25), web-ingestor (URL/llms.txt/GitHub), agent-loop
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand + @dnd-kit frontend (PWA)
└── apps/desktop/          # Standalone Electron desktop app (in-process server, native dialogs, floating stickies)
```

---

## Quickstart

### Prerequisites
- **Node.js 22+** (Node 24 recommended for native `node:sqlite` FTS5)
- **Python 3.10+** (optional; enables rich PDF / EPUB / DOCX / XLSX structured extraction via `extract_file.py`)

### 1. Clone & Install
```bash
git clone https://github.com/DiorsYou/MarkLoop.git
cd MarkLoop
npm install
```

### 2. Configure Your API Key (BYOK)
Copy `.env.example` to `.env`, or configure directly inside the app's **Settings** modal:
```bash
cp .env.example .env
```
Supported providers: **DeepSeek**, **OpenAI-Compatible gateways**, **OpenAI**, **Anthropic Claude**, **Google Gemini**, and local **Ollama**.

> Fresh clones start with a **100% clean, empty workspace** — zero bundled personal data. Click **`载入官方演示示例`** on the empty home screen if you want to explore starter plugins.

### 3. Run in Development Mode (Web + API)
```bash
npm run dev
```
- Web UI: `http://localhost:5173`
- API Server: `http://localhost:3456`

### 4. Standalone Desktop App (Electron)
```bash
npm --prefix apps/desktop install
npm run desktop          # Launch desktop app directly
npm run desktop:pack     # Build standalone unpacked Windows executable
npm run desktop:install  # Build & install to %LOCALAPPDATA%\Programs\MarkLoop\
# Or install to any drive in portable mode (zero C:\ AppData writes):
node apps/desktop/scripts/install-local.mjs --dir D:\MarkLoop --portable
```

### 5. Typecheck, Test & Production Build
```bash
npm run typecheck
npm test
npm run build
```

---

## Custom Learning Skills (`vault/skills/*.md`)

Drop any Markdown file into `<vault>/skills/<name>.md` to register a custom `/<name>` command automatically:

```markdown
# Mistake Debrief
Review the current card and my highlights, identify the top 3 subtle edge-case traps, and quiz me with 2 follow-up variants.
```

---

## License

MIT — built for joyful, sovereign, local-first learning.
