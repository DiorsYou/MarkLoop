import path from 'node:path';
import { generateText, streamText } from 'ai';
import { z } from 'zod';
import type {
  AccentToken,
  AgentChatRequest,
  AppLocale,
  AppSettings,
  BentoSpan,
  ChatChoicePrompt,
  ChatMessage,
  ContextBudgetSnapshot,
  ExtractCardsRequest,
  ExtractCardsResponse,
  ForgePluginRequest,
  HarnessTraceEvent,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
  OSCommandRequest,
  PluginIconKind,
  StickyNote,
  StudyPlanItem,
  VideoHighlightNote,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';
import {
  buildReasoningProviderOptions,
  describeFrameWithVision,
  doesPrimarySupportVision,
  parseImageDataUrl,
  resolveLanguageModel,
} from '../llm/router.js';
import {
  ContextEngine,
  buildTutorVoiceDirective,
  contextEngine as defaultContextEngine,
  estimateTokens,
  formatTimeLabel,
} from './context-engine.js';
import {
  defaultExtractorRegistry,
  type ExtractedReferenceResult,
  type ExtractorRegistry,
} from './reference-extractor.js';
import { recentTraceBuffer } from './diagnostics.js';
import { defaultMcpClientManager, type McpClientManager } from './mcp-client.js';
import {
  defaultSkillRegistry,
  type SkillRegistry,
} from './skills.js';
import {
  defaultToolRegistry,
  type StatePatchEvent,
  type ToolRegistry,
} from './tools.js';
import { ingestWebSource } from './web-ingestor.js';

export type { StatePatchEvent } from './tools.js';

export const AGENT_MAX_STEPS = 16;
export const OS_HARNESS_MAX_STEPS = 20;

const SAFE_CHAT_SCOPE_RE = /^[a-zA-Z0-9._-]{1,160}$/;

/**
 * Resolves and validates the chat storage scope for `runAgentLoop`.
 * Allows the active card's scope (`cardId`), the active plugin's continuous thread scope
 * (`plugin-<pluginId>`), and — when `store` is supplied — any valid pinned card or plugin
 * scope that exists in the vault (enabling card-chat decoupling and origin-chat resumption),
 * while strictly rejecting path traversal and nonexistent/fabricated scope IDs.
 */
export function resolveAgentChatScopeId(
  pluginId: string,
  cardId: string,
  requestedChatScopeId?: string,
  store?: VaultStore,
): string {
  const scopeId =
    typeof requestedChatScopeId === 'string' && requestedChatScopeId.trim()
      ? requestedChatScopeId.trim()
      : cardId;
  const pluginScopeId = `plugin-${pluginId}`;

  if (
    !SAFE_CHAT_SCOPE_RE.test(scopeId) ||
    scopeId.startsWith('.') ||
    scopeId.includes('..')
  ) {
    throw new Error(
      `Invalid chatScopeId "${scopeId}": must match cardId or "${pluginScopeId}"`,
    );
  }

  if (scopeId === cardId || scopeId === pluginScopeId) {
    return scopeId;
  }

  if (store) {
    if (
      Boolean(store.getCard(pluginId, scopeId)) ||
      store.listTrashedCards(pluginId).some((c) => c.id === scopeId) ||
      (scopeId.startsWith('plugin-') && Boolean(store.getPlugin(scopeId.slice(7)))) ||
      store.listPlugins().some(
        (p) =>
          p.cards.some((c) => c.id === scopeId) ||
          store.listTrashedCards(p.id).some((c) => c.id === scopeId),
      )
    ) {
      return scopeId;
    }
  }

  throw new Error(
    `Invalid chatScopeId "${scopeId}": must match cardId or "${pluginScopeId}"`,
  );
}

export interface AgentLoopCallbacks {
  abortSignal?: AbortSignal;
  mcpManager?: McpClientManager;
  onTrace?: (event: HarnessTraceEvent) => void | Promise<void>;
  onBudget?: (budget: ContextBudgetSnapshot) => void | Promise<void>;
  onReasoningDelta?: (delta: string) => void | Promise<void>;
  onTextDelta?: (delta: string) => void | Promise<void>;
  onStatePatch?: (patch: StatePatchEvent) => void | Promise<void>;
}

export interface FullStreamPartLike {
  type: string;
  textDelta?: string;
  toolName?: string;
  toolCallId?: string;
  error?: unknown;
}

export interface ConsumeFullStreamResult {
  text: string;
  reasoningChars: number;
  draftedToolCalls: number;
  aborted: boolean;
}

/**
 * Consumes an AI SDK `streamText().fullStream` forwarding `reasoning` deltas,
 * `tool-call-streaming-start` drafting traces, and `text-delta` chunks while explicitly
 * surfacing `error` parts instead of swallowing them.
 */
export async function consumeAiSdkFullStream(
  fullStream: AsyncIterable<FullStreamPartLike>,
  options: {
    locale?: AppLocale;
    abortSignal?: AbortSignal;
    onReasoningDelta?: (delta: string) => void | Promise<void>;
    onTextDelta?: (delta: string) => void | Promise<void>;
    emitTrace: (event: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => Promise<void> | void;
  },
): Promise<ConsumeFullStreamResult> {
  let text = '';
  let reasoningChars = 0;
  let draftedToolCalls = 0;
  let aborted = Boolean(options.abortSignal?.aborted);

  for await (const part of fullStream) {
    if (options.abortSignal?.aborted) {
      aborted = true;
      break;
    }
    if (!part || typeof part !== 'object') continue;

    switch (part.type) {
      case 'reasoning': {
        const delta = typeof part.textDelta === 'string' ? part.textDelta : '';
        if (delta) {
          reasoningChars += delta.length;
          await options.onReasoningDelta?.(delta);
        }
        break;
      }

      case 'tool-call-streaming-start': {
        const toolName = typeof part.toolName === 'string' ? part.toolName : 'tool';
        const toolCallId = typeof part.toolCallId === 'string' ? part.toolCallId : undefined;
        draftedToolCalls += 1;
        await options.emitTrace({
          type: 'tool_call',
          summary:
            options.locale === 'en'
              ? `Preparing tool ${toolName}...`
              : `正在准备工具 ${toolName}...`,
          detail: {
            tool: toolName,
            ...(toolCallId ? { toolCallId } : {}),
            phase: 'drafting',
          },
        });
        break;
      }

      case 'text-delta': {
        const delta = typeof part.textDelta === 'string' ? part.textDelta : '';
        if (delta) {
          text += delta;
          await options.onTextDelta?.(delta);
        }
        break;
      }

      case 'error': {
        const err = part.error;
        if (err instanceof Error) {
          throw err;
        }
        const msg =
          typeof err === 'string'
            ? err
            : err && typeof err === 'object' && 'message' in err
              ? String((err as { message: unknown }).message)
              : JSON.stringify(err ?? 'Unknown stream error');
        throw new Error(msg);
      }

      default:
        break;
    }
  }

  return { text, reasoningChars, draftedToolCalls, aborted };
}

export interface AgentLoopResult {
  message: ChatMessage;
  budget: ContextBudgetSnapshot;
  traces: HarnessTraceEvent[];
  statePatches: StatePatchEvent[];
  offlineMode: boolean;
  modelUsed: string;
  aborted?: boolean;
  choicePrompt?: ChatChoicePrompt;
}

function isAbortSignalError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    if (err.message.toLowerCase().includes('aborted')) return true;
  }
  return false;
}

function makeTrace(partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>): HarnessTraceEvent {
  return {
    id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...partial,
  };
}

function findCardAcrossPlugins(
  store: VaultStore,
  preferredPluginId: string,
  cardId: string,
): KnowledgeCard | null {
  const direct = store.getCard(preferredPluginId, cardId);
  if (direct) return direct;
  for (const plugin of store.listPlugins()) {
    const found = plugin.cards.find((c) => c.id === cardId);
    if (found) return found;
  }
  return null;
}

function buildOfflineSimulationReply(params: {
  pluginName: string;
  tutorPersona: string;
  card: KnowledgeCard;
  compareCard: KnowledgeCard | null;
  req: AgentChatRequest;
  effectiveMode: AgentChatRequest['mode'];
  activeSkill: LearningSkillDefinition | null;
  mentionedStickies: StickyNote[];
  transcriptExcerpt: string | null;
  visionDescription: string | null;
  compacted: boolean;
  referenceFilesCount: number;
}): string {
  const {
    pluginName,
    tutorPersona,
    card,
    compareCard,
    req,
    effectiveMode,
    activeSkill,
    mentionedStickies,
    transcriptExcerpt,
    visionDescription,
    compacted,
    referenceFilesCount,
  } = params;

  const lines: string[] = [];

  lines.push(
    `**【本地体验模式 · ${tutorPersona}】**（${pluginName} / 《${card.title}》${activeSkill ? ` · ${activeSkill.command} ${activeSkill.name}` : ''}）`,
  );
  lines.push('');

  if (req.interruptedPreviousText?.trim()) {
    lines.push('↪️ **已收到你的中途插话**：已立刻切到你刚才追问的新方向，不再重复之前内容。');
    lines.push('');
  }

  if (effectiveMode === 'socratic') {
    lines.push(`你问到：「**${req.message.trim()}**」。先别急着看标准答案，我们顺着卡片核心线索一步步推：`);
    lines.push(`1. 回看《${card.title}》的摘要——**${card.summary}**。如果把其中的关键变量放大一倍，最先失效的假设是什么？`);
    lines.push(`2. 试着用你自己的话把这条机制复述成一句「如果……那么……」，发给我来帮你校验！`);
  } else if (effectiveMode === 'quiz') {
    lines.push(`围绕 **《${card.title}》** 为你出一道速测题：`);
    lines.push(`> **概念检验**：结合「${card.summary}」，在真实场景落地时，下面哪一项最容易被忽略？`);
    lines.push(`> - **A.** 只记静态定义，忽略边界条件与反馈闭环`);
    lines.push(`> - **B.** 把核心指标拆成可观测变量逐步验证`);
    lines.push(`> - **C.** 通过对比相邻概念来划清适用范围`);
    lines.push('回复你的选项与理由，我来给你做针对性拆解。');
  } else if (effectiveMode === 'reasoner') {
    lines.push(`针对「**${req.message.trim()}**」，按 **第一性原理** 拆解《${card.title}》：`);
    lines.push(`- **核心命题**：${card.summary}`);
    lines.push(`- **关键约束**：从输入条件 → 中间状态变化 → 最终产出链路检查，注意隐含前提是否成立。`);
    lines.push(`- **边界检验**：把参数推向极端（如零值、超高负载或长上下文），观察系统是否出现非线性退化。`);
  } else {
    lines.push(`结合当前卡片 **《${card.title}》**，先为你提炼最直接的脉络：`);
    lines.push(`- **一句话抓住本质**：${card.summary}`);
    lines.push(`- **围绕你的问题「${req.message.trim()}」**：可以抓住「输入 → 机制 → 权衡」三步来理解，先把概念锚定在卡片中的核心关键词上，再结合实例验证。`);
  }

  if (req.mentionedRefNames && req.mentionedRefNames.length > 0) {
    lines.push('');
    lines.push(`📚 **已锁定你 @ 提及的参考资料**：${req.mentionedRefNames.map((n) => `\`${n}\``).join('、')}。`);
  }

  if (mentionedStickies.length > 0) {
    lines.push('');
    lines.push(
      `🗒️ **已结合你 @ 引用的便签**：${mentionedStickies.map((s) => `《${s.title}》`).join('、')}。`,
    );
  }

  if (req.widgetTelemetry && Object.keys(req.widgetTelemetry).length > 0) {
    const telemetryPairs = Object.entries(req.widgetTelemetry)
      .slice(0, 6)
      .map(([k, v]) => `\`${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}\``)
      .join('、');
    lines.push('');
    lines.push(`📊 **已读取你的互动卡片实时参数**：${telemetryPairs}。你刚才的调节已经实时同步进上下文，接入在线模型后可直接基于这些数值做动态诊断！`);
  }

  if (req.inkContext && req.inkContext.strokeCount > 0) {
    const excerptPreview = req.inkContext.circledExcerpts
      .slice(0, 2)
      .map((e) => `「${e.text.slice(0, 36)}」`)
      .join('、');
    lines.push('');
    lines.push(
      `✏️ **已自动感知左侧圈画标注**（共 ${req.inkContext.strokeCount} 笔${excerptPreview ? `，命中：${excerptPreview}` : ''}）。接入在线模型后将自动围绕你圈出的区域做精准解答！`,
    );
  }

  if (compareCard) {
    lines.push('');
    lines.push(`🔀 **双卡跨概念对比**：**《${card.title}》** vs **《${compareCard.title}》**`);
    lines.push(`- 前者侧重：${card.summary}`);
    lines.push(`- 后者侧重：${compareCard.summary}`);
    lines.push(`- 联结视角：把两张卡放进同一个工程/决策闭环里看，前者解决局部核心机制，后者补全关联维度与约束。`);
  }

  if (req.videoTimestampSec !== undefined) {
    lines.push('');
    lines.push(`🎬 **网课时间点锚定**：已定位至 \`${formatTimeLabel(req.videoTimestampSec)}\`` +
      (transcriptExcerpt ? '（已自动注入前后 ±120s 字幕片段）。' : '。'));
  }

  if (req.frameDataUrl) {
    lines.push('');
    lines.push(
      visionDescription
        ? `👁 **Vision Bridge 画面转述**：${visionDescription}`
        : '📸 **已捕获单帧视频截图**：当前 Vision Slot 尚未配置密钥；在设置中填入任意视觉模型（或本地 Ollama 视觉模型）后，将自动转述公式与图表再交由主模型深度精讲。',
    );
  }

  if (compacted) {
    lines.push('');
    lines.push('🗜 **X-Ray 提示**：本次对话已自动触发 **Context Compaction**，较早历史已折叠为交接摘要以保持上下文预算健康！');
  }

  if (referenceFilesCount > 0) {
    lines.push('');
    lines.push(
      `📎 **已检测到 ${referenceFilesCount} 份插件参考资料**：接入在线模型后，Agent 可在最多 **${AGENT_MAX_STEPS} 步** 自治循环中自由分片读取 PDF / Word / Excel / EPUB / HTML，直接拆成多张 Bento 互动卡片与学习计划！`,
    );
  }

  lines.push('');
  lines.push('---');
  lines.push(
    '💡 点击右上角 **`⚙ API & 手机扫码`**，配置任意兼容模型的 API Key（或本地 **Ollama**）即可开启实时对话与工具编排。',
  );

  return lines.join('\n');
}

function splitForStreaming(text: string, chunkSize = 28): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}

/**
 * Executes the bounded Agent Loop (`maxSteps = 8`) with decoupled `ToolRegistry`,
 * `ContextEngine` budget & compaction, Vision Slot -> DeepSeek bridging, X-Ray trace emission,
 * and graceful offline demo mode.
 */
