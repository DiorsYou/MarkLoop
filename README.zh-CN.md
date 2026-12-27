<div align="center">

# 圈圈划划 · MarkLoop

把想学的东西收在同一张本地书桌上——可以请 AI 帮你整理入库、边学边问，不接 AI 也是顺手的离线学习手账。

✨ 人类定方向、挑毛病 · **氖基米（Gemini Neon）** 倾力打造

[English](./README.md) · **简体中文** · [`llms.txt`](./llms.txt)

</div>

---

> 🚧 **早期开发版本（Early WIP）**：项目刚搭完初版原型，目前正准备正式投入日常自用验证，细节还在持续修补中；桌面端与网页版为核心方向，Android 安装包、多端同步与视频伴看均处于早期实验阶段。

**圈圈划划（MarkLoop）** 是一款开源、本地优先的个人学习工作台与独立桌面应用，内置中英文（`中文` / `EN`）一键切换。所有的知识库、卡片、本地资料索引、手写笔迹、对话历史、学习计划与便签都保存在你自己的硬盘里——不想配 API Key 时，直接离线当本地学习笔记本与 PDF 阅读器用；接上自己的大模型 API（BYOK）后，它更像一套可控的学习 Harness，不仅能帮你把新领域整理进书架、边读边画边提问，还能按你的需要自己长出互动实验卡和可复用的本地小工具。

## 界面预览

**首页工作台**
![首页工作台](./docs/images/home-light.png)

**三栏学习工作台**
![三栏学习工作台](./docs/images/workbench-light.png)

**暗色粉笔主题**
![暗色粉笔主题](./docs/images/workbench-dark.png)

## 主要特点

- **把想学的收在一处，不接 AI 也是顺手的本地学习手账**
  - 按主题整理成独立知识库与自由拼排的卡片网格（支持 `1×1`、`2×1`、`1×2`、`2×2` 尺寸切换、拖拽时按 `R` 轮换、图钉锁定与一键整理空位），搭配首页今日计划、可贴到桌面的置顶便签，以及 FSRS 间隔复习提醒。
  - **可纵向拖拽与一键折叠的卡片顶栏**：拖动卡片顶栏与正文之间的水平分割条（或双击/点击收起按钮），可随时切换为超薄单行标题栏，把更多垂直空间让给精读正文与互动实验。
  - **纯离线零依赖也能完整使用**：不填任何 API Key，依然可以正常建库写卡片、读本地 PDF、用画笔圈画记批注、管计划与复习。
  - 接上自己的大模型后，在首页指令栏（`Ctrl+K`）或学科工作台直接说出想学的内容，就能让 AI 帮忙梳理成卡片或归档进资料库，学到卡壳随时追问。

- **随手圈圈划划，支持跨卡串联与按卡回溯历史**
  - 在 Markdown 精读卡、本地 PDF 页面或互动卡片上，使用**四边磁力吸附圈画工具栏**随时标注（支持左/右/上/下吸附、默认贴边收起；指针阅读与画笔状态解耦，收起面板时仍保留所选画笔；支持铅笔、水笔、荧光笔、几何图形与整笔橡皮擦）。
  - 选中文本即弹出轻量浮动条，支持 4 色**荧光底 / 下划线 / 波浪线**与行内批注，点空白自动隐身，不挡阅读视野（AI 也可通过 `add_card_highlight` 直接帮你在原文划重点）。
  - **不用截图发给 AI，且支持跨卡连续对话**：在左侧圈画或划重点后直接提问，AI 会自动感知你标注的内容与批注；可在**「本卡」**与**「全库串联」**（`plugin-<id>`）对话模式间一键切换，翻阅不同卡片时保持思路不断档；历史面板支持**全库按卡分类查看**（`/resume`）与**一键引用历史结论**到新卡对话，支持 AI 发出**可点击选项澄清卡片**（`ask_user_choices`），生成时可见实时思考过程，并支持 `Esc` 急停、`Enter` 中途改向、`Ctrl+Enter` 排队，以及 DeepSeek / OpenAI / Claude / Gemini / Ollama / 兼容接口的一键拉取可用模型。

