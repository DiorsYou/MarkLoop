import { create } from 'zustand';
import {
  scheduleFsrsReview,
  type AccentToken,
  type AgentChatRequest,
  type AppLocale,
  type BatchJobRecord,
  type BentoSpan,
  type CardOriginChat,
  type CardRenderKind,
  type ChatChoicePrompt,
  type ChatMessage,
  type ChatSessionSummary,
  type ContextBudgetSnapshot,
  type CustomToolDefinition,
  type DesktopCloseBehavior,
  type DesktopPetPayload,
  type ExtractCardsRequest,
  type ExtractCardsResponse,
  type ForgePluginRequest,
  type FSRSRating,
  type HarnessTraceEvent,
  type InkRegionContext,
  type KnowledgeCard,
  type KnowledgePluginWithCards,
  type LearningSkillDefinition,
  type OSCommandRequest,
  type PeerSyncConfig,
  type PendingToolProposal,
  type PluginChatSessionGroup,
  type PublicSettings,
  type RuntimeCapabilities,
  type RuntimeMode,
  type StickyNote,
  type StorageBreakdown,
  type StudyPlanItem,
  type SyncCatalogResponse,
  type TutorVoiceSkin,
  type UIActionEvent,
  type UIPreferences,
  type WidgetCommandPayload,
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
  isDesktopApp,
  openDesktopPet,
  setDesktopCloseBehavior,
  setWindowBackgroundColor,
  updateDesktopPet,
} from '../lib/desktop';
import * as localDb from '../storage/localDb';
import {
  getBuiltinSkills,
  getRuntimeCapabilities,
  getRuntimeMode,
  setRuntimeMode,
} from '../runtime';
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
export type MobileHomeTab = 'libraries' | 'ai' | 'plans' | 'stickies';

const CHAT_SCOPE_MODE_STORAGE_KEY = 'markloop-chat-scope-mode';
const FUN_PACK_STORAGE_KEY = 'markloop:fun-pack-v1';
const DESKTOP_PET_OPEN_STORAGE_KEY = 'markloop:desktop-pet-open';
const PET_AUTO_REACT_COOLDOWN_MS = 90_000;

const studiedCardIdsThisSession = new Set<string>();
let lastPetAutoReactAt = 0;
let petAutoReactInFlight = false;

function recordCardStudiedOnce(
  cardId: string | null | undefined,
  recordFn: (kind: StudyActivityKind) => void,
): void {
  if (!cardId || studiedCardIdsThisSession.has(cardId)) return;
  studiedCardIdsThisSession.add(cardId);
  recordFn('card');
}

function buildActivePetContext(state: {
  level: 'home' | 'plugin';
  plugins: KnowledgePluginWithCards[];
  activePluginId: string | null;
  activeCardId: string | null;
}): DesktopPetPayload['activeContext'] {
  if (state.level !== 'plugin' || !state.activePluginId) return undefined;
  const plugin = state.plugins.find((p) => p.id === state.activePluginId);
  if (!plugin) return undefined;
  const card = state.activeCardId
    ? plugin.cards.find((c) => c.id === state.activeCardId)
    : undefined;
  const rawSnippet = card
    ? (card.summary || card.content || '').replace(/\s+/g, ' ').trim()
    : '';
  const cardSnippet =
    rawSnippet.length > 300 ? `${rawSnippet.slice(0, 297)}...` : rawSnippet;
  return {
    pluginName: plugin.name.slice(0, 80),
    ...(card ? { cardTitle: card.title.slice(0, 120) } : {}),
    ...(cardSnippet ? { cardSnippet } : {}),
  };
}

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

export interface PinnedChatScope {
  scopeId: string;
  sessionId?: string | null;
  label?: string;
}

function resolveActiveChatScopeId(state: {
  activePluginId: string | null;
  activeCardId: string | null;
  chatScopeModeByPlugin: Record<string, ChatScopeMode>;
  pinnedChatScope?: PinnedChatScope | null;
}): string | null {
  if (state.pinnedChatScope?.scopeId) {
    return state.pinnedChatScope.scopeId;
  }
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

const PAPER_BG_HEX: Record<ThemeMode, Record<UIPreferences['paperTint'], string>> = {
  'sketch-light': {
    warm: '#FAF6EC',
    ivory: '#FDFCF8',
    sage: '#EEF5EC',
    cool: '#EEF3FA',
  },
  'chalk-dark': {
    warm: '#17181B',
    ivory: '#1B1B1E',
    sage: '#151C18',
    cool: '#151A22',
  },
};

function resolveWindowBackgroundHex(
  theme: ThemeMode,
  paperTint?: UIPreferences['paperTint'],
): string {
  const palette = PAPER_BG_HEX[theme] ?? PAPER_BG_HEX['sketch-light'];
  const tint: UIPreferences['paperTint'] =
    paperTint && VALID_PAPER_TINTS.has(paperTint) ? paperTint : 'warm';
  return palette[tint] ?? palette.warm;
}

function readDomThemeMode(): ThemeMode {
  if (typeof document === 'undefined') return 'sketch-light';
  return document.documentElement.getAttribute('data-theme') === 'chalk-dark'
    ? 'chalk-dark'
    : 'sketch-light';
}

function readDomPaperTint(): UIPreferences['paperTint'] {
  if (typeof document === 'undefined') return 'warm';
  const raw = document.documentElement.getAttribute('data-paper-tint');
  return raw && VALID_PAPER_TINTS.has(raw as UIPreferences['paperTint'])
    ? (raw as UIPreferences['paperTint'])
    : 'warm';
}

function syncChromeBackgroundColor(
  theme: ThemeMode,
  paperTint: UIPreferences['paperTint'],
): void {
  const hex = resolveWindowBackgroundHex(theme, paperTint);
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', hex);
    }
  }
  void setWindowBackgroundColor(hex);
}

