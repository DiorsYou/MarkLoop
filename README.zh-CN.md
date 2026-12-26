<div align="center">

# 圈圈划划 · MarkLoop

本地优先的个人学习工作台与 AI 助教桌面应用。

[English](./README.md) · **简体中文** · [`llms.txt`](./llms.txt)

</div>

---

**圈圈划划（MarkLoop）** 是一款开源、本地优先的个人学习工作台，内置一键中英文（`中文` / `EN`）界面切换。所有知识库、卡片、圈画批注、学习计划、便签与资料索引均保存在本机目录中，支持接入你自己的任意大模型 API（BYOK），并在桌面端、iPad 与 Android 之间增量同步。

## 界面预览

**首页工作台**
![首页工作台](./docs/images/home-light.png)

**三栏学习工作台**
![三栏学习工作台](./docs/images/workbench-light.png)

**暗色粉笔主题**
![暗色粉笔主题](./docs/images/workbench-dark.png)

## 主要功能

- **四边磁力吸附圈画工具栏与 AI 自动感知**
  - 在 Markdown 精读卡、本地 PDF 页面、互动 HTML 卡片与暂停的视频帧上直接圈画批注；工具栏默认收起贴边，展开后支持拖拽磁力吸附到左 / 右 / 上 / 下四条边，不遮挡阅读视野。
  - 内置**铅笔**、**水笔**、**荧光笔**、几何图形（直线 / 箭头 / 椭圆 / 方框）与整笔**橡皮擦**，支持 5 种墨色、3 档粗细、撤销/重做，以及 **Apple Pencil / 手写笔防误触**（笔尖触碰即写，手指自然滚动）。
  - 选中 Markdown 或 PDF 文本时弹出轻量浮动条，支持 4 色**荧光底 / 下划线 / 波浪线**、行内批注、贴便签或直接问 AI，取消选区即隐藏。
  - AI 助教无需手动点击发送即可自动感知你在当前卡片上的圈画区域、荧光划重点与批注（结合 `read_card_annotations` 工具与看图模型自动附带圈画快照）。

- **离线本地 PDF 精读与视频伴学**
  - 内置本地离线 `pdfjs-dist` 解析引擎（零外部 CDN 依赖），通过 HTTP `206 Range` 分段流式加载已挂载的本地 `.pdf`，支持高分屏按需懒加载、目录大纲跳转、文本选择划重点，以及按页面归一化保存的零偏移笔迹（`pdf:<cardId>:p<n>`）。
  - 支持本地视频（`.mp4`、`.webm`、`.mkv`、`.mov`、`.avi`）零拷贝流式播放与 `.srt` / `.vtt` 字幕笔记，可随时「暂停并圈画当前帧」把圈出的公式/图表发给 AI；在 Electron 桌面端还支持直接捕获网课播放窗口 / 屏幕，配合画面变化自动记笔记与可选 Whisper 语音转写。

- **知识库与自由网格卡片**
  - 按学科组织独立知识库，提供三栏可自由拖宽的工作台：左侧阅读 / PDF / 互动 / 视频区、中间 AI 对话区、右侧卡片网格区与独立居中的建卡弹窗。
  - 卡片支持带高亮与批注的 Markdown 精读卡、本地 PDF 精读卡、可持久化状态的互动 HTML 卡片（支持 AI 局部热修与一键版本回退）以及视频伴学卡。
  - 卡片网格支持 `1×1`、`2×1`、`1×2`、`2×2` 尺寸切换、拖拽时按 `R` 键四档轮换尺寸、图钉锁定、拖拽换位以及一键整理网格空位。

- **本地多媒体与在线参考资料库**
  - 本地文件或整套资料目录直接挂载，无需重复复制（支持 `PDF`、`EPUB`、`DOCX`、`XLSX`、`CSV`、`HTML`、`Markdown`、`SRT`、`PNG`、`JPG`、`GIF`、`WEBP`、`MP3`、`WAV`、`M4A`、`MP4`、`AVI`、`MKV`、`MOV`、`WEBM` 等格式）；资料栏默认折叠去重，并为 `.pdf` 与视频条目提供一键 `精读` / `伴学` 入口。
  - 支持导入网页、`llms.txt` 文档索引与 GitHub 仓库保存为离线 Markdown 资料（自动拦截私网/本机地址），并支持 AI 通过 `save_reference_note` 把整理好的检索结果存入资料库并自动建立索引。
  - 内置混合 SQLite FTS5 / BM25 跨资料全文检索，支持逐个勾选启用/停用，并可开启「仅据资料库作答」附带 `[n: 来源 · 位置]` 引用标注。