- **自进化学习 Harness：互动实验卡、长期记忆、自造工具与后台批处理**
  - **自愈式 `/lab` 互动实验卡与双向 `LearningBridge`**：输入 `/lab` 让 AI 自由构思离线手账风互动实验卡（模拟器、SVG/Canvas 可视化画板、排障台、打卡表等）。每次生成或修补都会先经过 `vm.Script` 语法校验（`html-validator.ts`），支持局部多处精准热修（`patch_card_html` `edits[]`）与一键回退历史版本；卡片内 JS 报错会自动捕获并弹出**一键让 AI 修复**按钮，同时支持 `window.LearningBridge` 双向通信（卡片可触发 `openCard`、`pinSticky`、`addPlan`、`recordReview`、`askAI`、`reportState`，AI 也可通过 `dispatch_widget_command` / `onCommand` 直接操控互动实验卡）。
  - **透明可编辑的长期学习记忆（`vault/memory.md`）**：跨知识库的学习偏好、薄弱点与个人习惯以纯文本存放在本地 `vault/memory.md`（作为动态尾段注入，不破坏前缀 KV 缓存），AI 可按需读取与更新，你随时可以在**「设置 → 本地工具库」**里直接查看、修改或清空。
  - **自主沉淀技能、调整人设与造工具（审批后常驻复用）**：AI 可读写 `vault/skills/*.md` 自定义斜杠命令、微调知识库信息与导师人设（`update_plugin`），内置能力不够用时还能现场编写或原地升级独立的 Python 小工具草案；你审阅源码并点击批准后，工具会持久化在本地 `vault/tools/` 长期复用（附带静态安全扫描与环境变量密钥隔离，示例见 [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)）。
  - **可取消后台批量制卡与全程透明（Skills / MCP / X-Ray）**：面对多份资料时可启动后台批量提炼卡片（`start_batch_card_extract`），顶栏实时显示进度条与当前处理项，支持一键取消并完整保留已生成的卡片；内置 **12 个 `/` 命令**（`/card`、`/lab`、`/plan`、`/sticky`、`/quiz`、`/feynman`、`/compare`、`/deep`、`/review`、`/resume`、`/compact`、`/clear`）、外部 HTTP / stdio MCP 服务器，以及实时同步上下文上限与自动精简阈值的 **X-Ray 透视面板**。

- **本地资料原地挂载、跨库检索与离线 PDF 精读**
  - 直接挂载硬盘上的单个文件或整套学习目录（支持 `PDF`、`EPUB`、`DOCX`、`XLSX`、`CSV`、`Markdown`、`SRT`、图片与音视频），**无需复制双份文件**；支持抓取网页、`llms.txt` 与 GitHub 仓库保存为离线 Markdown（`import_web_url`），并配合 SQLite FTS5 / BM25 在单库或**跨全部知识库**（`search_library('*')`）全文检索与行内引用定位。
  - 内置完全离线的本地 PDF 精读视图，支持高分屏按需懒加载、目录大纲跳转、文本划重点，以及随缩放对齐的逐页笔迹。
  - 也附带了实验性的本地视频与桌面窗口伴看截帧记笔记功能（支持暂停圈画当前帧与逐帧删除，仍在持续打磨中）。

- **桌面端与实验性移动端**
  - **Windows 独立桌面端（核心方向）**：支持绿色便携模式（数据与缓存全部存放在程序旁 `MarkLoopData`，零 C 盘写入）、系统托盘与自选关闭行为（每次询问 / 隐藏到托盘 / 直接退出）、始终置顶的桌面悬浮便签、外出访问密码复制即自动隐藏保护，以及贴合场景的原生右键菜单（输入框与设置弹窗中仅显示标准剪切/复制/粘贴，非编辑学习阅读区选中文本才会出现「引用并提问 AI」与「存为便签」）。
  - **Android `.apk` 与移动端同步（早期实验预览）**：已实现手机底部标签分页排版（首页 4 页、工作台 3 页）、离线缓存与增量笔迹合并，目前处于早期实验阶段，尚未经过大量真机实测；你也可以直接用手机或平板浏览器访问电脑局域网扫码地址或个人外网 HTTPS 地址尝鲜体验。

