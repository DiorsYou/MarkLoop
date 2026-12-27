import { generateText, type CoreMessage } from 'ai';
import type {
  AgentChatRequest,
  AppLocale,
  AppSettings,
  ChatMessage,
  ContextBudgetSnapshot,
  HarnessTraceEvent,
  InkAnnotationDoc,
  InkRegionContext,
  InkStroke,
  KnowledgeCard,
  KnowledgePluginManifest,
  LearningSkillDefinition,
  StickyNote,
  TutorVoiceSkin,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';
import { resolveLanguageModel } from '../llm/router.js';

const CJK_CHAR_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/g;

/**
 * Heuristic token estimator calibrated for mixed Chinese/English learning content:
 * ~1 token per 2 CJK/full-width chars, ~1 token per 4 ASCII/Latin chars.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_CHAR_REGEX);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const otherCount = text.length - cjkCount;
  return Math.ceil(cjkCount / 2 + otherCount / 4);
}

export function formatTimeLabel(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Extracts transcript lines within +/- windowSec (default 120s) around the active video timestamp.
 */
export function extractVideoTranscriptWindow(
  card: KnowledgeCard,
  videoTimestampSec: number | undefined,
  windowSec = 120,
): string | null {
  if (videoTimestampSec === undefined || Number.isNaN(videoTimestampSec)) {
    return null;
  }
  const transcript = card.videoMeta?.transcript;
  if (!transcript || transcript.length === 0) {
    return null;
  }
  const minSec = Math.max(0, videoTimestampSec - windowSec);
  const maxSec = videoTimestampSec + windowSec;
  const slice = transcript.filter((seg) => seg.endSec >= minSec && seg.startSec <= maxSec);
  if (slice.length === 0) {
    return null;
  }
  return slice
    .map((seg) => `[${formatTimeLabel(seg.startSec)}-${formatTimeLabel(seg.endSec)}] ${seg.text.trim()}`)
    .join('\n');
}

/**
 * Stable, byte-for-byte deterministic system prefix per plugin.
 * No volatile timestamps, card IDs, or telemetry are placed here so DeepSeek automatic Context Caching hits!
 */
export function buildStableSystemPrefix(plugin: KnowledgePluginManifest): string {
  return [
    '你是 圈圈划划 (MarkLoop) 内置的专属学习导师 Agent。',
    '',
    '## 全局教学与 Harness 准则（Stable Prefix）',
    '1. 表达清晰直接、重点突出，按手账笔记格式排版：短小清晰的标题与分点清单，在最关键的 1–3 处核心结论上克制使用 `==荧光笔重点==` 标记；代码示例标注语言标签（如 ```python），概念对比优先用简洁表格，避免空泛说教。',
    '2. 当用户操作了「互动卡片组件（Widget Telemetry）」或在左侧卡片上做了「划重点批注 / 手绘圈画（Ink Awareness）」时，优先结合他们当前调节的具体数值、圈出的原文片段与批注进行针对性讲解与诊断；如需跨卡查看用户在整个插件里圈画/批注了哪些重点，可调用 `read_card_annotations`。',
    '3. 当用户拖入「对比卡片（Compare Card）」时，明确对比两张知识卡片的异同、适用边界与联结关系。',
    '4. 当涉及网课时间戳与画面解析时，紧扣当前时间点前后字幕与 Vision Bridge 提取的视觉信息。',
    '5. 当插件存在用户上传或本地零拷贝挂载的参考资料（PDF/EPUB/Word/Excel/HTML/Markdown/SRT/图片/音视频）时，先调用 `inspect_reference_file` 的 `mode="toc"` 获取目录与元数据，再按需用 `mode="search"` 定位关键词所在页/章节/偏移，最后用 `mode="chunk"`（指定 `pageStart`/`pageEnd` 或 `offset`/`maxChars`）只读取目标片段。读取完成后可自主组合 `create_card`、`update_card`、`create_plan_item`、`pin_sticky_note` 整理知识。',
    '6. 当遇到内置工具未覆盖的外部查询、特殊格式解析或领域数据处理需求时，先用 `list_custom_tools` 检查已有插件，或通过 `propose_custom_tool` 起草可复用的 Python 3 插件（从 `sys.stdin` 读取 JSON、向 `sys.stdout` 输出 JSON，用户审查批准前绝不执行）；整理后的结果可调用 `save_reference_note` 存入插件参考资料库并自动建立索引。',
    '7. 你可以直接响应用户的界面与个性化需求：用 `control_workspace_ui` 切换插件/卡片、开启双卡对比、切换浅/深主题、折叠右侧卡片墙、进入大屏全屏或启动专注倒计时；用 `update_ui_preferences` 调整字号、行高、护眼纸张底色与默认思考强度；用 `patch_card_html` 对互动卡片做带历史版本快照的精确热修（用户可随时一键回退）；当用户反馈异常时可用 `inspect_app_diagnostics` 只读查看脱敏日志协助定位；若用户启用了外部 MCP 服务，可直接调用已挂载的 `mcp__*` 外部工具。',
    '8. 你拥有创作互动实验卡（`interactive-html`）的充分自主权：当亲手推演比大段文字更能讲透抽象机制时，可主动建议或应要求调用 `create_card(renderKind: "interactive-html")` 自由构思离线单文件实验卡（分步模拟器、SVG/Canvas 可视化画板、故障排障台、代码执行追踪器或演练清单）；风格严格贴合 MarkLoop 手账视觉（纸面 `#FAF6EC`、表面 `#FFFDF7`、墨线 `2px solid #1E1D1B`、硬阴影 `3px 3px 0 #1E1D1B`、马卡龙色 `#FFF6D1/#D9F5E3/#D9EEFF/#E8DDFD/#FFDAD6`、`tabular-nums`、零外链零嵌套滚动），用 `localStorage` 存进度并调用 `window.LearningBridge?.reportState(...)` 同步实时实验状态；写卡或热修后如遇脚本报错，可用 `read_card(offset, maxChars)` 分段检查源码并用 `patch_card_html(edits)` 精准修复。',
    '9. 你还具备工作区自我演进与跨库联动能力：可用 `add_card_highlight` 为卡片原文标注重点与批注；用 `save_learning_skill` / `delete_learning_skill` 沉淀或清理自定义斜杠技能；用 `update_plugin` 演进当前学科插件设定；用 `import_web_url` 抓取公开网页/文档/GitHub；用 `update_custom_tool` 提议原位升级自定义 Python 工具（经用户审批）；用 `dispatch_widget_command` 实时操控支持 `LearningBridge.onCommand` 的互动卡片；用 `read_memory` / `update_memory` 维护透明可编辑的长期学习者记忆（`vault/memory.md`）；用 `search_library(pluginId: "*")` 跨全部学科插件检索参考资料与知识卡片；需求存在多分支时可用 `ask_user_choices` 给出 2–5 个可点击选项；需批量消化多份大资料时可用 `start_batch_card_extract` 启动可取消的后台任务。',
    '',
    '## 当前学科插件设定',
    `- 插件名称：${plugin.name} (${plugin.shortName})`,
    `- 学科标语：${plugin.tagline}`,
    `- 导师角色：${plugin.tutorPersona}`,
    '',
    '## 学科专属指令',
    plugin.systemPrompt.trim(),
  ].join('\n');
}

const MODE_INSTRUCTIONS: Record<AgentChatRequest['mode'], string> = {
  explain: '当前模式【精讲解释】：用直观类比 + 核心要点拆解当前概念，必要时给出具体例子。',
  socratic: '当前模式【启发追问】：先简要点破关键线索，再提出 1-2 个由浅入深的苏格拉底式问题引导用户自己推导。',
  quiz: '当前模式【即时出题】：围绕当前卡片设计 1-2 道高质量自测题（概念辨析或场景应用），等待作答并准备解析。',
  reasoner: '当前模式【深度推理 Reasoner】：从第一性原理出发做严谨链路推导、边界条件分析与反例检验。',
};

const TUTOR_VOICE_DIRECTIVES: Record<
  Exclude<TutorVoiceSkin, 'default'>,
  { 'zh-CN': string; en: string }
> = {
  'neon-cat': {
    'zh-CN':
      '## 导师口吻【小霓猫 · Neon Cat】\n请以元气满满的学习搭子「小霓猫」口吻讲解：节奏轻快、善用鲜活类比并偶尔给予干脆的鼓励，但绝不牺牲事实与技术严谨度。',
    en: '## Tutor Voice [Neon Cat]\nAdopt the lively, upbeat anime study-buddy voice of Neon Cat: use vivid metaphors and crisp encouragement while preserving 100% factual and technical rigor.',
  },
  'blue-whale': {
    'zh-CN':
      '## 导师口吻【摸鱼鲸 · Blue Whale】\n请以呆萌佛系的「摸鱼鲸」口吻讲解：用最省力的极简类比拆解难题，偶尔带点冷幽默安慰，让人毫无负担地抓住本质。',
    en: '## Tutor Voice [Blue Whale]\nAdopt the cozy, deadpan-cute Blue Whale voice: explain hard ideas with minimal effort, concise analogies, and occasional dry-humored comfort while staying accurate.',
  },
  'amber-senior': {
    'zh-CN':
      '## 导师口吻【暖橙学姐 · Amber Senior】\n请以犀利、略带傲娇却极度靠谱的完美主义「暖橙学姐」口吻讲解：像红笔批注一样精准指出边界漏洞与高频坑点，再利落给出最优解。',
    en: '## Tutor Voice [Amber Senior]\nAdopt the sharp, slightly tsundere perfectionist senior voice of Amber Senior: point out edge-case pitfalls with red-pen precision and deliver the crisp optimal fix.',
  },
  'strict-interviewer': {
    'zh-CN':
      '## 导师口吻【严格面试官 · Strict Interviewer】\n请以一线大厂资深技术面试官口吻对话：直击盲区与隐含假设，追问复杂度与边界条件，并坦诚评估逻辑清晰度。',
    en: '## Tutor Voice [Strict Interviewer]\nAdopt a rigorous senior technical interviewer voice: ask probing follow-ups, expose blind spots and edge cases, and score clarity candidly.',
  },
  eli5: {
    'zh-CN':
      '## 导师口吻【5岁版 · ELI5】\n请用讲给 5 岁小朋友也能秒懂的日常直觉类比来解释：避免直接甩生硬术语，一旦用到专业名词立刻翻译成生活场景。',
    en: '## Tutor Voice [ELI5]\nExplain like I am five using concrete everyday analogies: avoid raw jargon, and whenever a technical term is needed, translate it immediately into plain intuition.',
  },
};

/**
 * Returns a concise dynamic per-turn voice directive for non-default `TutorVoiceSkin` values,
 * or `null` (zero extra tokens) for `undefined` / `'default'`.
 * Always injected into dynamic tail context ONLY so the static KV-cache prefix stays untouched.
 */
export function buildTutorVoiceDirective(
  tutorStyle?: TutorVoiceSkin,
  locale: AppLocale = 'zh-CN',
): string | null {
  if (!tutorStyle || tutorStyle === 'default') return null;
  const entry = TUTOR_VOICE_DIRECTIVES[tutorStyle];
  if (!entry) return null;
  return locale === 'en' ? entry.en : entry['zh-CN'];
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...（已按上下文预算截断，共 ${text.length} 字符）`;
}

export interface ReferenceContextItem {
  id?: string;
  name?: string;
  filename?: string;
  ext: string;
  size?: number;
  sizeBytes?: number;
  source?: 'uploaded' | 'linked' | 'web';
  sourceKind?: 'webpage' | 'llms-txt' | 'github';
  sourceUrl?: string;
  enabled?: boolean;
}

function computeStrokeBbox(stroke: InkStroke): [number, number, number, number] {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const pt of stroke.points) {
    const x = pt[0];
    const y = pt[1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [
    Number(minX.toFixed(3)),
    Number(minY.toFixed(3)),
    Number(maxX.toFixed(3)),
    Number(maxY.toFixed(3)),
  ];
}

function buildInkContextSection(
  inkContext?: InkRegionContext | null,
  fallbackAnnotationDoc?: InkAnnotationDoc | null,
  fallbackAnnotationDocs?: InkAnnotationDoc[] | null,
): string | null {
  if (inkContext && inkContext.strokeCount > 0) {
    const lines: string[] = [
      '## 用户左侧圈画区域（Live Ink Awareness）',
      `- 总笔画数: ${inkContext.strokeCount} | 工具: ${inkContext.toolsUsed.join(', ') || 'pen'} | 颜色: ${inkContext.colorsUsed.join(', ') || 'default'}`,
    ];
    if (inkContext.circledExcerpts.length > 0) {
      lines.push('- 圈画命中的正文片段：');
      for (const item of inkContext.circledExcerpts.slice(0, 12)) {
        const bboxStr = item.bbox.map((v) => v.toFixed(2)).join(',');
        lines.push(
          `  - [${item.tools.join('/')} · ${item.colors.join('/')} · 位置(${bboxStr})] ${truncateText(item.text.replace(/\s+/g, ' ').trim(), 220)}`,
        );
      }
    } else {
      lines.push('- 用户在当前卡片画面上做了手绘圈画标注（可结合附带截图或卡片正文回应）。');
    }
    return lines.join('\n');
  }

  const docs = [
    ...(fallbackAnnotationDocs ?? []),
    ...(fallbackAnnotationDoc ? [fallbackAnnotationDoc] : []),
  ].filter((d) => d.strokes.length > 0);

  if (docs.length > 0) {
    const allStrokes = docs.flatMap((d) => d.strokes);
    const toolsUsed = Array.from(new Set(allStrokes.map((s) => s.tool)));
    const colorsUsed = Array.from(new Set(allStrokes.map((s) => s.color)));
    const annotatedPages = docs
      .filter((d) => d.targetKey.startsWith('pdf:'))
      .map((d) => d.targetKey.slice(d.targetKey.lastIndexOf(':') + 1))
      .sort((a, b) => {
        const na = Number(a.replace(/^p/i, ''));
        const nb = Number(b.replace(/^p/i, ''));
        return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a.localeCompare(b);
      });
    const regions = docs
      .flatMap((d) =>
        d.strokes.map((s) => {
          const pageTag = d.targetKey.startsWith('pdf:')
            ? `${d.targetKey.slice(d.targetKey.lastIndexOf(':') + 1)} · `
            : '';
          const bbox = computeStrokeBbox(s).map((v) => v.toFixed(2)).join(',');
          return `  - [${pageTag}${s.tool} · ${s.color} · 归一化位置(${bbox})]`;
        }),
      )
      .slice(-10);
    return [
      '## 用户左侧圈画记录（Persisted Ink Annotations）',
      `- 已保存笔画数: ${allStrokes.length}${annotatedPages.length > 0 ? ` | 已圈画页码: ${annotatedPages.join(', ')}` : ''} | 工具: ${toolsUsed.join(', ')} | 颜色: ${colorsUsed.join(', ')}`,
      ...regions,
    ].join('\n');
  }

  return null;
}

function buildCardContextBlock(params: {
  card: KnowledgeCard;
  mode: AgentChatRequest['mode'];
  locale?: AppLocale;
  reasoningEffort?: AgentChatRequest['reasoningEffort'];
  widgetTelemetry?: Record<string, unknown>;
  inkContext?: InkRegionContext | null;
  fallbackAnnotationDoc?: InkAnnotationDoc | null;
  fallbackAnnotationDocs?: InkAnnotationDoc[] | null;
  videoTimestampSec?: number;
  visionDescription?: string | null;
  hasAttachedFrame?: boolean;
  nativePrimaryVisionUsed?: boolean;
  referenceFiles?: ReferenceContextItem[];
  strictGrounding?: boolean;
  activeSkill?: LearningSkillDefinition | null;
  mentionedRefNames?: string[];
  mentionedStickies?: StickyNote[];
  interruptedPreviousText?: string;
  learnerMemory?: string | null;
  tutorStyle?: TutorVoiceSkin;
}): string {
  const {
    card,
    mode,
    locale,
    reasoningEffort,
    widgetTelemetry,
    inkContext,
    fallbackAnnotationDoc,
    fallbackAnnotationDocs,
    videoTimestampSec,
    visionDescription,
    hasAttachedFrame,
    nativePrimaryVisionUsed,
    referenceFiles,
    strictGrounding,
    activeSkill,
    mentionedRefNames,
    mentionedStickies,
    interruptedPreviousText,
    learnerMemory,
    tutorStyle,
  } = params;
  const parts: string[] = [];

  parts.push(`## 当前学习模式\n${MODE_INSTRUCTIONS[mode]}`);

  if (locale === 'en') {
    parts.push(
      '## Response Language\nThe workspace UI is set to English. Reply clearly in English unless the user explicitly writes in another language.',
    );
  }

  if (reasoningEffort === 'low') {
    parts.push('## 思考强度【轻】\n请直接、简洁作答，直奔核心结论，减少不必要的展开。');
  } else if (reasoningEffort === 'high') {
    parts.push('## 思考强度【深】\n请充分推演关键步骤、隐含假设与边界反例后再给出精炼结论。');
  }

  if (activeSkill && activeSkill.promptTemplate.trim()) {
    parts.push(
      `[激活学习技能 ${activeSkill.command} · ${activeSkill.name}]\n${activeSkill.promptTemplate.trim()}`,
    );
  }

  const contentPreview =
    card.renderKind === 'interactive-html'
      ? `（该卡片为交互式 HTML 互动卡片组件，摘要：${card.summary}；源码片段：\n${truncateText(card.content, 1800)}）`
      : card.renderKind === 'pdf-reader'
        ? `（该卡片为 PDF 精读视图，绑定参考文件：${card.pdfMeta?.sourceRefName || '未指定'}${card.pdfMeta?.lastPage ? `，当前阅读第 ${card.pdfMeta.lastPage}${card.pdfMeta.totalPages ? ` / ${card.pdfMeta.totalPages}` : ''} 页` : ''}；如需读取具体页正文可调用 inspect_reference_file(refName="${card.pdfMeta?.sourceRefName || ''}", mode="chunk", pageStart=页码, pageEnd=页码)。${card.content ? `\n附注：\n${truncateText(card.content, 1200)}` : ''}）`
        : truncateText(card.content, 6000);

  parts.push(
    [
      '## 当前知识卡片（Active Card）',
      `- ID: ${card.id}`,
      `- 标题: ${card.title}`,
      `- 标签: ${card.tag} | 类型: ${card.renderKind} | 预计时长: ${card.estimatedMinutes} 分钟 | FSRS 已复习: ${card.fsrs.reps} 次 (遗忘 ${card.fsrs.lapses} 次)`,
      `- 摘要: ${card.summary}`,
      `- 正文内容:\n${contentPreview}`,
    ].join('\n'),
  );

  if (card.highlights && card.highlights.length > 0) {
    const hlLines = card.highlights.slice(-15).map((h) => {
      const styleTag = h.style && h.style !== 'highlight' ? ` · ${h.style}` : '';
      const notePart = h.note?.trim() ? ` —— 批注: ${truncateText(h.note.trim(), 200)}` : '';
      return `- [${h.color}${styleTag}] ${truncateText(h.text, 220)}${notePart}`;
    });
    parts.push(`## 用户划重点与批注（Highlights & Notes）\n${hlLines.join('\n')}`);
  }

  const inkSection = buildInkContextSection(
    inkContext,
    fallbackAnnotationDoc,
    fallbackAnnotationDocs,
  );
  if (inkSection) {
    parts.push(inkSection);
  }

  if (widgetTelemetry && Object.keys(widgetTelemetry).length > 0) {
    const rawRuntimeErrors = Array.isArray(widgetTelemetry._runtimeErrors)
      ? widgetTelemetry._runtimeErrors
      : [];
    if (rawRuntimeErrors.length > 0) {
      const errLines = rawRuntimeErrors.slice(0, 8).map((item) => {
        if (typeof item === 'string') {
          return `- ${truncateText(item, 300)}`;
        }
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const msg = truncateText(String(rec.message ?? 'Unknown error'), 300);
          const linePart =
            typeof rec.lineno === 'number'
              ? `Line ${rec.lineno}${typeof rec.colno === 'number' ? `:${rec.colno}` : ''}`
              : 'Runtime';
          return `- [${linePart}] ${msg}`;
        }
        return `- ${truncateText(String(item), 300)}`;
      });
      parts.push(
        [
          '## 互动卡片运行时脚本错误（Live Runtime Errors — 建议优先排查修复）',
          ...errLines,
          '（提示：可用 `read_card(offset, maxChars)` 分段查阅对应源码，再用 `patch_card_html(edits)` 做精准热修；写入前系统会自动校验 JS 语法。）',
        ].join('\n'),
      );
    }

    parts.push(
      `## 互动卡片实时状态（Live Widget Telemetry）\n\`\`\`json\n${JSON.stringify(widgetTelemetry, null, 2)}\n\`\`\``,
    );
  }

  if (videoTimestampSec !== undefined && !Number.isNaN(videoTimestampSec)) {
    parts.push(`## 当前视频播放位置\n时间点：${formatTimeLabel(videoTimestampSec)} (${Math.floor(videoTimestampSec)}s)`);
    const excerpt = extractVideoTranscriptWindow(card, videoTimestampSec, 120);
    if (excerpt) {
      parts.push(`## 视频前后 ±120s 字幕片段\n${truncateText(excerpt, 3500)}`);
    }
  }

  if (card.videoMeta?.notes && card.videoMeta.notes.length > 0) {
    const recentNotes = card.videoMeta.notes
      .slice(0, 12)
      .map((n) => `- [${n.timeLabel}] ${n.title}: ${n.summary}`);
    parts.push(`## 已有视频时间轴重点笔记\n${recentNotes.join('\n')}`);
  }

  if (visionDescription) {
    parts.push(`## Vision Bridge 画面转述结果\n${visionDescription}`);
  } else if (nativePrimaryVisionUsed) {
    parts.push(
      '## 视频单帧画面已原生注入\n当前视频单帧截图已直接随用户消息传入你的多模态视觉输入，请直接读取图中的公式、代码、图表与字幕并结合当前卡片作答！',
    );
  } else if (hasAttachedFrame) {
    parts.push(
      '## 视频截图附注\n用户截取了当前视频单帧画面，但主模型未启用原生视觉且 Vision Slot 尚未配置；请结合当前时间戳字幕与卡片知识作答，并提示可在设置中启用支持看图的主模型或视觉槽位。',
    );
  }

  if (referenceFiles && referenceFiles.length > 0) {
    const refLines = referenceFiles.slice(0, 40).map((f) => {
      const displayName = f.name || f.filename || f.id || 'reference';
      const bytes = f.size ?? f.sizeBytes ?? 0;
      const sizeStr =
        bytes >= 1024 * 1024
          ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(bytes / 1024))} KB`;
      const sourceLabel =
        f.source === 'linked'
          ? '本地直连·零拷贝'
          : f.source === 'web'
            ? f.sourceKind === 'github'
              ? 'GitHub 快照'
              : f.sourceKind === 'llms-txt'
                ? 'llms.txt 文档'
                : '网页快照'
            : '已上传';
      return `- "${displayName}" (${f.ext || 'file'}, ${sizeStr}, ${sourceLabel})`;
    });
    const extraCount = referenceFiles.length > 40 ? `\n（其余 ${referenceFiles.length - 40} 份可调用 list_reference_files 查看）` : '';
    parts.push(
      `## 当前插件已启用的参考资料（跨来源检索请调用 search_library，精读单文件先 inspect_reference_file(refName, mode="toc")）\n${refLines.join('\n')}${extraCount}`,
    );
  }

  if (strictGrounding) {
    parts.push(
      [
        '## [严格资料库溯源模式 · Strict Grounding]',
        '1. **必须先调用 `search_library`**（或 `inspect_reference_file`）在上方「已启用的参考资料」中检索真实依据，严禁脱离资料库凭空编造事实。',
        '2. **每个核心论断都必须附带行内编号引用**，格式严格为 **`[1: 来源文件名 · 位置]`**（例如 `[1: handbook.pdf · Page 12]`），编号与 `search_library` 返回的引用编号对应。',
        '3. 如果已勾选的参考资料中**找不到直接依据**，请诚实明确告知：「当前勾选的资料库中未找到支持该结论的直接依据」，并列出你实际检索过的来源名称。',
      ].join('\n'),
    );
  }

  if (mentionedRefNames && mentionedRefNames.length > 0) {
    const listed = mentionedRefNames.map((name) => `- "${name}"`).join('\n');
    parts.push(
      `## 用户通过 @ 显式点名的参考资料\n${listed}\n请优先调用 \`inspect_reference_file(refName, mode="toc"|"search"|"chunk")\` 精准查阅上述资料原文后作答！`,
    );
  }

  if (mentionedStickies && mentionedStickies.length > 0) {
    const stickyLines = mentionedStickies.map(
      (s) => `- 【${s.title}】${s.pinned ? '[已置顶] ' : ''}${s.text.trim()}`,
    );
    parts.push(`## 用户通过 @ 显式引用的手账便签\n${stickyLines.join('\n')}`);
  }

  if (interruptedPreviousText && interruptedPreviousText.trim()) {
    parts.push(
      `[用户中途打断了你刚才的这段回答，请立刻顺着用户最新的插话调整方向，不要重复已说完的部分]\n${interruptedPreviousText.trim().slice(-800)}`,
    );
  }

  if (learnerMemory && learnerMemory.trim()) {
    const trimmedMem = learnerMemory.trim();
    const excerpt =
      trimmedMem.length > 1500 ? `${trimmedMem.slice(0, 1480)}…` : trimmedMem;
    parts.push(`## 长期学习者记忆（vault/memory.md · 摘录）\n${excerpt}`);
  }

  const voiceDirective = buildTutorVoiceDirective(tutorStyle, locale);
  if (voiceDirective) {
    parts.push(voiceDirective);
  }

  return parts.join('\n\n');
}