function applyPreferencesToDom(prefs: UIPreferences, themeOverride?: ThemeMode): void {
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
  syncChromeBackgroundColor(themeOverride ?? readDomThemeMode(), prefs.paperTint);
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
  return getBuiltinSkills(locale);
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

function finalizeToolActivities(
  activities: ToolActivityItem[],
  outcome: 'ok' | 'error',
  errorSuffix?: string,
): ToolActivityItem[] {
  let changed = false;
  const next = activities.map((item) => {
    if (item.status !== 'running') return item;
    changed = true;
    return {
      ...item,
      status: outcome,
      phase: undefined,
      summary:
        outcome === 'error' && errorSuffix && !item.summary.endsWith(errorSuffix)
          ? `${item.summary}${errorSuffix}`
          : item.summary,
    };
  });
  return changed ? next : activities;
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
      for (let i = 0; i < current.length; i += 1) {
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
      for (let i = 0; i < current.length; i += 1) {
        if (current[i].status === 'running' && current[i].toolCallId === toolCallId) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1) {
      for (let i = 0; i < current.length; i += 1) {
        if (current[i].status === 'running' && current[i].name === name) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1) {
      for (let i = 0; i < current.length; i += 1) {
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
    const toolCallId = extractToolCallId(trace);
    let matchIdx = -1;
    if (toolCallId) {
      for (let i = 0; i < current.length; i += 1) {
        if (current[i].status === 'running' && current[i].toolCallId === toolCallId) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx === -1) {
      for (let i = 0; i < current.length; i += 1) {
        if (
          current[i].status === 'running' &&
          (current[i].name === name || current[i].name === 'propose_custom_tool')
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
              status: 'ok' as const,
              phase: undefined,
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
        status: 'ok',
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

function applyThemeToDom(
  theme: ThemeMode,
  paperTintOverride?: UIPreferences['paperTint'],
): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  syncChromeBackgroundColor(theme, paperTintOverride ?? readDomPaperTint());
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
  mobileHomeTab: MobileHomeTab;
  theme: ThemeMode;
  locale: AppLocale;
  runtimeMode: RuntimeMode;
  runtimeCapabilities: RuntimeCapabilities;
  peerSyncConfig: PeerSyncConfig;
  peerCatalog: SyncCatalogResponse | null;
  peerCatalogLoading: boolean;
  peerCatalogError: string | null;
  storageBreakdown: StorageBreakdown | null;
  storageBreakdownLoading: boolean;
  plugins: KnowledgePluginWithCards[];
  trashedCardsByPlugin: Record<string, KnowledgeCard[]>;
  lastTrashedCard: { pluginId: string; card: KnowledgeCard } | null;
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  activePluginId: string | null;
  activeCardId: string | null;
  compareCardId: string | null;
  pinnedChatScope: PinnedChatScope | null;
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
  switchRuntimeMode: (mode: RuntimeMode) => Promise<void>;
  loadPeerCatalog: (
    serverUrl?: string,
    token?: string,
  ) => Promise<SyncCatalogResponse | null>;
  updatePeerSyncConfig: (patch: Partial<PeerSyncConfig>) => Promise<PeerSyncConfig>;
  syncNow: () => Promise<void>;
  pullToRefreshSync: () => Promise<'synced' | 'local' | 'error'>;
  pruneLocalPlugin: (pluginId: string) => Promise<void>;
  deletePlugin: (pluginId: string) => Promise<void>;
  refreshStorageBreakdown: () => Promise<StorageBreakdown | null>;
  clearLocalBlobs: (pluginId?: string) => Promise<void>;
  clearLocalChats: () => Promise<void>;
  clearLocalCache: () => Promise<void>;
  deleteReferenceFile: (pluginId: string, name: string) => Promise<void>;
  loadTrashedCards: (pluginId: string) => Promise<KnowledgeCard[]>;
  trashCard: (pluginId: string, cardId: string) => Promise<void>;
  restoreCard: (pluginId: string, cardId: string) => Promise<KnowledgeCard | null>;
  permanentlyDeleteCard: (pluginId: string, cardId: string) => Promise<void>;
  emptyTrash: (pluginId: string) => Promise<number>;
  emptyPluginTrash: (pluginId: string) => Promise<number>;
  clearLastTrashedCard: () => void;
  pinChatScope: (scope: PinnedChatScope) => Promise<void>;
  unpinChatScope: () => Promise<void>;
  openCardOriginChat: (card: KnowledgeCard) => Promise<void>;
  jumpToOriginChat: (
    origin: CardOriginChat,
    fallbackPluginId?: string,
  ) => Promise<void>;
  refreshOutboxCount: () => Promise<void>;
  loadDemoWorkspace: () => Promise<void>;
  setMobileHomeTab: (tab: MobileHomeTab) => void;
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
      originChat?: CardOriginChat;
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
  mobileHomeTab: 'libraries',
  theme: 'sketch-light',
  locale: INITIAL_LOCALE,
  runtimeMode: getRuntimeMode(),
  runtimeCapabilities: getRuntimeCapabilities(),
  peerSyncConfig: { ...localDb.DEFAULT_PEER_SYNC_CONFIG },
  peerCatalog: null,
  peerCatalogLoading: false,
  peerCatalogError: null,
  storageBreakdown: null,
  storageBreakdownLoading: false,
  plugins: [],
  trashedCardsByPlugin: {},
  lastTrashedCard: null,
  plans: [],
  stickies: [],
  activePluginId: null,
  activeCardId: null,
  compareCardId: null,
  pinnedChatScope: null,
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
    const mode = getRuntimeMode();
    const capabilities = getRuntimeCapabilities(mode);
    const bootLocale = getStoredLocale();
    const [cachedPending, peerSyncConfig] = await Promise.all([
      localDb.getLocalOutboxCount().catch(() => 0),
      api.getPeerSyncConfig().catch(() => ({ ...localDb.DEFAULT_PEER_SYNC_CONFIG })),
    ]);

    set({
      loading: true,
      error: null,
      runtimeMode: mode,
      runtimeCapabilities: capabilities,
      peerSyncConfig,
    });

    try {
      const [plugins, plans, stickies, settings, fetchedSkills, customToolsData, fetchedPrefs] =
        await Promise.all([
          api.fetchPlugins(),
          api.fetchPlans(),
          api.fetchStickies(),
          api.fetchSettings(),
          api.fetchSkills(bootLocale).catch(() => getDefaultSkills(bootLocale)),
          capabilities.canRunPythonTools
            ? api.listCustomTools().catch(() => ({ tools: [], proposals: [] }))
            : Promise.resolve({ tools: [], proposals: [] }),
          api.fetchPreferences().catch(() => ({ ...DEFAULT_UI_PREFERENCES, locale: bootLocale })),
        ]);
      const theme: ThemeMode =
        settings?.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';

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
      applyThemeToDom(theme, preferences.paperTint);
      applyPreferencesToDom(preferences, theme);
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
      const prevRev = peerSyncConfig.serverRev ?? 0;

      // Lazy RAM loading: NEVER bulk-hydrate all chatsByCard on boot!
      set({
        runtimeMode: mode,
        runtimeCapabilities: capabilities,
        peerSyncConfig,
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
          lastSyncedAt:
            peerSyncConfig.lastSyncedAt ??
            (mode === 'server' ? new Date().toISOString() : null),
          pendingCount: cachedPending,
          serverRev: prevRev,
          offlineCached: true,
          lastError: null,
        },
        loading: false,
        error: null,
      });

      if (mode === 'server') {
        // Mirror lean workspace stores into normalized IndexedDB v2 in background
        // (never touches device-local BYOK localSettings, references, or blobs, and never bulk-dumps chats)
        void Promise.all([
          localDb.replaceAllPluginsWithCards(plugins),
          localDb.replaceAllPlans(plans),
          localDb.replaceAllStickies(sortedStickies),
        ]).catch(() => undefined);

        if (cachedPending > 0 || !isDesktopApp()) {
          void get().syncNow();
        }
      }

      // Lazily hydrate Home OS Command Bar sessions & active thread in background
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
      // Server temporarily unreachable: hydrate lean workspace from normalized IndexedDB v2 (no bulk chats)
      const [localPlugins, localPlans, localStickies] = await Promise.all([
        localDb.listPluginsWithCards().catch(() => []),
        localDb.listPlans().catch(() => []),
        localDb.listStickies().catch(() => []),
      ]);

      if (
        localPlugins.length > 0 ||
        localPlans.length > 0 ||
        localStickies.length > 0
      ) {
        set({
          plugins: localPlugins,
          plans: localPlans,
          stickies: sortStickies(localStickies),
          syncState: {
            status: 'offline',
            lastSyncedAt: peerSyncConfig.lastSyncedAt,
            pendingCount: cachedPending,
            serverRev: peerSyncConfig.serverRev,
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

  switchRuntimeMode: async (mode) => {
    if (get().streamingCardId !== null) {
      get().abortAgentStream('stop');
    }
    if (get().osCommandState.running) {
      get().abortOSCommand('stop');
    }

    const nextMode = setRuntimeMode(mode);
    const nextCapabilities = getRuntimeCapabilities(nextMode);
    set({
      runtimeMode: nextMode,
      runtimeCapabilities: nextCapabilities,
      level: 'home',
      activePluginId: null,
      activeCardId: null,
      compareCardId: null,
      pinnedChatScope: null,
      chatsByCard: {},
      chatSessionsByScope: {},
      pluginChatGroupsByPlugin: {},
      trashedCardsByPlugin: {},
      lastTrashedCard: null,
      peerCatalog: null,
      peerCatalogError: null,
      osCommandState: INITIAL_OS_COMMAND_STATE,
      osChoicePrompt: null,
      error: null,
    });
    await get().bootstrap();
  },

  loadPeerCatalog: async (serverUrlOverride, tokenOverride) => {
    const rawUrl = (serverUrlOverride ?? get().peerSyncConfig.serverUrl).trim();
    if (!rawUrl) {
      set({
        peerCatalog: null,
        peerCatalogLoading: false,
        peerCatalogError: 'Please enter a PC server URL first.',
      });
      return null;
    }
    set({ peerCatalogLoading: true, peerCatalogError: null });
    try {
      const catalog = await api.fetchPeerCatalog(rawUrl, tokenOverride);
      set({
        peerCatalog: catalog,
        peerCatalogLoading: false,
        peerCatalogError: null,
      });
      return catalog;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        peerCatalogLoading: false,
        peerCatalogError: msg,
      });
      return null;
    }
  },

  updatePeerSyncConfig: async (patch) => {
    const saved = await api.savePeerSyncConfig(patch);
    set((s) => ({
      peerSyncConfig: saved,
      syncState: {
        ...s.syncState,
        serverRev: saved.serverRev,
        lastSyncedAt: saved.lastSyncedAt,
      },
    }));
    return saved;
  },

  syncNow: async () => {
    const mode = get().runtimeMode;
    const storedConfig = await api
      .getPeerSyncConfig()
      .catch(() => get().peerSyncConfig);

    if (mode === 'standalone' && !storedConfig.serverUrl.trim()) {
      const pendingCount = await localDb.getLocalOutboxCount().catch(() => 0);
      set((s) => ({
        peerSyncConfig: storedConfig,
        syncState: {
          ...s.syncState,
          status: 'idle',
          pendingCount,
          lastError: null,
        },
      }));
      return;
    }

    set((s) => ({
      peerSyncConfig: storedConfig,
      syncState: {
        ...s.syncState,
        status: 'syncing',
        lastError: null,
      },
    }));

    try {
      const effectiveUrl =
        storedConfig.serverUrl || (mode === 'server' ? api.getStoredServerBaseUrl() : '');
      const res = await api.runPeerSync({
        ...storedConfig,
        serverUrl: effectiveUrl,
        allowSameOrigin: mode === 'server',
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
          activeCardId: nextCardId,
          peerSyncConfig: res.syncConfig,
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

      // Lazily refresh ONLY the currently active chat scope (never bulk-load all chats into RAM)
      const after = get();
      const activeScopeId = resolveActiveChatScopeId(after);
      const scopesToRefresh: string[] = [];
      if (activeScopeId && after.streamingCardId !== activeScopeId) {
        scopesToRefresh.push(activeScopeId);
      }
      if (
        OS_HOME_CHAT_SCOPE in after.chatsByCard &&
        !after.osCommandState.running &&
        !scopesToRefresh.includes(OS_HOME_CHAT_SCOPE)
      ) {
        scopesToRefresh.push(OS_HOME_CHAT_SCOPE);
      }
      for (const scopeId of scopesToRefresh) {
        void api
          .fetchChatHistory(scopeId)
          .then((history) => {
            set((s) => ({
              chatsByCard: {
                ...s.chatsByCard,
                [scopeId]: history,
              },
              ...(scopeId === OS_HOME_CHAT_SCOPE && !s.osCommandState.running
                ? {
                    osCommandState: {
                      ...s.osCommandState,
                      messages: history,
                    },
                  }
                : {}),
            }));
          })
          .catch(() => undefined);
      }
    } catch (err) {
      const pendingCount = await localDb
        .getLocalOutboxCount()
        .catch(() => get().syncState.pendingCount);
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

  pullToRefreshSync: async () => {
    const mode = get().runtimeMode;
    const storedConfig = await api
      .getPeerSyncConfig()
      .catch(() => get().peerSyncConfig);

    const quietRefreshWorkspace = async (): Promise<boolean> => {
      try {
        const [plugins, plans, stickies] = await Promise.all([
          api.fetchPlugins(),
          api.fetchPlans(),
          api.fetchStickies(),
        ]);
        set((s) => {
          let nextCardId = s.activeCardId;
          if (s.activePluginId) {
            const plugin = plugins.find((p) => p.id === s.activePluginId);
            if (
              plugin &&
              (!nextCardId || !plugin.cards.some((c) => c.id === nextCardId))
            ) {
              nextCardId = plugin.cards[0]?.id ?? null;
            }
          }
          return {
            plugins,
            plans,
            stickies: sortStickies(stickies),
            activeCardId: nextCardId,
          };
        });
        return true;
      } catch {
        return false;
      }
    };

    const hasRemoteSync =
      mode === 'server' ||
      (mode === 'standalone' && storedConfig.serverUrl.trim().length > 0);

    if (hasRemoteSync) {
      await get().syncNow();
      const afterStatus = get().syncState.status;
      if (afterStatus === 'error' || afterStatus === 'offline') {
        return 'error';
      }
      if (mode === 'server') {
        const ok = await quietRefreshWorkspace();
        if (!ok) return 'error';
      }
      return 'synced';
    }

    const ok = await quietRefreshWorkspace();
    return ok ? 'local' : 'error';
  },

  pruneLocalPlugin: async (pluginId) => {
    const targetPlugin = get().plugins.find((p) => p.id === pluginId);
    const cardIds = new Set((targetPlugin?.cards ?? []).map((c) => c.id));
    const pluginScopeId = getPluginChatScopeId(pluginId);

    const outcome = await api.pruneLocalPlugin(pluginId);

    set((s) => {
      const nextChats = { ...s.chatsByCard };
      const nextSessions = { ...s.chatSessionsByScope };
      const nextInk = { ...s.cardInkAwareness };
      const nextGroups = { ...s.pluginChatGroupsByPlugin };
      const nextTrash = { ...s.trashedCardsByPlugin };

      delete nextChats[pluginScopeId];
      delete nextSessions[pluginScopeId];
      delete nextGroups[pluginId];
      delete nextTrash[pluginId];
      for (const cid of cardIds) {
        delete nextChats[cid];
        delete nextSessions[cid];
        delete nextInk[cid];
      }

      const wasActive = s.activePluginId === pluginId;
      const clearPinned =
        s.pinnedChatScope !== null &&
        (s.pinnedChatScope.scopeId === pluginScopeId ||
          cardIds.has(s.pinnedChatScope.scopeId));
      return {
        plugins: s.plugins.filter((p) => p.id !== pluginId),
        level: wasActive ? 'home' : s.level,
        activePluginId: wasActive ? null : s.activePluginId,
        activeCardId: wasActive ? null : s.activeCardId,
        pinnedChatScope: clearPinned ? null : s.pinnedChatScope,
        lastTrashedCard:
          s.lastTrashedCard?.pluginId === pluginId ? null : s.lastTrashedCard,
        compareCardId:
          wasActive || (s.compareCardId && cardIds.has(s.compareCardId))
            ? null
            : s.compareCardId,
        chatsByCard: nextChats,
        chatSessionsByScope: nextSessions,
        cardInkAwareness: nextInk,
        pluginChatGroupsByPlugin: nextGroups,
        trashedCardsByPlugin: nextTrash,
        peerSyncConfig: outcome.syncConfig,
        syncState: {
          ...s.syncState,
          pendingCount: outcome.pendingCount,
        },
      };
    });

    void get().refreshStorageBreakdown();
  },

  deletePlugin: async (pluginId) => {
    const targetPlugin = get().plugins.find((p) => p.id === pluginId);
    const cardIds = new Set((targetPlugin?.cards ?? []).map((c) => c.id));
    const pluginScopeId = getPluginChatScopeId(pluginId);

    set({ error: null });
    try {
      await api.deletePlugin(pluginId);
      const updatedSyncConfig = await api
        .getPeerSyncConfig()
        .catch(() => get().peerSyncConfig);
      const pendingCount = await localDb
        .getLocalOutboxCount()
        .catch(() => get().syncState.pendingCount);

      set((s) => {
        const nextChats = { ...s.chatsByCard };
        const nextSessions = { ...s.chatSessionsByScope };
        const nextInk = { ...s.cardInkAwareness };
        const nextGroups = { ...s.pluginChatGroupsByPlugin };
        const nextTrash = { ...s.trashedCardsByPlugin };

        delete nextChats[pluginScopeId];
        delete nextSessions[pluginScopeId];
        delete nextGroups[pluginId];
        delete nextTrash[pluginId];
        for (const cid of cardIds) {
          delete nextChats[cid];
          delete nextSessions[cid];
          delete nextInk[cid];
        }

        const wasActive = s.activePluginId === pluginId;
        return {
          plugins: s.plugins.filter((p) => p.id !== pluginId),
          level: wasActive ? 'home' : s.level,
          activePluginId: wasActive ? null : s.activePluginId,
          activeCardId: wasActive ? null : s.activeCardId,
          compareCardId:
            wasActive || (s.compareCardId && cardIds.has(s.compareCardId))
              ? null
              : s.compareCardId,
          chatsByCard: nextChats,
          chatSessionsByScope: nextSessions,
          cardInkAwareness: nextInk,
          pluginChatGroupsByPlugin: nextGroups,
          trashedCardsByPlugin: nextTrash,
          peerSyncConfig: updatedSyncConfig,
          syncState: {
            ...s.syncState,
            pendingCount,
          },
        };
      });

      if (get().runtimeMode === 'standalone') {
        void get().refreshStorageBreakdown();
      }
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshStorageBreakdown: async () => {
    set({ storageBreakdownLoading: true });
    try {
      const breakdown = await api.getStorageBreakdown();
      set({
        storageBreakdown: breakdown,
        storageBreakdownLoading: false,
      });
      return breakdown;
    } catch {
      set({ storageBreakdownLoading: false });
      return get().storageBreakdown;
    }
  },

  clearLocalBlobs: async (pluginId) => {
    await api.clearLocalBlobs(pluginId);
    set((s) => ({ referencesRevision: s.referencesRevision + 1 }));
    await get().refreshStorageBreakdown();
  },

  clearLocalChats: async () => {
    await api.clearLocalChats();
    set((s) => ({
      chatsByCard: {},
      chatSessionsByScope: {},
      pluginChatGroupsByPlugin: {},
      osCommandState: s.osCommandState.running
        ? s.osCommandState
        : {
            ...s.osCommandState,
            messages: [],
          },
    }));
    await get().refreshStorageBreakdown();
  },

  clearLocalCache: async () => {
    await api.clearLocalCache();
    await get().refreshStorageBreakdown();
  },

  deleteReferenceFile: async (pluginId, name) => {
    set({ error: null });
    try {
      await api.deletePluginReference(pluginId, name);
      set((s) => ({ referencesRevision: s.referencesRevision + 1 }));
      if (get().runtimeMode === 'standalone') {
        void get().refreshStorageBreakdown();
      }
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadTrashedCards: async (pluginId) => {
    try {
      const cards = await api.listTrashedCards(pluginId);
      set((s) => ({
        trashedCardsByPlugin: {
          ...s.trashedCardsByPlugin,
          [pluginId]: cards,
        },
      }));
      return cards;
    } catch {
      return get().trashedCardsByPlugin[pluginId] ?? [];
    }
  },

  trashCard: async (pluginId, cardId) => {
    const prevState = get();
    const targetPlugin = prevState.plugins.find((p) => p.id === pluginId);
    const targetCard = targetPlugin?.cards.find((c) => c.id === cardId);
    const removedIdx = targetPlugin
      ? targetPlugin.cards.findIndex((c) => c.id === cardId)
      : -1;
    const remainingCards = targetPlugin
      ? targetPlugin.cards.filter((c) => c.id !== cardId)
      : [];
    const nextActiveCardId =
      prevState.activePluginId === pluginId && prevState.activeCardId === cardId
        ? (remainingCards[Math.min(Math.max(removedIdx, 0), remainingCards.length - 1)]
            ?.id ?? null)
        : prevState.activeCardId;

    const nowIso = new Date().toISOString();
    const optimisticTrashed = targetCard
      ? { ...targetCard, deletedAt: nowIso, updatedAt: nowIso }
      : null;

    set((s) => ({
      error: null,
      plugins: s.plugins.map((p) =>
        p.id === pluginId ? { ...p, cards: p.cards.filter((c) => c.id !== cardId) } : p,
      ),
      trashedCardsByPlugin: optimisticTrashed
        ? {
            ...s.trashedCardsByPlugin,
            [pluginId]: [
              optimisticTrashed,
              ...(s.trashedCardsByPlugin[pluginId] ?? []).filter((c) => c.id !== cardId),
            ],
          }
        : s.trashedCardsByPlugin,
      lastTrashedCard: optimisticTrashed
        ? { pluginId, card: optimisticTrashed }
        : s.lastTrashedCard,
      activeCardId: nextActiveCardId,
      compareCardId: s.compareCardId === cardId ? null : s.compareCardId,
    }));

    try {
      const trashed = await api.trashCard(pluginId, cardId);
      set((s) => ({
        trashedCardsByPlugin: {
          ...s.trashedCardsByPlugin,
          [pluginId]: [
            trashed,
            ...(s.trashedCardsByPlugin[pluginId] ?? []).filter((c) => c.id !== cardId),
          ],
        },
        lastTrashedCard: { pluginId, card: trashed },
      }));
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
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
      set({
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteCard'),
      });
      await get().refreshVault();
      void get().loadTrashedCards(pluginId);
    }
  },

  restoreCard: async (pluginId, cardId) => {
    set({ error: null });
    try {
      const restored = await api.restoreCard(pluginId, cardId);
      set((s) => ({
        plugins: s.plugins.map((p) => {
          if (p.id !== pluginId) return p;
          const nextCards = [
            ...p.cards.filter((c) => c.id !== restored.id),
            restored,
          ].sort((a, b) => a.order - b.order);
          return { ...p, cards: nextCards };
        }),
        trashedCardsByPlugin: {
          ...s.trashedCardsByPlugin,
          [pluginId]: (s.trashedCardsByPlugin[pluginId] ?? []).filter(
            (c) => c.id !== cardId,
          ),
        },
        lastTrashedCard:
          s.lastTrashedCard?.card.id === cardId ? null : s.lastTrashedCard,
      }));
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
      return restored;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  permanentlyDeleteCard: async (pluginId, cardId) => {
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
        trashedCardsByPlugin: {
          ...s.trashedCardsByPlugin,
          [pluginId]: (s.trashedCardsByPlugin[pluginId] ?? []).filter(
            (c) => c.id !== cardId,
          ),
        },
        lastTrashedCard:
          s.lastTrashedCard?.card.id === cardId ? null : s.lastTrashedCard,
        chatsByCard: nextChats,
        chatSessionsByScope: nextSessions,
        cardInkAwareness: nextInkAwareness,
      };
    });

    try {
      await api.permanentlyDeleteCard(pluginId, cardId);
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
        void get().refreshStorageBreakdown();
      }
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteCard'),
      });
      void get().loadTrashedCards(pluginId);
    }
  },

  emptyTrash: async (pluginId) => {
    const existingTrashed = get().trashedCardsByPlugin[pluginId] ?? [];
    set({ error: null });
    try {
      const res = await api.emptyTrash(pluginId);
      set((s) => {
        const nextChats = { ...s.chatsByCard };
        const nextSessions = { ...s.chatSessionsByScope };
        const nextInk = { ...s.cardInkAwareness };
        for (const c of existingTrashed) {
          delete nextChats[c.id];
          delete nextSessions[c.id];
          delete nextInk[c.id];
        }
        return {
          trashedCardsByPlugin: {
            ...s.trashedCardsByPlugin,
            [pluginId]: [],
          },
          lastTrashedCard:
            s.lastTrashedCard?.pluginId === pluginId ? null : s.lastTrashedCard,
          chatsByCard: nextChats,
          chatSessionsByScope: nextSessions,
          cardInkAwareness: nextInk,
        };
      });
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
        void get().refreshStorageBreakdown();
      }
      return res.purged;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errDeleteCard'),
      });
      return 0;
    }
  },

  emptyPluginTrash: async (pluginId) => {
    return get().emptyTrash(pluginId);
  },

  clearLastTrashedCard: () => set({ lastTrashedCard: null }),

  pinChatScope: async (scope) => {
    const cleanScopeId = scope?.scopeId?.trim();
    if (!cleanScopeId) return;
    const normalized: PinnedChatScope = {
      scopeId: cleanScopeId,
      sessionId: scope.sessionId ?? null,
      label: scope.label?.trim() || undefined,
    };
    set({ pinnedChatScope: normalized });

    void get().loadChatSessions(cleanScopeId);
    if (normalized.sessionId) {
      try {
        const res = await api.resumeChatSession(cleanScopeId, normalized.sessionId);
        set((s) => ({
          chatsByCard: {
            ...s.chatsByCard,
            [cleanScopeId]: res.messages,
          },
          chatSessionsByScope: {
            ...s.chatSessionsByScope,
            [cleanScopeId]: res.sessions,
          },
        }));
        return;
      } catch {
        // Fall through to loading active history for scope
      }
    }

    if (get().streamingCardId !== cleanScopeId) {
      try {
        const history = await api.fetchChatHistory(cleanScopeId);
        set((s) => ({
          chatsByCard: {
            ...s.chatsByCard,
            [cleanScopeId]: history,
          },
        }));
      } catch {
        // Keep cached chat history on transient fetch failure
      }
    }
  },

  unpinChatScope: async () => {
    set({ pinnedChatScope: null });
    const after = get();
    const nextScopeId = resolveActiveChatScopeId(after);
    if (nextScopeId) {
      void get().loadChatSessions(nextScopeId);
      if (after.streamingCardId !== nextScopeId) {
        try {
          const history = await api.fetchChatHistory(nextScopeId);
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [nextScopeId]: history,
            },
          }));
        } catch {
          // Keep cached history
        }
      }
    }
  },

  openCardOriginChat: async (card) => {
    const origin = card?.originChat;
    if (!origin || !origin.scopeId?.trim()) return;
    const scopeId = origin.scopeId.trim();

    if (scopeId === OS_HOME_CHAT_SCOPE) {
      await get().jumpToOriginChat(origin, card.pluginId);
      return;
    }

    // Keep the user on the current card while pinning the originating chat side-by-side!
    await get().pinChatScope({
      scopeId,
      sessionId: origin.sessionId ?? null,
      label: origin.label,
    });
  },

  jumpToOriginChat: async (origin, fallbackPluginId) => {
    if (!origin || typeof origin.scopeId !== 'string' || !origin.scopeId.trim()) return;
    const scopeId = origin.scopeId.trim();

    if (scopeId === OS_HOME_CHAT_SCOPE) {
      get().goHome();
      if (origin.sessionId) {
        await get().resumeSession(OS_HOME_CHAT_SCOPE, origin.sessionId);
      } else {
        try {
          const history = await api.fetchChatHistory(OS_HOME_CHAT_SCOPE);
          const lastUser = [...history].reverse().find((m) => m.role === 'user');
          const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant');
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [OS_HOME_CHAT_SCOPE]: history,
            },
            osCommandState: {
              ...s.osCommandState,
              open: true,
              prompt: lastUser?.content ?? s.osCommandState.prompt,
              reply: lastAssistant?.content ?? s.osCommandState.reply,
              messages: history,
            },
          }));
        } catch {
          set((s) => ({
            osCommandState: { ...s.osCommandState, open: true },
          }));
        }
      }
      return;
    }

    if (scopeId.startsWith('plugin-')) {
      const targetPluginId = scopeId.slice('plugin-'.length) || fallbackPluginId;
      if (!targetPluginId) return;
      if (origin.sessionId) {
        await get().jumpToChatSession(
          targetPluginId,
          scopeId,
          origin.sessionId,
          'plugin',
        );
      } else {
        await get().setPluginChatScopeMode(targetPluginId, 'plugin');
        await get().openPlugin(targetPluginId);
      }
      return;
    }

    // Card-scoped origin chat
    const ownerPluginId =
      resolveOwnerPluginIdForScope(get(), scopeId) ??
      fallbackPluginId ??
      get().activePluginId;
    if (!ownerPluginId) return;

    if (origin.sessionId) {
      await get().jumpToChatSession(
        ownerPluginId,
        scopeId,
        origin.sessionId,
        'card',
        scopeId,
      );
    } else {
      await get().setPluginChatScopeMode(ownerPluginId, 'card');
      await get().openPlugin(ownerPluginId, scopeId);
    }
  },

  refreshOutboxCount: async () => {
    const pendingCount = await localDb.getLocalOutboxCount().catch(() => 0);
    set((s) => ({
      syncState: {
        ...s.syncState,
        pendingCount,
        ...(pendingCount > 0 &&
        s.runtimeMode === 'server' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false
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

  setMobileHomeTab: (tab) => {
    set({ mobileHomeTab: tab });
  },

  goHome: () => {
    set({
      level: 'home',
      mobileHomeTab: 'libraries',
      compareCardId: null,
      pinnedChatScope: null,
      pendingAgentAttachment: null,
    });
  },

  openPlugin: async (pluginId, cardId) => {
    const prevState = get();
    const plugin = prevState.plugins.find((p) => p.id === pluginId);
    const targetCardId =
      cardId && plugin?.cards.some((c) => c.id === cardId)
        ? cardId
        : (plugin?.cards[0]?.id ?? cardId ?? null);
    const switchingPlugin =
      prevState.activePluginId !== null && prevState.activePluginId !== pluginId;

    set({
      level: 'plugin',
      activePluginId: pluginId,
      activeCardId: targetCardId,
      compareCardId: null,
      ...(switchingPlugin ? { pinnedChatScope: null } : {}),
    });

    if (targetCardId && plugin?.cards.some((c) => c.id === targetCardId)) {
      recordCardStudiedOnce(targetCardId, get().recordStudyActivity);
    }

    const activeScopeId = resolveActiveChatScopeId(get());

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
    const prevState = get();
    const previousActiveScopeId = resolveActiveChatScopeId(prevState);
    const activePlugin = prevState.plugins.find((p) => p.id === prevState.activePluginId);
    const targetCard = activePlugin?.cards.find((c) => c.id === cardId);

    // Auto-pin originating chat when clicking into a card just created by the active chat
    let autoPinned: PinnedChatScope | null = prevState.pinnedChatScope;
    if (
      !autoPinned &&
      previousActiveScopeId &&
      previousActiveScopeId !== cardId &&
      targetCard?.originChat?.scopeId === previousActiveScopeId
    ) {
      const prevCard = activePlugin?.cards.find((c) => c.id === prevState.activeCardId);
      autoPinned = {
        scopeId: previousActiveScopeId,
        sessionId: targetCard.originChat.sessionId ?? null,
        label:
          targetCard.originChat.label ||
          (previousActiveScopeId.startsWith('plugin-')
            ? activePlugin?.shortName || activePlugin?.name
            : prevCard?.title),
      };
    }

    set((state) => ({
      activeCardId: cardId,
      compareCardId: state.compareCardId === cardId ? null : state.compareCardId,
      ...(autoPinned !== state.pinnedChatScope ? { pinnedChatScope: autoPinned } : {}),
    }));

    if (targetCard) {
      recordCardStudiedOnce(targetCard.id, get().recordStudyActivity);
    }

    const stateAfter = get();
    const activeScopeId = resolveActiveChatScopeId(stateAfter);
    if (!activeScopeId) return;

    if (stateAfter.pinnedChatScope) {
      if (
        !(activeScopeId in stateAfter.chatsByCard) &&
        stateAfter.streamingCardId !== activeScopeId
      ) {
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
          // Keep existing local history if fetch fails
        }
      }
      return;
    }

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
    let osStreamErrored = false;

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
                toolActivities: finalizeToolActivities(
                  s.osCommandState.toolActivities,
                  'ok',
                ),
              },
            }));
            get().recordStudyActivity('harness');
            get().triggerMascotEvent('celebrate');
          },
          onError: (err) => {
            if (myGen !== activeOSGeneration) return;
            osStreamErrored = true;
            set((s) => ({
              osCommandState: {
                ...s.osCommandState,
                running: false,
                startedAt: null,
                error: err.message,
                toolActivities: finalizeToolActivities(
                  s.osCommandState.toolActivities,
                  'error',
                  tOs(s.locale, 'store.stoppedSuffix'),
                ),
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
          toolActivities: finalizeToolActivities(
            s.osCommandState.toolActivities,
            osStreamErrored ? 'error' : 'ok',
            osStreamErrored ? tOs(s.locale, 'store.stoppedSuffix') : undefined,
          ),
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
          toolActivities: finalizeToolActivities(
            s.osCommandState.toolActivities,
            'error',
            tOs(s.locale, 'store.stoppedSuffix'),
          ),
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
              : finalizeToolActivities(
                  s.activeToolActivities,
                  'error',
                  tOs(locale, 'store.stoppedSuffix'),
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
              : finalizeToolActivities(
                  s.activeToolActivities,
                  'error',
                  tOs(locale, 'store.stoppedSuffix'),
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

    const activeScopeId =
      opts.chatScopeId?.trim() || resolveActiveChatScopeId(state) || cardId;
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

    // Lazy chat hydration: ensure persisted thread is loaded before appending optimistic user message
    if (!(activeScopeId in state.chatsByCard)) {
      try {
        const existingHistory = await api.fetchChatHistory(activeScopeId);
        if (myGen !== activeStreamGeneration || controller.signal.aborted) {
          return;
        }
        if (existingHistory.length > 0) {
          set((s) => ({
            chatsByCard: {
              ...s.chatsByCard,
              [activeScopeId]: existingHistory,
            },
          }));
        }
      } catch {
        // Continue with empty history on transient fetch failure
      }
    }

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
                activeToolActivities: finalizeToolActivities(s.activeToolActivities, 'ok'),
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
                activeToolActivities: finalizeToolActivities(s.activeToolActivities, 'ok'),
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
              activeToolActivities: finalizeToolActivities(
                s.activeToolActivities,
                'error',
                tOs(s.locale, 'store.stoppedSuffix'),
              ),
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
          activeToolActivities: finalizeToolActivities(
            s.activeToolActivities,
            streamErrored ? 'error' : 'ok',
            streamErrored ? tOs(s.locale, 'store.stoppedSuffix') : undefined,
          ),
          chatsByCard: {
            ...s.chatsByCard,
            [activeScopeId]: [...(s.chatsByCard[activeScopeId] ?? []), fallbackMsg],
          },
        }));
      } else if (!gotDone) {
        set((s) => ({
          streamingCardId: null,
          streamingText: '',
          streamingReasoning: '',
          streamingStartedAt: null,
          activeToolActivities: finalizeToolActivities(
            s.activeToolActivities,
            streamErrored ? 'error' : 'ok',
            streamErrored ? tOs(s.locale, 'store.stoppedSuffix') : undefined,
          ),
        }));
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
      set((s) => ({
        streamingCardId: null,
        streamingText: '',
        streamingReasoning: '',
        streamingStartedAt: null,
        activeToolActivities: finalizeToolActivities(
          s.activeToolActivities,
          'error',
          tOs(s.locale, 'store.stoppedSuffix'),
        ),
        error: err instanceof Error ? err.message : tOs(get().locale, 'store.errAgentStream'),
      }));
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const localCard = get()
          .plugins.find((p) => p.id === pluginId)
          ?.cards.find((c) => c.id === cardId);
        if (localCard) {
          await localDb.saveCard(localCard);
          const pendingCount = await localDb.enqueueLocalOutbox({
            key: `card:${cardId}`,
            kind: 'card_upsert',
            pluginId,
            card: localCard,
            updatedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
      get().recordStudyActivity('review');
      get().triggerMascotEvent(rating >= 3 ? 'celebrate' : 'encourage');
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const nowDate = new Date();
        const nowIso = nowDate.toISOString();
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
                      fsrs: scheduleFsrsReview(c.fsrs, rating as FSRSRating, nowDate),
                      updatedAt: nowIso,
                    };
                    return updatedLocal;
                  }),
                }
              : p,
          ),
        }));
        if (updatedLocal) {
          await localDb.saveCard(updatedLocal);
          const pendingCount = await localDb.enqueueLocalOutbox({
            key: `card:${cardId}`,
            kind: 'card_upsert',
            pluginId,
            card: updatedLocal,
            updatedAt: nowIso,
          });
          set((s) => ({
            syncState: {
              ...s.syncState,
              status: 'offline',
              pendingCount,
              offlineCached: true,
            },
          }));
          get().recordStudyActivity('review');
          get().triggerMascotEvent(rating >= 3 ? 'celebrate' : 'encourage');
          return;
        }
      }
      set({ error: err instanceof Error ? err.message : tOs(get().locale, 'store.errReviewCard') });
    }
  },

  removeCard: async (pluginId, cardId) => {
    await get().trashCard(pluginId, cardId);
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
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
        await localDb.savePlan(localPlan);
        const pendingCount = await localDb.enqueueLocalOutbox({
          key: `plan:${localPlan.id}`,
          kind: 'plan_upsert',
          plan: localPlan,
          updatedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
      if (nextDone) {
        get().recordStudyActivity('plan');
        get().triggerMascotEvent('celebrate');
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        await localDb.savePlan(optimisticPlan);
        const pendingCount = await localDb.enqueueLocalOutbox({
          key: `plan:${id}`,
          kind: 'plan_upsert',
          plan: optimisticPlan,
          updatedAt: nowIso,
        });
        set((s) => ({
          syncState: {
            ...s.syncState,
            status: 'offline',
            pendingCount,
            offlineCached: true,
          },
        }));
        if (nextDone) {
          get().recordStudyActivity('plan');
          get().triggerMascotEvent('celebrate');
        }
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        await localDb.deletePlan(id);
        const pendingCount = await localDb.enqueueLocalOutbox({
          key: `plan:${id}`,
          kind: 'plan_delete',
          id,
          deletedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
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
        await localDb.saveSticky(localSticky);
        const pendingCount = await localDb.enqueueLocalOutbox({
          key: `sticky:${localSticky.id}`,
          kind: 'sticky_upsert',
          sticky: localSticky,
          updatedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const localSticky = get().stickies.find((st) => st.id === id);
        if (localSticky) {
          await localDb.saveSticky(localSticky);
          const pendingCount = await localDb.enqueueLocalOutbox({
            key: `sticky:${id}`,
            kind: 'sticky_upsert',
            sticky: localSticky,
            updatedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
    } catch (err) {
      if (get().runtimeMode === 'server' && api.isLikelyNetworkError(err)) {
        const nowIso = new Date().toISOString();
        await localDb.deleteSticky(id);
        const pendingCount = await localDb.enqueueLocalOutbox({
          key: `sticky:${id}`,
          kind: 'sticky_delete',
          id,
          deletedAt: nowIso,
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
      }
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
      if (get().runtimeMode === 'standalone') {
        void get().refreshOutboxCount();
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
    applyThemeToDom(next, get().preferences.paperTint);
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
    applyPreferencesToDom(optimistic, get().theme);
    set({ preferences: optimistic });
    if (patch.closeBehavior !== undefined && isDesktopApp()) {
      void setDesktopCloseBehavior(optimistic.closeBehavior);
    }
    try {
      const saved = await api.savePreferences(patch);
      const normalized = normalizePreferences(saved, optimistic);
      applyPreferencesToDom(normalized, get().theme);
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
    applyPreferencesToDom(base, get().theme);
    set({ preferences: base });
    if (isDesktopApp()) {
      void setDesktopCloseBehavior(base.closeBehavior);
    }
    try {
      const reset = await api.resetPreferences();
      const normalized = normalizePreferences({ ...reset, locale: currentLocale }, base);
      applyPreferencesToDom(normalized, get().theme);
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
    applyPreferencesToDom(next, get().theme);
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

    if (kind === 'custom_tools_updated') {
      void get().refreshCustomTools();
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
        applyThemeToDom(next, get().preferences.paperTint);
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
        applyPreferencesToDom(normalized, get().theme);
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

    const activeContext = buildActivePetContext(s);
    const aiEnabled = Boolean(s.settings?.petAi?.enabled);

    return {
      id: active.id,
      name: active.name,
      imageSrc: active.imageSrc,
      accent: active.accent,
      locale: s.locale,
      quotes: pokeQuotes,
      mood: s.mascotMood.mood,
      aiEnabled,
      ...(activeContext ? { activeContext } : {}),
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

    // Optional, strictly opt-in & rate-limited (>= 90s) AI pet milestone reaction
    const s = get();
    const petAi = s.settings?.petAi;
    if (!petAi?.enabled || !petAi?.autoReact) return;
    if (!s.mascotEnabled && !s.desktopPetOpen) return;

    const isMilestone =
      newlyUnlocked.length > 0 ||
      kind === 'review' ||
      kind === 'plan' ||
      kind === 'focus';
    if (!isMilestone) return;

    const now = Date.now();
    if (petAutoReactInFlight || now - lastPetAutoReactAt < PET_AUTO_REACT_COOLDOWN_MS) {
      return;
    }

    lastPetAutoReactAt = now;
    petAutoReactInFlight = true;
    const activeCtx = buildActivePetContext(s);
    const eventNote =
      newlyUnlocked.length > 0
        ? `unlocked stamp: ${newlyUnlocked[0]}`
        : `completed ${kind}`;

    void api
      .petChat({
        trigger: 'study_event',
        locale: s.locale,
        context: {
          ...activeCtx,
          mood: s.mascotMood.mood,
          eventNote,
        },
      })
      .then((res) => {
        if (res.ok && res.mode === 'ai' && res.reply.trim()) {
          get().triggerMascotEvent(res.mood ?? 'celebrate', res.reply.trim());
        }
      })
      .catch(() => {
        // Silently ignore transient auto-react failures
      })
      .finally(() => {
        petAutoReactInFlight = false;
      });
  },

  clearRecentUnlockedStamp: () => set({ recentUnlockedStampId: null }),

  saveSettings: async (patch) => {
    set({ error: null });
    try {
      const updated = await api.saveSettings(patch);
      const nextTheme: ThemeMode =
        updated.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light';
      applyThemeToDom(nextTheme, get().preferences.paperTint);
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
      if (isDesktopApp() && get().desktopPetOpen && get().mascotEnabled) {
        void get().syncDesktopPet(false);
      }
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
    set({ chatScopeModeByPlugin: nextModes, pinnedChatScope: null });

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