## 整体架构

```mermaid
flowchart LR
  subgraph clients["客户端与外壳"]
    C1["Windows Electron 桌面端 (核心)"]
    C2["本地网页版工作台"]
    C3["Android APK / 移动网页 (早期实验)"]
  end

  subgraph surfaces["学习视图与双向 LearningBridge"]
    S1["Markdown / 离线 PDF 精读 + 可拖拉顶栏"]
    S2["沙盒互动实验卡 (openCard / pinSticky / addPlan / recordReview / askAI / onCommand + 报错捕获)"]
    S3["四边磁力吸附矢量圈画栏"]
    S4["单卡与全库跨卡连续对话 + 按卡分类历史"]
  end

  subgraph harness["自进化 AI 学习 Harness (apps/server/src/harness)"]
    H1["KV-Cache 稳定上下文引擎 + 动态 vault/memory.md 尾段"]
    H2["ToolRegistry + html-validator.ts (vm.Script 校验) + 多处精准热修 patch_card_html"]
    H3["跨库检索 search_library('*') + ask_user_choices + 可取消 BatchJobManager"]
    H4["自写命令 vault/skills/*.md + 审批制 vault/tools/*.py + MCP 客户端"]
  end

  subgraph vault["本地优先 Vault 与 BYOK 路由"]
    V1["MarkLoopData (卡片 / 历史版本 / 多会话记录 / memory.md)"]
    V2["SQLite FTS5 检索 + FSRS 间隔复习 + 增量同步"]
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
├── packages/shared/       # 前后端共享 TypeScript 类型定义（知识库、卡片、多会话历史、选项卡片、后台批处理、学习记忆、双向事件、圈画、同步、桌面桥接）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore、增量同步、本地媒体流与 AI 助教调度
│   └── src/
│       ├── vault/         # 本地文件存储、多会话历史、圈画标注、memory.md、同步元数据、SQLite FTS5 检索、FSRS 复习、历史版本、vault/tools
│       ├── llm/           # 多模型 BYOK 路由与实时可用模型探测
│       └── harness/       # 上下文引擎、html-validator.ts、batch-jobs.ts、12 个内置命令 + /lab 规范、MCP 客户端、自定义工具、文档提取、跨库索引
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand 前端、离线 PDF 精读、PWA 与 IndexedDB 同步
│   ├── public/            # Web App Manifest、Service Worker 与应用图标
│   └── src/locales/       # 解耦的强类型多语言词典（os 与 workbench 分域维护）
├── apps/desktop/          # Electron 独立桌面外壳（主进程内嵌服务、系统托盘、右键菜单、原生弹窗、桌面悬浮便签）
├── apps/mobile/           # Capacitor Android 壳工程配置与图标生成脚本（复用 apps/web/dist）
├── .github/workflows/     # Windows 与 Android 安装包打包配置
├── examples/tools/        # 自定义 Python 工具示例（stdin JSON -> stdout JSON 协议）
└── docs/images/           # 中英文说明文档界面截图
```

## 环境要求

- **Node.js 22+**（推荐 Node 24，原生支持 `node:sqlite` FTS5）
- **Python 3.10+**（可选；用于增强 `PDF`、`EPUB`、`DOCX`、`XLSX` 提取、图片信息解析与执行已批准的自定义工具）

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
- **Android 客户端（早期实验测试版，调试签名）**：同一 Releases 页面也提供 `MarkLoop-Android.apk` 供尝鲜测试；安装后在「设置 → 同步与远程访问」填写电脑局域网地址或个人外网 HTTPS 地址即可尝试连接同步（手机/平板浏览器亦可直接访问同一地址）。