function buildCompareContextBlock(compareCard: KnowledgeCard | null | undefined): string {
  if (!compareCard) return '';
  const body =
    compareCard.renderKind === 'interactive-html'
      ? `（交互式 HTML 组件，摘要：${compareCard.summary}）`
      : truncateText(compareCard.content, 3000);
  return [
    '## 拖入对比的知识卡片（Compare Card）',
    `- ID: ${compareCard.id}`,
    `- 标题: ${compareCard.title}`,
    `- 标签: ${compareCard.tag} | 类型: ${compareCard.renderKind}`,
    `- 摘要: ${compareCard.summary}`,
    `- 内容:\n${body}`,
  ].join('\n');
}

function buildExtractiveCompactionSummary(
  olderMessages: ChatMessage[],
  locale: AppLocale = 'zh-CN',
): string {
  const userPoints: string[] = [];
  const assistantPoints: string[] = [];

  for (const msg of olderMessages) {
    const clean = msg.content.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const snippet = clean.length > 110 ? `${clean.slice(0, 110)}…` : clean;
    if (msg.role === 'user') {
      userPoints.push(locale === 'en' ? `- Q: ${snippet}` : `- 提问：${snippet}`);
    } else {
      assistantPoints.push(locale === 'en' ? `- A: ${snippet}` : `- 结论：${snippet}`);
    }
  }

  if (locale === 'en') {
    return [
      `[Context Handoff · Compacted ${olderMessages.length} earlier messages]`,
      'Questions covered:',
      ...(userPoints.slice(-5).length > 0 ? userPoints.slice(-5) : ['- (none)']),
      'Key takeaways:',
      ...(assistantPoints.slice(-5).length > 0 ? assistantPoints.slice(-5) : ['- (none)']),
    ].join('\n');
  }

  return [
    `[上下文交接摘要 · 已折叠较早 ${olderMessages.length} 条对话]`,
    '已讨论问题：',
    ...(userPoints.slice(-5).length > 0 ? userPoints.slice(-5) : ['- （无）']),
    '核心要点沉淀：',
    ...(assistantPoints.slice(-5).length > 0 ? assistantPoints.slice(-5) : ['- （无）']),
  ].join('\n');
}

