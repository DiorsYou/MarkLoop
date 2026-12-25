import { create } from 'zustand';
import type {
  AccentToken,
  AgentChatRequest,
  BentoSpan,
  CardRenderKind,
  ChatMessage,
  ContextBudgetSnapshot,
  CustomToolDefinition,
  ExtractCardsRequest,
  ExtractCardsResponse,
  ForgePluginRequest,
  HarnessTraceEvent,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
  OSCommandRequest,
  PendingToolProposal,
  PublicSettings,
  StickyNote,
  StudyPlanItem,
  UIActionEvent,
  UIPreferences,
} from '@learning-os/shared';
import * as api from '../lib/api';

type ThemeMode = 'sketch-light' | 'chalk-dark';
type SettingsTab = 'api' | 'mobile' | 'tools';

export interface FocusTimerState {
  label: string;
  remainingSec: number;
  totalSec: number;
  running: boolean;
}

export const DEFAULT_UI_PREFERENCES: UIPreferences = {
  fontScale: 1,
  lineHeight: 1.72,
  paperTint: 'warm',
  highlightYellow: '#FFE77A',
  defaultReasoningEffort: 'medium',
};

const VALID_PAPER_TINTS: ReadonlySet<UIPreferences['paperTint']> = new Set([
  'warm',
  'ivory',
  'sage',
  'cool',
]);

const VALID_EFFORTS: ReadonlySet<UIPreferences['defaultReasoningEffort']> = new Set([
  'low',
  'medium',
  'high',
]);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

let uiSignalSeq = 0;
function nextUiSignalSeq(): number {
  uiSignalSeq += 1;
  return uiSignalSeq;
}

function normalizePreferences(
  input?: Partial<UIPreferences> | null,
  base: UIPreferences = DEFAULT_UI_PREFERENCES,
): UIPreferences {
  const rawScale =
    typeof input?.fontScale === 'number' && Number.isFinite(input.fontScale)
      ? input.fontScale
      : base.fontScale;
  const fontScale = Math.round(Math.min(1.35, Math.max(0.85, rawScale)) * 100) / 100;

  const rawLineHeight =
    typeof input?.lineHeight === 'number' && Number.isFinite(input.lineHeight)
      ? input.lineHeight
      : base.lineHeight;
  const lineHeight = Math.round(Math.min(2.0, Math.max(1.45, rawLineHeight)) * 100) / 100;

  const paperTint =
    input?.paperTint && VALID_PAPER_TINTS.has(input.paperTint)
      ? input.paperTint
      : base.paperTint;

  const highlightYellow =
    typeof input?.highlightYellow === 'string' && HEX_COLOR_RE.test(input.highlightYellow.trim())
      ? input.highlightYellow.trim().toUpperCase()
      : base.highlightYellow;

  const defaultReasoningEffort =
    input?.defaultReasoningEffort && VALID_EFFORTS.has(input.defaultReasoningEffort)
      ? input.defaultReasoningEffort
      : base.defaultReasoningEffort;

  return {
    fontScale,
    lineHeight,
    paperTint,
    highlightYellow,
    defaultReasoningEffort,
  };
}

