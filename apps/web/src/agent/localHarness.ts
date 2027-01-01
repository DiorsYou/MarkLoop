import {
  buildCardContextBlock,
  buildCompareContextBlock,
  buildStableSystemPrefix,
  buildTutorVoiceDirective,
  compactHistoryMessages,
  estimateTokens,
  extractVideoTranscriptWindow,
  formatTimeLabel,
  type AccentToken,
  type AgentChatRequest,
  type AppLocale,
  type AppSettings,
  type BentoSpan,
  type CardRenderKind,
  type ChatChoicePrompt,
  type ChatMessage,
  type ContextBudgetSnapshot,
  type ExtractCardsRequest,
  type ExtractCardsResponse,
  type ForgePluginRequest,
  type HarnessTraceEvent,
  type KnowledgeCard,
  type KnowledgePluginWithCards,
  type LearningSkillDefinition,
  type LocalReferenceRecord,
  type OSCommandRequest,
  type PluginIconKind,
  type ReferenceContextItem,
  type StickyNote,
  type StudyPlanItem,
} from '@learning-os/shared';
import type { AgentStreamHandlers, ForgePluginResponse } from '../lib/api';
import {
  describeFrameWithDirectVision,
  doesDirectPrimarySupportVision,
  generateDirectChatCompletion,
  resolveDirectEndpoint,
  streamDirectChatCompletion,
  type DirectChatMessage,
} from './directLlm';
import { isAbortError } from './httpTransport';
import {
  executeLocalTool,
  getLocalToolDefinitions,
  validateInteractiveHtmlLocal,
  type LocalAgentHost,
  type LocalStatePatch,
} from './localTools';

const LOCAL_AGENT_MAX_ROUNDS = 6;
const KEEP_RECENT_MESSAGES = 4;
const COMPACTION_MIN_HISTORY = 6;

