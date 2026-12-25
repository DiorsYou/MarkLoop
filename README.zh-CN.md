<div align="center">

# 圈圈划划 · MarkLoop

**本地优先的开源 AI 学习操作系统 · NotebookLM 本地替代 · 可透视 Agent Harness 桌面应用**

[English](./README.md) · **简体中文** · [AI / 大模型检索说明 (`llms.txt`)](./llms.txt)

![Local-First](https://img.shields.io/badge/本地优先-100%25%20私有数据-1E1D1B?style=flat-square)
![Electron Desktop](https://img.shields.io/badge/双端形态-Electron%20桌面程序%20%2B%20局域网%20PWA-2F80ED?style=flat-square)
![BYOK Multi-Model](https://img.shields.io/badge/BYOK%20多模型-DeepSeek%20%7C%20OpenAI%20%7C%20Claude%20%7C%20Gemini%20%7C%20Ollama-27AE60?style=flat-square)
![License MIT](https://img.shields.io/badge/开源协议-MIT-F2C94C?style=flat-square)

</div>

---

**圈圈划划（MarkLoop）** 是一款采用**简洁漫画铅笔手账风**设计的开源、本地优先 **AI 学习操作系统（Learning OS）** 与独立桌面程序。

它不是死板的静态笔记，也不是黑盒聊天套壳——而是把 **透明可透视的 Mini Agent Harness**（16 个带权限审计的工具、X-Ray 上下文/KV 缓存透视窗、Coding Agent 同款打断与插话、可插拔 `/` 学习技能与 `@` 点名引用）、**NotebookLM 级多源资料库**（零拷贝挂载本地大体积电子书文件夹、网页/`llms.txt`/GitHub 离线抓取、SQLite FTS5 跨全库溯源引用）、**战术背包式知识卡片墙**、**桌面悬浮置顶便签** 以及 **FSRS 科学防遗忘复习** 融合在同一张翻开的漫画书页里。

---

## 为什么选择「圈圈划划」？（横向对比）

| 核心能力 | **圈圈划划 (MarkLoop)** | Google NotebookLM | Obsidian + AI 插件 | Anki |
| :--- | :---: | :---: | :---: | :---: |
| **100% 本地优先、零远程服务器** | 支持（所有数据留在你本机） | 仅云端 | 支持 | 支持 |
| **零拷贝挂载本地大书库（PDF/EPUB/Word/Excel）** | 支持（先查目录再按章翻页，不爆上下文） | 单文件/数量受限 | 依赖零散插件 | 不支持 |
| **网页 / `llms.txt` / GitHub 仓库离线抓取 + 溯源引用** | 支持（`SQLite FTS5` 跨库检索 + `[1: 来源]`） | 网页 / YouTube | 依赖第三方插件 | 不支持 |
| **AI 现场生成互动学习沙箱（HTML 活卡片）** | 支持（内置持久化存储桥 + 进度遥测直连 AI） | 不支持 | 有限 | 有限 |
| **Coding Agent 级打断、边跑边插话、`/` 技能与 `@` 引用** | 原生支持（含 `vault/skills/*.md` 自定义技能） | 不支持 | 部分支持 | 不支持 |
| **可透视 Agent Harness X-Ray（工具链 / 权限门控 / KV 缓存）** | 原生内置 | 不支持 | 不支持 | 不支持 |
| **FSRS 科学防遗忘复习 + Windows 桌面悬浮置顶便签** | 原生内置 | 不支持 | 依赖插件 | 仅记忆卡 |
| **BYOK 自由接模型（DeepSeek / 1M+ 长上下文 / 本地 Ollama）** | 自动探测真实 `1M+` 极限与原生看图 | 仅限 Gemini | 依赖插件 | 不支持 |

---

## 核心特色

### 1. OS 级自由 Harness 指令台（`Ctrl+K` 随时呼出）
- 在桌面首页直接用自然语言自由指挥全局 AI，底层驱动 **16 个经权限门控审计的真实工具**（新建学科知识库、生成原生漫画精读卡或**可交互 HTML 小实验沙箱**、管理今日计划、挂载本地书库、修改便签并自动挂接直达入口）。
- **便签一键「交给 AI」**：随手在便签记一句学习闪念，点一下 **「交给 AI」**，OS Harness 自动将其落地为卡片/互动工具/复习计划，并自动给这张便签挂上 `直达 ↗` 快捷入口。

### 2. NotebookLM 级多源资料库与严格溯源
- **本地大书零拷贝直连**：通过 Windows 原生文件/文件夹弹窗直接挂载整套大体积书库（`PDF` / `EPUB` / `DOCX` / `XLSX` / `CSV` / `HTML` / `MD` / `SRT` / `MP4` 等），不复制、不占重复硬盘；AI 通过 `toc（目录）→ search（跨页搜）→ chunk（切片精读）` 优雅翻阅几百页大书。
- **在线资料库一键离线化**：内置 SSRF 安全防护，支持把**单篇网页/技术博客**、现代文档站的 **`llms.txt` / `llms-full.txt`**、以及 **GitHub 开源仓库**一键抓取为干净的离线 Markdown 资料源。
- **跨全库检索与严格溯源**：混合 `node:sqlite` FTS5 + 纯 JS BM25 容错索引，每份资料带独立**勾选开关**；开启 **`仅据资料库溯源`** 后，AI 通过 `search_library` 跨全部已勾选资料作答，并附上 `[1: 来源 · 位置]` 溯源引用角标。

### 3. Coding Agent 级陪学体验
- **随时打断 & 边跑边插话（Steer）**：生成途中输入框绝不锁死！按 **`Esc`** 或点红色停止键立刻通过真实 `AbortSignal` 中止生成并保留前半段；或直接输入纠偏要求按 **`Enter`**（`Shift+Enter` 换行），自动打断并顺着你的插话立刻改向。
- **可插拔 `/` 学习技能（`SkillRegistry`）**：内置 9 大高频学习技能——`/card`（拆成新卡片）、`/plan`（排入今日计划）、`/sticky`（浓缩贴便签）、`/quiz`（苏格拉底出题）、`/feynman`（**费曼反向考核**）、`/compare`（跨卡串联对比）、`/deep`（切换深度推理模型）、`/review`（薄弱点复盘）、`/clear`（清空对话）；往 `vault/skills/*.md` 丢任意 Markdown 文件即可扩展你的专属 `/skill`。
- **`@` 精准点名 + 对话内实时工具胶囊**：敲 `@` 自由点名 `@卡片`、`@资料` 或 `@便签`；AI 调工具时在气泡上方实时展示执行胶囊，点击直达 **Harness X-Ray 透视窗** 查看上下文 Token 账本、KV Cache 前缀稳定命中状态与完整 JSON 工具轨迹。
- **动态模型上限探测（支持 1M+）与原生看图**：拉取 `/v1/models` 时自动识别模型真实物理窗口（如 `1,000,000` Token）与多模态视觉能力（主模型原生支持看图时，网课单帧截图免配额外视觉 API），提供 **`敏捷 128K` / `长文 50%` / `吃满极限 100%`** 三档一键切换。

### 4. 三栏自由拉伸 + 战术背包卡片墙 + 三层便签固定
- **三栏自由拖拽调宽**：自由拖动书脊线与右分割线（自带防 `iframe` 抢焦遮罩、双击复位、右侧卡片墙一键收起/展开）。
- **《三角洲 / 暗区》风格战术背包网格**：卡片拥有离散尺寸 **`1×1` / `2×1` / `1×2` / `2×2`**，点击改尺寸、**拖拽时按键盘 `R` 键实时旋转横竖**、图钉 **`Pin`** 锁格防误删防移动、卡片互拖换位，外加一键 **2D 装箱「一键整理背包」** 自动消除碎片空洞。
- **三层手账便签**：支持置顶防误删 + 自由 **`挂接入口`**、学习页顶栏随身抽屉、以及一键 **`钉在桌面`**（Electron 原生无框 Always-on-Top 悬浮小窗，浏览器端自动降级为 Chrome/Edge Document Picture-in-Picture 最上层置顶小窗）。
- **科学防遗忘复习（FSRS）+ 手机局域网 PWA**：卡片顶部一键按手感打卡，自动按遗忘曲线推入首页待复习队列；桌面端内置服务自带局域网二维码，手机同 Wi-Fi 扫码即刻无缝衔接。

---

## 典型学习场景

- **刷算法 / 面试复健**：导入刷题清单或题解资料，AI 提炼原生漫画卡片 + 互动打卡表，用 `/feynman` 和 `/quiz` 反向抽查边界条件。
- **啃大部头专业书 / 读论文**：零拷贝挂载整个本地 PDF/EPUB 文件夹，按章精读 + 跨书溯源检索 + 随时贴公式到桌面悬浮窗。
- **学开源项目 / 新技术栈**：直接导入官方 `llms.txt` 或 GitHub 仓库，一键生成学习路线与源码导读卡片。
- **刷几小时长网课**：左边播本地视频，导入 `.srt` 字幕自动分块出重点时间戳笔记，卡壳处单帧截图直接问 AI。

---

## 项目架构

```text
MarkLoop/
├── packages/shared/       # 前后端共享强类型协议（插件、卡片、技能、模型能力、桌面桥接）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore 与可透视 Mini Agent Harness
│   └── src/
│       ├── vault/         # 本地文件 VaultStore + SQLite FTS5 + FSRS 间隔调度 + 零拷贝挂载索引
│       ├── llm/           # 多模型 BYOK 路由（DeepSeek/OpenAI/Claude/Gemini/Ollama）+ 能力自动探测
│       └── harness/       # ContextEngine、ToolRegistry（16 工具）、SkillRegistry、ExtractorRegistry、
│                          # LibraryIndex（FTS5/BM25）、web-ingestor（网页/llms.txt/GitHub）、agent-loop
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand + @dnd-kit 前端（支持 PWA）
└── apps/desktop/          # Electron 独立桌面外壳（主进程内嵌服务、原生文件弹窗、桌面置顶悬浮便签）
```

---

## 快速开始

### 环境要求
- **Node.js 22+**（推荐 Node 24，原生启用 `node:sqlite` FTS5）
- **Python 3.10+**（可选；用于增强 PDF / EPUB / DOCX / XLSX 结构化目录与分页提取）

### 1. 克隆并安装依赖
```bash
git clone https://github.com/DiorsYou/MarkLoop.git
cd MarkLoop
npm install
```

### 2. 配置自己的 API Key（BYOK）
复制 `.env.example` 为 `.env`，或启动后直接在右上角 **设置** 弹窗中配置（支持 DeepSeek、OpenAI 兼容网关、OpenAI、Claude、Gemini、本地 Ollama）：
```bash
cp .env.example .env
```
> 首次克隆启动默认是 **100% 清空的纯净工作台**，不包含任何个人数据；如需快速体验，可点击空首页的 **「载入官方演示示例」**。

### 3. 启动浏览器开发模式
```bash
npm run dev
```
- 前端页面：`http://localhost:5173`
- 本地后端：`http://localhost:3456`

### 4. 启动或打包独立 Windows 桌面程序（Electron）
```bash
npm --prefix apps/desktop install
npm run desktop          # 开发态直接拉起桌面窗口
npm run desktop:pack     # 打包独立可执行文件到 apps/desktop/release/win-unpacked/
npm run desktop:install  # 打包并安装到 %LOCALAPPDATA%\Programs\MarkLoop\圈圈划划.exe
# 或安装到任意非 C 盘目录（绿色便携模式，缓存与数据全部跟随程序目录，零占 C 盘）：
node apps/desktop/scripts/install-local.mjs --dir D:\MarkLoop --portable
```

### 5. 类型检查、测试与生产构建
```bash
npm run typecheck
npm test
npm run build
```

---

## 自定义学习技能（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话里的 `/<文件名>` 快捷命令：

```markdown
# 错题本复盘
请结合当前卡片和我的荧光笔高亮，总结 3 个最容易踩的边界陷阱，并出 2 道变式题考我。
```

---

## 开源协议

MIT License