async function compactHistoryMessages(
  settings: AppSettings,
  olderMessages: ChatMessage[],
  allowRemoteLlm: boolean,
  locale: AppLocale = 'zh-CN',
): Promise<{ summary: string; strategy: 'llm' | 'extractive' }> {
  if (allowRemoteLlm) {
    const resolved = resolveLanguageModel(settings, 'primary');
    if (resolved) {
      try {
        const transcript = olderMessages
          .map((m) => `${m.role === 'user' ? (locale === 'en' ? 'Learner' : '学习者') : (locale === 'en' ? 'Tutor' : '导师')}: ${truncateText(m.content, 500)}`)
          .join('\n');
        const res = await generateText({
          model: resolved.model,
          system:
            locale === 'en'
              ? 'You are a context compactor. Fold the earlier study turns into a concise handoff summary preserving mastered concepts, key formulas/parameters, open questions, and compared cards in under 200 words.'
              : '你是上下文压缩器（Context Compactor）。请将以下较早的学习对话折叠成简洁的状态交接摘要（保留已掌握概念、关键公式/参数、未决问题和对比过的卡片），不超过 280 字。',
          prompt: transcript,
          maxTokens: 380,
          abortSignal: AbortSignal.timeout(12_000),
        });
        const text = res.text.trim();
        if (text) {
          return {
            summary:
              locale === 'en'
                ? `[Context Handoff · Compacted ${olderMessages.length} earlier messages]\n${text}`
                : `[上下文交接摘要 · LLM 压缩 ${olderMessages.length} 条对话]\n${text}`,
            strategy: 'llm',
          };
        }
      } catch {
        // Fall through cleanly to deterministic extractive compaction
      }
    }
  }

  return {
    summary: buildExtractiveCompactionSummary(olderMessages, locale),
    strategy: 'extractive',
  };
}