const VALID_ACCENTS = new Set<AccentToken>(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']);
const VALID_BENTO_SPANS = new Set<BentoSpan>(['square', 'wide', 'tall', 'feature']);
const VALID_ICONS = new Set<PluginIconKind>([
  'harness',
  'finance',
  'video',
  'english',
  'algo',
  'book',
  'spark',
]);

function makeTrace(partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>): HarnessTraceEvent {
  return {
    id: `trace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...partial,
  };
}

function makeMessageId(prefix: 'user' | 'assistant'): string {
  return `local-${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

const SAFE_CHAT_SCOPE_RE = /^[a-zA-Z0-9._-]{1,160}$/;

async function resolveLocalChatScopeId(
  plugin: KnowledgePluginWithCards,
  cardId: string,
  requestedScopeId: string | undefined,
  host: LocalAgentHost,
): Promise<string> {
  const cleaned = requestedScopeId?.trim();
  if (!cleaned) return cardId;
  if (
    !SAFE_CHAT_SCOPE_RE.test(cleaned) ||
    cleaned.startsWith('.') ||
    cleaned.includes('..')
  ) {
    return cardId;
  }
  if (cleaned === cardId || cleaned === `plugin-${plugin.id}`) {
    return cleaned;
  }
  if (plugin.cards.some((c) => c.id === cleaned)) {
    return cleaned;
  }
  const allPlugins = await host.listPlugins().catch(() => []);
  if (cleaned.startsWith('plugin-')) {
    const targetPluginId = cleaned.slice('plugin-'.length);
    if (targetPluginId && allPlugins.some((p) => p.id === targetPluginId)) {
      return cleaned;
    }
  }
  if (allPlugins.some((p) => p.cards.some((c) => c.id === cleaned))) {
    return cleaned;
  }
  return cardId;
}

function splitForStreaming(text: string, chunkSize = 36): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}

function toReferenceContextItem(ref: LocalReferenceRecord): ReferenceContextItem {
  return {
    id: ref.key,
    name: ref.name,
    filename: ref.filename,
    ext: ref.ext,
    size: ref.size,
    sizeBytes: ref.size,
    source: ref.source,
    sourceKind: ref.sourceKind,
    sourceUrl: ref.sourceUrl,
    enabled: ref.enabled,
  };
}

function buildStandaloneToolsAddendum(locale: AppLocale): string {
  if (locale === 'en') {
    return [
      '',
      '## Standalone Local Runtime Tools',
      'You are running locally via Direct BYOK LLM without a backend server. Available local tools:',
      '`create_card`, `update_card`, `patch_card_html`, `read_card`, `add_card_highlight`, `create_plan`, `update_plan`, `create_sticky`, `update_sticky`, `record_review`, `search_library`, `read_reference`, `ask_user_choices`, `update_learner_memory`, `create_plugin`, `update_plugin`, `list_plugins`.',
      'For local PDF/Markdown/URL references, call `read_reference(refName, mode="toc"|"search"|"chunk")` or `search_library(query)` to cite grounded excerpts.',
    ].join('\n');
  }
  return [
    '',
    '## 本地独立模式可用工具（Direct BYOK）',
    '当前处于无后端服务器的纯本地独立模式，可用工具如下：',
    '`create_card`、`update_card`、`patch_card_html`、`read_card`、`add_card_highlight`、`create_plan`、`update_plan`、`create_sticky`、`update_sticky`、`record_review`、`search_library`、`read_reference`、`ask_user_choices`、`update_learner_memory`、`create_plugin`、`update_plugin`、`list_plugins`。',
    '如需查阅本地导入的 PDF / Markdown / 网页参考资料，请调用 `read_reference(refName, mode="toc"|"search"|"chunk")` 或 `search_library(query)`。',
  ].join('\n');
}

function buildOfflineChatReply(params: {
  pluginName: string;
  tutorPersona: string;
  card: KnowledgeCard;
  compareCard: KnowledgeCard | null;
  req: AgentChatRequest;
  locale: AppLocale;
  referenceFilesCount: number;
  transcriptExcerpt: string | null;
}): string {
  const {
    pluginName,
    tutorPersona,
    card,
    compareCard,
    req,
    locale,
    referenceFilesCount,
    transcriptExcerpt,
  } = params;

  if (locale === 'en') {
    const lines: string[] = [
      `**[Standalone Offline Mode · ${tutorPersona}]** (${pluginName} / "${card.title}")`,
      '',
      'No BYOK API key is configured on this device yet, so I cannot call a live AI model right now.',
      '',
      `- **Active card takeaway**: ${card.summary}`,
      `- **Your question**: "${req.message.trim()}"`,
    ];
    if (compareCard) {
      lines.push(`- **Compare card**: "${compareCard.title}" — ${compareCard.summary}`);
    }
    if (req.inkContext && req.inkContext.strokeCount > 0) {
      lines.push(
        `- **Ink awareness ready**: detected ${req.inkContext.strokeCount} ink stroke(s) on this card.`,
      );
    }
    if (referenceFilesCount > 0) {
      lines.push(
        `- **Local references ready**: ${referenceFilesCount} imported file(s) are indexed locally for AI retrieval once an API key is added.`,
      );
    }
    lines.push('');
    lines.push('---');
    lines.push(
      'Open **Settings -> API Keys** and enter your own OpenAI, DeepSeek, Anthropic, Gemini, OpenAI-compatible, or Ollama endpoint to enable real-time streaming AI & local tools with zero server required.',
    );
    return lines.join('\n');
  }

  const lines: string[] = [
    `**【独立离线模式 · ${tutorPersona}】**（${pluginName} / 《${card.title}》）`,
    '',
    '当前设备尚未配置模型 API Key，暂未发起在线大模型推理；以下为你整理当前卡片上下文：',
    '',
    `- **卡片核心摘要**：${card.summary}`,
    `- **你的提问**：「${req.message.trim()}」`,
  ];
  if (compareCard) {
    lines.push(`- **对比卡片**：《${compareCard.title}》— ${compareCard.summary}`);
  }
  if (req.inkContext && req.inkContext.strokeCount > 0) {
    lines.push(
      `- **圈画感知已就绪**：已捕捉左侧 ${req.inkContext.strokeCount} 笔圈画标注，配置 API Key 后可直接围绕圈出区域精准讲解。`,
    );
  }
  if (req.videoTimestampSec !== undefined) {
    lines.push(
      `- **视频时间点**：\`${formatTimeLabel(req.videoTimestampSec)}\`${transcriptExcerpt ? '（已匹配前后字幕窗口）' : ''}。`,
    );
  }
  if (referenceFilesCount > 0) {
    lines.push(
      `- **本地参考资料已就绪**：检测到 ${referenceFilesCount} 份已导入资料，填入 API Key 后 AI 可直接检索并为你生成新卡与计划。`,
    );
  }
  lines.push('');
  lines.push('---');
  lines.push(
    '💡 打开右上角 **⚙ 设置 → 模型配置**，填写你自己的 DeepSeek / OpenAI / Anthropic / Gemini / 兼容中转或 Ollama 配置，即可 **无需服务器** 离线直连流式对话与本地工具编排！',
  );
  return lines.join('\n');
}

function buildOfflineOSReply(req: OSCommandRequest, pluginCount: number, locale: AppLocale): string {
  if (locale === 'en') {
    return [
      '**[Standalone OS Command Bar · Offline Mode]**',
      '',
      `Received your command: **"${req.message.trim()}"** (${pluginCount} local libraries available).`,
      '',
      'Open **Settings -> API Keys** and add your own API key to let the standalone OS agent create libraries, cards, interactive labs, plans, and stickies directly on this device.',
    ].join('\n');
  }
  return [
    '**【独立模式 OS 总控台 · 未配置 API Key】**',
    '',
    `已收到你的指令：「**${req.message.trim()}**」（本地共有 **${pluginCount}** 个知识库）。`,
    '',
    '💡 打开 **⚙ 设置 → 模型配置** 填入你自己的 API Key，即可在无服务器状态下直接让 AI 在本机新建知识库、Markdown/互动实验卡、学习计划与手账便签！',
  ].join('\n');
}

async function findCardAcrossHost(
  host: LocalAgentHost,
  activePluginId: string,
  targetCardId: string,
): Promise<KnowledgeCard | null> {
  const direct = await host.getCard(activePluginId, targetCardId);
  if (direct && !direct.deletedAt) return direct;
  const all = await host.listPlugins();
  for (const plugin of all) {
    const found = plugin.cards.find((c) => c.id === targetCardId && !c.deletedAt);
    if (found) return found;
  }
  return null;
}

/**
 * Runs a full streaming multi-step standalone Agent chat directly against a BYOK LLM
 * endpoint, emitting exact `AgentStreamHandlers` events consumed by `useOSStore.ts`.
 */
export async function runLocalAgentChat(
  host: LocalAgentHost,
  settings: AppSettings,
  req: AgentChatRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const emitTrace = (partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => {
    if (signal?.aborted) return;
    handlers.onTrace?.(makeTrace(partial));
  };
  const emitStatePatch = (patch: LocalStatePatch) => {
    if (signal?.aborted) return;
    handlers.onStatePatch?.(patch as unknown as Record<string, unknown>);
  };

  try {
    const plugin = await host.getPlugin(req.pluginId);
    if (!plugin) {
      handlers.onError?.({ message: `Plugin not found: ${req.pluginId}` });
      return;
    }
    const card = await host.getCard(req.pluginId, req.cardId);
    if (!card) {
      handlers.onError?.({ message: `Card not found: ${req.cardId}` });
      return;
    }

    const effectiveLocale: AppLocale =
      req.locale ?? (await host.getLocale?.()) ?? 'zh-CN';
    const activeSkill: LearningSkillDefinition | null =
      req.skillCommand && host.resolveSkill
        ? await host.resolveSkill(req.skillCommand, effectiveLocale)
        : null;
    const effectiveMode: AgentChatRequest['mode'] = activeSkill?.preferredMode ?? req.mode;

    const compareCard = req.compareCardId
      ? await findCardAcrossHost(host, req.pluginId, req.compareCardId)
      : null;

    const mentionedStickies: StickyNote[] =
      req.mentionedStickyIds && req.mentionedStickyIds.length > 0
        ? (await host.listStickies()).filter((s) => req.mentionedStickyIds!.includes(s.id))
        : [];

    const chatScopeId = await resolveLocalChatScopeId(
      plugin,
      req.cardId,
      req.chatScopeId,
      host,
    );
    const isCrossCardScope = chatScopeId !== req.cardId;
    const activeChatSessionId = host.getActiveChatSessionId
      ? (await host.getActiveChatSessionId(chatScopeId)) ?? undefined
      : undefined;
    const pinnedSiblingCard =
      isCrossCardScope && chatScopeId !== `plugin-${req.pluginId}`
        ? plugin.cards.find((c) => c.id === chatScopeId) ?? null
        : null;
    const originChatLabel = pinnedSiblingCard
      ? pinnedSiblingCard.title
      : isCrossCardScope
        ? plugin.shortName || plugin.name
        : card.title;

    const priorHistory = await host.getChatMessages(chatScopeId);
    const userMessage: ChatMessage = {
      id: makeMessageId('user'),
      role: 'user',
      content: req.message,
      timestamp: new Date().toISOString(),
      ...(compareCard ? { comparedCardTitle: compareCard.title } : {}),
      ...(isCrossCardScope ? { cardId: card.id, cardTitle: card.title } : {}),
    };
    const historyWithUser = [...priorHistory, userMessage];
    await host.saveChatMessages(chatScopeId, historyWithUser);

    const allPluginRefs = await host.listReferences(req.pluginId);
    const enabledRefFilter =
      req.enabledRefNames !== undefined ? new Set(req.enabledRefNames) : null;
    const enabledRefs = allPluginRefs.filter((r) =>
      enabledRefFilter !== null ? enabledRefFilter.has(r.name) : r.enabled !== false,
    );
    const enabledRefNames = enabledRefs.map((r) => r.name);
    const effectiveStrictGrounding =
      req.strictGrounding ?? Boolean(settings.strictSourceGrounding);

    const requestedRole = effectiveMode === 'reasoner' ? 'reasoner' : 'primary';
    let endpoint = resolveDirectEndpoint(settings, requestedRole, { sessionId: chatScopeId });
    if (!endpoint && requestedRole === 'reasoner') {
      endpoint = resolveDirectEndpoint(settings, 'primary', { sessionId: chatScopeId });
    }
    const offlineMode = endpoint === null;
    const modelUsed = endpoint
      ? `${endpoint.provider}/${endpoint.model}`
      : 'standalone-offline';

    const fallbackAnnotationDoc =
      !req.inkContext || req.inkContext.strokeCount === 0
        ? await host.getAnnotationDoc(`card:${card.id}`)
        : null;
    const fallbackAnnotationDocs =
      (!req.inkContext || req.inkContext.strokeCount === 0) &&
      card.renderKind === 'pdf-reader' &&
      host.listAnnotationDocsByPrefix
        ? await host.listAnnotationDocsByPrefix(`pdf:${card.id}:`)
        : null;

    emitTrace({
      type: 'loop_start',
      summary: offlineMode
        ? `启动本地独立 Agent（未配置 API Key · ${effectiveMode}）— 卡片「${card.title}」`
        : `启动本地 Direct BYOK Agent（${modelUsed} · ${effectiveMode} · maxRounds=${LOCAL_AGENT_MAX_ROUNDS}）— 卡片「${card.title}」`,
      detail: {
        pluginId: req.pluginId,
        cardId: req.cardId,
        chatScopeId,
        mode: effectiveMode,
        modelUsed,
        offlineMode,
        standalone: true,
        referenceFilesCount: enabledRefs.length,
        hasInkContext: Boolean(
          (req.inkContext && req.inkContext.strokeCount > 0) ||
            (fallbackAnnotationDoc && fallbackAnnotationDoc.strokes.length > 0),
        ),
        hasFrame: Boolean(req.frameDataUrl),
      },
    });

    // Vision Bridge or native multimodal vision
    let visionDescription: string | null = null;
    let useNativePrimaryVision = false;
    if (req.frameDataUrl && !signal?.aborted) {
      const visionEndpoint = resolveDirectEndpoint(settings, 'vision', {
        sessionId: chatScopeId,
      });
      if (visionEndpoint) {
        visionDescription = await describeFrameWithDirectVision(
          settings,
          req.frameDataUrl,
          req.message,
          chatScopeId,
          signal,
        );
        emitTrace({
          type: 'vision_bridge',
          summary: visionDescription
            ? `Vision Bridge 已提取画面关键信息（${visionDescription.length} 字）`
            : 'Vision Slot 未返回画面摘要，已回退至文本上下文',
          detail: {
            nativePrimaryVision: false,
            extracted: Boolean(visionDescription),
          },
        });
      } else if (!offlineMode && endpoint && doesDirectPrimarySupportVision(settings)) {
        useNativePrimaryVision = true;
        emitTrace({
          type: 'vision_bridge',
          summary: `主模型 (${endpoint.model}) 原生支持看图，已将截图直接注入多模态上下文`,
          detail: {
            nativePrimaryVision: true,
            modelUsed,
            extracted: true,
          },
        });
      } else {
        emitTrace({
          type: 'vision_bridge',
          summary: '收到截图，当前主模型未开启原生看图且 Vision Slot 未配置，已回退文本上下文',
          detail: { nativePrimaryVision: false, extracted: false },
        });
      }
    }

    const learnerMemoryDoc = await host.getLearnerMemory();
    const systemPrefix =
      buildStableSystemPrefix(plugin) + buildStandaloneToolsAddendum(effectiveLocale);
    const transcriptExcerpt = extractVideoTranscriptWindow(card, req.videoTimestampSec, 120);

    const cardBlock = buildCardContextBlock({
      card,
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
      referenceFiles: enabledRefs.map(toReferenceContextItem),
      strictGrounding: effectiveStrictGrounding,
      activeSkill,
      mentionedRefNames: req.mentionedRefNames,
      mentionedStickies,
      interruptedPreviousText: req.interruptedPreviousText,
      learnerMemory: learnerMemoryDoc.content,
      tutorStyle: req.tutorStyle,
    });

    // Inject compact inline snippets for explicitly @-mentioned local references so standalone models get instant grounding
    let mentionedSnippetBlock = '';
    if (req.mentionedRefNames && req.mentionedRefNames.length > 0) {
      const snippetLines: string[] = [];
      for (const refName of req.mentionedRefNames.slice(0, 3)) {
        const matched = enabledRefs.find((r) => r.name === refName || r.filename === refName);
        if (matched && matched.extractedText.trim()) {
          snippetLines.push(
            `### ${matched.name}\n${matched.extractedText.trim().slice(0, 1400)}`,
          );
        }
      }
      if (snippetLines.length > 0) {
        mentionedSnippetBlock = `## @提及参考资料摘录（Local Reference Preview）\n${snippetLines.join('\n\n')}`;
      }
    }

    const compareBlock = buildCompareContextBlock(compareCard);

    const systemTokens = estimateTokens(systemPrefix);
    const cardTokens = estimateTokens(cardBlock) + estimateTokens(mentionedSnippetBlock);
    const compareTokens = estimateTokens(compareBlock);
    const userMsgTokens = estimateTokens(req.message);
    const maxTokens = Math.max(512, settings.maxContextTokens || 64_000);
    const thresholdPct = Math.max(10, Math.min(99, settings.compactionThresholdPct || 75));

    const formatHistoryTurn = (msg: ChatMessage): string => {
      if (msg.role === 'user' && msg.cardTitle && msg.cardTitle !== card.title) {
        return `[卡片: ${msg.cardTitle}] ${msg.content}`;
      }
      return msg.content;
    };

    const computeHistoryTokens = (msgs: ChatMessage[], extraSummary?: string | null): number => {
      let sum = userMsgTokens;
      if (extraSummary) sum += estimateTokens(extraSummary);
      for (const m of msgs) {
        sum += estimateTokens(formatHistoryTurn(m)) + 4;
      }
      return sum;
    };

    const initialHistoryTokens = computeHistoryTokens(priorHistory);
    const initialTotalTokens = systemTokens + cardTokens + compareTokens + initialHistoryTokens;
    const initialUsagePct = Number(((initialTotalTokens / maxTokens) * 100).toFixed(1));

    let effectiveHistory = priorHistory;
    let compactionSummary: string | null = null;
    let compacted = false;

    if (initialUsagePct >= thresholdPct && priorHistory.length > COMPACTION_MIN_HISTORY) {
      const splitIdx = Math.max(1, priorHistory.length - KEEP_RECENT_MESSAGES);
      const olderMessages = priorHistory.slice(0, splitIdx);
      const recentMessages = priorHistory.slice(splitIdx);

      const primaryForCompact =
        !offlineMode && !signal?.aborted ? resolveDirectEndpoint(settings, 'primary') : null;
      const compactedResult = await compactHistoryMessages(olderMessages, {
        locale: effectiveLocale,
        summarizer: primaryForCompact
          ? async ({ system, prompt }) => {
              const res = await generateDirectChatCompletion({
                settings,
                endpoint: primaryForCompact,
                system,
                messages: [{ role: 'user', content: prompt }],
                maxTokens: 380,
                signal,
                timeoutMs: 12_000,
              });
              return res.text;
            }
          : null,
      });

      compactionSummary = compactedResult.summary;
      effectiveHistory = recentMessages;
      compacted = true;

      const afterHistoryTokens = computeHistoryTokens(effectiveHistory, compactionSummary);
      const afterTotalTokens = systemTokens + cardTokens + compareTokens + afterHistoryTokens;
      const afterUsagePct = Number(((afterTotalTokens / maxTokens) * 100).toFixed(1));

      emitTrace({
        type: 'compaction',
        summary: `自动上下文压缩（${compactedResult.strategy === 'llm' ? 'LLM 摘要' : '确定性抽取'}）：折叠 ${olderMessages.length} 条历史，占用 ${initialUsagePct}% → ${afterUsagePct}%`,
        detail: {
          strategy: compactedResult.strategy,
          foldedMessages: olderMessages.length,
          keptMessages: recentMessages.length,
          beforeUsagePct: initialUsagePct,
          afterUsagePct,
        },
      });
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
      cachePrefixStable: systemPrefix.length > 0,
    };

    emitTrace({
      type: 'context_built',
      summary: `上下文组装完成：${budget.totalTokens} / ${budget.maxTokens} tokens (${budget.usagePct}%)`,
      detail: { ...budget },
    });
    if (!signal?.aborted) {
      handlers.onBudget?.(budget);
    }

    let fullText = '';
    let aborted = Boolean(signal?.aborted);
    let latestChoicePrompt: ChatChoicePrompt | null = null;
    let roundsExecuted = 0;

    if (!aborted) {
      if (offlineMode || !endpoint) {
        const offlineText = buildOfflineChatReply({
          pluginName: plugin.name,
          tutorPersona: plugin.tutorPersona,
          card,
          compareCard,
          req,
          locale: effectiveLocale,
          referenceFilesCount: enabledRefs.length,
          transcriptExcerpt,
        });
        for (const chunk of splitForStreaming(offlineText, 40)) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          fullText += chunk;
          handlers.onTextDelta?.(chunk);
        }
      } else {
        const loopMessages: DirectChatMessage[] = [];
        const contextHeader = [cardBlock, mentionedSnippetBlock, compareBlock, compactionSummary]
          .filter(Boolean)
          .join('\n\n');

        if (contextHeader) {
          loopMessages.push({
            role: 'user',
            content: `[学习工作台上下文注入]\n\n${contextHeader}`,
          });
          loopMessages.push({
            role: 'assistant',
            content: '已载入当前知识卡片、标注与学习上下文，请直接提问。',
          });
        }

        for (const msg of effectiveHistory) {
          loopMessages.push({
            role: msg.role,
            content: formatHistoryTurn(msg),
          });
        }

        if (useNativePrimaryVision && req.frameDataUrl) {
          loopMessages.push({
            role: 'user',
            content: [
              { type: 'text', text: req.message },
              { type: 'image', dataUrl: req.frameDataUrl },
            ],
          });
        } else {
          loopMessages.push({
            role: 'user',
            content: req.message,
          });
        }

        const tools = getLocalToolDefinitions({ includePluginManagement: true });

        for (let round = 0; round < LOCAL_AGENT_MAX_ROUNDS; round += 1) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          roundsExecuted += 1;

          const roundPrefix = round > 0 && fullText.trim() ? '\n\n' : '';
          let roundPrefixEmitted = false;

          const result = await streamDirectChatCompletion({
            settings,
            endpoint,
            sessionId: chatScopeId,
            system: systemPrefix,
            messages: loopMessages,
            tools,
            reasoningEffort: req.reasoningEffort,
            signal,
            callbacks: {
              onReasoningDelta: (delta) => {
                if (!signal?.aborted) handlers.onReasoningDelta?.(delta);
              },
              onTextDelta: (delta) => {
                if (signal?.aborted) return;
                if (roundPrefix && !roundPrefixEmitted) {
                  roundPrefixEmitted = true;
                  fullText += roundPrefix;
                  handlers.onTextDelta?.(roundPrefix);
                }
                fullText += delta;
                handlers.onTextDelta?.(delta);
              },
              onToolCallStart: ({ id, name }) => {
                emitTrace({
                  type: 'tool_call',
                  summary:
                    effectiveLocale === 'en'
                      ? `Preparing tool ${name}...`
                      : `正在准备工具 ${name}...`,
                  detail: {
                    tool: name,
                    toolCallId: id,
                    phase: 'drafting',
                  },
                });
              },
            },
          });

          if (result.aborted || signal?.aborted) {
            aborted = true;
            break;
          }

          if (result.toolCalls.length === 0) {
            break;
          }

          loopMessages.push({
            role: 'assistant',
            content: result.text,
            toolCalls: result.toolCalls,
          });

          for (const tc of result.toolCalls) {
            if (signal?.aborted) {
              aborted = true;
              break;
            }
            emitTrace({
              type: 'tool_call',
              summary:
                effectiveLocale === 'en' ? `Running tool ${tc.name}` : `正在执行工具 ${tc.name}`,
              detail: {
                tool: tc.name,
                toolCallId: tc.id,
                phase: 'running',
                args: tc.arguments,
              },
            });

            let toolResult: Record<string, unknown>;
            try {
              toolResult = await executeLocalTool(tc.name, tc.arguments, {
                host,
                pluginId: req.pluginId,
                cardId: req.cardId,
                chatScopeId,
                chatSessionId: activeChatSessionId,
                originChatLabel,
                enabledRefNames,
                locale: effectiveLocale,
                onChoicePrompt: (prompt) => {
                  latestChoicePrompt = prompt;
                },
                emitTrace,
                emitStatePatch,
              });
            } catch (toolErr) {
              const errMsg = toolErr instanceof Error ? toolErr.message : String(toolErr);
              toolResult = { ok: false, error: errMsg };
            }

            const ok = toolResult.ok !== false;
            emitTrace({
              type: 'tool_result',
              summary: ok
                ? effectiveLocale === 'en'
                  ? `Tool ${tc.name} completed`
                  : `工具 ${tc.name} 执行完成`
                : effectiveLocale === 'en'
                  ? `Tool ${tc.name} failed: ${String(toolResult.error ?? '')}`
                  : `工具 ${tc.name} 失败：${String(toolResult.error ?? '')}`,
              detail: {
                tool: tc.name,
                toolCallId: tc.id,
                ok,
                ...(typeof toolResult.error === 'string' ? { error: toolResult.error } : {}),
              },
            });

            loopMessages.push({
              role: 'tool',
              toolCallId: tc.id,
              toolName: tc.name,
              content: JSON.stringify(toolResult),
            });
          }
        }

        if (!aborted && !fullText.trim()) {
          fullText =
            effectiveLocale === 'en'
              ? 'Finished running local tools and updated your workspace!'
              : '已完成本地工具调用与工作区同步，请查看左侧卡片或清单的更新！';
          handlers.onTextDelta?.(fullText);
        }
      }
    }

    const interruptMarker = effectiveLocale === 'en' ? '> *[Interrupted by you]*' : '> *[已由你打断]*';
    const persistedContent = aborted
      ? fullText.trim()
        ? `${fullText}\n\n${interruptMarker}`
        : interruptMarker
      : fullText;

    const assistantMessage: ChatMessage = {
      id: makeMessageId('assistant'),
      role: 'assistant',
      content: persistedContent,
      timestamp: new Date().toISOString(),
      ...(compareCard ? { comparedCardTitle: compareCard.title } : {}),
      ...(isCrossCardScope ? { cardId: card.id, cardTitle: card.title } : {}),
      ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
      modelUsed,
    };

    await host.saveChatMessages(chatScopeId, [...historyWithUser, assistantMessage]);

    emitTrace({
      type: 'llm_done',
      summary: aborted
        ? `本地回答已中断（${modelUsed} · ${Date.now() - startedAt}ms）`
        : `本地回答完成（${modelUsed} · ${fullText.length} 字 · ${Date.now() - startedAt}ms）`,
      detail: {
        modelUsed,
        offlineMode,
        aborted,
        roundsExecuted,
        durationMs: Date.now() - startedAt,
      },
    });

    if (!signal?.aborted) {
      handlers.onDone?.({
        message: assistantMessage,
        budget,
        offlineMode,
        modelUsed,
        ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
      });
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    const message = err instanceof Error ? err.message : String(err);
    emitTrace({
      type: 'error',
      summary: `本地 Direct LLM 执行出错：${message}`,
      detail: { error: message },
    });
    handlers.onError?.({ message, raw: err });
  }
}

/**
 * Standalone Home OS Command Bar (`Ctrl+K`) AI loop capable of creating/updating
 * local libraries, cards, interactive labs, study plans, and sticky portal links.
 */
export async function runLocalOSCommand(
  host: LocalAgentHost,
  settings: AppSettings,
  req: OSCommandRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const emitTrace = (partial: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => {
    if (signal?.aborted) return;
    handlers.onTrace?.(makeTrace(partial));
  };
  const emitStatePatch = (patch: LocalStatePatch) => {
    if (signal?.aborted) return;
    handlers.onStatePatch?.(patch as unknown as Record<string, unknown>);
  };

  try {
    const effectiveLocale: AppLocale =
      req.locale ?? (await host.getLocale?.()) ?? 'zh-CN';
    const activeSkill: LearningSkillDefinition | null =
      req.skillCommand && host.resolveSkill
        ? await host.resolveSkill(req.skillCommand, effectiveLocale)
        : null;
    const wantReasoner = req.mode === 'reasoner' || activeSkill?.preferredMode === 'reasoner';
    const sessionId = req.stickyId || req.pluginId || 'os-home';
    const osScopeId = 'os-home';
    const activeOsSessionId = host.getActiveChatSessionId
      ? (await host.getActiveChatSessionId(osScopeId)) ?? undefined
      : undefined;
    const osOriginLabel = effectiveLocale === 'en' ? 'OS Command Bar' : 'AI 指令台';

    const priorHistory = (await host.getChatMessages(osScopeId))
      .filter((m) => typeof m.content === 'string' && m.content.trim().length > 0);
    const userMessage: ChatMessage = {
      id: makeMessageId('user'),
      role: 'user',
      content: req.message,
      timestamp: new Date().toISOString(),
    };
    const historyWithUser = [...priorHistory, userMessage];
    await host.saveChatMessages(osScopeId, historyWithUser);

    const [plugins, plans, stickies, learnerMemory] = await Promise.all([
      host.listPlugins(),
      host.listPlans(),
      host.listStickies(),
      host.getLearnerMemory(),
    ]);

    const sourceSticky = req.stickyId
      ? stickies.find((s) => s.id === req.stickyId) ?? null
      : null;

    let endpoint = wantReasoner
      ? resolveDirectEndpoint(settings, 'reasoner', { sessionId })
      : resolveDirectEndpoint(settings, 'primary', { sessionId });
    if (!endpoint && wantReasoner) {
      endpoint = resolveDirectEndpoint(settings, 'primary', { sessionId });
    }
    const offlineMode = endpoint === null;
    const modelUsed = endpoint
      ? `${endpoint.provider}/${endpoint.model}`
      : 'standalone-offline';

    const systemPrefix = [
      '你是 圈圈划划 (MarkLoop) 的本地独立 **OS 自由总控 Harness Agent**。',
      '你可以自由调用本地工具来新建/演进知识库 (`create_plugin`/`update_plugin`/`list_plugins`)、创建或热修 Markdown/互动实验卡 (`create_card`/`update_card`/`patch_card_html`/`read_card`)、编排学习计划 (`create_plan`/`update_plan`)、管理手账便签 (`create_sticky`/`update_sticky`)、跨库检索 (`search_library(pluginId: "*")`)、阅读导入资料 (`read_reference`)、维护学习者记忆 (`update_learner_memory`) 或弹出选项卡片 (`ask_user_choices`)。',
      '若本次指令关联了源便签 (`stickyId`)，落地新插件或卡片后请务必调用 `update_sticky({ id: stickyId, pluginId, cardId })` 为其绑定直达传送门！',
      '回答简洁清晰，按手账风格汇报创建/更新的资产。',
    ].join('\n');

    const snapshotParts: string[] = [];
    if (effectiveLocale === 'en') {
      snapshotParts.push(
        '[Response Language] Workspace UI is English. Reply concisely in clear English unless the user writes in another language.',
      );
    }
    if (activeSkill?.promptTemplate.trim()) {
      snapshotParts.push(
        `[Active Skill ${activeSkill.command} · ${activeSkill.name}]\n${activeSkill.promptTemplate.trim()}`,
      );
    }
    const pluginLines = plugins.map((p) => {
      const activeCards = p.cards.filter((c) => !c.deletedAt);
      const preview = activeCards
        .slice(0, 5)
        .map((c) => `${c.id}「${c.title}」(${c.renderKind})`)
        .join('、');
      return `- [${p.id}] **${p.name}** (${p.shortName}) · ${activeCards.length} 卡${preview ? `：${preview}` : ''}`;
    });
    snapshotParts.push(`## 本地知识库列表\n${pluginLines.join('\n') || '（暂无知识库）'}`);

    const planLines = plans
      .slice(0, 12)
      .map((p) => `- [${p.id}] ${p.done ? '[x]' : '[ ]'} ${p.text} (${p.estimatedMinutes}m)`);
    snapshotParts.push(`## 今日计划清单（共 ${plans.length} 条）\n${planLines.join('\n') || '（暂无）'}`);

    const stickyLines = stickies
      .slice(0, 12)
      .map(
        (s) =>
          `- [${s.id}] ${s.pinned ? '[置顶] ' : ''}**${s.title}**：${s.text.replace(/\s+/g, ' ').slice(0, 80)}`,
      );
    snapshotParts.push(`## 手账便签墙（共 ${stickies.length} 条）\n${stickyLines.join('\n') || '（暂无）'}`);

    if (sourceSticky) {
      snapshotParts.push(
        [
          '## 本次触发源便签（Sticky-to-AI）',
          `- stickyId: \`${sourceSticky.id}\``,
          `- 标题: **${sourceSticky.title}**`,
          `- 正文:\n${sourceSticky.text}`,
        ].join('\n'),
      );
    }
    if (req.interruptedPreviousText?.trim()) {
      snapshotParts.push(
        `[用户中途打断了你刚才的回答，请立刻顺着最新插话调整]\n${req.interruptedPreviousText.trim().slice(-800)}`,
      );
    }
    if (learnerMemory.content.trim()) {
      snapshotParts.push(
        `## 长期学习者记忆摘录\n${learnerMemory.content.trim().slice(0, 1400)}`,
      );
    }
    const voiceDirective = buildTutorVoiceDirective(req.tutorStyle, effectiveLocale);
    if (voiceDirective) snapshotParts.push(voiceDirective);

    const snapshot = snapshotParts.join('\n\n');
    const systemTokens = estimateTokens(systemPrefix);
    const cardTokens = estimateTokens(snapshot);
    const recentHistory = priorHistory.slice(-6);
    const historyTokens =
      estimateTokens(req.message) +
      recentHistory.reduce((acc, m) => acc + estimateTokens(m.content) + 4, 0);
    const maxTokens = Math.max(512, settings.maxContextTokens || 64_000);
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

    emitTrace({
      type: 'loop_start',
      summary: offlineMode
        ? '启动本地独立 OS Command Bar（未配置 API Key）'
        : `启动本地独立 OS Command Bar（${modelUsed} · maxRounds=${LOCAL_AGENT_MAX_ROUNDS}）`,
      detail: { scope: 'os', modelUsed, offlineMode, standalone: true },
    });
    if (!signal?.aborted) {
      handlers.onBudget?.(budget);
    }

    let fullText = '';
    let aborted = Boolean(signal?.aborted);
    let latestChoicePrompt: ChatChoicePrompt | null = null;

    if (!aborted) {
      if (offlineMode || !endpoint) {
        const offlineReply = buildOfflineOSReply(req, plugins.length, effectiveLocale);
        for (const chunk of splitForStreaming(offlineReply, 40)) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          fullText += chunk;
          handlers.onTextDelta?.(chunk);
        }
      } else {
        const loopMessages: DirectChatMessage[] = [
          {
            role: 'user',
            content: `[圈圈划划 (MarkLoop) 本地工作区快照]\n\n${snapshot}`,
          },
          {
            role: 'assistant',
            content: '已读取本地完整工作区状态，随时为你创建插件、卡片、计划与便签。',
          },
          ...recentHistory.map<DirectChatMessage>((m) => ({
            role: m.role,
            content: m.content,
          })),
          {
            role: 'user',
            content: req.message,
          },
        ];

        const tools = getLocalToolDefinitions({ includePluginManagement: true });

        for (let round = 0; round < LOCAL_AGENT_MAX_ROUNDS; round += 1) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          const roundPrefix = round > 0 && fullText.trim() ? '\n\n' : '';
          let roundPrefixEmitted = false;

          const result = await streamDirectChatCompletion({
            settings,
            endpoint,
            sessionId,
            system: systemPrefix,
            messages: loopMessages,
            tools,
            reasoningEffort: req.reasoningEffort,
            signal,
            callbacks: {
              onReasoningDelta: (delta) => {
                if (!signal?.aborted) handlers.onReasoningDelta?.(delta);
              },
              onTextDelta: (delta) => {
                if (signal?.aborted) return;
                if (roundPrefix && !roundPrefixEmitted) {
                  roundPrefixEmitted = true;
                  fullText += roundPrefix;
                  handlers.onTextDelta?.(roundPrefix);
                }
                fullText += delta;
                handlers.onTextDelta?.(delta);
              },
              onToolCallStart: ({ id, name }) => {
                emitTrace({
                  type: 'tool_call',
                  summary:
                    effectiveLocale === 'en'
                      ? `Preparing tool ${name}...`
                      : `正在准备工具 ${name}...`,
                  detail: { tool: name, toolCallId: id, phase: 'drafting' },
                });
              },
            },
          });

          if (result.aborted || signal?.aborted) {
            aborted = true;
            break;
          }
          if (result.toolCalls.length === 0) break;

          loopMessages.push({
            role: 'assistant',
            content: result.text,
            toolCalls: result.toolCalls,
          });

          for (const tc of result.toolCalls) {
            if (signal?.aborted) {
              aborted = true;
              break;
            }
            emitTrace({
              type: 'tool_call',
              summary:
                effectiveLocale === 'en' ? `Running tool ${tc.name}` : `正在执行工具 ${tc.name}`,
              detail: { tool: tc.name, toolCallId: tc.id, phase: 'running', args: tc.arguments },
            });

            let toolResult: Record<string, unknown>;
            try {
              toolResult = await executeLocalTool(tc.name, tc.arguments, {
                host,
                pluginId: req.pluginId,
                cardId: req.cardId,
                chatScopeId: osScopeId,
                chatSessionId: activeOsSessionId,
                originChatLabel: osOriginLabel,
                locale: effectiveLocale,
                onChoicePrompt: (prompt) => {
                  latestChoicePrompt = prompt;
                },
                emitTrace,
                emitStatePatch,
              });
            } catch (toolErr) {
              toolResult = {
                ok: false,
                error: toolErr instanceof Error ? toolErr.message : String(toolErr),
              };
            }

            const ok = toolResult.ok !== false;
            emitTrace({
              type: 'tool_result',
              summary: ok
                ? effectiveLocale === 'en'
                  ? `Tool ${tc.name} completed`
                  : `工具 ${tc.name} 执行完成`
                : effectiveLocale === 'en'
                  ? `Tool ${tc.name} failed`
                  : `工具 ${tc.name} 失败`,
              detail: {
                tool: tc.name,
                toolCallId: tc.id,
                ok,
                ...(typeof toolResult.error === 'string' ? { error: toolResult.error } : {}),
              },
            });

            loopMessages.push({
              role: 'tool',
              toolCallId: tc.id,
              toolName: tc.name,
              content: JSON.stringify(toolResult),
            });
          }
        }

        if (!aborted && !fullText.trim()) {
          fullText =
            effectiveLocale === 'en'
              ? 'Finished OS workspace updates! Check your libraries, cards, plans, or stickies.'
              : '已完成本地 OS 工具编排，请查看首页知识库、卡片、计划清单或便签的更新！';
          handlers.onTextDelta?.(fullText);
        }
      }
    }

    const interruptMarker = effectiveLocale === 'en' ? '> *[Interrupted by you]*' : '> *[已由你打断]*';
    const persistedContent = aborted
      ? fullText.trim()
        ? `${fullText}\n\n${interruptMarker}`
        : interruptMarker
      : fullText;

    const assistantMessage: ChatMessage = {
      id: makeMessageId('assistant'),
      role: 'assistant',
      content: persistedContent,
      timestamp: new Date().toISOString(),
      ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
      modelUsed,
    };

    await host.saveChatMessages(osScopeId, [...historyWithUser, assistantMessage]);

    emitTrace({
      type: 'llm_done',
      summary: `本地 OS Harness 执行完成（${modelUsed} · ${Date.now() - startedAt}ms）`,
      detail: { scope: 'os', modelUsed, offlineMode, aborted, durationMs: Date.now() - startedAt },
    });

    if (!signal?.aborted) {
      handlers.onDone?.({
        message: assistantMessage,
        reply: persistedContent,
        budget,
        offlineMode,
        modelUsed,
        ...(latestChoicePrompt ? { choicePrompt: latestChoicePrompt } : {}),
      });
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    const message = err instanceof Error ? err.message : String(err);
    emitTrace({
      type: 'error',
      summary: `本地 OS Harness 出错：${message}`,
      detail: { error: message },
    });
    handlers.onError?.({ message, raw: err });
  }
}

// ---------------------------------------------------------------------------
// Forge Local Plugin & Extract Cards from Local References
// ---------------------------------------------------------------------------

function extractJsonBlock(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

function deriveTopicFromFilename(filename: string): string {
  const base = filename
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return base || '我的知识库';
}

function inferIconAndAccent(
  topic: string,
  explicitIcon?: PluginIconKind,
): { icon: PluginIconKind; accent: AccentToken } {
  const lower = topic.toLowerCase();
  if (explicitIcon && VALID_ICONS.has(explicitIcon)) {
    return { icon: explicitIcon, accent: 'sky' };
  }
  if (/algo|leetcode|数据结构|算法|rust|python|typescript|代码/.test(lower)) {
    return { icon: 'algo', accent: 'sky' };
  }
  if (/finance|经济|金融|财报|投资|quant/.test(lower)) {
    return { icon: 'finance', accent: 'cream' };
  }
  if (/english|英语|日语|外语|ielts|toefl/.test(lower)) {
    return { icon: 'english', accent: 'mint' };
  }
  if (/video|网课|视频|讲座|course/.test(lower)) {
    return { icon: 'video', accent: 'coral' };
  }
  if (/agent|ai|llm|机器学习|深度学习|harness/.test(lower)) {
    return { icon: 'harness', accent: 'lilac' };
  }
  return { icon: 'book', accent: 'paper' };
}

interface NormalizedForgedCardSpec {
  title: string;
  tag: string;
  bentoSpan: BentoSpan;
  accent: AccentToken;
  estimatedMinutes: number;
  summary: string;
  renderKind: CardRenderKind;
  content: string;
}

interface NormalizedForgedPlanSpec {
  text: string;
  estimatedMinutes: number;
  cardIndex?: number;
}

interface NormalizedForgedPluginSpec {
  name: string;
  shortName: string;
  tagline: string;
  icon: PluginIconKind;
  accent: AccentToken;
  tutorPersona: string;
  systemPrompt: string;
  cards: NormalizedForgedCardSpec[];
  plans: NormalizedForgedPlanSpec[];
}

function extractFocusedRefDigest(
  ref: LocalReferenceRecord,
  focusPrompt: string,
  maxChars: number,
): string {
  const text = (ref.extractedText || '').trim();
  if (!text) return '';
  if (text.length <= maxChars) return text;

  const keywords = focusPrompt
    .toLowerCase()
    .split(/[\s,，。；;、]+/)
    .map((k) => k.trim())
    .filter((k) => k.length >= 2);

  const headSize = Math.floor(maxChars * 0.45);
  const head = text.slice(0, headSize);
  let remaining = maxChars - head.length;
  const snippets: string[] = [head];

  if (keywords.length > 0 && remaining > 300) {
    const lower = text.toLowerCase();
    for (const kw of keywords.slice(0, 4)) {
      if (remaining <= 200) break;
      const idx = lower.indexOf(kw, headSize);
      if (idx !== -1) {
        const start = Math.max(headSize, idx - 120);
        const end = Math.min(text.length, idx + Math.min(remaining, 700));
        snippets.push(`...\n${text.slice(start, end).trim()}`);
        remaining -= end - start;
      }
    }
  }

  return snippets.join('\n\n').slice(0, maxChars);
}

function normalizeCardSpecs(
  rawCards: unknown,
  fallbackAccent: AccentToken,
  maxCards: number,
): NormalizedForgedCardSpec[] {
  if (!Array.isArray(rawCards)) return [];
  const accents: AccentToken[] = ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'];
  const spans: BentoSpan[] = ['feature', 'wide', 'square', 'tall'];
  const out: NormalizedForgedCardSpec[] = [];

  for (let i = 0; i < rawCards.length && out.length < maxCards; i += 1) {
    const item = rawCards[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const content = typeof obj.content === 'string' ? obj.content.trim() : '';
    if (!title || !content) continue;

    let renderKind: CardRenderKind =
      obj.renderKind === 'interactive-html' || obj.renderKind === 'quiz'
        ? obj.renderKind
        : 'markdown';

    if (renderKind === 'interactive-html') {
      const check = validateInteractiveHtmlLocal(content);
      if (!check.ok) {
        renderKind = 'markdown';
      }
    }

    const accentRaw = typeof obj.accent === 'string' ? (obj.accent.trim() as AccentToken) : fallbackAccent;
    const spanRaw = typeof obj.bentoSpan === 'string' ? (obj.bentoSpan.trim() as BentoSpan) : spans[i % spans.length];
    const estRaw = typeof obj.estimatedMinutes === 'number' ? obj.estimatedMinutes : 6;

    out.push({
      title: title.slice(0, 80),
      tag: typeof obj.tag === 'string' && obj.tag.trim() ? obj.tag.trim().slice(0, 24) : '核心卡',
      bentoSpan: VALID_BENTO_SPANS.has(spanRaw) ? spanRaw : spans[i % spans.length],
      accent: VALID_ACCENTS.has(accentRaw) ? accentRaw : accents[i % accents.length],
      estimatedMinutes: Math.max(2, Math.min(45, Math.round(estRaw))),
      summary:
        typeof obj.summary === 'string' && obj.summary.trim()
          ? obj.summary.trim().slice(0, 180)
          : title,
      renderKind,
      content,
    });
  }
  return out;
}

function normalizePlanSpecs(rawPlans: unknown): NormalizedForgedPlanSpec[] {
  if (!Array.isArray(rawPlans)) return [];
  const out: NormalizedForgedPlanSpec[] = [];
  for (const item of rawPlans) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) continue;
    const est = typeof obj.estimatedMinutes === 'number' ? obj.estimatedMinutes : 15;
    const cardIndex =
      typeof obj.cardIndex === 'number' && Number.isInteger(obj.cardIndex) && obj.cardIndex >= 0
        ? obj.cardIndex
        : undefined;
    out.push({
      text: text.slice(0, 160),
      estimatedMinutes: Math.max(5, Math.min(120, Math.round(est))),
      ...(cardIndex !== undefined ? { cardIndex } : {}),
    });
    if (out.length >= 4) break;
  }
  return out;
}

function buildOfflineForgedSpec(
  topic: string,
  req: ForgePluginRequest,
  refs: LocalReferenceRecord[],
  locale: AppLocale,
): NormalizedForgedPluginSpec {
  const { icon, accent } = inferIconAndAccent(topic, req.icon);
  const shortName =
    locale === 'en'
      ? topic.slice(0, 12).trim()
      : topic.slice(0, 6).trim();
  const goal =
    req.goal?.trim() ||
    (locale === 'en'
      ? `Master core concepts and hands-on intuition for ${topic}`
      : `系统掌握「${topic}」的核心概念、实战模型与高频易错点`);

  const cards: NormalizedForgedCardSpec[] = [];

  if (refs.length > 0) {
    const refBullets = refs
      .slice(0, 8)
      .map((r) => `- \`${r.name}\`${r.pageCount ? ` (${r.pageCount} pages)` : ''}`)
      .join('\n');

    cards.push({
      title: locale === 'en' ? `${topic} · Source Map` : `${topic} · 资料总览地图`,
      tag: locale === 'en' ? 'Overview' : '总览',
      bentoSpan: 'feature',
      accent,
      estimatedMinutes: 5,
      summary:
        locale === 'en'
          ? `Grounded overview built from ${refs.length} imported local reference(s).`
          : `基于 ${refs.length} 份本地导入参考资料整理的学习总览卡。`,
      renderKind: 'markdown',
      content: [
        `# ${topic}`,
        '',
        `> **${locale === 'en' ? 'Goal' : '目标'}**：${goal}`,
        '',
        `## ${locale === 'en' ? 'Imported Sources' : '已导入资料'}`,
        refBullets,
      ].join('\n'),
    });

    for (let i = 0; i < Math.min(3, refs.length); i += 1) {
      const ref = refs[i];
      const excerpt = (ref.extractedText || '').trim().slice(0, 900);
      cards.push({
        title: `${deriveTopicFromFilename(ref.name)} · ${locale === 'en' ? 'Key Notes' : '精读要点'}`,
        tag: ref.ext.replace(/^\./, '').toUpperCase() || 'NOTE',
        bentoSpan: i === 0 ? 'wide' : 'square',
        accent: i % 2 === 0 ? 'mint' : 'cream',
        estimatedMinutes: 8,
        summary:
          locale === 'en'
            ? `Extracted highlights from ${ref.name}`
            : `提炼自本地参考资料「${ref.name}」的核心片段。`,
        renderKind: 'markdown',
        content: excerpt
          ? `# ${deriveTopicFromFilename(ref.name)}\n\n> 来源：\`${ref.name}\`\n\n${excerpt}`
          : `# ${deriveTopicFromFilename(ref.name)}\n\n> 来源：\`${ref.name}\`\n\n（该资料为二进制/媒体文件，可在阅读视图中直接查看或配置 API Key 进一步解析。）`,
      });
    }
  } else {
    cards.push(
      {
        title: locale === 'en' ? `${topic} · Mental Model` : `${topic} · 核心心智模型`,
        tag: locale === 'en' ? 'Core' : '核心框架',
        bentoSpan: 'feature',
        accent,
        estimatedMinutes: 6,
        summary:
          locale === 'en'
            ? `First-principles blueprint and learning roadmap for ${topic}.`
            : `从第一性原理拆解「${topic}」的核心结构与学习路线。`,
        renderKind: 'markdown',
        content:
          locale === 'en'
            ? `# ${topic} · Mental Model\n\n> **Goal**: ${goal}\n\n## 3 Pillars to Master\n1. ==Core Mechanism== — Understand the input -> transformation -> output loop.\n2. ==Trade-offs & Boundaries== — Know when the model holds and when it breaks.\n3. ==Hands-on Recall== — Test yourself with concrete examples instead of passive rereading.`
            : `# ${topic} · 核心心智模型\n\n> **学习目标**：${goal}\n\n## 三步建立扎实直觉\n1. ==核心机制==：抓清「输入条件 → 关键转换 → 输出结果」主链路。\n2. ==适用边界==：明确前提假设与常见失效反例。\n3. ==主动输出==：结合右侧 AI 导师与 FSRS 间隔复习，用自己的话复述并做小测。`,
      },
      {
        title: locale === 'en' ? `${topic} · Key Pitfalls & Checklist` : `${topic} · 高频坑点与自检清单`,
        tag: locale === 'en' ? 'Checklist' : '避坑清单',
        bentoSpan: 'wide',
        accent: 'cream',
        estimatedMinutes: 5,
        summary:
          locale === 'en'
            ? `Quick verification checklist before moving to advanced topics.`
            : `进入进阶主题前必核对的 3 个关键自检问题。`,
        renderKind: 'markdown',
        content:
          locale === 'en'
            ? `# Self-Check Checklist\n\n- [ ] Can I explain **${topic}** in 3 plain sentences?\n- [ ] Can I name 1 concrete failure mode or edge case?\n- [ ] Have I linked a real example or practice problem?`
            : `# 高频坑点与自检清单\n\n- [ ] 能否脱离笔记，用 3 句大白话讲清 **${topic}** 的核心原理？\n- [ ] 能否举出 1 个最容易踩坑的边界反例？\n- [ ] 是否已经用实际例子或做题验证了自己的理解？`,
      },
    );
  }

  const plans: NormalizedForgedPlanSpec[] = [
    {
      text:
        locale === 'en'
          ? `Read "${cards[0].title}" and highlight 2 key ideas`
          : `精读《${cards[0].title}》，划出 2 处最关键结论`,
      estimatedMinutes: Math.min(25, Math.max(10, req.dailyMinutes ?? 15)),
      cardIndex: 0,
    },
  ];

  return {
    name: topic,
    shortName,
    tagline: goal,
    icon,
    accent,
    tutorPersona: locale === 'en' ? `${shortName} Study Tutor` : `${shortName} 实战导师`,
    systemPrompt:
      locale === 'en'
        ? `You are a clear, hands-on study tutor for "${topic}". Goal: ${goal}.`
        : `你是专注「${topic}」的漫画手账风学习导师，善于用直观类比与高频考点拆解帮助学习者达成目标：${goal}。`,
    cards,
    plans,
  };
}

/**
 * Forges a new standalone local knowledge library plugin from a topic and/or locally
 * imported files/URLs, using direct BYOK LLM when configured (with a clean offline fallback).
 */
export async function forgeLocalPlugin(
  host: LocalAgentHost,
  settings: AppSettings,
  req: ForgePluginRequest,
): Promise<ForgePluginResponse> {
  const rawTopic = (req.topic ?? '').trim();
  const effectiveLocale: AppLocale =
    req.locale ?? (await host.getLocale?.()) ?? 'zh-CN';
  const uploadedFiles = req.uploadedFiles ?? [];
  const webUrls = (req.webUrls ?? []).filter((w) => w.url?.trim());
  const mode = req.mode ?? 'ai-extract';

  if (!rawTopic && uploadedFiles.length === 0 && webUrls.length === 0) {
    throw new Error('Topic or at least one file/URL is required to forge a local library.');
  }

  const derivedTopic =
    rawTopic ||
    (uploadedFiles[0]?.name ? deriveTopicFromFilename(uploadedFiles[0].name) : '') ||
    (webUrls[0]?.url ? deriveTopicFromFilename(webUrls[0].url.replace(/^https?:\/\//i, '')) : '') ||
    (effectiveLocale === 'en' ? 'My Study Library' : '我的知识库');

  const slug = derivedTopic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  const pluginId = `plug-${slug || 'local'}-${Date.now().toString(36).slice(-4)}`;

  if ((uploadedFiles.length > 0 || webUrls.length > 0) && host.importReferences) {
    await host.importReferences(pluginId, {
      ...(uploadedFiles.length > 0 ? { uploadedFiles } : {}),
      ...(webUrls.length > 0 ? { webUrls } : {}),
    });
  }

  const attachedRefs = await host.listReferences(pluginId);
  const extractedFrom = attachedRefs.map((r) => r.name);

  if (mode === 'blank') {
    const { icon, accent } = inferIconAndAccent(derivedTopic, req.icon);
    const shortName =
      effectiveLocale === 'en' ? derivedTopic.slice(0, 12).trim() : derivedTopic.slice(0, 6).trim();
    const goal =
      req.goal?.trim() ||
      (effectiveLocale === 'en'
        ? `Personal study workspace for ${derivedTopic}`
        : `${derivedTopic} 的专属手账学习空间`);

    const manifest = await host.createPlugin({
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
          ? `You are a practical study tutor for "${derivedTopic}". Goal: ${goal}.`
          : `你是专注「${derivedTopic}」的漫画手账风学习导师。目标：${goal}。`,
    });

    const welcomeCard = await host.createCard(manifest.id, {
      title: effectiveLocale === 'en' ? `${derivedTopic} · Welcome` : `${derivedTopic} · 启程手账`,
      tag: effectiveLocale === 'en' ? 'Welcome' : '欢迎卡',
      bentoSpan: 'feature',
      accent,
      estimatedMinutes: 3,
      summary:
        attachedRefs.length > 0
          ? effectiveLocale === 'en'
            ? `${attachedRefs.length} local source(s) ready for AI extraction.`
            : `已导入 ${attachedRefs.length} 份本地资料，随时可一键提取学习卡片。`
          : effectiveLocale === 'en'
            ? 'Blank standalone workspace ready for notes or local PDFs.'
            : '空白独立知识库已建好，随时可导入本地 PDF/笔记或开始学习。',
      renderKind: 'markdown',
      content: [
        `# ${derivedTopic}`,
        '',
        `> ${goal}`,
        '',
        ...(attachedRefs.length > 0
          ? [
              effectiveLocale === 'en' ? '## Imported Local Sources' : '## 已导入参考资料',
              ...attachedRefs.slice(0, 10).map((r) => `- \`${r.name}\``),
            ]
          : [
              effectiveLocale === 'en'
                ? 'Import a local PDF, Markdown, or web URL on the right to build cards.'
                : '在右侧导入本地 PDF、Markdown 或网页链接，即可直接生成精读手账卡片。',
            ]),
      ].join('\n'),
    });

    const plugin: KnowledgePluginWithCards = (await host.getPlugin(manifest.id)) ?? {
      ...manifest,
      cards: [welcomeCard],
    };
    return {
      plugin,
      plans: [],
      extractedFrom,
      offlineMode: true,
    };
  }

  let spec = buildOfflineForgedSpec(derivedTopic, req, attachedRefs, effectiveLocale);
  let offlineMode = true;

  const endpoint = resolveDirectEndpoint(settings, 'primary', { sessionId: 'forge' });
  if (endpoint) {
    try {
      const refDigests = attachedRefs
        .slice(0, 4)
        .map((r) => {
          const digest = extractFocusedRefDigest(r, req.goal || derivedTopic, 3000);
          return digest ? `### Source: ${r.name}\n${digest}` : '';
        })
        .filter(Boolean)
        .join('\n\n');

      const prompt = [
        effectiveLocale === 'en'
          ? 'Write ALL output fields in clear natural English.'
          : '所有字段请使用简洁自然的中文输出。',
        'Return ONLY a valid raw UTF-8 JSON object (no markdown fences, no commentary).',
        `Topic: ${derivedTopic}`,
        req.goal ? `Goal: ${req.goal}` : '',
        req.dailyMinutes ? `Daily study minutes: ${req.dailyMinutes}` : '',
        '',
        'Required JSON schema:',
        '{',
        '  "name": string (<=26 chars),',
        '  "shortName": string (<=8 chars),',
        '  "tagline": string,',
        '  "icon": "harness"|"finance"|"video"|"english"|"algo"|"book"|"spark",',
        '  "accent": "cream"|"mint"|"sky"|"lilac"|"coral"|"paper",',
        '  "tutorPersona": string,',
        '  "systemPrompt": string,',
        '  "cards": [ 3 to 5 objects: { "title", "tag", "bentoSpan": "feature"|"wide"|"tall"|"square", "accent", "estimatedMinutes": 3-15, "summary", "renderKind": "markdown", "content": "200-400 words high-density Markdown with **bold** and ==highlights==" } ],',
        '  "plans": [ 2 to 3 objects: { "text", "estimatedMinutes", "cardIndex" } ]',
        '}',
        ...(refDigests ? ['', '===== Imported Reference Excerpts =====', refDigests] : []),
      ]
        .filter(Boolean)
        .join('\n');

      const result = await generateDirectChatCompletion({
        settings,
        endpoint,
        system:
          'You are the MarkLoop standalone library forger. Output strictly valid UTF-8 JSON with no markdown fences.',
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 6144,
        timeoutMs: 75_000,
      });

      const parsed = JSON.parse(extractJsonBlock(result.text)) as Record<string, unknown>;
      const normalizedCards = normalizeCardSpecs(parsed.cards, spec.accent, 6);
      if (normalizedCards.length > 0) {
        const parsedIcon =
          typeof parsed.icon === 'string' && VALID_ICONS.has(parsed.icon as PluginIconKind)
            ? (parsed.icon as PluginIconKind)
            : spec.icon;
        const parsedAccent =
          typeof parsed.accent === 'string' && VALID_ACCENTS.has(parsed.accent as AccentToken)
            ? (parsed.accent as AccentToken)
            : spec.accent;
        const normalizedPlans = normalizePlanSpecs(parsed.plans);

        spec = {
          name:
            typeof parsed.name === 'string' && parsed.name.trim()
              ? parsed.name.trim().slice(0, 32)
              : spec.name,
          shortName:
            typeof parsed.shortName === 'string' && parsed.shortName.trim()
              ? parsed.shortName.trim().slice(0, 12)
              : spec.shortName,
          tagline:
            typeof parsed.tagline === 'string' && parsed.tagline.trim()
              ? parsed.tagline.trim().slice(0, 180)
              : spec.tagline,
          icon: req.icon ?? parsedIcon,
          accent: parsedAccent,
          tutorPersona:
            typeof parsed.tutorPersona === 'string' && parsed.tutorPersona.trim()
              ? parsed.tutorPersona.trim()
              : spec.tutorPersona,
          systemPrompt:
            typeof parsed.systemPrompt === 'string' && parsed.systemPrompt.trim()
              ? parsed.systemPrompt.trim()
              : spec.systemPrompt,
          cards: normalizedCards,
          plans: normalizedPlans.length > 0 ? normalizedPlans : spec.plans,
        };
        offlineMode = false;
      }
    } catch {
      offlineMode = true;
    }
  }

  const manifest = await host.createPlugin({
    id: pluginId,
    name: spec.name,
    shortName: spec.shortName,
    tagline: spec.tagline,
    icon: req.icon ?? spec.icon,
    accent: spec.accent,
    tutorPersona: spec.tutorPersona,
    systemPrompt: spec.systemPrompt,
  });

  const createdCards: KnowledgeCard[] = [];
  for (const cardSpec of spec.cards) {
    const created = await host.createCard(manifest.id, {
      title: cardSpec.title,
      tag: cardSpec.tag,
      bentoSpan: cardSpec.bentoSpan,
      accent: cardSpec.accent,
      estimatedMinutes: cardSpec.estimatedMinutes,
      summary: cardSpec.summary,
      renderKind: cardSpec.renderKind,
      content: cardSpec.content,
    });
    createdCards.push(created);
  }

  const createdPlans: StudyPlanItem[] = [];
  for (const planSpec of spec.plans) {
    const linkedCard =
      planSpec.cardIndex !== undefined ? createdCards[planSpec.cardIndex] : createdCards[0];
    const plan = await host.createPlan({
      text: planSpec.text,
      done: false,
      estimatedMinutes: planSpec.estimatedMinutes,
      pluginId: manifest.id,
      ...(linkedCard ? { cardId: linkedCard.id } : {}),
    });
    createdPlans.push(plan);
  }

  const pluginWithCards: KnowledgePluginWithCards = (await host.getPlugin(manifest.id)) ?? {
    ...manifest,
    cards: createdCards,
  };

  return {
    plugin: pluginWithCards,
    plans: createdPlans,
    extractedFrom,
    offlineMode,
  };
}

/**
 * Extracts study cards & companion study plans from locally imported references
 * (including PDF text extracted by pdfjs-dist) via Direct BYOK LLM or clean offline fallback.
 */
export async function extractLocalCardsFromReferences(
  host: LocalAgentHost,
  settings: AppSettings,
  pluginId: string,
  req: ExtractCardsRequest,
): Promise<ExtractCardsResponse> {
  const plugin = await host.getPlugin(pluginId);
  if (!plugin) {
    throw new Error(`Plugin not found: ${pluginId}`);
  }

  const allRefs = await host.listReferences(pluginId);
  const requestedSet =
    req.refNames && req.refNames.length > 0
      ? new Set(req.refNames.map((n) => n.trim()).filter(Boolean))
      : null;

  const targetRefs = requestedSet
    ? allRefs.filter((r) => requestedSet.has(r.name) || requestedSet.has(r.filename))
    : allRefs.filter((r) => r.enabled !== false).slice(0, 4);

  if (targetRefs.length === 0) {
    throw new Error('该知识库下暂无可提取的本地参考资料，请先导入 PDF / Markdown / 网页资料。');
  }

  const focusPrompt = (req.focusPrompt ?? '').trim();
  const maxCards = Math.max(1, Math.min(5, Math.floor(req.maxCards ?? 3)));
  const extractedFrom = targetRefs.map((r) => r.name);

  // Offline fallback cards grounded in actual extracted text
  let cardSpecs: NormalizedForgedCardSpec[] = targetRefs.slice(0, maxCards).map((ref, idx) => {
    const digest = extractFocusedRefDigest(ref, focusPrompt, 1400);
    const titleBase = deriveTopicFromFilename(ref.name);
    return {
      title: focusPrompt ? `${titleBase} · ${focusPrompt.slice(0, 18)}` : `${titleBase} · 精读卡片`,
      tag: ref.ext.replace(/^\./, '').toUpperCase() || 'REF',
      bentoSpan: idx === 0 ? 'wide' : 'square',
      accent: (['cream', 'mint', 'sky', 'lilac', 'coral'] as AccentToken[])[idx % 5],
      estimatedMinutes: 8,
      summary: `提炼自本地参考资料「${ref.name}」${focusPrompt ? `（聚焦：${focusPrompt.slice(0, 40)}）` : ''}。`,
      renderKind: 'markdown',
      content: digest
        ? `# ${titleBase}\n\n> 来源：\`${ref.name}\`${ref.pageCount ? `（共 ${ref.pageCount} 页）` : ''}\n\n${digest}`
        : `# ${titleBase}\n\n> 来源：\`${ref.name}\`\n\n（未提取到纯文本内容，请在阅读视图中查看原文件。）`,
    };
  });

  let planSpecs: NormalizedForgedPlanSpec[] = [
    {
      text: `复盘从「${targetRefs[0].name}」提炼的新卡并完成一次 FSRS 自测`,
      estimatedMinutes: 15,
      cardIndex: 0,
    },
  ];

  let offlineMode = true;
  const endpoint = resolveDirectEndpoint(settings, 'primary', { sessionId: `extract_${pluginId}` });

  if (endpoint) {
    try {
      const existingTitles = plugin.cards.map((c) => c.title).slice(0, 15);
      const digestBlocks = targetRefs
        .slice(0, 4)
        .map((r) => {
          const text = extractFocusedRefDigest(r, focusPrompt, 3600);
          return `### ${r.name}${r.pageCount ? ` (${r.pageCount} pages)` : ''}\n${text || '(no text extracted)'}`;
        })
        .join('\n\n');

      const prompt = [
        `Target Library: "${plugin.name}" (Tutor: ${plugin.tutorPersona})`,
        existingTitles.length > 0 ? `Existing cards (avoid duplicate titles): ${existingTitles.join(', ')}` : '',
        focusPrompt ? `Focus requirement: ${focusPrompt}` : 'Extract the highest-value concepts from the sources below.',
        '',
        `Return ONLY a valid raw UTF-8 JSON object (no markdown fences) with:`,
        `- "cards": ${maxCards === 1 ? '1' : `1 to ${maxCards}`} high-density Markdown study cards ({ "title", "tag", "bentoSpan": "wide"|"tall"|"square"|"feature", "accent": "cream"|"mint"|"sky"|"lilac"|"coral"|"paper", "estimatedMinutes": 3-15, "summary", "renderKind": "markdown", "content": "200-400 words using **bold** and ==highlights==" })`,
        `- "plans": 1 to 2 study plans ({ "text", "estimatedMinutes", "cardIndex" })`,
        '',
        '===== Local Reference Texts =====',
        digestBlocks,
      ]
        .filter(Boolean)
        .join('\n');

      const result = await generateDirectChatCompletion({
        settings,
        endpoint,
        system:
          'You are the MarkLoop card extractor. Output strictly valid UTF-8 JSON with no markdown fences.',
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 6144,
        timeoutMs: 75_000,
      });

      const parsed = JSON.parse(extractJsonBlock(result.text)) as Record<string, unknown>;
      const normalizedCards = normalizeCardSpecs(parsed.cards, plugin.accent, maxCards);
      if (normalizedCards.length > 0) {
        cardSpecs = normalizedCards;
        const normalizedPlans = normalizePlanSpecs(parsed.plans);
        if (normalizedPlans.length > 0) {
          planSpecs = normalizedPlans;
        }
        offlineMode = false;
      }
    } catch {
      offlineMode = true;
    }
  }

  const createdCards: KnowledgeCard[] = [];
  for (const spec of cardSpecs) {
    const created = await host.createCard(pluginId, {
      title: spec.title,
      tag: spec.tag,
      bentoSpan: spec.bentoSpan,
      accent: spec.accent,
      estimatedMinutes: spec.estimatedMinutes,
      summary: spec.summary,
      renderKind: 'markdown',
      content: spec.content,
    });
    createdCards.push(created);
  }

  const createdPlans: StudyPlanItem[] = [];
  for (const spec of planSpecs) {
    const linkedCard =
      spec.cardIndex !== undefined ? createdCards[spec.cardIndex] : createdCards[0];
    const plan = await host.createPlan({
      text: spec.text,
      done: false,
      estimatedMinutes: spec.estimatedMinutes,
      pluginId,
      ...(linkedCard ? { cardId: linkedCard.id } : {}),
    });
    createdPlans.push(plan);
  }

  return {
    cards: createdCards,
    plans: createdPlans,
    extractedFrom,
    offlineMode,
  };
}