- **透明可控的 AI 助教、MCP 外部工具与可审批本地工具**
  - 支持实时流式思考过程展示（含计时与工具参数起草状态）、随时按 `Esc` 停止（未输出时自动还原回输入框）、按 `Enter` 中途改向或按 `Ctrl+Enter` 排队发送；支持切换单轮思考强度（轻 / 中 / 深）、编辑重发、重新生成、回退以及一键存为卡片或便签。
  - 内置 `/` 快捷学习命令（`/card`、`/plan`、`/sticky`、`/quiz`、`/feynman`、`/compare`、`/deep`、`/review`、`/compact`、`/clear`），支持 `vault/skills/*.md` 自定义命令、`@` 引用与安全的工作台界面操作。
  - 支持接入标准 HTTP / stdio **MCP 服务器**（stdio 子进程自动剥离所有 API 密钥），以及经用户审阅源码并批准的 Python 自定义工具（存入 `vault/tools/`，示例见 [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)）。
  - 自动查询 `/v1/models` 识别模型上下文长度与原生看图能力（BYOK 支持 DeepSeek、OpenAI 兼容接口、OpenAI、Claude、Gemini 与本地 Ollama）。

- **独立桌面端、系统托盘、iPad PWA、Android APK 与双向增量同步**
  - Windows 独立 Electron 桌面程序支持绿色便携模式（数据与缓存全部存放在程序旁 `MarkLoopData`）、**系统托盘**与可配置的关闭窗口行为（每次询问 / 隐藏到托盘 / 直接退出）、支持实时置顶切换的桌面悬浮便签，以及 FSRS 间隔复习。
  - **双向增量同步与离线 IndexedDB**：服务端通过轻量版本号与墓碑记录提供 `GET /api/sync/snapshot`、`GET /api/sync/changes`、`POST /api/sync/push` 接口；圈画笔迹采用按 `stroke.id` 合并的冲突安全策略，电脑与 iPad / 手机同时离线批注后重连不会互相覆盖。
  - **iPad 全屏 PWA**：在 iPad Safari 打开电脑局域网地址（可扫码）或个人外网 HTTPS 地址，点击**分享 → 添加到主屏幕**即可全屏启动，离线阅读、Apple Pencil 圈画并自动同步。
  - **Windows 安装包与 Android `.apk` 自动发布**：每次推送到 `main` 或打 `v*` 标签时，GitHub Actions（`.github/workflows/release.yml`）会自动构建并将 `MarkLoop-Windows-Setup.exe`、`MarkLoop-Windows-Portable.zip` 和 `MarkLoop-Android.apk` 一并发布到 GitHub Releases；安卓端安装后在「设置」填写电脑局域网或外网 HTTPS 地址即可同步。

## 目录结构

```text
MarkLoop/
├── packages/shared/       # 前后端共享 TypeScript 类型定义（知识库、卡片、圈画笔迹、同步协议、桌面桥接）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore、增量同步、206 分段媒体流与 AI 助教调度
│   └── src/
│       ├── vault/         # 本地文件存储、圈画标注、同步元数据、SQLite FTS5 检索、FSRS 复习、历史版本、偏好设置、vault/tools
│       ├── llm/           # 多模型 BYOK 路由与模型能力自动探测
│       └── harness/       # 上下文拼装、工具/技能/自定义工具注册表、MCP 客户端、运行诊断、文档提取、跨库索引、网页抓取、语音转写
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand 前端、离线 PDF 精读、PWA 与 IndexedDB 同步客户端
│   ├── public/            # Web App Manifest、Service Worker 与 iPad/移动端桌面图标
│   └── src/locales/       # 解耦的中英文语言词典（os 与 workbench 分域维护）
├── apps/desktop/          # Electron 独立桌面外壳（主进程内嵌服务、系统托盘、原生弹窗、窗口捕获、桌面悬浮便签）
├── apps/mobile/           # Capacitor Android 壳工程配置（复用 apps/web/dist）
├── .github/workflows/     # GitHub Actions 双端自动构建与 Release 发布流程（release.yml）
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

### 2. 配置 API Key（BYOK）
复制 `.env.example` 为 `.env`，或在启动后的右上角「设置」中填写：
```bash
cp .env.example .env
```
首次克隆启动默认为空白工作台，不含任何本地个人数据；如需体验示例内容，可在空白首页点击「载入官方演示示例」。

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

### 6. iPad 全屏 PWA 与 Android APK
- **iPad**：在 Safari 中打开电脑局域网地址或外网 HTTPS 地址 → 点击**分享** → **添加到主屏幕**，即可获得全屏沉浸界面、Apple Pencil 圈画与离线缓存同步。
- **Android APK**：在 GitHub 仓库的 **Actions** 页面手动运行 **Build Android APK** 工作流（或推送 `v*` 标签自动附加 `MarkLoop-Android.apk` 到 Release），下载安装后在「设置 → 同步与远程访问」填入电脑局域网地址或个人外网 HTTPS 地址即可同步。

## 自定义快捷命令（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话中的 `/<文件名>` 命令：

```markdown
# 错题复盘
结合当前卡片和我的划重点，总结 3 个容易忽略的边界条件，并出 2 道简短自测题。
```

## 开源协议

MIT License