export async function runAgentLoop(
  store: VaultStore,
  req: AgentChatRequest,
  callbacks: AgentLoopCallbacks = {},
  engine: ContextEngine = defaultContextEngine,
  toolRegistry: ToolRegistry = defaultToolRegistry,
  skillRegistry: SkillRegistry = defaultSkillRegistry,
): Promise<AgentLoopResult> {
  const startedAt = Date.now();
  const traces: HarnessTraceEvent[] = [];
  const statePatches: StatePatchEvent[] = [];
  const abortSignal = callbacks.abortSignal;

  const emitTrace = async (partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => {
    const evt = makeTrace(partial);
    traces.push(evt);
    recentTraceBuffer.push(evt);
    if (!abortSignal?.aborted) {
      await callbacks.onTrace?.(evt);
    }
  };

  const emitStatePatch = async (patch: StatePatchEvent) => {
    statePatches.push(patch);
    if (!abortSignal?.aborted) {
      await callbacks.onStatePatch?.(patch);
    }
  };

  const settings = store.getSettings();
  const plugin = store.getPlugin(req.pluginId);
  if (!plugin) {
    throw new Error(`Plugin not found: ${req.pluginId}`);
  }
  const card = store.getCard(req.pluginId, req.cardId);
  if (!card) {
    throw new Error(`Card not found: ${req.cardId} in plugin ${req.pluginId}`);
  }

  const effectiveLocale: AppLocale =
    req.locale ?? store.getPreferences().locale ?? 'zh-CN';

  const compareCard = req.compareCardId
    ? findCardAcrossPlugins(store, req.pluginId, req.compareCardId)
    : null;

  const activeSkill = req.skillCommand
    ? skillRegistry.resolveSkill(req.skillCommand, store.getVaultDir(), effectiveLocale)
    : null;
  const effectiveMode: AgentChatRequest['mode'] = activeSkill?.preferredMode ?? req.mode;

  const mentionedStickies: StickyNote[] =
    req.mentionedStickyIds && req.mentionedStickyIds.length > 0
      ? store
          .listStickies()
          .filter((s) => req.mentionedStickyIds!.includes(s.id))
      : [];

  const chatScopeId = resolveAgentChatScopeId(req.pluginId, req.cardId, req.chatScopeId, store);
  const isCrossCardScope = chatScopeId !== req.cardId;

  const priorHistory = store.getChatHistory(chatScopeId);
  const allPluginRefs = store.listReferences(req.pluginId);
  const enabledRefFilter =
    req.enabledRefNames !== undefined ? new Set(req.enabledRefNames) : null;
  const referenceFiles = allPluginRefs.filter((r) =>
    enabledRefFilter !== null ? enabledRefFilter.has(r.name) : r.enabled !== false,
  );
  const enabledRefNames = referenceFiles.map((r) => r.name);
  const effectiveStrictGrounding =
    req.strictGrounding ?? Boolean(settings.strictSourceGrounding);

  // Persist user's message into vault history immediately
  store.appendChatMessage(chatScopeId, {
    role: 'user',
    content: req.message,
    ...(compareCard ? { comparedCardTitle: compareCard.title } : {}),
    ...(isCrossCardScope ? { cardId: card.id, cardTitle: card.title } : {}),
  });

  const requestedRole = effectiveMode === 'reasoner' ? 'reasoner' : 'primary';
  let resolved = resolveLanguageModel(settings, requestedRole, { sessionId: chatScopeId });
  if (!resolved && requestedRole === 'reasoner') {
    resolved = resolveLanguageModel(settings, 'primary', { sessionId: chatScopeId });
  }
  const offlineMode = resolved === null;
  const modelUsed = resolved ? `${resolved.provider}/${resolved.modelName}` : 'offline-demo-simulator';

  const fallbackAnnotationDoc =
    !req.inkContext || req.inkContext.strokeCount === 0
      ? store.getAnnotationDoc(`card:${card.id}`)
      : null;
  const fallbackAnnotationDocs =
    (!req.inkContext || req.inkContext.strokeCount === 0) && card.renderKind === 'pdf-reader'
      ? store.listAnnotationDocsByPrefix(`pdf:${card.id}:`)
      : null;

  await emitTrace({
    type: 'loop_start',
    summary: offlineMode
      ? `启动 Agent Loop（本地体验模式 · ${effectiveMode}${activeSkill ? ` · ${activeSkill.command}` : ''}）— 卡片「${card.title}」`
      : `启动 Agent Loop（${modelUsed} · ${effectiveMode}${activeSkill ? ` · ${activeSkill.command}` : ''} · maxSteps=${AGENT_MAX_STEPS}）— 卡片「${card.title}」`,
    detail: {
      pluginId: req.pluginId,
      cardId: req.cardId,
      chatScopeId,
      mode: effectiveMode,
      reasoningEffort: req.reasoningEffort ?? 'medium',
      tutorStyle: req.tutorStyle ?? 'default',
      modelUsed,
      offlineMode,
      maxSteps: AGENT_MAX_STEPS,
      registeredTools: toolRegistry.listTools().length,
      referenceFilesCount: referenceFiles.length,
      strictGrounding: effectiveStrictGrounding,
      skillCommand: activeSkill?.command ?? null,
      mentionedRefNames: req.mentionedRefNames ?? [],
      mentionedStickyIds: mentionedStickies.map((s) => s.id),
      steeredFromInterrupt: Boolean(req.interruptedPreviousText),
      hasCompareCard: Boolean(compareCard),
      hasWidgetTelemetry: Boolean(req.widgetTelemetry && Object.keys(req.widgetTelemetry).length > 0),
      hasInkContext: Boolean(
        (req.inkContext && req.inkContext.strokeCount > 0) ||
          (fallbackAnnotationDoc && fallbackAnnotationDoc.strokes.length > 0) ||
          (fallbackAnnotationDocs && fallbackAnnotationDocs.some((d) => d.strokes.length > 0)),
      ),
      hasFrame: Boolean(req.frameDataUrl),
      videoTimestampSec: req.videoTimestampSec,
    },
  });

  // Vision Slot OR Native Primary Multimodal Vision when a single video frame screenshot is attached
  let visionDescription: string | null = null;
  let useNativePrimaryVision = false;
  if (req.frameDataUrl && !abortSignal?.aborted) {
    const dedicatedVision = resolveLanguageModel(settings, 'vision', { sessionId: chatScopeId });
    if (dedicatedVision) {
      visionDescription = await describeFrameWithVision(
        settings,
        req.frameDataUrl,
        req.message,
        chatScopeId,
      );
      await emitTrace({
        type: 'vision_bridge',
        summary: visionDescription
          ? `Vision Bridge 已提取视频帧关键信息（${visionDescription.length} 字）并注入主模型上下文`
          : 'Vision Slot 调用未返回画面摘要，已回退至时间戳字幕上下文',
        detail: {
          visionEnabled: settings.vision.enabled,
          visionProvider: settings.vision.provider,
          nativePrimaryVision: false,
          extracted: Boolean(visionDescription),
          preview: visionDescription ? visionDescription.slice(0, 120) : null,
        },
      });
    } else if (!offlineMode && resolved && doesPrimarySupportVision(settings)) {
      useNativePrimaryVision = true;
      await emitTrace({
        type: 'vision_bridge',
        summary: `主模型 (${resolved.modelName}) 原生支持多模态看图，已将视频单帧直接传入主模型（无需额外视觉槽）`,
        detail: {
          visionEnabled: false,
          nativePrimaryVision: true,
          modelUsed,
          extracted: true,
        },
      });
    } else {
      await emitTrace({
        type: 'vision_bridge',
        summary: '收到视频单帧截图；当前主模型未启用原生视觉且 Vision Slot 未配置，已回退至时间戳字幕上下文',
        detail: {
          visionEnabled: settings.vision.enabled,
          visionProvider: settings.vision.provider,
          nativePrimaryVision: false,
          extracted: false,
          preview: null,
        },
      });
    }
  }

  // Deterministic Context Engine assembly + automatic Compaction (stable KV-cache prefix preserved)
  const built = await engine.buildContext({
    settings,
    plugin,
    card,
    compareCard,
    history: priorHistory,
    userMessage: req.message,
    mode: effectiveMode,
    locale: effectiveLocale,
    reasoningEffort: req.reasoningEffort,
    widgetTelemetry: req.widgetTelemetry,
    inkContext: req.inkContext,
    fallbackAnnotationDoc,
    fallbackAnnotationDocs,
    videoTimestampSec: req.videoTimestampSec,
    visionDescription,
    hasAttachedFrame: Boolean(req.frameDataUrl),
    nativePrimaryVisionUsed: useNativePrimaryVision,
    referenceFiles,
    strictGrounding: effectiveStrictGrounding,
    activeSkill,
    mentionedRefNames: req.mentionedRefNames,
    mentionedStickies,
    interruptedPreviousText: req.interruptedPreviousText,
    learnerMemory: store.getLearnerMemory().content,
    tutorStyle: req.tutorStyle,
    allowRemoteCompaction: !offlineMode && !abortSignal?.aborted,
    onTrace: async (evt) => {
      traces.push(evt);
      if (!abortSignal?.aborted) {
        await callbacks.onTrace?.(evt);
      }
    },
  });

  // When primary model natively supports vision, attach the image directly to the final user message
  if (useNativePrimaryVision && req.frameDataUrl && built.messages.length > 0) {
    const parsedImg = parseImageDataUrl(req.frameDataUrl);
    const lastIdx = built.messages.length - 1;
    const lastMsg = built.messages[lastIdx];
    if (lastMsg.role === 'user') {
      built.messages[lastIdx] = {
        role: 'user',
        content: [
          { type: 'text', text: typeof lastMsg.content === 'string' ? lastMsg.content : req.message },
          {
            type: 'image',
            image: parsedImg.image,
            ...(parsedImg.mimeType ? { mimeType: parsedImg.mimeType } : {}),
          },
        ],
      };
    }
  }

  await emitTrace({
    type: 'context_built',
    summary: `上下文组装完成：总计 ${built.budget.totalTokens} / ${built.budget.maxTokens} tokens (${built.budget.usagePct}%)${built.budget.cachePrefixStable ? ' · Cache Prefix Stable' : ''}`,
    detail: {
      ...built.budget,
      historyMessagesCount: priorHistory.length,
      transcriptWindowInjected: Boolean(built.transcriptExcerpt),
      activeSkill: activeSkill?.command ?? null,
    },
  });

  if (!abortSignal?.aborted) {
    await callbacks.onBudget?.(built.budget);
  }

  let fullText = '';
  let stepCount = 1;
  let aborted = Boolean(abortSignal?.aborted);
  let latestChoicePrompt: ChatChoicePrompt | null = null;

  if (!aborted) {
    if (offlineMode || !resolved) {
      const simulated = buildOfflineSimulationReply({
        pluginName: plugin.name,
        tutorPersona: plugin.tutorPersona,
        card,
        compareCard,
        req,
        effectiveMode,
        activeSkill,
        mentionedStickies,
        transcriptExcerpt: built.transcriptExcerpt,
        visionDescription,
        compacted: built.budget.compacted,
        referenceFilesCount: referenceFiles.length,
      });

      for (const chunk of splitForStreaming(simulated, 32)) {
        if (abortSignal?.aborted) {
          aborted = true;
          break;
        }
        fullText += chunk;
        await callbacks.onTextDelta?.(chunk);
      }
    } else {
      const activeMcpManager = callbacks.mcpManager ?? defaultMcpClientManager;
      await activeMcpManager.syncFromStore(store).catch(() => {});

      const activeSessionId = store.listChatSessions(chatScopeId).activeSessionId ?? undefined;
      const tools = toolRegistry.toAiSdkTools({
        store,
        settings,
        pluginId: req.pluginId,
        cardId: req.cardId,
        chatScopeId,
        sessionId: activeSessionId,
        enabledRefNames,
        mcpManager: activeMcpManager,
        recentTraces: recentTraceBuffer.list(30),
        onChoicePrompt: (prompt) => {
          latestChoicePrompt = prompt;
        },
        emitTrace,
        emitStatePatch,
      });

      // DeepSeek R1 (`deepseek-reasoner`) endpoints often reject tool definitions; omit tools for reasoner models.
      const supportsTools = !resolved.modelName.toLowerCase().includes('reasoner');
      const reasoningProviderOptions = buildReasoningProviderOptions(
        resolved,
        req.reasoningEffort,
      );

      let emittedAnyProgress = false;
      const runStreamAttempt = async (withProviderOptions: boolean): Promise<void> => {
        const streamResult = streamText({
          model: resolved.model,
          system: built.systemPrefix,
          messages: built.messages,
          ...(supportsTools
            ? { tools, maxSteps: AGENT_MAX_STEPS, toolCallStreaming: true }
            : {}),
          ...(withProviderOptions && reasoningProviderOptions
            ? { providerOptions: reasoningProviderOptions }
            : {}),
          ...(abortSignal ? { abortSignal } : {}),
          onStepFinish: () => {
            stepCount += 1;
          },
        });

        const consumed = await consumeAiSdkFullStream(
          streamResult.fullStream as AsyncIterable<FullStreamPartLike>,
          {
            locale: effectiveLocale,
            abortSignal,
            onReasoningDelta: async (delta) => {
              emittedAnyProgress = true;
              await callbacks.onReasoningDelta?.(delta);
            },
            onTextDelta: async (delta) => {
              emittedAnyProgress = true;
              await callbacks.onTextDelta?.(delta);
            },
            emitTrace: async (evt) => {
              emittedAnyProgress = true;
              await emitTrace(evt);
            },
          },
        );
        fullText += consumed.text;
        if (consumed.aborted) {
          aborted = true;
        }
      };

      try {
        try {
          await runStreamAttempt(true);
        } catch (firstErr) {
          // Fail-soft: if an upstream provider rejects reasoning_effort/thinking before emitting output, retry cleanly without providerOptions
          if (
            reasoningProviderOptions &&
            !emittedAnyProgress &&
            !isAbortSignalError(firstErr, abortSignal)
          ) {
            await runStreamAttempt(false);
          } else {
            throw firstErr;
          }
        }

        if (!aborted && !fullText.trim()) {
          fullText = '已完成工具调用与学习上下文同步，请查看左侧卡片墙或桌面清单的更新！';
          await callbacks.onTextDelta?.(fullText);
        }
      } catch (err) {
        if (isAbortSignalError(err, abortSignal)) {
          aborted = true;
        } else {
          const errMsg = err instanceof Error ? err.message : String(err);
          await emitTrace({
            type: 'error',
            summary: `模型调用出错 (${modelUsed}): ${errMsg}`,
            detail: { modelUsed, error: errMsg },
          });
          throw err;
        }
      }
    }
  }

  const persistedContent = aborted
    ? fullText.trim()
      ? `${fullText}\n\n> *[已由你打断]*`
      : '> *[已由你打断]*'
    : fullText;

  const assistantMessage = store.appendChatMessage(chatScopeId, {
    role: 'assistant',
    content: persistedContent,
    ...(compareCard ? { comparedCardTitle: compareCard.title } : {}),
    ...(isCrossCardScope ? { cardId: card.id, cardTitle: card.title } : {}),
    ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
    modelUsed,
  });

  await emitTrace({
    type: 'llm_done',
    summary: aborted
      ? `回答已由用户中断（${modelUsed} · 已生成 ${fullText.length} 字 · ${Date.now() - startedAt}ms）`
      : `回答完成（${modelUsed} · ${fullText.length} 字 · ${Date.now() - startedAt}ms）`,
    detail: {
      modelUsed,
      offlineMode,
      aborted,
      responseChars: fullText.length,
      durationMs: Date.now() - startedAt,
      stepCount,
      statePatchesCount: statePatches.length,
    },
  });

  return {
    message: assistantMessage,
    budget: built.budget,
    traces,
    statePatches,
    offlineMode,
    modelUsed,
    ...(aborted ? { aborted: true } : {}),
    ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
  };
}

// ---------------------------------------------------------------------------
// OS-Level Freeform Master Harness (`POST /api/agent/os-command`)
// ---------------------------------------------------------------------------

function buildStableOSHarnessSystemPrefix(): string {
  return [
    '你是 圈圈划划 (MarkLoop) 的 **OS 级自由总控 Harness Agent**。',
    '',
    '## 你的核心使命与自由权限（Stable Prefix）',
    '用户可以直接用自然语言、或从任意手账便签一键「交给 AI」来自由建造他们想要的学习空间。你拥有全部 OS 级工具（最多 20 步自治链）：',
    '1. **自由探索工作区**：`list_plugins`、`list_plugin_cards`、`read_card`（支持 `offset`/`maxChars` 分段读取大型互动 HTML 源码）、`list_reference_files`、`inspect_reference_file`（大文档/大书遵循 `mode="toc"` -> `mode="search"` -> `mode="chunk"`）、`search_library(pluginId: "*")`（跨全部插件检索参考资料与知识卡片）。',
    '2. **自由建造与演进学习资产**：',
    '   - `create_plugin` / `update_plugin`：按需新建学科插件，或随时演进已有插件的名称、标语、导师设定与专属提示词。',
    '   - `create_card`：自由选择创建 **原生漫画手账 Markdown 卡片**（`renderKind: "markdown"`，善用 **粗体** 和 `==荧光笔高亮==`）或 **自包含离线互动实验卡**（`renderKind: "interactive-html"`，零外部 CDN、单流响应式布局零嵌套滚动，严格贴合 MarkLoop 手账风：纸面 `#FAF6EC` / 卡片 `#FFFDF7` / 主墨 `#1E1D1B` / 边框 `2px solid #1E1D1B` / 硬阴影 `3px 3px 0 #1E1D1B` / 马卡龙色 `#FFF6D1/#D9F5E3/#D9EEFF/#E8DDFD/#FFDAD6` / `tabular-nums`，自由构思分步模拟器、SVG/Canvas 可视化画板、排障台、代码追踪器或演练打卡器，用 `localStorage` 持久化并支持双向 `window.LearningBridge` 总线）！',
    '   - `update_card` / `patch_card_html` / `add_card_highlight` / `dispatch_widget_command` / `delete_card`：打磨或精确多点热修互动卡片 HTML（写入前自动做 JS 静态语法校验并保存一键回退版本快照）、向支持 `LearningBridge.onCommand` 的互动卡片下发实时控制指令、为卡片原文添加高亮批注，或清理卡片。',
    '   - `save_learning_skill` / `delete_learning_skill` / `read_memory` / `update_memory`：将反复使用的学习工作流沉淀为自定义斜杠命令（`vault/skills/<slug>.md`），或维护透明可编辑的长期学习者记忆（`vault/memory.md`）。',
    '   - `control_workspace_ui` / `update_ui_preferences`：直接操控工作台（打开插件/卡片、双卡对比、切主题、折叠卡片墙、大屏全屏、启动专注倒计时）或调整字号/行高/护眼纸张底色。',
    '   - `inspect_app_diagnostics`：当用户反馈报错或启动异常时，只读查看脱敏诊断包协助排查。若用户启用了 MCP 外部服务，还可直接调用已挂载的 `mcp__*` 工具。',
    '   - `list_custom_tools` / `propose_custom_tool` / `update_custom_tool` / `save_reference_note`：当需要内置工具之外的外部查询、格式解析或可复用插件时，用 `propose_custom_tool` 起草新 Python 3 工具或用 `update_custom_tool` 提议原位升级已有工具（优先仅用标准库、从 `sys.stdin` 读取 JSON 并向 `sys.stdout` 输出 JSON，附带可试跑的 `sampleArgs`；用户审查批准前不会自动执行）；整理好的外部查询或文献摘要可用 `save_reference_note` 存入指定插件的参考资料库并自动建立检索索引。',
    '   - `link_local_reference` / `import_web_url` / `start_batch_card_extract`：把用户提供的本地大书/文件夹零拷贝挂载到插件、安全抓取公开网页 / `llms.txt` / GitHub 仓库并自动建立跨来源索引，或启动可取消的后台批量参考资料提炼任务。',
    '   - `ask_user_choices`：当用户目标存在多种方向需拍板时，弹出 2–5 个可点击选项卡片让用户一键决定。',
    '   - `create_plan_item` / `toggle_plan_item` / `delete_plan_item`：直接编排首页「今日计划清单」。',
    '   - `pin_sticky_note` / `update_sticky_note`：创建、修改或为便签绑定 `pluginId` + `cardId` 直达入口。',
    '3. **便签直达入口黄金法则**：当本次指令附带了用户的源便签（`stickyId`）时，一旦你为它新建或定位到了最合适的插件与卡片，**务必调用 `update_sticky_note({ id: stickyId, pluginId, cardId })`**，让这张便签立刻拥有「直达 ↗」传送门！',
    '4. **执行完毕后简洁汇报**：按手账笔记格式清晰列出新建或修改的插件、卡片、计划与便签直达绑定；可在 1–3 处关键结论上克制使用 `==重点==` 高亮，代码标注语言标签，对比用简洁表格，方便用户快速阅读。',
  ].join('\n');
}

function buildOSWorkspaceSnapshot(
  store: VaultStore,
  req: OSCommandRequest,
  activeSkill: LearningSkillDefinition | null,
  locale: AppLocale = 'zh-CN',
): { snapshot: string; sourceSticky: StickyNote | null } {
  const plugins = store.listPlugins();
  const plans = store.listPlans();
  const stickies = store.listStickies();
  const sourceSticky = req.stickyId ? stickies.find((s) => s.id === req.stickyId) ?? null : null;

  const parts: string[] = [];

  if (locale === 'en') {
    parts.push(
      '[Response Language] The workspace UI is set to English. Reply concisely in clear English unless the user explicitly writes in another language.',
    );
  }

  if (req.mode === 'reasoner' || activeSkill?.preferredMode === 'reasoner') {
    parts.push(
      '[深度思考模式] 请先完整梳理核心假设、约束条件与方案权衡，再执行必要工具或给出精炼、结构化的结论。',
    );
  }
  if (req.reasoningEffort === 'low') {
    parts.push('[思考强度：轻] 请直接简洁作答并高效执行必要工具，减少不必要的铺垫。');
  } else if (req.reasoningEffort === 'high') {
    parts.push('[思考强度：深] 请充分推演关键步骤、隐含假设与边界情况后再执行工具并给出精炼结论。');
  }

  if (activeSkill && activeSkill.promptTemplate.trim()) {
    parts.push(
      `[激活学习技能 ${activeSkill.command} · ${activeSkill.name}]\n${activeSkill.promptTemplate.trim()}`,
    );
  }

  const pluginLines = plugins.map((p) => {
    const cardPreview = p.cards
      .slice(0, 6)
      .map((c) => `${c.id}「${c.title}」(${c.renderKind})`)
      .join('、');
    const refs = store.listReferences(p.id).map((r) => r.name);
    return `- [${p.id}] **${p.name}** (${p.shortName}) · ${p.cards.length} 卡${cardPreview ? `：${cardPreview}` : ''}${refs.length ? ` | 参考资料: ${refs.slice(0, 4).join(', ')}` : ''}`;
  });
  parts.push(`## 当前 OS 全部知识插件\n${pluginLines.join('\n') || '（暂无插件）'}`);

  const planLines = plans.slice(0, 12).map(
    (p) => `- [${p.id}] ${p.done ? '[x]' : '[ ]'} ${p.text} (${p.estimatedMinutes}m${p.pluginId ? `, plugin=${p.pluginId}` : ''})`,
  );
  parts.push(`## 今日计划清单（共 ${plans.length} 条）\n${planLines.join('\n') || '（暂无计划）'}`);

  const stickyLines = stickies.slice(0, 12).map(
    (s) =>
      `- [${s.id}] ${s.pinned ? '[置顶] ' : ''}**${s.title}**：${s.text.replace(/\s+/g, ' ').slice(0, 80)}${s.pluginId ? ` (已挂接 ${s.pluginId}${s.cardId ? '/' + s.cardId : ''})` : ' (未挂接入口)'}`,
  );
  parts.push(`## 手账便签墙（共 ${stickies.length} 条）\n${stickyLines.join('\n') || '（暂无便签）'}`);

  if (sourceSticky) {
    parts.push(
      [
        '## 本次触发的源便签（Sticky-to-AI 重点上下文）',
        `- stickyId: \`${sourceSticky.id}\``,
        `- 标题: **${sourceSticky.title}**`,
        `- 正文:\n${sourceSticky.text}`,
        `- 当前挂接: ${sourceSticky.pluginId ? `${sourceSticky.pluginId}${sourceSticky.cardId ? '/' + sourceSticky.cardId : ''}` : '尚未挂接任何插件/卡片'}`,
        '- **行动提醒**：请围绕这张便签帮用户落地成真正可用的卡片/互动工具/插件/计划，完成后务必调用 `update_sticky_note` 把该便签绑定到新目标的 `pluginId`（和 `cardId`）！',
      ].join('\n'),
    );
  }

  if (req.pluginId) {
    const p = store.getPlugin(req.pluginId);
    if (p) {
      parts.push(`## 当前指定上下文插件\n- [${p.id}] ${p.name}${req.cardId ? ` · 卡片 ${req.cardId}` : ''}`);
    }
  }

  if (req.localPaths && req.localPaths.length > 0) {
    parts.push(
      `## 用户随本次指令附带的本地路径（可用 link_local_reference 零拷贝挂载后用 inspect_reference_file 读取）\n${req.localPaths.map((p) => `- \`${p}\``).join('\n')}`,
    );
  }

  if (req.interruptedPreviousText?.trim()) {
    parts.push(
      `[用户中途打断了你刚才的这段回答，请立刻顺着用户最新的插话调整方向，不要重复已说完的部分]\n${req.interruptedPreviousText.trim().slice(-800)}`,
    );
  }

  const learnerMemory = store.getLearnerMemory().content.trim();
  if (learnerMemory) {
    const excerpt =
      learnerMemory.length > 1500 ? `${learnerMemory.slice(0, 1480)}…` : learnerMemory;
    parts.push(`## 长期学习者记忆（vault/memory.md · 摘录）\n${excerpt}`);
  }

  const voiceDirective = buildTutorVoiceDirective(req.tutorStyle, locale);
  if (voiceDirective) {
    parts.push(voiceDirective);
  }

  return { snapshot: parts.join('\n\n'), sourceSticky };
}

