<div align="center">

# 圈圈划划 · MarkLoop

把想学的东西收在同一张本地书桌上——可以请 AI 帮你整理入库、边学边问，不接 AI 也是顺手的离线学习手账。

✨ 人类定方向、挑毛病 · **氖基米（Gemini Neon）** 倾力打造

[English](./README.md) · **简体中文** · [`llms.txt`](./llms.txt)

</div>

---

> 🚧 **早期开发版本（Early WIP）**：项目正处于日常自用打磨阶段，细节还在持续迭代；桌面端与本地网页版为核心方向，Android 客户端、移动端离线同步与视频伴看均处于早期实验阶段。

**圈圈划划（MarkLoop）** 是一款开源、本地优先的个人学习工作台与独立桌面应用，内置中英文（`中文` / `EN`）一键切换。所有的知识库、卡片、本地资料索引、手写笔迹、对话历史、学习计划与便签都保存在你自己的硬盘里——不想配 API Key 时，直接离线当本地学习笔记本与 PDF 阅读器用；接上自己的大模型 API（BYOK）后，它更像一套可控的学习 Harness，不仅能帮你把新领域整理进书架、边读边画边提问，还能按你的需要自己长出互动实验卡、代码沙盒微插件和可复用的本地小工具。

## 界面预览

**首页工作台**
![首页工作台](./docs/images/home-light.png)

**三栏学习工作台**
![三栏学习工作台](./docs/images/workbench-light.png)

**暗色粉笔主题**
![暗色粉笔主题](./docs/images/workbench-dark.png)

## 主要特点

- **把想学的收在一处，不接 AI 也是顺手的本地学习手账**
  - 按主题整理成独立知识库与自由拼排的卡片网格（支持 `1×1`、`2×1`、`1×2`、`2×2` 尺寸切换、拖拽时按 `R` 轮换、图钉锁定与一键整理空位），搭配首页今日计划、可贴到桌面的置顶便签、FSRS 间隔复习提醒与离线 KaTeX 数学公式渲染。
  - **学习体验与防误删保护**：卡片顶栏支持纵向拖拽与一键折叠成单行标题栏；内置类苹果风格的**废纸篓**（软删除与一键恢复卡片）及**卡片与对话解耦**设计（删卡或切换卡片不会丢失对话记录）；附带 100% 本地记录的**复古学习印章本**，支持连续打卡统计与未解锁印章的实时数字进度徽标。
  - **纯离线零依赖也能完整使用**：不填任何 API Key，依然可以正常建库写卡片（含 KaTeX 公式）、读本地 PDF、用画笔圈画记批注、管计划与复习。
  - 接上自己的大模型后，在首页指令栏（`Ctrl+K`）或学科工作台直接说出想学的内容，就能让 AI 帮忙梳理成卡片或归档进资料库，学到卡壳随时追问。

- **随手圈圈划划，支持跨卡串联与按卡回溯历史**
  - 在 Markdown 精读卡、本地 PDF 页面或互动卡片上，使用**四边磁力吸附圈画工具栏**随时标注（支持左/右/上/下吸附、默认贴边收起；指针阅读与画笔状态解耦，收起面板时仍保留所选画笔；支持铅笔、水笔、荧光笔、几何图形，以及**类 GoodNotes 双模式三挡橡皮擦**，可在整笔擦除与局部涂擦之间切换）。
  - 选中文本即弹出轻量浮动条，支持 4 色**荧光底 / 下划线 / 波浪线**与行内批注，点空白自动隐身，不挡阅读视野（AI 也可通过 `add_card_highlight` 直接帮你在原文划重点）。
  - **不用截图发给 AI，且支持跨卡连续对话**：在左侧圈画或划重点后直接提问，AI 会自动感知你标注的内容与批注；可在**「本卡」**与**「全库串联」**（`plugin-<id>`）对话模式间一键切换，翻阅不同卡片时保持思路不断档；历史面板支持**全库按卡分类查看**（`/resume`）与**一键引用历史结论**到新卡对话，支持 AI 发出**可点击选项澄清卡片**（`ask_user_choices`），生成时可见实时思考过程，并支持 `Esc` 急停、`Enter` 中途改向、`Ctrl+Enter` 排队，以及 DeepSeek / OpenAI / Claude / Gemini / Ollama / 兼容接口的一键拉取可用模型。