## 自定义快捷命令（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话中的 `/<文件名>` 命令：

```markdown
# 错题复盘
结合当前卡片和我的划重点，总结 3 个容易忽略的边界条件，并出 2 道简短自测题。
```

## 添加你自己的界面语言

圈圈划划默认内置简体中文与英文，所有界面文案都集中在 `apps/web/src/locales/` 下的强类型词典文件（`os.<lang>.ts` 与 `workbench.<lang>.ts`）里。如果你想在自己的分支里适配其他语言（如日语、韩语、法语、西班牙语、德语），或直接贡献翻译，只需 4 步：

1. **复制并翻译两份英文词典**：
   - `apps/web/src/locales/os.en.ts` → `apps/web/src/locales/os.<lang>.ts`（类型 `OsMessages`）
   - `apps/web/src/locales/workbench.en.ts` → `apps/web/src/locales/workbench.<lang>.ts`（类型 `WorkbenchMessages`）
   - 翻译时保留 `{count}`、`{title}` 等花括号占位符。
2. **在 `packages/shared/src/index.ts` 中扩展 `AppLocale`**（例如 `'zh-CN' | 'en' | 'ja'`）。
3. **注册新词典与语言切换入口**：
   - `apps/web/src/lib/i18nCore.ts`（`normalizeLocale`、`hasStoredLocale`、`getStoredLocale`、`tOs`）
   - `apps/web/src/lib/i18n.ts`（`createScopedI18n<OsMessages>({ ... })`）
   - `apps/web/src/components/workbench/workbenchI18n.ts`（`createScopedI18n<WorkbenchMessages>({ ... })`）
   - 在 `apps/web/src/App.tsx` 与 `apps/web/src/components/modals/SettingsModal.tsx` 中添加对应的语言切换项。
4. **运行类型检查确保 100% 键完整覆盖**：
   ```bash
   npm run typecheck
   ```
   TypeScript 会自动校验是否漏翻或拼错任何词条。非常欢迎提交新语言 PR！

## 关于这个项目

做圈圈划划的初衷其实很简单：想把所有正在学的东西都收在同一个本地地方，不用在阅读器、笔记软件和聊天窗口之间来回切换——想学什么新主题，就请这套可控的学习 Harness 帮着整理入库，按需要长出新卡片、互动实验和小工具，平时跟着学、遇到卡壳就顺手问；就算不连 AI，也能安安静静当一本趁手的本地学习手账来用。目前初版原型由人类定方向、挑毛病，与 **氖基米（Gemini Neon）** 结对快速搭建完成，正准备正式投入日常学习中去踩坑、修细节、持续迭代；项目以 MIT 协议开源，欢迎按你自己的学习习惯一起折腾。

## 使用说明与免责声明

- **开源本地工具与测试版说明**：本项目无官方云端服务器、不收集任何用户数据；Releases 中提供的预编译包（含调试签名版 Android APK）仅供个人学习与测试自用，按现状（AS IS）提供（安卓安装非应用商店 APK 时系统弹出「未知来源」提示属正常机制）。
- **自备接口与内容合规（BYOK）**：大模型 API Key、挂载的本地文档、抓取的网页与第三方 MCP 服务均由用户自行配置，相关版权与合规责任由用户自行承担；AI 生成内容可能存在错误或遗漏，请自行核实。
- **本地工具与公网访问安全**：AI 起草的 Python 自定义工具须由用户自行审阅源码后批准运行；如自行将本机服务暴露至公网，请务必启用强访问密码与 HTTPS。
- **责任边界**：本工具仅用于辅助个人学习与整理笔记，不构成法律、医疗、金融等专业意见；作者不对因使用或配置不当造成的直接或间接损失承担责任。

## 开源协议

MIT License