function buildOfflineOSCommandReply(params: {
  req: OSCommandRequest;
  sourceSticky: StickyNote | null;
  pluginCount: number;
}): string {
  const { req, sourceSticky, pluginCount } = params;
  const lines: string[] = [];
  lines.push('**【OS 自由总控 Harness · 本地体验模式】**');
  lines.push('');
  lines.push(`已收到你的自由指令：「**${req.message.trim()}**」（当前工作区共 **${pluginCount}** 个知识插件）。`);
  if (sourceSticky) {
    lines.push(
      `- 🗒️ 已读取来源便签 **《${sourceSticky.title}》**（\`${sourceSticky.id}\`）：接入在线模型后，Harness 将自动为你新建卡片/互动小工具或插件，并自动调用 \`update_sticky_note\` 为这张便签挂接 **「直达 ↗」** 传送门！`,
    );
  }
  if (req.localPaths && req.localPaths.length > 0) {
    lines.push(`- 📎 已附带 ${req.localPaths.length} 个本地路径，在线模式下可直接零拷贝挂载并拆卡片。`);
  }
  lines.push('');
  lines.push(
    '💡 点击右上角 **`⚙ API & 手机扫码`**，配置任意兼容模型的 API Key（或本地 **Ollama**）即可开启实时对话与工具编排。',
  );
  return lines.join('\n');
}

/**
 * Executes the OS-level freeform Master Harness loop (`OS_HARNESS_MAX_STEPS = 20`) with full
 * access to all plugins, cards, interactive-html creation, plans, sticky portal binding,
 * local reference mounting, skills, and real AbortSignal cancellation.
 */
