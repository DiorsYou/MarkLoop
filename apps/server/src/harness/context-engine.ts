import { generateText, type CoreMessage } from 'ai';
import {
  buildCardContextBlock,
  buildCompareContextBlock,
  buildExtractiveCompactionSummary,
  buildInkContextSection,
  buildStableSystemPrefix,
  buildTutorVoiceDirective,
  compactHistoryMessages as compactHistoryMessagesCore,
  computeStrokeBbox,
  estimateTokens,
  extractVideoTranscriptWindow,
  formatTimeLabel,
  type AgentChatRequest,
  type AppLocale,
  type AppSettings,
  type ChatMessage,
  type ContextBudgetSnapshot,
  type HarnessTraceEvent,
  type InkAnnotationDoc,
  type InkRegionContext,
  type KnowledgeCard,
  type KnowledgePluginManifest,
  type LearningSkillDefinition,
  type ReferenceContextItem,
  type StickyNote,
  type TutorVoiceSkin,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';
import { resolveLanguageModel } from '../llm/router.js';

export {
  buildCardContextBlock,
  buildCompareContextBlock,
  buildExtractiveCompactionSummary,
  buildInkContextSection,
  buildStableSystemPrefix,
  buildTutorVoiceDirective,
  computeStrokeBbox,
  estimateTokens,
  extractVideoTranscriptWindow,
  formatTimeLabel,
  type ReferenceContextItem,
};

async function compactHistoryMessages(
  settings: AppSettings,
  olderMessages: ChatMessage[],
  allowRemoteLlm: boolean,
  locale: AppLocale = 'zh-CN',
): Promise<{ summary: string; strategy: 'llm' | 'extractive' }> {
  const resolved = allowRemoteLlm ? resolveLanguageModel(settings, 'primary') : null;
  return compactHistoryMessagesCore(olderMessages, {
    locale,
    summarizer: resolved
      ? async ({ system, prompt }) => {
          const res = await generateText({
            model: resolved.model,
            system,
            prompt,
            maxTokens: 380,
            abortSignal: AbortSignal.timeout(12_000),
          });
          return res.text;
        }
      : null,
  });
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
