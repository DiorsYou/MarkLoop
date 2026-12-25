<div align="center">

# 圈圈划划 · MarkLoop

本地优先的个人学习工作台与 AI 助教桌面应用。

[English](./README.md) · **简体中文** · [`llms.txt`](./llms.txt)

</div>

---

**圈圈划划（MarkLoop）** 是一款开源、本地优先的个人学习工作台与独立桌面程序，内置一键中英文（`中文` / `EN`）界面切换。所有知识库、卡片、学习计划、便签与资料索引均保存在本机目录中，支持接入你自己的任意大模型 API（BYOK）。

## 界面预览

**首页工作台**
![首页工作台](./docs/images/home-light.png)

**三栏学习工作台**
![三栏学习工作台](./docs/images/workbench-light.png)

**暗色粉笔主题**
![暗色粉笔主题](./docs/images/workbench-dark.png)

## 主要功能

- **知识库与自由网格卡片**
  - 按学科组织独立知识库，提供三栏可自由拖宽的工作台：左侧阅读与交互区、中间 AI 对话区、右侧卡片网格区。
  - 卡片支持带荧光笔高亮的 Markdown 精读卡、可持久化状态的互动 HTML 卡片（支持 AI 局部热修与一键版本回退），以及视频伴看笔记。
  - 卡片网格支持 `1×1`、`2×1`、`1×2`、`2×2` 尺寸切换、拖拽时按 `R` 键四档轮换尺寸、图钉锁定（整理排版时不移动且防误删）、拖拽换位以及一键整理网格空位。
  - 支持在设置中或直接通过 AI 对话调整阅读外观与语言偏好（界面中英文、字号缩放、行距、护眼纸色、荧光笔颜色与默认思考强度），并支持一键恢复默认。

- **本地多媒体与在线参考资料库**
  - 本地文件或整套资料目录直接挂载，无需重复复制（支持 `PDF`、`EPUB`、`DOCX`、`XLSX`、`CSV`、`HTML`、`Markdown`、`SRT`、`PNG`、`JPG`、`GIF`、`WEBP`、`MP3`、`WAV`、`M4A`、`MP4`、`AVI`、`MKV`、`MOV`、`WEBM` 等格式），按目录、关键词与片段逐步读取大文档。
  - 支持导入网页、`llms.txt` 文档索引与 GitHub 仓库保存为离线 Markdown 资料（自动拦截私网/本机地址），并支持 AI 通过通用 `save_reference_note` 工具把整理好的外部检索或笔记存入资料库并自动建立索引。
  - 内置混合 SQLite FTS5 / BM25 跨资料全文检索，支持按资料逐个勾选启用/停用，并可开启「仅据资料库作答」附带 `[n: 来源 · 位置]` 引用标注。

- **网课伴看与窗口画面捕获**
  - 支持本地视频配合 `.srt` / `.vtt` 字幕生成时间戳笔记，或在 Electron 桌面端直接选择网课播放窗口 / 屏幕进行伴看。
  - 可开启画面变化自动记笔记（检测幻灯片切换稳定后自动截帧记录重点），并可选配置 Whisper 接口或本地命令行进行音频切片语音转写。

- **透明可控的 AI 助教、MCP 外部工具与可审批本地工具**
  - 生成过程中可随时按 `Esc` 停止（若尚未输出则自动还原回输入框）、直接输入补充按 `Enter` 中途打断改向，或按 `Ctrl+Enter` 排队等待本轮完成后自动发送（`Shift+Enter` 换行）；支持切换单轮思考强度（轻 / 中 / 深），并对每条对话支持编辑重发、重新生成、回退到此轮以及一键存为卡片或便签。
  - 内置 `/` 快捷学习命令（`/card`、`/plan`、`/sticky`、`/quiz`、`/feynman`、`/compare`、`/deep`、`/review`、`/compact`、`/clear`），支持在 `vault/skills/*.md` 放入 Markdown 文件自定义命令。
  - 输入 `@` 可直接引用当前学科的卡片、参考资料或手账便签；AI 也可执行工作台界面操作（打开学科或卡片、切换深浅主题、收起/展开卡片网格、进入专注全屏、启动专注倒计时）。
  - 支持接入标准 HTTP / stdio **MCP 服务器**（stdio 子进程自动剥离所有 API 密钥环境变量），将外部工具统一纳入工具列表；遇到暂不支持的文件格式或外部查询需求时，AI 也可起草 Python 自定义工具方案，经用户审阅源码并批准后存入 `vault/tools/` 在剥离密钥的环境中运行（参考 [`examples/tools/paper_search.py`](./examples/tools/paper_search.py) 的多源检索示例与 stdin/stdout JSON 协议）。
  - 工具调用、权限检查、上下文占用与脱敏运行诊断信息（异常日志与启动日志摘要）均可在 X-Ray 面板与设置中查看。
  - 自动查询 `/v1/models` 识别模型的上下文窗口长度与原生看图能力（BYOK 支持 DeepSeek、OpenAI 兼容接口、OpenAI、Claude、Gemini 与本地 Ollama）。

- **计划、便签、间隔复习与远程访问**
  - 首页提供全局 AI 指令栏（`Ctrl+K`）、今日学习计划与手账便签；便签支持置顶防误删、挂接任意知识库/卡片直达入口、一键交给 AI 整理，以及弹出为桌面悬浮置顶小窗。
  - 内置基于 FSRS 算法的防遗忘间隔复习提醒。
  - 支持浏览器运行、Windows 独立 Electron 桌面程序（支持绿色便携模式，数据与缓存全部跟随程序目录）、同 Wi-Fi 手机扫码访问，以及搭配个人外网地址（如 Tailscale、Cloudflare Tunnel 或反向代理）开启外出访问密码使用。

## 目录结构

```text
MarkLoop/
├── packages/shared/       # 前后端共享 TypeScript 类型定义（知识库、卡片、技能、设置、桌面桥接）
├── apps/server/           # Hono + Node.js 本地服务、VaultStore、资料提取与 AI 助教调度
│   └── src/
│       ├── vault/         # 本地文件存储、SQLite FTS5 卡片检索、FSRS 复习调度、历史版本、外观偏好、vault/tools
│       ├── llm/           # 多模型 BYOK 路由与模型能力自动探测
│       └── harness/       # 上下文拼装、工具/技能/自定义工具注册表、MCP 客户端、运行诊断、文档提取、跨库索引、网页抓取、语音转写
├── apps/web/              # React 19 + Vite + Tailwind CSS + Zustand 前端界面
│   └── src/locales/       # 解耦的中英文语言词典（os 与 workbench 分域维护）
├── apps/desktop/          # Electron 独立桌面外壳（主进程内嵌服务、原生文件弹窗、窗口捕获、桌面悬浮便签）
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

## 自定义快捷命令（`vault/skills/*.md`）

在 `<vault>/skills/` 目录下放入任意 `.md` 文件，即可自动注册为对话中的 `/<文件名>` 命令：

```markdown
# 错题复盘
结合当前卡片和我的划重点，总结 3 个容易忽略的边界条件，并出 2 道简短自测题。
```

## 开源协议

MIT License