export async function runOSHarnessLoop(
  store: VaultStore,
  req: OSCommandRequest,
  callbacks: AgentLoopCallbacks = {},
  toolRegistry: ToolRegistry = defaultToolRegistry,
  skillRegistry: SkillRegistry = defaultSkillRegistry,
): Promise<AgentLoopResult> {
  const startedAt = Date.now();
  const traces: HarnessTraceEvent[] = [];
  const statePatches: StatePatchEvent[] = [];
  const abortSignal = callbacks.abortSignal;

  const emitTrace = async (partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => {
    const evt = makeTrace(partial);
    traces.push(evt);
    recentTraceBuffer.push(evt);
    if (!abortSignal?.aborted) {
      await callbacks.onTrace?.(evt);
    }
  };

  const emitStatePatch = async (patch: StatePatchEvent) => {
    statePatches.push(patch);
    if (!abortSignal?.aborted) {
      await callbacks.onStatePatch?.(patch);
    }
  };

  const settings = store.getSettings();
  const effectiveLocale: AppLocale =
    req.locale ?? store.getPreferences().locale ?? 'zh-CN';
  const activeSkill = req.skillCommand
    ? skillRegistry.resolveSkill(req.skillCommand, store.getVaultDir(), effectiveLocale)
    : null;
  const wantReasoner = req.mode === 'reasoner' || activeSkill?.preferredMode === 'reasoner';
  const sessionId = req.stickyId || req.pluginId || 'os-home';
  const osChatScopeId = 'os-home';

  const priorOsHistory = store
    .getChatHistory(osChatScopeId)
    .filter((m) => typeof m.content === 'string' && m.content.trim().length > 0)
    .slice(-6);

  store.appendChatMessage(osChatScopeId, {
    role: 'user',
    content: req.message,
  });

  let resolved = resolveLanguageModel(settings, wantReasoner ? 'reasoner' : 'primary', {
    sessionId,
  });
  if (!resolved && wantReasoner) {
    resolved = resolveLanguageModel(settings, 'primary', { sessionId });
  }

  const offlineMode = resolved === null;
  const modelUsed = resolved ? `${resolved.provider}/${resolved.modelName}` : 'offline-demo-simulator';

  const systemPrefix = buildStableOSHarnessSystemPrefix();
  const { snapshot, sourceSticky } = buildOSWorkspaceSnapshot(
    store,
    req,
    activeSkill,
    effectiveLocale,
  );

  await emitTrace({
    type: 'loop_start',
    summary: offlineMode
      ? `启动 OS 自由总控 Harness（本地体验模式${sourceSticky ? ` · 便签「${sourceSticky.title}」` : ''}）`
      : `启动 OS 自由总控 Harness（${modelUsed} · maxSteps=${OS_HARNESS_MAX_STEPS}${sourceSticky ? ` · 便签「${sourceSticky.title}」` : ''}）`,
    detail: {
      scope: 'os',
      mode: wantReasoner ? 'reasoner' : 'auto',
      reasoningEffort: req.reasoningEffort ?? 'medium',
      tutorStyle: req.tutorStyle ?? 'default',
      modelUsed,
      offlineMode,
      maxSteps: OS_HARNESS_MAX_STEPS,
      registeredTools: toolRegistry.listTools().length,
      stickyId: req.stickyId ?? null,
      pluginId: req.pluginId ?? null,
      skillCommand: activeSkill?.command ?? null,
      localPathsCount: req.localPaths?.length ?? 0,
      priorHistoryCount: priorOsHistory.length,
    },
  });

  const systemTokens = estimateTokens(systemPrefix);
  const cardTokens = estimateTokens(snapshot);
  const priorHistoryTokens = priorOsHistory.reduce(
    (sum, msg) => sum + estimateTokens(msg.content),
    0,
  );
  const historyTokens = priorHistoryTokens + estimateTokens(req.message);
  const maxTokens = Math.max(1000, settings.maxContextTokens || 64_000);
  const totalTokens = systemTokens + cardTokens + historyTokens;
  const budget: ContextBudgetSnapshot = {
    systemTokens,
    cardTokens,
    compareTokens: 0,
    historyTokens,
    totalTokens,
    maxTokens,
    usagePct: Number(Math.min(100, (totalTokens / maxTokens) * 100).toFixed(1)),
    compacted: false,
    cachePrefixStable: true,
  };

  await emitTrace({
    type: 'context_built',
    summary: `OS 工作区上下文就绪：${budget.totalTokens} / ${budget.maxTokens} tokens (${budget.usagePct}%) · Cache Prefix Stable`,
    detail: { ...budget, scope: 'os' },
  });

  if (!abortSignal?.aborted) {
    await callbacks.onBudget?.(budget);
  }

  let fullText = '';
  let stepCount = 1;
  let aborted = Boolean(abortSignal?.aborted);
  let latestChoicePrompt: ChatChoicePrompt | null = null;

  if (!aborted) {
    if (offlineMode || !resolved) {
      const simulated = buildOfflineOSCommandReply({
        req,
        sourceSticky,
        pluginCount: store.listPlugins().length,
      });
      for (const chunk of splitForStreaming(simulated, 32)) {
        if (abortSignal?.aborted) {
          aborted = true;
          break;
        }
        fullText += chunk;
        await callbacks.onTextDelta?.(chunk);
      }
    } else {
      const activeMcpManager = callbacks.mcpManager ?? defaultMcpClientManager;
      await activeMcpManager.syncFromStore(store).catch(() => {});

      const osActiveSessionId = store.listChatSessions(osChatScopeId).activeSessionId ?? undefined;
      const tools = toolRegistry.toAiSdkTools({
        store,
        settings,
        pluginId: req.pluginId,
        cardId: req.cardId,
        chatScopeId: osChatScopeId,
        sessionId: osActiveSessionId,
        mcpManager: activeMcpManager,
        recentTraces: recentTraceBuffer.list(30),
        onChoicePrompt: (prompt) => {
          latestChoicePrompt = prompt;
        },
        emitTrace,
        emitStatePatch,
      });

      const supportsTools = !resolved.modelName.toLowerCase().includes('reasoner');
      const reasoningProviderOptions = buildReasoningProviderOptions(
        resolved,
        req.reasoningEffort,
      );

      let emittedAnyProgress = false;
      const runOSStreamAttempt = async (withProviderOptions: boolean): Promise<void> => {
        const streamResult = streamText({
          model: resolved.model,
          system: systemPrefix,
          messages: [
            {
              role: 'user',
              content: `[圈圈划划 (MarkLoop) 实时工作区快照]\n\n${snapshot}`,
            },
            {
              role: 'assistant',
              content: '已获取完整学习操作系统状态，随时可以为你自由建造插件、卡片、互动工具、计划并挂接便签入口。',
            },
            ...priorOsHistory.map((m) => ({
              role: m.role,
              content: m.content,
            })),
            {
              role: 'user',
              content: req.message,
            },
          ],
          ...(supportsTools
            ? { tools, maxSteps: OS_HARNESS_MAX_STEPS, toolCallStreaming: true }
            : {}),
          ...(withProviderOptions && reasoningProviderOptions
            ? { providerOptions: reasoningProviderOptions }
            : {}),
          ...(abortSignal ? { abortSignal } : {}),
          onStepFinish: () => {
            stepCount += 1;
          },
        });

        const consumed = await consumeAiSdkFullStream(
          streamResult.fullStream as AsyncIterable<FullStreamPartLike>,
          {
            locale: effectiveLocale,
            abortSignal,
            onReasoningDelta: async (delta) => {
              emittedAnyProgress = true;
              await callbacks.onReasoningDelta?.(delta);
            },
            onTextDelta: async (delta) => {
              emittedAnyProgress = true;
              await callbacks.onTextDelta?.(delta);
            },
            emitTrace: async (evt) => {
              emittedAnyProgress = true;
              await emitTrace(evt);
            },
          },
        );
        fullText += consumed.text;
        if (consumed.aborted) {
          aborted = true;
        }
      };

      try {
        try {
          await runOSStreamAttempt(true);
        } catch (firstErr) {
          if (
            reasoningProviderOptions &&
            !emittedAnyProgress &&
            !isAbortSignalError(firstErr, abortSignal)
          ) {
            await runOSStreamAttempt(false);
          } else {
            throw firstErr;
          }
        }

        if (!aborted && !fullText.trim()) {
          fullText = '已完成 OS 级工具编排，请查看首页便签、计划清单或新建的插件与卡片！';
          await callbacks.onTextDelta?.(fullText);
        }
      } catch (err) {
        if (isAbortSignalError(err, abortSignal)) {
          aborted = true;
        } else {
          const errMsg = err instanceof Error ? err.message : String(err);
          await emitTrace({
            type: 'error',
            summary: `OS Harness 执行出错 (${modelUsed}): ${errMsg}`,
            detail: { modelUsed, error: errMsg },
          });
          throw err;
        }
      }
    }
  }

  const persistedContent = aborted
    ? fullText.trim()
      ? `${fullText}\n\n> *[已由你打断]*`
      : '> *[已由你打断]*'
    : fullText;

  const finalMessage = store.appendChatMessage(osChatScopeId, {
    role: 'assistant',
    content: persistedContent,
    ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
    modelUsed,
  });

  await emitTrace({
    type: 'llm_done',
    summary: aborted
      ? `OS Harness 已由用户中断（${modelUsed} · ${Date.now() - startedAt}ms）`
      : `OS Harness 执行完成（${modelUsed} · ${statePatches.length} 项变更 · ${Date.now() - startedAt}ms）`,
    detail: {
      scope: 'os',
      modelUsed,
      offlineMode,
      aborted,
      responseChars: fullText.length,
      durationMs: Date.now() - startedAt,
      stepCount,
      statePatchesCount: statePatches.length,
    },
  });

  return {
    message: finalMessage,
    budget,
    traces,
    statePatches,
    offlineMode,
    modelUsed,
    ...(aborted ? { aborted: true } : {}),
    ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
  };
}

// ---------------------------------------------------------------------------
// Plugin Forger: generate a new Knowledge Plugin + 4-5 Bento Cards + Plans
// ---------------------------------------------------------------------------

const clampedCardMinutesSchema = z
  .preprocess((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(2, Math.min(45, Math.round(n))) : 6;
  }, z.number().int())
  .catch(6);

const clampedPlanMinutesSchema = z
  .preprocess((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(5, Math.min(120, Math.round(n))) : 15;
  }, z.number().int())
  .catch(15);

const optionalCardIndexSchema = z
  .preprocess((v) => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
  }, z.number().int().optional())
  .catch(undefined);