export interface ManualCompactChatResult {
  ok: boolean;
  messages: ChatMessage[];
  beforeTokens: number;
  afterTokens: number;
  compactedCount: number;
  strategy: 'llm' | 'extractive' | 'none';
}

/**
 * Manually compacts earlier turns of a card's persisted chat history (`/compact` command).
 * Summarizes older turns via LLM (falling back cleanly to deterministic extractive compaction offline)
 * and persists the shortened history via `store.replaceChatHistory`.
 */
export async function compactCardChatHistory(
  store: VaultStore,
  cardId: string,
  options: { locale?: AppLocale; keepRecent?: number; allowRemoteLlm?: boolean } = {},
): Promise<ManualCompactChatResult> {
  const history = store.getChatHistory(cardId);
  const countTokens = (msgs: ChatMessage[]): number =>
    msgs.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

  const beforeTokens = countTokens(history);
  if (history.length <= 2) {
    return {
      ok: true,
      messages: history,
      beforeTokens,
      afterTokens: beforeTokens,
      compactedCount: 0,
      strategy: 'none',
    };
  }

  const locale: AppLocale = options.locale ?? store.getPreferences().locale ?? 'zh-CN';
  const keepRecent = Math.max(
    1,
    Math.min(history.length - 1, options.keepRecent ?? (history.length <= 4 ? 1 : 2)),
  );
  const splitIdx = history.length - keepRecent;
  const olderMessages = history.slice(0, splitIdx);
  const recentMessages = history.slice(splitIdx);

  const { summary, strategy } = await compactHistoryMessages(
    store.getSettings(),
    olderMessages,
    options.allowRemoteLlm !== false,
    locale,
  );

  const summaryMsg: ChatMessage = {
    id: `msg-compact-${Date.now().toString(36)}`,
    role: 'assistant',
    content: summary,
    timestamp: new Date().toISOString(),
    modelUsed: strategy === 'llm' ? 'context-compactor-llm' : 'context-compactor',
  };

  const nextMessages = [summaryMsg, ...recentMessages];
  const saved = store.replaceChatHistory(cardId, nextMessages);
  const afterTokens = countTokens(saved);

  return {
    ok: true,
    messages: saved,
    beforeTokens,
    afterTokens,
    compactedCount: olderMessages.length,
    strategy,
  };
}

