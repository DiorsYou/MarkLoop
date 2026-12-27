import { create } from 'zustand';
import type {
  AccentToken,
  AgentChatRequest,
  AppLocale,
  BatchJobRecord,
  BentoSpan,
  CardRenderKind,
  ChatChoicePrompt,
  ChatMessage,
  ChatSessionSummary,
  ContextBudgetSnapshot,
  CustomToolDefinition,
  DesktopCloseBehavior,
  DesktopPetPayload,
  ExtractCardsRequest,
  ExtractCardsResponse,
  ForgePluginRequest,
  HarnessTraceEvent,
  InkRegionContext,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
  OSCommandRequest,
  PendingToolProposal,
  PluginChatSessionGroup,
  PublicSettings,
  StickyNote,
  StudyPlanItem,
  TutorVoiceSkin,
  UIActionEvent,
  UIPreferences,
  WidgetCommandPayload,
} from '@learning-os/shared';
import * as api from '../lib/api';
import {
  isValidAmbientMode,
  type AmbientSoundMode,
} from '../lib/ambientAudio';
import {
  BUILTIN_MASCOTS,
  clearCustomMascot,
  getMascotQuote,
  isValidMascotId,
  loadCustomMascot,
  resolveActiveMascot,
  saveCustomMascot,
  type CustomMascot,
  type MascotId,
  type MascotMood,
} from '../lib/mascots';
import {
  applyStudyActivity,
  getStudyStampDef,
  loadStudyStampStats,
  saveStudyStampStats,
  type StudyActivityKind,
  type StudyStampId,
  type StudyStampStats,
} from '../lib/studyStamps';
import {
  closeDesktopPet,
  isCapacitorNativeApp,
  isDesktopApp,
  openDesktopPet,
  setDesktopCloseBehavior,
  updateDesktopPet,
} from '../lib/desktop';
import * as offlineDb from '../lib/offlineDb';
import { runFullOrDeltaSync } from '../lib/syncClient';
import {
  applyLocaleToDom,
  getStoredLocale,
  hasStoredLocale,
  normalizeLocale,
  setStoredLocale,
  tOs,
} from '../lib/i18nCore';

type ThemeMode = 'sketch-light' | 'chalk-dark';
type SettingsTab = 'api' | 'mobile' | 'tools';
export type ChatScopeMode = 'card' | 'plugin';

const CHAT_SCOPE_MODE_STORAGE_KEY = 'markloop-chat-scope-mode';
const FUN_PACK_STORAGE_KEY = 'markloop:fun-pack-v1';
const DESKTOP_PET_OPEN_STORAGE_KEY = 'markloop:desktop-pet-open';