- **自进化学习 Harness：微插件底座、`/codelab`、长期记忆与本地工具**
  - **自愈式 `/lab` 与 `/codelab` 互动微插件**：输入 `/lab` 或 `/codelab`，让 AI 构思离线手账风互动实验卡与多文件代码实验台（模拟器、代码运行台、SVG/Canvas 可视化画板、排障台、打卡表等）。每次生成或修补都会先经过 `vm.Script` 语法校验（`html-validator.ts`），支持局部多处精准热修（`patch_card_html` `edits[]`）与一键回退历史版本；卡片内 JS 报错会自动捕获并弹出**一键让 AI 修复**按钮。
  - **隔离临时代码沙盒与零 Token `LearningBridge` RPC**：`apps/server/src/harness/code-sandbox.ts` 在知识库局部 `.sandbox-runs/` 临时目录下执行多文件 `python`、`javascript`、`typescript`、`cpp`、`c` 代码（严格路径越界拦截、剥离全部密钥环境变量、超时整棵进程树强杀、运行完立即清理）。互动卡片可直接调用 `window.LearningBridge.runCode(...)` 与 `window.LearningBridge.callTool(...)` 运行代码或本地工具（点击运行不消耗任何大模型 Token），并自动把精简的 `lastRun` 运行输出与报错回传给右侧 AI 助教，同时继续支持 `openCard`、`pinSticky`、`addPlan`、`recordReview`、`askAI`、`reportState` 及 AI 反向操控 `onCommand`（`dispatch_widget_command`）；AI 自身也可直接调用 `run_code_sandbox` 工具验证代码。
  - **高自由度自造 Python 工具（支持设置中一键切回严格审批）**：AI 可读写 `vault/skills/*.md` 自定义斜杠命令、微调知识库人设（`update_plugin`），并编写或原地升级持久化在本地 `vault/tools/` 的 Python 小工具（示例见 [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)）。默认开启高自由度模式（`permissionGateEnabled: false`），AI 编写的自定义工具经静态安全扫描后可直接安装激活（运行时剥离全部密钥环境变量，并可随时在**「设置 → 本地工具库」**查看源码、停用或删除）；如需每次弹框人工审核，在设置中勾选**「自定义工具严格审批」**即可切回 Tier-2 审查模式。
  - **透明可编辑的长期学习记忆（`vault/memory.md`）与后台批处理**：跨知识库的学习偏好与薄弱点以纯文本存放在 `vault/memory.md`（动态尾段注入，不破坏前缀 KV 缓存，可在设置中随时编辑或清空）；支持可取消的后台批量制卡（`start_batch_card_extract`）、**13 个内置 `/` 命令**（`/card`、`/lab`、`/codelab`、`/plan`、`/sticky`、`/quiz`、`/feynman`、`/compare`、`/deep`、`/review`、`/resume`、`/compact`、`/clear`）、外部 HTTP / stdio MCP 服务器，以及实时同步上下文上限与精简阈值的 **X-Ray 透视面板**。

- **本地资料原地挂载、跨库检索与离线 PDF 精读**
  - 直接挂载硬盘上的单个文件或整套学习目录（支持 `PDF`、`EPUB`、`DOCX`、`XLSX`、`CSV`、`Markdown`、`SRT`、图片与音视频），**无需复制双份文件**；支持抓取网页、`llms.txt` 与 GitHub 仓库保存为离线 Markdown（`import_web_url`），并配合 SQLite FTS5 / BM25 在单库或**跨全部知识库**（`search_library('*')`）全文检索与行内引用定位。
  - 内置完全离线的本地 PDF 精读视图，支持高分屏按需懒加载、目录大纲跳转、文本划重点，以及随缩放对齐的逐页笔迹。
  - 也附带了实验性的本地视频与桌面窗口伴看截帧记笔记功能（支持暂停圈画当前帧与逐帧删除，仍在持续打磨中）。