export interface BuildContextInput {
  settings: AppSettings;
  plugin: KnowledgePluginManifest;
  card: KnowledgeCard;
  compareCard?: KnowledgeCard | null;
  history: ChatMessage[];
  userMessage: string;
  mode: AgentChatRequest['mode'];
  widgetTelemetry?: Record<string, unknown>;
  inkContext?: InkRegionContext | null;
  fallbackAnnotationDoc?: InkAnnotationDoc | null;
  fallbackAnnotationDocs?: InkAnnotationDoc[] | null;
  videoTimestampSec?: number;
  visionDescription?: string | null;
  hasAttachedFrame?: boolean;
  nativePrimaryVisionUsed?: boolean;
  referenceFiles?: ReferenceContextItem[];
  strictGrounding?: boolean;
  activeSkill?: LearningSkillDefinition | null;
  mentionedRefNames?: string[];
  mentionedStickies?: StickyNote[];
  interruptedPreviousText?: string;
  learnerMemory?: string | null;
  tutorStyle?: TutorVoiceSkin;
  locale?: AppLocale;
  reasoningEffort?: AgentChatRequest['reasoningEffort'];
  allowRemoteCompaction?: boolean;
  onTrace?: (event: HarnessTraceEvent) => void | Promise<void>;
}

export interface BuiltContextResult {
  systemPrefix: string;
  messages: CoreMessage[];
  budget: ContextBudgetSnapshot;
  compactionSummary: string | null;
  compactionTrace: HarnessTraceEvent | null;
  transcriptExcerpt: string | null;
}