const forgedCardSchema = z.object({
  title: z.string().trim().min(1),
  tag: z.string().trim().min(1).catch('AI 提炼'),
  bentoSpan: z.enum(['wide', 'tall', 'square', 'feature']).catch('square'),
  accent: z.enum(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']).catch('paper'),
  estimatedMinutes: clampedCardMinutesSchema,
  summary: z.string().trim().min(1),
  renderKind: z.enum(['markdown', 'interactive-html', 'quiz']).catch('markdown'),
  content: z.string().trim().min(1),
});

const forgedPlanSchema = z.object({
  text: z.string().trim().min(1),
  estimatedMinutes: clampedPlanMinutesSchema,
  cardIndex: optionalCardIndexSchema,
});

const forgedPluginSchema = z.object({
  name: z.string().trim().min(1),
  shortName: z.string().trim().min(1).catch('知识库'),
  tagline: z.string().trim().min(1).catch('AI 提炼的专属漫画手账学习台'),
  icon: z.enum(['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark']).catch('spark'),
  accent: z.enum(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']).catch('sky'),
  tutorPersona: z.string().trim().min(1).catch('学科精讲导师'),
  systemPrompt: z.string().trim().min(1).catch('结合当前知识卡片与参考资料做清晰精讲与启发提问。'),
  cards: z.array(forgedCardSchema).min(2).max(8),
  plans: z.array(forgedPlanSchema).max(6).catch([]),
});

const extractedCardsPayloadSchema = z.object({
  cards: z.array(forgedCardSchema).min(1).max(8),
  plans: z.array(forgedPlanSchema).max(6).catch([]),
});

function inferIconAndAccent(topic: string, requestedIcon?: PluginIconKind): {
  icon: PluginIconKind;
  accent: AccentToken;
} {
  if (requestedIcon) {
    const map: Record<PluginIconKind, AccentToken> = {
      harness: 'sky',
      finance: 'cream',
      video: 'lilac',
      english: 'mint',
      algo: 'coral',
      book: 'cream',
      spark: 'sky',
    };
    return { icon: requestedIcon, accent: map[requestedIcon] };
  }
  const lower = topic.toLowerCase();
  if (/金融|经济|财报|宏观|估值|股票|债券|finance|econ/.test(lower)) {
    return { icon: 'finance', accent: 'cream' };
  }
  if (/英语|雅思|托福|口语|播客|english|ielts/.test(lower)) {
    return { icon: 'english', accent: 'mint' };
  }
  if (/算法|代码|rust|python|typescript|芯片|系统|algo|code|arch/.test(lower)) {
    return { icon: 'algo', accent: 'coral' };
  }
  if (/视频|网课|公开课|video|lecture/.test(lower)) {
    return { icon: 'video', accent: 'lilac' };
  }
  if (/agent|llm|ai|harness|prompt/.test(lower)) {
    return { icon: 'harness', accent: 'sky' };
  }
  return { icon: 'spark', accent: 'sky' };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildInteractiveStarterHtml(
  topic: string,
  goal: string,
  locale: AppLocale = 'zh-CN',
): string {
  const safeTopic = escapeHtml(topic);
  const safeGoal = escapeHtml(goal);
  if (locale === 'en') {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 14px; background: #FAF6EC; color: #1E1D1B;
    font-family: Inter, "Segoe UI", system-ui, sans-serif;
  }
  .panel {
    background: #FFFDF7; border: 2px solid #1E1D1B; border-radius: 12px;
    padding: 14px; box-shadow: 3px 3px 0 #1E1D1B;
  }
  h2 { margin: 0 0 6px; font-size: 16px; font-weight: 900; }
  .sub { font-size: 13px; color: #4A4741; margin: 0 0 12px; }
  .row { display: grid; gap: 10px; margin-bottom: 12px; }
  label { display: flex; justify-content: space-between; font-size: 13px; font-weight: 800; }
  input[type=range] { width: 100%; accent-color: #1E1D1B; cursor: pointer; }
  .meter {
    display: flex; align-items: center; justify-content: space-between;
    background: #D4ECFD; border: 2px solid #1E1D1B; border-radius: 10px;
    padding: 10px 12px; box-shadow: 2px 2px 0 #1E1D1B;
  }
  .score { font-size: 22px; font-weight: 900; }
  .badge {
    display: inline-block; padding: 3px 8px; border: 2px solid #1E1D1B;
    border-radius: 999px; font-size: 12px; font-weight: 800; background: #FDF0C4;
  }
  .btns { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  button {
    border: 2px solid #1E1D1B; border-radius: 8px; background: #D4F3E4;
    padding: 6px 10px; font-size: 13px; font-weight: 800; cursor: pointer;
    box-shadow: 2px 2px 0 #1E1D1B;
  }
  button:active { transform: translate(1px,1px); box-shadow: 1px 1px 0 #1E1D1B; }
</style>
</head>
<body>
  <div class="panel">
    <h2>${safeTopic} · Mastery Check</h2>
    <p class="sub">Goal: ${safeGoal} — adjust sliders to share your current level with the AI tutor.</p>
    <div class="row">
      <div>
        <label><span>Conceptual Intuition</span><span id="v1">60%</span></label>
        <input id="s1" type="range" min="0" max="100" value="60" />
      </div>
      <div>
        <label><span>Hands-on Practice</span><span id="v2">45%</span></label>
        <input id="s2" type="range" min="0" max="100" value="45" />
      </div>
      <div>
        <label><span>Transfer & Edge Cases</span><span id="v3">35%</span></label>
        <input id="s3" type="range" min="0" max="100" value="35" />
      </div>
    </div>
    <div class="meter">
      <div>
        <div style="font-size:12px;font-weight:800;">Mastery Index</div>
        <div id="stage" class="badge">Building Foundations</div>
      </div>
      <div id="score" class="score">47 / 100</div>
    </div>
    <div class="btns">
      <button type="button" onclick="preset(30,25,20)">Starter</button>
      <button type="button" onclick="preset(75,65,55)">Practicing</button>
      <button type="button" onclick="preset(92,88,85)">Ready to Teach</button>
    </div>
  </div>
  <script>
    const s1 = document.getElementById('s1');
    const s2 = document.getElementById('s2');
    const s3 = document.getElementById('s3');
    function update() {
      const a = Number(s1.value), b = Number(s2.value), c = Number(s3.value);
      document.getElementById('v1').textContent = a + '%';
      document.getElementById('v2').textContent = b + '%';
      document.getElementById('v3').textContent = c + '%';
      const total = Math.round(a * 0.35 + b * 0.4 + c * 0.25);
      document.getElementById('score').textContent = total + ' / 100';
      const stage = total < 45 ? 'Early Exploration' : total < 75 ? 'Building Foundations' : 'Fluent Mastery';
      document.getElementById('stage').textContent = stage;
      const bottleneck = a <= b && a <= c ? 'Conceptual Intuition' : b <= a && b <= c ? 'Hands-on Practice' : 'Transfer & Edge Cases';
      window.LearningBridge?.reportState({
        topic: ${JSON.stringify(topic)},
        intuitionPct: a,
        practicePct: b,
        transferPct: c,
        masteryScore: total,
        stage,
        bottleneck
      });
    }
    function preset(a, b, c) { s1.value = a; s2.value = b; s3.value = c; update(); }
    [s1, s2, s3].forEach((el) => el.addEventListener('input', update));
    update();
  </script>
</body>
</html>`;
  }
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 14px; background: #FAF6EC; color: #1E1D1B;
    font-family: "HarmonyOS Sans SC","PingFang SC","Microsoft YaHei UI",system-ui,sans-serif;
  }
  .panel {
    background: #FFFDF8; border: 2px solid #1E1D1B; border-radius: 12px;
    box-shadow: 3px 3px 0 #1E1D1B; padding: 14px;
  }
  h2 { margin: 0 0 6px; font-size: 16px; font-weight: 900; }
  .sub { font-size: 13px; color: #4A4741; margin: 0 0 12px; }
  .row { display: grid; gap: 10px; margin-bottom: 12px; }
  label { display: flex; justify-content: space-between; font-size: 13px; font-weight: 800; }
  input[type=range] { width: 100%; accent-color: #1E1D1B; cursor: pointer; }
  .meter {
    display: flex; align-items: center; justify-content: space-between;
    background: #D4ECFD; border: 2px solid #1E1D1B; border-radius: 10px;
    padding: 10px 12px; box-shadow: 2px 2px 0 #1E1D1B;
  }
  .score { font-size: 22px; font-weight: 900; }
  .badge {
    display: inline-block; padding: 3px 8px; border: 2px solid #1E1D1B;
    border-radius: 999px; font-size: 12px; font-weight: 800; background: #FDF0C4;
  }
  .btns { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  button {
    border: 2px solid #1E1D1B; border-radius: 8px; background: #D4F3E4;
    padding: 6px 10px; font-size: 13px; font-weight: 800; cursor: pointer;
    box-shadow: 2px 2px 0 #1E1D1B;
  }
  button:active { transform: translate(1px,1px); box-shadow: 1px 1px 0 #1E1D1B; }
</style>
</head>
<body>
  <div class="panel">
    <h2>🧪 ${safeTopic} · 学习掌握度与投入模拟器</h2>
    <p class="sub">目标：${safeGoal} — 拖动滑块，实时把你的学习状态同步给右侧 Agent 导师！</p>
    <div class="row">
      <div>
        <label><span>概念直觉理解</span><span id="v1">60%</span></label>
        <input id="s1" type="range" min="0" max="100" value="60" />
      </div>
      <div>
        <label><span>动手/例题演练频率</span><span id="v2">45%</span></label>
        <input id="s2" type="range" min="0" max="100" value="45" />
      </div>
      <div>
        <label><span>跨概念迁移能力</span><span id="v3">35%</span></label>
        <input id="s3" type="range" min="0" max="100" value="35" />
      </div>
    </div>
    <div class="meter">
      <div>
        <div style="font-size:12px;font-weight:800;">综合掌握指数</div>
        <div id="stage" class="badge">筑基进阶期</div>
      </div>
      <div id="score" class="score">47 / 100</div>
    </div>
    <div class="btns">
      <button type="button" onclick="preset(30,25,20)">🌱 刚入门</button>
      <button type="button" onclick="preset(75,65,55)">🔥 刷题实战</button>
      <button type="button" onclick="preset(92,88,85)">🏆 面试/输出级</button>
    </div>
  </div>
  <script>
    const s1 = document.getElementById('s1');
    const s2 = document.getElementById('s2');
    const s3 = document.getElementById('s3');
    function update() {
      const a = Number(s1.value), b = Number(s2.value), c = Number(s3.value);
      document.getElementById('v1').textContent = a + '%';
      document.getElementById('v2').textContent = b + '%';
      document.getElementById('v3').textContent = c + '%';
      const total = Math.round(a * 0.35 + b * 0.4 + c * 0.25);
      document.getElementById('score').textContent = total + ' / 100';
      const stage = total < 45 ? '概念启蒙期' : total < 75 ? '筑基实战期' : '精通迁移期';
      document.getElementById('stage').textContent = stage;
      const bottleneck = a <= b && a <= c ? '概念直觉' : b <= a && b <= c ? '实战演练' : '迁移输出';
      window.LearningBridge?.reportState({
        topic: ${JSON.stringify(topic)},
        intuitionPct: a,
        practicePct: b,
        transferPct: c,
        masteryScore: total,
        stage,
        bottleneck
      });
    }
    function preset(a, b, c) { s1.value = a; s2.value = b; s3.value = c; update(); }
    [s1, s2, s3].forEach((el) => el.addEventListener('input', update));
    update();
  </script>
</body>
</html>`;
}

function buildFallbackForgedPlugin(
  req: ForgePluginRequest,
  locale: AppLocale = 'zh-CN',
): z.infer<typeof forgedPluginSchema> {
  const topic = req.topic.trim();
  const dailyMin = Math.max(10, Math.min(120, req.dailyMinutes || 20));
  const { icon, accent } = inferIconAndAccent(topic, req.icon);

  if (locale === 'en') {
    const goal =
      req.goal?.trim() ||
      `Build a clear mental model of ${topic} and apply it independently`;
    const shortName = topic.length <= 12 ? topic : topic.slice(0, 12).trim();
    return {
      name: topic,
      shortName,
      tagline: goal,
      icon,
      accent,
      tutorPersona: `${topic} Study Tutor`,
      systemPrompt: `You are a clear, practical tutor for "${topic}". Goal: ${goal}. Explain with intuitive analogies, concrete mechanics, edge cases, and brief drills.`,
      cards: [
        {
          title: `${topic} Overview Map`,
          tag: 'Overview',
          bentoSpan: 'feature',
          accent,
          estimatedMinutes: 6,
          summary: `Connect the core concepts, key variables, and practical boundaries of ${topic}.`,
          renderKind: 'markdown',
          content: [
            `# ${topic} Overview Map`,
            '',
            `> **Goal**: ${goal}`,
            '',
            '## 1. Core Pillars',
            `- ==Core vocabulary & invariants== so you can read primary materials quickly.`,
            `- ==Causal levers & trade-offs== so you can predict what breaks when constraints shift.`,
            `- ==Real-world boundary cases== so theory translates cleanly into practice.`,
            '',
            '## 2. Suggested Flow',
            `- Open **${topic} Mastery Check** to calibrate your current baseline.`,
            `- Drag **Common Pitfalls** onto the AI tutor pane to compare concepts side by side.`,
          ].join('\n'),
        },
        {
          title: `${topic} Mastery Check`,
          tag: 'Interactive',
          bentoSpan: 'wide',
          accent: 'mint',
          estimatedMinutes: 5,
          summary: `Interactive slider widget to gauge intuition, practice, and transfer and share state with the AI tutor.`,
          renderKind: 'interactive-html',
          content: buildInteractiveStarterHtml(topic, goal, 'en'),
        },
        {
          title: `${topic} Common Pitfalls`,
          tag: 'Pitfalls',
          bentoSpan: 'tall',
          accent: 'coral',
          estimatedMinutes: 7,
          summary: `Three recurring traps beginners hit when learning ${topic} and how to avoid them.`,
          renderKind: 'markdown',
          content: [
            `# ${topic} Common Pitfalls`,
            '',
            '## Trap 1: Memorizing definitions without failure modes',
            '- Always pair every concept with ==one counterexample where it breaks==.',
            '',
            '## Trap 2: Optimizing locally while missing system trade-offs',
            '- Drag two related cards into the AI chat to map their trade-offs explicitly.',
            '',
            '## Trap 3: Passive reading without retrieval',
            '- Close the card, explain the mechanism in 3 plain sentences, and highlight any gap.',
          ].join('\n'),
        },
        {
          title: `${topic} Practice Checklist`,
          tag: 'Practice',
          bentoSpan: 'square',
          accent: 'cream',
          estimatedMinutes: 6,
          summary: `A 4-step workflow to apply ${topic} on a concrete problem from start to finish.`,
          renderKind: 'markdown',
          content: [
            `# ${topic} Practice Checklist`,
            '',
            '1. **Define constraints**: state the goal, inputs, and evaluation criteria.',
            '2. **Start minimal**: pick the simplest working model first.',
            '3. **Stress-test**: vary one key parameter and observe the shift.',
            '4. **Capture takeaways**: turn surprises into a sticky note or study card.',
          ].join('\n'),
        },
        {
          title: `${topic} 3-Minute Check`,
          tag: 'Quiz',
          bentoSpan: 'square',
          accent: 'lilac',
          estimatedMinutes: 4,
          summary: `Three short diagnostic questions to check your grasp of ${topic}.`,
          renderKind: 'quiz',
          content: [
            `# ${topic} 3-Minute Check`,
            '',
            `1. **Concept**: In one plain sentence, what core problem does **${topic}** solve?`,
            `2. **Mechanism**: Which single variable creates the biggest ripple effect, and why?`,
            `3. **Action**: Given your goal (${goal}), what is one 15-minute drill you can run tomorrow?`,
          ].join('\n'),
        },
      ],
      plans: [
        {
          text: `Read "${topic} Overview Map" and highlight 2 core takeaways`,
          estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
          cardIndex: 0,
        },
        {
          text: `Calibrate "${topic} Mastery Check" sliders and ask AI for weak spots`,
          estimatedMinutes: Math.max(5, Math.round(dailyMin * 0.25)),
          cardIndex: 1,
        },
        {
          text: `Complete "${topic} 3-Minute Check" and log an FSRS review rating`,
          estimatedMinutes: Math.max(5, Math.round(dailyMin * 0.25)),
          cardIndex: 4,
        },
      ],
    };
  }

  const goal = req.goal?.trim() || `建立 ${topic} 的系统框架并能独立解决实战问题`;
  const shortName = topic.length <= 6 ? topic : topic.slice(0, 6);

  return {
    name: `${topic} · 精学台`,
    shortName,
    tagline: goal,
    icon,
    accent,
    tutorPersona: `${topic} 实战拆解导师`,
    systemPrompt: `你是专注「${topic}」的漫画手账风学习导师。教学目标：${goal}。讲解时遵循「直觉类比 → 核心机制 → 反例与边界 → 立刻可执行的小练习」，善于结合卡片内容与互动沙盒遥测数据做针对性点评。`,
    cards: [
      {
        title: `${topic} 全局心智地图`,
        tag: '全景框架',
        bentoSpan: 'feature',
        accent,
        estimatedMinutes: 6,
        summary: `用三层心智模型把 ${topic} 的核心概念、关键指标与典型应用场景串成一张网。`,
        renderKind: 'markdown',
        content: [
          `# ${topic} 全局心智地图`,
          '',
          `> **学习目标**：${goal}`,
          '',
          '## 1. 为什么这套知识值得掌握？',
          `- **底层问题**：任何复杂领域都在解决「输入约束」与「最优决策」之间的权衡。`,
          `- **三大支柱**：`,
          `  1. **核心术语与基本公理**（决定你能否看懂一手资料）`,
          `  2. **动态因果与关键变量**（决定你能否预测变化方向）`,
          `  3. **工程/现实边界条件**（决定你能否在真实世界避坑）`,
          '',
          '## 2. 推荐精读顺序',
          `- 先在右侧打开 **「${topic} 交互掌握度测试卡」** 标定自己的薄弱环节；`,
          `- 再把 **「高频误区」** 卡片直接拖到中间 Agent 区域做跨卡对比！`,
        ].join('\n'),
      },
      {
        title: `${topic} 交互掌握度测试卡`,
        tag: '互动卡片',
        bentoSpan: 'wide',
        accent: 'mint',
        estimatedMinutes: 5,
        summary: `可交互漫画滑块组件：实时调节概念直觉、演练频率与迁移能力，并将瓶颈状态同步给 AI 导师。`,
        renderKind: 'interactive-html',
        content: buildInteractiveStarterHtml(topic, goal),
      },
      {
        title: `${topic} 高频误区与反例`,
        tag: '避坑手册',
        bentoSpan: 'tall',
        accent: 'coral',
        estimatedMinutes: 7,
        summary: `拆解初学者在学习 ${topic} 时最容易踩的 3 个思维陷阱及纠偏方法。`,
        renderKind: 'markdown',
        content: [
          `# ${topic} 高频误区与反例`,
          '',
          '## 误区 1：只背静态定义，不问「什么时候失效」',
          '- **纠偏动作**：每学一个新概念，强迫自己写出一个 **边界反例**。',
          '',
          '## 误区 2：把局部最优当成全局最优',
          '- **纠偏动作**：把相邻两张 Bento 卡片拖进 Agent 对话框，让导师对比它们在同一系统里的权衡关系。',
          '',
          '## 误区 3：收藏等于学会',
          '- **纠偏动作**：合上卡片，用 3 句话讲给外行听，卡壳的地方立刻用荧光笔高亮并贴一张桌面便签！',
        ].join('\n'),
      },
      {
        title: `${topic} 实战拆解清单`,
        tag: '实战案例',
        bentoSpan: 'square',
        accent: 'cream',
        estimatedMinutes: 6,
        summary: `从真实案例出发，按 4 步检查表完成一次 ${topic} 完整应用闭环。`,
        renderKind: 'markdown',
        content: [
          `# ${topic} 实战拆解清单`,
          '',
          '1. **界定问题边界**：明确目标、已知约束与评价指标。',
          '2. **选定核心模型**：挑选最小可用框架，避免一开始过度设计。',
          '3. **做敏感性测试**：改动最关键的 1 个参数，观察结果如何漂移。',
          '4. **复盘沉淀**：把本次踩坑提炼为 1 张新卡片或桌面便签。',
        ].join('\n'),
      },
      {
        title: `${topic} 3 分钟摸底小测`,
        tag: '快测题',
        bentoSpan: 'square',
        accent: 'lilac',
        estimatedMinutes: 4,
        summary: `3 道结构化自测题，快速检验你对 ${topic} 核心原理的理解深度。`,
        renderKind: 'quiz',
        content: [
          `# ${topic} 3 分钟摸底小测`,
          '',
          `1. **【概念】** 如果只能用一句话向同伴解释 **${topic}** 解决的本质问题，你会怎么说？`,
          `2. **【机制】** 在 ${topic} 中，哪一个关键变量变动会引发最大的连锁反应？为什么？`,
          `3. **【迁移】** 结合你的目标「${goal}」，明天最先落地的一个 15 分钟微实践是什么？`,
          '',
          '👉 直接在中间 Agent 栏切换 **`出题`** 或 **`启发`** 模式，把你的答案发给导师点评！',
        ].join('\n'),
      },
    ],
    plans: [
      {
        text: `精读《${topic} 全局心智地图》并用荧光笔标出 2 个核心概念`,
        estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
        cardIndex: 0,
      },
      {
        text: `在《${topic} 交互掌握度沙盒》调节参数并让 Agent 诊断薄弱项`,
        estimatedMinutes: Math.max(5, Math.round(dailyMin * 0.25)),
        cardIndex: 1,
      },
      {
        text: `完成《${topic} 3 分钟摸底小测》并完成一次 FSRS 复习评分`,
        estimatedMinutes: Math.max(5, Math.round(dailyMin * 0.25)),
        cardIndex: 4,
      },
    ],
  };
}

export function extractJsonBlock(raw: string): string {
  let text = raw.trim();
  // Strip outer markdown code fence ONLY when anchored across the full response;
  // never match inner fenced code blocks inside JSON string values (e.g. ```python ... ```).
  const outerFence = /^```(?:json)?\s*\n?([\s\S]*)\n?```\s*$/i.exec(text);
  if (outerFence) {
    text = outerFence[1].trim();
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return text.slice(start, end + 1);
  }
  return text;
}

export interface ForgePluginResult {
  plugin: KnowledgePluginWithCards;
  plans: StudyPlanItem[];
  offlineMode: boolean;
  extractedFrom?: string[];
}

interface ReferenceDigest {
  refName: string;
  title: string | null;
  ext: string;
  sizeBytes?: number;
  pageCount?: number;
  chapterCount?: number;
  sheetCount?: number;
  totalChars?: number;
  outline: string[];
  snippets: string[];
  excerpt: string;
}

function deriveTopicFromFilename(rawName: string): string {
  const base = path.basename(rawName.trim());
  const stem = base.replace(/\.[a-zA-Z0-9]{1,8}$/, '');
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || '我的参考资料库';
}

function decodeUploadedFileBuffer(file: {
  name: string;
  contentBase64?: string;
  contentText?: string;
}): Buffer | null {
  if (typeof file.contentBase64 === 'string' && file.contentBase64.trim()) {
    const raw = file.contentBase64.trim();
    const commaIdx = raw.startsWith('data:') ? raw.indexOf(',') : -1;
    const base64Payload = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
    return Buffer.from(base64Payload, 'base64');
  }
  if (typeof file.contentText === 'string' && file.contentText.length > 0) {
    return Buffer.from(file.contentText, 'utf8');
  }
  return null;
}

function extractFocusKeywords(focusPrompt: string): string[] {
  const raw = focusPrompt.trim();
  if (!raw) return [];
  const stopWords = new Set([
    '重点',
    '拆解',
    '提取',
    '总结',
    '梳理',
    '生成',
    '卡片',
    '精读',
    '整理',
    '关于',
    '以及',
    '然后',
    '一下',
    '帮我',
    '需要',
    '学习',
    '参考',
    '资料',
  ]);
  const pieces = raw
    .split(/[\s,，、。；;：:！？!?与和及/\\|()（）【】[\]「」《》"']+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !stopWords.has(s));

  // Also strip common leading instruction verbs from compound Chinese tokens (e.g. "重点拆解滑动窗口" -> "滑动窗口")
  const refined: string[] = [];
  for (const p of pieces) {
    const stripped = p.replace(/^(?:重点|深入|详细|系统|快速)?(?:拆解|提取|总结|梳理|讲解|对比|分析|复习|学习)/, '').trim();
    if (stripped.length >= 2 && !stopWords.has(stripped)) {
      refined.push(stripped);
    } else if (p.length >= 2) {
      refined.push(p);
    }
  }
  return Array.from(new Set(refined)).slice(0, 6);
}

async function collectReferenceDigests(
  store: VaultStore,
  pluginId: string,
  refNames: string[],
  options: {
    focusPrompt?: string;
    maxRefs?: number;
    maxExcerptCharsPerRef?: number;
    extractor?: ExtractorRegistry;
  } = {},
): Promise<ReferenceDigest[]> {
  const extractor = options.extractor ?? defaultExtractorRegistry;
  const maxRefs = options.maxRefs ?? 4;
  const maxExcerptChars = options.maxExcerptCharsPerRef ?? 3400;
  const keywords = options.focusPrompt ? extractFocusKeywords(options.focusPrompt) : [];

  const digests: ReferenceDigest[] = [];
  for (const refName of refNames.slice(0, maxRefs)) {
    const resolved = store.resolveReferenceFile(pluginId, refName);
    if (!resolved) continue;

    const tocRes: ExtractedReferenceResult = await extractor.extract(resolved.absPath, {
      mode: 'toc',
    });
    if (!tocRes.ok) continue;

    const snippets: string[] = [];
    const matchedOffsets: Array<{ page?: number; offset?: number }> = [];

    if (keywords.length > 0) {
      for (const kw of keywords.slice(0, 3)) {
        const searchRes = await extractor.extract(resolved.absPath, {
          mode: 'search',
          query: kw,
        });
        if (searchRes.ok && searchRes.matches && searchRes.matches.length > 0) {
          for (const m of searchRes.matches.slice(0, 2)) {
            snippets.push(`[命中 "${kw}" @ ${m.location}] ${m.snippet}`);
            matchedOffsets.push({ page: m.page, offset: m.offset });
          }
        }
      }
    }

    const chunkParts: string[] = [];
    if (matchedOffsets.length > 0) {
      const seenTargets = new Set<string>();
      const perHitChars = Math.max(1200, Math.floor(maxExcerptChars / Math.min(2, matchedOffsets.length)));
      for (const target of matchedOffsets.slice(0, 2)) {
        const key = `${target.page ?? 'p0'}:${Math.floor((target.offset ?? 0) / 800)}`;
        if (seenTargets.has(key)) continue;
        seenTargets.add(key);
        const chk = await extractor.extract(resolved.absPath, {
          mode: 'chunk',
          ...(target.page ? { pageStart: target.page, pageEnd: target.page } : {}),
          offset: target.page ? 0 : Math.max(0, (target.offset ?? 0) - 200),
          maxChars: perHitChars,
        });
        if (chk.ok && chk.text.trim()) {
          chunkParts.push(chk.text.trim());
        }
      }
    }

    if (chunkParts.length === 0) {
      const opening = await extractor.extract(resolved.absPath, {
        mode: 'chunk',
        offset: 0,
        maxChars: maxExcerptChars,
      });
      if (opening.ok && opening.text.trim()) {
        chunkParts.push(opening.text.trim());
      }
    }

    digests.push({
      refName: resolved.name,
      title: tocRes.title ?? null,
      ext: tocRes.ext,
      sizeBytes: tocRes.sizeBytes,
      pageCount: tocRes.pageCount,
      chapterCount: tocRes.chapterCount,
      sheetCount: tocRes.sheetCount,
      totalChars: tocRes.totalChars,
      outline: tocRes.outline.slice(0, 20),
      snippets: snippets.slice(0, 6),
      excerpt: chunkParts.join('\n\n---\n\n').slice(0, maxExcerptChars),
    });
  }

  return digests;
}

function formatDigestsForPrompt(digests: ReferenceDigest[]): string {
  return digests
    .map((d, idx) => {
      const metaBits = [
        d.ext,
        d.pageCount ? `${d.pageCount} 页` : '',
        d.chapterCount ? `${d.chapterCount} 章` : '',
        d.sheetCount ? `${d.sheetCount} 表` : '',
        d.totalChars ? `${d.totalChars} 字符` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return [
        `### 参考资料 ${idx + 1}: ${d.refName}${d.title ? `（标题：${d.title}）` : ''} [${metaBits}]`,
        d.outline.length > 0 ? `目录/大纲：\n- ${d.outline.slice(0, 15).join('\n- ')}` : '',
        d.snippets.length > 0 ? `精准检索命中：\n${d.snippets.join('\n')}` : '',
        d.excerpt ? `节选原文：\n${d.excerpt}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    })
    .join('\n\n====================\n\n');
}

function buildReferenceGroundedFallbackSpec(
  topic: string,
  req: ForgePluginRequest,
  digests: ReferenceDigest[],
  locale: AppLocale = 'zh-CN',
): z.infer<typeof forgedPluginSchema> {
  const firstDigest = digests[0];
  const titledDigest = digests.find((d) => Boolean(d.title?.trim()));
  const displayTitle =
    req.topic?.trim() ||
    titledDigest?.title?.trim() ||
    topic;
  const dailyMin = Math.max(10, Math.min(120, req.dailyMinutes || 20));
  const { icon, accent } = inferIconAndAccent(displayTitle, req.icon);

  if (locale === 'en') {
    const goal =
      req.goal?.trim() ||
      `Distill an actionable study map from ${digests.length} attached source(s)`;
    const shortName = displayTitle.length <= 12 ? displayTitle : displayTitle.slice(0, 12).trim();
    const outlineBullets = digests
      .flatMap((d) => d.outline.slice(0, 8).map((h) => `- ==${h}== (\`${d.refName}\`)`))
      .slice(0, 12);
    const cards: Array<z.infer<typeof forgedCardSchema>> = [
      {
        title: `${displayTitle} · Source Map`,
        tag: 'Source Map',
        bentoSpan: 'feature',
        accent,
        estimatedMinutes: 6,
        summary: `Parsed table of contents and structure from ${digests.map((d) => d.refName).join(', ')}.`,
        renderKind: 'markdown',
        content: [
          `# ${displayTitle} · Source Map`,
          '',
          `> **Goal**: ${goal}`,
          `> **Sources**: ${digests.map((d) => `\`${d.refName}\``).join(' · ')}`,
          '',
          '## Key Sections',
          ...(outlineBullets.length > 0
            ? outlineBullets
            : ['- ==Sources ready==: ask the AI tutor to read any section on demand.']),
        ].join('\n'),
      },
    ];
    const spans: BentoSpan[] = ['feature', 'wide', 'tall', 'square'];
    const accents: AccentToken[] = [accent, 'cream', 'mint', 'lilac'];
    for (let i = 0; i < Math.min(3, digests.length); i++) {
      const d = digests[i];
      const cleanLines = d.excerpt
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length >= 6)
        .slice(0, 14);
      const cardTitle = `${(d.title || deriveTopicFromFilename(d.refName)).slice(0, 22)} · Notes`;
      cards.push({
        title: cardTitle,
        tag: 'Reading',
        bentoSpan: spans[(i + 1) % spans.length],
        accent: accents[(i + 1) % accents.length],
        estimatedMinutes: 7,
        summary: `Key takeaways extracted from "${d.refName}".`,
        renderKind: 'markdown',
        content: [
          `# ${cardTitle}`,
          '',
          `> Source: \`${d.refName}\``,
          '',
          '## Key Excerpts',
          ...cleanLines.map((ln) => (ln.startsWith('#') || ln.startsWith('-') ? ln : `- ${ln}`)),
        ].join('\n'),
      });
    }
    return {
      name: displayTitle.length <= 28 ? displayTitle : `${displayTitle.slice(0, 28)}…`,
      shortName,
      tagline: goal,
      icon,
      accent,
      tutorPersona: `${shortName} Study Tutor`,
      systemPrompt: `You are a study tutor for "${displayTitle}". Ground answers in the attached sources (${digests.map((d) => d.refName).join(', ')}) and call inspect_reference_file when needed.`,
      cards,
      plans: [
        {
          text: `Read "${cards[0].title}" and highlight 3 key concepts`,
          estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
          cardIndex: 0,
        },
        {
          text: `Review "${cards[1]?.title ?? cards[0].title}" and run a quick quiz with AI`,
          estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
          cardIndex: cards.length > 1 ? 1 : 0,
        },
      ],
    };
  }

  const goal = req.goal?.trim() || `从已导入的 ${digests.length} 份参考资料中提炼可执行知识体系`;
  const shortName = displayTitle.length <= 6 ? displayTitle : displayTitle.slice(0, 6);

  const cards: Array<z.infer<typeof forgedCardSchema>> = [];
  const spans: BentoSpan[] = ['feature', 'wide', 'tall', 'square'];
  const accents: AccentToken[] = [accent, 'cream', 'mint', 'lilac'];

  // Card 1: Master knowledge map synthesized from real TOC / headings across attached files
  const outlineBullets = digests
    .flatMap((d) =>
      d.outline.slice(0, 8).map((h) => `- ==${h}==（来自 \`${d.refName}\`）`),
    )
    .slice(0, 12);

  cards.push({
    title: `${displayTitle} · 资料全景导图`,
    tag: 'AI 资料导图',
    bentoSpan: 'feature',
    accent,
    estimatedMinutes: 6,
    summary: `已自动解析 ${digests.map((d) => d.refName).join('、')} 的目录结构与核心脉络。`,
    renderKind: 'markdown',
    content: [
      `# ${displayTitle} · 资料全景导图`,
      '',
      `> **学习目标**：${goal}`,
      `> **来源资料**：${digests.map((d) => `\`${d.refName}\``).join(' · ')}`,
      '',
      '## 核心章节与结构脉络',
      ...(outlineBullets.length > 0
        ? outlineBullets
        : [`- ==核心资料已就绪==：可在右侧参考资料库中让 Agent 按需深读任意章节。`]),
      '',
      '## 高效精读建议',
      '- 在右侧 **参考资料库** 随时点击「从资料提取新卡」，指定任意章节做定向精拆。',
      '- 把相邻两张卡片拖到中间 **Agent 栏** 做跨概念对比，并用荧光笔划出自己的薄弱点！',
    ].join('\n'),
  });

  // Cards 2..4: Grounded excerpt cards from each digest
  for (let i = 0; i < Math.min(3, digests.length); i++) {
    const d = digests[i];
    const cleanLines = d.excerpt
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 6)
      .slice(0, 14);
    const cardTitle = d.title
      ? `${d.title.slice(0, 22)} · 核心精读`
      : `${deriveTopicFromFilename(d.refName).slice(0, 20)} · 核心精读`;

    cards.push({
      title: cardTitle,
      tag: '原生精读卡',
      bentoSpan: spans[(i + 1) % spans.length],
      accent: accents[(i + 1) % accents.length],
      estimatedMinutes: 7,
      summary: `提炼自「${d.refName}」的关键知识点与高频要点（原生漫画手账排版）。`,
      renderKind: 'markdown',
      content: [
        `# ${cardTitle}`,
        '',
        `> 来源：\`${d.refName}\`${d.totalChars ? ` · 共 ${d.totalChars} 字符` : ''}`,
        '',
        '## 关键提炼要点',
        ...(d.outline.slice(0, 5).map((h) => `- ==${h}==`)),
        '',
        '## 原文精华节选',
        ...cleanLines.map((ln) => (ln.startsWith('#') || ln.startsWith('-') ? ln : `- ${ln}`)),
      ].join('\n'),
    });
  }

  // Ensure at least 3 cards even when only 1 reference file was provided
  if (cards.length < 3 && firstDigest) {
    const secondHalf = firstDigest.excerpt.slice(Math.floor(firstDigest.excerpt.length / 2));
    const lines = secondHalf
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 6)
      .slice(0, 12);
    cards.push({
      title: `${shortName} · 实战演练与复盘卡`,
      tag: '实战检验',
      bentoSpan: 'tall',
      accent: 'mint',
      estimatedMinutes: 6,
      summary: `围绕「${firstDigest.refName}」中后段重点梳理实操模板与自检问题。`,
      renderKind: 'markdown',
      content: [
        `# ${shortName} · 实战演练与复盘卡`,
        '',
        '## 进阶核心片段',
        ...(lines.length > 0
          ? lines.map((ln) => (ln.startsWith('#') || ln.startsWith('-') ? ln : `- ${ln}`))
          : [`- ==动手复现==：结合资料目录，挑选 1 个高频模块闭卷写出完整思路。`]),
        '',
        '## 3 个复盘自检问题',
        `1. 在 **${displayTitle}** 中，最容易混淆的两个核心概念是什么？`,
        '2. 如果把当前套路换一个边界条件，哪一步最先失效？',
        '3. 试着在中间 Agent 框切换 **`启发`** 或 **`出题`** 模式做一次 3 分钟快测！',
      ].join('\n'),
    });
  }

  return {
    name: displayTitle.length <= 28 ? displayTitle : `${displayTitle.slice(0, 28)}…`,
    shortName,
    tagline: goal,
    icon,
    accent,
    tutorPersona: `${shortName} 资料精讲导师`,
    systemPrompt: `你是专注「${displayTitle}」的漫画手账风导师。用户已挂载参考资料：${digests.map((d) => d.refName).join('、')}。教学目标：${goal}。讲题与答疑时优先结合资料原文目录、公式与案例，必要时调用 inspect_reference_file(mode="search"|"chunk") 精准查证。`,
    cards,
    plans: [
      {
        text: `精读《${cards[0].title}》并划出 3 个重点`,
        estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
        cardIndex: 0,
      },
      {
        text: `研读《${cards[1]?.title ?? cards[0].title}》并用 Agent 做一次出题自测`,
        estimatedMinutes: Math.max(10, Math.round(dailyMin * 0.5)),
        cardIndex: cards.length > 1 ? 1 : 0,
      },
    ],
  };
}

/**
 * Generates and persists a complete Knowledge Plugin.
 * Supports:
 * - Reference-first forging (`localPaths` zero-copy mounted + `uploadedFiles` saved before extraction)
 * - `mode: 'blank'`: instant starter plugin keeping all mounted references ready
 * - `mode: 'ai-extract'` (default): extracts TOC + opening chunks from up to 4 attached references and
 *   forges 3-5 native manga-style Bento Markdown cards (+ study plans), or topic-based cards if no refs attached.
 */
export async function forgePluginWithHarness(
  store: VaultStore,
  req: ForgePluginRequest,
  extractor: ExtractorRegistry = defaultExtractorRegistry,
): Promise<ForgePluginResult> {
  const rawTopic = (req.topic ?? '').trim();
  const effectiveLocale: AppLocale =
    req.locale ?? store.getPreferences().locale ?? 'zh-CN';
  const localPaths = (req.localPaths ?? []).map((p) => p.trim()).filter(Boolean);
  const uploadedFiles = req.uploadedFiles ?? [];
  const webUrls = (req.webUrls ?? []).filter((w) => w.url?.trim());
  const mode = req.mode ?? 'ai-extract';

  if (!rawTopic && localPaths.length === 0 && uploadedFiles.length === 0 && webUrls.length === 0) {
    throw new Error('Topic or at least one reference file/localPath/webUrl is required to forge a plugin');
  }

  const derivedTopic =
    rawTopic ||
    (uploadedFiles[0]?.name ? deriveTopicFromFilename(uploadedFiles[0].name) : '') ||
    (localPaths[0] ? deriveTopicFromFilename(localPaths[0]) : '') ||
    (webUrls[0]?.url ? deriveTopicFromFilename(webUrls[0].url.replace(/^https?:\/\//i, '')) : '我的知识库');

  const slug = derivedTopic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  const pluginId = `plug-${slug || 'custom'}-${Date.now().toString(36).slice(-4)}`;

  // 1. Attach references FIRST onto the new plugin's reference library
  for (const uf of uploadedFiles) {
    const buf = decodeUploadedFileBuffer(uf);
    if (buf && buf.length > 0) {
      store.saveReferenceFile(pluginId, uf.name, buf);
    }
  }
  const linkErrors: string[] = [];
  for (const lp of localPaths) {
    try {
      store.addLinkedReference(pluginId, lp);
    } catch (err) {
      linkErrors.push(err instanceof Error ? err.message : String(err));
    }
  }
  for (const wu of webUrls) {
    try {
      const ingested = await ingestWebSource({ url: wu.url, kind: wu.kind });
      store.saveWebReference(pluginId, {
        filename: ingested.filename,
        content: ingested.content,
        url: ingested.url,
        sourceKind: ingested.sourceKind,
        pageCount: ingested.pageCount,
      });
    } catch (err) {
      linkErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  const attachedRefs = store.listReferences(pluginId);
  if (!rawTopic && attachedRefs.length === 0 && linkErrors.length > 0) {
    throw new Error(linkErrors[0]);
  }

  // 2. Fast blank mode: create plugin + single welcome card while keeping all attached references mounted
  if (mode === 'blank') {
    const { icon, accent } = inferIconAndAccent(derivedTopic, req.icon);
    const shortName =
      effectiveLocale === 'en'
        ? derivedTopic.length <= 12
          ? derivedTopic
          : derivedTopic.slice(0, 12).trim()
        : derivedTopic.length <= 6
          ? derivedTopic
          : derivedTopic.slice(0, 6);
    const goal =
      req.goal?.trim() ||
      (effectiveLocale === 'en'
        ? `Personal study workspace for ${derivedTopic}`
        : `${derivedTopic} 的专属手账学习空间`);

    const manifest = store.createPlugin({
      id: pluginId,
      name: derivedTopic,
      shortName,
      tagline: goal,
      icon: req.icon ?? icon,
      accent,
      tutorPersona:
        effectiveLocale === 'en' ? `${shortName} Study Tutor` : `${shortName} 学习助手`,
      systemPrompt:
        effectiveLocale === 'en'
          ? `You are a clear, practical study tutor for "${derivedTopic}". Goal: ${goal}.`
          : `你是专注「${derivedTopic}」的漫画手账风学习导师。目标：${goal}。`,
    });

    const refSummaryLines =
      effectiveLocale === 'en'
        ? attachedRefs.length > 0
          ? [
              '## Attached Sources',
              ...attachedRefs.slice(0, 12).map(
                (r) => `- \`${r.name}\` (${r.source === 'linked' ? 'linked locally' : 'uploaded'})`,
              ),
              '',
              'Use **+ Add Card → Extract from Sources** on the right panel to turn these files into study cards.',
            ]
          : [
              '## Getting Started',
              '- Link a local book/folder or upload PDF, Word, Excel, HTML, or Markdown notes on the right.',
              '- Click **+ Add Card** to create your first note or generate cards with AI.',
            ]
        : attachedRefs.length > 0
          ? [
              '## 已挂载的参考资料',
              ...attachedRefs.slice(0, 12).map(
                (r) => `- \`${r.name}\`（${r.source === 'linked' ? '本地直连·零拷贝' : '已上传'}）`,
              ),
              '',
              '👉 点击右侧 **`＋ 充实新卡 → AI 从参考资料提取新卡`**，即可按任意主题自动拆出漫画精读卡！',
            ]
          : [
              '## 下一步怎么开始？',
              '- 在右侧 **参考资料库** 挂载本地大书/文件夹（零拷贝）或上传 PDF/Word/HTML 笔记。',
              '- 点击 **`＋ 充实新卡`** 让 AI 自动拆卡片，或直接手动记下第一张手账卡片！',
            ];

    const welcomeCard = store.createCard(manifest.id, {
      title:
        effectiveLocale === 'en' ? `${derivedTopic} · Welcome` : `${derivedTopic} · 启程手账`,
      tag: effectiveLocale === 'en' ? 'Welcome' : '欢迎卡',
      bentoSpan: 'feature',
      accent,
      estimatedMinutes: 3,
      summary:
        effectiveLocale === 'en'
          ? attachedRefs.length > 0
            ? `${attachedRefs.length} source(s) ready for card extraction.`
            : `Blank workspace ready. Add sources or start taking notes anytime.`
          : attachedRefs.length > 0
            ? `已准备好 ${attachedRefs.length} 份参考资料，随时可以定向提取原生卡片。`
            : `空白知识库已建好，随时导入参考资料或开始记录笔记。`,
      renderKind: 'markdown',
      content: [
        effectiveLocale === 'en' ? `# ${derivedTopic} · Welcome` : `# ${derivedTopic} · 启程手账`,
        '',
        effectiveLocale === 'en' ? `> **Goal**: ${goal}` : `> **目标**：${goal}`,
        '',
        ...refSummaryLines,
      ].join('\n'),
    });

    const pluginWithCards: KnowledgePluginWithCards = store.getPlugin(manifest.id) ?? {
      ...manifest,
      cards: [welcomeCard],
    };

    return {
      plugin: pluginWithCards,
      plans: [],
      offlineMode: true,
      extractedFrom: attachedRefs.map((r) => r.name),
    };
  }

  // 3. AI-Extract mode (with references OR pure topic)
  const settings = store.getSettings();
  const resolved = resolveLanguageModel(settings, 'primary', { sessionId: 'forge' });
  let offlineMode = true;
  let extractedFrom: string[] = [];
  let spec: z.infer<typeof forgedPluginSchema>;

  if (attachedRefs.length > 0) {
    const digests = await collectReferenceDigests(
      store,
      pluginId,
      attachedRefs.map((r) => r.name),
      {
        focusPrompt: req.goal || rawTopic,
        maxRefs: 4,
        maxExcerptCharsPerRef: 3400,
        extractor,
      },
    );
    extractedFrom = digests.map((d) => d.refName);

    spec = buildReferenceGroundedFallbackSpec(derivedTopic, req, digests, effectiveLocale);

    if (resolved && digests.length > 0) {
      try {
        const digestPromptText = formatDigestsForPrompt(digests);
        const prompt = [
          effectiveLocale === 'en'
            ? 'Write ALL output fields (name, shortName, tagline, tutorPersona, systemPrompt, cards, plans) in clear, natural English.'
            : '',
          '请根据下方用户导入参考资料的真实目录与原文，直接输出一个合法的纯 JSON 对象（不要使用 ```json 代码块，也不要输出任何额外说明）。',
          rawTopic ? `用户指定主题：${rawTopic}` : '用户未填写主题：请根据资料真实标题与核心内容自动起一个精准中文插件名称。',
          req.goal ? `学习目标：${req.goal}` : '',
          req.dailyMinutes ? `每日学习预算：${req.dailyMinutes} 分钟` : '',
          '',
          'JSON 结构要求：',
          '- name（<=26字）, shortName（<=6字）, tagline, icon (harness|finance|video|english|algo|book|spark), accent (cream|mint|sky|lilac|coral|paper), tutorPersona, systemPrompt',
          '- cards：3 到 5 张**原生漫画手账风 Markdown 卡片**（`renderKind` 全部用 `"markdown"`，不要输出 HTML）：',
          '  - 每张含 title, tag, bentoSpan (`feature` 给第一张总览卡，其余混合 `wide`/`tall`/`square`), accent, estimatedMinutes (3-15), summary (一句话), renderKind: "markdown", content',
          '  - 每张 content 控制在 **200–400 字**高密度精炼 Markdown（紧扣下方真实资料中的具体阶段、公式/代码模板、题号或案例，用 **粗体** 和 `==荧光笔高亮==` 标出最核心考点，切勿冗长）。',
          '- plans：2 到 3 条今日可执行学习计划（text, estimatedMinutes, cardIndex 对应 cards 下标）',
          '',
          '===== 参考资料提取内容 =====',
          digestPromptText,
        ]
          .filter(Boolean)
          .join('\n');

        const result = await generateText({
          model: resolved.model,
          system:
            '你是 圈圈划划 (MarkLoop) 的参考资料知识提炼器。直接输出纯 UTF-8 JSON 对象（禁止 Markdown 代码围栏与多余文字），每张卡片保持 200-400 字高密度漫画手账风格。',
          prompt,
          maxTokens: 8192,
          abortSignal: AbortSignal.timeout(75_000),
        });

        const parsedJson = JSON.parse(extractJsonBlock(result.text));
        const validated = forgedPluginSchema.safeParse(parsedJson);
        if (validated.success) {
          const fallbackPlans = spec.plans;
          spec = {
            ...validated.data,
            cards: validated.data.cards.slice(0, 6),
            plans: validated.data.plans.length > 0 ? validated.data.plans : fallbackPlans,
          };
          offlineMode = false;
        }
      } catch {
        // Keep reference-grounded offline fallback spec cleanly
        offlineMode = true;
      }
    }
  } else {
    // Pure topic forging (no attached references)
    spec = buildFallbackForgedPlugin({ ...req, topic: derivedTopic }, effectiveLocale);

    if (resolved) {
      try {
        const prompt = [
          effectiveLocale === 'en'
            ? 'Write ALL output fields (name, shortName, tagline, tutorPersona, systemPrompt, cards, interactive HTML labels, and plans) in clear, natural English.'
            : '',
          `请为学习主题「${derivedTopic}」直接输出一个完整的学习插件纯 JSON 对象（不要使用 \`\`\`json 代码块，也不要输出多余解释）。`,
          req.goal ? `学习目标：${req.goal}` : '',
          req.dailyMinutes ? `每日学习时长预算：${req.dailyMinutes} 分钟` : '',
          '',
          'JSON 字段要求：',
          '- name, shortName (<=6字), tagline, icon (harness|finance|video|english|algo|book|spark), accent (cream|mint|sky|lilac|coral|paper), tutorPersona, systemPrompt',
          '- cards: 4到5张 Bento 卡片，每张含 title, tag, bentoSpan (wide|tall|square|feature), accent, estimatedMinutes, summary, renderKind (markdown|interactive-html|quiz), content（Markdown 卡控制在 200-400 字高密度精华）',
          '- 其中包含 1 张 renderKind 为 "interactive-html" 的精简自包含手账漫画风 HTML 互动微组件（无外部 CDN，底色 #FAF6EC，边框 2px solid #1E1D1B，交互时调用 window.LearningBridge?.reportState({...})）',
          '- plans: 2到3条今日可执行学习计划，每条含 text, estimatedMinutes, cardIndex (对应 cards 下标)',
        ]
          .filter(Boolean)
          .join('\n');

        const result = await generateText({
          model: resolved.model,
          system: '你是 圈圈划划 (MarkLoop) 插件锻造器。直接输出严格合法的纯 UTF-8 JSON 对象（不要包裹代码围栏）。',
          prompt,
          maxTokens: 8192,
          abortSignal: AbortSignal.timeout(75_000),
        });

        const parsedJson = JSON.parse(extractJsonBlock(result.text));
        const validated = forgedPluginSchema.safeParse(parsedJson);
        if (validated.success) {
          const fallbackPlans = spec.plans;
          spec = {
            ...validated.data,
            cards: validated.data.cards.slice(0, 6),
            plans: validated.data.plans.length > 0 ? validated.data.plans : fallbackPlans,
          };
          if (!spec.cards.some((c) => c.renderKind === 'interactive-html')) {
            spec.cards[1] = {
              ...spec.cards[1],
              renderKind: 'interactive-html',
              bentoSpan: 'wide',
              content: buildInteractiveStarterHtml(
                derivedTopic,
                req.goal || spec.tagline,
                effectiveLocale,
              ),
            };
          }
          offlineMode = false;
        }
      } catch {
        offlineMode = true;
      }
    }
  }

  const manifest = store.createPlugin({
    id: pluginId,
    name: spec.name,
    shortName: spec.shortName,
    tagline: spec.tagline,
    icon: req.icon ?? spec.icon,
    accent: spec.accent as AccentToken,
    tutorPersona: spec.tutorPersona,
    systemPrompt: spec.systemPrompt,
  });

  const createdCards: KnowledgeCard[] = [];
  for (const cardInput of spec.cards) {
    const card = store.createCard(manifest.id, {
      title: cardInput.title,
      tag: cardInput.tag,
      bentoSpan: cardInput.bentoSpan as BentoSpan,
      accent: cardInput.accent as AccentToken,
      estimatedMinutes: cardInput.estimatedMinutes,
      summary: cardInput.summary,
      renderKind: cardInput.renderKind,
      content: cardInput.content,
    });
    createdCards.push(card);
  }

  const createdPlans: StudyPlanItem[] = [];
  for (const planInput of spec.plans) {
    const linkedCard =
      planInput.cardIndex !== undefined ? createdCards[planInput.cardIndex] : createdCards[0];
    const plan = store.createPlan({
      text: planInput.text,
      done: false,
      estimatedMinutes: planInput.estimatedMinutes,
      pluginId: manifest.id,
      ...(linkedCard ? { cardId: linkedCard.id } : {}),
    });
    createdPlans.push(plan);
  }

  const pluginWithCards: KnowledgePluginWithCards = store.getPlugin(manifest.id) ?? {
    ...manifest,
    cards: createdCards,
  };

  return {
    plugin: pluginWithCards,
    plans: createdPlans,
    offlineMode,
    ...(extractedFrom.length > 0 ? { extractedFrom } : {}),
  };
}

function buildOfflineExtractedCardsSpec(
  pluginName: string,
  digests: ReferenceDigest[],
  focusPrompt: string,
  maxCards: number,
): z.infer<typeof extractedCardsPayloadSchema> {
  const focusLabel = focusPrompt.trim();
  const spans: BentoSpan[] = ['wide', 'tall', 'square', 'feature'];
  const accents: AccentToken[] = ['sky', 'mint', 'cream', 'lilac'];
  const cards: Array<z.infer<typeof forgedCardSchema>> = [];

  // Card 1: Focus / search hits card if focusPrompt produced matches, else TOC synthesis
  const allSnippets = digests.flatMap((d) => d.snippets);
  if (focusLabel && allSnippets.length > 0) {
    cards.push({
      title: `${focusLabel.slice(0, 18)} · 精准提炼卡`,
      tag: '定向提炼',
      bentoSpan: 'wide',
      accent: 'sky',
      estimatedMinutes: 6,
      summary: `围绕「${focusLabel}」从 ${digests.map((d) => d.refName).join('、')} 检索并提炼的核心考点。`,
      renderKind: 'markdown',
      content: [
        `# ${focusLabel} · 精准提炼卡`,
        '',
        `> 来源资料：${digests.map((d) => `\`${d.refName}\``).join(' · ')}`,
        '',
        '## 精准定位与核心摘录',
        ...allSnippets.slice(0, 6).map((s) => `- ==${s.slice(0, 180)}==`),
        '',
        '## 复习动作',
        '- 结合上方定位片段整理成自己的 **3 步解题/应用模板**，并点击底部 FSRS 评分进入复习周期！',
      ].join('\n'),
    });
  }

  for (let i = 0; i < digests.length && cards.length < maxCards; i++) {
    const d = digests[i];
    const lines = d.excerpt
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 6)
      .slice(0, 14);
    const stemTitle = d.title || deriveTopicFromFilename(d.refName);
    const cardTitle = focusLabel
      ? `${stemTitle.slice(0, 14)} · ${focusLabel.slice(0, 12)}`
      : `${stemTitle.slice(0, 20)} · 精读卡片`;

    cards.push({
      title: cardTitle,
      tag: '资料提炼',
      bentoSpan: spans[cards.length % spans.length],
      accent: accents[cards.length % accents.length],
      estimatedMinutes: 6,
      summary: `从「${d.refName}」提取的结构化漫画精读要点。`,
      renderKind: 'markdown',
      content: [
        `# ${cardTitle}`,
        '',
        `> 所属插件：**${pluginName}** · 来源：\`${d.refName}\``,
        '',
        ...(d.outline.length > 0
          ? ['## 目录锚点', ...d.outline.slice(0, 6).map((h) => `- ==${h}==`), '']
          : []),
        '## 核心正文提炼',
        ...(lines.length > 0
          ? lines.map((ln) => (ln.startsWith('#') || ln.startsWith('-') ? ln : `- ${ln}`))
          : [`- 已关联原文 \`${d.refName}\`，可在右侧 Agent 栏随时定向检索深入讲解。`]),
      ].join('\n'),
    });
  }

  // Ensure at least 2 cards when maxCards >= 2 and we have rich excerpt content
  if (cards.length < Math.min(2, maxCards) && digests[0]) {
    const d = digests[0];
    cards.push({
      title: `${(focusLabel || deriveTopicFromFilename(d.refName)).slice(0, 18)} · 自测与易错清单`,
      tag: '复盘自测',
      bentoSpan: 'square',
      accent: 'cream',
      estimatedMinutes: 5,
      summary: `针对「${d.refName}」核心要点的快速检验与避坑清单。`,
      renderKind: 'markdown',
      content: [
        `# ${(focusLabel || deriveTopicFromFilename(d.refName)).slice(0, 18)} · 自测与易错清单`,
        '',
        '## 关键检查点',
        ...(d.outline.slice(0, 4).map((h) => `- ==掌握检查==：能否脱稿讲清「${h}」的核心原理与适用边界？`)),
        '- ==实战迁移==：在中间 Agent 栏切换 **`出题`** 模式，基于本卡做 2 道针对性练习！',
      ].join('\n'),
    });
  }

  return {
    cards: cards.slice(0, maxCards),
    plans: [
      {
        text: `精读新提取的《${cards[0].title}》并完成 1 次 FSRS 复习打卡`,
        estimatedMinutes: 15,
        cardIndex: 0,
      },
    ],
  };
}

/**
 * Extracts 2-4 native manga-style Bento Markdown cards (+ optional study plans) from an existing
 * plugin's uploaded or zero-copy linked reference materials.
 */
export async function extractCardsFromReferencesWithHarness(
  store: VaultStore,
  pluginId: string,
  req: ExtractCardsRequest,
  extractor: ExtractorRegistry = defaultExtractorRegistry,
): Promise<ExtractCardsResponse> {
  const plugin = store.getPlugin(pluginId);
  if (!plugin) {
    throw new Error(`Plugin not found: ${pluginId}`);
  }

  // 1. Mount any newly provided localPaths zero-copy first
  const newlyLinkedNames: string[] = [];
  for (const lp of (req.localPaths ?? []).map((p) => p.trim()).filter(Boolean)) {
    const link = store.addLinkedReference(pluginId, lp);
    const allNow = store.listReferences(pluginId);
    for (const ref of allNow) {
      if (ref.linkId === link.id) {
        newlyLinkedNames.push(ref.name);
      }
    }
  }

  const allRefs = store.listReferences(pluginId);
  const requestedNames = Array.from(
    new Set([
      ...(req.refNames ?? []).map((n) => n.trim()).filter(Boolean),
      ...newlyLinkedNames,
    ]),
  );

  const targetRefNames =
    requestedNames.length > 0
      ? requestedNames
      : allRefs.slice(0, 4).map((r) => r.name);

  if (targetRefNames.length === 0) {
    throw new Error('该插件下暂无可提取的参考资料，请先上传文件或挂载本地文件/目录。');
  }

  const focusPrompt = (req.focusPrompt ?? '').trim();
  const maxCards = Math.max(1, Math.min(5, Math.floor(req.maxCards ?? 3)));

  // 2. Extract TOC + keyword search matches + targeted chunks
  const digests = await collectReferenceDigests(store, pluginId, targetRefNames, {
    focusPrompt,
    maxRefs: 4,
    maxExcerptCharsPerRef: 3800,
    extractor,
  });

  if (digests.length === 0) {
    throw new Error(`未能解析指定的参考资料：${targetRefNames.join(', ')}`);
  }

  const settings = store.getSettings();
  const resolved = resolveLanguageModel(settings, 'primary', { sessionId: `extract_${pluginId}` });
  let spec = buildOfflineExtractedCardsSpec(plugin.name, digests, focusPrompt, maxCards);
  let offlineMode = true;

  if (resolved) {
    try {
      const existingTitles = plugin.cards.map((c) => c.title).slice(0, 15);
      const digestPromptText = formatDigestsForPrompt(digests);
      const targetCountText = maxCards === 1 ? '1' : `${Math.min(2, maxCards)} 到 ${maxCards}`;
      const prompt = [
        `当前插件：「${plugin.name}」（导师角色：${plugin.tutorPersona}）`,
        existingTitles.length > 0 ? `已有卡片（请尽量避免完全重复标题）：${existingTitles.join('、')}` : '',
        focusPrompt ? `用户定向提炼要求：${focusPrompt}` : '用户未指定具体方向，请提炼资料中最核心、最高价值的知识点。',
        '',
        `请直接输出严格合法的纯 UTF-8 JSON 对象（禁止 \`\`\`json 代码围栏与多余解释），包含：`,
        `- cards：${targetCountText} 张原生漫画手账风 Markdown 知识卡片（renderKind 必须是 "markdown"），每张含 title, tag, bentoSpan (wide|tall|square|feature), accent (cream|mint|sky|lilac|coral|paper), estimatedMinutes (3-15), summary (一句话), renderKind: "markdown", content`,
        `- 每张 content 控制在 **200–400 字**高密度精华（紧扣下方真实资料中的具体题号、代码模板、公式、步骤或案例，善用 **粗体** 和 \`==荧光笔高亮==\`，切勿冗长）！`,
        `- plans：1 到 2 条配套今日学习计划（text, estimatedMinutes, cardIndex 对应 cards 下标）`,
        '',
        '===== 参考资料提取内容 =====',
        digestPromptText,
      ]
        .filter(Boolean)
        .join('\n');

      const result = await generateText({
        model: resolved.model,
        system:
          '你是 圈圈划划 (MarkLoop) 知识卡片提炼专家。直接输出纯 UTF-8 JSON 对象（不要使用 Markdown 代码围栏），每张卡片保持 200-400 字高密度原生漫画手账风格。',
        prompt,
        maxTokens: 8192,
        abortSignal: AbortSignal.timeout(75_000),
      });

      const parsedJson = JSON.parse(extractJsonBlock(result.text));
      const validated = extractedCardsPayloadSchema.safeParse(parsedJson);
      if (validated.success) {
        spec = {
          cards: validated.data.cards.slice(0, maxCards),
          plans: validated.data.plans,
        };
        offlineMode = false;
      }
    } catch {
      offlineMode = true;
    }
  }

  // 3. Persist freshly extracted cards & study plans into VaultStore
  const createdCards: KnowledgeCard[] = [];
  for (const cardInput of spec.cards) {
    const card = store.createCard(pluginId, {
      title: cardInput.title,
      tag: cardInput.tag,
      bentoSpan: cardInput.bentoSpan as BentoSpan,
      accent: cardInput.accent as AccentToken,
      estimatedMinutes: cardInput.estimatedMinutes,
      summary: cardInput.summary,
      renderKind: 'markdown',
      content: cardInput.content,
    });
    createdCards.push(card);
  }

  const createdPlans: StudyPlanItem[] = [];
  for (const planInput of spec.plans ?? []) {
    const linkedCard =
      planInput.cardIndex !== undefined ? createdCards[planInput.cardIndex] : createdCards[0];
    const plan = store.createPlan({
      text: planInput.text,
      done: false,
      estimatedMinutes: planInput.estimatedMinutes,
      pluginId,
      ...(linkedCard ? { cardId: linkedCard.id } : {}),
    });
    createdPlans.push(plan);
  }

  return {
    cards: createdCards,
    plans: createdPlans,
    extractedFrom: digests.map((d) => d.refName),
    offlineMode,
  };
}

// ---------------------------------------------------------------------------
// Long-Video Map-Reduce Chunk Summarizer (10-15 min chunks)
// ---------------------------------------------------------------------------

export interface ParsedTranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ChunkTranscriptResult {
  notes: VideoHighlightNote[];
  transcript: ParsedTranscriptSegment[];
  chunkCount: number;
  offlineMode: boolean;
}

function parseTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.floor(parts[0] * 60 + parts[1]);
  }
  return Math.floor(parts[0] || 0);
}

/**
 * Parses SRT, WebVTT, bracketed `[MM:SS]`/`[HH:MM:SS]`, or raw lecture transcript text
 * into timed segments.
 */
export function parseTranscriptText(transcriptText: string): ParsedTranscriptSegment[] {
  const normalized = transcriptText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const segments: ParsedTranscriptSegment[] = [];

  // 1. Try SRT / VTT cue blocks: `00:01:12,000 --> 00:01:18,500`
  const srtRegex =
    /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)[^\n]*\n([\s\S]*?)(?=\n\s*\n|\n\d+\s*\n\d{1,2}:\d{2}|$)/g;
  let match: RegExpExecArray | null;
  while ((match = srtRegex.exec(normalized)) !== null) {
    const startSec = parseTimestampToSec(match[1]);
    const endSec = Math.max(startSec + 1, parseTimestampToSec(match[2]));
    const text = match[3]
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      segments.push({ startSec, endSec, text });
    }
  }
  if (segments.length > 0) {
    return segments.sort((a, b) => a.startSec - b.startSec);
  }

  // 2. Try line-based timestamp markers: `[12:34] text` or `01:12:34 text`
  const lineRegex = /^\s*[\[(]?(\d{1,2}:\d{2}(?::\d{2})?)[\])]?\s*[-—:]?\s*(.+)$/;
  const lines = normalized.split('\n');
  for (const line of lines) {
    const m = lineRegex.exec(line.trim());
    if (m) {
      const startSec = parseTimestampToSec(m[1]);
      const text = m[2].trim();
      if (text) {
        segments.push({ startSec, endSec: startSec + 30, text });
      }
    }
  }
  if (segments.length > 0) {
    segments.sort((a, b) => a.startSec - b.startSec);
    for (let i = 0; i < segments.length - 1; i++) {
      segments[i].endSec = Math.max(segments[i].startSec + 1, segments[i + 1].startSec);
    }
    return segments;
  }

  // 3. Plain unstructured transcript fallback: estimate speaking pace (~260 chars/min)
  const paragraphs = normalized
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  let cursorSec = 0;
  for (const para of paragraphs) {
    const durationSec = Math.max(15, Math.round((para.length / 260) * 60));
    segments.push({
      startSec: cursorSec,
      endSec: cursorSec + durationSec,
      text: para,
    });
    cursorSec += durationSec;
  }

  return segments;
}

interface TranscriptChunk {
  index: number;
  startSec: number;
  endSec: number;
  segments: ParsedTranscriptSegment[];
  combinedText: string;
}

function groupSegmentsIntoChunks(
  segments: ParsedTranscriptSegment[],
  chunkMinutes: number,
): TranscriptChunk[] {
  if (segments.length === 0) return [];
  const chunkWindowSec = Math.max(300, Math.min(1200, Math.round(chunkMinutes * 60)));

  const buckets = new Map<number, ParsedTranscriptSegment[]>();
  for (const seg of segments) {
    const bucketIdx = Math.floor(seg.startSec / chunkWindowSec);
    const list = buckets.get(bucketIdx) ?? [];
    list.push(seg);
    buckets.set(bucketIdx, list);
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  return sortedKeys.map((bucketKey, idx) => {
    const segs = buckets.get(bucketKey)!;
    const startSec = segs[0].startSec;
    const endSec = segs[segs.length - 1].endSec;
    const combinedText = segs
      .map((s) => `[${formatTimeLabel(s.startSec)}] ${s.text}`)
      .join('\n');
    return {
      index: idx,
      startSec,
      endSec,
      segments: segs,
      combinedText,
    };
  });
}

function summarizeChunkOffline(chunk: TranscriptChunk): VideoHighlightNote {
  const sentences = chunk.segments
    .flatMap((s) => s.text.split(/[。！？!?\n]+/))
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  const signalRegex = /核心|关键|注意|原理|公式|步骤|对比|总结|结论|例如|为什么|重要|key|formula|important|because|summary/i;
  const ranked = [...sentences].sort((a, b) => {
    const scoreA = (signalRegex.test(a) ? 3 : 0) + Math.min(2, a.length / 35);
    const scoreB = (signalRegex.test(b) ? 3 : 0) + Math.min(2, b.length / 35);
    return scoreB - scoreA;
  });

  const lead = ranked[0] ?? chunk.segments[0]?.text ?? `第 ${chunk.index + 1} 节重点`;
  const titleBase = lead.replace(/^[第\d一二三四五六七八九十]+[、.．:：\s]*/, '').slice(0, 22);
  const title =
    titleBase.length >= 4
      ? `${titleBase}${lead.length > 22 ? '…' : ''}`
      : `片段 ${chunk.index + 1} 核心要点`;

  const picked = ranked.slice(0, 2).join('；');
  const summary =
    picked.length > 0
      ? `${picked.slice(0, 160)}${picked.length > 160 ? '…' : ''}（区间 ${formatTimeLabel(chunk.startSec)}-${formatTimeLabel(chunk.endSec)}）`
      : `覆盖 ${formatTimeLabel(chunk.startSec)} 至 ${formatTimeLabel(chunk.endSec)} 的核心讲解内容。`;

  return {
    id: `vnote-${chunk.startSec}-${chunk.index}-${Math.random().toString(36).slice(2, 6)}`,
    timestampSec: chunk.startSec,
    timeLabel: formatTimeLabel(chunk.startSec),
    title,
    summary,
  };
}

const chunkNoteJsonSchema = z.object({
  timestampSec: z.number().min(0).optional(),
  title: z.string().min(1),
  summary: z.string().min(1),
});

/**
 * Map-Reduce long-lecture transcript summarizer:
 * Splits multi-hour SRT / VTT / timestamped transcripts into 10-15 min chunks (default 12 min),
 * maps each chunk into a jumpable highlight note (via DeepSeek/primary LLM or deterministic offline extractor),
 * and reduces/sorts into clean `VideoHighlightNote[]`.
 */
export async function summarizeTranscriptChunks(
  _store: VaultStore,
  settings: AppSettings,
  transcriptText: string,
  chunkMinutes = 12,
): Promise<ChunkTranscriptResult> {
  const transcript = parseTranscriptText(transcriptText);
  if (transcript.length === 0) {
    return {
      notes: [],
      transcript: [],
      chunkCount: 0,
      offlineMode: true,
    };
  }

  const chunks = groupSegmentsIntoChunks(transcript, chunkMinutes);
  const resolved = resolveLanguageModel(settings, 'primary', { sessionId: 'video-chunk' });

  if (!resolved) {
    const notes = chunks.map((chunk) => summarizeChunkOffline(chunk));
    return {
      notes,
      transcript,
      chunkCount: chunks.length,
      offlineMode: true,
    };
  }

  // Map phase with bounded concurrency (3 parallel LLM calls)
  const rawNotes: VideoHighlightNote[] = new Array(chunks.length);
  let usedRemoteLlm = false;
  const concurrency = 3;

  for (let start = 0; start < chunks.length; start += concurrency) {
    const batch = chunks.slice(start, start + concurrency);
    await Promise.all(
      batch.map(async (chunk, offset) => {
        const idx = start + offset;
        try {
          const res = await generateText({
            model: resolved.model,
            system:
              '你是网课分块精讲助手。请将这一段 10-15 分钟的课程字幕提炼为一条可跳转重点笔记，严格输出 JSON：{"timestampSec": 起始秒数整数, "title": "不超过20字的精炼标题", "summary": "2-3句干货总结（含核心概念/公式/结论）"}。',
            prompt: `时间区间：${formatTimeLabel(chunk.startSec)} (${chunk.startSec}s) - ${formatTimeLabel(chunk.endSec)} (${chunk.endSec}s)\n\n字幕：\n${chunk.combinedText.slice(0, 6000)}`,
            maxTokens: 320,
            abortSignal: AbortSignal.timeout(20_000),
          });
          const parsed = chunkNoteJsonSchema.safeParse(JSON.parse(extractJsonBlock(res.text)));
          if (parsed.success) {
            usedRemoteLlm = true;
            const ts = Math.max(
              chunk.startSec,
              Math.min(chunk.endSec, Math.floor(parsed.data.timestampSec ?? chunk.startSec)),
            );
            rawNotes[idx] = {
              id: `vnote-${ts}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              timestampSec: ts,
              timeLabel: formatTimeLabel(ts),
              title: parsed.data.title.trim(),
              summary: parsed.data.summary.trim(),
            };
            return;
          }
        } catch {
          // Per-chunk fallback keeps the rest of the lecture intact
        }
        rawNotes[idx] = summarizeChunkOffline(chunk);
      }),
    );
  }

  // Reduce phase: sort chronologically & deduplicate identical adjacent titles
  const sorted = rawNotes
    .filter(Boolean)
    .sort((a, b) => a.timestampSec - b.timestampSec);

  const reduced: VideoHighlightNote[] = [];
  for (const note of sorted) {
    const prev = reduced[reduced.length - 1];
    if (prev && prev.title === note.title && Math.abs(note.timestampSec - prev.timestampSec) < 30) {
      prev.summary = `${prev.summary} ${note.summary}`.slice(0, 260);
    } else {
      reduced.push(note);
    }
  }

  return {
    notes: reduced,
    transcript,
    chunkCount: chunks.length,
    offlineMode: !usedRemoteLlm,
  };
}