function applyPreferencesToDom(prefs: UIPreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--user-font-scale', String(prefs.fontScale));
  root.style.setProperty('--user-line-height', String(prefs.lineHeight));
  root.setAttribute('data-paper-tint', prefs.paperTint);
  if (prefs.highlightYellow && HEX_COLOR_RE.test(prefs.highlightYellow)) {
    root.style.setProperty('--user-hl-yellow', prefs.highlightYellow);
  } else {
    root.style.removeProperty('--user-hl-yellow');
  }
  try {
    localStorage.setItem('markloop-preferences', JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export interface ToolActivityItem {
  id: string;
  name: string;
  status: 'running' | 'ok' | 'error';
  summary: string;
}

export interface OSCreatedTarget {
  kind: 'plugin' | 'card' | 'sticky' | 'plan';
  label: string;
  pluginId?: string;
  cardId?: string;
}

export interface OSCommandState {
  running: boolean;
  open: boolean;
  prompt: string;
  stickyId: string | null;
  reply: string;
  toolActivities: ToolActivityItem[];
  createdTargets: OSCreatedTarget[];
  error: string | null;
}

const INITIAL_OS_COMMAND_STATE: OSCommandState = {
  running: false,
  open: false,
  prompt: '',
  stickyId: null,
  reply: '',
  toolActivities: [],
  createdTargets: [],
  error: null,
};

const DEFAULT_SKILLS: LearningSkillDefinition[] = [
  {
    id: 'builtin-card',
    command: '/card',
    name: '拆成新卡片',
    description: '把当前主题或 @资料 整理为结构化的 Markdown 卡片',
    category: 'create',
    promptTemplate:
      '请把当前核心知识点或 @提及的参考资料整理为 1 张结构清晰、带 ==高亮== 重点的 Markdown 卡片，并调用 create_card 写入当前插件。',
  },
  {
    id: 'builtin-plan',
    command: '/plan',
    name: '排入今日计划',
    description: '生成 1-3 条 5-15 分钟可执行碎片学习任务写入桌面清单',
    category: 'create',
    promptTemplate:
      '请结合当前卡片与学习进度，调用 create_plan_item 添加 1-3 条具体可执行的 5-15 分钟碎片学习任务。',
  },
  {
    id: 'builtin-sticky',
    command: '/sticky',
    name: '浓缩贴便签',
    description: '把关键公式、口诀或避坑点贴成手账便签',
    category: 'create',
    promptTemplate:
      '请把最核心的公式、易错对比或速查口诀浓缩成精炼便签，调用 pin_sticky_note 贴到 OS 桌面。',
  },
  {
    id: 'builtin-quiz',
    command: '/quiz',
    name: '苏格拉底出题',
    description: '出 2 道带隐蔽陷阱的诊断题，等待你作答后再揭晓',
    category: 'drill',
    preferredMode: 'quiz',
    promptTemplate:
      '请针对当前知识点出 2 道带有常见误区陷阱的诊断题，先不要透露答案，等待用户作答后再逐一点评。',
  },
  {
    id: 'builtin-feynman',
    command: '/feynman',
    name: '费曼反向考核',
    description: 'AI 扮演好奇初学者追问，检验你是否真正讲得明白',
    category: 'drill',
    preferredMode: 'socratic',
    promptTemplate:
      '请你扮演一个打破砂锅问到底的初学者，要求我用大白话讲清当前概念；每次针对我的解释追问一个直击本质的问题，直到没有任何术语糊弄为止。',
  },
  {
    id: 'builtin-compare',
    command: '/compare',
    name: '跨卡串联对比',
    description: '把当前卡片与 @卡片 / 对比卡做结构化异同与边界对比',
    category: 'analyze',
    promptTemplate:
      '请把当前卡片与对比卡片做深度结构化对比：核心差异、适用边界、易混淆点，以及二者如何串联使用。',
  },
  {
    id: 'builtin-deep',
    command: '/deep',
    name: '深度思考推演',
    description: '进入深度思考模式，做严谨推导、边界条件与复杂度证明',
    category: 'analyze',
    preferredMode: 'reasoner',
    promptTemplate:
      '请进行严谨的第一性原理推演：给出推导步骤、极端边界条件、复杂度分析或反例检验。',
  },
  {
    id: 'builtin-review',
    command: '/review',
    name: '薄弱点复盘',
    description: '结合互动卡片进度、复习状态与高亮生成下一步复盘建议',
    category: 'analyze',
    promptTemplate:
      '请结合当前卡片的实时交互遥测进度、高亮重点和间隔复习掌握度，指出最可能的薄弱环节并给出立刻可执行的 3 步复盘方案。',
  },
  {
    id: 'builtin-clear',
    command: '/clear',
    name: '清空本卡对话',
    description: '立即清空当前卡片的对话历史，开启全新一轮讨论',
    category: 'session',
    promptTemplate: '',
    localAction: 'clear_chat',
  },
];

let activeStreamController: AbortController | null = null;
let activeStreamGeneration = 0;

let activeOSController: AbortController | null = null;
let activeOSGeneration = 0;

function applyTraceToToolActivities(
  current: ToolActivityItem[],
  trace: HarnessTraceEvent,
): ToolActivityItem[] {
  if (trace.type === 'tool_call') {
    const name = extractToolName(trace);
    return [
      ...current,
      {
        id: trace.id,
        name,
        status: 'running',
        summary: trace.summary,
      },
    ];
  }
  if (trace.type === 'tool_result') {
    const name = extractToolName(trace);
    const failed =
      trace.detail?.ok === false ||
      (typeof trace.detail?.error === 'string' && trace.detail.error.length > 0);
    const nextStatus: 'ok' | 'error' = failed ? 'error' : 'ok';

    let matchIdx = -1;
    for (let i = current.length - 1; i >= 0; i -= 1) {
      if (current[i].status === 'running' && current[i].name === name) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx === -1) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (current[i].status === 'running') {
          matchIdx = i;
          break;
        }
      }
    }

    if (matchIdx >= 0) {
      return current.map((item, idx) =>
        idx === matchIdx ? { ...item, status: nextStatus, summary: trace.summary } : item,
      );
    }
    return [
      ...current,
      {
        id: trace.id,
        name,
        status: nextStatus,
        summary: trace.summary,
      },
    ];
  }
  if (trace.type === 'vision_bridge') {
    return [
      ...current,
      {
        id: trace.id,
        name: 'vision_bridge',
        status: 'ok',
        summary: trace.summary,
      },
    ];
  }
  if (trace.type === 'tool_proposal') {
    const name = extractToolName(trace);
    return [
      ...current,
      {
        id: trace.id,
        name,
        status: 'running',
        summary: trace.summary,
      },
    ];
  }
  return current;
}

function extractToolProposalFromTrace(
  trace: HarnessTraceEvent,
): PendingToolProposal | null {
  if (trace.type !== 'tool_proposal' || !trace.detail || typeof trace.detail !== 'object') {
    return null;
  }
  const raw =
    trace.detail.proposal && typeof trace.detail.proposal === 'object'
      ? (trace.detail.proposal as Record<string, unknown>)
      : (trace.detail as Record<string, unknown>);
  if (typeof raw.proposalId !== 'string' || typeof raw.name !== 'string') {
    return null;
  }
  return {
    proposalId: raw.proposalId,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : '',
    parametersSchema:
      raw.parametersSchema && typeof raw.parametersSchema === 'object'
        ? (raw.parametersSchema as Record<string, unknown>)
        : {},
    scriptCode: typeof raw.scriptCode === 'string' ? raw.scriptCode : '',
    allowedPaths: Array.isArray(raw.allowedPaths)
      ? raw.allowedPaths.filter((p): p is string => typeof p === 'string')
      : undefined,
    safetyWarnings: Array.isArray(raw.safetyWarnings)
      ? raw.safetyWarnings.filter((w): w is string => typeof w === 'string')
      : [],
    sampleArgs:
      raw.sampleArgs && typeof raw.sampleArgs === 'object'
        ? (raw.sampleArgs as Record<string, unknown>)
        : undefined,
    createdAt:
      typeof raw.createdAt === 'string' ? raw.createdAt : trace.timestamp,
  };
}

function upsertPendingProposal(
  list: PendingToolProposal[],
  proposal: PendingToolProposal | null,
): PendingToolProposal[] {
  if (!proposal) return list;
  const exists = list.some((p) => p.proposalId === proposal.proposalId);
  if (exists) {
    return list.map((p) => (p.proposalId === proposal.proposalId ? proposal : p));
  }
  return [proposal, ...list];
}

function extractCreatedTargetFromPatch(
  patch: Record<string, unknown>,
): OSCreatedTarget | null {
  const kind = typeof patch.kind === 'string' ? patch.kind : '';
  const payload =
    patch.payload && typeof patch.payload === 'object'
      ? (patch.payload as Record<string, unknown>)
      : null;

  if (kind === 'plugin_created') {
    const pluginObj =
      (patch.plugin && typeof patch.plugin === 'object'
        ? (patch.plugin as Record<string, unknown>)
        : payload) ?? {};
    const pluginId =
      typeof patch.pluginId === 'string'
        ? patch.pluginId
        : typeof pluginObj.id === 'string'
          ? pluginObj.id
          : undefined;
    if (!pluginId) return null;
    const label =
      typeof pluginObj.name === 'string' && pluginObj.name
        ? pluginObj.name
        : '新建知识插件';
    return { kind: 'plugin', label, pluginId };
  }

  if (kind === 'card_created' || kind === 'card_updated') {
    const cardObj =
      (patch.card && typeof patch.card === 'object'
        ? (patch.card as Record<string, unknown>)
        : payload) ?? {};
    const pluginId =
      typeof patch.pluginId === 'string'
        ? patch.pluginId
        : typeof cardObj.pluginId === 'string'
          ? cardObj.pluginId
          : undefined;
    const cardId =
      typeof patch.cardId === 'string'
        ? patch.cardId
        : typeof cardObj.id === 'string'
          ? cardObj.id
          : undefined;
    if (!pluginId) return null;
    const label =
      typeof cardObj.title === 'string' && cardObj.title ? cardObj.title : '新生成卡片';
    return { kind: 'card', label, pluginId, cardId };
  }

  if (kind === 'sticky_updated' || kind === 'sticky_created') {
    const stickyObj =
      (patch.sticky && typeof patch.sticky === 'object'
        ? (patch.sticky as Record<string, unknown>)
        : payload) ?? {};
    const pluginId =
      typeof stickyObj.pluginId === 'string'
        ? stickyObj.pluginId
        : typeof patch.pluginId === 'string'
          ? patch.pluginId
          : undefined;
    const cardId =
      typeof stickyObj.cardId === 'string'
        ? stickyObj.cardId
        : typeof patch.cardId === 'string'
          ? patch.cardId
          : undefined;
    if (!pluginId) return null;
    const title =
      typeof stickyObj.title === 'string' && stickyObj.title ? stickyObj.title : '便签';
    return { kind: 'sticky', label: `便签直达：${title}`, pluginId, cardId };
  }

  return null;
}

function extractToolName(trace: HarnessTraceEvent): string {
  const detail = trace.detail;
  if (detail && typeof detail === 'object') {
    for (const key of ['tool', 'toolName', 'name']) {
      const val = detail[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  }
  const match = /\b([a-z][a-z0-9_]{2,})\b/i.exec(trace.summary);
  return match?.[1] ?? trace.type;
}

function sortStickies(list: StickyNote[]): StickyNote[] {
  return [...list].sort((a, b) => {
    const aPinned = a.pinned ? 1 : 0;
    const bPinned = b.pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return Date.parse(b.updatedAt || b.createdAt || '') - Date.parse(a.updatedAt || a.createdAt || '');
  });
}

function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'chalk-dark' ? '#17181B' : '#FAF6EC');
  }
  try {
    localStorage.setItem('markloop-theme', theme);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export interface OSStoreState {
  loading: boolean;
  error: string | null;
  level: 'home' | 'plugin';
  theme: ThemeMode;
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  activePluginId: string | null;
  activeCardId: string | null;
  compareCardId: string | null;
  chatsByCard: Record<string, ChatMessage[]>;
  streamingCardId: string | null;
  streamingText: string;
  activeToolActivities: ToolActivityItem[];
  osCommandState: OSCommandState;
  skills: LearningSkillDefinition[];
  customTools: CustomToolDefinition[];
  pendingToolProposals: PendingToolProposal[];
  widgetTelemetry: Record<string, Record<string, unknown>>;
  traces: HarnessTraceEvent[];
  contextBudget: ContextBudgetSnapshot | null;
  settings: PublicSettings | null;
  preferences: UIPreferences;
  uiBentoCollapsed: { value: boolean; seq: number } | null;
  uiFullscreenCard: { open: boolean; seq: number } | null;
  focusTimer: FocusTimerState | null;
  pendingAgentDraft: { text: string; seq: number } | null;
  xrayOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  forgeOpen: boolean;

  bootstrap: () => Promise<void>;
  refreshVault: () => Promise<void>;
  loadDemoWorkspace: () => Promise<void>;
  goHome: () => void;
  openPlugin: (pluginId: string, cardId?: string) => Promise<void>;
  selectCard: (cardId: string) => Promise<void>;
  setCompareCard: (cardId: string | null) => void;
  setWidgetTelemetry: (cardId: string, payload: Record<string, unknown>) => void;
  abortAgentStream: (mode?: 'stop' | 'steer') => string;
  runOSCommand: (req: OSCommandRequest) => Promise<void>;
  abortOSCommand: (mode?: 'stop' | 'steer') => string;
  clearOSCommand: () => void;
  sendAgentMessage: (opts: {
    message: string;
    mode: AgentChatRequest['mode'];
    compareCardId?: string;
    frameDataUrl?: string;
    videoTimestampSec?: number;
    skillCommand?: string;
    mentionedRefNames?: string[];
    mentionedStickyIds?: string[];
    enabledRefNames?: string[];
    strictGrounding?: boolean;
    reasoningEffort?: 'low' | 'medium' | 'high';
  }) => Promise<void>;
  addCard: (
    pluginId: string,
    input: {
      title: string;
      tag: string;
      summary: string;
      renderKind: CardRenderKind;
      content: string;
      accent: AccentToken;
      bentoSpan?: BentoSpan;
      estimatedMinutes?: number;
    },
  ) => Promise<KnowledgeCard | null>;
  updateCard: (
    pluginId: string,
    cardId: string,
    patch: Partial<KnowledgeCard>,
  ) => Promise<void>;
  reorderCards: (pluginId: string, orderedIds: string[]) => Promise<void>;
  reviewCard: (pluginId: string, cardId: string, rating: 1 | 2 | 3 | 4) => Promise<void>;
  removeCard: (pluginId: string, cardId: string) => Promise<void>;
  addPlan: (
    text: string,
    pluginId?: string,
    cardId?: string,
    estimatedMinutes?: number,
  ) => Promise<void>;
  togglePlan: (id: string) => Promise<void>;
  removePlan: (id: string) => Promise<void>;
  addSticky: (
    title: string,
    text: string,
    accent?: AccentToken,
    pluginId?: string,
    cardId?: string,
  ) => Promise<void>;
  updateSticky: (id: string, patch: Partial<StickyNote>) => Promise<void>;
  removeSticky: (id: string) => Promise<void>;
  forgeNewPlugin: (req: ForgePluginRequest) => Promise<void>;
  extractCardsFromReferences: (
    pluginId: string,
    payload: ExtractCardsRequest,
  ) => Promise<ExtractCardsResponse>;
  chunkVideoIntoNotes: (
    pluginId: string,
    cardId: string,
    transcriptText: string,
  ) => Promise<void>;
  toggleTheme: () => Promise<void>;
  updatePreferences: (patch: Partial<UIPreferences>) => Promise<UIPreferences>;
  resetPreferences: () => Promise<UIPreferences>;
  applyUIAction: (action: UIActionEvent) => void;
  setPendingAgentDraft: (text: string | null) => void;
  startFocusTimer: (minutes: number, label?: string) => void;
  toggleFocusTimerRunning: () => void;
  tickFocusTimer: () => void;
  stopFocusTimer: () => void;
  setXrayOpen: (v: boolean) => void;
  setSettingsOpen: (v: boolean, tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  setForgeOpen: (v: boolean) => void;
  saveSettings: (patch: Record<string, unknown>) => Promise<void>;
  refreshCustomTools: () => Promise<void>;
  approveToolProposal: (
    proposalId: string,
    opts?: { runSample?: boolean; scriptCode?: string },
  ) => Promise<api.ApproveCustomToolResponse | null>;
  rejectToolProposal: (proposalId: string) => Promise<void>;
  toggleCustomTool: (id: string, enabled: boolean) => Promise<void>;
  removeCustomTool: (id: string) => Promise<void>;
  clearCardChat: (cardId: string) => Promise<void>;
  clearError: () => void;
}

export const useOSStore = create<OSStoreState>((set, get) => ({
  loading: true,
  error: null,
  level: 'home',
  theme: 'sketch-light',
  plugins: [],
  plans: [],
  stickies: [],
  activePluginId: null,
  activeCardId: null,
  compareCardId: null,
  chatsByCard: {},
  streamingCardId: null,
  streamingText: '',
  activeToolActivities: [],
  osCommandState: INITIAL_OS_COMMAND_STATE,
  skills: DEFAULT_SKILLS,
  customTools: [],
  pendingToolProposals: [],
  widgetTelemetry: {},
  traces: [],
  contextBudget: null,
  settings: null,
  preferences: DEFAULT_UI_PREFERENCES,
  uiBentoCollapsed: null,
  uiFullscreenCard: null,
  focusTimer: null,
  pendingAgentDraft: null,
  xrayOpen: false,
  settingsOpen: false,
  settingsTab: 'api',
  forgeOpen: false,

  bootstrap: async () => {
    set({ loading: true, error: null });
    try {
      const [plugins, plans, stickies, settings, fetchedSkills, customToolsData, fetchedPrefs] =
        await Promise.all([
          api.fetchPlugins(),
          api.fetchPlans(),
          api.fetchStickies(),
          api.fetchSettings(),
          api.fetchSkills().catch(() => DEFAULT_SKILLS),
          api.listCustomTools().catch(() => ({ tools: [], proposals: [] })),
          api.fetchPreferences().catch(() => DEFAULT_UI_PREFERENCES),
        ]);
      const theme: ThemeMode =
        settings?.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
      applyThemeToDom(theme);
      const preferences = normalizePreferences(fetchedPrefs);
      applyPreferencesToDom(preferences);
      set({
        plugins,
        plans,
        stickies: sortStickies(stickies),
        settings,
        preferences,
        skills: fetchedSkills.length > 0 ? fetchedSkills : DEFAULT_SKILLS,
        customTools: customToolsData.tools,
        pendingToolProposals: customToolsData.proposals,
        theme,
        loading: false,
        error: null,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : '初始化学习台失败，请检查后端服务是否启动',
      });
    }
  },

  refreshVault: async () => {
    try {
      const [plugins, plans, stickies] = await Promise.all([
        api.fetchPlugins(),
        api.fetchPlans(),
        api.fetchStickies(),
      ]);
      const { activePluginId, activeCardId } = get();
      let nextCardId = activeCardId;
      if (activePluginId) {
        const plugin = plugins.find((p) => p.id === activePluginId);
        if (plugin && (!activeCardId || !plugin.cards.some((c) => c.id === activeCardId))) {
          nextCardId = plugin.cards[0]?.id ?? null;
        }
      }
      set({ plugins, plans, stickies: sortStickies(stickies), activeCardId: nextCardId });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : '同步本地知识库失败',
      });
    }
  },

  loadDemoWorkspace: async () => {
    set({ error: null });
    try {
      const res = await api.seedDemoWorkspace();
      set({
        plugins: res.plugins,
        plans: res.plans,
        stickies: sortStickies(res.stickies),
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : '载入官方演示示例失败',
      });
    }
  },

  goHome: () => {
    set({
      level: 'home',
      compareCardId: null,
    });
  },

  openPlugin: async (pluginId, cardId) => {
    const plugin = get().plugins.find((p) => p.id === pluginId);
    const targetCardId =
      cardId && plugin?.cards.some((c) => c.id === cardId)
        ? cardId
        : (plugin?.cards[0]?.id ?? cardId ?? null);

    set({
      level: 'plugin',
      activePluginId: pluginId,
      activeCardId: targetCardId,
      compareCardId: null,
    });

    if (targetCardId) {
      try {
        const history = await api.fetchChatHistory(targetCardId);
        set((state) => ({
          chatsByCard: {
            ...state.chatsByCard,
            [targetCardId]: history,
          },
        }));
      } catch {
        // Keep existing cached chat history on transient failure
      }
    }
  },

  selectCard: async (cardId) => {
    set((state) => ({
      activeCardId: cardId,
      compareCardId: state.compareCardId === cardId ? null : state.compareCardId,
    }));

    try {
      const history = await api.fetchChatHistory(cardId);
      set((state) => ({
        chatsByCard: {
          ...state.chatsByCard,
          [cardId]: history,
        },
      }));
    } catch {
      // Keep existing local history if fetch fails
    }
  },

  setCompareCard: (cardId) => {
    set((state) => ({
      compareCardId: cardId && cardId === state.activeCardId ? null : cardId,
    }));
  },

  setWidgetTelemetry: (cardId, payload) => {
    set((state) => ({
      widgetTelemetry: {
        ...state.widgetTelemetry,
        [cardId]: {
          ...(state.widgetTelemetry[cardId] ?? {}),
          ...payload,
          _updatedAt: new Date().toISOString(),
        },
      },
    }));
  },

  abortOSCommand: (mode = 'stop') => {
    const partial = get().osCommandState.reply;
    activeOSGeneration += 1;
    if (activeOSController) {
      activeOSController.abort();
      activeOSController = null;
    }

    set((s) => ({
      osCommandState: {
        ...s.osCommandState,
        running: false,
        reply:
          mode === 'stop' && partial.trim()
            ? `${partial}\n\n> *[已由你打断]*`
            : partial,
        toolActivities:
          mode === 'steer'
            ? []
            : s.osCommandState.toolActivities.map((item) =>
                item.status === 'running'
                  ? { ...item, status: 'error' as const, summary: `${item.summary}（已停止）` }
                  : item,
              ),
      },
    }));

    return partial;
  },

  clearOSCommand: () => {
    activeOSGeneration += 1;
    if (activeOSController) {
      activeOSController.abort();
      activeOSController = null;
    }
    set({ osCommandState: INITIAL_OS_COMMAND_STATE });
  },

  runOSCommand: async (req) => {
    const trimmed = req.message.trim();
    if (!trimmed) return;

    let interruptedPreviousText = req.interruptedPreviousText;
    if (get().osCommandState.running) {
      const partial = get().abortOSCommand('steer');
      if (partial.trim()) {
        interruptedPreviousText = partial;
      }
    }

    const controller = new AbortController();
    activeOSController = controller;
    activeOSGeneration += 1;
    const myGen = activeOSGeneration;

    set({
      error: null,
      osCommandState: {
        running: true,
        open: true,
        prompt: trimmed,
        stickyId: req.stickyId ?? null,
        reply: '',
        toolActivities: [],
        createdTargets: [],
        error: null,
      },
    });

    let accumulated = '';
    let shouldRefreshVault = false;

    try {
      await api.streamOSCommand(
        {
          ...req,
          message: trimmed,
          interruptedPreviousText,
        },
        {
          onTrace: (trace) => {
            if (myGen !== activeOSGeneration) return;
            const proposal = extractToolProposalFromTrace(trace);
            set((s) => ({
              traces: [...s.traces, trace].slice(-120),
              pendingToolProposals: upsertPendingProposal(s.pendingToolProposals, proposal),
              osCommandState: {
                ...s.osCommandState,
                toolActivities: applyTraceToToolActivities(
                  s.osCommandState.toolActivities,
                  trace,
                ),
              },
            }));
          },
          onBudget: (budget) => {
            if (myGen !== activeOSGeneration) return;
            set({ contextBudget: budget });
          },
          onTextDelta: (delta) => {
            if (myGen !== activeOSGeneration) return;
            accumulated += delta;
            set((s) => ({
              osCommandState: {
                ...s.osCommandState,
                reply: accumulated,
              },
            }));
          },
          onStatePatch: (patch) => {
            if (myGen !== activeOSGeneration) return;
            if (patch.kind === 'ui_action' && patch.action && typeof patch.action === 'object') {
              get().applyUIAction(patch.action as UIActionEvent);
              return;
            }
            shouldRefreshVault = true;
            const target = extractCreatedTargetFromPatch(patch);
            if (target) {
              set((s) => {
                const exists = s.osCommandState.createdTargets.some(
                  (t) =>
                    t.pluginId === target.pluginId &&
                    t.cardId === target.cardId &&
                    t.kind === target.kind,
                );
                if (exists) return s;
                return {
                  osCommandState: {
                    ...s.osCommandState,
                    createdTargets: [...s.osCommandState.createdTargets, target],
                  },
                };
              });
            }
            void get().refreshVault();
          },
          onDone: (payload) => {
            if (myGen !== activeOSGeneration) return;
            const serverBudget =
              payload.budget && typeof payload.budget === 'object'
                ? (payload.budget as ContextBudgetSnapshot)
                : null;
            const serverReply =
              payload.message &&
              typeof payload.message === 'object' &&
              typeof (payload.message as { content?: unknown }).content === 'string'
                ? (payload.message as { content: string }).content
                : typeof payload.reply === 'string'
                  ? payload.reply
                  : '';
            const finalReply = accumulated || serverReply;

            set((s) => ({
              contextBudget: serverBudget ?? s.contextBudget,
              osCommandState: {
                ...s.osCommandState,
                running: false,
                reply: finalReply || s.osCommandState.reply,
              },
            }));
          },
          onError: (err) => {
            if (myGen !== activeOSGeneration) return;
            set((s) => ({
              osCommandState: {
                ...s.osCommandState,
                running: false,
                error: err.message,
              },
            }));
          },
        },
        controller.signal,
      );

      if (myGen !== activeOSGeneration || controller.signal.aborted) return;

      set((s) => ({
        osCommandState: {
          ...s.osCommandState,
          running: false,
        },
      }));

      if (shouldRefreshVault) {
        await get().refreshVault();
      }
    } catch (err) {
      if (myGen !== activeOSGeneration || controller.signal.aborted) return;
      set((s) => ({
        osCommandState: {
          ...s.osCommandState,
          running: false,
          error: err instanceof Error ? err.message : '指令执行中断',
        },
      }));
    } finally {
      if (myGen === activeOSGeneration && activeOSController === controller) {
        activeOSController = null;
      }
    }
  },

  abortAgentStream: (mode = 'stop') => {
    const state = get();
    const partial = state.streamingText;
    const targetCardId = state.streamingCardId;

    activeStreamGeneration += 1;
    if (activeStreamController) {
      activeStreamController.abort();
      activeStreamController = null;
    }

    if (targetCardId) {
      const trimmed = partial.trim();
      set((s) => {
        const nextActivities =
          mode === 'steer'
            ? []
            : s.activeToolActivities.map((item) =>
                item.status === 'running'
                  ? { ...item, status: 'error' as const, summary: `${item.summary}（已停止）` }
                  : item,
              );

        if (!trimmed) {
          return {
            streamingCardId: null,
            streamingText: '',
            activeToolActivities: nextActivities,
          };
        }

        const interruptedMsg: ChatMessage = {
          id: `local-interrupted-${Date.now()}`,
          role: 'assistant',
          content: `${partial}\n\n> *[已由你打断]*`,
          timestamp: new Date().toISOString(),
        };

        return {
          streamingCardId: null,
          streamingText: '',
          activeToolActivities: nextActivities,
          chatsByCard: {
            ...s.chatsByCard,
            [targetCardId]: [...(s.chatsByCard[targetCardId] ?? []), interruptedMsg],
          },
        };
      });
    }

    return partial;
  },

  sendAgentMessage: async (opts) => {
    let interruptedPreviousText: string | undefined;
    if (get().streamingCardId !== null) {
      const partial = get().abortAgentStream('steer');
      if (partial.trim()) {
        interruptedPreviousText = partial;
      }
    }

    const state = get();
    const pluginId = state.activePluginId;
    const cardId = state.activeCardId;
    if (!pluginId || !cardId) return;

    const effectiveCompareId = opts.compareCardId ?? state.compareCardId ?? undefined;
    const activePlugin = state.plugins.find((p) => p.id === pluginId);
    const comparedCard = effectiveCompareId
      ? activePlugin?.cards.find((c) => c.id === effectiveCompareId)
      : undefined;

    const optimisticUserMsg: ChatMessage = {
      id: `local-user-${Date.now()}`,
      role: 'user',
      content: opts.message,
      timestamp: new Date().toISOString(),
      comparedCardTitle: comparedCard?.title,
    };

    const controller = new AbortController();
    activeStreamController = controller;
    activeStreamGeneration += 1;
    const myGen = activeStreamGeneration;

    set((s) => ({
      error: null,
      compareCardId: effectiveCompareId ?? s.compareCardId,
      streamingCardId: cardId,
      streamingText: '',
      activeToolActivities: [],
      chatsByCard: {
        ...s.chatsByCard,
        [cardId]: [...(s.chatsByCard[cardId] ?? []), optimisticUserMsg],
      },
    }));

    let accumulated = '';
    let gotDone = false;
    let shouldRefreshVault = false;

    try {
      await api.streamAgentChat(
        {
          pluginId,
          cardId,
          message: opts.message,
          mode: opts.mode,
          compareCardId: effectiveCompareId,
          widgetTelemetry: get().widgetTelemetry[cardId],
          frameDataUrl: opts.frameDataUrl,
          videoTimestampSec: opts.videoTimestampSec,
          skillCommand: opts.skillCommand,
          mentionedRefNames:
            opts.mentionedRefNames && opts.mentionedRefNames.length > 0
              ? opts.mentionedRefNames
              : undefined,
          mentionedStickyIds:
            opts.mentionedStickyIds && opts.mentionedStickyIds.length > 0
              ? opts.mentionedStickyIds
              : undefined,
          enabledRefNames:
            opts.enabledRefNames !== undefined ? opts.enabledRefNames : undefined,
          strictGrounding:
            typeof opts.strictGrounding === 'boolean' ? opts.strictGrounding : undefined,
          reasoningEffort: opts.reasoningEffort,
          interruptedPreviousText,
        },
        {
          onTrace: (trace) => {
            if (myGen !== activeStreamGeneration) return;
            const proposal = extractToolProposalFromTrace(trace);
            set((s) => ({
              traces: [...s.traces, trace].slice(-120),
              pendingToolProposals: upsertPendingProposal(s.pendingToolProposals, proposal),
              activeToolActivities: applyTraceToToolActivities(
                s.activeToolActivities,
                trace,
              ),
            }));
          },
          onBudget: (budget) => {
            if (myGen !== activeStreamGeneration) return;
            set({ contextBudget: budget });
          },
          onTextDelta: (delta) => {
            if (myGen !== activeStreamGeneration) return;
            accumulated += delta;
            set({ streamingText: accumulated });
          },
          onStatePatch: (patch) => {
            if (myGen !== activeStreamGeneration) return;
            if (patch.kind === 'ui_action' && patch.action && typeof patch.action === 'object') {
              get().applyUIAction(patch.action as UIActionEvent);
              return;
            }
            if (
              patch.kind === 'card_updated' &&
              typeof patch.pluginId === 'string' &&
              patch.card &&
              typeof patch.card === 'object'
            ) {
              const updatedCard = patch.card as KnowledgeCard;
              const targetPluginId = patch.pluginId;
              set((s) => ({
                plugins: s.plugins.map((p) =>
                  p.id === targetPluginId
                    ? {
                        ...p,
                        cards: p.cards.map((c) => (c.id === updatedCard.id ? updatedCard : c)),
                      }
                    : p,
                ),
              }));
            }
            shouldRefreshVault = true;
            void get().refreshVault();
          },
          onDone: (payload) => {
            if (myGen !== activeStreamGeneration) return;
            gotDone = true;
            const serverMsg =
              payload.message && typeof payload.message === 'object'
                ? (payload.message as ChatMessage)
                : null;
            const serverBudget =
              payload.budget && typeof payload.budget === 'object'
                ? (payload.budget as ContextBudgetSnapshot)
                : null;
            const finalText =
              serverMsg?.content ||
              accumulated ||
              (typeof payload.reply === 'string'
                ? payload.reply
                : typeof payload.content === 'string'
                  ? payload.content
                  : '');
            const modelUsed =
              serverMsg?.modelUsed ??
              (typeof payload.modelUsed === 'string'
                ? payload.modelUsed
                : typeof payload.model === 'string'
                  ? payload.model
                  : undefined);

            if (serverMsg || finalText) {
              const assistantMsg: ChatMessage = serverMsg ?? {
                id: `local-assistant-${Date.now()}`,
                role: 'assistant',
                content: finalText,
                timestamp: new Date().toISOString(),
                comparedCardTitle: comparedCard?.title,
                modelUsed,
              };
              set((s) => ({
                streamingCardId: null,
                streamingText: '',
                contextBudget: serverBudget ?? s.contextBudget,
                chatsByCard: {
                  ...s.chatsByCard,
                  [cardId]: [...(s.chatsByCard[cardId] ?? []), assistantMsg],
                },
              }));
            } else {
              set((s) => ({
                streamingCardId: null,
                streamingText: '',
                contextBudget: serverBudget ?? s.contextBudget,
              }));
            }
          },
          onError: (err) => {
            if (myGen !== activeStreamGeneration) return;
            set((s) => ({
              streamingCardId: null,
              streamingText: '',
              error: err.message,
              chatsByCard: {
                ...s.chatsByCard,
                [cardId]: [
                  ...(s.chatsByCard[cardId] ?? []),
                  {
                    id: `local-err-${Date.now()}`,
                    role: 'assistant',
                    content: `⚠️ ${err.message}`,
                    timestamp: new Date().toISOString(),
                  },
                ],
              },
            }));
          },
        },
        controller.signal,
      );

      if (myGen !== activeStreamGeneration || controller.signal.aborted) {
        return;
      }

      if (!gotDone && accumulated) {
        const fallbackMsg: ChatMessage = {
          id: `local-assistant-${Date.now()}`,
          role: 'assistant',
          content: accumulated,
          timestamp: new Date().toISOString(),
          comparedCardTitle: comparedCard?.title,
        };
        set((s) => ({
          streamingCardId: null,
          streamingText: '',
          chatsByCard: {
            ...s.chatsByCard,
            [cardId]: [...(s.chatsByCard[cardId] ?? []), fallbackMsg],
          },
        }));
      } else if (!gotDone) {
        set({ streamingCardId: null, streamingText: '' });
      }

      // Re-sync authoritative persisted chat history & vault state after stream completes
      try {
        const persisted = await api.fetchChatHistory(cardId);
        if (myGen === activeStreamGeneration && persisted.length > 0) {
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [cardId]: persisted,
            },
          }));
        }
      } catch {
        // Ignore transient sync error
      }

      if (shouldRefreshVault && myGen === activeStreamGeneration) {
        await get().refreshVault();
      }
    } catch (err) {
      if (myGen !== activeStreamGeneration || controller.signal.aborted) {
        return;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        error: err instanceof Error ? err.message : 'Agent 流式通信中断',
      });
    } finally {
      if (myGen === activeStreamGeneration && activeStreamController === controller) {
        activeStreamController = null;
      }
    }
  },

  addCard: async (pluginId, input) => {
    try {
      const created = await api.createCard(pluginId, input);
      set((s) => ({
        plugins: s.plugins.map((p) =>
          p.id === pluginId ? { ...p, cards: [...p.cards, created] } : p,
        ),
        activeCardId: s.activePluginId === pluginId ? created.id : s.activeCardId,
      }));
      return created;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '新建卡片失败' });
      return null;
    }
  },

  updateCard: async (pluginId, cardId, patch) => {
    // Optimistic update for snappy highlight/edit UX
    set((s) => ({
      plugins: s.plugins.map((p) =>
        p.id === pluginId
          ? {
              ...p,
              cards: p.cards.map((c) => (c.id === cardId ? { ...c, ...patch } : c)),
            }
          : p,
      ),
    }));

    try {
      const updated = await api.updateCard(pluginId, cardId, patch);
      set((s) => ({
        plugins: s.plugins.map((p) =>
          p.id === pluginId
            ? {
                ...p,
                cards: p.cards.map((c) => (c.id === cardId ? updated : c)),
              }
            : p,
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '保存卡片修改失败' });
      await get().refreshVault();
    }
  },

  reorderCards: async (pluginId, orderedIds) => {
    set((s) => ({
      plugins: s.plugins.map((p) => {
        if (p.id !== pluginId) return p;
        const map = new Map(p.cards.map((c) => [c.id, c]));
        const reordered = orderedIds
          .map((id, idx) => {
            const card = map.get(id);
            return card ? { ...card, order: idx } : null;
          })
          .filter((c): c is KnowledgeCard => c !== null);
        const leftovers = p.cards.filter((c) => !orderedIds.includes(c.id));
        return { ...p, cards: [...reordered, ...leftovers] };
      }),
    }));

    try {
      const updatedCards = await api.reorderCards(pluginId, orderedIds);
      if (updatedCards.length > 0) {
        set((s) => ({
          plugins: s.plugins.map((p) =>
            p.id === pluginId ? { ...p, cards: updatedCards } : p,
          ),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '调整卡片顺序失败' });
      await get().refreshVault();
    }
  },

  reviewCard: async (pluginId, cardId, rating) => {
    try {
      const updated = await api.reviewCard(pluginId, cardId, rating);
      set((s) => ({
        plugins: s.plugins.map((p) =>
          p.id === pluginId
            ? {
                ...p,
                cards: p.cards.map((c) => (c.id === cardId ? updated : c)),
              }
            : p,
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '记录复习评分失败' });
    }
  },

  removeCard: async (pluginId, cardId) => {
    const prevState = get();
    const targetPlugin = prevState.plugins.find((p) => p.id === pluginId);
    const removedIdx = targetPlugin ? targetPlugin.cards.findIndex((c) => c.id === cardId) : -1;
    const remainingCards = targetPlugin
      ? targetPlugin.cards.filter((c) => c.id !== cardId)
      : [];
    const nextActiveCardId =
      prevState.activePluginId === pluginId && prevState.activeCardId === cardId
        ? (remainingCards[Math.min(Math.max(removedIdx, 0), remainingCards.length - 1)]?.id ??
          null)
        : prevState.activeCardId;

    set((s) => {
      const nextChats = { ...s.chatsByCard };
      delete nextChats[cardId];
      return {
        error: null,
        plugins: s.plugins.map((p) =>
          p.id === pluginId ? { ...p, cards: p.cards.filter((c) => c.id !== cardId) } : p,
        ),
        activeCardId: nextActiveCardId,
        compareCardId: s.compareCardId === cardId ? null : s.compareCardId,
        chatsByCard: nextChats,
      };
    });

    try {
      await api.deleteCard(pluginId, cardId);
      if (
        nextActiveCardId &&
        nextActiveCardId !== prevState.activeCardId &&
        !get().chatsByCard[nextActiveCardId]
      ) {
        try {
          const history = await api.fetchChatHistory(nextActiveCardId);
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [nextActiveCardId]: history,
            },
          }));
        } catch {
          // Keep empty history on transient error
        }
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '删除卡片失败' });
      await get().refreshVault();
    }
  },

  addPlan: async (text, pluginId, cardId, estimatedMinutes = 10) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const created = await api.createPlan({
        text: trimmed,
        pluginId,
        cardId,
        estimatedMinutes,
      });
      set((s) => ({ plans: [created, ...s.plans] }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '添加今日计划失败' });
    }
  },

  togglePlan: async (id) => {
    const current = get().plans.find((p) => p.id === id);
    if (!current) return;
    const nextDone = !current.done;

    set((s) => ({
      plans: s.plans.map((p) => (p.id === id ? { ...p, done: nextDone } : p)),
    }));

    try {
      const updated = await api.updatePlan(id, { done: nextDone });
      set((s) => ({
        plans: s.plans.map((p) => (p.id === id ? updated : p)),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '更新计划状态失败' });
      await get().refreshVault();
    }
  },

  removePlan: async (id) => {
    set((s) => ({ plans: s.plans.filter((p) => p.id !== id) }));
    try {
      await api.deletePlan(id);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '删除计划失败' });
      await get().refreshVault();
    }
  },

  addSticky: async (title, text, accent = 'cream', pluginId, cardId) => {
    try {
      const created = await api.createSticky({
        title: title.trim() || '灵感便签',
        text: text.trim(),
        accent,
        pluginId,
        cardId,
      });
      set((s) => ({ stickies: sortStickies([created, ...s.stickies]) }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '创建便签失败' });
    }
  },

  updateSticky: async (id, patch) => {
    const nowIso = new Date().toISOString();
    set((s) => ({
      stickies: sortStickies(
        s.stickies.map((st) => (st.id === id ? { ...st, ...patch, updatedAt: nowIso } : st)),
      ),
    }));
    try {
      const updated = await api.updateSticky(id, patch);
      set((s) => ({
        stickies: sortStickies(s.stickies.map((st) => (st.id === id ? updated : st))),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '保存便签失败' });
      await get().refreshVault();
    }
  },

  removeSticky: async (id) => {
    set((s) => ({ stickies: s.stickies.filter((st) => st.id !== id) }));
    try {
      await api.deleteSticky(id);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '删除便签失败' });
      await get().refreshVault();
    }
  },

  forgeNewPlugin: async (req) => {
    set({ error: null });
    try {
      const res = await api.forgePlugin(req);
      await get().refreshVault();
      set({ forgeOpen: false });
      if (res.plugin?.id) {
        await get().openPlugin(res.plugin.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 生成新学科插件失败';
      set({ error: msg });
      throw err;
    }
  },

  extractCardsFromReferences: async (pluginId, payload) => {
    set({ error: null });
    try {
      const res = await api.extractCardsFromReferences(pluginId, payload);
      const newCards = res.cards ?? [];
      const newPlans = res.plans ?? [];

      set((s) => {
        const nextPlugins = s.plugins.map((p) => {
          if (p.id !== pluginId) return p;
          const existingIds = new Set(p.cards.map((c) => c.id));
          const mergedCards = [
            ...p.cards,
            ...newCards.filter((c) => !existingIds.has(c.id)),
          ];
          return { ...p, cards: mergedCards };
        });

        const existingPlanIds = new Set(s.plans.map((pl) => pl.id));
        const mergedPlans = [
          ...newPlans.filter((pl) => !existingPlanIds.has(pl.id)),
          ...s.plans,
        ];

        const firstNewCardId = newCards[0]?.id ?? null;

        return {
          plugins: nextPlugins,
          plans: mergedPlans,
          activeCardId:
            s.activePluginId === pluginId && firstNewCardId
              ? firstNewCardId
              : s.activeCardId,
        };
      });

      if (newCards[0]?.id && get().activePluginId === pluginId) {
        await get().selectCard(newCards[0].id);
      }

      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '从参考资料提取卡片失败';
      set({ error: msg });
      throw err;
    }
  },

  chunkVideoIntoNotes: async (pluginId, cardId, transcriptText) => {
    set({ error: null });
    try {
      const res = await api.chunkVideoNotes({
        pluginId,
        cardId,
        transcriptText,
      });
      if (res.card) {
        const updatedCard = res.card;
        set((s) => ({
          plugins: s.plugins.map((p) =>
            p.id === pluginId
              ? {
                  ...p,
                  cards: p.cards.map((c) => (c.id === cardId ? updatedCard : c)),
                }
              : p,
          ),
        }));
      } else {
        await get().refreshVault();
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '视频字幕分块提炼失败' });
      throw err;
    }
  },

  toggleTheme: async () => {
    const next: ThemeMode = get().theme === 'sketch-light' ? 'chalk-dark' : 'sketch-light';
    applyThemeToDom(next);
    set({ theme: next });
    try {
      const updated = await api.saveSettings({ theme: next });
      set({ settings: updated });
    } catch {
      // Theme already persisted locally even if server offline
    }
  },

  updatePreferences: async (patch) => {
    const optimistic = normalizePreferences(patch, get().preferences);
    applyPreferencesToDom(optimistic);
    set({ preferences: optimistic });
    try {
      const saved = await api.savePreferences(patch);
      const normalized = normalizePreferences(saved, optimistic);
      applyPreferencesToDom(normalized);
      set({ preferences: normalized });
      return normalized;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '保存阅读外观失败' });
      return optimistic;
    }
  },

  resetPreferences: async () => {
    applyPreferencesToDom(DEFAULT_UI_PREFERENCES);
    set({ preferences: DEFAULT_UI_PREFERENCES });
    try {
      const reset = await api.resetPreferences();
      const normalized = normalizePreferences(reset, DEFAULT_UI_PREFERENCES);
      applyPreferencesToDom(normalized);
      set({ preferences: normalized });
      return normalized;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '重置阅读外观失败' });
      return DEFAULT_UI_PREFERENCES;
    }
  },

  applyUIAction: (action) => {
    if (!action || typeof action !== 'object') return;
    switch (action.type) {
      case 'open_plugin': {
        if (!action.pluginId) return;
        const exists = get().plugins.some((p) => p.id === action.pluginId);
        if (exists) {
          void get().openPlugin(action.pluginId, action.cardId);
        } else {
          void get()
            .refreshVault()
            .then(() => get().openPlugin(action.pluginId, action.cardId));
        }
        return;
      }
      case 'select_card': {
        if (!action.cardId) return;
        const state = get();
        const activePlugin = state.plugins.find((p) => p.id === state.activePluginId);
        if (
          state.level === 'plugin' &&
          activePlugin?.cards.some((c) => c.id === action.cardId)
        ) {
          void state.selectCard(action.cardId);
        } else {
          const owner = state.plugins.find((p) =>
            p.cards.some((c) => c.id === action.cardId),
          );
          if (owner) {
            void state.openPlugin(owner.id, action.cardId);
          } else {
            void state.selectCard(action.cardId);
          }
        }
        return;
      }
      case 'compare_card': {
        get().setCompareCard(action.cardId ?? null);
        return;
      }
      case 'set_theme': {
        const next: ThemeMode = action.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
        applyThemeToDom(next);
        set({ theme: next });
        void api
          .saveSettings({ theme: next })
          .then((updated) => set({ settings: updated }))
          .catch(() => undefined);
        return;
      }
      case 'set_bento_collapsed': {
        set({
          uiBentoCollapsed: {
            value: Boolean(action.collapsed),
            seq: nextUiSignalSeq(),
          },
        });
        return;
      }
      case 'toggle_fullscreen_card': {
        set({
          uiFullscreenCard: {
            open: Boolean(action.open),
            seq: nextUiSignalSeq(),
          },
        });
        return;
      }
      case 'start_focus_timer': {
        get().startFocusTimer(action.minutes, action.label);
        return;
      }
      case 'apply_preferences': {
        const normalized = normalizePreferences(action.preferences, get().preferences);
        applyPreferencesToDom(normalized);
        set({ preferences: normalized });
        return;
      }
      default:
        return;
    }
  },

  setPendingAgentDraft: (text) => {
    if (!text || !text.trim()) {
      set({ pendingAgentDraft: null });
      return;
    }
    set({
      pendingAgentDraft: {
        text,
        seq: nextUiSignalSeq(),
      },
    });
  },

  startFocusTimer: (minutes, label) => {
    const safeMinutes =
      typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
        ? Math.min(180, Math.max(1, minutes))
        : 25;
    const totalSec = Math.round(safeMinutes * 60);
    set({
      focusTimer: {
        label: label?.trim() || '专注倒计时',
        remainingSec: totalSec,
        totalSec,
        running: true,
      },
    });
  },

  toggleFocusTimerRunning: () => {
    set((s) => {
      if (!s.focusTimer) return s;
      if (s.focusTimer.remainingSec <= 0) {
        return {
          focusTimer: {
            ...s.focusTimer,
            remainingSec: s.focusTimer.totalSec,
            running: true,
          },
        };
      }
      return {
        focusTimer: {
          ...s.focusTimer,
          running: !s.focusTimer.running,
        },
      };
    });
  },

  tickFocusTimer: () => {
    set((s) => {
      if (!s.focusTimer || !s.focusTimer.running) return s;
      const nextRemaining = Math.max(0, s.focusTimer.remainingSec - 1);
      return {
        focusTimer: {
          ...s.focusTimer,
          remainingSec: nextRemaining,
          running: nextRemaining > 0,
        },
      };
    });
  },

  stopFocusTimer: () => {
    set({ focusTimer: null });
  },

  setXrayOpen: (v) => set({ xrayOpen: v }),

  setSettingsOpen: (v, tab) =>
    set((s) => ({
      settingsOpen: v,
      settingsTab: tab ?? s.settingsTab,
    })),

  setSettingsTab: (tab) => set({ settingsTab: tab }),

  setForgeOpen: (v) => set({ forgeOpen: v }),

  saveSettings: async (patch) => {
    set({ error: null });
    try {
      const updated = await api.saveSettings(patch);
      const nextTheme: ThemeMode =
        updated.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
      applyThemeToDom(nextTheme);
      set({ settings: updated, theme: nextTheme });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存配置失败';
      set({ error: msg });
      throw err;
    }
  },

  refreshCustomTools: async () => {
    try {
      const res = await api.listCustomTools();
      set({
        customTools: res.tools,
        pendingToolProposals: res.proposals,
      });
    } catch {
      // Ignore transient refresh failures
    }
  },

  approveToolProposal: async (proposalId, opts) => {
    set({ error: null });
    try {
      const res = await api.approveCustomToolProposal(proposalId, opts);
      set((s) => ({
        pendingToolProposals: s.pendingToolProposals.filter(
          (p) => p.proposalId !== proposalId,
        ),
        customTools: [
          res.tool,
          ...s.customTools.filter((t) => t.id !== res.tool.id),
        ],
      }));
      return res;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : '批准并运行自定义工具失败',
      });
      return null;
    }
  },

  rejectToolProposal: async (proposalId) => {
    set((s) => ({
      pendingToolProposals: s.pendingToolProposals.filter(
        (p) => p.proposalId !== proposalId,
      ),
    }));
    try {
      await api.rejectCustomToolProposal(proposalId);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '拒绝工具提议失败' });
      await get().refreshCustomTools();
    }
  },

  toggleCustomTool: async (id, enabled) => {
    set((s) => ({
      customTools: s.customTools.map((t) => (t.id === id ? { ...t, enabled } : t)),
    }));
    try {
      const updated = await api.updateCustomTool(id, { enabled });
      set((s) => ({
        customTools: s.customTools.map((t) => (t.id === id ? updated : t)),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '更新工具启用状态失败' });
      await get().refreshCustomTools();
    }
  },

  removeCustomTool: async (id) => {
    set((s) => ({
      customTools: s.customTools.filter((t) => t.id !== id),
    }));
    try {
      await api.deleteCustomTool(id);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '删除本地工具失败' });
      await get().refreshCustomTools();
    }
  },

  clearCardChat: async (cardId) => {
    set((s) => ({
      chatsByCard: {
        ...s.chatsByCard,
        [cardId]: [],
      },
    }));
    try {
      await api.clearChatHistory(cardId);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : '清空对话失败' });
    }
  },

  clearError: () => set({ error: null }),
}));