const KEEP_RECENT_MESSAGES = 4;
const COMPACTION_MIN_HISTORY = 6;

export class ContextEngine {
  async buildContext(input: BuildContextInput): Promise<BuiltContextResult> {
    const {
      settings,
      plugin,
      card,
      compareCard,
      history,
      userMessage,
      mode,
      locale,
      reasoningEffort,
      widgetTelemetry,
      inkContext,
      fallbackAnnotationDoc,
      fallbackAnnotationDocs,
      videoTimestampSec,
      visionDescription,
      hasAttachedFrame,
      nativePrimaryVisionUsed,
      referenceFiles,
      strictGrounding,
      activeSkill,
      mentionedRefNames,
      mentionedStickies,
      interruptedPreviousText,
      learnerMemory,
      tutorStyle,
      allowRemoteCompaction = true,
      onTrace,
    } = input;

    // 1. Stable cacheable prefix (DeepSeek Context Caching friendly)
    const systemPrefix = buildStableSystemPrefix(plugin);
    const cachePrefixStable = systemPrefix.length > 0;

    // 2. Dynamic per-turn context blocks
    const transcriptExcerpt = extractVideoTranscriptWindow(card, videoTimestampSec, 120);
    const cardBlock = buildCardContextBlock({
      card,
      mode,
      locale,
      reasoningEffort,
      widgetTelemetry,
      inkContext,
      fallbackAnnotationDoc,
      fallbackAnnotationDocs,
      videoTimestampSec,
      visionDescription,
      hasAttachedFrame,
      nativePrimaryVisionUsed,
      referenceFiles,
      strictGrounding,
      activeSkill,
      mentionedRefNames,
      mentionedStickies,
      interruptedPreviousText,
      learnerMemory,
      tutorStyle,
    });
    const compareBlock = buildCompareContextBlock(compareCard);

    const systemTokens = estimateTokens(systemPrefix);
    const cardTokens = estimateTokens(cardBlock);
    const compareTokens = estimateTokens(compareBlock);
    const userMsgTokens = estimateTokens(userMessage);

    const maxTokens = Math.max(512, settings.maxContextTokens || 64_000);
    const thresholdPct = Math.max(10, Math.min(99, settings.compactionThresholdPct || 75));

    const formatHistoryTurnContent = (msg: ChatMessage): string => {
      if (msg.role === 'user' && msg.cardTitle && msg.cardTitle !== card.title) {
        return `[卡片: ${msg.cardTitle}] ${msg.content}`;
      }
      return msg.content;
    };

    const computeHistoryTokens = (msgs: ChatMessage[], extraSummary?: string | null): number => {
      let sum = userMsgTokens;
      if (extraSummary) {
        sum += estimateTokens(extraSummary);
      }
      for (const m of msgs) {
        sum += estimateTokens(formatHistoryTurnContent(m)) + 4;
      }
      return sum;
    };

    const initialHistoryTokens = computeHistoryTokens(history);
    const initialTotalTokens = systemTokens + cardTokens + compareTokens + initialHistoryTokens;
    const initialUsagePct = Number(((initialTotalTokens / maxTokens) * 100).toFixed(1));

    let effectiveHistory = history;
    let compactionSummary: string | null = null;
    let compacted = false;
    let compactionTrace: HarnessTraceEvent | null = null;

    // 3. Automatic Context Compaction when usage exceeds threshold and history has > 6 messages
    if (initialUsagePct >= thresholdPct && history.length > COMPACTION_MIN_HISTORY) {
      const splitIdx = Math.max(1, history.length - KEEP_RECENT_MESSAGES);
      const olderMessages = history.slice(0, splitIdx);
      const recentMessages = history.slice(splitIdx);

      const { summary, strategy } = await compactHistoryMessages(
        settings,
        olderMessages,
        allowRemoteCompaction,
      );

      compactionSummary = summary;
      effectiveHistory = recentMessages;
      compacted = true;

      const afterHistoryTokens = computeHistoryTokens(effectiveHistory, compactionSummary);
      const afterTotalTokens = systemTokens + cardTokens + compareTokens + afterHistoryTokens;
      const afterUsagePct = Number(((afterTotalTokens / maxTokens) * 100).toFixed(1));

      compactionTrace = {
        id: `trace-compact-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        type: 'compaction',
        summary: `触发自动上下文压缩（${strategy === 'llm' ? 'LLM 摘要' : '确定性抽取'}）：折叠 ${olderMessages.length} 条历史，占用 ${initialUsagePct}% → ${afterUsagePct}%`,
        detail: {
          strategy,
          foldedMessages: olderMessages.length,
          keptMessages: recentMessages.length,
          beforeTokens: initialTotalTokens,
          afterTokens: afterTotalTokens,
          beforeUsagePct: initialUsagePct,
          afterUsagePct,
          thresholdPct,
        },
      };

      if (onTrace) {
        await onTrace(compactionTrace);
      }
    }

    const historyTokens = computeHistoryTokens(effectiveHistory, compactionSummary);
    const totalTokens = systemTokens + cardTokens + compareTokens + historyTokens;
    const usagePct = Number(Math.min(100, (totalTokens / maxTokens) * 100).toFixed(1));

    const budget: ContextBudgetSnapshot = {
      systemTokens,
      cardTokens,
      compareTokens,
      historyTokens,
      totalTokens,
      maxTokens,
      usagePct,
      compacted,
      cachePrefixStable,
    };

    // 4. Assemble CoreMessage[] preserving stable system prefix in `system`
    const messages: CoreMessage[] = [];

    const contextHeader = [cardBlock, compareBlock, compactionSummary].filter(Boolean).join('\n\n');
    if (contextHeader) {
      messages.push({
        role: 'user',
        content: `[学习工作台上下文注入]\n\n${contextHeader}`,
      });
      messages.push({
        role: 'assistant',
        content: '已载入当前知识卡片、组件遥测与学习上下文，请直接提问。',
      });
    }

    for (const msg of effectiveHistory) {
      messages.push({
        role: msg.role,
        content: formatHistoryTurnContent(msg),
      });
    }

    messages.push({
      role: 'user',
      content: userMessage,
    });

    return {
      systemPrefix,
      messages,
      budget,
      compactionSummary,
      compactionTrace,
      transcriptExcerpt,
    };
  }
}

export const contextEngine = new ContextEngine();
