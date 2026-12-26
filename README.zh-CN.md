<div align="center">

# 圈圈划划 · MarkLoop

给爱在书上乱涂乱画的人做的本地学习桌——你负责圈重点，AI 负责看懂你在圈啥。

✨ 人类定方向、挑毛病 · **氖基米（Gemini Neon）** 倾力打造

[English](./README.md) · **简体中文** · [`llms.txt`](./llms.txt)

</div>

---

**圈圈划划（MarkLoop）** 是一款开源、本地优先的个人学习工作台与独立桌面应用，支持一键中英文（`中文` / `EN`）切换。你的知识库、论文、涂鸦笔迹、多会话聊天记录、学习计划和便签统统存在自己硬盘上——自带任意大模型 API Key（BYOK）就能开用，还能在 Windows、iPad 和 Android 之间顺畅同步。

## 界面预览

**首页工作台**
![首页工作台](./docs/images/home-light.png)

**三栏学习工作台**
![三栏学习工作台](./docs/images/workbench-light.png)

**暗色粉笔主题**
![暗色粉笔主题](./docs/images/workbench-dark.png)

## 在这里学习是什么体验？

- **随手圈重点，告别截图发 AI**
  - 在 Markdown 精读卡、本地 PDF 页面、互动卡片甚至暂停的视频帧上直接开画；**四边磁力吸附工具栏**默认乖乖贴边收起，拖到左/右/上/下哪条边都顺手，收起面板时依然保留你选好的画笔，全视野连续圈画不挡字。
  - **指针（阅读/选字）**、**铅笔**、**水笔**、**荧光笔**、几何图形（直线/箭头/椭圆/方框）和整笔**橡皮擦**一应俱全；连上 **Apple Pencil** 还能笔尖直写、手指防误触滚动。
  - 选中文本即弹出轻量浮动条，4 色**荧光底 / 下划线 / 波浪线**、行内写批注、贴便签一步到位，点空白立刻隐身。
  - 最省心的是：**不用再截图粘贴给 AI**——圈出看不懂的公式或段落直接开口问，AI 助教会自动感知你刚才圈了哪块、写了什么批注。

- **本地 PDF 论文精读 & 真正“看画面”的网课伴学**
  - 硬盘里上百 MB 的 `.pdf` 教材论文直接原地打开，完全离线加载、高分屏懒加载不卡顿，带目录大纲跳转与文本选字，放大缩小笔迹都不漂移。
  - 本地视频或 B 站 / 浏览器网课窗口直接放进工作台伴看，随时点「暂停并圈画当前帧」把难懂的推导圈出来发给 AI。
  - **4×3 活跃区域自动抓帧**专门盯着真正变化中的视频画面，不会被浏览器静止侧边栏骗到——静态 PPT 和连续动态演示都能稳稳抓帧，开启即抓首帧还带一键**「立即抓一帧」**；时间轴里每张截帧都是可点击缩略图，点开能二次圈画，不想要的杂帧点垃圾桶随手删掉。

- **光看文字太抽象？敲个 `/lab` 让 AI 现做一个手账互动实验**
  - 遇到文字讲不清的机制，输入 **`/lab`**（或让助教主动出主意），AI 会自由构思并生成离线手账风互动实验卡：分步模拟器、SVG/Canvas 动态可视化画板、排障实验台、代码追踪器或打卡演练工具。
  - 觉得细节想改？直接让 AI 局部热修；要是改歪了，点一下右上角历史版本就能瞬间“时光倒流”回退，卡片里的外部链接也能顺滑跳到系统浏览器打开。
  - 三栏可自由拖宽，右侧卡片支持 `1×1`、`2×1`、`1×2`、`2×2` 四档尺寸（拖拽时按 `R` 键轮换）、图钉锁定与一键整理空位。

- **零拷贝挂载本地资料库，不占双倍硬盘**
  - 直接挂载你硬盘上现成的书库或网课文件夹（支持 `PDF`、`EPUB`、`DOCX`、`XLSX`、`CSV`、`Markdown`、`SRT`、图片与音视频），默认折叠去重不占版面，并为 `.pdf` 与视频提供一键「精读 / 伴学」直达按钮。
  - 网页文章、`llms.txt` 文档与 GitHub 仓库也能一键存为离线 Markdown；跨资料全文检索支持逐个勾选资料开关，开启「仅据资料库作答」还会附上行内引用定位。

