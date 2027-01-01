import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  AgentChatRequest,
  AppLocale,
  ChatSessionSummary,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
  PluginChatSessionGroup,
  TutorVoiceSkin,
} from '@learning-os/shared';
import {
  Activity,
  AlertCircle,
  AtSign,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  CornerDownLeft,
  FilePlus2,
  FileText,
  History,
  Link2,
  ListEnd,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Smile,
  Sparkles,
  Square,
  StickyNote as StickyNoteIcon,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import {
  listPluginReferences,
  uploadReferenceFile,
  type ReferenceFileItem,
} from '../../lib/api';
import { captureCurrentView, isDesktopApp } from '../../lib/desktop';
import { useIsDesktopViewport } from '../../lib/viewport';
import {
  BACK_PRIORITY,
  DragResizeHandle,
  MOBILE_COMPOSER_MAX_HEIGHT,
  MOBILE_COMPOSER_MIN_HEIGHT,
  MobileBottomSheet,
  useBackHandler,
  useMobileKeyboardOpen,
  useMobilePrefs,
  type MobileFontScale,
} from '../../mobile';
import {
  getPluginChatScopeId,
  useOSStore,
  type SendAgentMessageOpts,
} from '../../store/useOSStore';
import { SketchMarkdown } from '../common/SketchMarkdown';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

interface AgentPaneProps {
  plugin: KnowledgePluginWithCards;
  activeCard: KnowledgeCard;
  compareCard: KnowledgeCard | null;
  isDropTarget?: boolean;
  compactHeader?: boolean;
}

const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp)$/i;
const VISUAL_SIGHT_CUE_RE =
  /(?:看(?:一下|看|这|图|界面|屏幕|画面|布局|排版|渲染|公式|图表|卡片|报错)|图[片表像示]|截图|画[面布]|圈画|标注|重叠|错位|显示|渲染|样式|布局|公式|视觉|look\s+at|see\s+(?:this|the\s+screen|what'?s)|screen|view|render(?:ing|ed)?|layout|visual|diagram|chart|graph|figure|plot|formula|equation|overlap|screenshot|image|\bui\b)/i;

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_FILE_EXT_RE.test(file.name);
}

async function encodeImageFileToDataUrl(
  file: File,
  maxDim = 1440
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = objectUrl;
    });
    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const out = canvas.toDataURL('image/jpeg', 0.84);
    canvas.width = 0;
    canvas.height = 0;
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const REASONING_EFFORT_CYCLE: Array<{
  id: 'low' | 'medium' | 'high';
  labelKey: WorkbenchMessageKey;
  hintKey: WorkbenchMessageKey;
  fill: string;
}> = [
  {
    id: 'low',
    labelKey: 'agent.effort.low.label',
    hintKey: 'agent.effort.low.hint',
    fill: 'fill-paper',
  },
  {
    id: 'medium',
    labelKey: 'agent.effort.medium.label',
    hintKey: 'agent.effort.medium.hint',
    fill: 'fill-cream',
  },
  {
    id: 'high',
    labelKey: 'agent.effort.high.label',
    hintKey: 'agent.effort.high.hint',
    fill: 'fill-lilac',
  },
];

const TUTOR_VOICE_OPTIONS: Array<{
  id: TutorVoiceSkin;
  labelKey: WorkbenchMessageKey;
  hintKey: WorkbenchMessageKey;
  fill: string;
}> = [
  {
    id: 'default',
    labelKey: 'agent.voice.default.label',
    hintKey: 'agent.voice.default.hint',
    fill: 'fill-paper',
  },
  {
    id: 'neon-cat',
    labelKey: 'agent.voice.neonCat.label',
    hintKey: 'agent.voice.neonCat.hint',
    fill: 'fill-lilac',
  },
  {
    id: 'blue-whale',
    labelKey: 'agent.voice.blueWhale.label',
    hintKey: 'agent.voice.blueWhale.hint',
    fill: 'fill-sky',
  },
  {
    id: 'amber-senior',
    labelKey: 'agent.voice.amberSenior.label',
    hintKey: 'agent.voice.amberSenior.hint',
    fill: 'fill-cream',
  },
  {
    id: 'strict-interviewer',
    labelKey: 'agent.voice.interviewer.label',
    hintKey: 'agent.voice.interviewer.hint',
    fill: 'fill-coral',
  },
  {
    id: 'eli5',
    labelKey: 'agent.voice.eli5.label',
    hintKey: 'agent.voice.eli5.hint',
    fill: 'fill-mint',
  },
];

const MODE_OPTIONS: Array<{
  id: 'explain' | 'socratic' | 'quiz';
  labelKey: WorkbenchMessageKey;
  hintKey: WorkbenchMessageKey;
  activeClass: string;
}> = [
  {
    id: 'explain',
    labelKey: 'agent.mode.explain.label',
    hintKey: 'agent.mode.explain.hint',
    activeClass: 'fill-sky',
  },
  {
    id: 'socratic',
    labelKey: 'agent.mode.socratic.label',
    hintKey: 'agent.mode.socratic.hint',
    activeClass: 'fill-mint',
  },
  {
    id: 'quiz',
    labelKey: 'agent.mode.quiz.label',
    hintKey: 'agent.mode.quiz.hint',
    activeClass: 'fill-cream',
  },
];

const MOBILE_FONT_SCALE_OPTIONS: Array<{
  id: MobileFontScale;
  labelKey: WorkbenchMessageKey;
}> = [
  { id: 'compact', labelKey: 'mobile.font.compact' },
  { id: 'normal', labelKey: 'mobile.font.normal' },
  { id: 'large', labelKey: 'mobile.font.large' },
];

const SKILL_CATEGORY_META: Record<
  LearningSkillDefinition['category'],
  { labelKey: WorkbenchMessageKey; fill: string }
> = {
  create: { labelKey: 'agent.skillCat.create', fill: 'fill-mint' },
  drill: { labelKey: 'agent.skillCat.drill', fill: 'fill-cream' },
  analyze: { labelKey: 'agent.skillCat.analyze', fill: 'fill-lilac' },
  session: { labelKey: 'agent.skillCat.session', fill: 'fill-paper' },
};

const TOOL_LABEL_KEY_MAP: Record<string, WorkbenchMessageKey> = {
  search_library: 'agent.tool.search_library',
  propose_custom_tool: 'agent.tool.propose_custom_tool',
  inspect_reference_file: 'agent.tool.inspect_reference_file',
  list_reference_files: 'agent.tool.list_reference_files',
  create_card: 'agent.tool.create_card',
  update_card: 'agent.tool.update_card',
  patch_card_html: 'agent.tool.patch_card_html',
  control_workspace_ui: 'agent.tool.control_workspace_ui',
  update_ui_preferences: 'agent.tool.update_ui_preferences',
  inspect_app_diagnostics: 'agent.tool.inspect_app_diagnostics',
  create_plan_item: 'agent.tool.create_plan_item',
  pin_sticky_note: 'agent.tool.pin_sticky_note',
  read_card: 'agent.tool.read_card',
  list_plugin_cards: 'agent.tool.list_plugin_cards',
  append_video_note: 'agent.tool.append_video_note',
  vision_bridge: 'agent.tool.vision_bridge',
  save_reference_note: 'agent.tool.save_reference_note',
  read_card_annotations: 'agent.tool.read_card_annotations',
  add_card_highlight: 'agent.tool.add_card_highlight',
  save_learning_skill: 'agent.tool.save_learning_skill',
  delete_learning_skill: 'agent.tool.delete_learning_skill',
  update_plugin: 'agent.tool.update_plugin',
  import_web_url: 'agent.tool.import_web_url',
  update_custom_tool: 'agent.tool.update_custom_tool',
  dispatch_widget_command: 'agent.tool.dispatch_widget_command',
  read_memory: 'agent.tool.read_memory',
  update_memory: 'agent.tool.update_memory',
  ask_user_choices: 'agent.tool.ask_user_choices',
  start_batch_card_extract: 'agent.tool.start_batch_card_extract',
};

function formatAttachmentTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatSessionTime(iso: string, locale: AppLocale): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return tWorkbench(locale, 'agent.session.todayTime', { time: hhmm });
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}`;
}

function formatToolLabel(name: string, locale: AppLocale): string {
  const mappedKey = TOOL_LABEL_KEY_MAP[name];
  if (mappedKey) return tWorkbench(locale, mappedKey);
  if (name.startsWith('mcp__')) {
    const parts = name.split('__').filter(Boolean);
    const toolName =
      parts.length >= 3 ? parts.slice(2).join('__') : parts[1] || name;
    return `MCP · ${toolName}`;
  }
  return name;
}

type TriggerMatch = {
  kind: 'slash' | 'mention';
  start: number;
  end: number;
  query: string;
};

type MentionOption =
  | {
      kind: 'card';
      id: string;
      label: string;
      sublabel: string;
      card: KnowledgeCard;
    }
  | {
      kind: 'ref';
      id: string;
      label: string;
      sublabel: string;
      refName: string;
    }
  | {
      kind: 'sticky';
      id: string;
      label: string;
      sublabel: string;
      stickyId: string;
    };

function detectInputTrigger(text: string, caret: number): TriggerMatch | null {
  const before = text.slice(0, caret);
  const slashMatch = /(?:^|\s)(\/[^\s]*)$/.exec(before);
  if (slashMatch) {
    const token = slashMatch[1];
    return {
      kind: 'slash',
      start: caret - token.length,
      end: caret,
      query: token.slice(1),
    };
  }
  const atMatch = /(?:^|\s)(@[^\s]*)$/.exec(before);
  if (atMatch) {
    const token = atMatch[1];
    return {
      kind: 'mention',
      start: caret - token.length,
      end: caret,
      query: token.slice(1),
    };
  }
  return null;
}

export function AgentPane({
  plugin,
  activeCard,
  compareCard,
  isDropTarget = false,
  compactHeader = false,
}: AgentPaneProps) {
  const { locale, t } = useWorkbenchI18n();
  const isDesktop = useIsDesktopViewport(1024);
  const { keyboardOpen } = useMobileKeyboardOpen();
  const {
    fontScale,
    setFontScale,
    agentComposerHeightPx,
    setAgentComposerHeightPx,
    agentHeaderExpanded,
    setAgentHeaderExpanded,
  } = useMobilePrefs();
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [composerDraftHeightPx, setComposerDraftHeightPx] = useState<number | null>(null);
  const [headerDragHeightPx, setHeaderDragHeightPx] = useState<number | null>(null);
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 720
  );
  const mobileExpandedHeaderRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<AgentChatRequest['mode']>('explain');
  const defaultReasoningEffort = useOSStore(
    (s) => s.preferences.defaultReasoningEffort
  );
  const [reasoningEffort, setReasoningEffort] = useState<'low' | 'medium' | 'high'>(
    () => useOSStore.getState().preferences.defaultReasoningEffort
  );
  const [input, setInput] = useState('');
  const [caretPos, setCaretPos] = useState(0);
  const [manualMenu, setManualMenu] = useState<'slash' | 'mention' | null>(null);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const [activeSkill, setActiveSkill] = useState<LearningSkillDefinition | null>(null);
  const [mentionedRefNames, setMentionedRefNames] = useState<string[]>([]);
  const [mentionedStickyIds, setMentionedStickyIds] = useState<string[]>([]);
  const [pluginReferences, setPluginReferences] = useState<ReferenceFileItem[]>([]);
  const [toolActivityCardId, setToolActivityCardId] = useState<string | null>(null);
  const [strictGrounding, setStrictGrounding] = useState<boolean>(false);
  const strictInitializedRef = useRef(false);
  const [expandedProposalIds, setExpandedProposalIds] = useState<Record<string, boolean>>({});
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);
  const [proposalResults, setProposalResults] = useState<
    Array<{ id: string; name: string; status: 'approved' | 'rejected'; output: string }>
  >([]);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [savedCardMsgId, setSavedCardMsgId] = useState<string | null>(null);
  const [pinnedStickyMsgId, setPinnedStickyMsgId] = useState<string | null>(null);
  const [rewinding, setRewinding] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [thinkingExpanded, setThinkingExpanded] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<'current' | 'library'>('current');
  const [loadingLibraryGroups, setLoadingLibraryGroups] = useState(false);
  const [historyPos, setHistoryPos] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  } | null>(null);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [voiceMenuPos, setVoiceMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  } | null>(null);
  const [actingSessionId, setActingSessionId] = useState<string | null>(null);

  const paneRootRef = useRef<HTMLDivElement | null>(null);
  const historyTriggerRef = useRef<HTMLButtonElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
  const voiceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const voicePopoverRef = useRef<HTMLDivElement | null>(null);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const thinkingScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const historyNavIdxRef = useRef<number>(-1);
  const historyDraftRef = useRef<string>('');
  const composerFileInputRef = useRef<HTMLInputElement | null>(null);
  const composerDragDepthRef = useRef(0);
  const [uploadingComposerFile, setUploadingComposerFile] = useState(false);
  const [isComposerFileDragOver, setIsComposerFileDragOver] = useState(false);
  const lastDraftSeqRef = useRef<number>(0);
  const statusTimerRef = useRef<number | null>(null);
  const actionTimerRef = useRef<number | null>(null);
  const autoCollapsedForStreamRef = useRef(false);

  const chatsByCard = useOSStore((s) => s.chatsByCard);
  const chatSessionsByScope = useOSStore((s) => s.chatSessionsByScope);
  const chatScopeModeByPlugin = useOSStore((s) => s.chatScopeModeByPlugin);
  const pluginChatGroupsByPlugin = useOSStore((s) => s.pluginChatGroupsByPlugin);
  const pinnedChatScope = useOSStore((s) => s.pinnedChatScope);
  const pinChatScope = useOSStore((s) => s.pinChatScope);
  const unpinChatScope = useOSStore((s) => s.unpinChatScope);
  const openCardOriginChat = useOSStore((s) => s.openCardOriginChat);
  const cardInkAwareness = useOSStore((s) => s.cardInkAwareness);
  const referencesRevision = useOSStore((s) => s.referencesRevision);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const streamingText = useOSStore((s) => s.streamingText);
  const streamingReasoning = useOSStore((s) => s.streamingReasoning);
  const streamingStartedAt = useOSStore((s) => s.streamingStartedAt);
  const queuedAgentMessage = useOSStore((s) => s.queuedAgentMessage);
  const widgetTelemetry = useOSStore((s) => s.widgetTelemetry);
  const settings = useOSStore((s) => s.settings);
  const stickies = useOSStore((s) => s.stickies);
  const skills = useOSStore((s) => s.skills);
  const activeToolActivities = useOSStore((s) => s.activeToolActivities);
  const pendingToolProposals = useOSStore((s) => s.pendingToolProposals);
  const pendingAgentDraft = useOSStore((s) => s.pendingAgentDraft);
  const setPendingAgentDraft = useOSStore((s) => s.setPendingAgentDraft);
  const pendingAgentAttachment = useOSStore((s) => s.pendingAgentAttachment);
  const setPendingAgentAttachment = useOSStore((s) => s.setPendingAgentAttachment);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const abortAgentStream = useOSStore((s) => s.abortAgentStream);
  const enqueueAgentMessage = useOSStore((s) => s.enqueueAgentMessage);
  const clearQueuedAgentMessage = useOSStore((s) => s.clearQueuedAgentMessage);
  const rewindChat = useOSStore((s) => s.rewindChat);
  const compactChat = useOSStore((s) => s.compactChat);
  const loadChatSessions = useOSStore((s) => s.loadChatSessions);
  const loadPluginChatSessions = useOSStore((s) => s.loadPluginChatSessions);
  const setPluginChatScopeMode = useOSStore((s) => s.setPluginChatScopeMode);
  const jumpToChatSession = useOSStore((s) => s.jumpToChatSession);
  const startNewSession = useOSStore((s) => s.startNewSession);
  const resumeSession = useOSStore((s) => s.resumeSession);
  const deleteSession = useOSStore((s) => s.deleteSession);
  const selectCard = useOSStore((s) => s.selectCard);
  const addCard = useOSStore((s) => s.addCard);
  const addSticky = useOSStore((s) => s.addSticky);
  const approveToolProposal = useOSStore((s) => s.approveToolProposal);
  const rejectToolProposal = useOSStore((s) => s.rejectToolProposal);
  const setCompareCard = useOSStore((s) => s.setCompareCard);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);
  const tutorStyle = useOSStore((s) => s.tutorStyle);
  const setTutorStyle = useOSStore((s) => s.setTutorStyle);

  const chatScopeMode = chatScopeModeByPlugin[plugin.id] ?? 'card';
  const pluginScopeId = getPluginChatScopeId(plugin.id);
  const defaultScopeId =
    chatScopeMode === 'plugin' ? pluginScopeId : activeCard.id;
  const activeScopeId = pinnedChatScope?.scopeId || defaultScopeId;

  const messages = chatsByCard[activeScopeId] ?? [];
  const sentHistory = useMemo(() => {
    const out: string[] = [];
    for (const msg of messages) {
      if (msg.role !== 'user') continue;
      const text = msg.content.trim();
      if (!text) continue;
      if (out[out.length - 1] !== text) {
        out.push(text);
      }
    }
    return out;
  }, [messages]);

  useEffect(() => {
    historyNavIdxRef.current = -1;
    historyDraftRef.current = '';
  }, [activeScopeId, activeCard.id]);
  const sessions: ChatSessionSummary[] = chatSessionsByScope[activeScopeId] ?? [];
  const pluginChatGroups: PluginChatSessionGroup[] =
    pluginChatGroupsByPlugin[plugin.id] ?? [];
  const totalLibrarySessions = useMemo(
    () => pluginChatGroups.reduce((sum, g) => sum + g.sessions.length, 0),
    [pluginChatGroups]
  );
  const cardTitleById = useMemo(
    () => new Map(plugin.cards.map((c) => [c.id, c.title])),
    [plugin.cards]
  );
  const pinnedScopeLabel = useMemo(() => {
    if (!pinnedChatScope) return '';
    if (pinnedChatScope.label) return pinnedChatScope.label;
    if (pinnedChatScope.scopeId === pluginScopeId) {
      return t('agent.scope.pluginGroupLabel');
    }
    return cardTitleById.get(pinnedChatScope.scopeId) ?? pinnedChatScope.scopeId;
  }, [cardTitleById, pinnedChatScope, pluginScopeId, t]);
  const originChatBannerInfo = useMemo(() => {
    const origin = activeCard.originChat;
    if (!origin?.scopeId || origin.scopeId === activeScopeId) return null;
    const label =
      origin.label ||
      (origin.scopeId === pluginScopeId
        ? t('agent.scope.pluginGroupLabel')
        : cardTitleById.get(origin.scopeId) ?? origin.scopeId);
    return { origin, label };
  }, [activeCard.originChat, activeScopeId, cardTitleById, pluginScopeId, t]);
  const isStreamingHere = streamingCardId === activeScopeId;
  const hasTelemetry = Boolean(widgetTelemetry[activeCard.id]);
  const queuedForThisCard =
    queuedAgentMessage && queuedAgentMessage.cardId === activeScopeId
      ? queuedAgentMessage
      : null;

  const showStatusNotice = (text: string, durationMs = 3600) => {
    setStatusNotice(text);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    if (durationMs > 0) {
      statusTimerRef.current = window.setTimeout(() => {
        setStatusNotice((curr) => (curr === text ? null : curr));
      }, durationMs);
    }
  };

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
      if (actionTimerRef.current !== null) {
        window.clearTimeout(actionTimerRef.current);
      }
    };
  }, []);

  const handleStopStream = () => {
    const result = abortAgentStream('stop');
    if (result.restoredPrompt) {
      const restored = result.restoredPrompt;
      setInput((curr) => (curr.trim() ? curr : restored));
      setCaretPos(restored.length);
      showStatusNotice(t('agent.abortedRestoredNotice'));
      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      });
    }
  };

  const handleRunCompact = async () => {
    if (compacting || isStreamingHere) return;
    setCompacting(true);
    showStatusNotice(t('agent.compactingNotice'), 0);
    try {
      const res = await compactChat(plugin.id, activeScopeId);
      if (!res) {
        showStatusNotice(t('agent.compactFailedNotice'));
        return;
      }
      if (res.compactedCount === 0) {
        showStatusNotice(t('agent.compactNothingNotice'));
        return;
      }
      showStatusNotice(
        t('agent.compactedNotice', {
          before: res.beforeTokens,
          after: res.afterTokens,
          count: res.compactedCount,
        }),
        4800
      );
    } catch {
      showStatusNotice(t('agent.compactFailedNotice'));
    } finally {
      setCompacting(false);
    }
  };

  const updateHistoryPopoverPosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const width = Math.min(350, window.innerWidth - 24);
    const trigger = historyTriggerRef.current;
    if (trigger && trigger.getClientRects().length > 0) {
      const rect = trigger.getBoundingClientRect();
      const left = Math.max(
        12,
        Math.min(rect.right - width, window.innerWidth - width - 12)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const placeAbove = spaceBelow < 260 && rect.top > spaceBelow;
      const top = placeAbove
        ? Math.max(12, rect.top - 6)
        : Math.min(window.innerHeight - 12, rect.bottom + 6);
      setHistoryPos({ top, left, width, placeAbove });
      return;
    }
    const paneRect = paneRootRef.current?.getBoundingClientRect();
    const left = paneRect
      ? Math.max(12, Math.min(paneRect.left + 8, window.innerWidth - width - 12))
      : Math.max(12, Math.round((window.innerWidth - width) / 2));
    const top = paneRect ? Math.max(16, paneRect.top + 48) : 72;
    setHistoryPos({ top, left, width, placeAbove: false });
  }, []);

  const refreshLibraryGroups = useCallback(async () => {
    setLoadingLibraryGroups(true);
    try {
      await loadPluginChatSessions(plugin.id);
    } finally {
      setLoadingLibraryGroups(false);
    }
  }, [loadPluginChatSessions, plugin.id]);

  const openHistoryPopover = useCallback(() => {
    if (isDesktop) {
      updateHistoryPopoverPosition();
    } else {
      setMoreToolsOpen(false);
    }
    setHistoryOpen(true);
    void loadChatSessions(activeScopeId);
    void refreshLibraryGroups();
  }, [
    activeScopeId,
    isDesktop,
    loadChatSessions,
    refreshLibraryGroups,
    updateHistoryPopoverPosition,
  ]);

  // Track mobile viewport height & clear transient mobile overlays on desktop transition
  useEffect(() => {
    if (isDesktop) {
      setMoreToolsOpen(false);
      setComposerDraftHeightPx(null);
      setHeaderDragHeightPx(null);
      return;
    }
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportHeight(window.innerHeight);
    onResize();
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [isDesktop]);

  const mobileComposerMaxHeight = Math.max(
    MOBILE_COMPOSER_MIN_HEIGHT + 40,
    Math.min(MOBILE_COMPOSER_MAX_HEIGHT, Math.round(viewportHeight * 0.62))
  );

  const activeCustomComposerHeight =
    composerDraftHeightPx !== null
      ? composerDraftHeightPx
      : agentComposerHeightPx !== null
        ? Math.min(agentComposerHeightPx, mobileComposerMaxHeight)
        : null;

  const isMobileHeaderExpanded =
    !isDesktop && agentHeaderExpanded && !keyboardOpen;

  // Load active scope sessions on scope/card switch
  useEffect(() => {
    setHistoryOpen(false);
    void loadChatSessions(activeScopeId);
  }, [activeScopeId, loadChatSessions]);

  // Preload grouped plugin sessions when entering or switching library
  useEffect(() => {
    void loadPluginChatSessions(plugin.id);
  }, [plugin.id, loadPluginChatSessions]);

  // Keep viewport-clamped History popover anchored & dismiss on Escape / outside-click (desktop only; MobileBottomSheet handles mobile)
  useEffect(() => {
    if (!historyOpen || !isDesktop) return;
    updateHistoryPopoverPosition();

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (historyTriggerRef.current?.contains(target)) return;
      if (historyPopoverRef.current?.contains(target)) return;
      setHistoryOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setHistoryOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('resize', updateHistoryPopoverPosition);
    window.addEventListener('scroll', updateHistoryPopoverPosition, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('resize', updateHistoryPopoverPosition);
      window.removeEventListener('scroll', updateHistoryPopoverPosition, true);
    };
  }, [historyOpen, isDesktop, updateHistoryPopoverPosition]);

  const updateVoiceMenuPosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const width = Math.min(256, window.innerWidth - 24);
    const trigger = voiceTriggerRef.current;
    if (trigger && trigger.getClientRects().length > 0) {
      const rect = trigger.getBoundingClientRect();
      const left = Math.max(
        12,
        Math.min(rect.left, window.innerWidth - width - 12)
      );
      const placeAbove = rect.top > 240 || window.innerHeight - rect.bottom < 240;
      const top = placeAbove
        ? Math.max(12, rect.top - 6)
        : Math.min(window.innerHeight - 12, rect.bottom + 6);
      setVoiceMenuPos({ top, left, width, placeAbove });
      return;
    }
    const left = Math.max(12, Math.round((window.innerWidth - width) / 2));
    setVoiceMenuPos({ top: Math.max(16, window.innerHeight - 280), left, width, placeAbove: false });
  }, []);

  useEffect(() => {
    if (!voiceMenuOpen) return;
    updateVoiceMenuPosition();

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (voiceTriggerRef.current?.contains(target)) return;
      if (voicePopoverRef.current?.contains(target)) return;
      setVoiceMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setVoiceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('resize', updateVoiceMenuPosition);
    window.addEventListener('scroll', updateVoiceMenuPosition, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('resize', updateVoiceMenuPosition);
      window.removeEventListener('scroll', updateVoiceMenuPosition, true);
    };
  }, [voiceMenuOpen, updateVoiceMenuPosition]);

  const handleStartNewSession = async (fromClearCommand = false) => {
    if (isStreamingHere) return;
    const hadMessages = messages.length > 0;
    setActiveSkill(null);
    setMentionedRefNames([]);
    setMentionedStickyIds([]);
    setManualMenu(null);
    setMoreToolsOpen(false);
    setHistoryOpen(false);
    await startNewSession(activeScopeId);
    if (hadMessages || fromClearCommand) {
      showStatusNotice(t('agent.session.archivedNotice'), 4500);
    } else {
      showStatusNotice(t('agent.session.startedNewNotice'), 2200);
    }
    textareaRef.current?.focus();
  };

  const handleResumeSession = async (session: ChatSessionSummary) => {
    if (isStreamingHere || actingSessionId) return;
    if (session.active) {
      setHistoryOpen(false);
      return;
    }
    setActingSessionId(session.id);
    try {
      await resumeSession(activeScopeId, session.id);
      setHistoryOpen(false);
      showStatusNotice(
        t('agent.session.resumedNotice', {
          title: session.title || t('agent.session.untitled'),
        }),
        3200
      );
    } finally {
      setActingSessionId(null);
    }
  };

  // View/continue any library session inside the chat pane via pinChatScope
  // WITHOUT forcibly jumping the left reading card away unless user explicitly clicks jump-to-card.
  const handleSelectGroupSession = async (
    group: PluginChatSessionGroup,
    session: ChatSessionSummary,
    resolvedGroupLabel: string
  ) => {
    if (isStreamingHere || actingSessionId) return;
    const isAlreadyActive = group.scopeId === activeScopeId && session.active;
    if (isAlreadyActive) {
      setHistoryOpen(false);
      return;
    }
    setActingSessionId(session.id);
    try {
      if (group.scopeId === activeScopeId) {
        await resumeSession(activeScopeId, session.id);
      } else if (group.scopeId === defaultScopeId && !pinnedChatScope) {
        await resumeSession(group.scopeId, session.id);
      } else {
        await pinChatScope({
          scopeId: group.scopeId,
          sessionId: session.id,
          label: resolvedGroupLabel,
        });
      }
      setHistoryOpen(false);
      showStatusNotice(
        t('agent.session.resumedNotice', {
          title: session.title || t('agent.session.untitled'),
        }),
        3200
      );
    } finally {
      setActingSessionId(null);
    }
  };

  const handleJumpToGroupCard = async (
    group: PluginChatSessionGroup,
    session: ChatSessionSummary
  ) => {
    if (isStreamingHere || actingSessionId) return;
    setActingSessionId(session.id);
    try {
      if (pinnedChatScope) {
        await unpinChatScope();
      }
      await jumpToChatSession(
        plugin.id,
        group.scopeId,
        session.id,
        group.scopeKind,
        group.cardId
      );
      setHistoryOpen(false);
      showStatusNotice(
        t('agent.session.resumedNotice', {
          title: session.title || t('agent.session.untitled'),
        }),
        3200
      );
    } finally {
      setActingSessionId(null);
    }
  };

  const handleDeleteSession = async (scopeId: string, sessionId: string) => {
    if (actingSessionId) return;
    setActingSessionId(sessionId);
    try {
      await deleteSession(scopeId, sessionId);
    } finally {
      setActingSessionId(null);
    }
  };

  const handleQuoteSession = (
    groupLabel: string,
    session: ChatSessionSummary
  ) => {
    const title = session.title || t('agent.session.untitled');
    const preview = (session.preview || '').replace(/\r?\n+/g, ' ').trim();
    const snippet = preview
      ? t('agent.session.quoteSnippet', {
          label: groupLabel,
          title,
          preview,
        })
      : t('agent.session.quoteSnippetNoPreview', {
          label: groupLabel,
          title,
        });
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trimEnd()}\n\n${snippet}` : snippet;
      setCaretPos(next.length);
      return next;
    });
    setHistoryOpen(false);
    setManualMenu(null);
    setDismissedTriggerKey(null);
    window.requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  };

  useEffect(() => {
    if (streamingCardId) {
      setToolActivityCardId(streamingCardId);
    }
  }, [streamingCardId]);

  useEffect(() => {
    if (!strictInitializedRef.current && settings) {
      strictInitializedRef.current = true;
      setStrictGrounding(Boolean(settings.strictSourceGrounding));
    }
  }, [settings]);

  // Keep reasoningEffort aligned when user or AI updates preferences.defaultReasoningEffort
  useEffect(() => {
    setReasoningEffort(defaultReasoningEffort);
  }, [defaultReasoningEffort]);

  // Consume pendingAgentDraft (e.g. from InteractiveHtmlSandbox "让 AI 改进") only on the visible AgentPane
  useEffect(() => {
    if (!pendingAgentDraft) return;
    if (pendingAgentDraft.seq <= lastDraftSeqRef.current) return;
    const ta = textareaRef.current;
    if (!ta || ta.getClientRects().length === 0) return;

    lastDraftSeqRef.current = pendingAgentDraft.seq;
    const draftText = pendingAgentDraft.text;
    setInput(draftText);
    setCaretPos(draftText.length);
    setManualMenu(null);
    setDismissedTriggerKey(null);
    setPendingAgentDraft(null);
    window.requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (target) {
        target.focus();
        target.setSelectionRange(draftText.length, draftText.length);
      }
    });
  }, [pendingAgentDraft, setPendingAgentDraft]);

  // Load plugin reference files for @ mention menu & multi-source grounding sync
  const refreshReferences = () => {
    void listPluginReferences(plugin.id)
      .then((res) => {
        setPluginReferences(res.files);
        const valid = new Set(res.files.map((f) => f.name || f.filename));
        setMentionedRefNames((prev) => prev.filter((name) => valid.has(name)));
      })
      .catch(() => setPluginReferences([]));
  };

  useEffect(() => {
    let cancelled = false;
    setMentionedRefNames([]);
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) setPluginReferences(res.files);
      })
      .catch(() => {
        if (!cancelled) setPluginReferences([]);
      });

    const handleRefsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ pluginId?: string }>).detail;
      if (!detail?.pluginId || detail.pluginId === plugin.id) {
        void listPluginReferences(plugin.id)
          .then((res) => {
            if (!cancelled) {
              setPluginReferences(res.files);
              const valid = new Set(res.files.map((f) => f.name || f.filename));
              setMentionedRefNames((prev) => prev.filter((name) => valid.has(name)));
            }
          })
          .catch(() => {});
      }
    };
    window.addEventListener('learningos:refs-changed', handleRefsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('learningos:refs-changed', handleRefsChanged);
    };
  }, [plugin.id]);

  // Refresh reference list live whenever AI imports a web URL or links a reference
  useEffect(() => {
    if (referencesRevision === 0) return;
    let cancelled = false;
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) {
          setPluginReferences(res.files);
          const valid = new Set(res.files.map((f) => f.name || f.filename));
          setMentionedRefNames((prev) => prev.filter((name) => valid.has(name)));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [plugin.id, referencesRevision]);

  const enabledRefNames = useMemo(
    () =>
      pluginReferences
        .filter((r) => r.enabled !== false)
        .map((r) => r.name || r.filename),
    [pluginReferences]
  );

  const activeModelLabel = useMemo(() => {
    return settings?.primary?.model || t('agent.modelUnconfigured');
  }, [settings, t]);

  const handleFeedScroll = () => {
    const el = feedScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= 72;
  };

  useEffect(() => {
    isNearBottomRef.current = true;
    const el = feedScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeScopeId]);

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = feedScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    messages.length,
    streamingText,
    streamingReasoning,
    isStreamingHere,
    activeToolActivities.length,
    pendingToolProposals.length,
    proposalResults.length,
  ]);

  // Live 1s elapsed timer while streaming
  useEffect(() => {
    if (!isStreamingHere) {
      setElapsedSec(0);
      return;
    }
    const base = streamingStartedAt ?? Date.now();
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [isStreamingHere, streamingStartedAt]);

  // Open Thinking panel on fresh stream start, auto-collapse once answer text starts arriving
  useEffect(() => {
    if (isStreamingHere && !streamingText) {
      autoCollapsedForStreamRef.current = false;
      setThinkingExpanded(true);
    }
  }, [isStreamingHere, streamingStartedAt]);

  useEffect(() => {
    if (isStreamingHere && streamingText && !autoCollapsedForStreamRef.current) {
      autoCollapsedForStreamRef.current = true;
      setThinkingExpanded(false);
    }
  }, [isStreamingHere, streamingText]);

  // Keep live thinking stream scrolled to bottom when expanded
  useEffect(() => {
    if (thinkingExpanded && thinkingScrollRef.current) {
      thinkingScrollRef.current.scrollTop = thinkingScrollRef.current.scrollHeight;
    }
  }, [streamingReasoning, thinkingExpanded]);

  // Auto-prefill composer prompt when a paused video frame attachment arrives
  useEffect(() => {
    if (!pendingAgentAttachment) return;
    const ta = textareaRef.current;
    if (!ta || ta.getClientRects().length === 0) return;
    const suggested = pendingAgentAttachment.suggestedPrompt?.trim();
    if (suggested) {
      setInput((curr) => (curr.trim() ? curr : suggested));
      setCaretPos(suggested.length);
    }
    window.requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (node && node.getClientRects().length > 0) {
        node.focus();
        node.setSelectionRange(node.value.length, node.value.length);
      }
    });
  }, [pendingAgentAttachment]);

  // Global Esc to abort active stream cleanly (when popover is closed)
  const detectedTrigger = useMemo(
    () => detectInputTrigger(input, caretPos),
    [input, caretPos]
  );

  const triggerKey = detectedTrigger
    ? `${detectedTrigger.kind}:${detectedTrigger.start}`
    : null;

  const activePaletteKind: 'slash' | 'mention' | null = manualMenu
    ? manualMenu
    : detectedTrigger && triggerKey !== dismissedTriggerKey
      ? detectedTrigger.kind
      : null;

  const paletteQuery = manualMenu
    ? ''
    : (detectedTrigger?.query ?? '').trim().toLowerCase();

  useEffect(() => {
    setHighlightIdx(0);
  }, [activePaletteKind, paletteQuery]);

  useEffect(() => {
    if (activePaletteKind === 'mention') {
      refreshReferences();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePaletteKind]);

  useEffect(() => {
    if (!isStreamingHere) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (activePaletteKind) return; // Let textarea close popover first
      e.preventDefault();
      handleStopStream();
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStreamingHere, activePaletteKind, abortAgentStream]);

  // Filtered Slash Skills
  const filteredSkills = useMemo(() => {
    if (!paletteQuery) return skills;
    return skills.filter((s) => {
      const hay = `${s.command} ${s.name} ${s.description} ${s.category}`.toLowerCase();
      return hay.includes(paletteQuery);
    });
  }, [skills, paletteQuery]);

  // Filtered @ Mention Options grouped into 3 sections (Cards / References / Stickies)
  const mentionSections = useMemo(() => {
    const q = paletteQuery;

    const cardOptions: MentionOption[] = plugin.cards
      .filter((c) => c.id !== activeCard.id)
      .filter((c) => {
        if (!q) return true;
        return `${c.title} ${c.tag} ${c.summary}`.toLowerCase().includes(q);
      })
      .slice(0, 8)
      .map((card) => ({
        kind: 'card',
        id: `card:${card.id}`,
        label: card.title,
        sublabel: `#${card.tag || t('agent.defaultCardTag')}`,
        card,
      }));

    const refOptions: MentionOption[] = pluginReferences
      .filter((r) => {
        if (!q) return true;
        return `${r.name} ${r.filename}`.toLowerCase().includes(q);
      })
      .slice(0, 8)
      .map((r) => {
        const refName = r.name || r.filename;
        return {
          kind: 'ref',
          id: `ref:${refName}`,
          label: refName,
          sublabel:
            r.source === 'linked'
              ? t('agent.refLinked')
              : t('agent.refUploaded'),
          refName,
        };
      });

    const stickyOptions: MentionOption[] = stickies
      .filter((st) => {
        if (!q) return true;
        return `${st.title} ${st.text}`.toLowerCase().includes(q);
      })
      .slice(0, 6)
      .map((st) => ({
        kind: 'sticky',
        id: `sticky:${st.id}`,
        label: st.title || t('agent.untitledSticky'),
        sublabel: st.text.slice(0, 24),
        stickyId: st.id,
      }));

    return {
      cardOptions,
      refOptions,
      stickyOptions,
      flat: [...cardOptions, ...refOptions, ...stickyOptions],
    };
  }, [plugin.cards, activeCard.id, pluginReferences, stickies, paletteQuery, t]);

  const closePalette = () => {
    setManualMenu(null);
    if (triggerKey) {
      setDismissedTriggerKey(triggerKey);
    }
  };

  // Unified mobile/hardware back-button handling for AgentPane overlays
  useBackHandler(
    BACK_PRIORITY.POPOVER,
    Boolean(activePaletteKind || voiceMenuOpen || moreToolsOpen),
    () => {
      if (activePaletteKind) {
        closePalette();
        return true;
      }
      if (voiceMenuOpen) {
        setVoiceMenuOpen(false);
        return true;
      }
      if (moreToolsOpen) {
        setMoreToolsOpen(false);
        return true;
      }
      return false;
    }
  );

  // MobileBottomSheet already registers BACK_PRIORITY.MODAL on mobile; only register on desktop
  useBackHandler(BACK_PRIORITY.MODAL, isDesktop && historyOpen, () => {
    setHistoryOpen(false);
    return true;
  });

  // Auto-grow mobile capsule textarea smoothly up to 112px in auto mode, or apply custom dragged height
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (isDesktop) {
      ta.style.height = '';
      return;
    }
    if (activeCustomComposerHeight !== null) {
      ta.style.height = `${Math.max(40, activeCustomComposerHeight - 36)}px`;
      return;
    }
    ta.style.height = 'auto';
    const nextHeight = Math.min(112, Math.max(36, ta.scrollHeight));
    ta.style.height = `${nextHeight}px`;
  }, [input, isDesktop, activeCustomComposerHeight]);

  const stripTriggerFromInput = () => {
    if (!detectedTrigger) return;
    const before = input.slice(0, detectedTrigger.start);
    const after = input.slice(detectedTrigger.end);
    const nextText = `${before}${after}`;
    setInput(nextText);
    setCaretPos(before.length);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(before.length, before.length);
      }
    });
  };

  const handleSelectSkill = (skill: LearningSkillDefinition) => {
    stripTriggerFromInput();
    setManualMenu(null);
    setDismissedTriggerKey(null);

    if (skill.localAction === 'clear_chat') {
      void handleStartNewSession(true);
      return;
    }

    if (skill.localAction === 'resume_chat') {
      setActiveSkill(null);
      openHistoryPopover();
      return;
    }

    if (skill.localAction === 'compact_chat') {
      setActiveSkill(null);
      void handleRunCompact();
      textareaRef.current?.focus();
      return;
    }

    setActiveSkill(skill);
    if (
      skill.preferredMode === 'explain' ||
      skill.preferredMode === 'socratic' ||
      skill.preferredMode === 'quiz'
    ) {
      setMode(skill.preferredMode);
    }
    textareaRef.current?.focus();
  };

  const handleSelectMention = (opt: MentionOption) => {
    stripTriggerFromInput();
    setManualMenu(null);
    setDismissedTriggerKey(null);

    if (opt.kind === 'card') {
      setCompareCard(opt.card.id);
    } else if (opt.kind === 'ref') {
      setMentionedRefNames((prev) =>
        prev.includes(opt.refName) ? prev : [...prev, opt.refName]
      );
    } else if (opt.kind === 'sticky') {
      setMentionedStickyIds((prev) =>
        prev.includes(opt.stickyId) ? prev : [...prev, opt.stickyId]
      );
    }
    textareaRef.current?.focus();
  };

  const prepareOutgoingPayload = (
    overrideMessage?: string,
    overrideMode?: AgentChatRequest['mode']
  ): SendAgentMessageOpts | null => {
    const rawText = (overrideMessage ?? input).trim();

    // Direct typed `/clear` shortcut — archives previous session cleanly
    if (!overrideMessage && rawText === '/clear') {
      setInput('');
      void handleStartNewSession(true);
      return null;
    }

    // Direct typed `/resume` shortcut — opens chat history popover cleanly
    if (!overrideMessage && rawText === '/resume') {
      setInput('');
      setActiveSkill(null);
      setManualMenu(null);
      openHistoryPopover();
      return null;
    }

    // Direct typed `/compact` shortcut
    if (!overrideMessage && rawText === '/compact') {
      setInput('');
      setActiveSkill(null);
      setManualMenu(null);
      void handleRunCompact();
      return null;
    }

    // Auto-recognize inline typed `/cmd rest` if no skill chip is pinned yet
    let resolvedSkill = activeSkill;
    let effectiveMessage = rawText;
    if (!overrideMessage && !resolvedSkill && rawText.startsWith('/')) {
      const cmdMatch = /^(\/[^\s]+)(?:\s+([\s\S]*))?$/.exec(rawText);
      if (cmdMatch) {
        const matched = skills.find(
          (s) => s.command.toLowerCase() === cmdMatch[1].toLowerCase()
        );
        if (matched) {
          if (matched.localAction === 'clear_chat') {
            setInput('');
            void handleStartNewSession(true);
            return null;
          }
          if (matched.localAction === 'resume_chat') {
            setInput('');
            openHistoryPopover();
            return null;
          }
          if (matched.localAction === 'compact_chat') {
            setInput('');
            void handleRunCompact();
            return null;
          }
          resolvedSkill = matched;
          effectiveMessage = (cmdMatch[2] ?? '').trim();
        }
      }
    }

    if (!effectiveMessage && resolvedSkill) {
      effectiveMessage = t('agent.skillFallbackMsg', {
        command: resolvedSkill.command,
        name: resolvedSkill.name,
      });
    }

    const attachmentToSend = !overrideMessage ? pendingAgentAttachment : null;

    if (!effectiveMessage && attachmentToSend) {
      effectiveMessage =
        attachmentToSend.suggestedPrompt?.trim() ||
        t('agent.attachmentDefaultPrompt');
    }

    if (!effectiveMessage) return null;

    const effectiveMode =
      overrideMode ?? resolvedSkill?.preferredMode ?? mode;
    if (
      !overrideMode &&
      (resolvedSkill?.preferredMode === 'explain' ||
        resolvedSkill?.preferredMode === 'socratic' ||
        resolvedSkill?.preferredMode === 'quiz')
    ) {
      setMode(resolvedSkill.preferredMode);
    }

    const refsToSend =
      mentionedRefNames.length > 0 ? [...mentionedRefNames] : undefined;
    const stickiesToSend =
      mentionedStickyIds.length > 0 ? [...mentionedStickyIds] : undefined;
    const skillCmd = resolvedSkill?.command;

    if (!overrideMessage) {
      setInput('');
      setCaretPos(0);
      setActiveSkill(null);
      setMentionedRefNames([]);
      setMentionedStickyIds([]);
      setManualMenu(null);
      setDismissedTriggerKey(null);
      if (attachmentToSend) {
        setPendingAgentAttachment(null);
      }
    }

    return {
      message: effectiveMessage,
      mode: effectiveMode,
      chatScopeId: activeScopeId,
      compareCardId: compareCard?.id,
      frameDataUrl: attachmentToSend?.dataUrl,
      videoTimestampSec: attachmentToSend?.videoTimestampSec,
      skillCommand: skillCmd,
      mentionedRefNames: refsToSend,
      mentionedStickyIds: stickiesToSend,
      enabledRefNames: pluginReferences.length > 0 ? enabledRefNames : undefined,
      strictGrounding: strictGrounding || undefined,
      reasoningEffort,
    };
  };

  const handleComposerFiles = async (files: File[]) => {
    if (files.length === 0 || uploadingComposerFile) return;
    const imageFiles = files.filter((f) => isImageFile(f));
    const docFiles = files.filter((f) => !isImageFile(f));

    // Primary pasted/dropped image goes directly into pendingAgentAttachment (resized <=1440px)
    const primaryImage = imageFiles[0];
    const extraFilesToUpload = [...docFiles, ...imageFiles.slice(1)];

    if (primaryImage) {
      try {
        const dataUrl = await encodeImageFileToDataUrl(primaryImage, 1440);
        const label =
          primaryImage.name?.trim() || t('agent.attach.pastedImageLabel');
        setPendingAgentAttachment({ dataUrl, label });
        if (extraFilesToUpload.length === 0) {
          showStatusNotice(
            t('agent.attach.imageAttachedNotice', { name: label }),
            2800
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showStatusNotice(t('agent.attach.uploadError', { error: msg }), 4800);
      }
    }

    if (extraFilesToUpload.length > 0) {
      setUploadingComposerFile(true);
      try {
        const uploadedNames: string[] = [];
        for (const file of extraFilesToUpload) {
          const item = await uploadReferenceFile(plugin.id, file);
          const name = item.name || item.filename || file.name;
          if (name) uploadedNames.push(name);
        }
        if (uploadedNames.length > 0) {
          setMentionedRefNames((prev) => {
            const set = new Set(prev);
            for (const name of uploadedNames) set.add(name);
            return Array.from(set);
          });
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('learningos:refs-changed', {
                detail: { pluginId: plugin.id },
              })
            );
          }
          refreshReferences();
          showStatusNotice(
            uploadedNames.length === 1
              ? t('agent.attach.uploadedOneNotice', { name: uploadedNames[0] })
              : t('agent.attach.uploadedManyNotice', {
                  count: uploadedNames.length,
                }),
            3600
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showStatusNotice(t('agent.attach.uploadError', { error: msg }), 4800);
      } finally {
        setUploadingComposerFile(false);
      }
    }
    textareaRef.current?.focus();
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const files: File[] = [];
    if (dt.files && dt.files.length > 0) {
      for (const f of Array.from(dt.files)) {
        files.push(f);
      }
    } else if (dt.items && dt.items.length > 0) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    void handleComposerFiles(files);
  };

  const hasOsFilesTransfer = (e: React.DragEvent): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  };

  const handleComposerDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasOsFilesTransfer(e)) return;
    e.preventDefault();
    composerDragDepthRef.current += 1;
    setIsComposerFileDragOver(true);
  };

  const handleComposerDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasOsFilesTransfer(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleComposerDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasOsFilesTransfer(e)) return;
    composerDragDepthRef.current = Math.max(0, composerDragDepthRef.current - 1);
    if (composerDragDepthRef.current === 0) {
      setIsComposerFileDragOver(false);
    }
  };

  const handleComposerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasOsFilesTransfer(e)) return;
    e.preventDefault();
    e.stopPropagation();
    composerDragDepthRef.current = 0;
    setIsComposerFileDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      void handleComposerFiles(files);
    }
  };

  const handleSend = (
    overrideMessage?: string,
    overrideMode?: AgentChatRequest['mode']
  ) => {
    const payload = prepareOutgoingPayload(overrideMessage, overrideMode);
    if (!payload) return;
    historyNavIdxRef.current = -1;
    historyDraftRef.current = '';
    if (!isDesktop) {
      setMoreToolsOpen(false);
    }
    isNearBottomRef.current = true;

    const modelSupportsVision = Boolean(
      settings?.primarySupportsVision || settings?.vision?.enabled
    );
    const activeCardHasInk = Boolean(cardInkAwareness[activeCard.id]);
    const shouldCaptureDesktopView =
      !payload.frameDataUrl &&
      isDesktopApp() &&
      modelSupportsVision &&
      (activeCardHasInk || VISUAL_SIGHT_CUE_RE.test(payload.message));

    if (!shouldCaptureDesktopView) {
      void sendAgentMessage(payload);
      return;
    }

    // Silent In-App Sight on Desktop: captures MarkLoop's own window cleanly when vision cues/ink apply
    void (async () => {
      try {
        const captured = await captureCurrentView();
        if (captured.ok && captured.dataUrl) {
          await sendAgentMessage({ ...payload, frameDataUrl: captured.dataUrl });
          return;
        }
      } catch {
        // Fall through to text-only send
      }
      await sendAgentMessage(payload);
    })();
  };

  const handleQueueMessage = () => {
    const payload = prepareOutgoingPayload();
    if (!payload) return;
    historyNavIdxRef.current = -1;
    historyDraftRef.current = '';
    enqueueAgentMessage(payload, activeScopeId);
    textareaRef.current?.focus();
  };

  const handleEditUserMessage = async (idx: number, content: string) => {
    if (rewinding || isStreamingHere) return;
    setRewinding(true);
    try {
      await rewindChat(activeScopeId, idx);
      setInput(content);
      setCaretPos(content.length);
      setManualMenu(null);
      setDismissedTriggerKey(null);
      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(content.length, content.length);
        }
      });
    } finally {
      setRewinding(false);
    }
  };

  const handleRewindToTurn = async (keepCount: number) => {
    if (rewinding || isStreamingHere) return;
    setRewinding(true);
    try {
      await rewindChat(activeScopeId, keepCount);
    } finally {
      setRewinding(false);
    }
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const temp = document.createElement('textarea');
      temp.value = content;
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(temp);
      }
    }
    setCopiedMsgId(msgId);
    if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current);
    actionTimerRef.current = window.setTimeout(() => {
      setCopiedMsgId((curr) => (curr === msgId ? null : curr));
    }, 1800);
  };

  const handleSaveReplyAsCard = async (msgId: string, content: string) => {
    const headingMatch = /^#{1,3}\s+(.+)$/m.exec(content);
    const derivedTitle = (
      headingMatch?.[1]?.replace(/[*_`[\]]/g, '').trim() ||
      t('agent.msg.saveCardTitlePrefix', { card: activeCard.title })
    ).slice(0, 64);

    const firstPlainLine =
      content
        .split(/\r?\n/)
        .map((line) => line.replace(/^#+\s*|[-*>\d.]+\s*|[*_`]/g, '').trim())
        .find((line) => line.length >= 6) || derivedTitle;

    const created = await addCard(plugin.id, {
      title: derivedTitle,
      tag: t('agent.msg.saveCardTag'),
      summary: firstPlainLine.slice(0, 110),
      renderKind: 'markdown',
      content,
      accent: activeCard.accent || 'cream',
      bentoSpan: 'square',
      estimatedMinutes: 5,
    });
    if (created) {
      setSavedCardMsgId(msgId);
      if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current);
      actionTimerRef.current = window.setTimeout(() => {
        setSavedCardMsgId((curr) => (curr === msgId ? null : curr));
      }, 2200);
    }
  };

  const handlePinReplySticky = async (msgId: string, content: string) => {
    const body = content.replace(/\s+/g, ' ').trim().slice(0, 260);
    await addSticky(activeCard.title, body, activeCard.accent, plugin.id, activeCard.id);
    setPinnedStickyMsgId(msgId);
    if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current);
    actionTimerRef.current = window.setTimeout(() => {
      setPinnedStickyMsgId((curr) => (curr === msgId ? null : curr));
    }, 2000);
  };

  const handleRegenerateAssistant = async (assistantIdx: number) => {
    if (rewinding || isStreamingHere) return;
    let prevUserIdx = -1;
    for (let j = assistantIdx - 1; j >= 0; j -= 1) {
      if (messages[j].role === 'user') {
        prevUserIdx = j;
        break;
      }
    }
    if (prevUserIdx < 0) return;
    const promptText = messages[prevUserIdx].content;
    setRewinding(true);
    try {
      await rewindChat(activeScopeId, prevUserIdx);
    } finally {
      setRewinding(false);
    }
    isNearBottomRef.current = true;
    void sendAgentMessage({
      message: promptText,
      mode,
      chatScopeId: activeScopeId,
      compareCardId: compareCard?.id,
      enabledRefNames: pluginReferences.length > 0 ? enabledRefNames : undefined,
      strictGrounding: strictGrounding || undefined,
      reasoningEffort,
    });
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    // Handle active / or @ popover navigation first
    if (activePaletteKind) {
      const listLen =
        activePaletteKind === 'slash'
          ? filteredSkills.length
          : mentionSections.flat.length;

      if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
        return;
      }
      if (listLen > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setHighlightIdx((idx) => (idx + 1) % listLen);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setHighlightIdx((idx) => (idx - 1 + listLen) % listLen);
          return;
        }
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
          e.preventDefault();
          const safeIdx = Math.min(highlightIdx, listLen - 1);
          if (activePaletteKind === 'slash') {
            handleSelectSkill(filteredSkills[safeIdx]);
          } else {
            handleSelectMention(mentionSections.flat[safeIdx]);
          }
          return;
        }
      }
    }

    // ArrowUp / ArrowDown sent-message history recall (strictly when no slash/@ popup is open)
    if (
      !activePaletteKind &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      if (e.key === 'ArrowUp' && sentHistory.length > 0) {
        const ta = e.currentTarget;
        const val = ta.value;
        const selStart = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? 0;
        const onFirstLine =
          selStart === selEnd && !val.slice(0, selStart).includes('\n');
        if (historyNavIdxRef.current !== -1 || val.length === 0 || onFirstLine) {
          e.preventDefault();
          let nextIdx: number;
          if (historyNavIdxRef.current === -1) {
            historyDraftRef.current = input;
            nextIdx = sentHistory.length - 1;
          } else {
            nextIdx = Math.max(
              0,
              Math.min(historyNavIdxRef.current - 1, sentHistory.length - 1)
            );
          }
          historyNavIdxRef.current = nextIdx;
          const recalled = sentHistory[nextIdx];
          const recalledTrigger = detectInputTrigger(recalled, recalled.length);
          setInput(recalled);
          setCaretPos(recalled.length);
          setManualMenu(null);
          setDismissedTriggerKey(
            recalledTrigger
              ? `${recalledTrigger.kind}:${recalledTrigger.start}`
              : null
          );
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.setSelectionRange(recalled.length, recalled.length);
            }
          });
          return;
        }
      }

      if (e.key === 'ArrowDown' && historyNavIdxRef.current !== -1) {
        const ta = e.currentTarget;
        const val = ta.value;
        const selStart = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? 0;
        const onLastLine =
          selStart === selEnd && !val.slice(selStart).includes('\n');
        if (onLastLine) {
          e.preventDefault();
          const nextIdx = historyNavIdxRef.current + 1;
          let nextVal: string;
          if (nextIdx >= sentHistory.length) {
            historyNavIdxRef.current = -1;
            nextVal = historyDraftRef.current;
          } else {
            historyNavIdxRef.current = nextIdx;
            nextVal = sentHistory[nextIdx];
          }
          const nextTrigger = detectInputTrigger(nextVal, nextVal.length);
          setInput(nextVal);
          setCaretPos(nextVal.length);
          setManualMenu(null);
          setDismissedTriggerKey(
            nextTrigger ? `${nextTrigger.kind}:${nextTrigger.start}` : null
          );
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.setSelectionRange(nextVal.length, nextVal.length);
            }
          });
          return;
        }
      }
    }

    if (e.key === 'Escape' && isStreamingHere) {
      e.preventDefault();
      handleStopStream();
      return;
    }

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && isStreamingHere) {
      e.preventDefault();
      handleQueueMessage();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const quickPrompts = useMemo(() => {
    if (compareCard) {
      return [
        t('agent.quickPromptCompare1', {
          active: activeCard.title,
          compare: compareCard.title,
        }),
        t('agent.quickPromptCompare2'),
      ];
    }
    return [t('agent.quickPrompt1'), t('agent.quickPrompt2')];
  }, [activeCard.title, compareCard, t]);

  const resolvedMentionedStickies = useMemo(
    () =>
      mentionedStickyIds
        .map((id) => stickies.find((st) => st.id === id))
        .filter((st): st is NonNullable<typeof st> => Boolean(st)),
    [mentionedStickyIds, stickies]
  );

  const hasContextChips =
    Boolean(activeSkill) ||
    Boolean(compareCard) ||
    mentionedRefNames.length > 0 ||
    resolvedMentionedStickies.length > 0;

  const handleApproveProposal = async (proposalId: string, toolName: string) => {
    if (actingProposalId) return;
    setActingProposalId(proposalId);
    try {
      const res = await approveToolProposal(proposalId, { runSample: true });
      const formattedOutput = res?.runResult
        ? typeof res.runResult.output === 'string'
          ? res.runResult.output
          : typeof res.runResult.stdout === 'string'
            ? res.runResult.stdout
            : JSON.stringify(res.runResult, null, 2)
        : t('agent.proposalApprovedFallback');
      setProposalResults((prev) => [
        ...prev.slice(-3),
        {
          id: `${proposalId}-${Date.now()}`,
          name: res?.tool?.name || toolName,
          status: 'approved',
          output: formattedOutput.slice(0, 1200),
        },
      ]);
    } finally {
      setActingProposalId(null);
    }
  };

  const handleRejectProposal = async (proposalId: string, toolName: string) => {
    if (actingProposalId) return;
    setActingProposalId(proposalId);
    try {
      await rejectToolProposal(proposalId);
      setProposalResults((prev) => [
        ...prev.slice(-3),
        {
          id: `${proposalId}-${Date.now()}`,
          name: toolName,
          status: 'rejected',
          output: t('agent.proposalRejectedFallback'),
        },
      ]);
    } finally {
      setActingProposalId(null);
    }
  };

  const currentEffortMeta =
    REASONING_EFFORT_CYCLE.find((item) => item.id === reasoningEffort) ??
    REASONING_EFFORT_CYCLE[1];

  const currentVoiceMeta =
    TUTOR_VOICE_OPTIONS.find((item) => item.id === tutorStyle) ??
    TUTOR_VOICE_OPTIONS[0];

  const cycleReasoningEffort = () => {
    const idx = REASONING_EFFORT_CYCLE.findIndex((item) => item.id === reasoningEffort);
    const next = REASONING_EFFORT_CYCLE[(idx + 1) % REASONING_EFFORT_CYCLE.length];
    setReasoningEffort(next.id);
  };

  const currentModeMeta =
    MODE_OPTIONS.find((item) => item.id === mode) ?? MODE_OPTIONS[0];

  const mobileScopeShortLabel = pinnedChatScope
    ? pinnedScopeLabel
    : chatScopeMode === 'plugin'
      ? t('agent.scope.pluginBtn')
      : t('agent.scope.cardBtn');

  const hasNonDefaultReasoning = reasoningEffort !== defaultReasoningEffort;
  const hasNonDefaultVoice = tutorStyle !== 'default';
  const hasMobileActiveChips =
    Boolean(pendingAgentAttachment) ||
    hasContextChips ||
    hasNonDefaultReasoning ||
    hasNonDefaultVoice;
  const hasMobileNonDefaultTools =
    hasMobileActiveChips ||
    activePaletteKind !== null ||
    agentComposerHeightPx !== null;

  const handleToggleMobileHeader = () => {
    if (keyboardOpen) {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setHeaderDragHeightPx(null);
      setAgentHeaderExpanded(true);
      return;
    }
    setHeaderDragHeightPx(null);
    setAgentHeaderExpanded(!agentHeaderExpanded);
  };

  const hasDraftToSend =
    input.trim().length > 0 ||
    activeSkill !== null ||
    pendingAgentAttachment !== null;

  const renderHistoryBody = (isMobileSheet: boolean) => (
    <>
      {/* 2-Tab Switcher: Current Scope vs Full Library Grouped by Card */}
      <div
        className={
          isMobileSheet
            ? 'mb-3 p-1 rounded-xl border border-current/25 bg-[var(--bg-muted)] grid grid-cols-2 gap-1.5'
            : 'px-2 py-1.5 border-b border-current/25 bg-[var(--bg-muted)] grid grid-cols-2 gap-1'
        }
      >
        <button
          type="button"
          data-testid="history-tab-current"
          onClick={() => setHistoryTab('current')}
          className={`${
            isMobileSheet ? 'min-h-[38px] px-2.5 py-1.5 text-xs' : 'px-2 py-1 text-[10.5px]'
          } rounded-lg border font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${
            historyTab === 'current'
              ? 'border-current fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
              : 'border-current/35 fill-paper opacity-75 hover:opacity-100'
          }`}
        >
          <span className="truncate">{t('agent.session.tabCurrent')}</span>
          <span className="px-1 rounded border border-current/40 fill-paper text-[9px] font-mono leading-tight shrink-0">
            {sessions.length}
          </span>
        </button>
        <button
          type="button"
          data-testid="history-tab-library"
          onClick={() => {
            setHistoryTab('library');
            void refreshLibraryGroups();
          }}
          className={`${
            isMobileSheet ? 'min-h-[38px] px-2.5 py-1.5 text-xs' : 'px-2 py-1 text-[10.5px]'
          } rounded-lg border font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${
            historyTab === 'library'
              ? 'border-current fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
              : 'border-current/35 fill-paper opacity-75 hover:opacity-100'
          }`}
        >
          <span className="truncate">{t('agent.session.tabLibrary')}</span>
          <span className="px-1 rounded border border-current/40 fill-paper text-[9px] font-mono leading-tight shrink-0">
            {totalLibrarySessions}
          </span>
        </button>
      </div>

      <div
        className={
          isMobileSheet
            ? 'space-y-2'
            : 'p-2 space-y-1.5 max-h-[310px] overflow-y-auto overflow-x-hidden ink-scroll'
        }
      >
        {historyTab === 'current' ? (
          sessions.length === 0 ? (
            <div className="py-5 px-2 text-center text-[11px] font-bold opacity-75 leading-relaxed">
              {t('agent.session.empty')}
            </div>
          ) : (
            sessions.map((sess) => {
              const busy = actingSessionId === sess.id;
              return (
                <div
                  key={sess.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleResumeSession(sess)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleResumeSession(sess);
                    }
                  }}
                  title={t('agent.session.resumeTitle')}
                  className={`rounded-xl border-[1.5px] ${
                    isMobileSheet ? 'p-2.5' : 'p-2'
                  } transition-colors cursor-pointer space-y-1 min-w-0 touch-manipulation ${
                    sess.active
                      ? 'border-current fill-mint shadow-[2px_2px_0_var(--shadow-ink)]'
                      : 'border-current/60 bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5 min-w-0">
                    <div className="min-w-0 flex items-center gap-1 flex-1">
                      {sess.active && (
                        <span className="px-1 py-[1px] rounded border border-current fill-paper text-[9px] font-black shrink-0">
                          {t('agent.session.activeBadge')}
                        </span>
                      )}
                      <span className="text-[11.5px] font-black truncate">
                        {sess.title || t('agent.session.untitled')}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy || isStreamingHere}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteSession(activeScopeId, sess.id);
                      }}
                      aria-label={t('agent.session.deleteAria')}
                      title={t('agent.session.deleteAria')}
                      className={`${
                        isMobileSheet ? 'p-1.5' : 'p-0.5'
                      } rounded border border-current/40 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation`}
                    >
                      {busy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                    </button>
                  </div>

                  {sess.preview && (
                    <p className="m-0 text-[10.5px] font-medium opacity-80 line-clamp-2 leading-snug break-words">
                      {sess.preview}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[9.5px] font-bold opacity-70">
                    <span>
                      {t('agent.session.msgCount', {
                        count: sess.messageCount,
                      })}
                    </span>
                    <span>{formatSessionTime(sess.updatedAt, locale)}</span>
                  </div>
                </div>
              );
            })
          )
        ) : loadingLibraryGroups && pluginChatGroups.length === 0 ? (
          <div className="py-6 px-2 text-center text-[11px] font-bold opacity-75 inline-flex items-center justify-center gap-1.5 w-full">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>{t('agent.session.libraryLoading')}</span>
          </div>
        ) : pluginChatGroups.length === 0 ? (
          <div className="py-5 px-2 text-center text-[11px] font-bold opacity-75 leading-relaxed">
            {t('agent.session.libraryEmpty')}
          </div>
        ) : (
          <div className="space-y-2.5 min-w-0">
            {pluginChatGroups.map((group) => {
              const resolvedGroupLabel =
                group.scopeKind === 'plugin'
                  ? t('agent.scope.pluginGroupLabel')
                  : (group.cardId && cardTitleById.get(group.cardId)) ||
                    group.label;
              return (
                <div
                  key={group.scopeId}
                  data-testid={`history-group-${group.scopeKind}`}
                  className="space-y-1 min-w-0"
                >
                  <div className="flex items-center justify-between gap-1.5 px-1 text-[10px] font-black opacity-85 min-w-0">
                    <span className="inline-flex items-center gap-1 min-w-0 truncate">
                      {group.scopeKind === 'plugin' ? (
                        <Link2 className="w-3 h-3 shrink-0" />
                      ) : (
                        <FileText className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{resolvedGroupLabel}</span>
                    </span>
                    <span className="px-1 rounded border border-current/35 fill-paper text-[9px] font-mono shrink-0">
                      {group.sessions.length}
                    </span>
                  </div>

                  <div className="space-y-1 min-w-0">
                    {group.sessions.map((sess) => {
                      const busy = actingSessionId === sess.id;
                      const isCurrentActive =
                        group.scopeId === activeScopeId && sess.active;
                      return (
                        <div
                          key={`${group.scopeId}:${sess.id}`}
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            void handleSelectGroupSession(
                              group,
                              sess,
                              resolvedGroupLabel
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleSelectGroupSession(
                                group,
                                sess,
                                resolvedGroupLabel
                              );
                            }
                          }}
                          title={t('agent.session.viewChatTitle')}
                          className={`rounded-xl border-[1.5px] ${
                            isMobileSheet ? 'p-2.5' : 'p-2'
                          } transition-colors cursor-pointer space-y-1 min-w-0 touch-manipulation ${
                            isCurrentActive
                              ? 'border-current fill-mint shadow-[2px_2px_0_var(--shadow-ink)]'
                              : 'border-current/60 bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5 min-w-0">
                            <div className="min-w-0 flex items-center gap-1 flex-1">
                              {isCurrentActive && (
                                <span className="px-1 py-[1px] rounded border border-current fill-paper text-[9px] font-black shrink-0">
                                  {t('agent.session.activeBadge')}
                                </span>
                              )}
                              <span className="text-[11.5px] font-black truncate">
                                {sess.title || t('agent.session.untitled')}
                              </span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {group.scopeKind === 'card' &&
                                group.cardId &&
                                group.cardId !== activeCard.id && (
                                  <button
                                    type="button"
                                    disabled={busy || isStreamingHere}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleJumpToGroupCard(group, sess);
                                    }}
                                    title={t('agent.session.openCardBtnTitle')}
                                    aria-label={t('agent.session.openCardBtnTitle')}
                                    className={`${
                                      isMobileSheet ? 'p-1.5' : 'p-0.5'
                                    } rounded border border-current/55 fill-paper hover:bg-[var(--fill-cream)] cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation`}
                                  >
                                    <BookOpen className="w-3 h-3" />
                                  </button>
                                )}
                              <button
                                type="button"
                                data-testid="history-quote-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleQuoteSession(
                                    resolvedGroupLabel,
                                    sess
                                  );
                                }}
                                title={t('agent.session.quoteTitle')}
                                className={`${
                                  isMobileSheet ? 'px-2 py-1' : 'px-1.5 py-0.5'
                                } rounded border border-current/55 fill-sky hover:bg-[var(--fill-cream)] text-[9.5px] font-black inline-flex items-center gap-0.5 cursor-pointer shrink-0 touch-manipulation`}
                              >
                                <Quote className="w-2.5 h-2.5 shrink-0" />
                                <span>{t('agent.session.quoteBtn')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || isStreamingHere}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteSession(
                                    group.scopeId,
                                    sess.id
                                  );
                                }}
                                aria-label={t('agent.session.deleteAria')}
                                title={t('agent.session.deleteAria')}
                                className={`${
                                  isMobileSheet ? 'p-1.5' : 'p-0.5'
                                } rounded border border-current/40 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation`}
                              >
                                {busy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </div>

                          {sess.preview && (
                            <p className="m-0 text-[10.5px] font-medium opacity-80 line-clamp-2 leading-snug break-words">
                              {sess.preview}
                            </p>
                          )}

                          <div className="flex items-center justify-between gap-2 text-[9.5px] font-bold opacity-70">
                            <span>
                              {t('agent.session.msgCount', {
                                count: sess.messageCount,
                              })}
                            </span>
                            <span>
                              {formatSessionTime(sess.updatedAt, locale)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  const renderToolActivityStrip = (live: boolean) => {
    if (activeToolActivities.length === 0) return null;
    if (!live && toolActivityCardId !== activeScopeId) return null;
    return (
      <div className="w-full min-w-0">
        <button
          type="button"
          onClick={() => setXrayOpen(true)}
          title={t('agent.xrayTitle')}
          className="w-full text-left rounded-xl border-[1.5px] border-dashed border-current/65 bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)] px-2 py-1.5 transition-colors cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between gap-1.5 text-[10px] font-black">
            <span className="inline-flex items-center gap-1">
              <Wrench className="w-3 h-3 shrink-0" />
              {live
                ? t('agent.toolsRunning', { count: activeToolActivities.length })
                : t('agent.toolsUsed', { count: activeToolActivities.length })}
            </span>
            <span className="underline opacity-75 shrink-0">
              {t('agent.openXray')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {activeToolActivities.map((act) => {
              const label = formatToolLabel(act.name, locale);
              const pillFill =
                act.status === 'running'
                  ? 'fill-cream'
                  : act.status === 'ok'
                    ? 'fill-mint'
                    : 'fill-coral';
              return (
                <span
                  key={act.id}
                  title={`${act.name}: ${act.summary}`}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/65 text-[10px] font-extrabold max-w-full ${pillFill}`}
                >
                  {act.status === 'running' ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                  ) : act.status === 'ok' ? (
                    <CheckCircle2 className="w-2.5 h-2.5 em-green shrink-0" />
                  ) : (
                    <AlertCircle className="w-2.5 h-2.5 em-red shrink-0" />
                  )}
                  <span className="font-black shrink-0">{label}</span>
                  {act.summary && (
                    <span className="truncate opacity-80 max-w-[140px]">
                      {act.summary}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </button>
      </div>
    );
  };

  return (
    <div
      ref={paneRootRef}
      className="flex flex-col h-full min-h-0 min-w-0 max-w-full overflow-hidden relative fill-paper"
    >
      {isDesktop ? (
        <>
          {/* Compact Persona, Live Connection & Chat Scope Mode Header */}
          {!compactHeader && (
            <div className="px-2.5 py-2 [@media(max-height:680px)]:py-1 border-b-2 border-current bg-[var(--bg-muted)] shrink-0 min-w-0 max-w-full overflow-hidden space-y-1.5 [@media(max-height:680px)]:space-y-1">
              <div className="flex items-center justify-between gap-1.5 min-w-0 max-w-full">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-xs font-black truncate">{plugin.tutorPersona}</span>
                  </div>
                  <div className="text-[10px] font-bold opacity-70 truncate [@media(max-height:680px)]:hidden">
                    {activeModelLabel}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {hasTelemetry && (
                    <span
                      className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border-[1.5px] border-current fill-mint text-[10px] font-black shrink-0"
                      title={t('agent.telemetryTitle')}
                    >
                      <Activity className="w-2.5 h-2.5" />
                      {t('agent.telemetryBadge')}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isStreamingHere}
                    onClick={() => void handleStartNewSession(false)}
                    title={t('agent.session.newTitle')}
                    className="min-h-[38px] lg:min-h-0 px-2 lg:px-1.5 py-1.5 lg:py-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-mint)] text-[11px] lg:text-[10px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                    <span>{t('agent.session.newBtn')}</span>
                  </button>
                  <button
                    ref={historyTriggerRef}
                    type="button"
                    data-testid="agent-history-btn"
                    onClick={() => {
                      if (historyOpen) {
                        setHistoryOpen(false);
                      } else {
                        openHistoryPopover();
                      }
                    }}
                    title={t('agent.session.historyTitle')}
                    className={`min-h-[38px] lg:min-h-0 px-2 lg:px-1.5 py-1.5 lg:py-1 rounded-lg border text-[11px] lg:text-[10px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer shrink-0 touch-manipulation ${
                      historyOpen
                        ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'border-current/55 fill-paper hover:bg-[var(--fill-cream)]'
                    }`}
                  >
                    <History className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                    <span>{t('agent.session.historyBtn')}</span>
                    {(sessions.length > 0 || totalLibrarySessions > 0) && (
                      <span className="px-1 rounded border border-current/45 fill-cream text-[9px] font-mono leading-tight">
                        {sessions.length > 0 ? sessions.length : totalLibrarySessions}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* 2-Pill Chat Scope Switcher: Per-Card vs Continuous Cross-Card Library Thread */}
              <div
                data-testid="agent-scope-switcher"
                className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 max-w-full"
              >
                <div
                  role="group"
                  aria-label={t('agent.scope.pluginBtn')}
                  className="inline-flex items-center p-0.5 rounded-lg border-[1.5px] border-current fill-paper gap-0.5 max-w-full shrink-0"
                >
                  <button
                    type="button"
                    data-testid="agent-scope-card"
                    onClick={() => {
                      if (pinnedChatScope) void unpinChatScope();
                      void setPluginChatScopeMode(plugin.id, 'card');
                    }}
                    title={t('agent.scope.cardTitle')}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      chatScopeMode === 'card' && !pinnedChatScope
                        ? 'border border-current fill-sky shadow-[1px_1px_0_var(--shadow-ink)]'
                        : 'border border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <FileText className="w-2.5 h-2.5 shrink-0" />
                    <span>{t('agent.scope.cardBtn')}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="agent-scope-plugin"
                    onClick={() => {
                      if (pinnedChatScope) void unpinChatScope();
                      void setPluginChatScopeMode(plugin.id, 'plugin');
                    }}
                    title={t('agent.scope.pluginTitle')}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      chatScopeMode === 'plugin' && !pinnedChatScope
                        ? 'border border-current fill-lilac shadow-[1px_1px_0_var(--shadow-ink)]'
                        : 'border border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <Link2 className="w-2.5 h-2.5 shrink-0" />
                    <span>{t('agent.scope.pluginBtn')}</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="agent-pin-scope-toggle"
                  onClick={() => {
                    if (pinnedChatScope) {
                      void unpinChatScope();
                    } else {
                      const label =
                        chatScopeMode === 'plugin'
                          ? t('agent.scope.pluginGroupLabel')
                          : activeCard.title;
                      void pinChatScope({ scopeId: activeScopeId, label });
                    }
                  }}
                  title={
                    pinnedChatScope
                      ? t('agent.pin.unpinTitle')
                      : t('agent.pin.pinTitle')
                  }
                  className={`px-2 py-0.5 rounded-lg border-[1.5px] text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 touch-manipulation ${
                    pinnedChatScope
                      ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border-current/45 fill-paper hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  {pinnedChatScope ? (
                    <PinOff className="w-2.5 h-2.5 shrink-0" />
                  ) : (
                    <Pin className="w-2.5 h-2.5 shrink-0" />
                  )}
                  <span>
                    {pinnedChatScope
                      ? t('agent.pin.unpinBtn')
                      : t('agent.pin.pinBtn')}
                  </span>
                </button>

                <span className="text-[10px] font-bold opacity-70 truncate min-w-0 [@media(max-height:680px)]:hidden">
                  {chatScopeMode === 'plugin'
                    ? t('agent.scope.pluginHint')
                    : t('agent.scope.cardHint')}
                </span>
              </div>
            </div>
          )}

          {/* Slim Pinned Chat Scope Banner (Card <-> Chat Decoupling) */}
          {pinnedChatScope && (
            <div
              data-testid="agent-pinned-banner"
              className="px-2 py-1 border-b border-current/25 fill-cream flex items-center justify-between gap-1.5 shrink-0 min-w-0 max-w-full"
            >
              <span className="inline-flex items-center gap-1 text-[10.5px] font-black min-w-0 truncate">
                <Pin className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {t('agent.pin.bannerText', { label: pinnedScopeLabel })}
                </span>
              </span>
              <button
                type="button"
                data-testid="agent-unpin-back-btn"
                onClick={() => void unpinChatScope()}
                className="px-1.5 py-0.5 rounded-md border border-current fill-paper hover:bg-[var(--fill-sky)] text-[10px] font-black shrink-0 cursor-pointer"
              >
                {t('agent.pin.backToCardBtn')}
              </button>
            </div>
          )}

          {/* Card Origin Chat Provenance Banner (One-Click Open Origin Chat) */}
          {originChatBannerInfo && (
            <div
              data-testid="agent-origin-banner"
              className="px-2 py-1 border-b border-current/20 fill-lilac flex items-center justify-between gap-1.5 shrink-0 min-w-0 max-w-full"
            >
              <span className="inline-flex items-center gap-1 text-[10.5px] font-black min-w-0 truncate">
                <Sparkles className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {t('agent.origin.bannerText', {
                    label: originChatBannerInfo.label,
                  })}
                </span>
              </span>
              <button
                type="button"
                data-testid="agent-open-origin-btn"
                onClick={() => void openCardOriginChat(activeCard)}
                className="px-1.5 py-0.5 rounded-md border border-current fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black shrink-0 cursor-pointer"
              >
                {t('agent.origin.openBtn')}
              </button>
            </div>
          )}

          {/* 3-Mode Compact Teaching Switcher (+ Compact Mobile Session Controls) */}
          <div className="px-2 py-1.5 [@media(max-height:680px)]:py-1 border-b-[1.5px] border-current/25 flex items-center gap-1 shrink-0 min-w-0 max-w-full">
            {MODE_OPTIONS.map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  title={t(opt.hintKey)}
                  className={`flex-1 min-w-0 min-h-[38px] lg:min-h-0 py-1.5 lg:py-1 px-1.5 lg:px-1 rounded-lg border-[1.5px] text-xs lg:text-[11px] font-black leading-none transition-[background-color,border-color,color,opacity,transform] cursor-pointer touch-manipulation ${
                    active
                      ? `border-current ${opt.activeClass} shadow-[2px_2px_0_var(--shadow-ink)] -translate-y-[1px]`
                      : 'border-current/30 fill-paper opacity-75 hover:opacity-100'
                  }`}
                >
                  {t(opt.labelKey)}
                </button>
              );
            })}
            {compactHeader && (
              <>
                <button
                  type="button"
                  disabled={isStreamingHere}
                  onClick={() => void handleStartNewSession(false)}
                  title={t('agent.session.newTitle')}
                  aria-label={t('agent.session.newBtn')}
                  className="p-1.5 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-mint)] cursor-pointer disabled:opacity-45 shrink-0"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                </button>
                <button
                  ref={historyTriggerRef}
                  type="button"
                  onClick={() => {
                    if (historyOpen) {
                      setHistoryOpen(false);
                    } else {
                      openHistoryPopover();
                    }
                  }}
                  title={t('agent.session.historyTitle')}
                  aria-label={t('agent.session.historyBtn')}
                  className={`p-1.5 rounded-lg border cursor-pointer shrink-0 ${
                    historyOpen
                      ? 'border-current fill-cream'
                      : 'border-current/55 fill-paper hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {/* Strict Source Grounding Strip */}
          <div className="px-2 py-1 [@media(max-height:680px)]:py-0.5 border-b border-current/20 fill-paper flex flex-wrap items-center justify-between gap-1.5 shrink-0 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setStrictGrounding((v) => !v)}
              title={t('agent.strictGroundingTitle')}
              className={`px-2 py-0.5 rounded-full border-[1.5px] text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${
                strictGrounding
                  ? 'border-current fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                  : 'border-current/40 fill-paper opacity-80 hover:opacity-100'
              }`}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              {t('agent.strictGrounding')}
            </button>

            <span className="text-[10px] font-bold opacity-70 truncate">
              {pluginReferences.length > 0
                ? t('agent.sourcesActiveCount', {
                    enabled: enabledRefNames.length,
                    total: pluginReferences.length,
                  })
                : t('agent.importSourcesHint')}
            </span>
          </div>
        </>
      ) : !isMobileHeaderExpanded ? (
        /* Mobile Compact 1-Line Header Strip (~40px) — maximizes chat scroll height */
        <div
          data-testid="agent-mobile-compact-header"
          className="px-2 py-1 min-h-[40px] border-b-2 border-current bg-[var(--bg-muted)] shrink-0 flex items-center justify-between gap-1.5 min-w-0 max-w-full"
        >
          <button
            type="button"
            data-testid="agent-mobile-summary-pill"
            onClick={handleToggleMobileHeader}
            aria-expanded={false}
            title={t('mobile.agent.expandControls')}
            className={`min-h-[30px] px-2 py-0.5 rounded-lg border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)] text-[11px] font-black inline-flex items-center gap-1 min-w-0 max-w-full transition-colors cursor-pointer touch-manipulation ${currentModeMeta.activeClass}`}
          >
            <span className="truncate">
              {mobileScopeShortLabel} · {t(currentModeMeta.labelKey)}
            </span>
            {pinnedChatScope && (
              <Pin className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            )}
            {originChatBannerInfo && (
              <Sparkles className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            )}
            {strictGrounding && (
              <ShieldCheck
                className="w-2.5 h-2.5 shrink-0 em-green"
                aria-hidden="true"
              />
            )}
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={isStreamingHere}
              onClick={() => void handleStartNewSession(false)}
              title={t('agent.session.newTitle')}
              className="min-h-[32px] px-1.5 py-0.5 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-mint)] text-[10.5px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{t('agent.session.newBtn')}</span>
            </button>
            <button
              ref={historyTriggerRef}
              type="button"
              data-testid="agent-history-btn"
              onClick={() => {
                if (historyOpen) {
                  setHistoryOpen(false);
                } else {
                  openHistoryPopover();
                }
              }}
              title={t('agent.session.historyTitle')}
              className={`min-h-[32px] px-1.5 py-0.5 rounded-lg border text-[10.5px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer shrink-0 touch-manipulation ${
                historyOpen
                  ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                  : 'border-current/55 fill-paper hover:bg-[var(--fill-cream)]'
              }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span>{t('agent.session.historyBtn')}</span>
              {(sessions.length > 0 || totalLibrarySessions > 0) && (
                <span className="px-1 rounded border border-current/45 fill-cream text-[9px] font-mono leading-tight">
                  {sessions.length > 0 ? sessions.length : totalLibrarySessions}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="agent-mobile-header-toggle"
              onClick={handleToggleMobileHeader}
              aria-expanded={false}
              aria-label={t('mobile.agent.expandControls')}
              title={t('mobile.agent.expandControls')}
              className="min-h-[32px] min-w-[32px] p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 touch-manipulation"
            >
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>
        </div>
      ) : (
        /* Mobile Expanded Collapsible/Resizable Controls Panel */
        <div
          data-testid="agent-mobile-expanded-header"
          className="border-b-2 border-current bg-[var(--bg-muted)] shrink-0 min-w-0 max-w-full overflow-hidden"
        >
          {/* Anchored Top Row */}
          <div className="px-2 py-1 min-h-[40px] flex items-center justify-between gap-1.5 min-w-0 max-w-full border-b border-current/15">
            <button
              type="button"
              data-testid="agent-mobile-summary-pill"
              onClick={handleToggleMobileHeader}
              aria-expanded={true}
              title={t('mobile.agent.collapseControls')}
              className={`min-h-[30px] px-2 py-0.5 rounded-lg border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)] text-[11px] font-black inline-flex items-center gap-1 min-w-0 max-w-full transition-colors cursor-pointer touch-manipulation ${currentModeMeta.activeClass}`}
            >
              <span className="truncate">
                {mobileScopeShortLabel} · {t(currentModeMeta.labelKey)}
              </span>
              {pinnedChatScope && (
                <Pin className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              )}
              {originChatBannerInfo && (
                <Sparkles className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              )}
              {strictGrounding && (
                <ShieldCheck
                  className="w-2.5 h-2.5 shrink-0 em-green"
                  aria-hidden="true"
                />
              )}
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={isStreamingHere}
                onClick={() => void handleStartNewSession(false)}
                title={t('agent.session.newTitle')}
                className="min-h-[32px] px-1.5 py-0.5 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-mint)] text-[10.5px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0 touch-manipulation"
              >
                <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
                <span>{t('agent.session.newBtn')}</span>
              </button>
              <button
                ref={historyTriggerRef}
                type="button"
                data-testid="agent-history-btn"
                onClick={() => {
                  if (historyOpen) {
                    setHistoryOpen(false);
                  } else {
                    openHistoryPopover();
                  }
                }}
                title={t('agent.session.historyTitle')}
                className={`min-h-[32px] px-1.5 py-0.5 rounded-lg border text-[10.5px] font-black inline-flex items-center gap-0.5 transition-colors cursor-pointer shrink-0 touch-manipulation ${
                  historyOpen
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-current/55 fill-paper hover:bg-[var(--fill-cream)]'
                }`}
              >
                <History className="w-3.5 h-3.5 shrink-0" />
                <span>{t('agent.session.historyBtn')}</span>
                {(sessions.length > 0 || totalLibrarySessions > 0) && (
                  <span className="px-1 rounded border border-current/45 fill-cream text-[9px] font-mono leading-tight">
                    {sessions.length > 0 ? sessions.length : totalLibrarySessions}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-testid="agent-mobile-header-toggle"
                onClick={handleToggleMobileHeader}
                aria-expanded={true}
                aria-label={t('mobile.agent.collapseControls')}
                title={t('mobile.agent.collapseControls')}
                className="min-h-[32px] min-w-[32px] p-1 rounded-lg border border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 touch-manipulation"
              >
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          </div>

          {/* Expandable Controls Body */}
          <div
            ref={mobileExpandedHeaderRef}
            style={
              headerDragHeightPx !== null
                ? { maxHeight: `${Math.max(0, headerDragHeightPx - 68)}px` }
                : undefined
            }
            className="overflow-hidden"
          >
            <div className="px-2 pt-1.5 pb-1 space-y-1.5">
              {/* Scope Switcher + Pin Toggle */}
              <div
                data-testid="agent-scope-switcher"
                className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 max-w-full"
              >
                <div
                  role="group"
                  aria-label={t('agent.scope.pluginBtn')}
                  className="inline-flex items-center p-0.5 rounded-lg border-[1.5px] border-current fill-paper gap-0.5 max-w-full shrink-0"
                >
                  <button
                    type="button"
                    data-testid="agent-scope-card"
                    onClick={() => {
                      if (pinnedChatScope) void unpinChatScope();
                      void setPluginChatScopeMode(plugin.id, 'card');
                    }}
                    title={t('agent.scope.cardTitle')}
                    className={`min-h-[30px] px-2.5 py-0.5 rounded-md text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      chatScopeMode === 'card' && !pinnedChatScope
                        ? 'border border-current fill-sky shadow-[1px_1px_0_var(--shadow-ink)]'
                        : 'border border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <FileText className="w-3 h-3 shrink-0" />
                    <span>{t('agent.scope.cardBtn')}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="agent-scope-plugin"
                    onClick={() => {
                      if (pinnedChatScope) void unpinChatScope();
                      void setPluginChatScopeMode(plugin.id, 'plugin');
                    }}
                    title={t('agent.scope.pluginTitle')}
                    className={`min-h-[30px] px-2.5 py-0.5 rounded-md text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      chatScopeMode === 'plugin' && !pinnedChatScope
                        ? 'border border-current fill-lilac shadow-[1px_1px_0_var(--shadow-ink)]'
                        : 'border border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <Link2 className="w-3 h-3 shrink-0" />
                    <span>{t('agent.scope.pluginBtn')}</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="agent-pin-scope-toggle"
                  onClick={() => {
                    if (pinnedChatScope) {
                      void unpinChatScope();
                    } else {
                      const label =
                        chatScopeMode === 'plugin'
                          ? t('agent.scope.pluginGroupLabel')
                          : activeCard.title;
                      void pinChatScope({ scopeId: activeScopeId, label });
                    }
                  }}
                  title={
                    pinnedChatScope
                      ? t('agent.pin.unpinTitle')
                      : t('agent.pin.pinTitle')
                  }
                  className={`min-h-[32px] px-2.5 py-0.5 rounded-lg border-[1.5px] text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 touch-manipulation ${
                    pinnedChatScope
                      ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border-current/45 fill-paper hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  {pinnedChatScope ? (
                    <PinOff className="w-3 h-3 shrink-0" />
                  ) : (
                    <Pin className="w-3 h-3 shrink-0" />
                  )}
                  <span>
                    {pinnedChatScope
                      ? t('agent.pin.unpinBtn')
                      : t('agent.pin.pinBtn')}
                  </span>
                </button>
              </div>

              {/* Pinned Chat Scope Banner */}
              {pinnedChatScope && (
                <div
                  data-testid="agent-pinned-banner"
                  className="px-2 py-1 rounded-lg border border-current/35 fill-cream flex items-center justify-between gap-1.5 min-w-0 max-w-full"
                >
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-black min-w-0 truncate">
                    <Pin className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {t('agent.pin.bannerText', { label: pinnedScopeLabel })}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="agent-unpin-back-btn"
                    onClick={() => void unpinChatScope()}
                    className="px-1.5 py-0.5 rounded-md border border-current fill-paper hover:bg-[var(--fill-sky)] text-[10px] font-black shrink-0 cursor-pointer touch-manipulation"
                  >
                    {t('agent.pin.backToCardBtn')}
                  </button>
                </div>
              )}

              {/* Card Origin Chat Provenance Banner */}
              {originChatBannerInfo && (
                <div
                  data-testid="agent-origin-banner"
                  className="px-2 py-1 rounded-lg border border-current/30 fill-lilac flex items-center justify-between gap-1.5 min-w-0 max-w-full"
                >
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-black min-w-0 truncate">
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {t('agent.origin.bannerText', {
                        label: originChatBannerInfo.label,
                      })}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="agent-open-origin-btn"
                    onClick={() => void openCardOriginChat(activeCard)}
                    className="px-1.5 py-0.5 rounded-md border border-current fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black shrink-0 cursor-pointer touch-manipulation"
                  >
                    {t('agent.origin.openBtn')}
                  </button>
                </div>
              )}

              {/* 3-Mode Teaching Switcher */}
              <div className="flex items-center gap-1 min-w-0 max-w-full">
                {MODE_OPTIONS.map((opt) => {
                  const active = mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMode(opt.id)}
                      title={t(opt.hintKey)}
                      className={`flex-1 min-w-0 min-h-[34px] py-1 px-1.5 rounded-lg border-[1.5px] text-xs font-black leading-none transition-[background-color,border-color,color,opacity,transform] cursor-pointer touch-manipulation ${
                        active
                          ? `border-current ${opt.activeClass} shadow-[2px_2px_0_var(--shadow-ink)] -translate-y-[1px]`
                          : 'border-current/30 fill-paper opacity-75 hover:opacity-100'
                      }`}
                    >
                      {t(opt.labelKey)}
                    </button>
                  );
                })}
              </div>

              {/* Strict Source Grounding (Library-Only) Row */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setStrictGrounding((v) => !v)}
                  title={t('agent.strictGroundingTitle')}
                  className={`min-h-[30px] px-2.5 py-0.5 rounded-full border-[1.5px] text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                    strictGrounding
                      ? 'border-current fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border-current/40 fill-paper opacity-80 hover:opacity-100'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  {t('agent.strictGrounding')}
                </button>

                <span className="text-[10px] font-bold opacity-70 truncate">
                  {pluginReferences.length > 0
                    ? t('agent.sourcesActiveCount', {
                        enabled: enabledRefNames.length,
                        total: pluginReferences.length,
                      })
                    : t('agent.importSourcesHint')}
                </span>
              </div>

              {/* Compact Reading Font Size 3-Pill Selector */}
              <div
                data-testid="agent-mobile-font-selector"
                className="flex items-center justify-between gap-2 pt-1 border-t border-current/15 min-w-0"
              >
                <span className="text-[10.5px] font-black opacity-80 shrink-0">
                  {t('mobile.font.label')}
                </span>
                <div
                  role="group"
                  aria-label={t('mobile.font.label')}
                  className="inline-flex items-center p-0.5 rounded-lg border-[1.5px] border-current fill-paper gap-0.5 shrink-0"
                >
                  {MOBILE_FONT_SCALE_OPTIONS.map((opt) => {
                    const active = fontScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`agent-mobile-font-${opt.id}`}
                        onClick={() => setFontScale(opt.id)}
                        className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-[10.5px] font-black transition-colors cursor-pointer touch-manipulation ${
                          active
                            ? 'border border-current fill-sky shadow-[1px_1px_0_var(--shadow-ink)]'
                            : 'border border-transparent opacity-75 hover:opacity-100'
                        }`}
                      >
                        {t(opt.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Drag Up / Double-Tap Handle to Collapse Back to 1-Line Compact Header */}
          <DragResizeHandle
            direction="down"
            currentHeight={
              headerDragHeightPx ??
              Math.max(
                140,
                (mobileExpandedHeaderRef.current?.scrollHeight ?? 180) + 68
              )
            }
            minHeight={40}
            maxHeight={340}
            snapPoints={[40, 220]}
            onResize={(nextHeight) => setHeaderDragHeightPx(nextHeight)}
            onCommit={(finalHeight) => {
              setHeaderDragHeightPx(null);
              if (finalHeight <= 130) {
                setAgentHeaderExpanded(false);
              }
            }}
            onDoubleTap={() => {
              setHeaderDragHeightPx(null);
              setAgentHeaderExpanded(false);
            }}
            ariaLabel={t('mobile.agent.dragHeaderAria')}
            className="border-t border-current/15 bg-black/[0.02]"
          />
        </div>
      )}

      {/* Multi-Session History / Resume: Desktop Popover vs MobileBottomSheet */}
      {isDesktop ? (
        historyOpen &&
        historyPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={historyPopoverRef}
            role="dialog"
            data-testid="agent-history-popover"
            data-no-ai-context="true"
            aria-label={t('agent.session.popoverTitle')}
            style={{
              position: 'fixed',
              top: historyPos.top,
              left: historyPos.left,
              width: historyPos.width,
              transform: historyPos.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="z-[80] ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]"
          >
            <div className="px-2.5 py-1.5 border-b-2 border-current fill-cream flex items-center justify-between gap-2">
              <span className="text-[11px] font-black inline-flex items-center gap-1 min-w-0 truncate">
                <History className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('agent.session.popoverTitle')}</span>
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={isStreamingHere}
                  onClick={() => void handleStartNewSession(false)}
                  className="px-1.5 py-0.5 rounded-md border border-current fill-mint text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                >
                  <MessageSquarePlus className="w-2.5 h-2.5 shrink-0" />
                  {t('agent.session.newBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label={t('agent.session.closeAria')}
                  className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {renderHistoryBody(false)}
          </div>,
          document.body
        )
      ) : (
        <MobileBottomSheet
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          testId="agent-history-popover"
          initialSnap="half"
          title={
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <History className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('agent.session.popoverTitle')}</span>
            </span>
          }
          headerExtra={
            <button
              type="button"
              disabled={isStreamingHere}
              onClick={() => void handleStartNewSession(false)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg border-[1.5px] border-current fill-mint text-xs font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 touch-manipulation"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{t('agent.session.newBtn')}</span>
            </button>
          }
        >
          {renderHistoryBody(true)}
        </MobileBottomSheet>
      )}

      {/* Staggered Manga Speech Bubble Conversation Feed */}
      <div
        ref={feedScrollRef}
        onScroll={handleFeedScroll}
        className="flex-1 overflow-y-auto ink-scroll mobile-chat-prose px-2.5 py-2.5 space-y-2.5 min-h-0 min-w-0"
      >
        {messages.length === 0 && !isStreamingHere ? (
          <div className="space-y-2.5 min-w-0">
            {chatScopeMode === 'plugin' && (
              <div className="rounded-xl border-[1.5px] border-dashed border-current/60 fill-lilac px-2.5 py-1.5 text-[11px] font-black leading-snug flex items-start gap-1.5">
                <Link2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {t('agent.scope.welcomePluginBanner', {
                    plugin: plugin.name,
                  })}
                </span>
              </div>
            )}
            <div className="bubble-agent p-2.5 text-xs leading-relaxed break-words">
              <div className="font-black mb-1">
                {t('agent.welcomeTitle', { persona: plugin.tutorPersona })}
              </div>
              <p className="font-medium opacity-90">
                {t('agent.welcomePrefix')}
                <span className="hl-yellow font-black px-0.5">
                  {t('agent.welcomeCardWrap', { title: activeCard.title })}
                </span>
                {t('agent.welcomeMid1')}
                <span className="font-mono font-black">/</span>
                {t('agent.welcomeMid2')}
                <span className="font-mono font-bold">/card</span>
                {t('agent.welcomeMid3')}
                <span className="font-mono font-bold">/feynman</span>
                {t('agent.welcomeMid4')}
                <span className="font-mono font-black">@</span>
                {t('agent.welcomeSuffix')}
              </p>
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  className="text-left px-2.5 py-1.5 rounded-xl border-[1.5px] border-dashed border-current/60 fill-paper hover:bg-[var(--fill-cream)] text-[11px] font-extrabold leading-snug transition-colors cursor-pointer"
                >
                  ✦ {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLastMessage = idx === messages.length - 1;
            const hasPrecedingUser =
              !isUser && messages.slice(0, idx).some((m) => m.role === 'user');
            const nextUserMsg = !isUser
              ? messages.slice(idx + 1).find((m) => m.role === 'user')
              : undefined;
            const hasSubsequentUser = Boolean(nextUserMsg);
            const nextUserContent = nextUserMsg?.content.trim() ?? null;
            const choiceDisabled = hasSubsequentUser || isStreamingHere;
            const showCrossCardPill =
              chatScopeMode === 'plugin' && isUser && Boolean(msg.cardTitle);
            const canJumpCard = Boolean(
              msg.cardId && msg.cardId !== activeCard.id
            );
            return (
              <div key={msg.id} className="space-y-1.5 w-full min-w-0 group/msg">
                <div
                  className={`flex flex-col w-full min-w-0 ${
                    isUser ? 'items-end' : 'items-start'
                  }`}
                >
                  {(showCrossCardPill || msg.comparedCardTitle) && (
                    <div
                      className={`mb-1 flex flex-wrap items-center gap-1 max-w-full ${
                        isUser ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {showCrossCardPill && msg.cardTitle && (
                        <button
                          type="button"
                          data-testid="agent-msg-card-pill"
                          disabled={!canJumpCard}
                          onClick={() => {
                            if (msg.cardId && msg.cardId !== activeCard.id) {
                              void selectCard(msg.cardId);
                            }
                          }}
                          title={
                            canJumpCard
                              ? t('agent.scope.jumpCardTitle', {
                                  title: msg.cardTitle,
                                })
                              : t('agent.scope.currentCardTitle', {
                                  title: msg.cardTitle,
                                })
                          }
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/55 text-[10px] font-black max-w-full transition-colors ${
                            canJumpCard
                              ? 'fill-sky hover:bg-[var(--fill-cream)] cursor-pointer'
                              : 'fill-paper opacity-80 cursor-default'
                          }`}
                        >
                          <FileText className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{msg.cardTitle}</span>
                        </button>
                      )}
                      {msg.comparedCardTitle && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/50 fill-lilac text-[10px] font-black max-w-full">
                          <Link2 className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">
                            {t('agent.comparingCard', {
                              title: msg.comparedCardTitle,
                            })}
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                  <div
                    className={`max-w-[95%] min-w-0 overflow-hidden break-words ${
                      isUser
                        ? 'bubble-user px-2.5 py-2 text-xs leading-relaxed font-bold'
                        : 'bubble-agent px-3 py-2.5'
                    }`}
                  >
                    {isUser ? (
                      <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                    ) : (
                      <SketchMarkdown content={msg.content} compact />
                    )}
                  </div>

                  {/* Structured Clickable Clarification Choice Cards (Task 7: ask_user_choices) */}
                  {!isUser &&
                    msg.choicePrompt &&
                    msg.choicePrompt.options.length > 0 && (
                      <div
                        data-testid="agent-choice-prompt"
                        className="mt-1.5 w-full max-w-[95%] min-w-0 rounded-xl border-2 border-current fill-cream p-2 space-y-1.5 shadow-[2px_2px_0_var(--shadow-ink)]"
                      >
                        <div className="flex items-start justify-between gap-1.5 min-w-0">
                          <span className="text-[11px] font-black leading-snug break-words min-w-0">
                            {msg.choicePrompt.question}
                          </span>
                          {hasSubsequentUser && (
                            <span className="px-1.5 py-0.5 rounded border border-current/50 fill-mint text-[9.5px] font-black shrink-0 inline-flex items-center gap-0.5">
                              <Check className="w-2.5 h-2.5 shrink-0" />
                              {t('agent.choice.answered')}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col gap-1.5 min-w-0">
                          {msg.choicePrompt.options.map((opt, optIdx) => {
                            const submitValue = (opt.value || opt.label).trim();
                            const isChosen =
                              hasSubsequentUser &&
                              nextUserContent !== null &&
                              (nextUserContent === submitValue ||
                                nextUserContent === opt.label.trim());
                            return (
                              <button
                                key={`${msg.id}:choice:${optIdx}`}
                                type="button"
                                data-testid="agent-choice-option"
                                disabled={choiceDisabled || !submitValue}
                                onClick={() => {
                                  if (!choiceDisabled && submitValue) {
                                    handleSend(submitValue);
                                  }
                                }}
                                className={`w-full min-w-0 text-left px-2.5 py-1.5 rounded-lg border-[1.5px] transition-[background-color,border-color,color,opacity,transform] whitespace-normal break-words touch-manipulation ${
                                  isChosen
                                    ? 'border-current fill-mint font-black opacity-95'
                                    : choiceDisabled
                                      ? 'border-current/35 fill-paper opacity-60 cursor-not-allowed'
                                      : 'border-current fill-paper hover:bg-[var(--fill-sky)] shadow-[1.5px_1.5px_0_var(--shadow-ink)] hover:-translate-y-[1px] active:translate-y-0 cursor-pointer'
                                }`}
                              >
                                <div className="flex items-start gap-1.5 min-w-0">
                                  <span className="px-1 py-[1px] rounded border border-current/50 fill-cream font-mono text-[9.5px] font-black shrink-0 mt-[1px]">
                                    {optIdx + 1}
                                  </span>
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="text-[11.5px] font-black leading-snug break-words">
                                      {opt.label}
                                    </div>
                                    {opt.description && (
                                      <div className="text-[10.5px] font-medium opacity-75 leading-snug break-words">
                                        {opt.description}
                                      </div>
                                    )}
                                  </div>
                                  {isChosen && (
                                    <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 em-green" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Per-Message Action Bar (User: Edit & Rewind | Assistant: Copy / Save Card / Sticky / Regenerate / Rewind) */}
                  {!isStreamingHere && (
                    <div
                      className={`mt-1 flex flex-wrap items-center gap-1 text-[10px] font-bold transition-opacity ${
                        isUser
                          ? 'justify-end opacity-65 group-hover/msg:opacity-100 focus-within:opacity-100'
                          : 'justify-start opacity-75 group-hover/msg:opacity-100 focus-within:opacity-100'
                      }`}
                    >
                      {isUser ? (
                        <>
                          <button
                            type="button"
                            disabled={rewinding}
                            onClick={() => void handleEditUserMessage(idx, msg.content)}
                            title={t('agent.msg.editResendTitle')}
                            className="px-1.5 py-0.5 rounded border border-current/35 fill-paper hover:bg-[var(--fill-cream)] inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                          >
                            <Pencil className="w-2.5 h-2.5" />
                            {t('agent.msg.editResend')}
                          </button>
                          {!isLastMessage && (
                            <button
                              type="button"
                              disabled={rewinding}
                              onClick={() => void handleRewindToTurn(idx + 1)}
                              title={t('agent.msg.rewindHereTitle')}
                              className="px-1.5 py-0.5 rounded border border-current/35 fill-paper hover:bg-[var(--fill-coral)] inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                            >
                              <Undo2 className="w-2.5 h-2.5" />
                              {t('agent.msg.rewindHere')}
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg.id, msg.content)}
                            className={`px-1.5 py-0.5 rounded border border-current/35 inline-flex items-center gap-0.5 cursor-pointer ${
                              copiedMsgId === msg.id
                                ? 'fill-mint font-black'
                                : 'fill-paper hover:bg-[var(--fill-cream)]'
                            }`}
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check className="w-2.5 h-2.5" />
                                {t('agent.msg.copied')}
                              </>
                            ) : (
                              <>
                                <Copy className="w-2.5 h-2.5" />
                                {t('agent.msg.copy')}
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleSaveReplyAsCard(msg.id, msg.content)}
                            title={t('agent.msg.saveAsCardTitle')}
                            className={`px-1.5 py-0.5 rounded border border-current/35 inline-flex items-center gap-0.5 cursor-pointer ${
                              savedCardMsgId === msg.id
                                ? 'fill-mint font-black'
                                : 'fill-paper hover:bg-[var(--fill-sky)]'
                            }`}
                          >
                            {savedCardMsgId === msg.id ? (
                              <>
                                <Check className="w-2.5 h-2.5" />
                                {t('agent.msg.savedAsCard')}
                              </>
                            ) : (
                              <>
                                <FilePlus2 className="w-2.5 h-2.5" />
                                {t('agent.msg.saveAsCard')}
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handlePinReplySticky(msg.id, msg.content)}
                            title={t('agent.msg.pinStickyTitle')}
                            className={`px-1.5 py-0.5 rounded border border-current/35 inline-flex items-center gap-0.5 cursor-pointer ${
                              pinnedStickyMsgId === msg.id
                                ? 'fill-mint font-black'
                                : 'fill-paper hover:bg-[var(--fill-cream)]'
                            }`}
                          >
                            {pinnedStickyMsgId === msg.id ? (
                              <>
                                <Check className="w-2.5 h-2.5" />
                                {t('agent.msg.pinnedSticky')}
                              </>
                            ) : (
                              <>
                                <StickyNoteIcon className="w-2.5 h-2.5" />
                                {t('agent.msg.pinSticky')}
                              </>
                            )}
                          </button>

                          {hasPrecedingUser && (
                            <button
                              type="button"
                              disabled={rewinding}
                              onClick={() => void handleRegenerateAssistant(idx)}
                              title={t('agent.msg.regenerateTitle')}
                              className="px-1.5 py-0.5 rounded border border-current/35 fill-paper hover:bg-[var(--fill-lilac)] inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              {t('agent.msg.regenerate')}
                            </button>
                          )}

                          {!isLastMessage && (
                            <button
                              type="button"
                              disabled={rewinding}
                              onClick={() => void handleRewindToTurn(idx + 1)}
                              title={t('agent.msg.rewindHereTitle')}
                              className="px-1.5 py-0.5 rounded border border-current/35 fill-paper hover:bg-[var(--fill-coral)] inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                            >
                              <Undo2 className="w-2.5 h-2.5" />
                              {t('agent.msg.rewindHere')}
                            </button>
                          )}

                          {msg.modelUsed && (
                            <span className="px-1 text-[9px] font-bold opacity-55">
                              {msg.modelUsed}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Compact Completed Tool Summary Strip on Latest Assistant Turn */}
                {isLastMessage &&
                  !isUser &&
                  !isStreamingHere &&
                  renderToolActivityStrip(false)}
              </div>
            );
          })
        )}

        {/* Tier-2 Custom Tool Approval Cards */}
        {pendingToolProposals.length > 0 && (
          <div className="space-y-2 w-full min-w-0">
            {pendingToolProposals.map((proposal) => {
              const codeOpen = Boolean(expandedProposalIds[proposal.proposalId]);
              const isActing = actingProposalId === proposal.proposalId;
              const hasWarnings = proposal.safetyWarnings.length > 0;
              return (
                <div
                  key={proposal.proposalId}
                  className="rounded-xl border-2 border-current fill-cream p-2.5 space-y-2 shadow-[2.5px_2.5px_0_var(--shadow-ink)]"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1 mb-1">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current fill-coral text-[10px] font-black">
                          <ShieldAlert className="w-3 h-3 shrink-0" />
                          {t('agent.proposalBadge')}
                        </span>
                        {proposal.replacesToolId && (
                          <span
                            data-testid="proposal-update-badge"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current fill-lilac text-[10px] font-black"
                          >
                            <Wrench className="w-2.5 h-2.5 shrink-0" />
                            {t('agent.proposalUpdateBadge')}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-xs font-black break-all">
                        {proposal.name}
                      </div>
                    </div>
                  </div>

                  <p className="text-[11.5px] font-bold leading-snug m-0">
                    {proposal.description}
                  </p>

                  {proposal.changeSummary && (
                    <div
                      data-testid="proposal-change-summary"
                      className="rounded-lg border border-current/55 fill-sky px-2 py-1 text-[10.5px] font-bold leading-snug break-words"
                    >
                      <span className="font-black mr-1">
                        {t('agent.proposalChangeSummary')}
                      </span>
                      {proposal.changeSummary}
                    </div>
                  )}

                  {proposal.allowedPaths && proposal.allowedPaths.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-black opacity-75">
                        {t('agent.proposalPaths')}
                      </span>
                      {proposal.allowedPaths.map((p) => (
                        <span
                          key={p}
                          className="px-1.5 py-0.5 rounded border border-current/50 fill-paper font-mono text-[10px] font-bold max-w-full truncate"
                          title={p}
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  )}

                  {hasWarnings ? (
                    <div className="rounded-lg border-[1.5px] border-current fill-coral p-2 space-y-0.5 text-[10.5px] font-extrabold">
                      <div className="font-black">{t('agent.proposalWarnings')}</div>
                      {proposal.safetyWarnings.map((w, idx) => (
                        <div key={idx} className="leading-snug">
                          • {w}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-current/60 fill-mint text-[10px] font-black">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      {t('agent.proposalStaticOk')}
                    </div>
                  )}

                  <div className="rounded-lg border-[1.5px] border-current/70 fill-paper overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedProposalIds((prev) => ({
                          ...prev,
                          [proposal.proposalId]: !prev[proposal.proposalId],
                        }))
                      }
                      className="w-full px-2 py-1 flex items-center justify-between text-[11px] font-black hover:bg-[var(--bg-muted)] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1">
                        <Code2 className="w-3 h-3" />
                        {codeOpen
                          ? t('agent.proposalHideCode')
                          : t('agent.proposalShowCode')}
                      </span>
                      {codeOpen ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                    {codeOpen && (
                      <pre className="m-0 p-2 border-t border-current/30 bg-[var(--bg-muted)] text-[10.5px] font-mono leading-relaxed max-h-[200px] overflow-auto ink-scroll">
                        <code>{proposal.scriptCode}</code>
                      </pre>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={() =>
                        void handleRejectProposal(proposal.proposalId, proposal.name)
                      }
                      className="ink-btn fill-paper px-2.5 py-1 text-[11px] font-black cursor-pointer"
                    >
                      {t('agent.proposalReject')}
                    </button>
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={() =>
                        void handleApproveProposal(proposal.proposalId, proposal.name)
                      }
                      className="ink-btn fill-mint px-2.5 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isActing ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {t('agent.proposalRunning')}
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          {proposal.replacesToolId
                            ? t('agent.proposalApproveUpdate')
                            : t('agent.proposalApprove')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Approved / Rejected Custom Tool Execution Results */}
        {proposalResults.length > 0 && (
          <div className="space-y-1.5 w-full min-w-0">
            {proposalResults.map((res) => (
              <div
                key={res.id}
                className={`rounded-xl border-[1.5px] border-current p-2 text-[11px] space-y-1 ${
                  res.status === 'approved' ? 'fill-mint' : 'fill-paper'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 font-black">
                  <span className="truncate font-mono">
                    {res.status === 'approved'
                      ? t('agent.proposalApprovedPrefix')
                      : t('agent.proposalRejectedPrefix')}
                    {res.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProposalResults((prev) => prev.filter((item) => item.id !== res.id))
                    }
                    aria-label={t('agent.proposalDismissAria')}
                    className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <pre className="m-0 p-1.5 rounded-lg border border-current/35 fill-paper font-mono text-[10.5px] whitespace-pre-wrap break-words max-h-[140px] overflow-y-auto ink-scroll">
                  {res.output}
                </pre>
              </div>
            ))}
          </div>
        )}

        {/* Live Tool Activity Pills + Collapsible Live Thinking Stream + Live Streaming Bubble */}
        {isStreamingHere && (
          <div className="flex flex-col items-start gap-1.5 w-full min-w-0">
            {renderToolActivityStrip(true)}

            {streamingReasoning.trim().length > 0 && (
              <div className="w-full max-w-[95%] rounded-xl border-[1.5px] border-dashed border-current/65 bg-[var(--bg-muted)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setThinkingExpanded((v) => !v)}
                  aria-label={
                    thinkingExpanded
                      ? t('agent.thinkingCollapseAria')
                      : t('agent.thinkingExpandAria')
                  }
                  className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-[10.5px] font-black hover:bg-[var(--fill-cream)] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                    <Brain className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {streamingText
                        ? t('agent.thinkingDone')
                        : t('agent.thinkingLiveTitle', { sec: elapsedSec })}
                    </span>
                    {!streamingText && (
                      <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse shrink-0" />
                    )}
                  </span>
                  {thinkingExpanded ? (
                    <ChevronUp className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  )}
                </button>
                {thinkingExpanded && (
                  <div
                    ref={thinkingScrollRef}
                    className="max-h-[140px] overflow-y-auto ink-scroll px-2.5 py-1.5 border-t border-dashed border-current/30 text-[11px] leading-relaxed font-medium opacity-80 whitespace-pre-wrap break-words"
                  >
                    {streamingReasoning}
                  </div>
                )}
              </div>
            )}

            <div className="bubble-agent max-w-[95%] min-w-0 overflow-hidden px-3 py-2.5 break-words">
              {streamingText ? (
                <div className="min-w-0 w-full">
                  <SketchMarkdown content={streamingText} compact />
                  <span className="inline-block w-1.5 h-3.5 mt-1 align-middle bg-current animate-pulse" />
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 font-black text-[11px]">
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:120ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:240ms]" />
                  <span className="ml-1">
                    {elapsedSec > 0
                      ? t('agent.thinkingElapsed', { sec: elapsedSec })
                      : t('agent.thinking')}
                  </span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* End of Feed */}
      </div>

      {/* Skill & Context Composer Dock (Multi-Input Paste/Drop/Attach + Floating / & @ Palettes) */}
      <div
        onDragEnter={handleComposerDragEnter}
        onDragOver={handleComposerDragOver}
        onDragLeave={handleComposerDragLeave}
        onDrop={handleComposerDrop}
        className={
          isDesktop
            ? 'p-2 [@media(max-height:680px)]:p-1.5 border-t-2 border-current bg-[var(--bg-muted)] shrink-0 relative'
            : 'px-2 pb-1.5 pt-0 border-t-2 border-current bg-[var(--bg-muted)] shrink-0 relative'
        }
      >
        {/* Hidden Multi-File Input (Images + PDFs + Docs + Code + Data Files) */}
        <input
          ref={composerFileInputRef}
          type="file"
          multiple
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (picked.length > 0) {
              void handleComposerFiles(picked);
            }
          }}
          className="hidden"
        />

        {/* OS File Drag-and-Drop Overlay */}
        {isComposerFileDragOver && (
          <div
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--fill-sky) 88%, transparent)',
            }}
            className="pointer-events-none absolute inset-1 z-40 rounded-xl border-2 border-dashed border-current flex items-center justify-center gap-1.5 text-xs font-black shadow-[2px_2px_0_var(--shadow-ink)]"
          >
            <Paperclip className="w-4 h-4 shrink-0" />
            <span>{t('agent.attach.dropOverlay')}</span>
          </div>
        )}
        {/* Floating Slash Skills Palette */}
        {activePaletteKind === 'slash' && (
          <div className="absolute left-2 right-2 bottom-full mb-1.5 z-30 ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]">
            <div className="px-2.5 py-1.5 border-b-[1.5px] border-current/25 fill-cream flex items-center justify-between text-[10px] font-black">
              <span className="inline-flex items-center gap-1">
                <Slash className="w-3 h-3" />
                {t('agent.slashHeader')}
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label={t('agent.closeSlashAria')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[220px] overflow-y-auto ink-scroll p-1 space-y-0.5">
              {filteredSkills.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  {t('agent.slashEmpty')}
                </div>
              ) : (
                filteredSkills.map((skill, idx) => {
                  const cat = SKILL_CATEGORY_META[skill.category] ?? SKILL_CATEGORY_META.analyze;
                  const active = idx === highlightIdx;
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSkill(skill);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg border transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                        active
                          ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                          : 'border-transparent hover:bg-[var(--bg-muted)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-black">
                            {skill.command}
                          </span>
                          <span className="text-xs font-black truncate">{skill.name}</span>
                        </div>
                        <div className="text-[10.5px] font-medium opacity-75 truncate">
                          {skill.description}
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded border border-current/50 text-[9px] font-black shrink-0 ${cat.fill}`}
                      >
                        {t(cat.labelKey)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Floating @ Context Mentions Palette (3 Sections: Cards / Refs / Stickies) */}
        {activePaletteKind === 'mention' && (
          <div className="absolute left-2 right-2 bottom-full mb-1.5 z-30 ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]">
            <div className="px-2.5 py-1.5 border-b-[1.5px] border-current/25 fill-sky flex items-center justify-between text-[10px] font-black">
              <span className="inline-flex items-center gap-1">
                <AtSign className="w-3 h-3" />
                {t('agent.mentionHeader')}
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label={t('agent.closeMentionAria')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[240px] overflow-y-auto ink-scroll p-1 space-y-1.5">
              {mentionSections.flat.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  {t('agent.mentionEmpty')}
                </div>
              ) : (
                <>
                  {mentionSections.cardOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        {t('agent.sectionCards')}
                      </div>
                      {mentionSections.cardOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-sky font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 shrink-0">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {mentionSections.refOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <FileText className="w-3 h-3" />
                        {t('agent.sectionRefs')}
                      </div>
                      {mentionSections.refOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-cream font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 shrink-0">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {mentionSections.stickyOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <StickyNoteIcon className="w-3 h-3" />
                        {t('agent.sectionStickies')}
                      </div>
                      {mentionSections.stickyOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-mint font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 truncate max-w-[110px]">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {isDesktop ? (
          <>
            {/* Status Notice Banner (Compact / Abort-Restore feedback) */}
            {statusNotice && (
              <div className="mb-1.5 rounded-xl border-[1.5px] border-current fill-mint px-2 py-1 flex items-center justify-between gap-1.5 text-[10.5px] font-black">
                <span className="inline-flex items-center gap-1 min-w-0 truncate">
                  {compacting && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                  <span className="truncate">{statusNotice}</span>
                </span>
                {!compacting && (
                  <button
                    type="button"
                    onClick={() => setStatusNotice(null)}
                    aria-label={t('agent.proposalDismissAria')}
                    className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {/* Queued Next Message Banner (auto-sends when current stream finishes) */}
            {queuedForThisCard && (
              <div
                title={queuedForThisCard.opts.message}
                className="mb-1.5 rounded-xl border-[1.5px] border-current fill-cream px-2 py-1 flex items-center justify-between gap-1.5 text-[10.5px] font-black shadow-[1.5px_1.5px_0_var(--shadow-ink)]"
              >
                <span className="inline-flex items-center gap-1 min-w-0">
                  <ListEnd className="w-3 h-3 shrink-0" />
                  <span className="shrink-0">{t('agent.queuedBanner')}</span>
                  <span className="truncate opacity-85 font-bold">
                    {queuedForThisCard.opts.message}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={clearQueuedAgentMessage}
                  aria-label={t('agent.queuedClearAria')}
                  className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Attached Circled Frame / Visual Snapshot Preview Strip */}
            {pendingAgentAttachment && (
              <div className="mb-1.5 rounded-xl border-[1.5px] border-current fill-lilac p-1.5 flex items-center justify-between gap-2 shadow-[1.5px_1.5px_0_var(--shadow-ink)]">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pendingAgentAttachment.dataUrl}
                    alt={pendingAgentAttachment.label || t('agent.attachmentLabel')}
                    className="w-12 h-8 object-cover rounded-md border-[1.5px] border-current bg-black shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-black truncate">
                      {pendingAgentAttachment.label || t('agent.attachmentLabel')}
                    </div>
                    {typeof pendingAgentAttachment.videoTimestampSec === 'number' && (
                      <div className="text-[9.5px] font-mono font-extrabold opacity-80">
                        {t('agent.attachmentTimestamp', {
                          time: formatAttachmentTime(
                            pendingAgentAttachment.videoTimestampSec
                          ),
                        })}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingAgentAttachment(null)}
                  aria-label={t('agent.attachmentRemoveAria')}
                  className="p-1 rounded-lg border border-current/45 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Active Context Chips Bar (Skill + @Card + @Refs + @Stickies) */}
            {hasContextChips && (
              <div className="flex flex-wrap items-center gap-1 mb-1.5 max-h-16 overflow-y-auto ink-scroll">
                {activeSkill && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-lilac text-[10.5px] font-black max-w-full">
                    <span className="font-mono">{activeSkill.command}</span>
                    <span className="truncate">{activeSkill.name}</span>
                    <button
                      type="button"
                      onClick={() => setActiveSkill(null)}
                      aria-label={t('agent.removeSkillAria')}
                      className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}

                {compareCard && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-sky text-[10.5px] font-black max-w-[210px]">
                    <Link2 className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipCard', { title: compareCard.title })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompareCard(null)}
                      aria-label={t('agent.removeCompareAria')}
                      className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}

                {mentionedRefNames.map((refName) => (
                  <span
                    key={refName}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-cream text-[10.5px] font-black max-w-[210px]"
                  >
                    <FileText className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipRef', { name: refName })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMentionedRefNames((prev) => prev.filter((n) => n !== refName))
                      }
                      aria-label={t('agent.removeRefAria')}
                      className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}

                {resolvedMentionedStickies.map((st) => (
                  <span
                    key={st.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-mint text-[10.5px] font-black max-w-[190px]"
                  >
                    <StickyNoteIcon className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipSticky', { title: st.title })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMentionedStickyIds((prev) => prev.filter((id) => id !== st.id))
                      }
                      aria-label={t('agent.removeStickyAria')}
                      className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Signature Sketch Bottom "agent" Dock */}
            <div className="rounded-xl border-2 border-current fill-paper shadow-[2px_2px_0_var(--shadow-ink)] overflow-hidden">
              <div className="px-2 py-0.5 border-b border-current/25 flex items-center justify-between gap-1 bg-black/[0.03] [@media(max-height:680px)]:hidden">
                <span className="font-mono text-[10px] font-black tracking-wider uppercase">
                  agent
                </span>
                <span className="text-[10px] font-bold opacity-65 truncate">
                  {isStreamingHere
                    ? t('agent.dockHintStreamingQueue')
                    : t('agent.dockHintIdle')}
                </span>
              </div>

              <div className="p-2 lg:p-1.5 [@media(max-height:680px)]:p-1">
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => {
                    historyNavIdxRef.current = -1;
                    setInput(e.target.value);
                    setCaretPos(e.target.selectionStart ?? e.target.value.length);
                    setManualMenu(null);
                    setDismissedTriggerKey(null);
                  }}
                  onClick={(e) =>
                    setCaretPos(e.currentTarget.selectionStart ?? input.length)
                  }
                  onKeyUp={(e) =>
                    setCaretPos(e.currentTarget.selectionStart ?? input.length)
                  }
                  onKeyDown={handleTextareaKeyDown}
                  onPaste={handleComposerPaste}
                  rows={2}
                  placeholder={
                    isStreamingHere
                      ? t('agent.placeholderStreaming')
                      : activeSkill
                        ? t('agent.placeholderSkill', { name: activeSkill.name })
                        : t('agent.placeholderDefault')
                  }
                  className="w-full min-w-0 bg-transparent text-[15px] sm:text-sm lg:text-xs font-bold leading-relaxed lg:leading-snug resize-none focus:outline-none max-h-32 lg:max-h-28 [@media(max-height:680px)]:max-h-16"
                />
              </div>

              {/* Composer Footer: / Skills, @ Mentions & Reasoning Effort Cycle Pill + Stop / Steer / Send */}
              <div className="px-1.5 pb-1.5 pt-0.5 flex flex-wrap items-center justify-between gap-1.5 lg:gap-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1 min-w-0">
                  <button
                    type="button"
                    data-testid="agent-attach-file-btn"
                    disabled={uploadingComposerFile}
                    onClick={() => composerFileInputRef.current?.click()}
                    title={t('agent.attach.btnTitle')}
                    aria-label={t('agent.attach.btnAria')}
                    className="min-h-[38px] lg:min-h-0 px-2 lg:px-1.5 py-1.5 lg:py-1 rounded-lg border-[1.5px] border-current fill-paper hover:bg-[var(--fill-mint)] text-xs lg:text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer touch-manipulation disabled:opacity-50"
                  >
                    {uploadingComposerFile ? (
                      <Loader2 className="w-3.5 h-3.5 lg:w-3 lg:h-3 animate-spin" />
                    ) : (
                      <Paperclip className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                    )}
                    <span className="hidden sm:inline">{t('agent.attach.btnLabel')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualMenu((curr) => (curr === 'slash' ? null : 'slash'));
                      textareaRef.current?.focus();
                    }}
                    title={t('agent.skillsBtnTitle')}
                    className={`min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 rounded-lg border-[1.5px] border-current text-xs lg:text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer touch-manipulation ${
                      activePaletteKind === 'slash' ? 'fill-cream' : 'fill-paper hover:bg-[var(--fill-cream)]'
                    }`}
                  >
                    <Slash className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                    {t('agent.skillsBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualMenu((curr) => (curr === 'mention' ? null : 'mention'));
                      textareaRef.current?.focus();
                    }}
                    title={t('agent.mentionBtnTitle')}
                    className={`min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 rounded-lg border-[1.5px] border-current text-xs lg:text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer touch-manipulation ${
                      activePaletteKind === 'mention' ? 'fill-sky' : 'fill-paper hover:bg-[var(--fill-sky)]'
                    }`}
                  >
                    <AtSign className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                    {t('agent.mentionBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={cycleReasoningEffort}
                    title={t('agent.effortTooltip', {
                      hint: t(currentEffortMeta.hintKey),
                    })}
                    className={`min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 rounded-lg border-[1.5px] border-current text-xs lg:text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer touch-manipulation ${currentEffortMeta.fill}`}
                  >
                    {t('agent.effortPill', { label: t(currentEffortMeta.labelKey) })}
                  </button>
                  <button
                    ref={voiceTriggerRef}
                    type="button"
                    data-testid="tutor-style-trigger"
                    aria-haspopup="listbox"
                    aria-expanded={voiceMenuOpen}
                    onClick={() => {
                      if (voiceMenuOpen) {
                        setVoiceMenuOpen(false);
                      } else {
                        updateVoiceMenuPosition();
                        setVoiceMenuOpen(true);
                      }
                    }}
                    title={t('agent.voice.tooltip', {
                      label: t(currentVoiceMeta.labelKey),
                      hint: t(currentVoiceMeta.hintKey),
                    })}
                    className={`min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 rounded-lg border-[1.5px] border-current text-xs lg:text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation max-w-full ${
                      tutorStyle === 'default'
                        ? 'fill-paper hover:bg-[var(--fill-lilac)]'
                        : `${currentVoiceMeta.fill} shadow-[1.5px_1.5px_0_var(--shadow-ink)]`
                    }`}
                  >
                    <Smile className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                    <span className="truncate">
                      {t('agent.voice.pill', {
                        label: t(currentVoiceMeta.labelKey),
                      })}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1 shrink-0">
                  {isStreamingHere ? (
                    <>
                      <button
                        type="button"
                        onClick={handleStopStream}
                        title={t('agent.stopTitle')}
                        className="min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 rounded-lg border-2 border-[#1E1D1B] bg-[#C82829] text-white text-xs lg:text-[11px] font-black inline-flex items-center gap-1 shadow-[2px_2px_0_var(--shadow-ink)] hover:brightness-110 cursor-pointer touch-manipulation"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        {t('agent.stopBtn')}
                      </button>
                      {hasDraftToSend && (
                        <>
                          <button
                            type="button"
                            onClick={handleQueueMessage}
                            title={t('agent.queueBtnTitle')}
                            className="ink-btn fill-cream min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 text-xs lg:text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                          >
                            <ListEnd className="w-3 h-3" />
                            {t('agent.queueBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSend()}
                            title={t('agent.steerTitle')}
                            className="ink-btn fill-coral min-h-[38px] lg:min-h-0 px-2.5 lg:px-2 py-1.5 lg:py-1 text-xs lg:text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                          >
                            <CornerDownLeft className="w-3 h-3" />
                            {t('agent.steerBtn')}
                          </button>
                        </>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSend()}
                      disabled={!hasDraftToSend}
                      aria-label={t('agent.sendAria')}
                      className="ink-btn fill-sky min-h-[38px] lg:min-h-0 px-3 lg:px-2.5 py-1.5 lg:py-1 text-xs lg:text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer touch-manipulation"
                    >
                      <Send className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                      {t('agent.sendBtn')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          /* Modern Resizable Mobile Capsule Composer */
          <>
            {/* Top Drag Resize Handle (drag up/down to customize height; <=92px or double-tap resets to auto-capsule) */}
            <DragResizeHandle
              direction="up"
              currentHeight={
                activeCustomComposerHeight ?? MOBILE_COMPOSER_MIN_HEIGHT
              }
              minHeight={MOBILE_COMPOSER_MIN_HEIGHT}
              maxHeight={mobileComposerMaxHeight}
              snapPoints={[84, 168, 280]}
              onResize={(nextHeight) => setComposerDraftHeightPx(nextHeight)}
              onCommit={(finalHeight) => {
                setComposerDraftHeightPx(null);
                setAgentComposerHeightPx(finalHeight <= 92 ? null : finalHeight);
              }}
              onDoubleTap={() => {
                setComposerDraftHeightPx(null);
                setAgentComposerHeightPx(null);
              }}
              ariaLabel={t('mobile.agent.dragComposerAria')}
            />

            {/* Status Notice Banner */}
            {statusNotice && (
              <div className="mb-1.5 rounded-xl border-[1.5px] border-current fill-mint px-2 py-1 flex items-center justify-between gap-1.5 text-[10.5px] font-black">
                <span className="inline-flex items-center gap-1 min-w-0 truncate">
                  {compacting && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                  <span className="truncate">{statusNotice}</span>
                </span>
                {!compacting && (
                  <button
                    type="button"
                    onClick={() => setStatusNotice(null)}
                    aria-label={t('agent.proposalDismissAria')}
                    className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0 touch-manipulation"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {/* Queued Next Message Banner */}
            {queuedForThisCard && (
              <div
                title={queuedForThisCard.opts.message}
                className="mb-1.5 rounded-xl border-[1.5px] border-current fill-cream px-2 py-1 flex items-center justify-between gap-1.5 text-[10.5px] font-black shadow-[1.5px_1.5px_0_var(--shadow-ink)]"
              >
                <span className="inline-flex items-center gap-1 min-w-0">
                  <ListEnd className="w-3 h-3 shrink-0" />
                  <span className="shrink-0">{t('agent.queuedBanner')}</span>
                  <span className="truncate opacity-85 font-bold">
                    {queuedForThisCard.opts.message}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={clearQueuedAgentMessage}
                  aria-label={t('agent.queuedClearAria')}
                  className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0 touch-manipulation"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Slim Single-Row Horizontally Scrollable Active Context Chips Strip */}
            {hasMobileActiveChips && (
              <div
                data-testid="agent-mobile-active-chips"
                data-no-swipe="true"
                className="flex items-center gap-1.5 mb-1.5 overflow-x-auto no-scrollbar whitespace-nowrap py-0.5"
              >
                {pendingAgentAttachment && (
                  <span className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-lg border-[1.5px] border-current fill-lilac text-[10.5px] font-black shrink-0 max-w-[200px]">
                    <img
                      src={pendingAgentAttachment.dataUrl}
                      alt={pendingAgentAttachment.label || t('agent.attachmentLabel')}
                      className="w-6 h-5 object-cover rounded border border-current bg-black shrink-0"
                    />
                    <span className="truncate">
                      {pendingAgentAttachment.label || t('agent.attachmentLabel')}
                    </span>
                    {typeof pendingAgentAttachment.videoTimestampSec === 'number' && (
                      <span className="font-mono text-[9.5px] opacity-80 shrink-0">
                        {formatAttachmentTime(
                          pendingAgentAttachment.videoTimestampSec
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setPendingAgentAttachment(null)}
                      aria-label={t('agent.attachmentRemoveAria')}
                      className="p-0.5 opacity-80 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}

                {activeSkill && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-lilac text-[10.5px] font-black shrink-0 max-w-[200px]">
                    <span className="font-mono shrink-0">{activeSkill.command}</span>
                    <span className="truncate">{activeSkill.name}</span>
                    <button
                      type="button"
                      onClick={() => setActiveSkill(null)}
                      aria-label={t('agent.removeSkillAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}

                {compareCard && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-sky text-[10.5px] font-black shrink-0 max-w-[180px]">
                    <Link2 className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipCard', { title: compareCard.title })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompareCard(null)}
                      aria-label={t('agent.removeCompareAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}

                {mentionedRefNames.map((refName) => (
                  <span
                    key={refName}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-cream text-[10.5px] font-black shrink-0 max-w-[180px]"
                  >
                    <FileText className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipRef', { name: refName })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMentionedRefNames((prev) =>
                          prev.filter((n) => n !== refName)
                        )
                      }
                      aria-label={t('agent.removeRefAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}

                {resolvedMentionedStickies.map((st) => (
                  <span
                    key={st.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-mint text-[10.5px] font-black shrink-0 max-w-[170px]"
                  >
                    <StickyNoteIcon className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.chipSticky', { title: st.title })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMentionedStickyIds((prev) =>
                          prev.filter((id) => id !== st.id)
                        )
                      }
                      aria-label={t('agent.removeStickyAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}

                {hasNonDefaultReasoning && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[10.5px] font-black shrink-0 ${currentEffortMeta.fill}`}
                  >
                    <button
                      type="button"
                      onClick={cycleReasoningEffort}
                      className="cursor-pointer touch-manipulation"
                    >
                      {t('agent.effortPill', {
                        label: t(currentEffortMeta.labelKey),
                      })}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReasoningEffort(defaultReasoningEffort)}
                      aria-label={t('agent.proposalDismissAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}

                {hasNonDefaultVoice && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[10.5px] font-black shrink-0 max-w-[180px] ${currentVoiceMeta.fill}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        updateVoiceMenuPosition();
                        setVoiceMenuOpen(true);
                      }}
                      className="inline-flex items-center gap-1 min-w-0 cursor-pointer touch-manipulation"
                    >
                      <Smile className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">
                        {t('agent.voice.pill', {
                          label: t(currentVoiceMeta.labelKey),
                        })}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTutorStyle('default')}
                      aria-label={t('agent.voice.closeAria')}
                      className="opacity-75 hover:opacity-100 cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )}
              </div>
            )}

            {/* Inline Streaming Queue / Steer Mini Pills Above Capsule */}
            {isStreamingHere && hasDraftToSend && (
              <div
                data-testid="agent-mobile-stream-actions"
                className="flex items-center justify-end gap-1.5 mb-1.5"
              >
                <button
                  type="button"
                  onClick={handleQueueMessage}
                  title={t('agent.queueBtnTitle')}
                  className="ink-btn fill-cream min-h-[30px] px-2.5 py-0.5 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <ListEnd className="w-3 h-3 shrink-0" />
                  <span>{t('agent.queueBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSend()}
                  title={t('agent.steerTitle')}
                  className="ink-btn fill-coral min-h-[30px] px-2.5 py-0.5 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <CornerDownLeft className="w-3 h-3 shrink-0" />
                  <span>{t('agent.steerBtn')}</span>
                </button>
              </div>
            )}

            {/* Main Mobile Capsule Row */}
            <div
              data-testid="agent-mobile-capsule"
              className="rounded-2xl border-2 border-current fill-paper shadow-[2px_2px_0_var(--shadow-ink)] px-1.5 py-1 flex items-end gap-1.5 min-w-0"
            >
              {/* Left: [+] More Tools Button */}
              <button
                type="button"
                data-testid="agent-mobile-more-tools-btn"
                aria-label={t('mobile.agent.moreTools')}
                aria-expanded={moreToolsOpen}
                onClick={() => {
                  setMoreToolsOpen((prev) => {
                    const next = !prev;
                    if (!next) setVoiceMenuOpen(false);
                    return next;
                  });
                }}
                className={`relative min-h-[40px] min-w-[40px] rounded-xl border-[1.5px] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer touch-manipulation ${
                  moreToolsOpen
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : hasMobileNonDefaultTools
                      ? 'border-current fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border-current/45 fill-paper hover:bg-[var(--fill-cream)]'
                }`}
              >
                <Plus
                  className={`w-4 h-4 transition-transform duration-150 ${
                    moreToolsOpen ? 'rotate-45' : ''
                  }`}
                />
                {!moreToolsOpen && hasMobileNonDefaultTools && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 w-2 h-2 rounded-full border border-current bg-[var(--hl-yellow)]"
                  />
                )}
              </button>

              {/* Center: Auto-Growing or User-Resized Textarea */}
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  historyNavIdxRef.current = -1;
                  setInput(e.target.value);
                  setCaretPos(e.target.selectionStart ?? e.target.value.length);
                  setManualMenu(null);
                  setDismissedTriggerKey(null);
                }}
                onClick={(e) =>
                  setCaretPos(e.currentTarget.selectionStart ?? input.length)
                }
                onKeyUp={(e) =>
                  setCaretPos(e.currentTarget.selectionStart ?? input.length)
                }
                onKeyDown={handleTextareaKeyDown}
                onPaste={handleComposerPaste}
                rows={1}
                style={
                  activeCustomComposerHeight !== null
                    ? {
                        height: `${Math.max(40, activeCustomComposerHeight - 36)}px`,
                      }
                    : undefined
                }
                placeholder={
                  isStreamingHere
                    ? t('agent.placeholderStreaming')
                    : activeSkill
                      ? t('agent.placeholderSkill', { name: activeSkill.name })
                      : t('agent.placeholderDefault')
                }
                className="flex-1 min-w-0 bg-transparent text-[15px] font-bold leading-snug resize-none focus:outline-none py-2 px-1 overflow-y-auto"
              />

              {/* Right: Dynamic Primary Action Button (Send -> Stop in-place) */}
              {isStreamingHere ? (
                <button
                  type="button"
                  onClick={handleStopStream}
                  title={t('agent.stopTitle')}
                  aria-label={t('agent.stopBtn')}
                  className="min-h-[40px] min-w-[40px] rounded-xl border-2 border-[#1E1D1B] bg-[#C82829] text-white inline-flex items-center justify-center shadow-[2px_2px_0_var(--shadow-ink)] hover:brightness-110 shrink-0 cursor-pointer touch-manipulation"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!hasDraftToSend}
                  aria-label={t('agent.sendAria')}
                  title={t('agent.sendBtn')}
                  className="ink-btn fill-sky min-h-[40px] min-w-[40px] p-0 rounded-xl inline-flex items-center justify-center shrink-0 disabled:opacity-45 cursor-pointer touch-manipulation"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Expandable [+] Tools Drawer (Clean Compact 2-Row Tray) */}
            {moreToolsOpen && (
              <div
                data-testid="agent-mobile-tools-drawer"
                data-no-swipe="true"
                className="mt-1.5 p-2 rounded-xl border-[1.5px] border-current fill-paper shadow-[2px_2px_0_var(--shadow-ink)] space-y-1.5"
              >
                {/* Row 1: Attach, / Skills, @ Mentions */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    data-testid="agent-attach-file-btn"
                    disabled={uploadingComposerFile}
                    onClick={() => composerFileInputRef.current?.click()}
                    title={t('agent.attach.btnTitle')}
                    aria-label={t('agent.attach.btnAria')}
                    className="min-h-[38px] px-2 py-1.5 rounded-lg border-[1.5px] border-current fill-paper hover:bg-[var(--fill-mint)] text-xs font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation disabled:opacity-50"
                  >
                    {uploadingComposerFile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{t('agent.attach.btnLabel')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreToolsOpen(false);
                      setManualMenu((curr) => (curr === 'slash' ? null : 'slash'));
                      textareaRef.current?.focus();
                    }}
                    title={t('agent.skillsBtnTitle')}
                    className={`min-h-[38px] px-2 py-1.5 rounded-lg border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      activePaletteKind === 'slash'
                        ? 'fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper hover:bg-[var(--fill-cream)]'
                    }`}
                  >
                    <Slash className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('agent.skillsBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreToolsOpen(false);
                      setManualMenu((curr) =>
                        curr === 'mention' ? null : 'mention'
                      );
                      textareaRef.current?.focus();
                    }}
                    title={t('agent.mentionBtnTitle')}
                    className={`min-h-[38px] px-2 py-1.5 rounded-lg border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      activePaletteKind === 'mention'
                        ? 'fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper hover:bg-[var(--fill-sky)]'
                    }`}
                  >
                    <AtSign className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('agent.mentionBtn')}</span>
                  </button>
                </div>

                {/* Row 2: Reasoning Effort, Tutor Voice Skin, & Optional Reset Height */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={cycleReasoningEffort}
                    title={t('agent.effortTooltip', {
                      hint: t(currentEffortMeta.hintKey),
                    })}
                    className={`flex-1 min-w-0 min-h-[36px] px-2.5 py-1 rounded-lg border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${currentEffortMeta.fill}`}
                  >
                    <span className="truncate">
                      {t('agent.effortPill', {
                        label: t(currentEffortMeta.labelKey),
                      })}
                    </span>
                  </button>
                  <button
                    ref={voiceTriggerRef}
                    type="button"
                    data-testid="tutor-style-trigger"
                    aria-haspopup="listbox"
                    aria-expanded={voiceMenuOpen}
                    onClick={() => {
                      if (voiceMenuOpen) {
                        setVoiceMenuOpen(false);
                      } else {
                        updateVoiceMenuPosition();
                        setVoiceMenuOpen(true);
                      }
                    }}
                    title={t('agent.voice.tooltip', {
                      label: t(currentVoiceMeta.labelKey),
                      hint: t(currentVoiceMeta.hintKey),
                    })}
                    className={`flex-1 min-w-0 min-h-[36px] px-2.5 py-1 rounded-lg border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer touch-manipulation ${
                      tutorStyle === 'default'
                        ? 'fill-paper hover:bg-[var(--fill-lilac)]'
                        : `${currentVoiceMeta.fill} shadow-[1.5px_1.5px_0_var(--shadow-ink)]`
                    }`}
                  >
                    <Smile className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {t('agent.voice.pill', {
                        label: t(currentVoiceMeta.labelKey),
                      })}
                    </span>
                  </button>
                  {agentComposerHeightPx !== null && (
                    <button
                      type="button"
                      data-testid="agent-mobile-reset-height-btn"
                      onClick={() => {
                        setComposerDraftHeightPx(null);
                        setAgentComposerHeightPx(null);
                      }}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border-[1.5px] border-current/65 fill-paper hover:bg-[var(--fill-cream)] text-[11px] font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer shrink-0 touch-manipulation"
                    >
                      <RotateCcw className="w-3 h-3 shrink-0" />
                      <span>{t('mobile.agent.resetHeight')}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Viewport-Clamped AI Tutor Voice Skin Selector Popover */}
      {voiceMenuOpen &&
        voiceMenuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={voicePopoverRef}
            role="listbox"
            data-testid="tutor-style-popover"
            data-no-ai-context="true"
            aria-label={t('agent.voice.menuTitle')}
            style={{
              position: 'fixed',
              top: voiceMenuPos.top,
              left: voiceMenuPos.left,
              width: voiceMenuPos.width,
              transform: voiceMenuPos.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="z-[80] ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]"
          >
            <div className="px-2.5 py-1.5 border-b-2 border-current fill-lilac flex items-center justify-between gap-2">
              <span className="text-[11px] font-black inline-flex items-center gap-1 min-w-0 truncate">
                <Smile className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('agent.voice.menuTitle')}</span>
              </span>
              <button
                type="button"
                onClick={() => setVoiceMenuOpen(false)}
                aria-label={t('agent.voice.closeAria')}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-1.5 space-y-1 max-h-[280px] overflow-y-auto overflow-x-hidden ink-scroll">
              {TUTOR_VOICE_OPTIONS.map((opt) => {
                const active = tutorStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-testid="tutor-style-option"
                    data-voice-id={opt.id}
                    onClick={() => {
                      setTutorStyle(opt.id);
                      setVoiceMenuOpen(false);
                      textareaRef.current?.focus();
                    }}
                    className={`w-full min-w-0 text-left px-2 py-1.5 rounded-lg border-[1.5px] transition-colors cursor-pointer flex items-start justify-between gap-1.5 ${
                      active
                        ? `border-current ${opt.fill} shadow-[1.5px_1.5px_0_var(--shadow-ink)]`
                        : 'border-transparent hover:border-current/45 hover:bg-[var(--bg-muted)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11.5px] font-black leading-snug truncate">
                        {t(opt.labelKey)}
                      </div>
                      <div className="text-[10px] font-medium opacity-75 leading-snug break-words">
                        {t(opt.hintKey)}
                      </div>
                    </div>
                    {active && (
                      <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 em-green" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}

      {/* Drag-Over Compare Drop Overlay */}
      {isDropTarget && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--fill-lilac) 86%, transparent)',
          }}
          className="pointer-events-none absolute inset-1.5 z-20 rounded-xl border-[2.5px] border-dashed border-current backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center"
        >
          <div className="ink-card fill-paper px-3 py-2 flex flex-col items-center gap-1">
            <Link2 className="w-5 h-5" />
            <span className="text-xs font-black">{t('agent.dropTitle')}</span>
            <span className="text-[11px] font-bold opacity-80">
              {t('agent.dropDesc')}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentPane;