- **桌面端、一键公网隧道、可选伴学桌宠与移动端离线模式**
  - **Windows 独立桌面端（核心方向）**：支持绿色便携模式（数据与缓存全部存放在程序旁 `MarkLoopData`，零 C 盘写入）、匹配主题的无闪烁最大化启动、系统托盘与自选关闭行为（每次询问 / 隐藏到托盘 / 直接退出）、始终置顶的桌面悬浮便签、外出访问密码复制即自动隐藏保护，以及贴合场景的原生右键菜单（输入框与设置弹窗仅显示标准剪切/复制/粘贴，非编辑学习区选中文本才会出现「引用并提问 AI」与「存为便签」）。
  - **一键桌面公网隧道（Cloudflare Tunnel）**：桌面端**「设置 → 手机与外出连接」**内置 `cloudflared` 托管器（`apps/desktop/lib/tunnel-manager.cjs`）：支持**固定域名（Named Tunnel）**（`TUNNEL_TOKEN` 仅通过子进程环境变量传递、不暴露在命令行参数中，支持直接粘贴整条 Cloudflare 安装命令自动提取纯净 Token，并支持本地 JSON 配置导入导出）与免账号**临时链接（Quick Tunnel）**（`https://*.trycloudflare.com`），支持开机自启隧道、托盘快捷开关、脱敏日志查看，并自动将实时公网地址接入二维码切换器。
  - **可选桌面悬浮桌宠（默认关闭、仓库零内置二次元图片）**：默认保持关闭且仓库中不预置任何角色立绘；需要陪伴时可自行上传本地透明背景 PNG/WebP 立绘（仅存在本机），支持角标面板或 Windows 桌面悬浮窗口与离线白噪音；另提供完全可选的**AI 灵动对话桌宠**（默认关闭零额度消耗，开启后可复用主模型 API 或配置独立轻量 API 与性格人设）。
  - **移动端独立离线模式与实验性 Android APK**：支持手机/平板浏览器通过 IndexedDB 独立离线运行（`apps/web/src/storage/` 与 `apps/web/src/runtime/`），按需选择指定知识库与电脑端同步；提供跟手 `SwipeTabPager` 横滑分页、统一返回栈、移动端底部圈画条、下拉刷新同步（`PullToRefresh`），以及纯离线时的独立 Blob Web Worker JS 运行兜底。手机浏览器也可直接通过局域网二维码或桌面端一键公网隧道扫码直连。

## 整体架构