- **记得住上下文、随时叫得停、还能自己长本事的 AI 助教**
  - **多会话历史与 `/resume`**：卡片对话区和首页指令栏（`Ctrl+K`）都会完整留存历史会话——随时点**`+ 新对话`**开新题，从**`历史`**浮窗或 `/resume` 秒回旧讨论；哪怕手滑敲了 `/clear`，旧对话也会乖乖归档进历史，绝不误删。
  - 思考过程实时流式可见（附带计时）；按 `Esc` 随时急停（没发出的内容自动退回输入框），按 `Enter` 中途改向，按 `Ctrl+Enter` 排队追问。
  - 内置 **12 个 `/` 快捷命令**（`/card`、`/lab`、`/plan`、`/sticky`、`/quiz`、`/feynman`、`/compare`、`/deep`、`/review`、`/resume`、`/compact`、`/clear`），支持 `vault/skills/*.md` 自定义命令、`@` 精准引用、HTTP/stdio **MCP 外部工具**，以及审阅源码后放行的 Python 自定义工具（示例见 [`examples/tools/paper_search.py`](./examples/tools/paper_search.py)）。
  - **全厂商中立 BYOK**：DeepSeek、OpenAI、Claude、Gemini、本地 Ollama 及任意 OpenAI 兼容接口都支持主模型与看图模型一键**「拉取可用模型」**。

- **桌面、iPad、安卓共用一张书桌（离线也照常写）**
  - Windows 独立桌面端支持绿色便携模式（数据全跟着程序走，不碰 C 盘 AppData）、**系统托盘**与自选关闭行为（询问 / 最小化到托盘 / 直接退出）、支持实时置顶切换的桌面悬浮便签、FSRS 防遗忘间隔复习，以及生成后复制即自动隐藏的外出访问密码。
  - **iPad 全屏 PWA**：用 Safari 打开电脑局域网扫码链接或个人外网 HTTPS 地址，点**分享 → 添加到主屏幕**，立刻拥有全屏 Apple Pencil 离线学习本。
  - **Android `.apk` 与不打架的多端同步**：直接从 GitHub Releases 下载安卓端连接电脑；就算地铁上用 iPad 离线圈了一页，回家同时在电脑上也添了两笔，联网同步时笔迹会自动合并共存，谁也不会覆盖谁。

## 目录结构

```text
MarkLoop/
├── packages/shared/       # 前后端共享 TypeScript 类型定义（知识库、卡片、多会话历史、圈画笔迹、同步协议、桌面桥接）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore、增量同步、本地媒体流与 AI 助教调度
│   └── src/
│       ├── vault/         # 本地文件存储、多会话历史、圈画标注、同步元数据、SQLite FTS5 检索、FSRS 复习、历史版本、vault/tools
│       ├── llm/           # 多模型 BYOK 路由与实时可用模型探测
│       └── harness/       # 上下文拼装、12 个内置命令 + /lab 规范、MCP 客户端、自定义工具、文档提取、跨库索引
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand 前端、离线 PDF 精读、PWA 与 IndexedDB 同步
│   ├── public/            # Web App Manifest、Service Worker 与 iPad/移动端桌面图标
│   └── src/locales/       # 解耦的中英文语言词典（os 与 workbench 分域维护）
├── apps/desktop/          # Electron 独立桌面外壳（主进程内嵌服务、系统托盘、原生弹窗、窗口捕获、桌面悬浮便签）
├── apps/mobile/           # Capacitor Android 壳工程配置（复用 apps/web/dist）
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

### 2. 配置 API Key（BYOK）
复制 `.env.example` 为 `.env`，或在启动后的右上角「设置」中填写：
```bash
cp .env.example .env
```
首次克隆启动默认是干净的空白书桌，不含任何个人数据；想先逛一圈的话，在空白首页点「载入官方演示示例」即可。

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

### 6. 成品安装包下载（Windows / Android）与 iPad PWA
- **Windows 与 Android 直接下载**：在 [GitHub Releases](https://github.com/DiorsYou/MarkLoop/releases) 页面直接下载 Windows 安装版（`MarkLoop-Windows-Setup.exe`）、绿色便携版（`MarkLoop-Windows-Portable.zip`，解压即用且已内置 `portable.flag` 零 C 盘写入）或 Android 客户端（`MarkLoop-Android.apk`）。安卓端安装后，在「设置 → 同步与远程访问」填写电脑局域网地址或个人外网 HTTPS 地址即可同步。
- **iPad 全屏 PWA**：在 Safari 中打开电脑局域网地址或外网 HTTPS 地址 → 点击**分享** → **添加到主屏幕**，即可获得全屏沉浸界面、Apple Pencil 圈画与离线缓存同步。

## 自定义快捷命令（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话中的 `/<文件名>` 命令：

```markdown
# 错题复盘
结合当前卡片和我的划重点，总结 3 个容易忽略的边界条件，并出 2 道简短自测题。
```

## 关于这个项目

圈圈划划诞生于一个很朴素的日常念头：不想在五六个标签页之间来回切屏截图，只想要一张安静顺手的本地学习桌——能看论文、刷网课、随手涂画，再配一个真懂你在学什么的 AI 搭子。这个项目由人类一边定方向、一边疯狂挑毛病，和 **氖基米（Gemini Neon）** 结对**边用边打磨、持续迭代进化**，MIT 开源，欢迎拿去一起折腾成你自己的趁手书桌。

## 开源协议

MIT License