function readStoredDesktopPetOpen(): boolean {
  if (!isDesktopApp()) return false;
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(DESKTOP_PET_OPEN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function persistDesktopPetOpen(open: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DESKTOP_PET_OPEN_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const VALID_TUTOR_STYLES = new Set<TutorVoiceSkin>([
  'default',
  'neon-cat',
  'blue-whale',
  'amber-senior',
  'strict-interviewer',
  'eli5',
]);

interface StoredFunPrefs {
  mascotEnabled: boolean;
  mascotId: MascotId;
  tutorStyle: TutorVoiceSkin;
  ambientMode: AmbientSoundMode;
  ambientVolume: number;
}

function readStoredFunPrefs(): StoredFunPrefs {
  const fallback: StoredFunPrefs = {
    mascotEnabled: false,
    mascotId: 'neon-cat',
    tutorStyle: 'default',
    ambientMode: 'off',
    ambientVolume: 0.35,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(FUN_PACK_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return fallback;
    const obj = parsed as Record<string, unknown>;
    return {
      mascotEnabled: typeof obj.mascotEnabled === 'boolean' ? obj.mascotEnabled : false,
      mascotId: isValidMascotId(obj.mascotId) ? obj.mascotId : 'neon-cat',
      tutorStyle:
        typeof obj.tutorStyle === 'string' && VALID_TUTOR_STYLES.has(obj.tutorStyle as TutorVoiceSkin)
          ? (obj.tutorStyle as TutorVoiceSkin)
          : 'default',
      ambientMode: isValidAmbientMode(obj.ambientMode) ? obj.ambientMode : 'off',
      ambientVolume:
        typeof obj.ambientVolume === 'number' && Number.isFinite(obj.ambientVolume)
          ? Math.max(0, Math.min(1, obj.ambientVolume))
          : 0.35,
    };
  } catch {
    return fallback;
  }
}

function persistFunPrefs(prefs: StoredFunPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(FUN_PACK_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const INITIAL_FUN_PREFS = readStoredFunPrefs();
let mascotMoodSeq = 0;

export function getPluginChatScopeId(pluginId: string): string {
  return `plugin-${pluginId}`;
}

function readStoredChatScopeModes(): Record<string, ChatScopeMode> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(CHAT_SCOPE_MODE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ChatScopeMode> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v === 'card' || v === 'plugin') {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function persistChatScopeModes(modes: Record<string, ChatScopeMode>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CHAT_SCOPE_MODE_STORAGE_KEY, JSON.stringify(modes));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function resolveActiveChatScopeId(state: {
  activePluginId: string | null;
  activeCardId: string | null;
  chatScopeModeByPlugin: Record<string, ChatScopeMode>;
}): string | null {
  if (!state.activePluginId) return state.activeCardId;
  const mode = state.chatScopeModeByPlugin[state.activePluginId] ?? 'card';
  if (mode === 'plugin') return getPluginChatScopeId(state.activePluginId);
  return state.activeCardId;
}

function resolveOwnerPluginIdForScope(
  state: {
    activePluginId: string | null;
    plugins: KnowledgePluginWithCards[];
  },
  scopeId: string,
): string | null {
  if (!scopeId || scopeId === OS_HOME_CHAT_SCOPE) return null;
  if (scopeId.startsWith('plugin-')) {
    const pid = scopeId.slice('plugin-'.length);
    return pid || null;
  }
  for (const plugin of state.plugins) {
    if (plugin.cards.some((c) => c.id === scopeId)) {
      return plugin.id;
    }
  }
  return state.activePluginId;
}

export interface FocusTimerState {
  label: string;
  remainingSec: number;
  totalSec: number;
  running: boolean;
}

export interface SendAgentMessageOpts {
  message: string;
  mode: AgentChatRequest['mode'];
  chatScopeId?: string;
  compareCardId?: string;
  frameDataUrl?: string;
  videoTimestampSec?: number;
  skillCommand?: string;
  mentionedRefNames?: string[];
  mentionedStickyIds?: string[];
  enabledRefNames?: string[];
  strictGrounding?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  tutorStyle?: TutorVoiceSkin;
}

export interface AbortAgentStreamResult {
  partialText: string;
  restoredPrompt: string | null;
}

export interface QueuedAgentMessage {
  cardId: string;
  opts: SendAgentMessageOpts;
}

export interface CompactChatResult {
  beforeTokens: number;
  afterTokens: number;
  compactedCount: number;
}

export interface PendingAgentAttachment {
  dataUrl: string;
  suggestedPrompt?: string;
  label?: string;
  videoTimestampSec?: number;
}

export interface CardInkAwarenessEntry {
  context: InkRegionContext;
  captureSnapshot?: () => Promise<string | null>;
  dirtyForVision: boolean;
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'offline' | 'error';
  lastSyncedAt: string | null;
  pendingCount: number;
  serverRev: number;
  offlineCached: boolean;
  lastError?: string | null;
}

const INITIAL_SYNC_STATE: SyncState = {
  status: 'idle',
  lastSyncedAt: null,
  pendingCount: 0,
  serverRev: 0,
  offlineCached: false,
  lastError: null,
};

export const DEFAULT_UI_PREFERENCES: UIPreferences = {
  locale: 'zh-CN',
  fontScale: 1,
  lineHeight: 1.72,
  paperTint: 'warm',
  highlightYellow: '#FFE77A',
  defaultReasoningEffort: 'medium',
  closeBehavior: 'ask',
};

const VALID_CLOSE_BEHAVIORS: ReadonlySet<DesktopCloseBehavior> = new Set([
  'ask',
  'tray',
  'quit',
]);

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

  const locale: AppLocale | undefined =
    input?.locale === 'en' || input?.locale === 'zh-CN' ? input.locale : base.locale;

  const closeBehavior: DesktopCloseBehavior =
    input?.closeBehavior && VALID_CLOSE_BEHAVIORS.has(input.closeBehavior)
      ? input.closeBehavior
      : base.closeBehavior;

  return {
    locale,
    fontScale,
    lineHeight,
    paperTint,
    highlightYellow,
    defaultReasoningEffort,
    closeBehavior,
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
  toolCallId?: string;
  phase?: 'drafting' | 'running';
  status: 'running' | 'ok' | 'error';
  summary: string;
}

export interface OSCreatedTarget {
  kind: 'plugin' | 'card' | 'sticky' | 'plan';
  label: string;
  pluginId?: string;
  cardId?: string;
}

export const OS_HOME_CHAT_SCOPE = 'os-home';

export interface OSCommandState {
  running: boolean;
  open: boolean;
  prompt: string;
  stickyId: string | null;
  reply: string;
  reasoning: string;
  startedAt: number | null;
  aborted?: boolean;
  messages: ChatMessage[];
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
  reasoning: '',
  startedAt: null,
  aborted: false,
  messages: [],
  toolActivities: [],
  createdTargets: [],
  error: null,
};

function getDefaultSkills(locale: AppLocale): LearningSkillDefinition[] {
  return [
    {
      id: 'builtin-card',
      command: '/card',
      name: tOs(locale, 'store.skill.card.name'),
      description: tOs(locale, 'store.skill.card.desc'),
      category: 'create',
      promptTemplate: tOs(locale, 'store.skill.card.prompt'),
    },
    {
      id: 'builtin-lab',
      command: '/lab',
      name: tOs(locale, 'store.skill.lab.name'),
      description: tOs(locale, 'store.skill.lab.desc'),
      category: 'create',
      promptTemplate: tOs(locale, 'store.skill.lab.prompt'),
    },
    {
      id: 'builtin-plan',
      command: '/plan',
      name: tOs(locale, 'store.skill.plan.name'),
      description: tOs(locale, 'store.skill.plan.desc'),
      category: 'create',
      promptTemplate: tOs(locale, 'store.skill.plan.prompt'),
    },
    {
      id: 'builtin-sticky',
      command: '/sticky',
      name: tOs(locale, 'store.skill.sticky.name'),
      description: tOs(locale, 'store.skill.sticky.desc'),
      category: 'create',
      promptTemplate: tOs(locale, 'store.skill.sticky.prompt'),
    },
    {
      id: 'builtin-quiz',
      command: '/quiz',
      name: tOs(locale, 'store.skill.quiz.name'),
      description: tOs(locale, 'store.skill.quiz.desc'),
      category: 'drill',
      preferredMode: 'quiz',
      promptTemplate: tOs(locale, 'store.skill.quiz.prompt'),
    },
    {
      id: 'builtin-feynman',
      command: '/feynman',
      name: tOs(locale, 'store.skill.feynman.name'),
      description: tOs(locale, 'store.skill.feynman.desc'),
      category: 'drill',
      preferredMode: 'socratic',
      promptTemplate: tOs(locale, 'store.skill.feynman.prompt'),
    },
    {
      id: 'builtin-compare',
      command: '/compare',
      name: tOs(locale, 'store.skill.compare.name'),
      description: tOs(locale, 'store.skill.compare.desc'),
      category: 'analyze',
      promptTemplate: tOs(locale, 'store.skill.compare.prompt'),
    },
    {
      id: 'builtin-deep',
      command: '/deep',
      name: tOs(locale, 'store.skill.deep.name'),
      description: tOs(locale, 'store.skill.deep.desc'),
      category: 'analyze',
      preferredMode: 'reasoner',
      promptTemplate: tOs(locale, 'store.skill.deep.prompt'),
    },
    {
      id: 'builtin-review',
      command: '/review',
      name: tOs(locale, 'store.skill.review.name'),
      description: tOs(locale, 'store.skill.review.desc'),
      category: 'analyze',
      promptTemplate: tOs(locale, 'store.skill.review.prompt'),
    },
    {
      id: 'builtin-compact',
      command: '/compact',
      name: tOs(locale, 'store.skill.compact.name'),
      description: tOs(locale, 'store.skill.compact.desc'),
      category: 'session',
      promptTemplate: '',
      localAction: 'compact_chat',
    },
    {
      id: 'builtin-resume',
      command: '/resume',
      name: tOs(locale, 'store.skill.resume.name'),
      description: tOs(locale, 'store.skill.resume.desc'),
      category: 'session',
      promptTemplate: '',
      localAction: 'resume_chat',
    },
    {
      id: 'builtin-clear',
      command: '/clear',
      name: tOs(locale, 'store.skill.clear.name'),
      description: tOs(locale, 'store.skill.clear.desc'),
      category: 'session',
      promptTemplate: '',
      localAction: 'clear_chat',
    },
  ];
}

const INITIAL_LOCALE: AppLocale = getStoredLocale();
applyLocaleToDom(INITIAL_LOCALE);

let activeStreamController: AbortController | null = null;
let activeStreamGeneration = 0;

let activeOSController: AbortController | null = null;
let activeOSGeneration = 0;

function extractToolCallId(trace: HarnessTraceEvent): string | undefined {
  const raw = trace.detail?.toolCallId;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function applyTraceToToolActivities(
  current: ToolActivityItem[],
  trace: HarnessTraceEvent,
): ToolActivityItem[] {
  if (trace.type === 'tool_call') {
    const name = extractToolName(trace);
    const toolCallId = extractToolCallId(trace);
    const phase: 'drafting' | 'running' =
      trace.detail?.phase === 'drafting' ? 'drafting' : 'running';

    let matchIdx = -1;
    if (toolCallId) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (current[i].status === 'running' && current[i].toolCallId === toolCallId) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1 && phase === 'running') {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (
          current[i].status === 'running' &&
          current[i].phase === 'drafting' &&
          current[i].name === name
        ) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1 && phase === 'drafting' && !toolCallId) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (
          current[i].status === 'running' &&
          current[i].phase === 'drafting' &&
          current[i].name === name &&
          !current[i].toolCallId
        ) {
          matchIdx = i;
          break;
        }
      }
    }

    if (matchIdx >= 0) {
      return current.map((item, idx) =>
        idx === matchIdx
          ? {
              ...item,
              toolCallId: toolCallId ?? item.toolCallId,
              phase,
              status: 'running' as const,
              summary: trace.summary,
            }
          : item,
      );
    }

    return [
      ...current,
      {
        id: trace.id,
        name,
        toolCallId,
        phase,
        status: 'running',
        summary: trace.summary,
      },
    ];
  }
  if (trace.type === 'tool_result') {
    const name = extractToolName(trace);
    const toolCallId = extractToolCallId(trace);
    const failed =
      trace.detail?.ok === false ||
      (typeof trace.detail?.error === 'string' && trace.detail.error.length > 0);
    const nextStatus: 'ok' | 'error' = failed ? 'error' : 'ok';

    let matchIdx = -1;
    if (toolCallId) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (current[i].status === 'running' && current[i].toolCallId === toolCallId) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (current[i].status === 'running' && current[i].name === name) {
          matchIdx = i;
          break;
        }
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
        idx === matchIdx
          ? { ...item, status: nextStatus, phase: undefined, summary: trace.summary }
          : item,
      );
    }
    return [
      ...current,
      {
        id: trace.id,
        name,
        toolCallId,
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
    replacesToolId:
      typeof raw.replacesToolId === 'string' && raw.replacesToolId.trim()
        ? raw.replacesToolId.trim()
        : undefined,
    changeSummary:
      typeof raw.changeSummary === 'string' && raw.changeSummary.trim()
        ? raw.changeSummary.trim()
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

const dismissedBatchJobIds = new Set<string>();

function upsertBatchJob(list: BatchJobRecord[], job: BatchJobRecord): BatchJobRecord[] {
  const exists = list.some((item) => item.id === job.id);
  if (exists) {
    return list.map((item) => (item.id === job.id ? job : item));
  }
  return [job, ...list].slice(0, 20);
}

function extractChoicePrompt(raw: unknown): ChatChoicePrompt | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const question = typeof obj.question === 'string' ? obj.question.trim() : '';
  if (!Array.isArray(obj.options)) return null;
  const options = obj.options
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const label = typeof item.label === 'string' ? item.label.trim() : '';
      const description =
        typeof item.description === 'string' && item.description.trim()
          ? item.description.trim()
          : undefined;
      const value =
        typeof item.value === 'string' && item.value.trim()
          ? item.value.trim()
          : undefined;
      return {
        label,
        ...(description ? { description } : {}),
        ...(value ? { value } : {}),
      };
    })
    .filter((o) => o.label.length > 0);
  if (!question || options.length === 0) return null;
  return { question, options };
}

function extractCreatedTargetFromPatch(
  patch: Record<string, unknown>,
  locale: AppLocale,
): OSCreatedTarget | null {
  const kind = typeof patch.kind === 'string' ? patch.kind : '';
  const payload =
    patch.payload && typeof patch.payload === 'object'
      ? (patch.payload as Record<string, unknown>)
      : null;

  if (kind === 'plugin_created' || kind === 'plugin_updated') {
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
        : tOs(locale, 'store.targetNewPlugin');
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
      typeof cardObj.title === 'string' && cardObj.title
        ? cardObj.title
        : tOs(locale, 'store.targetNewCard');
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
      typeof stickyObj.title === 'string' && stickyObj.title
        ? stickyObj.title
        : tOs(locale, 'sticky.defaultTitle');
    return {
      kind: 'sticky',
      label: tOs(locale, 'store.targetStickyLink', { title }),
      pluginId,
      cardId,
    };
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
  locale: AppLocale;
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  activePluginId: string | null;
  activeCardId: string | null;
  compareCardId: string | null;
  chatsByCard: Record<string, ChatMessage[]>;
  chatSessionsByScope: Record<string, ChatSessionSummary[]>;
  chatScopeModeByPlugin: Record<string, ChatScopeMode>;
  pluginChatGroupsByPlugin: Record<string, PluginChatSessionGroup[]>;
  streamingCardId: string | null;
  streamingText: string;
  streamingReasoning: string;
  streamingStartedAt: number | null;
  queuedAgentMessage: QueuedAgentMessage | null;
  activeToolActivities: ToolActivityItem[];
  osCommandState: OSCommandState;
  osChoicePrompt: ChatChoicePrompt | null;
  batchJobs: BatchJobRecord[];
  skills: LearningSkillDefinition[];
  customTools: CustomToolDefinition[];
  pendingToolProposals: PendingToolProposal[];
  referencesRevision: number;
  widgetCommandSignal: WidgetCommandPayload | null;
  learnerMemoryRevision: number;
  widgetTelemetry: Record<string, Record<string, unknown>>;
  cardInkAwareness: Record<string, CardInkAwarenessEntry>;
  traces: HarnessTraceEvent[];
  contextBudget: ContextBudgetSnapshot | null;
  settings: PublicSettings | null;
  preferences: UIPreferences;
  uiBentoCollapsed: { value: boolean; seq: number } | null;
  uiFullscreenCard: { open: boolean; seq: number } | null;
  focusTimer: FocusTimerState | null;
  pendingAgentDraft: { text: string; seq: number } | null;
  pendingAgentAttachment: PendingAgentAttachment | null;
  syncState: SyncState;
  xrayOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  forgeOpen: boolean;
  stampsOpen: boolean;
  mascotEnabled: boolean;
  mascotId: MascotId;
  customMascot: CustomMascot | null;
  desktopPetOpen: boolean;
  tutorStyle: TutorVoiceSkin;
  ambientMode: AmbientSoundMode;
  ambientVolume: number;
  studyStampStats: StudyStampStats;
  mascotMood: { mood: MascotMood; customQuote?: string; seq: number };
  recentUnlockedStampId: StudyStampId | null;

  bootstrap: () => Promise<void>;
  refreshVault: () => Promise<void>;
  syncNow: () => Promise<void>;
  refreshOutboxCount: () => Promise<void>;
  loadDemoWorkspace: () => Promise<void>;
  goHome: () => void;
  openPlugin: (pluginId: string, cardId?: string) => Promise<void>;
  selectCard: (cardId: string) => Promise<void>;
  setCompareCard: (cardId: string | null) => void;
  setWidgetTelemetry: (cardId: string, payload: Record<string, unknown>) => void;
  setCardInkAwareness: (cardId: string, entry: CardInkAwarenessEntry | null) => void;
  abortAgentStream: (mode?: 'stop' | 'steer') => AbortAgentStreamResult;
  enqueueAgentMessage: (opts: SendAgentMessageOpts, cardId?: string) => void;
  clearQueuedAgentMessage: () => void;
  rewindChat: (cardId: string, keepCount: number) => Promise<void>;
  compactChat: (pluginId: string, cardId: string) => Promise<CompactChatResult | null>;
  runOSCommand: (req: OSCommandRequest) => Promise<void>;
  abortOSCommand: (mode?: 'stop' | 'steer') => AbortAgentStreamResult;
  clearOSCommand: () => void;
  sendAgentMessage: (opts: SendAgentMessageOpts) => Promise<void>;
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
      videoMeta?: KnowledgeCard['videoMeta'];
      pdfMeta?: KnowledgeCard['pdfMeta'];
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
  setLocale: (next: AppLocale) => Promise<void>;
  updatePreferences: (patch: Partial<UIPreferences>) => Promise<UIPreferences>;
  resetPreferences: () => Promise<UIPreferences>;
  syncCloseBehaviorFromDesktop: (behavior: DesktopCloseBehavior) => void;
  applyStatePatch: (patch: Record<string, unknown>) => boolean;
  applyUIAction: (action: UIActionEvent) => void;
  setPendingAgentDraft: (text: string | null) => void;
  setPendingAgentAttachment: (att: PendingAgentAttachment | null) => void;
  startFocusTimer: (minutes: number, label?: string) => void;
  toggleFocusTimerRunning: () => void;
  tickFocusTimer: () => void;
  stopFocusTimer: () => void;
  setXrayOpen: (v: boolean) => void;
  setSettingsOpen: (v: boolean, tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  setForgeOpen: (v: boolean) => void;
  setStampsOpen: (v: boolean) => void;
  setMascotEnabled: (v: boolean) => void;
  setMascotId: (id: MascotId) => void;
  setCustomMascot: (custom: CustomMascot | null) => void;
  setDesktopPetOpenState: (open: boolean) => void;
  buildDesktopPetPayload: (includeBubble?: boolean) => DesktopPetPayload;
  launchDesktopPet: () => Promise<void>;
  dismissDesktopPet: () => Promise<void>;
  syncDesktopPet: (includeBubble?: boolean) => Promise<void>;
  setTutorStyle: (style: TutorVoiceSkin) => void;
  setAmbientMode: (mode: AmbientSoundMode) => void;
  setAmbientVolume: (volume: number) => void;
  triggerMascotEvent: (mood: MascotMood, customQuote?: string) => void;
  recordStudyActivity: (kind: StudyActivityKind) => void;
  clearRecentUnlockedStamp: () => void;
  saveSettings: (patch: Record<string, unknown>) => Promise<void>;
  refreshCustomTools: () => Promise<void>;
  refreshBatchJobs: () => Promise<BatchJobRecord[]>;
  cancelBatchJob: (jobId: string) => Promise<void>;
  dismissFinishedBatchJobs: () => void;
  approveToolProposal: (
    proposalId: string,
    opts?: { runSample?: boolean; scriptCode?: string },
  ) => Promise<api.ApproveCustomToolResponse | null>;
  rejectToolProposal: (proposalId: string) => Promise<void>;
  toggleCustomTool: (id: string, enabled: boolean) => Promise<void>;
  removeCustomTool: (id: string) => Promise<void>;
  clearCardChat: (cardId: string) => Promise<void>;
  loadChatSessions: (scopeId: string) => Promise<ChatSessionSummary[]>;
  loadPluginChatSessions: (pluginId: string) => Promise<PluginChatSessionGroup[]>;
  setPluginChatScopeMode: (pluginId: string, mode: ChatScopeMode) => Promise<void>;
  jumpToChatSession: (
    pluginId: string,
    scopeId: string,
    sessionId: string,
    scopeKind: 'plugin' | 'card',
    cardId?: string,
  ) => Promise<void>;
  startNewSession: (scopeId: string, title?: string) => Promise<void>;
  resumeSession: (scopeId: string, sessionId: string) => Promise<void>;
  renameSession: (scopeId: string, sessionId: string, title: string) => Promise<void>;
  deleteSession: (scopeId: string, sessionId: string) => Promise<void>;
  clearError: () => void;
}

export const useOSStore = create<OSStoreState>((set, get) => ({
  loading: true,
  error: null,
  level: 'home',
  theme: 'sketch-light',
  locale: INITIAL_LOCALE,
  plugins: [],
  plans: [],
  stickies: [],
  activePluginId: null,
  activeCardId: null,
  compareCardId: null,
  chatsByCard: {},
  chatSessionsByScope: {},
  chatScopeModeByPlugin: readStoredChatScopeModes(),
  pluginChatGroupsByPlugin: {},
  streamingCardId: null,
  streamingText: '',
  streamingReasoning: '',
  streamingStartedAt: null,
  queuedAgentMessage: null,
  activeToolActivities: [],
  osCommandState: INITIAL_OS_COMMAND_STATE,
  osChoicePrompt: null,
  batchJobs: [],
  skills: getDefaultSkills(INITIAL_LOCALE),
  customTools: [],
  pendingToolProposals: [],
  referencesRevision: 0,
  widgetCommandSignal: null,
  learnerMemoryRevision: 0,
  widgetTelemetry: {},
  cardInkAwareness: {},
  traces: [],
  contextBudget: null,
  settings: null,
  preferences: { ...DEFAULT_UI_PREFERENCES, locale: INITIAL_LOCALE },
  uiBentoCollapsed: null,
  uiFullscreenCard: null,
  focusTimer: null,
  pendingAgentDraft: null,
  pendingAgentAttachment: null,
  syncState: INITIAL_SYNC_STATE,
  xrayOpen: false,
  settingsOpen: false,
  settingsTab: 'api',
  forgeOpen: false,
  stampsOpen: false,
  mascotEnabled: INITIAL_FUN_PREFS.mascotEnabled,
  mascotId: INITIAL_FUN_PREFS.mascotId,
  customMascot: loadCustomMascot(),
  desktopPetOpen: readStoredDesktopPetOpen(),
  tutorStyle: INITIAL_FUN_PREFS.tutorStyle,
  ambientMode: INITIAL_FUN_PREFS.ambientMode,
  ambientVolume: INITIAL_FUN_PREFS.ambientVolume,
  studyStampStats: loadStudyStampStats(),
  mascotMood: { mood: 'idle', seq: 0 },
  recentUnlockedStampId: null,

  bootstrap: async () => {
    set({ loading: true, error: null });
    const bootLocale = getStoredLocale();
    const [cachedPending, offlineSnap] = await Promise.all([
      offlineDb.getOutboxCount().catch(() => 0),
      offlineDb.loadOfflineSnapshot().catch(() => null),
    ]);

    // First-launch Capacitor native APK without a configured PC/remote server URL:
    // skip doomed https://localhost/api/* calls and hydrate cleanly from cache or onboarding state
    if (isCapacitorNativeApp() && !api.getStoredServerBaseUrl()) {
      if (
        offlineSnap &&
        (offlineSnap.plugins.length > 0 ||
          offlineSnap.plans.length > 0 ||
          offlineSnap.stickies.length > 0)
      ) {
        set({
          plugins: offlineSnap.plugins,
          plans: offlineSnap.plans,
          stickies: sortStickies(offlineSnap.stickies),
          chatsByCard: offlineSnap.chatsByCard,
          syncState: {
            status: 'offline',
            lastSyncedAt: offlineSnap.lastSyncedAt,
            pendingCount: cachedPending,
            serverRev: offlineSnap.serverRev,
            offlineCached: true,
            lastError: null,
          },
          loading: false,
          error: null,
        });
      } else {
        set({
          loading: false,
          error: null,
          syncState: {
            status: 'offline',
            lastSyncedAt: null,
            pendingCount: cachedPending,
            serverRev: 0,
            offlineCached: false,
            lastError: null,
          },
        });
      }
      return;
    }

    try {
      const [plugins, plans, stickies, settings, fetchedSkills, customToolsData, fetchedPrefs] =
        await Promise.all([
          api.fetchPlugins(),
          api.fetchPlans(),
          api.fetchStickies(),
          api.fetchSettings(),
          api.fetchSkills(bootLocale).catch(() => getDefaultSkills(bootLocale)),
          api.listCustomTools().catch(() => ({ tools: [], proposals: [] })),
          api.fetchPreferences().catch(() => ({ ...DEFAULT_UI_PREFERENCES, locale: bootLocale })),
        ]);
      const theme: ThemeMode =
        settings?.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
      applyThemeToDom(theme);

      const urlLang =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('lang')
          : null;
      let resolvedLocale: AppLocale;
      if (urlLang === 'en' || urlLang === 'zh-CN') {
        resolvedLocale = urlLang;
      } else if (hasStoredLocale()) {
        resolvedLocale = bootLocale;
      } else if (fetchedPrefs?.locale === 'en' || fetchedPrefs?.locale === 'zh-CN') {
        resolvedLocale = fetchedPrefs.locale;
      } else {
        resolvedLocale = bootLocale;
      }

      setStoredLocale(resolvedLocale);
      applyLocaleToDom(resolvedLocale);
      const preferences = normalizePreferences({
        ...fetchedPrefs,
        locale: resolvedLocale,
      });
      applyPreferencesToDom(preferences);
      if (isDesktopApp()) {
        void setDesktopCloseBehavior(preferences.closeBehavior);
      }

      let finalSkills = fetchedSkills;
      if (resolvedLocale !== bootLocale) {
        finalSkills = await api
          .fetchSkills(resolvedLocale)
          .catch(() => getDefaultSkills(resolvedLocale));
      }

      const sortedStickies = sortStickies(stickies);
      const prevRev = offlineSnap?.serverRev ?? 0;

      set({
        plugins,
        plans,
        stickies: sortedStickies,
        settings,
        preferences,
        locale: resolvedLocale,
        skills: finalSkills.length > 0 ? finalSkills : getDefaultSkills(resolvedLocale),
        customTools: customToolsData.tools,
        pendingToolProposals: customToolsData.proposals,
        theme,
        syncState: {
          status: 'idle',
          lastSyncedAt: offlineSnap?.lastSyncedAt ?? new Date().toISOString(),
          pendingCount: cachedPending,
          serverRev: prevRev,
          offlineCached: true,
          lastError: null,
        },
        loading: false,
        error: null,
      });

      // Mirror online vault snapshot into IndexedDB in background & flush any queued offline edits
      void offlineDb.saveOfflineSnapshot({
        plugins,
        plans,
        stickies: sortedStickies,
        chatsByCard: get().chatsByCard,
        serverRev: prevRev,
        lastSyncedAt: new Date().toISOString(),
      });
      if (cachedPending > 0 || !isDesktopApp()) {
        void get().syncNow();
      }
      // Hydrate Home OS Command Bar sessions & latest active history in background
      void get().loadChatSessions(OS_HOME_CHAT_SCOPE);
      void api
        .fetchChatHistory(OS_HOME_CHAT_SCOPE)
        .then((homeHistory) => {
          if (homeHistory.length === 0) return;
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [OS_HOME_CHAT_SCOPE]: homeHistory,
            },
            osCommandState: s.osCommandState.running
              ? s.osCommandState
              : {
                  ...s.osCommandState,
                  messages: homeHistory,
                },
          }));
        })
        .catch(() => undefined);
    } catch (err) {
      if (
        offlineSnap &&
        (offlineSnap.plugins.length > 0 ||
          offlineSnap.plans.length > 0 ||
          offlineSnap.stickies.length > 0)
      ) {
        set({
          plugins: offlineSnap.plugins,
          plans: offlineSnap.plans,
          stickies: sortStickies(offlineSnap.stickies),
          chatsByCard: offlineSnap.chatsByCard,
          syncState: {
            status: 'offline',
            lastSyncedAt: offlineSnap.lastSyncedAt,
            pendingCount: cachedPending,
            serverRev: offlineSnap.serverRev,
            offlineCached: true,
            lastError: null,
          },
          loading: false,
          error: null,
        });
        return;
      }

      set({
        loading: false,
        syncState: {
          ...get().syncState,
          status: 'offline',
          pendingCount: cachedPending,
          lastError: err instanceof Error ? err.message : null,
        },
        error:
          err instanceof Error
            ? err.message
            : tOs(bootLocale, 'store.errBootstrap'),
      });
    }
  },

  syncNow: async () => {
    set((s) => ({
      syncState: {
        ...s.syncState,
        status: 'syncing',
        lastError: null,
      },
    }));

    try {
      const res = await runFullOrDeltaSync(() => {
        const cur = get();
        return {
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
        };
      });

      set((s) => {
        let nextCardId = s.activeCardId;
        if (s.activePluginId) {
          const plugin = res.plugins.find((p) => p.id === s.activePluginId);
          if (plugin && (!nextCardId || !plugin.cards.some((c) => c.id === nextCardId))) {
            nextCardId = plugin.cards[0]?.id ?? null;
          }
        }
        return {
          plugins: res.plugins,
          plans: res.plans,
          stickies: sortStickies(res.stickies),
          chatsByCard: res.chatsByCard,
          activeCardId: nextCardId,
          syncState: {
            status: 'idle',
            lastSyncedAt: res.lastSyncedAt,
            pendingCount: res.pendingCount,
            serverRev: res.serverRev,
            offlineCached: true,
            lastError: null,
          },
        };
      });
    } catch (err) {
      const pendingCount = await offlineDb.getOutboxCount().catch(() => get().syncState.pendingCount);
      const isOffline = api.isLikelyNetworkError(err);
      set((s) => ({
        syncState: {
          ...s.syncState,
          status: isOffline ? 'offline' : 'error',
          pendingCount,
          lastError: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  },

  refreshOutboxCount: async () => {
    const pendingCount = await offlineDb.getOutboxCount().catch(() => 0);
    set((s) => ({
      syncState: {
        ...s.syncState,
        pendingCount,
        ...(pendingCount > 0 && typeof navigator !== 'undefined' && navigator.onLine === false
          ? { status: 'offline' as const }
          : {}),
      },
    }));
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
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errRefresh'),
      });
    }
  },

  loadDemoWorkspace: async () => {
    set({ error: null });
    const locale = get().locale;
    try {
      const res = await api.seedDemoWorkspace(locale);
      set({
        plugins: res.plugins,
        plans: res.plans,
        stickies: sortStickies(res.stickies),
      });
    } catch (err) {
      set({
        error:
          err instanceof Error
            ? err.message
            : tOs(locale, 'store.errDemo'),
      });
    }
  },

  goHome: () => {
    set({
      level: 'home',
      compareCardId: null,
      pendingAgentAttachment: null,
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

    const mode = get().chatScopeModeByPlugin[pluginId] ?? 'card';
    const activeScopeId =
      mode === 'plugin' ? getPluginChatScopeId(pluginId) : targetCardId;

    void get().loadPluginChatSessions(pluginId);

    if (activeScopeId) {
      void get().loadChatSessions(activeScopeId);
      try {
        const history = await api.fetchChatHistory(activeScopeId);
        set((state) => ({
          chatsByCard: {
            ...state.chatsByCard,
            [activeScopeId]: history,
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

    const stateAfter = get();
    const pluginId = stateAfter.activePluginId;
    const mode = pluginId ? (stateAfter.chatScopeModeByPlugin[pluginId] ?? 'card') : 'card';

    if (mode === 'plugin' && pluginId) {
      const pluginScopeId = getPluginChatScopeId(pluginId);
      if (
        !(pluginScopeId in stateAfter.chatsByCard) &&
        stateAfter.streamingCardId !== pluginScopeId
      ) {
        void get().loadChatSessions(pluginScopeId);
        try {
          const history = await api.fetchChatHistory(pluginScopeId);
          set((state) => ({
            chatsByCard: {
              ...state.chatsByCard,
              [pluginScopeId]: history,
            },
          }));
        } catch {
          // Keep existing local history if fetch fails
        }
      }
      return;
    }

    void get().loadChatSessions(cardId);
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

  setCardInkAwareness: (cardId, entry) => {
    set((state) => {
      if (!entry) {
        if (!(cardId in state.cardInkAwareness)) return state;
        const next = { ...state.cardInkAwareness };
        delete next[cardId];
        return { cardInkAwareness: next };
      }
      return {
        cardInkAwareness: {
          ...state.cardInkAwareness,
          [cardId]: entry,
        },
      };
    });
  },

  abortOSCommand: (mode = 'stop') => {
    const currentOs = get().osCommandState;
    const partialText = currentOs.reply;
    const locale = get().locale;
    activeOSGeneration += 1;
    if (activeOSController) {
      activeOSController.abort();
      activeOSController = null;
    }

    const hasReply = partialText.trim().length > 0;
    const restoredPrompt =
      mode === 'stop' && !hasReply && currentOs.prompt.trim()
        ? currentOs.prompt
        : null;

    set((s) => ({
      osCommandState: {
        ...s.osCommandState,
        running: false,
        startedAt: null,
        aborted: mode === 'stop',
        reply:
          mode === 'stop' && hasReply
            ? `${partialText}\n\n> *[${tOs(locale, 'store.interruptedByYou')}]*`
            : partialText,
        toolActivities:
          mode === 'steer'
            ? []
            : s.osCommandState.toolActivities.map((item) =>
                item.status === 'running'
                  ? {
                      ...item,
                      status: 'error' as const,
                      phase: undefined,
                      summary: `${item.summary}${tOs(locale, 'store.stoppedSuffix')}`,
                    }
                  : item,
              ),
      },
    }));

    return { partialText, restoredPrompt };
  },

  clearOSCommand: () => {
    activeOSGeneration += 1;
    if (activeOSController) {
      activeOSController.abort();
      activeOSController = null;
    }
    set((s) => ({
      osChoicePrompt: null,
      osCommandState: {
        ...INITIAL_OS_COMMAND_STATE,
        messages: s.osCommandState.messages,
      },
    }));
  },

  runOSCommand: async (req) => {
    const trimmed = req.message.trim();
    if (!trimmed) return;

    let interruptedPreviousText = req.interruptedPreviousText;
    if (get().osCommandState.running) {
      const { partialText } = get().abortOSCommand('steer');
      if (partialText.trim()) {
        interruptedPreviousText = partialText;
      }
    }

    const controller = new AbortController();
    activeOSController = controller;
    activeOSGeneration += 1;
    const myGen = activeOSGeneration;

    set((s) => ({
      error: null,
      osChoicePrompt: null,
      osCommandState: {
        running: true,
        open: true,
        prompt: trimmed,
        stickyId: req.stickyId ?? null,
        reply: '',
        reasoning: '',
        startedAt: Date.now(),
        aborted: false,
        messages: s.osCommandState.messages,
        toolActivities: [],
        createdTargets: [],
        error: null,
      },
    }));

    let accumulated = '';
    let accumulatedReasoning = '';
    let shouldRefreshVault = false;

    get().triggerMascotEvent('thinking');

    try {
      await api.streamOSCommand(
        {
          ...req,
          message: trimmed,
          locale: req.locale ?? get().locale,
          tutorStyle: req.tutorStyle ?? get().tutorStyle,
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
          onReasoningDelta: (delta) => {
            if (myGen !== activeOSGeneration) return;
            accumulatedReasoning += delta;
            set((s) => ({
              osCommandState: {
                ...s.osCommandState,
                reasoning: accumulatedReasoning,
              },
            }));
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
            const needsVaultRefresh = get().applyStatePatch(patch);
            if (!needsVaultRefresh) return;
            shouldRefreshVault = true;
            const target = extractCreatedTargetFromPatch(patch, get().locale);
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
            const doneChoice =
              extractChoicePrompt(payload.choicePrompt) ??
              extractChoicePrompt(
                payload.message && typeof payload.message === 'object'
                  ? (payload.message as Record<string, unknown>).choicePrompt
                  : null,
              );

            set((s) => ({
              contextBudget: serverBudget ?? s.contextBudget,
              osChoicePrompt: doneChoice ?? s.osChoicePrompt,
              osCommandState: {
                ...s.osCommandState,
                running: false,
                startedAt: null,
                reply: finalReply || s.osCommandState.reply,
              },
            }));
            get().recordStudyActivity('harness');
            get().triggerMascotEvent('celebrate');
          },
          onError: (err) => {
            if (myGen !== activeOSGeneration) return;
            set((s) => ({
              osCommandState: {
                ...s.osCommandState,
                running: false,
                startedAt: null,
                error: err.message,
              },
            }));
            get().triggerMascotEvent('error');
          },
        },
        controller.signal,
      );

      if (myGen !== activeOSGeneration || controller.signal.aborted) return;

      set((s) => ({
        osCommandState: {
          ...s.osCommandState,
          running: false,
          startedAt: null,
        },
      }));

      if (shouldRefreshVault) {
        await get().refreshVault();
      }

      // Sync persisted os-home session thread & session list
      try {
        const [homeHistory] = await Promise.all([
          api.fetchChatHistory(OS_HOME_CHAT_SCOPE),
          get().loadChatSessions(OS_HOME_CHAT_SCOPE),
        ]);
        if (myGen === activeOSGeneration && homeHistory.length > 0) {
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [OS_HOME_CHAT_SCOPE]: homeHistory,
            },
            osCommandState: {
              ...s.osCommandState,
              messages: homeHistory,
            },
          }));
        }
      } catch {
        // Ignore transient session sync failure
      }
    } catch (err) {
      if (myGen !== activeOSGeneration || controller.signal.aborted) return;
      set((s) => ({
        osCommandState: {
          ...s.osCommandState,
          running: false,
          startedAt: null,
          error: err instanceof Error ? err.message : tOs(get().locale, 'store.errOSCommand'),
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
    const partialText = state.streamingText;
    const targetCardId = state.streamingCardId;
    const locale = state.locale;

    activeStreamGeneration += 1;
    const abortGen = activeStreamGeneration;
    if (activeStreamController) {
      activeStreamController.abort();
      activeStreamController = null;
    }

    let restoredPrompt: string | null = null;

    if (targetCardId) {
      const trimmed = partialText.trim();
      if (!trimmed) {
        const currentMessages = state.chatsByCard[targetCardId] ?? [];
        const lastMsg = currentMessages[currentMessages.length - 1];
        const shouldPopUser = mode === 'stop' && lastMsg?.role === 'user';
        const keepCount = shouldPopUser ? currentMessages.length - 1 : currentMessages.length;
        if (shouldPopUser && lastMsg) {
          restoredPrompt = lastMsg.content;
        }

        set((s) => {
          const nextActivities =
            mode === 'steer'
              ? []
              : s.activeToolActivities.map((item) =>
                  item.status === 'running'
                    ? {
                        ...item,
                        status: 'error' as const,
                        summary: `${item.summary}${tOs(locale, 'store.stoppedSuffix')}`,
                      }
                    : item,
                );
          return {
            streamingCardId: null,
            streamingText: '',
            streamingReasoning: '',
            streamingStartedAt: null,
            activeToolActivities: nextActivities,
            ...(shouldPopUser
              ? {
                  chatsByCard: {
                    ...s.chatsByCard,
                    [targetCardId]: (s.chatsByCard[targetCardId] ?? []).slice(0, keepCount),
                  },
                }
              : {}),
          };
        });

        if (shouldPopUser) {
          void api
            .rewindCardChat(targetCardId, keepCount)
            .then((persisted) => {
              if (abortGen !== activeStreamGeneration) return;
              set((s) => ({
                chatsByCard: {
                  ...s.chatsByCard,
                  [targetCardId]: persisted,
                },
              }));
            })
            .catch(() => undefined);
        }
      } else {
        const interruptedMsg: ChatMessage = {
          id: `local-interrupted-${Date.now()}`,
          role: 'assistant',
          content: `${partialText}\n\n> *[${tOs(locale, 'store.interruptedByYou')}]*`,
          timestamp: new Date().toISOString(),
        };

        set((s) => {
          const nextActivities =
            mode === 'steer'
              ? []
              : s.activeToolActivities.map((item) =>
                  item.status === 'running'
                    ? {
                        ...item,
                        status: 'error' as const,
                        summary: `${item.summary}${tOs(locale, 'store.stoppedSuffix')}`,
                      }
                    : item,
                );

          return {
            streamingCardId: null,
            streamingText: '',
            streamingReasoning: '',
            streamingStartedAt: null,
            activeToolActivities: nextActivities,
            chatsByCard: {
              ...s.chatsByCard,
              [targetCardId]: [...(s.chatsByCard[targetCardId] ?? []), interruptedMsg],
            },
          };
        });
      }
    }

    return { partialText, restoredPrompt };
  },

  enqueueAgentMessage: (opts, cardIdOverride) => {
    const state = get();
    const targetScopeId = cardIdOverride ?? resolveActiveChatScopeId(state);
    if (!targetScopeId) return;
    if (state.streamingCardId === null) {
      void state.sendAgentMessage(opts);
      return;
    }
    set({
      queuedAgentMessage: {
        cardId: targetScopeId,
        opts,
      },
    });
  },

  clearQueuedAgentMessage: () => {
    set({ queuedAgentMessage: null });
  },

  rewindChat: async (cardId, keepCount) => {
    const safeKeep = Math.max(0, Math.floor(keepCount));
    activeStreamGeneration += 1;
    const myGen = activeStreamGeneration;
    if (get().streamingCardId === cardId) {
      if (activeStreamController) {
        activeStreamController.abort();
        activeStreamController = null;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        activeToolActivities: [],
      });
    }

    set((s) => ({
      error: null,
      queuedAgentMessage:
        s.queuedAgentMessage?.cardId === cardId ? null : s.queuedAgentMessage,
      chatsByCard: {
        ...s.chatsByCard,
        [cardId]: (s.chatsByCard[cardId] ?? []).slice(0, safeKeep),
      },
    }));

    try {
      const persisted = await api.rewindCardChat(cardId, safeKeep);
      if (myGen === activeStreamGeneration) {
        set((s) => ({
          chatsByCard: {
            ...s.chatsByCard,
            [cardId]: persisted,
          },
        }));
      }
      void get().loadChatSessions(cardId);
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), cardId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errRewindChat'),
      });
      try {
        const history = await api.fetchChatHistory(cardId);
        if (myGen === activeStreamGeneration) {
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [cardId]: history,
            },
          }));
        }
      } catch {
        // Keep optimistic state if resync also fails
      }
    }
  },

  compactChat: async (pluginId, cardId) => {
    if (get().streamingCardId === cardId) {
      get().abortAgentStream('stop');
    }
    set({ error: null });
    try {
      const res = await api.compactCardChat(pluginId, cardId, get().locale);
      set((s) => ({
        chatsByCard: {
          ...s.chatsByCard,
          [cardId]: res.messages,
        },
      }));
      void get().loadChatSessions(cardId);
      void get().loadPluginChatSessions(pluginId);
      return {
        beforeTokens: res.beforeTokens,
        afterTokens: res.afterTokens,
        compactedCount: res.compactedCount,
      };
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errCompactChat'),
      });
      return null;
    }
  },

  sendAgentMessage: async (opts) => {
    let interruptedPreviousText: string | undefined;
    if (get().streamingCardId !== null) {
      const { partialText } = get().abortAgentStream('steer');
      if (partialText.trim()) {
        interruptedPreviousText = partialText;
      }
    }

    const state = get();
    const pluginId = state.activePluginId;
    const cardId = state.activeCardId;
    if (!pluginId || !cardId) return;

    const scopeMode = state.chatScopeModeByPlugin[pluginId] ?? 'card';
    const activeScopeId =
      opts.chatScopeId?.trim() ||
      (scopeMode === 'plugin' ? getPluginChatScopeId(pluginId) : cardId);
    const isCrossCardScope = activeScopeId !== cardId;

    const effectiveCompareId = opts.compareCardId ?? state.compareCardId ?? undefined;
    const activePlugin = state.plugins.find((p) => p.id === pluginId);
    const activeCard = activePlugin?.cards.find((c) => c.id === cardId);
    const comparedCard = effectiveCompareId
      ? activePlugin?.cards.find((c) => c.id === effectiveCompareId)
      : undefined;

    const optimisticUserMsg: ChatMessage = {
      id: `local-user-${Date.now()}`,
      role: 'user',
      content: opts.message,
      timestamp: new Date().toISOString(),
      comparedCardTitle: comparedCard?.title,
      ...(isCrossCardScope ? { cardId, cardTitle: activeCard?.title } : {}),
    };

    const controller = new AbortController();
    activeStreamController = controller;
    activeStreamGeneration += 1;
    const myGen = activeStreamGeneration;

    set((s) => ({
      error: null,
      compareCardId: effectiveCompareId ?? s.compareCardId,
      streamingCardId: activeScopeId,
      streamingText: '',
      streamingReasoning: '',
      streamingStartedAt: Date.now(),
      activeToolActivities: [],
      chatsByCard: {
        ...s.chatsByCard,
        [activeScopeId]: [...(s.chatsByCard[activeScopeId] ?? []), optimisticUserMsg],
      },
    }));

    let accumulated = '';
    let accumulatedReasoning = '';
    let gotDone = false;
    let streamErrored = false;
    let shouldRefreshVault = false;

    const awareness = get().cardInkAwareness[cardId];
    const inkContext = awareness?.context;
    let effectiveFrameDataUrl = opts.frameDataUrl;
    const currentSettings = get().settings;
    const visionCapable = Boolean(
      currentSettings?.primarySupportsVision || currentSettings?.vision?.enabled,
    );

    if (
      !effectiveFrameDataUrl &&
      awareness?.dirtyForVision &&
      visionCapable &&
      typeof awareness.captureSnapshot === 'function'
    ) {
      try {
        const captured = await awareness.captureSnapshot();
        if (captured) {
          effectiveFrameDataUrl = captured;
        }
      } catch {
        // Fail soft: still forward inkContext text excerpts if snapshot capture fails
      }
      set((s) => {
        const existing = s.cardInkAwareness[cardId];
        if (!existing || existing.context.updatedAt !== awareness.context.updatedAt) {
          return s;
        }
        return {
          cardInkAwareness: {
            ...s.cardInkAwareness,
            [cardId]: { ...existing, dirtyForVision: false },
          },
        };
      });
    }

    if (myGen !== activeStreamGeneration || controller.signal.aborted) {
      return;
    }

    get().triggerMascotEvent('thinking');

    try {
      await api.streamAgentChat(
        {
          pluginId,
          cardId,
          chatScopeId: activeScopeId,
          message: opts.message,
          mode: opts.mode,
          compareCardId: effectiveCompareId,
          widgetTelemetry: get().widgetTelemetry[cardId],
          inkContext,
          frameDataUrl: effectiveFrameDataUrl,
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
          locale: get().locale,
          tutorStyle: opts.tutorStyle ?? get().tutorStyle,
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
          onReasoningDelta: (delta) => {
            if (myGen !== activeStreamGeneration) return;
            accumulatedReasoning += delta;
            set({ streamingReasoning: accumulatedReasoning });
          },
          onTextDelta: (delta) => {
            if (myGen !== activeStreamGeneration) return;
            accumulated += delta;
            set({ streamingText: accumulated });
          },
          onStatePatch: (patch) => {
            if (myGen !== activeStreamGeneration) return;
            const needsVaultRefresh = get().applyStatePatch(patch);
            if (!needsVaultRefresh) return;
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
            const doneChoice =
              extractChoicePrompt(payload.choicePrompt) ??
              extractChoicePrompt(
                serverMsg ? (serverMsg as unknown as Record<string, unknown>).choicePrompt : null,
              );

            if (serverMsg || finalText || doneChoice) {
              const assistantMsg: ChatMessage = serverMsg
                ? {
                    ...serverMsg,
                    ...(doneChoice && !serverMsg.choicePrompt
                      ? { choicePrompt: doneChoice }
                      : {}),
                  }
                : {
                    id: `local-assistant-${Date.now()}`,
                    role: 'assistant',
                    content: finalText,
                    timestamp: new Date().toISOString(),
                    comparedCardTitle: comparedCard?.title,
                    modelUsed,
                    ...(isCrossCardScope ? { cardId, cardTitle: activeCard?.title } : {}),
                    ...(doneChoice ? { choicePrompt: doneChoice } : {}),
                  };
              set((s) => ({
                streamingCardId: null,
                streamingText: '',
                streamingReasoning: '',
                streamingStartedAt: null,
                contextBudget: serverBudget ?? s.contextBudget,
                chatsByCard: {
                  ...s.chatsByCard,
                  [activeScopeId]: [...(s.chatsByCard[activeScopeId] ?? []), assistantMsg],
                },
              }));
            } else {
              set((s) => ({
                streamingCardId: null,
                streamingText: '',
                streamingReasoning: '',
                streamingStartedAt: null,
                contextBudget: serverBudget ?? s.contextBudget,
              }));
            }
            get().recordStudyActivity('harness');
            get().triggerMascotEvent('celebrate');
          },
          onError: (err) => {
            if (myGen !== activeStreamGeneration) return;
            streamErrored = true;
            set((s) => ({
              streamingCardId: null,
              streamingText: '',
              streamingReasoning: '',
              streamingStartedAt: null,
              error: err.message,
              chatsByCard: {
                ...s.chatsByCard,
                [activeScopeId]: [
                  ...(s.chatsByCard[activeScopeId] ?? []),
                  {
                    id: `local-err-${Date.now()}`,
                    role: 'assistant',
                    content: `⚠️ ${err.message}`,
                    timestamp: new Date().toISOString(),
                    ...(isCrossCardScope ? { cardId, cardTitle: activeCard?.title } : {}),
                  },
                ],
              },
            }));
            get().triggerMascotEvent('error');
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
          ...(isCrossCardScope ? { cardId, cardTitle: activeCard?.title } : {}),
        };
        set((s) => ({
          streamingCardId: null,
          streamingText: '',
          streamingReasoning: '',
          streamingStartedAt: null,
          chatsByCard: {
            ...s.chatsByCard,
            [activeScopeId]: [...(s.chatsByCard[activeScopeId] ?? []), fallbackMsg],
          },
        }));
      } else if (!gotDone) {
        set({
          streamingCardId: null,
          streamingText: '',
          streamingReasoning: '',
          streamingStartedAt: null,
        });
      }

      // Re-sync authoritative persisted chat history & vault state after stream completes
      try {
        const [persisted] = await Promise.all([
          api.fetchChatHistory(activeScopeId),
          get().loadChatSessions(activeScopeId),
          get().loadPluginChatSessions(pluginId),
        ]);
        if (myGen === activeStreamGeneration && persisted.length > 0) {
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [activeScopeId]: persisted,
            },
          }));
        }
      } catch {
        // Ignore transient sync error
      }

      if (shouldRefreshVault && myGen === activeStreamGeneration) {
        await get().refreshVault();
      }

      if (
        gotDone &&
        !streamErrored &&
        myGen === activeStreamGeneration &&
        !controller.signal.aborted
      ) {
        const queued = get().queuedAgentMessage;
        const currentScopeId = resolveActiveChatScopeId(get());
        if (queued && queued.cardId === activeScopeId && currentScopeId === activeScopeId) {
          set({ queuedAgentMessage: null });
          if (activeStreamController === controller) {
            activeStreamController = null;
          }
          queueMicrotask(() => {
            if (
              myGen === activeStreamGeneration &&
              get().streamingCardId === null &&
              resolveActiveChatScopeId(get()) === queued.cardId
            ) {
              void get().sendAgentMessage(queued.opts);
            }
          });
        }
      }
    } catch (err) {
      if (myGen !== activeStreamGeneration || controller.signal.aborted) {
        return;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errAgentStream'),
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errAddCard') });
      return null;
    }
  },

  updateCard: async (pluginId, cardId, patch) => {
    const nowIso = new Date().toISOString();
    // Optimistic update for snappy highlight/edit UX
    set((s) => ({
      plugins: s.plugins.map((p) =>
        p.id === pluginId
          ? {
              ...p,
              cards: p.cards.map((c) =>
                c.id === cardId ? { ...c, ...patch, updatedAt: nowIso } : c,
              ),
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
      if (api.isLikelyNetworkError(err)) {
        const localCard = get()
          .plugins.find((p) => p.id === pluginId)
          ?.cards.find((c) => c.id === cardId);
        if (localCard) {
          const pendingCount = await offlineDb.enqueueOutboxItem({
            key: `card:${cardId}`,
            kind: 'card_upsert',
            pluginId,
            card: localCard,
            updatedAt: nowIso,
          });
          const cur = get();
          void offlineDb.saveOfflineSnapshot({
            plugins: cur.plugins,
            plans: cur.plans,
            stickies: cur.stickies,
            chatsByCard: cur.chatsByCard,
            serverRev: cur.syncState.serverRev,
            lastSyncedAt: cur.syncState.lastSyncedAt,
          });
          set((s) => ({
            syncState: {
              ...s.syncState,
              status: 'offline',
              pendingCount,
              offlineCached: true,
            },
          }));
          return;
        }
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errUpdateCard') });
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errReorderCards') });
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
      get().recordStudyActivity('review');
      get().triggerMascotEvent(rating >= 3 ? 'celebrate' : 'encourage');
    } catch (err) {
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const intervalDays = rating === 1 ? 0.5 : rating === 2 ? 1 : rating === 3 ? 3 : 7;
        const nextDue = new Date(Date.now() + intervalDays * 86_400_000).toISOString();
        let updatedLocal: KnowledgeCard | null = null;
        set((s) => ({
          plugins: s.plugins.map((p) =>
            p.id === pluginId
              ? {
                  ...p,
                  cards: p.cards.map((c) => {
                    if (c.id !== cardId) return c;
                    updatedLocal = {
                      ...c,
                      fsrs: {
                        ...c.fsrs,
                        reps: (c.fsrs?.reps ?? 0) + 1,
                        lapses: rating === 1 ? (c.fsrs?.lapses ?? 0) + 1 : (c.fsrs?.lapses ?? 0),
                        scheduledDays: Math.max(1, Math.round(intervalDays)),
                        due: nextDue,
                        lastReview: nowIso,
                      },
                      updatedAt: nowIso,
                    };
                    return updatedLocal;
                  }),
                }
              : p,
          ),
        }));
        if (updatedLocal) {
          const pendingCount = await offlineDb.enqueueOutboxItem({
            key: `card:${cardId}`,
            kind: 'card_upsert',
            pluginId,
            card: updatedLocal,
            updatedAt: nowIso,
          });
          const cur = get();
          void offlineDb.saveOfflineSnapshot({
            plugins: cur.plugins,
            plans: cur.plans,
            stickies: cur.stickies,
            chatsByCard: cur.chatsByCard,
            serverRev: cur.syncState.serverRev,
            lastSyncedAt: cur.syncState.lastSyncedAt,
          });
          set((s) => ({
            syncState: {
              ...s.syncState,
              status: 'offline',
              pendingCount,
              offlineCached: true,
            },
          }));
          return;
        }
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errReviewCard') });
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
      const nextSessions = { ...s.chatSessionsByScope };
      delete nextSessions[cardId];
      const nextInkAwareness = { ...s.cardInkAwareness };
      delete nextInkAwareness[cardId];
      return {
        error: null,
        plugins: s.plugins.map((p) =>
          p.id === pluginId ? { ...p, cards: p.cards.filter((c) => c.id !== cardId) } : p,
        ),
        activeCardId: nextActiveCardId,
        compareCardId: s.compareCardId === cardId ? null : s.compareCardId,
        chatsByCard: nextChats,
        chatSessionsByScope: nextSessions,
        cardInkAwareness: nextInkAwareness,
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteCard') });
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
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const localPlan: StudyPlanItem = {
          id: `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          text: trimmed,
          done: false,
          estimatedMinutes,
          pluginId,
          cardId,
          createdAt: nowIso,
        };
        set((s) => ({ plans: [localPlan, ...s.plans] }));
        const pendingCount = await offlineDb.enqueueOutboxItem({
          key: `plan:${localPlan.id}`,
          kind: 'plan_upsert',
          plan: localPlan,
          updatedAt: nowIso,
        });
        const cur = get();
        void offlineDb.saveOfflineSnapshot({
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
          lastSyncedAt: cur.syncState.lastSyncedAt,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        return;
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errAddPlan') });
    }
  },

  togglePlan: async (id) => {
    const current = get().plans.find((p) => p.id === id);
    if (!current) return;
    const nextDone = !current.done;
    const optimisticPlan: StudyPlanItem = { ...current, done: nextDone };

    set((s) => ({
      plans: s.plans.map((p) => (p.id === id ? optimisticPlan : p)),
    }));

    try {
      const updated = await api.updatePlan(id, { done: nextDone });
      set((s) => ({
        plans: s.plans.map((p) => (p.id === id ? updated : p)),
      }));
      if (nextDone) {
        get().recordStudyActivity('plan');
        get().triggerMascotEvent('celebrate');
      }
    } catch (err) {
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const pendingCount = await offlineDb.enqueueOutboxItem({
          key: `plan:${id}`,
          kind: 'plan_upsert',
          plan: optimisticPlan,
          updatedAt: nowIso,
        });
        const cur = get();
        void offlineDb.saveOfflineSnapshot({
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
          lastSyncedAt: cur.syncState.lastSyncedAt,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        return;
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errTogglePlan') });
      await get().refreshVault();
    }
  },

  removePlan: async (id) => {
    set((s) => ({ plans: s.plans.filter((p) => p.id !== id) }));
    try {
      await api.deletePlan(id);
    } catch (err) {
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const pendingCount = await offlineDb.enqueueOutboxItem({
          key: `plan:${id}`,
          kind: 'plan_delete',
          id,
          deletedAt: nowIso,
        });
        const cur = get();
        void offlineDb.saveOfflineSnapshot({
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
          lastSyncedAt: cur.syncState.lastSyncedAt,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        return;
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeletePlan') });
      await get().refreshVault();
    }
  },

  addSticky: async (title, text, accent = 'cream', pluginId, cardId) => {
    const cleanTitle = title.trim() || tOs(get().locale, 'store.stickyDefaultFallback');
    const cleanText = text.trim();
    try {
      const created = await api.createSticky({
        title: cleanTitle,
        text: cleanText,
        accent,
        pluginId,
        cardId,
      });
      set((s) => ({ stickies: sortStickies([created, ...s.stickies]) }));
    } catch (err) {
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const localSticky: StickyNote = {
          id: `sticky-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          title: cleanTitle,
          text: cleanText,
          accent,
          pluginId,
          cardId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        set((s) => ({ stickies: sortStickies([localSticky, ...s.stickies]) }));
        const pendingCount = await offlineDb.enqueueOutboxItem({
          key: `sticky:${localSticky.id}`,
          kind: 'sticky_upsert',
          sticky: localSticky,
          updatedAt: nowIso,
        });
        const cur = get();
        void offlineDb.saveOfflineSnapshot({
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
          lastSyncedAt: cur.syncState.lastSyncedAt,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        return;
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errAddSticky') });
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
      if (api.isLikelyNetworkError(err)) {
        const localSticky = get().stickies.find((st) => st.id === id);
        if (localSticky) {
          const pendingCount = await offlineDb.enqueueOutboxItem({
            key: `sticky:${id}`,
            kind: 'sticky_upsert',
            sticky: localSticky,
            updatedAt: nowIso,
          });
          const cur = get();
          void offlineDb.saveOfflineSnapshot({
            plugins: cur.plugins,
            plans: cur.plans,
            stickies: cur.stickies,
            chatsByCard: cur.chatsByCard,
            serverRev: cur.syncState.serverRev,
            lastSyncedAt: cur.syncState.lastSyncedAt,
          });
          set((s) => ({
            syncState: {
              ...s.syncState,
              status: 'offline',
              pendingCount,
              offlineCached: true,
            },
          }));
          return;
        }
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errUpdateSticky') });
      await get().refreshVault();
    }
  },

  removeSticky: async (id) => {
    set((s) => ({ stickies: s.stickies.filter((st) => st.id !== id) }));
    try {
      await api.deleteSticky(id);
    } catch (err) {
      if (api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        const pendingCount = await offlineDb.enqueueOutboxItem({
          key: `sticky:${id}`,
          kind: 'sticky_delete',
          id,
          deletedAt: nowIso,
        });
        const cur = get();
        void offlineDb.saveOfflineSnapshot({
          plugins: cur.plugins,
          plans: cur.plans,
          stickies: cur.stickies,
          chatsByCard: cur.chatsByCard,
          serverRev: cur.syncState.serverRev,
          lastSyncedAt: cur.syncState.lastSyncedAt,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        return;
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteSticky') });
      await get().refreshVault();
    }
  },

  forgeNewPlugin: async (req) => {
    set({ error: null });
    const locale = get().locale;
    try {
      const res = await api.forgePlugin({
        ...req,
        locale: req.locale ?? locale,
      });
      await get().refreshVault();
      set({ forgeOpen: false });
      if (res.plugin?.id) {
        await get().openPlugin(res.plugin.id);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : tOs(locale, 'store.errForge');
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
      const msg = err instanceof Error ? err.message : tOs(get().locale, 'store.errExtractCards');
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errChunkVideo') });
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

  setLocale: async (next) => {
    const normalized = normalizeLocale(next);
    setStoredLocale(normalized);
    applyLocaleToDom(normalized);
    set((s) => ({
      locale: normalized,
      preferences: { ...s.preferences, locale: normalized },
      skills: getDefaultSkills(normalized),
    }));
    const [, fetchedSkills] = await Promise.all([
      get().updatePreferences({ locale: normalized }),
      api.fetchSkills(normalized).catch(() => getDefaultSkills(normalized)),
    ]);
    if (get().locale === normalized && fetchedSkills.length > 0) {
      set({ skills: fetchedSkills });
    }
  },

  updatePreferences: async (patch) => {
    const optimistic = normalizePreferences(patch, get().preferences);
    applyPreferencesToDom(optimistic);
    set({ preferences: optimistic });
    if (patch.closeBehavior !== undefined && isDesktopApp()) {
      void setDesktopCloseBehavior(optimistic.closeBehavior);
    }
    try {
      const saved = await api.savePreferences(patch);
      const normalized = normalizePreferences(saved, optimistic);
      applyPreferencesToDom(normalized);
      set({ preferences: normalized });
      if (
        patch.closeBehavior !== undefined &&
        isDesktopApp() &&
        normalized.closeBehavior !== optimistic.closeBehavior
      ) {
        void setDesktopCloseBehavior(normalized.closeBehavior);
      }
      return normalized;
    } catch (err) {
      set({
        error:
          err instanceof Error
            ? err.message
            : tOs(get().locale, 'store.errSavePrefs'),
      });
      return optimistic;
    }
  },

  resetPreferences: async () => {
    const currentLocale = get().locale;
    const base = { ...DEFAULT_UI_PREFERENCES, locale: currentLocale };
    applyPreferencesToDom(base);
    set({ preferences: base });
    if (isDesktopApp()) {
      void setDesktopCloseBehavior(base.closeBehavior);
    }
    try {
      const reset = await api.resetPreferences();
      const normalized = normalizePreferences({ ...reset, locale: currentLocale }, base);
      applyPreferencesToDom(normalized);
      set({ preferences: normalized });
      if (isDesktopApp()) {
        void setDesktopCloseBehavior(normalized.closeBehavior);
      }
      if (reset.locale !== currentLocale) {
        void api.savePreferences({ locale: currentLocale }).catch(() => undefined);
      }
      return normalized;
    } catch (err) {
      set({
        error:
          err instanceof Error
            ? err.message
            : tOs(currentLocale, 'store.errResetPrefs'),
      });
      return base;
    }
  },

  syncCloseBehaviorFromDesktop: (behavior) => {
    if (!VALID_CLOSE_BEHAVIORS.has(behavior)) return;
    const next = normalizePreferences({ closeBehavior: behavior }, get().preferences);
    applyPreferencesToDom(next);
    set({ preferences: next });
  },

  applyStatePatch: (patch) => {
    const kind = typeof patch.kind === 'string' ? patch.kind : '';
    if (kind === 'ui_action' && patch.action && typeof patch.action === 'object') {
      get().applyUIAction(patch.action as UIActionEvent);
      return false;
    }

    if (
      kind === 'card_updated' &&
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
      return true;
    }

    if (kind === 'plugin_updated') {
      const rawPlugin = (
        patch.plugin && typeof patch.plugin === 'object'
          ? patch.plugin
          : patch.payload && typeof patch.payload === 'object'
            ? patch.payload
            : null
      ) as Partial<KnowledgePluginWithCards> | null;
      if (rawPlugin && typeof rawPlugin.id === 'string') {
        const targetId = rawPlugin.id;
        set((s) => ({
          plugins: s.plugins.map((existing) =>
            existing.id === targetId
              ? {
                  ...existing,
                  ...rawPlugin,
                  cards: Array.isArray(rawPlugin.cards) ? rawPlugin.cards : existing.cards,
                }
              : existing,
          ),
        }));
      }
      return true;
    }

    if (kind === 'skills_updated') {
      void api
        .fetchSkills(get().locale)
        .then((nextSkills) => {
          if (Array.isArray(nextSkills) && nextSkills.length > 0) {
            set({ skills: nextSkills });
          }
        })
        .catch(() => undefined);
      return false;
    }

    if (kind === 'references_updated' || kind === 'reference_linked') {
      set((s) => ({ referencesRevision: s.referencesRevision + 1 }));
      return true;
    }

    if (kind === 'widget_command') {
      const raw = (
        patch.payload && typeof patch.payload === 'object'
          ? patch.payload
          : patch
      ) as Record<string, unknown>;
      const cardId = typeof raw.cardId === 'string' ? raw.cardId.trim() : '';
      const command = typeof raw.command === 'string' ? raw.command.trim() : '';
      if (cardId && command) {
        const baseIssuedAt =
          typeof raw.issuedAt === 'string' && raw.issuedAt.trim()
            ? raw.issuedAt.trim()
            : new Date().toISOString();
        const prevIssuedAt = get().widgetCommandSignal?.issuedAt;
        const uniqueIssuedAt =
          prevIssuedAt === baseIssuedAt
            ? `${baseIssuedAt}#${nextUiSignalSeq()}`
            : baseIssuedAt;
        const nextSignal: WidgetCommandPayload = {
          cardId,
          command,
          args:
            raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args)
              ? { ...(raw.args as Record<string, unknown>) }
              : undefined,
          issuedAt: uniqueIssuedAt,
        };
        set({ widgetCommandSignal: nextSignal });
      }
      return false;
    }

    if (kind === 'memory_updated') {
      set((s) => ({ learnerMemoryRevision: s.learnerMemoryRevision + 1 }));
      return false;
    }

    if (kind === 'jobs_updated') {
      const rawJob = (
        patch.payload && typeof patch.payload === 'object'
          ? patch.payload
          : patch.job && typeof patch.job === 'object'
            ? patch.job
            : null
      ) as BatchJobRecord | null;
      if (rawJob && typeof rawJob.id === 'string') {
        dismissedBatchJobIds.delete(rawJob.id);
        set((s) => ({
          batchJobs: upsertBatchJob(s.batchJobs, rawJob),
        }));
      }
      return false;
    }

    return true;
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
        if (action.preferences.closeBehavior && isDesktopApp()) {
          void setDesktopCloseBehavior(normalized.closeBehavior);
        }
        const nextLocale =
          action.preferences.locale === 'en' || action.preferences.locale === 'zh-CN'
            ? action.preferences.locale
            : get().locale;
        const localeChanged = nextLocale !== get().locale;
        if (localeChanged) {
          setStoredLocale(nextLocale);
          applyLocaleToDom(nextLocale);
        }
        set({
          preferences: normalized,
          ...(localeChanged ? { locale: nextLocale } : {}),
        });
        if (localeChanged) {
          void api
            .fetchSkills(nextLocale)
            .then((skills) => {
              if (get().locale === nextLocale && skills.length > 0) {
                set({ skills });
              }
            })
            .catch(() => undefined);
        }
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

  setPendingAgentAttachment: (att) => {
    if (!att || !att.dataUrl) {
      set({ pendingAgentAttachment: null });
      return;
    }
    set({ pendingAgentAttachment: att });
  },

  startFocusTimer: (minutes, label) => {
    const safeMinutes =
      typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
        ? Math.min(180, Math.max(1, minutes))
        : 25;
    const totalSec = Math.round(safeMinutes * 60);
    set({
      focusTimer: {
        label:
          label?.trim() ||
          tOs(get().locale, 'timer.defaultLabel'),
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
    let completedNow = false;
    set((s) => {
      if (!s.focusTimer || !s.focusTimer.running) return s;
      const nextRemaining = Math.max(0, s.focusTimer.remainingSec - 1);
      if (s.focusTimer.remainingSec > 0 && nextRemaining === 0) {
        completedNow = true;
      }
      return {
        focusTimer: {
          ...s.focusTimer,
          remainingSec: nextRemaining,
          running: nextRemaining > 0,
        },
      };
    });
    if (completedNow) {
      get().recordStudyActivity('focus');
      get().triggerMascotEvent('focus_done');
    }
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

  setStampsOpen: (v) =>
    set((s) => ({
      stampsOpen: v,
      recentUnlockedStampId: v ? null : s.recentUnlockedStampId,
    })),

  setMascotEnabled: (v) => {
    set((s) => {
      persistFunPrefs({
        mascotEnabled: v,
        mascotId: s.mascotId,
        tutorStyle: s.tutorStyle,
        ambientMode: s.ambientMode,
        ambientVolume: s.ambientVolume,
      });
      return { mascotEnabled: v };
    });
  },

  setMascotId: (id) => {
    if (!isValidMascotId(id)) return;
    clearCustomMascot();
    set((s) => {
      persistFunPrefs({
        mascotEnabled: true,
        mascotId: id,
        tutorStyle: s.tutorStyle,
        ambientMode: s.ambientMode,
        ambientVolume: s.ambientVolume,
      });
      return {
        mascotEnabled: true,
        mascotId: id,
        customMascot: null,
      };
    });
    get().recordStudyActivity('mascot');
    get().triggerMascotEvent('celebrate');
  },

  setCustomMascot: (custom) => {
    if (custom) {
      saveCustomMascot(custom);
      set((s) => {
        persistFunPrefs({
          mascotEnabled: true,
          mascotId: s.mascotId,
          tutorStyle: s.tutorStyle,
          ambientMode: s.ambientMode,
          ambientVolume: s.ambientVolume,
        });
        return {
          mascotEnabled: true,
          customMascot: custom,
        };
      });
      get().recordStudyActivity('mascot');
      get().triggerMascotEvent('celebrate');
    } else {
      clearCustomMascot();
      set({ customMascot: null });
    }
  },

  setDesktopPetOpenState: (open) => {
    persistDesktopPetOpen(open);
    set({ desktopPetOpen: open });
  },

  buildDesktopPetPayload: (includeBubble = false) => {
    const s = get();
    const active = resolveActiveMascot(s.mascotId, s.customMascot, s.locale);
    const pokeQuotes: string[] = [
      getMascotQuote(s.mascotId, 'idle', s.locale),
      getMascotQuote(s.mascotId, 'celebrate', s.locale),
      getMascotQuote(s.mascotId, 'encourage', s.locale),
      getMascotQuote(s.mascotId, 'focus_done', s.locale),
    ];

    let focusTimerText: string | undefined;
    if (s.focusTimer) {
      if (s.focusTimer.remainingSec <= 0) {
        focusTimerText = tOs(s.locale, 'timer.done');
      } else {
        const safe = Math.max(0, Math.floor(s.focusTimer.remainingSec));
        const mins = Math.floor(safe / 60);
        const secs = safe % 60;
        focusTimerText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
    }

    let bubbleText: string | undefined;
    if (includeBubble) {
      if (s.recentUnlockedStampId) {
        const stampDef = getStudyStampDef(s.recentUnlockedStampId);
        if (stampDef) {
          bubbleText = tOs(s.locale, 'fun.mascot.stampUnlockedBubble', {
            title: stampDef.title[s.locale],
          });
        }
      }
      if (!bubbleText) {
        bubbleText =
          s.mascotMood.customQuote ||
          getMascotQuote(s.mascotId, s.mascotMood.mood, s.locale);
      }
    }

    const availableMascots: Array<{ id: string; name: string }> = BUILTIN_MASCOTS.map((m) => ({
      id: m.id,
      name: m.name[s.locale],
    }));
    if (s.customMascot) {
      availableMascots.push({
        id: 'custom',
        name: s.customMascot.name,
      });
    }

    return {
      id: active.id,
      name: active.name,
      imageSrc: active.imageSrc,
      accent: active.accent,
      locale: s.locale,
      quotes: pokeQuotes,
      mood: s.mascotMood.mood,
      ...(bubbleText ? { bubbleText } : {}),
      ...(focusTimerText ? { focusTimerText } : {}),
      ...(availableMascots.length > 0 ? { availableMascots } : {}),
    };
  },

  launchDesktopPet: async () => {
    persistDesktopPetOpen(true);
    set((s) => {
      persistFunPrefs({
        mascotEnabled: true,
        mascotId: s.mascotId,
        tutorStyle: s.tutorStyle,
        ambientMode: s.ambientMode,
        ambientVolume: s.ambientVolume,
      });
      return {
        mascotEnabled: true,
        desktopPetOpen: true,
      };
    });
    if (!isDesktopApp()) return;
    const payload = get().buildDesktopPetPayload(true);
    const res = await openDesktopPet(payload);
    if (!res.ok && !res.open) {
      persistDesktopPetOpen(false);
      set({ desktopPetOpen: false });
    }
  },

  dismissDesktopPet: async () => {
    persistDesktopPetOpen(false);
    set({ desktopPetOpen: false });
    if (!isDesktopApp()) return;
    await closeDesktopPet();
  },

  syncDesktopPet: async (includeBubble = false) => {
    if (!isDesktopApp()) return;
    const s = get();
    if (!s.desktopPetOpen || !s.mascotEnabled) return;
    await updateDesktopPet(get().buildDesktopPetPayload(includeBubble));
  },

  setTutorStyle: (style) => {
    if (!VALID_TUTOR_STYLES.has(style)) return;
    set((s) => {
      persistFunPrefs({
        mascotEnabled: s.mascotEnabled,
        mascotId: s.mascotId,
        tutorStyle: style,
        ambientMode: s.ambientMode,
        ambientVolume: s.ambientVolume,
      });
      return { tutorStyle: style };
    });
  },

  setAmbientMode: (mode) => {
    if (!isValidAmbientMode(mode)) return;
    set((s) => {
      persistFunPrefs({
        mascotEnabled: s.mascotEnabled,
        mascotId: s.mascotId,
        tutorStyle: s.tutorStyle,
        ambientMode: mode,
        ambientVolume: s.ambientVolume,
      });
      return { ambientMode: mode };
    });
  },

  setAmbientVolume: (volume) => {
    const safeVol = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.35;
    set((s) => {
      persistFunPrefs({
        mascotEnabled: s.mascotEnabled,
        mascotId: s.mascotId,
        tutorStyle: s.tutorStyle,
        ambientMode: s.ambientMode,
        ambientVolume: safeVol,
      });
      return { ambientVolume: safeVol };
    });
  },

  triggerMascotEvent: (mood, customQuote) => {
    mascotMoodSeq += 1;
    set({
      mascotMood: {
        mood,
        ...(customQuote ? { customQuote } : {}),
        seq: mascotMoodSeq,
      },
    });
  },

  recordStudyActivity: (kind) => {
    const prev = get().studyStampStats;
    const { next, newlyUnlocked } = applyStudyActivity(prev, kind);
    saveStudyStampStats(next);
    set((s) => ({
      studyStampStats: next,
      recentUnlockedStampId: newlyUnlocked[0] ?? s.recentUnlockedStampId,
    }));
  },

  clearRecentUnlockedStamp: () => set({ recentUnlockedStampId: null }),

  saveSettings: async (patch) => {
    set({ error: null });
    try {
      const updated = await api.saveSettings(patch);
      const nextTheme: ThemeMode =
        updated.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
      applyThemeToDom(nextTheme);
      set((s) => {
        let nextBudget = s.contextBudget;
        if (
          s.contextBudget &&
          typeof updated.maxContextTokens === 'number' &&
          updated.maxContextTokens > 0
        ) {
          const nextMax = updated.maxContextTokens;
          const nextUsagePct = Number(
            Math.min(100, (s.contextBudget.totalTokens / nextMax) * 100).toFixed(1),
          );
          nextBudget = {
            ...s.contextBudget,
            maxTokens: nextMax,
            usagePct: nextUsagePct,
          };
        }
        return {
          settings: updated,
          theme: nextTheme,
          contextBudget: nextBudget,
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : tOs(get().locale, 'store.errSaveSettings');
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

  refreshBatchJobs: async () => {
    try {
      const fetched = await api.fetchBatchJobs();
      const prevMap = new Map(get().batchJobs.map((j) => [j.id, j]));
      let cardsChanged = false;
      for (const job of fetched) {
        if (job.status === 'running') {
          dismissedBatchJobIds.delete(job.id);
        }
        const prev = prevMap.get(job.id);
        if (
          prev &&
          (job.completedItems > prev.completedItems ||
            job.createdCardIds.length > prev.createdCardIds.length ||
            (prev.status === 'running' &&
              job.status !== 'running' &&
              job.createdCardIds.length > 0))
        ) {
          cardsChanged = true;
        }
      }
      const visible = fetched.filter(
        (j) => j.status === 'running' || !dismissedBatchJobIds.has(j.id),
      );
      set({ batchJobs: visible });
      if (cardsChanged) {
        void get().refreshVault();
      }
      return visible;
    } catch {
      return get().batchJobs;
    }
  },

  cancelBatchJob: async (jobId) => {
    try {
      const updated = await api.cancelBatchJob(jobId);
      set((s) => ({
        batchJobs: upsertBatchJob(s.batchJobs, updated),
      }));
      if (updated.createdCardIds.length > 0) {
        void get().refreshVault();
      }
    } catch (err) {
      set({
        error:
          err instanceof Error
            ? err.message
            : tOs(get().locale, 'batchJobs.errCancel'),
      });
    }
  },

  dismissFinishedBatchJobs: () => {
    set((s) => {
      for (const job of s.batchJobs) {
        if (job.status !== 'running') {
          dismissedBatchJobIds.add(job.id);
        }
      }
      return {
        batchJobs: s.batchJobs.filter((j) => j.status === 'running'),
      };
    });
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
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errApproveTool'),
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errRejectTool') });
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errToggleTool') });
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
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errRemoveTool') });
      await get().refreshCustomTools();
    }
  },

  clearCardChat: async (cardId) => {
    if (get().streamingCardId === cardId) {
      activeStreamGeneration += 1;
      if (activeStreamController) {
        activeStreamController.abort();
        activeStreamController = null;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        activeToolActivities: [],
      });
    }
    set((s) => ({
      queuedAgentMessage:
        s.queuedAgentMessage?.cardId === cardId ? null : s.queuedAgentMessage,
      chatsByCard: {
        ...s.chatsByCard,
        [cardId]: [],
      },
    }));
    try {
      const res = await api.clearChatHistory(cardId, true);
      if (res.sessions) {
        set((s) => ({
          chatSessionsByScope: {
            ...s.chatSessionsByScope,
            [cardId]: res.sessions!,
          },
        }));
      } else {
        void get().loadChatSessions(cardId);
      }
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), cardId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errClearChat') });
    }
  },

  loadChatSessions: async (scopeId) => {
    try {
      const res = await api.fetchChatSessions(scopeId);
      set((s) => ({
        chatSessionsByScope: {
          ...s.chatSessionsByScope,
          [scopeId]: res.sessions,
        },
      }));
      return res.sessions;
    } catch {
      return get().chatSessionsByScope[scopeId] ?? [];
    }
  },

  loadPluginChatSessions: async (pluginId) => {
    try {
      const res = await api.fetchPluginChatSessions(pluginId);
      set((s) => ({
        pluginChatGroupsByPlugin: {
          ...s.pluginChatGroupsByPlugin,
          [pluginId]: res.groups,
        },
      }));
      return res.groups;
    } catch {
      return get().pluginChatGroupsByPlugin[pluginId] ?? [];
    }
  },

  setPluginChatScopeMode: async (pluginId, mode) => {
    const nextModes: Record<string, ChatScopeMode> = {
      ...get().chatScopeModeByPlugin,
      [pluginId]: mode,
    };
    persistChatScopeModes(nextModes);
    set({ chatScopeModeByPlugin: nextModes });

    const stateAfter = get();
    const plugin = stateAfter.plugins.find((p) => p.id === pluginId);
    const activeCardInPlugin =
      stateAfter.activePluginId === pluginId && stateAfter.activeCardId
        ? stateAfter.activeCardId
        : (plugin?.cards[0]?.id ?? null);
    const targetScopeId =
      mode === 'plugin' ? getPluginChatScopeId(pluginId) : activeCardInPlugin;

    void get().loadPluginChatSessions(pluginId);

    if (targetScopeId) {
      void get().loadChatSessions(targetScopeId);
      if (get().streamingCardId !== targetScopeId) {
        try {
          const history = await api.fetchChatHistory(targetScopeId);
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [targetScopeId]: history,
            },
          }));
        } catch {
          // Keep cached chat history on transient fetch failure
        }
      }
    }
  },

  jumpToChatSession: async (pluginId, scopeId, sessionId, scopeKind, cardId) => {
    const nextModes: Record<string, ChatScopeMode> = {
      ...get().chatScopeModeByPlugin,
      [pluginId]: scopeKind,
    };
    persistChatScopeModes(nextModes);

    set((s) => {
      const plugin = s.plugins.find((p) => p.id === pluginId);
      let nextCardId = s.activeCardId;
      if (scopeKind === 'card') {
        nextCardId = cardId ?? scopeId;
      } else if (cardId && plugin?.cards.some((c) => c.id === cardId)) {
        nextCardId = cardId;
      } else if (
        s.activePluginId !== pluginId ||
        !nextCardId ||
        (plugin && !plugin.cards.some((c) => c.id === nextCardId))
      ) {
        nextCardId = plugin?.cards[0]?.id ?? nextCardId;
      }
      return {
        level: 'plugin',
        activePluginId: pluginId,
        activeCardId: nextCardId,
        compareCardId: s.compareCardId === nextCardId ? null : s.compareCardId,
        chatScopeModeByPlugin: nextModes,
      };
    });

    await get().resumeSession(scopeId, sessionId);
    void get().loadPluginChatSessions(pluginId);
  },

  startNewSession: async (scopeId, title) => {
    if (scopeId === OS_HOME_CHAT_SCOPE) {
      if (get().osCommandState.running) {
        get().abortOSCommand('stop');
      }
    } else if (get().streamingCardId === scopeId) {
      activeStreamGeneration += 1;
      if (activeStreamController) {
        activeStreamController.abort();
        activeStreamController = null;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        activeToolActivities: [],
      });
    }

    set((s) => ({
      error: null,
      queuedAgentMessage:
        s.queuedAgentMessage?.cardId === scopeId ? null : s.queuedAgentMessage,
      chatsByCard: {
        ...s.chatsByCard,
        [scopeId]: [],
      },
      ...(scopeId === OS_HOME_CHAT_SCOPE
        ? {
            osChoicePrompt: null,
            osCommandState: INITIAL_OS_COMMAND_STATE,
          }
        : {}),
    }));

    try {
      const res = await api.startNewChatSession(scopeId, title);
      set((s) => ({
        chatsByCard: {
          ...s.chatsByCard,
          [scopeId]: res.messages,
        },
        chatSessionsByScope: {
          ...s.chatSessionsByScope,
          [scopeId]: res.sessions,
        },
        ...(scopeId === OS_HOME_CHAT_SCOPE
          ? {
              osCommandState: {
                ...INITIAL_OS_COMMAND_STATE,
                messages: res.messages,
              },
            }
          : {}),
      }));
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), scopeId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errNewSession'),
      });
    }
  },

  resumeSession: async (scopeId, sessionId) => {
    if (scopeId === OS_HOME_CHAT_SCOPE) {
      if (get().osCommandState.running) {
        get().abortOSCommand('stop');
      }
    } else if (get().streamingCardId === scopeId) {
      activeStreamGeneration += 1;
      if (activeStreamController) {
        activeStreamController.abort();
        activeStreamController = null;
      }
      set({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        activeToolActivities: [],
      });
    }

    set({ error: null });
    try {
      const res = await api.resumeChatSession(scopeId, sessionId);
      const lastUser = [...res.messages].reverse().find((m) => m.role === 'user');
      const lastAssistant = [...res.messages].reverse().find((m) => m.role === 'assistant');
      const tailMessage = res.messages[res.messages.length - 1];
      const resumedChoice =
        tailMessage?.role === 'assistant'
          ? extractChoicePrompt(tailMessage.choicePrompt)
          : null;

      set((s) => ({
        queuedAgentMessage:
          s.queuedAgentMessage?.cardId === scopeId ? null : s.queuedAgentMessage,
        chatsByCard: {
          ...s.chatsByCard,
          [scopeId]: res.messages,
        },
        chatSessionsByScope: {
          ...s.chatSessionsByScope,
          [scopeId]: res.sessions,
        },
        ...(scopeId === OS_HOME_CHAT_SCOPE
          ? {
              osChoicePrompt: resumedChoice,
              osCommandState: {
                ...INITIAL_OS_COMMAND_STATE,
                open: res.messages.length > 0,
                prompt: lastUser?.content ?? res.session?.title ?? '',
                reply: lastAssistant?.content ?? '',
                messages: res.messages,
              },
            }
          : {}),
      }));
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), scopeId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errResumeSession'),
      });
    }
  },

  renameSession: async (scopeId, sessionId, title) => {
    const cleaned = title.trim();
    if (!cleaned) return;
    try {
      const updated = await api.renameChatSession(scopeId, sessionId, cleaned);
      set((s) => ({
        chatSessionsByScope: {
          ...s.chatSessionsByScope,
          [scopeId]: (s.chatSessionsByScope[scopeId] ?? []).map((item) =>
            item.id === sessionId ? updated : item,
          ),
        },
      }));
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), scopeId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errRenameSession'),
      });
    }
  },

  deleteSession: async (scopeId, sessionId) => {
    try {
      const res = await api.deleteChatSession(scopeId, sessionId);
      const lastUser = [...res.messages].reverse().find((m) => m.role === 'user');
      const lastAssistant = [...res.messages].reverse().find((m) => m.role === 'assistant');

      set((s) => ({
        chatsByCard: {
          ...s.chatsByCard,
          [scopeId]: res.messages,
        },
        chatSessionsByScope: {
          ...s.chatSessionsByScope,
          [scopeId]: res.sessions,
        },
        ...(scopeId === OS_HOME_CHAT_SCOPE
          ? {
              osCommandState:
                res.messages.length === 0
                  ? INITIAL_OS_COMMAND_STATE
                  : {
                      ...s.osCommandState,
                      running: false,
                      prompt: lastUser?.content ?? s.osCommandState.prompt,
                      reply: lastAssistant?.content ?? '',
                      messages: res.messages,
                    },
            }
          : {}),
      }));
      const ownerPluginId = resolveOwnerPluginIdForScope(get(), scopeId);
      if (ownerPluginId) {
        void get().loadPluginChatSessions(ownerPluginId);
      }
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteSession'),
      });
    }
  },

  clearError: () => set({ error: null }),
}));