```mermaid
flowchart LR
  subgraph clients["客户端与外壳"]
    C1["Windows Electron 桌面端 (托盘 / 一键隧道 / 可选桌宠)"]
    C2["本地网页版工作台 (桌面服务模式)"]
    C3["移动网页 / PWA / Android APK (独立离线 IndexedDB + 选择性同步)"]
  end

  subgraph surfaces["学习视图、移动端手势与 LearningBridge"]
    S1["Markdown / 离线 PDF / KaTeX + 废纸篓 + 卡片对话解耦"]
    S2["互动实验与 Code-Lab (LearningBridge.runCode / callTool / onCommand)"]
    S3["四边磁力圈画栏 + 双模式三挡橡皮擦 + 移动端底部圈画条"]
    S4["单卡与全库连续对话 + SwipeTabPager + 下拉同步 PullToRefresh"]
  end

  subgraph harness["自进化 AI 学习 Harness (apps/server/src/harness)"]
    H1["KV-Cache 稳定上下文引擎 + 动态 vault/memory.md 尾段"]
    H2["ToolRegistry + code-sandbox.ts (py / js / ts / cpp / c) + html-validator.ts"]
    H3["13 个内置命令 (/lab /codelab) + 跨库检索 search_library('*') + BatchJobManager"]
    H4["高自由度 / Tier-2 vault/tools/*.py + vault/skills/*.md + MCP 客户端"]
  end

  subgraph vault["本地优先存储、同步与 BYOK 路由"]
    V1["MarkLoopData (卡片 / 废纸篓 / 历史版本 / 多会话记录 / memory.md)"]
    V2["SQLite FTS5 检索 + FSRS + 选择性增量同步 + 浏览器 IndexedDB"]
    V3["6 家 BYOK 模型路由 (DeepSeek / OpenAI / Claude / Gemini / Ollama / 兼容接口)"]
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

## 目录结构

```text
MarkLoop/
├── packages/shared/       # 前后端共享 TS 类型（卡片、代码沙盒、隧道、桌宠 AI、圈画、同步）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore、增量同步与 AI 调度
│   └── src/
│       ├── vault/         # 本地存储、会话、圈画、memory.md、FTS5、FSRS、废纸篓与工具
│       ├── llm/           # 6 家 BYOK 模型路由与可用模型探测
│       └── harness/       # 上下文引擎、code-sandbox.ts、HTML 校验、批处理、命令、MCP 与工具集
├── apps/web/              # React 19 + Vite + Tailwind + Zustand 前端、PDF/KaTeX 与离线 PWA
│   ├── public/            # Web App Manifest、Service Worker 与应用图标
│   └── src/
│       ├── mobile/        # SwipeTabPager、PullToRefresh、统一返回栈与底部弹层
│       ├── runtime/       # WorkspaceDriver（serverDriver 与独立离线 localDriver + JS Worker）
│       ├── storage/       # 原生 IndexedDB 离线存储、按库选择性同步与存储清理
│       └── locales/       # 强类型语言词典（os 与 workbench；自用可在此新增语言）
├── apps/desktop/          # Electron 桌面外壳（托盘、右键菜单、悬浮便签与可选悬浮桌宠）
│   └── lib/               # tunnel-manager.cjs（cloudflared 固定/临时隧道托管）与窗口模板
├── apps/mobile/           # Capacitor Android 壳配置与图标脚本（复用 apps/web/dist）
├── .github/workflows/     # Windows 与 Android 打包配置
├── examples/tools/        # 自定义 Python 工具协议示例
└── docs/images/           # 中英文说明文档截图
```

> 如需自用扩展其他界面语言，复制 `apps/web/src/locales/os.en.ts` 与 `apps/web/src/locales/workbench.en.ts` 翻译，并在 `packages/shared/src/index.ts` 扩展 `AppLocale`、在 `apps/web/src/lib/i18n.ts`（及 `i18nCore.ts`、`workbenchI18n.ts`）中注册，运行 `npm run typecheck` 即可校验完整键覆盖。

## 环境要求

- **Node.js 22+**（推荐 Node 24，原生支持 `node:sqlite` FTS5）
- **Python 3.10+**（可选；用于增强 `PDF`、`EPUB`、`DOCX`、`XLSX` 提取、运行自定义 Python 工具及 `/codelab` Python 沙盒）
- **`cloudflared`**（可选；用于在 Windows 桌面端启用内置一键 Cloudflare Tunnel 公网隧道）

## 快速开始

### 1. 克隆并安装依赖
```bash
git clone https://github.com/DiorsYou/MarkLoop.git
cd MarkLoop
npm install
```

### 2. 配置 API Key（可选，BYOK）
不配 API Key 也可直接离线使用。如需开启 AI 助教，复制 `.env.example` 为 `.env`，或在启动后的右上角「设置」中填写：
```bash
cp .env.example .env
```
首次启动默认是空白书桌，不含任何个人数据；想先体验结构，可在空白首页点击「载入官方演示示例」。

### 3. 启动开发模式
```bash
npm run dev
```
- 前端页面：`http://localhost:5173`
- 本地后端：`http://localhost:3456`

