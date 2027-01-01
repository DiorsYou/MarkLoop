import fs from 'node:fs';
import path from 'node:path';
import type { AgentChatRequest, AppLocale, LearningSkillDefinition } from '@learning-os/shared';

const VALID_CATEGORIES = new Set<LearningSkillDefinition['category']>([
  'create',
  'drill',
  'analyze',
  'session',
]);

const VALID_MODES = new Set<AgentChatRequest['mode']>([
  'explain',
  'socratic',
  'quiz',
  'reasoner',
]);

function normalizeCommand(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export const MARKLOOP_INTERACTIVE_LAB_SPEC = [
  'MarkLoop 手账风互动实验卡规范（必须严格遵守）：',
  '- 视觉体系：纸面背景 `#FAF6EC`，卡片表面 `#FFFDF7`，主墨色 `#1E1D1B`，次墨色 `#5A5448`；马卡龙强调色：奶黄 `#FFF6D1`、薄荷 `#D9F5E3`、天蓝 `#D9EEFF`、淡紫 `#E8DDFD`、珊瑚 `#FFDAD6`；边框 `2px solid #1E1D1B`，圆角 `12px–14px`，硬偏移阴影 `3px 3px 0 #1E1D1B`，按钮按下态 `transform: translate(1.5px, 1.5px); box-shadow: 1px 1px 0 #1E1D1B`；数字与指标统一启用 `font-variant-numeric: tabular-nums`。',
  '- 布局与离线要求：单流响应式布局（绝不制造嵌套滚动条/多层 overflow 滚框），100% 离线自包含单文件 HTML+CSS+JS（禁止加载任何外部 CDN 字体、脚本或样式）；制作可折叠/展开面板时，仅在标题栏绑定切换点击（或在回调开头判断 `if (window.getSelection()?.toString()) return;`），确保学习者可自由划词复制与右键提问。',
  '- 移动端窄屏适配：始终包含 `<meta name="viewport" content="width=device-width, initial-scale=1.0">`，在 `<= 640px` 窄屏下将多列布局平滑折叠为单列，为行内 `<code>` 与表格单元格设置 `overflow-wrap: anywhere` 自动换行，并确保表格与代码块严格限制在父卡片宽度内（避免撑破卡片边框或产生整页横向溢出）。',
  '- 创作自主权：根据学科与主题自由挑选最具启发性的互动形态——不限于滑块，可以是分步模拟器（Step / Play / Reset，如算法/内存/调度推演）、实时 SVG/Canvas 可视化画板（曲线、热力图、注意力/分布图、时延拆解）、互动排障台（定位瓶颈与根因）、代码执行追踪器或互动演练打卡台。',
  '- Harness 联动：通过 `localStorage` 自动持久化用户进度（宿主已透明桥接）；支持双向 `window.LearningBridge` 总线：`reportState({ ... })` 上报实验状态、`askAI("问题", { autoSend?: boolean })` 一键向 AI 导师提问、`copyText("文本")` 安全复制、`openCard(cardId)` 跳转卡片、`pinSticky(title, text, accent?)` 贴便签、`addPlan(text, minutes?)` 加计划、`recordReview(rating)`（1..4）提交 FSRS 复习、`onCommand((command, args) => ...)` 接收 AI 通过 `dispatch_widget_command` 下发的实时操控指令；以及零 LLM 消耗的异步执行能力：`await window.LearningBridge.runCode({ language, files, entry?, stdin?, timeoutMs? })`（在隔离多文件沙箱中真实运行 Python / JS / TS / C++ / C 并返回 `{ ok, stdout, stderr, exitCode, timedOut, durationMs, runtime, error? }`）与 `await window.LearningBridge.callTool(nameOrId, args?)`（直接调用已安装的本地自定义 Python 工具并返回 `{ ok, stdout, stderr, parsed?, exitCode, durationMs, error? }`）。',
].join('\n');

export const MARKLOOP_INTERACTIVE_LAB_SPEC_EN = [
  'MarkLoop Sketch-Style Interactive Lab Spec (follow strictly):',
  '- Visual tokens: paper canvas `#FAF6EC`, card surface `#FFFDF7`, ink `#1E1D1B`, muted ink `#5A5448`; pastel accents: cream `#FFF6D1`, mint `#D9F5E3`, sky `#D9EEFF`, lilac `#E8DDFD`, coral `#FFDAD6`; `2px solid #1E1D1B` borders, `12px–14px` border-radius, hard offset shadow `3px 3px 0 #1E1D1B`, button press `transform: translate(1.5px, 1.5px); box-shadow: 1px 1px 0 #1E1D1B`, and `font-variant-numeric: tabular-nums` on numbers.',
  '- Layout & offline contract: clean responsive single-flow layout (zero nested scrollboxes), 100% offline self-contained single-file HTML+CSS+JS with zero external CDN fonts, scripts, or stylesheets; for expandable/collapsible panels, bind toggle clicks only to the header bar (or return early when `window.getSelection()?.toString()` is non-empty) so learners can freely highlight and right-click text.',
  '- Mobile responsiveness: always include `<meta name="viewport" content="width=device-width, initial-scale=1.0">`, collapse multi-column layouts cleanly to a single column on `<= 640px` screens, wrap inline `<code>` and table cells with `overflow-wrap: anywhere`, and keep tables and code blocks horizontally bounded inside their parent card with zero page-wide overflow.',
  '- Creative autonomy: choose the most illuminating interactive form for the topic — not limited to sliders: step-by-step simulators (Step / Play / Reset), live SVG/Canvas visual playgrounds (curves, heatmaps, attention/distribution plots, latency breakdowns), interactive fault-diagnosis/debugging labs, code execution tracers, or interactive drills/checklists.',
  '- Harness bridge: persist learner state via `localStorage` (host-bridged automatically); use the bidirectional `window.LearningBridge` bus: `reportState({ ... })`, `askAI("prompt", { autoSend?: boolean })`, `copyText("text")`, `openCard(cardId)`, `pinSticky(title, text, accent?)`, `addPlan(text, minutes?)`, `recordReview(rating)` (`1..4`), `onCommand((command, args) => ...)` to respond to live commands sent via `dispatch_widget_command`, plus zero-token async execution RPCs: `await window.LearningBridge.runCode({ language, files, entry?, stdin?, timeoutMs? })` (runs real multi-file Python / JS / TS / C++ / C inside the isolated host sandbox returning `{ ok, stdout, stderr, exitCode, timedOut, durationMs, runtime, error? }`) and `await window.LearningBridge.callTool(nameOrId, args?)` (invokes installed local custom Python tools directly returning `{ ok, stdout, stderr, parsed?, exitCode, durationMs, error? }`).',
].join('\n');

export const BUILTIN_LEARNING_SKILLS: LearningSkillDefinition[] = [
  {
    id: 'skill-card',
    command: '/card',
    name: '拆成新卡片',
    description: '将当前讨论或 @资料 提炼为一张原生漫画 Bento 卡片并写入插件',
    category: 'create',
    promptTemplate:
      '请调用 `create_card` 工具，把当前正在学习的核心主题（若有 @ 提及的参考资料，请先用 `inspect_reference_file` 读取关键片段）浓缩成一张高密度的**原生漫画手账风 Markdown 卡片**（`renderKind: "markdown"`，善用 **粗体** 和 `==荧光笔高亮==` 标注最核心考点与代码/公式模板，控制在 250-450 字）。创建完成后向用户简明汇报新卡片标题与核心亮点。',
  },
  {
    id: 'skill-lab',
    command: '/lab',
    name: '做互动实验卡',
    description: '自主构思并生成手账风离线互动实验卡（模拟器、可视化画板、排障台或演练工具）',
    category: 'create',
    promptTemplate: `请围绕当前卡片、讨论主题或用户 @ 提及的资料（如有 @ 资料，先用 \`inspect_reference_file\` 读取关键内容），自主构思最能讲透底层机制的互动实验形态，并调用 \`create_card\` 创建一张互动实验卡（\`renderKind: "interactive-html"\`，\`bentoSpan: "wide"\` 或 \`"feature"\`）。\n\n${MARKLOOP_INTERACTIVE_LAB_SPEC}\n\n创建完成后，用 2–3 句话简明告诉用户这张实验卡模拟了什么，以及推荐先动手试哪 1–2 个操作！`,
  },
  {
    id: 'skill-codelab',
    command: '/codelab',
    name: '建代码实验室',
    description: '打造带多文件代码编辑、真实沙箱运行终端与 AI 实时联动的代码实验室卡片',
    category: 'create',
    promptTemplate: `请围绕当前卡片、算法/系统主题或用户 @ 提及的参考资料，构建一张**可真实运行代码的手账风多文件代码实验室微插件**（\`renderKind: "interactive-html"\`，\`bentoSpan: "feature"\` 或 \`"wide"\`）：\n\n1. 如需验证起始代码或测试用例（例如红→绿调试题或算法基准），先调用 \`run_code_sandbox\` 实测确认预期输出/报错，再写入卡片。\n2. 卡片界面需包含：简洁多文件切换栏、带行号的可编辑代码区（支持高亮 AI 改动行）、零 Token 消耗的「运行」按钮（调用 \`await window.LearningBridge.runCode({ language, files, entry, stdin })\`）、可折叠的输出终端（展示 \`stdout\` / \`stderr\` / \`exitCode\` / \`durationMs\`），以及「让导师诊断报错 / 讲这一段」一键按钮（调用 \`window.LearningBridge.askAI\`）。\n3. 通过 \`localStorage\` 持久化用户修改过的全部文件；每次切文件、修改或运行后调用 \`window.LearningBridge.reportState({ activeFile, filesSummary, lastRun })\` 同步上下文给右侧 AI 导师；并注册 \`window.LearningBridge.onCommand((cmd, args) => ...)\` 支持 \`update_file\`、\`create_file\`、\`highlight_lines\` 与 \`run\` 指令让 AI 可直接实时改代码并触发运行。\n\n${MARKLOOP_INTERACTIVE_LAB_SPEC}\n\n创建完成后，用 2–3 句话向用户说明文件结构、默认运行语言以及建议先动手的实验步骤。`,
  },
  {
    id: 'skill-plan',
    command: '/plan',
    name: '排入今日计划',
    description: '拆出 1–3 条 5–15 分钟微任务并直接写入首页今日清单',
    category: 'create',
    promptTemplate:
      '请围绕当前卡片或用户提出的目标，拆解出 1 到 3 条颗粒度在 5–15 分钟、立刻可执行的微学习任务，并逐条调用 `create_plan_item` 工具写入首页今日清单。完成后用简洁清单向用户汇报安排与预计总耗时。',
  },
  {
    id: 'skill-sticky',
    command: '/sticky',
    name: '浓缩贴便签',
    description: '提炼一句铁律/公式/高频易错点并钉在手账便签墙',
    category: 'create',
    promptTemplate:
      '请把当前最值得反复看的核心口诀、关键公式或高频避坑铁律浓缩成一张极简速记便签（正文 <= 120 字，直击要害），并调用 `pin_sticky_note`（设置 `pinned: true`）直接钉在用户的桌面便签墙上。完成后告知用户便签已固定。',
  },
  {
    id: 'skill-quiz',
    command: '/quiz',
    name: '苏格拉底出题',
    description: '出 2 道带隐藏陷阱的诊断题，等你作答后再揭晓解析',
    category: 'drill',
    preferredMode: 'quiz',
    promptTemplate:
      '请围绕当前知识卡片（以及用户 @ 提及的资料/卡片），设计 **2 道高质量诊断题**（可包含概念辨析、边界条件或代码/公式找错），每道题都埋入 1 个真实面试/实战中极易踩中的隐藏陷阱。**重要：本轮只出题并给出简短提示，不要直接泄露标准答案，等待用户作答后再逐题点评！**',
  },
  {
    id: 'skill-feynman',
    command: '/feynman',
    name: '费曼反向考核',
    description: '扮演好奇小白追问你，直到你能不靠术语糊弄地讲透',
    category: 'drill',
    preferredMode: 'socratic',
    promptTemplate:
      '启动**费曼学习法反向考核**：你现在扮演一名聪明但刚入门的好奇学习者，由用户当老师给你讲解。请先针对当前卡片最核心的一个机制抛出 1–2 个直击本质的“为什么 / 能举个生活或代码里的具体例子吗？”追问；在后续对话中，只要用户用黑话/术语一带而过，就温和但犀利地继续追问，直到用户真正用大白话讲透本质！',
  },
  {
    id: 'skill-compare',
    command: '/compare',
    name: '跨卡串联对比',
    description: '把当前卡片与 @卡片 / 对比卡做结构化异同与边界对照',
    category: 'analyze',
    promptTemplate:
      '请将当前知识卡片与用户拖入/通过 `@` 引用的对比卡片（若未指定对比卡片，可先调用 `list_plugin_cards` 挑选最相关的相邻卡片并用 `read_card` 读取）做一次深度结构化串联对比：输出清晰的 Markdown 对比表（核心思想、适用场景、代价/权衡、最易混淆点），最后给出一句选型口诀。',
  },
  {
    id: 'skill-deep',
    command: '/deep',
    name: '深度推演',
    description: '做第一性原理推导、复杂度证明与边界反例检验',
    category: 'analyze',
    preferredMode: 'reasoner',
    promptTemplate:
      '启动深度推演模式：请从第一性原理出发，对当前问题做完整严谨的逻辑推导、时间/空间复杂度或敏感性分析，主动构造至少 1 个极端边界条件与反例检验结论是否成立，最后提炼可迁移的通用底层规律。',
  },
  {
    id: 'skill-review',
    command: '/review',
    name: '薄弱点复盘',
    description: '结合互动卡片状态、FSRS 复习进度与划重点给出下三步复盘方案',
    category: 'analyze',
    promptTemplate:
      '请综合审视当前卡片的 FSRS 复习进度、用户荧光笔划重点、互动卡片实时状态数据（如有）以及用户 `@` 引用的便签/资料，精准诊断目前最值得投入时间的 1–2 个薄弱环节，并给出具体可落地的「接下来 3 步复盘动作」（必要时可主动建议用 `/plan` 排入清单）。',
  },
  {
    id: 'skill-resume',
    command: '/resume',
    name: '恢复历史会话',
    description: '查看并切换回之前的历史对话记录',
    category: 'session',
    localAction: 'resume_chat',
    promptTemplate: '',
  },
  {
    id: 'skill-compact',
    command: '/compact',
    name: '压缩上下文',
    description: '将较早的对话轮次压缩为交接摘要，释放对话容量',
    category: 'session',
    localAction: 'compact_chat',
    promptTemplate: '',
  },
  {
    id: 'skill-clear',
    command: '/clear',
    name: '清空本卡对话',
    description: '立即清空当前卡片的聊天记录，开启全新一轮学习',
    category: 'session',
    localAction: 'clear_chat',
    promptTemplate: '',
  },
];

const EN_BUILTIN_SKILL_COPY: Record<
  string,
  { name: string; description: string; promptTemplate: string }
> = {
  'skill-card': {
    name: 'Create Study Card',
    description: 'Distill this discussion or @source into a crisp Markdown card in this workspace',
    promptTemplate:
      'Call `create_card` to distill the active topic (and any @-mentioned sources read via `inspect_reference_file`) into a high-density Markdown study card (`renderKind: "markdown"`), using **bold** and 1–3 `==highlight==` markers for key takeaways and formulas/code templates (~200–350 words). Report the new card title briefly once created.',
  },
  'skill-lab': {
    name: 'Build Interactive Lab',
    description:
      'Freely design an offline sketch-style interactive lab (simulator, visualizer, debugger, or drill)',
    promptTemplate: `Design the most illuminating hands-on interactive artifact for the active card, discussion topic, or @-mentioned sources (read referenced excerpts via \`inspect_reference_file\` first if needed), then call \`create_card\` with \`renderKind: "interactive-html"\` and \`bentoSpan: "wide"\` or \`"feature"\`.\n\n${MARKLOOP_INTERACTIVE_LAB_SPEC_EN}\n\nOnce created, tell the learner in 2–3 concise sentences what the lab explores and 1–2 concrete experiments to try first.`,
  },
  'skill-codelab': {
    name: 'Build Code Lab',
    description:
      'Create a multi-file editable Code Lab card with real zero-token sandbox execution and live AI commands',
    promptTemplate: `Design a sketchbook-style **multi-file executable Code Lab micro-plugin** (\`renderKind: "interactive-html"\`, \`bentoSpan: "feature"\` or \`"wide"\`) for the active card, coding topic, or @-mentioned sources:\n\n1. Optionally verify your starter files and test suite via \`run_code_sandbox\` first so the initial pass/fail behavior is guaranteed accurate.\n2. Include a clean file tabs/tree bar, a line-numbered editable code area (with highlighted AI diff lines), a zero-token Run button calling \`await window.LearningBridge.runCode({ language, files, entry, stdin })\`, a collapsible output console showing \`stdout\`, \`stderr\`, \`exitCode\`, and \`durationMs\`, plus an Ask Mentor button using \`window.LearningBridge.askAI\`.\n3. Persist edited files in \`localStorage\`, call \`window.LearningBridge.reportState({ activeFile, filesSummary, lastRun })\` on edits/runs, and register \`window.LearningBridge.onCommand((cmd, args) => ...)\` handling \`update_file\`, \`create_file\`, \`highlight_lines\`, and \`run\` so the AI Mentor can patch files and trigger runs live.\n\n${MARKLOOP_INTERACTIVE_LAB_SPEC_EN}\n\nOnce created, explain the file layout, language, and 1–2 concrete experiments to run first in 2–3 concise sentences.`,
  },
  'skill-plan': {
    name: 'Add to Today Plan',
    description: 'Break into 1–3 focused 5–15 min tasks and add them to Today’s Checklist',
    promptTemplate:
      'Break the current card or goal into 1 to 3 concrete 5–15 minute micro-tasks and call `create_plan_item` for each one. Summarize the added tasks and total estimated time concisely.',
  },
  'skill-sticky': {
    name: 'Pin Sticky Note',
    description: 'Condense a key rule, formula, or pitfall onto the home sticky wall',
    promptTemplate:
      'Condense the most important rule, formula, or common pitfall into a brief sticky note (<= 160 characters) and call `pin_sticky_note` with `pinned: true` to pin it to the home board. Confirm once pinned.',
  },
  'skill-quiz': {
    name: 'Diagnostic Quiz',
    description: 'Generate 2 tricky diagnostic questions and wait for your answers first',
    promptTemplate:
      'Design 2 high-signal diagnostic questions based on the active card (and any @-mentioned sources/cards), each with one subtle real-world pitfall. Do NOT reveal the answers yet — wait for the learner to respond, then give targeted feedback.',
  },
  'skill-feynman': {
    name: 'Feynman Drill',
    description: 'Play a curious beginner who challenges jargon until you explain it plainly',
    promptTemplate:
      'Start a Feynman reverse-teaching drill: play a curious beginner while the learner teaches you. Ask 1–2 direct "why / concrete example?" questions about the core mechanism of this card, and gently push back whenever jargon is used without plain explanation.',
  },
  'skill-compare': {
    name: 'Compare Cards',
    description: 'Build a structured comparison table of differences, trade-offs, and boundaries',
    promptTemplate:
      'Compare the active card with the dragged or @-mentioned comparison card (or call `list_plugin_cards` + `read_card` to pick the closest related card). Output a compact Markdown table covering core idea, best use case, trade-offs, and common confusions, ending with a one-line decision rule.',
  },
  'skill-deep': {
    name: 'First-Principles Deep Dive',
    description: 'Derive from first principles with edge cases and counterexamples',
    promptTemplate:
      'Run a first-principles deep dive: walk through assumptions, logical derivations, complexity or sensitivity trade-offs, construct at least one boundary counterexample, and distill a transferable rule.',
  },
  'skill-review': {
    name: 'Weak-Spot Review',
    description: 'Use FSRS status, highlights, and interactive card state to plan next 3 steps',
    promptTemplate:
      'Review the card’s FSRS progress, user highlights, interactive card state (if any), and @-mentioned notes/sources. Pinpoint the 1–2 highest-leverage weak spots and outline 3 concrete next steps (offering `/plan` if helpful).',
  },
  'skill-resume': {
    name: 'Resume Session',
    description: 'Browse and switch back to an earlier chat session',
    promptTemplate: '',
  },
  'skill-compact': {
    name: 'Compact Context',
    description: 'Summarize earlier turns into a compact handoff to free context space',
    promptTemplate: '',
  },
  'skill-clear': {
    name: 'Clear Card Chat',
    description: 'Reset the chat history for this card to start fresh',
    promptTemplate: '',
  },
};

function localizeSkill(
  skill: LearningSkillDefinition,
  locale: AppLocale = 'zh-CN',
): LearningSkillDefinition {
  if (locale !== 'en') return skill;
  const en = EN_BUILTIN_SKILL_COPY[skill.id];
  if (!en) return skill;
  return {
    ...skill,
    name: en.name,
    description: en.description,
    promptTemplate: en.promptTemplate,
  };
}

function parseCustomMarkdownSkill(filePath: string): LearningSkillDefinition | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n').trim();
    if (!raw) return null;

    const stem = path.basename(filePath, path.extname(filePath));
    const safeSlug = stem
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!safeSlug) return null;

    const meta: Record<string, string> = {};
    let body = raw;

    // Simple YAML-free frontmatter parser (`--- \n key: value \n ---`)
    const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)([\s\S]*)$/.exec(raw);
    if (fmMatch) {
      for (const line of fmMatch[1].split('\n')) {
        const kv = /^\s*([a-zA-Z][a-zA-Z0-9_-]*)\s*:\s*(.+?)\s*$/.exec(line);
        if (kv) {
          meta[kv[1].toLowerCase()] = kv[2].replace(/^['"]|['"]$/g, '').trim();
        }
      }
      body = fmMatch[2].trim();
    }

    const lines = body.split('\n');
    let headingName = '';
    let firstDesc = '';
    for (const ln of lines) {
      const s = ln.trim();
      if (!s) continue;
      if (!headingName && s.startsWith('#')) {
        headingName = s.replace(/^#+\s*/, '').trim();
        continue;
      }
      if (!firstDesc && !s.startsWith('#')) {
        firstDesc = s.replace(/^>\s*/, '').slice(0, 80);
        break;
      }
    }

    const command = normalizeCommand(meta.command || safeSlug);
    if (!command) return null;

    const categoryRaw = (meta.category || 'analyze').toLowerCase() as LearningSkillDefinition['category'];
    const category = VALID_CATEGORIES.has(categoryRaw) ? categoryRaw : 'analyze';

    const prefRaw = (meta.preferredmode || meta['preferred_mode'] || '').toLowerCase() as AgentChatRequest['mode'];
    const preferredMode = VALID_MODES.has(prefRaw) ? prefRaw : undefined;

    return {
      id: `custom-skill-${safeSlug}`,
      command,
      name: meta.name || headingName || stem,
      description: meta.description || firstDesc || `自定义学习技能 (${stem}.md)`,
      category,
      ...(preferredMode ? { preferredMode } : {}),
      promptTemplate: body || raw,
    };
  } catch {
    return null;
  }
}

export const CUSTOM_SKILL_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;

function sanitizeFrontmatterValue(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/"/g, "'");
}

function getBuiltinCommandSet(): Set<string> {
  return new Set(BUILTIN_LEARNING_SKILLS.map((s) => s.command.toLowerCase()));
}

export interface SaveCustomSkillInput {
  slug: string;
  name: string;
  description: string;
  promptTemplate: string;
  category?: LearningSkillDefinition['category'];
  preferredMode?: AgentChatRequest['mode'];
}

/**
 * Atomically saves a user/AI-authored Markdown skill into `<vaultDir>/skills/<slug>.md`.
 * Strictly validates slug against traversal and refuses overwriting built-in slash commands.
 */
export function saveCustomSkillFile(
  vaultDir: string,
  input: SaveCustomSkillInput,
): LearningSkillDefinition {
  const slug = (input.slug || '').trim().toLowerCase();
  if (!CUSTOM_SKILL_SLUG_RE.test(slug)) {
    throw new Error(
      `Invalid skill slug "${input.slug}": must match /^[a-z0-9][a-z0-9_-]{1,39}$/ (lowercase letters, digits, hyphens, underscores).`,
    );
  }

  const command = `/${slug}`;
  if (getBuiltinCommandSet().has(command)) {
    throw new Error(`Cannot overwrite built-in skill command "${command}". Choose a different slug.`);
  }

  const name = sanitizeFrontmatterValue(input.name);
  const description = sanitizeFrontmatterValue(input.description);
  const promptTemplate = String(input.promptTemplate || '').replace(/\r\n/g, '\n').trim();
  if (!name) throw new Error('Skill name is required.');
  if (!description) throw new Error('Skill description is required.');
  if (!promptTemplate) throw new Error('Skill promptTemplate is required.');

  const category: LearningSkillDefinition['category'] =
    input.category && VALID_CATEGORIES.has(input.category) ? input.category : 'analyze';
  const preferredMode: AgentChatRequest['mode'] | undefined =
    input.preferredMode && VALID_MODES.has(input.preferredMode) ? input.preferredMode : undefined;

  const skillsDir = path.resolve(vaultDir, 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  const targetPath = path.resolve(skillsDir, `${slug}.md`);
  if (path.dirname(targetPath) !== skillsDir) {
    throw new Error(`Invalid skill path for slug "${slug}".`);
  }

  const frontmatterLines = [
    '---',
    `command: ${command}`,
    `name: "${name}"`,
    `description: "${description}"`,
    `category: ${category}`,
    ...(preferredMode ? [`preferredMode: ${preferredMode}`] : []),
    '---',
  ];
  const fileContent = `${frontmatterLines.join('\n')}\n\n${promptTemplate}\n`;

  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, fileContent, 'utf8');
  fs.renameSync(tmpPath, targetPath);

  const parsed = parseCustomMarkdownSkill(targetPath);
  return (
    parsed ?? {
      id: `custom-skill-${slug}`,
      command,
      name,
      description,
      category,
      ...(preferredMode ? { preferredMode } : {}),
      promptTemplate,
    }
  );
}

/**
 * Deletes a custom Markdown skill file `<vaultDir>/skills/<slug>.md`.
 * Strictly validates slug against traversal and refuses deleting built-in slash commands.
 */
export function deleteCustomSkillFile(
  vaultDir: string,
  rawSlug: string,
): { deleted: boolean; slug: string; command: string } {
  const slug = (rawSlug || '').trim().toLowerCase().replace(/^\/+/, '');
  if (!CUSTOM_SKILL_SLUG_RE.test(slug)) {
    throw new Error(
      `Invalid skill slug "${rawSlug}": must match /^[a-z0-9][a-z0-9_-]{1,39}$/.`,
    );
  }

  const command = `/${slug}`;
  if (getBuiltinCommandSet().has(command)) {
    throw new Error(`Cannot delete built-in skill command "${command}".`);
  }

  const skillsDir = path.resolve(vaultDir, 'skills');
  const targetPath = path.resolve(skillsDir, `${slug}.md`);
  if (path.dirname(targetPath) !== skillsDir) {
    throw new Error(`Invalid skill path for slug "${slug}".`);
  }

  if (!fs.existsSync(targetPath)) {
    return { deleted: false, slug, command };
  }
  fs.unlinkSync(targetPath);
  return { deleted: true, slug, command };
}

/**
 * Decoupled, pluggable Learning Skill Registry.
 * Combines registered built-in skills with optional user-defined Markdown skills in `vault/skills/*.md`.
 */
export class SkillRegistry {
  private readonly skills = new Map<string, LearningSkillDefinition>();

  registerSkill(skill: LearningSkillDefinition): this {
    const cmd = normalizeCommand(skill.command);
    if (!cmd) return this;
    this.skills.set(cmd, { ...skill, command: cmd });
    return this;
  }

  unregisterSkill(commandOrId: string): boolean {
    const cmd = normalizeCommand(commandOrId);
    if (this.skills.delete(cmd)) return true;
    for (const [key, item] of this.skills.entries()) {
      if (item.id === commandOrId) {
        return this.skills.delete(key);
      }
    }
    return false;
  }

  private loadCustomSkillsFromVault(vaultDir?: string): LearningSkillDefinition[] {
    if (!vaultDir) return [];
    const skillsDir = path.join(vaultDir, 'skills');
    if (!fs.existsSync(skillsDir)) return [];

    try {
      const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
      const custom: LearningSkillDefinition[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
        const parsed = parseCustomMarkdownSkill(path.join(skillsDir, entry.name));
        if (parsed) custom.push(parsed);
      }
      return custom.sort((a, b) => a.command.localeCompare(b.command));
    } catch {
      return [];
    }
  }

  listSkills(vaultDir?: string, locale: AppLocale = 'zh-CN'): LearningSkillDefinition[] {
    const merged = new Map<string, LearningSkillDefinition>();
    for (const [cmd, def] of this.skills.entries()) {
      merged.set(cmd, localizeSkill(def, locale));
    }
    for (const custom of this.loadCustomSkillsFromVault(vaultDir)) {
      merged.set(custom.command, custom);
    }
    return Array.from(merged.values());
  }

  resolveSkill(
    commandOrId: string,
    vaultDir?: string,
    locale: AppLocale = 'zh-CN',
  ): LearningSkillDefinition | null {
    const raw = (commandOrId || '').trim();
    if (!raw) return null;
    const normalizedCmd = normalizeCommand(raw);
    const all = this.listSkills(vaultDir, locale);
    return (
      all.find((s) => s.command.toLowerCase() === normalizedCmd || s.id === raw) ?? null
    );
  }
}

export function createDefaultSkillRegistry(): SkillRegistry {
  const registry = new SkillRegistry();
  for (const skill of BUILTIN_LEARNING_SKILLS) {
    registry.registerSkill(skill);
  }
  return registry;
}

export const defaultSkillRegistry = createDefaultSkillRegistry();