### 4. 类型检查、测试与构建
```bash
npm run typecheck
npm test
npm run build
```

### 5. 独立桌面程序（Electron）
```bash
npm --prefix apps/desktop install
npm run desktop          # 直接启动桌面端
npm run desktop:pack     # 打包 Windows 可执行文件到 apps/desktop/release/win-unpacked/
npm run desktop:install  # 打包并安装到 %LOCALAPPDATA%\Programs\MarkLoop\
```
如需绿色便携安装到任意磁盘目录（缓存与数据均保存在 `<目标目录>\MarkLoopData`，不写入 C 盘 AppData）：
```bash
node apps/desktop/scripts/install-local.mjs --dir D:\MarkLoop --portable
```

### 6. 成品安装包下载（Windows 推荐 / Android 实验版）
- **Windows 桌面端（主力推荐）**：在 [GitHub Releases](https://github.com/DiorsYou/MarkLoop/releases) 页面直接下载 Windows 安装版（`MarkLoop-Windows-Setup.exe`）或绿色便携版（`MarkLoop-Windows-Portable.zip`，解压即用且已内置 `portable.flag` 零 C 盘写入）。
- **Android 客户端（早期实验测试版，调试签名）**：同一 Releases 页面也提供 `MarkLoop-Android.apk` 供尝鲜测试；开箱即可纯离线独立使用，也可在「设置 → 手机与外出连接」填写电脑局域网地址或 Cloudflare Tunnel 公网地址进行按库同步。

## 自定义快捷命令（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话中的 `/<文件名>` 命令：

```markdown
# 错题复盘
结合当前卡片和我的划重点，总结 3 个容易忽略的边界条件，并出 2 道简短自测题。
```

## 关于这个项目

做圈圈划划的初衷其实很简单：想把所有正在学的东西都收在同一个本地地方，不用在阅读器、笔记软件和聊天窗口之间来回切换——想学什么新主题，就请这套可控的学习 Harness 帮着整理入库，按需要长出新卡片、互动实验台、代码沙盒和小工具，平时跟着学、遇到卡壳就顺手问；就算不连 AI，也能安安静静当一本趁手的本地学习手账来用。目前初版原型由人类定方向、挑毛病，与 **氖基米（Gemini Neon）** 结对快速搭建完成，并在日常学习使用中持续踩坑、修细节、迭代功能；项目以 MIT 协议开源，欢迎按你自己的学习习惯一起折腾。

## 使用说明与免责声明

- **开源本地工具与测试版说明**：本项目无官方云端服务器、不收集任何用户数据；Releases 中提供的预编译包（含调试签名版 Android APK）仅供个人学习与测试自用，按现状（AS IS）提供（安卓安装非应用商店 APK 时系统弹出「未知来源」提示属正常机制）。
- **自备接口与内容合规（BYOK）**：大模型 API Key、挂载的本地文档、抓取的网页与第三方 MCP 服务均由用户自行配置，相关版权与合规责任由用户自行承担；AI 生成内容可能存在错误或遗漏，请自行核实。
- **本地工具、代码沙盒与公网访问安全**：默认的高自由度模式允许 AI 编写的 Python 工具经静态扫描与环境变量隔离后直接安装生效，你可随时在「设置 → 本地工具库」查看源码、停用或删除，或在设置中开启「自定义工具严格审批」改为每次人工审阅后保存。如将本机服务暴露至公网（包括启用 Cloudflare Tunnel），请务必开启强外出访问密码，并妥善保管本地导出的隧道 JSON 配置文件。
- **责任边界**：本工具仅用于辅助个人学习与整理笔记，不构成法律、医疗、金融等专业意见；作者不对因使用或配置不当造成的直接或间接损失承担责任。

## 开源协议

[MIT License](./LICENSE)
