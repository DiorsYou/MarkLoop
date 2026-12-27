import type {
  AccentToken,
  AgentChatRequest,
  AppLocale,
  BatchJobRecord,
  BentoSpan,
  CardRenderKind,
  CardRevision,
  ChatMessage,
  ChatSessionSummary,
  ContextBudgetSnapshot,
  CustomToolDefinition,
  DiagnosticErrorEntry,
  DiagnosticsBundle,
  ExtractCardsRequest,
  ExtractCardsResponse,
  ForgePluginRequest,
  HarnessTraceEvent,
  InkAnnotationDoc,
  InkStroke,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearnerMemoryDoc,
  LearningSkillDefinition,
  McpServerStatus,
  ModelCapabilityInfo,
  NetworkInfoResponse,
  OSCommandRequest,
  PendingToolProposal,
  PluginChatSessionGroup,
  PluginChatSessionsResponse,
  PublicMcpServerConfig,
  PublicSettings,
  StickyNote,
  StudyPlanItem,
  SyncChangesResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncSnapshotResponse,
  UIPreferences,
  VideoHighlightNote,
} from '@learning-os/shared';
import {
  deleteOfflineAnnotation,
  enqueueOutboxItem,
  loadOfflineAnnotation,
  saveOfflineAnnotation,
} from './offlineDb';
import { getStoredLocale, tOs } from './i18nCore';
import type { OsMessageKey } from '../locales/os.zh-CN';

function tApi(key: OsMessageKey, vars?: Record<string, string | number>): string {
  return tOs(getStoredLocale(), key, vars);
}

export interface CreateCardInput {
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
}

export interface CreatePlanInput {
  text: string;
  pluginId?: string;
  cardId?: string;
  estimatedMinutes?: number;
  dueDate?: string;
}

export interface CreateStickyInput {
  title: string;
  text: string;
  accent?: AccentToken;
  pinned?: boolean;
  pluginId?: string;
  cardId?: string;
}

export interface TestSettingsResult {
  ok: boolean;
  role?: 'primary' | 'reasoner' | 'vision';
  provider?: string;
  model?: string;
  latencyMs?: number;
  reply?: string;
  message?: string;
  error?: string;
}

export interface ForgePluginResponse {
  plugin: KnowledgePluginWithCards;
  plans?: StudyPlanItem[];
  extractedFrom?: string[];
  offlineMode?: boolean;
}

export interface ChunkVideoNotesResponse {
  card?: KnowledgeCard;
  notes?: VideoHighlightNote[];
}

export interface AvailableModelsResponse {
  ok: boolean;
  models: string[];
  modelDetails?: ModelCapabilityInfo[];
  activeCapability?: ModelCapabilityInfo;
  baseUrl?: string;
  error?: string;
}

export interface LinkedReferenceItem {
  id: string;
  label: string;
  localPath: string;
  kind: 'file' | 'directory';
  linkedAt: string;
}

export interface ReferenceFileItem {
  id: string;
  pluginId: string;
  name: string;
  filename: string;
  ext: string;
  size: number;
  sizeBytes: number;
  source?: 'uploaded' | 'linked' | 'web';
  sourceUrl?: string;
  sourceKind?: 'webpage' | 'llms-txt' | 'github';
  enabled?: boolean;
  localPath?: string;
  linkId?: string;
  modifiedAt?: string;
  uploadedAt: string;
}

export interface ImportUrlReferenceResponse {
  file: ReferenceFileItem;
  files: ReferenceFileItem[];
  links: LinkedReferenceItem[];
}

export interface CompactChatResponse {
  ok: boolean;
  messages: ChatMessage[];
  beforeTokens: number;
  afterTokens: number;
  compactedCount: number;
}

export interface ChatSessionsListResponse {
  activeSessionId: string | null;
  sessions: ChatSessionSummary[];
}

export interface ChatSessionMutationResponse {
  session?: ChatSessionSummary | null;
  activeSessionId?: string | null;
  sessions: ChatSessionSummary[];
  messages: ChatMessage[];
}

export interface ClearChatHistoryResponse {
  ok: boolean;
  sessions?: ChatSessionSummary[];
}

export interface ToggleReferenceResponse {
  files: ReferenceFileItem[];
  links: LinkedReferenceItem[];
}

export interface ReindexLibraryResponse {
  ok: boolean;
  chunkCount?: number;
  sourceCount?: number;
  backend?: string;
  totalChunks?: number;
  indexedSources?: number;
  engine?: string;
}

export type ReferenceFileMeta = ReferenceFileItem;

export interface PluginReferencesResponse {
  files: ReferenceFileItem[];
  links: LinkedReferenceItem[];
}

export interface LinkReferenceResponse {
  link: LinkedReferenceItem;
  files: ReferenceFileItem[];
  links: LinkedReferenceItem[];
}

export interface UnlinkReferenceResponse {
  ok: boolean;
  files: ReferenceFileItem[];
  links: LinkedReferenceItem[];
}

export interface SeedDemoResponse {
  ok: boolean;
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
}

export interface TranscribeMediaRequest {
  audioBase64?: string;
  mimeType?: string;
  timestampOffsetSec?: number;
  pluginId?: string;
  refName?: string;
}

export interface TranscribeMediaResponse {
  ok: boolean;
  text: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
  error?: string;
}

export interface CustomToolsListResponse {
  tools: CustomToolDefinition[];
  proposals: PendingToolProposal[];
}

export interface ApproveCustomToolResponse {
  tool: CustomToolDefinition;
  runResult?: Record<string, unknown>;
}

export interface GenerateRemoteTokenResponse {
  token: string;
  settings?: PublicSettings;
}

export interface VerifyRemoteTokenResponse {
  ok: boolean;
  error?: string;
}

export interface CreateMcpServerInput {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface McpServersListResponse {
  servers: PublicMcpServerConfig[];
  statuses: McpServerStatus[];
}

export interface McpServerMutationResponse {
  server: PublicMcpServerConfig;
  status?: McpServerStatus;
}

export interface ReportDiagnosticErrorInput {
  source?: 'frontend' | 'backend' | 'desktop';
  message: string;
  stack?: string;
}

export interface AgentStreamHandlers {
  onTrace?: (event: HarnessTraceEvent) => void;
  onBudget?: (budget: ContextBudgetSnapshot) => void;
  onReasoningDelta?: (delta: string) => void;
  onTextDelta?: (delta: string) => void;
  onStatePatch?: (patch: Record<string, unknown>) => void;
  onDone?: (payload: Record<string, unknown>) => void;
  onError?: (err: { message: string; raw?: unknown }) => void;
}

const API_BASE = '/api';

export const REMOTE_TOKEN_STORAGE_KEY = 'markloop-remote-token';
export const SERVER_URL_STORAGE_KEY = 'markloop-server-url';
export const AUTH_REQUIRED_EVENT = 'markloop:auth-required';
export const OUTBOX_CHANGED_EVENT = 'markloop:outbox-changed';

export function normalizeServerBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const cleanedPath = parsed.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return '';
  }
}

export function getStoredServerBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeServerBaseUrl(localStorage.getItem(SERVER_URL_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function setStoredServerBaseUrl(url: string | null): string {
  const normalized = url ? normalizeServerBaseUrl(url) : '';
  if (typeof window === 'undefined') return normalized;
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
  return normalized;
}

function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getStoredServerBaseUrl();
  return base ? `${base}${API_BASE}${normalizedPath}` : `${API_BASE}${normalizedPath}`;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('fetch failed') ||
      msg.includes('offline')
    );
  }
  return false;
}

function notifyOutboxChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED_EVENT));
}

export function getStoredRemoteToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(REMOTE_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredRemoteToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      localStorage.setItem(REMOTE_TOKEN_STORAGE_KEY, token.trim());
    } else {
      localStorage.removeItem(REMOTE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function withAuthHeaders(headers?: HeadersInit): Headers {
  const out = new Headers(headers);
  const token = getStoredRemoteToken();
  if (token && !out.has('X-MarkLoop-Token')) {
    out.set('X-MarkLoop-Token', token);
  }
  return out;
}

function notifyAuthRequired(message: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(AUTH_REQUIRED_EVENT, {
      detail: { message },
    }),
  );
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = withAuthHeaders(init?.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(buildApiUrl(path), {
    ...init,
    headers,
  });

  const text = await res.text();
  let parsed: unknown = null;
  let jsonParseFailed = false;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
      jsonParseFailed = true;
    }
  }

  if (res.status === 401) {
    const authFlag =
      typeof parsed === 'object' &&
      parsed !== null &&
      'authRequired' in parsed &&
      Boolean((parsed as { authRequired?: unknown }).authRequired);
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : tApi('api.authRequiredDefault');
    if (authFlag || path !== '/auth/verify') {
      notifyAuthRequired(errMsg);
    }
    throw new Error(errMsg);
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : tApi('api.requestFailed', { status: res.status });
    throw new Error(errMsg);
  }

  if (jsonParseFailed) {
    const trimmedLower = text.trimStart().toLowerCase();
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const looksHtml =
      trimmedLower.startsWith('<!doctype') ||
      trimmedLower.startsWith('<html') ||
      contentType.includes('text/html');
    throw new Error(
      looksHtml ? tApi('api.htmlFallbackError') : tApi('api.invalidJsonError'),
    );
  }

  return parsed as T;
}

function unwrapArray<T>(data: unknown, keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    for (const key of keys) {
      const val = (data as Record<string, unknown>)[key];
      if (Array.isArray(val)) return val as T[];
    }
  }
  return [];
}

function unwrapObject<T>(data: unknown, key: string): T {
  if (data && typeof data === 'object' && key in data) {
    const val = (data as Record<string, unknown>)[key];
    if (val && typeof val === 'object') return val as T;
  }
  return data as T;
}

export async function fetchPlugins(): Promise<KnowledgePluginWithCards[]> {
  const data = await requestJson<unknown>('/plugins');
  return unwrapArray<KnowledgePluginWithCards>(data, ['plugins', 'items']);
}

export async function createCard(
  pluginId: string,
  input: CreateCardInput,
): Promise<KnowledgeCard> {
  const data = await requestJson<unknown>(`/plugins/${encodeURIComponent(pluginId)}/cards`, {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      bentoSpan: input.bentoSpan ?? 'square',
      estimatedMinutes: input.estimatedMinutes ?? 5,
    }),
  });
  return unwrapObject<KnowledgeCard>(data, 'card');
}

export async function updateCard(
  pluginId: string,
  cardId: string,
  patch: Partial<KnowledgeCard>,
): Promise<KnowledgeCard> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return unwrapObject<KnowledgeCard>(data, 'card');
}

export async function reorderCards(
  pluginId: string,
  orderedIds: string[],
): Promise<KnowledgeCard[]> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/reorder`,
    {
      method: 'POST',
      body: JSON.stringify({
        orderedIds,
        orderedCardIds: orderedIds,
      }),
    },
  );
  return unwrapArray<KnowledgeCard>(data, ['cards', 'items']);
}

export async function reviewCard(
  pluginId: string,
  cardId: string,
  rating: 1 | 2 | 3 | 4,
): Promise<KnowledgeCard> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/review`,
    {
      method: 'POST',
      body: JSON.stringify({ rating }),
    },
  );
  return unwrapObject<KnowledgeCard>(data, 'card');
}

export async function deleteCard(
  pluginId: string,
  cardId: string,
): Promise<{ ok: boolean }> {
  const data = await requestJson<{ ok?: boolean } | null>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}`,
    { method: 'DELETE' },
  );
  return { ok: data?.ok !== false };
}

export async function listCardRevisions(
  pluginId: string,
  cardId: string,
): Promise<CardRevision[]> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/revisions`,
  );
  return unwrapArray<CardRevision>(data, ['revisions', 'items']);
}

export async function rollbackCardRevision(
  pluginId: string,
  cardId: string,
  revisionId: string,
): Promise<KnowledgeCard> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/revisions/${encodeURIComponent(revisionId)}/rollback`,
    { method: 'POST' },
  );
  return unwrapObject<KnowledgeCard>(data, 'card');
}

export async function fetchPlans(): Promise<StudyPlanItem[]> {
  const data = await requestJson<unknown>('/plans');
  return unwrapArray<StudyPlanItem>(data, ['plans', 'items']);
}

export async function createPlan(input: CreatePlanInput): Promise<StudyPlanItem> {
  const data = await requestJson<unknown>('/plans', {
    method: 'POST',
    body: JSON.stringify({
      text: input.text,
      done: false,
      estimatedMinutes: input.estimatedMinutes ?? 10,
      pluginId: input.pluginId,
      cardId: input.cardId,
      dueDate: input.dueDate,
    }),
  });
  return unwrapObject<StudyPlanItem>(data, 'plan');
}

export async function updatePlan(
  id: string,
  patch: Partial<StudyPlanItem>,
): Promise<StudyPlanItem> {
  const data = await requestJson<unknown>(`/plans/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return unwrapObject<StudyPlanItem>(data, 'plan');
}

export async function deletePlan(id: string): Promise<void> {
  await requestJson<unknown>(`/plans/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchStickies(): Promise<StickyNote[]> {
  const data = await requestJson<unknown>('/stickies');
  return unwrapArray<StickyNote>(data, ['stickies', 'items']);
}

export async function createSticky(input: CreateStickyInput): Promise<StickyNote> {
  const data = await requestJson<unknown>('/stickies', {
    method: 'POST',
    body: JSON.stringify({
      title: input.title,
      text: input.text,
      accent: input.accent ?? 'cream',
      pinned: input.pinned,
      pluginId: input.pluginId,
      cardId: input.cardId,
    }),
  });
  return unwrapObject<StickyNote>(data, 'sticky');
}

export async function updateSticky(
  id: string,
  patch: Partial<StickyNote>,
): Promise<StickyNote> {
  const data = await requestJson<unknown>(`/stickies/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return unwrapObject<StickyNote>(data, 'sticky');
}

export async function deleteSticky(id: string): Promise<void> {
  await requestJson<unknown>(`/stickies/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchChatHistory(cardId: string): Promise<ChatMessage[]> {
  const data = await requestJson<unknown>(`/chats/${encodeURIComponent(cardId)}`);
  return unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']);
}

export async function clearChatHistory(
  cardId: string,
  archive = true,
): Promise<ClearChatHistoryResponse> {
  const query = archive ? '?archive=1' : '';
  const data = await requestJson<{ ok?: boolean; sessions?: ChatSessionSummary[] } | null>(
    `/chats/${encodeURIComponent(cardId)}${query}`,
    { method: 'DELETE' },
  );
  return {
    ok: data?.ok !== false,
    sessions: Array.isArray(data?.sessions) ? data.sessions : undefined,
  };
}

export async function fetchChatSessions(
  scopeId: string,
): Promise<ChatSessionsListResponse> {
  const data = await requestJson<{
    activeSessionId?: string | null;
    sessions?: ChatSessionSummary[];
  }>(`/chats/${encodeURIComponent(scopeId)}/sessions`);
  return {
    activeSessionId:
      typeof data?.activeSessionId === 'string' ? data.activeSessionId : null,
    sessions: unwrapArray<ChatSessionSummary>(data, ['sessions', 'items']),
  };
}

export async function fetchPluginChatSessions(
  pluginId: string,
): Promise<PluginChatSessionsResponse> {
  const data = await requestJson<{
    pluginId?: string;
    pluginScopeId?: string;
    groups?: PluginChatSessionGroup[];
  }>(`/plugins/${encodeURIComponent(pluginId)}/chat-sessions`);
  return {
    pluginId: typeof data?.pluginId === 'string' ? data.pluginId : pluginId,
    pluginScopeId:
      typeof data?.pluginScopeId === 'string'
        ? data.pluginScopeId
        : `plugin-${pluginId}`,
    groups: unwrapArray<PluginChatSessionGroup>(data, ['groups', 'items']),
  };
}

export async function startNewChatSession(
  scopeId: string,
  title?: string,
): Promise<ChatSessionMutationResponse> {
  const body = title?.trim() ? { title: title.trim() } : {};
  const data = await requestJson<{
    session?: ChatSessionSummary | null;
    activeSessionId?: string | null;
    sessions?: ChatSessionSummary[];
    messages?: ChatMessage[];
  }>(`/chats/${encodeURIComponent(scopeId)}/sessions/new`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return {
    session: data?.session ?? null,
    activeSessionId:
      typeof data?.activeSessionId === 'string'
        ? data.activeSessionId
        : (data?.session?.id ?? null),
    sessions: unwrapArray<ChatSessionSummary>(data, ['sessions', 'items']),
    messages: unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']),
  };
}

export async function resumeChatSession(
  scopeId: string,
  sessionId: string,
): Promise<ChatSessionMutationResponse> {
  const data = await requestJson<{
    session?: ChatSessionSummary | null;
    activeSessionId?: string | null;
    sessions?: ChatSessionSummary[];
    messages?: ChatMessage[];
  }>(
    `/chats/${encodeURIComponent(scopeId)}/sessions/${encodeURIComponent(sessionId)}/resume`,
    { method: 'POST' },
  );
  return {
    session: data?.session ?? null,
    activeSessionId:
      typeof data?.activeSessionId === 'string'
        ? data.activeSessionId
        : (data?.session?.id ?? sessionId),
    sessions: unwrapArray<ChatSessionSummary>(data, ['sessions', 'items']),
    messages: unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']),
  };
}

export async function renameChatSession(
  scopeId: string,
  sessionId: string,
  title: string,
): Promise<ChatSessionSummary> {
  const data = await requestJson<unknown>(
    `/chats/${encodeURIComponent(scopeId)}/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    },
  );
  return unwrapObject<ChatSessionSummary>(data, 'session');
}

export async function deleteChatSession(
  scopeId: string,
  sessionId: string,
): Promise<ChatSessionMutationResponse> {
  const data = await requestJson<{
    activeSessionId?: string | null;
    sessions?: ChatSessionSummary[];
    messages?: ChatMessage[];
  }>(
    `/chats/${encodeURIComponent(scopeId)}/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  );
  return {
    activeSessionId:
      typeof data?.activeSessionId === 'string' ? data.activeSessionId : null,
    sessions: unwrapArray<ChatSessionSummary>(data, ['sessions', 'items']),
    messages: unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']),
  };
}

export async function rewindCardChat(
  cardId: string,
  keepCount: number,
): Promise<ChatMessage[]> {
  const safeKeep = Math.max(0, Math.floor(keepCount));
  const data = await requestJson<unknown>(`/chats/${encodeURIComponent(cardId)}/rewind`, {
    method: 'POST',
    body: JSON.stringify({ keepCount: safeKeep }),
  });
  return unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']);
}

export async function compactCardChat(
  pluginId: string,
  cardId: string,
  locale?: AppLocale,
): Promise<CompactChatResponse> {
  const data = await requestJson<{
    ok?: boolean;
    messages?: ChatMessage[];
    beforeTokens?: number;
    afterTokens?: number;
    compactedCount?: number;
  }>(`/chats/${encodeURIComponent(cardId)}/compact`, {
    method: 'POST',
    body: JSON.stringify({
      pluginId,
      ...(locale ? { locale } : {}),
    }),
  });
  return {
    ok: data?.ok !== false,
    messages: unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']),
    beforeTokens: typeof data?.beforeTokens === 'number' ? data.beforeTokens : 0,
    afterTokens: typeof data?.afterTokens === 'number' ? data.afterTokens : 0,
    compactedCount: typeof data?.compactedCount === 'number' ? data.compactedCount : 0,
  };
}

export async function fetchSettings(): Promise<PublicSettings> {
  const data = await requestJson<unknown>('/settings');
  const resolved = unwrapObject<PublicSettings>(data, 'settings');
  if (
    !resolved ||
    typeof resolved !== 'object' ||
    !('primary' in resolved) ||
    !resolved.primary ||
    typeof resolved.primary !== 'object'
  ) {
    throw new Error(tApi('api.invalidSettingsError'));
  }
  return resolved;
}

export async function saveSettings(patch: Record<string, unknown>): Promise<PublicSettings> {
  const data = await requestJson<unknown>('/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  return unwrapObject<PublicSettings>(data, 'settings');
}

export async function fetchLearnerMemory(): Promise<LearnerMemoryDoc> {
  const data = await requestJson<{
    content?: unknown;
    updatedAt?: unknown;
    memory?: { content?: unknown; updatedAt?: unknown };
  }>('/memory');
  const target =
    data && typeof data === 'object' && data.memory && typeof data.memory === 'object'
      ? data.memory
      : data;
  return {
    content: typeof target?.content === 'string' ? target.content : '',
    updatedAt: typeof target?.updatedAt === 'string' ? target.updatedAt : null,
  };
}

export async function saveLearnerMemory(content: string): Promise<LearnerMemoryDoc> {
  const data = await requestJson<{
    content?: unknown;
    updatedAt?: unknown;
    memory?: { content?: unknown; updatedAt?: unknown };
  }>('/memory', {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
  const target =
    data && typeof data === 'object' && data.memory && typeof data.memory === 'object'
      ? data.memory
      : data;
  return {
    content: typeof target?.content === 'string' ? target.content : content,
    updatedAt: typeof target?.updatedAt === 'string' ? target.updatedAt : null,
  };
}

export async function fetchBatchJobs(pluginId?: string): Promise<BatchJobRecord[]> {
  const query = pluginId ? `?pluginId=${encodeURIComponent(pluginId)}` : '';
  const data = await requestJson<{ jobs?: BatchJobRecord[] }>(`/jobs${query}`);
  return unwrapArray<BatchJobRecord>(data, ['jobs', 'items']);
}

export async function cancelBatchJob(jobId: string): Promise<BatchJobRecord> {
  const data = await requestJson<{ ok?: boolean; job?: BatchJobRecord }>(
    `/jobs/${encodeURIComponent(jobId)}/cancel`,
    { method: 'POST' },
  );
  return unwrapObject<BatchJobRecord>(data, 'job');
}

export async function testSettings(
  role: 'primary' | 'reasoner' | 'vision' = 'primary',
): Promise<TestSettingsResult> {
  return requestJson<TestSettingsResult>('/settings/test', {
    method: 'POST',
    body: JSON.stringify({ role }),
  });
}

export async function fetchAvailableModels(
  role: 'primary' | 'reasoner' | 'vision' = 'primary',
): Promise<AvailableModelsResponse> {
  const data = await requestJson<AvailableModelsResponse>(
    `/settings/models?role=${encodeURIComponent(role)}`,
  );
  return {
    ok: Boolean(data?.ok),
    models: Array.isArray(data?.models) ? data.models : [],
    modelDetails: Array.isArray(data?.modelDetails) ? data.modelDetails : undefined,
    activeCapability: data?.activeCapability,
    baseUrl: data?.baseUrl,
    error: data?.error,
  };
}

export const fetchModels = fetchAvailableModels;

function normalizeReferenceFile(
  raw: Record<string, unknown>,
  pluginId: string,
): ReferenceFileItem {
  const name =
    typeof raw.name === 'string' && raw.name
      ? raw.name
      : typeof raw.filename === 'string'
        ? raw.filename
        : 'reference';
  const filename =
    typeof raw.filename === 'string' && raw.filename ? raw.filename : name;
  const size =
    typeof raw.size === 'number'
      ? raw.size
      : typeof raw.sizeBytes === 'number'
        ? raw.sizeBytes
        : 0;
  const sizeBytes = typeof raw.sizeBytes === 'number' ? raw.sizeBytes : size;
  const ext =
    typeof raw.ext === 'string'
      ? raw.ext
      : name.includes('.')
        ? `.${name.split('.').pop()?.toLowerCase() ?? ''}`
        : '';
  const source: 'uploaded' | 'linked' | 'web' | undefined =
    raw.source === 'linked'
      ? 'linked'
      : raw.source === 'web'
        ? 'web'
        : raw.source === 'uploaded'
          ? 'uploaded'
          : undefined;
  const sourceKind: 'webpage' | 'llms-txt' | 'github' | undefined =
    raw.sourceKind === 'webpage' ||
    raw.sourceKind === 'llms-txt' ||
    raw.sourceKind === 'github'
      ? raw.sourceKind
      : undefined;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const modifiedAt =
    typeof raw.modifiedAt === 'string'
      ? raw.modifiedAt
      : typeof raw.uploadedAt === 'string'
        ? raw.uploadedAt
        : undefined;
  const uploadedAt =
    typeof raw.uploadedAt === 'string'
      ? raw.uploadedAt
      : (modifiedAt ?? '');
  const id =
    typeof raw.id === 'string' && raw.id
      ? raw.id
      : `${source ?? 'ref'}:${typeof raw.linkId === 'string' ? raw.linkId : ''}:${name}`;

  return {
    id,
    pluginId: typeof raw.pluginId === 'string' ? raw.pluginId : pluginId,
    name,
    filename,
    ext,
    size,
    sizeBytes,
    source,
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
    sourceKind,
    enabled,
    localPath: typeof raw.localPath === 'string' ? raw.localPath : undefined,
    linkId: typeof raw.linkId === 'string' ? raw.linkId : undefined,
    modifiedAt,
    uploadedAt,
  };
}

function normalizeReferencesList(raw: unknown, pluginId: string): ReferenceFileItem[] {
  const arr = unwrapArray<Record<string, unknown>>(raw, ['files', 'references', 'items']);
  return arr.map((item) => normalizeReferenceFile(item, pluginId));
}

export async function listPluginReferences(
  pluginId: string,
): Promise<PluginReferencesResponse> {
  const data = await requestJson<unknown>(
    `/plugins/${encodeURIComponent(pluginId)}/references`,
  );
  const files = normalizeReferencesList(data, pluginId);
  const links =
    data && typeof data === 'object' && Array.isArray((data as { links?: unknown }).links)
      ? ((data as { links: LinkedReferenceItem[] }).links)
      : [];
  return { files, links };
}

export async function linkPluginReference(
  pluginId: string,
  localPath: string,
): Promise<LinkReferenceResponse> {
  const data = await requestJson<{
    link: LinkedReferenceItem;
    files?: Record<string, unknown>[];
    links?: LinkedReferenceItem[];
  }>(`/plugins/${encodeURIComponent(pluginId)}/references/link`, {
    method: 'POST',
    body: JSON.stringify({ localPath }),
  });
  return {
    link: data.link,
    files: Array.isArray(data.files)
      ? data.files.map((item) => normalizeReferenceFile(item, pluginId))
      : [],
    links: Array.isArray(data.links) ? data.links : data.link ? [data.link] : [],
  };
}

export async function unlinkPluginReference(
  pluginId: string,
  linkId: string,
): Promise<UnlinkReferenceResponse> {
  const data = await requestJson<{
    ok?: boolean;
    files?: Record<string, unknown>[];
    links?: LinkedReferenceItem[];
  }>(
    `/plugins/${encodeURIComponent(pluginId)}/references/link/${encodeURIComponent(linkId)}`,
    { method: 'DELETE' },
  );
  return {
    ok: data.ok !== false,
    files: Array.isArray(data.files)
      ? data.files.map((item) => normalizeReferenceFile(item, pluginId))
      : [],
    links: Array.isArray(data.links) ? data.links : [],
  };
}

export async function importPluginUrlReference(
  pluginId: string,
  payload: { url: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' },
): Promise<ImportUrlReferenceResponse> {
  const data = await requestJson<{
    file?: Record<string, unknown>;
    reference?: Record<string, unknown>;
    files?: Record<string, unknown>[];
    links?: LinkedReferenceItem[];
  }>(`/plugins/${encodeURIComponent(pluginId)}/references/url`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const rawFile = data.file ?? data.reference ?? {};
  return {
    file: normalizeReferenceFile(rawFile, pluginId),
    files: Array.isArray(data.files)
      ? data.files.map((item) => normalizeReferenceFile(item, pluginId))
      : [],
    links: Array.isArray(data.links) ? data.links : [],
  };
}

export async function togglePluginReference(
  pluginId: string,
  name: string,
  enabled: boolean,
): Promise<ToggleReferenceResponse> {
  const data = await requestJson<{
    files?: Record<string, unknown>[];
    links?: LinkedReferenceItem[];
  }>(`/plugins/${encodeURIComponent(pluginId)}/references/toggle`, {
    method: 'POST',
    body: JSON.stringify({ name, enabled }),
  });
  return {
    files: Array.isArray(data.files)
      ? data.files.map((item) => normalizeReferenceFile(item, pluginId))
      : [],
    links: Array.isArray(data.links) ? data.links : [],
  };
}

export async function reindexPluginLibrary(
  pluginId: string,
): Promise<ReindexLibraryResponse> {
  const data = await requestJson<Partial<ReindexLibraryResponse>>(
    `/plugins/${encodeURIComponent(pluginId)}/references/reindex`,
    { method: 'POST' },
  );
  const chunkCount = data?.chunkCount ?? data?.totalChunks;
  const sourceCount = data?.sourceCount ?? data?.indexedSources;
  const backend = data?.backend ?? data?.engine;
  return {
    ok: data?.ok !== false,
    chunkCount,
    sourceCount,
    backend,
    totalChunks: chunkCount,
    indexedSources: sourceCount,
    engine: backend,
  };
}

export async function listReferenceFiles(pluginId: string): Promise<ReferenceFileItem[]> {
  const res = await listPluginReferences(pluginId);
  return res.files;
}

export function getReferenceRawUrl(pluginId: string, refName: string): string {
  const base = buildApiUrl(
    `/plugins/${encodeURIComponent(pluginId)}/references/raw?name=${encodeURIComponent(refName)}`,
  );
  const token = getStoredRemoteToken();
  return token ? `${base}&token=${encodeURIComponent(token)}` : base;
}

export async function fetchAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc> {
  try {
    const data = await requestJson<Partial<InkAnnotationDoc>>(
      `/annotations/${encodeURIComponent(targetKey)}`,
    );
    const doc: InkAnnotationDoc = {
      targetKey: typeof data?.targetKey === 'string' ? data.targetKey : targetKey,
      strokes: Array.isArray(data?.strokes) ? data.strokes : [],
      updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : '',
    };
    void saveOfflineAnnotation(doc);
    return doc;
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      const cached = await loadOfflineAnnotation(targetKey);
      if (cached) return cached;
      return { targetKey, strokes: [], updatedAt: '' };
    }
    throw err;
  }
}

export async function saveAnnotationDoc(
  targetKey: string,
  strokes: InkStroke[],
): Promise<InkAnnotationDoc> {
  const localDoc: InkAnnotationDoc = {
    targetKey,
    strokes,
    updatedAt: new Date().toISOString(),
  };
  void saveOfflineAnnotation(localDoc);

  try {
    const data = await requestJson<Partial<InkAnnotationDoc>>(
      `/annotations/${encodeURIComponent(targetKey)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ strokes }),
      },
    );
    const saved: InkAnnotationDoc = {
      targetKey: typeof data?.targetKey === 'string' ? data.targetKey : targetKey,
      strokes: Array.isArray(data?.strokes) ? data.strokes : strokes,
      updatedAt:
        typeof data?.updatedAt === 'string' ? data.updatedAt : localDoc.updatedAt,
    };
    void saveOfflineAnnotation(saved);
    return saved;
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      await enqueueOutboxItem({
        key: `annotation:${targetKey}`,
        kind: 'annotation_upsert',
        doc: localDoc,
        updatedAt: localDoc.updatedAt,
      });
      notifyOutboxChanged();
      return localDoc;
    }
    throw err;
  }
}

export async function deleteAnnotationDoc(targetKey: string): Promise<void> {
  void deleteOfflineAnnotation(targetKey);
  try {
    await requestJson<unknown>(`/annotations/${encodeURIComponent(targetKey)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      const emptyDoc: InkAnnotationDoc = {
        targetKey,
        strokes: [],
        updatedAt: new Date().toISOString(),
      };
      await enqueueOutboxItem({
        key: `annotation:${targetKey}`,
        kind: 'annotation_upsert',
        doc: emptyDoc,
        updatedAt: emptyDoc.updatedAt,
      });
      notifyOutboxChanged();
      return;
    }
    throw err;
  }
}

export async function fetchSyncSnapshot(): Promise<SyncSnapshotResponse> {
  return requestJson<SyncSnapshotResponse>('/sync/snapshot');
}

export async function fetchSyncChanges(sinceRev: number): Promise<SyncChangesResponse> {
  const safeRev = Math.max(0, Math.floor(Number.isFinite(sinceRev) ? sinceRev : 0));
  return requestJson<SyncChangesResponse>(
    `/sync/changes?sinceRev=${encodeURIComponent(String(safeRev))}`,
  );
}

export async function pushSyncChanges(req: SyncPushRequest): Promise<SyncPushResponse> {
  return requestJson<SyncPushResponse>('/sync/push', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function uploadReferenceFile(
  pluginId: string,
  file: File,
): Promise<ReferenceFileItem> {
  const form = new FormData();
  form.append('file', file);

  const res = await fetch(
    buildApiUrl(`/plugins/${encodeURIComponent(pluginId)}/references`),
    {
      method: 'POST',
      headers: withAuthHeaders(),
      body: form,
    },
  );

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (res.status === 401) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : tApi('api.authRequiredDefault');
    notifyAuthRequired(errMsg);
    throw new Error(errMsg);
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : tApi('api.uploadReferenceFailed', { status: res.status });
    throw new Error(errMsg);
  }

  let item: Record<string, unknown> = {};
  if (parsed && typeof parsed === 'object') {
    if ('reference' in parsed && typeof (parsed as { reference?: unknown }).reference === 'object') {
      item = (parsed as { reference: Record<string, unknown> }).reference;
    } else if ('file' in parsed && typeof (parsed as { file?: unknown }).file === 'object') {
      item = (parsed as { file: Record<string, unknown> }).file;
    } else {
      item = parsed as Record<string, unknown>;
    }
  }
  return normalizeReferenceFile(item, pluginId);
}

export async function fetchNetworkInfo(): Promise<NetworkInfoResponse> {
  return requestJson<NetworkInfoResponse>('/network');
}

export async function fetchSkills(
  locale?: AppLocale,
): Promise<LearningSkillDefinition[]> {
  const query = locale ? `?locale=${encodeURIComponent(locale)}` : '';
  const data = await requestJson<unknown>(`/skills${query}`);
  return unwrapArray<LearningSkillDefinition>(data, ['skills', 'items']);
}

export async function seedDemoWorkspace(
  locale?: AppLocale,
): Promise<SeedDemoResponse> {
  const data = await requestJson<Partial<SeedDemoResponse>>('/vault/seed-demo', {
    method: 'POST',
    body: JSON.stringify(locale ? { locale } : {}),
  });
  return {
    ok: data?.ok !== false,
    plugins: Array.isArray(data?.plugins) ? data.plugins : [],
    plans: Array.isArray(data?.plans) ? data.plans : [],
    stickies: Array.isArray(data?.stickies) ? data.stickies : [],
  };
}

export async function transcribeMedia(
  payload: TranscribeMediaRequest,
): Promise<TranscribeMediaResponse> {
  const data = await requestJson<Partial<TranscribeMediaResponse>>('/media/transcribe', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return {
    ok: Boolean(data?.ok),
    text: typeof data?.text === 'string' ? data.text : '',
    segments: Array.isArray(data?.segments) ? data.segments : [],
    error: typeof data?.error === 'string' ? data.error : undefined,
  };
}

export async function listCustomTools(): Promise<CustomToolsListResponse> {
  const data = await requestJson<Partial<CustomToolsListResponse>>('/tools/custom');
  return {
    tools: Array.isArray(data?.tools) ? data.tools : [],
    proposals: Array.isArray(data?.proposals) ? data.proposals : [],
  };
}

export async function approveCustomToolProposal(
  proposalId: string,
  opts?: { runSample?: boolean; scriptCode?: string },
): Promise<ApproveCustomToolResponse> {
  const data = await requestJson<ApproveCustomToolResponse>(
    `/tools/custom/proposals/${encodeURIComponent(proposalId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify(opts ?? { runSample: true }),
    },
  );
  return data;
}

export async function rejectCustomToolProposal(
  proposalId: string,
): Promise<{ ok: boolean }> {
  const data = await requestJson<{ ok?: boolean }>(
    `/tools/custom/proposals/${encodeURIComponent(proposalId)}/reject`,
    { method: 'POST' },
  );
  return { ok: data?.ok !== false };
}

export async function updateCustomTool(
  id: string,
  patch: Partial<
    Pick<
      CustomToolDefinition,
      'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
    >
  >,
): Promise<CustomToolDefinition> {
  const data = await requestJson<unknown>(`/tools/custom/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return unwrapObject<CustomToolDefinition>(data, 'tool');
}

export async function deleteCustomTool(id: string): Promise<{ ok: boolean }> {
  const data = await requestJson<{ ok?: boolean } | null>(
    `/tools/custom/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  return { ok: data?.ok !== false };
}

export async function fetchPreferences(): Promise<UIPreferences> {
  const data = await requestJson<unknown>('/preferences');
  return unwrapObject<UIPreferences>(data, 'preferences');
}

export async function savePreferences(
  patch: Partial<UIPreferences>,
): Promise<UIPreferences> {
  const data = await requestJson<unknown>('/preferences', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  return unwrapObject<UIPreferences>(data, 'preferences');
}

export async function resetPreferences(): Promise<UIPreferences> {
  const data = await requestJson<unknown>('/preferences/reset', {
    method: 'POST',
  });
  return unwrapObject<UIPreferences>(data, 'preferences');
}

function normalizeMcpStatuses(raw: unknown): McpServerStatus[] {
  if (Array.isArray(raw)) return raw as McpServerStatus[];
  if (raw && typeof raw === 'object') {
    return Object.values(raw as Record<string, McpServerStatus>).filter(
      (item): item is McpServerStatus => Boolean(item && typeof item === 'object'),
    );
  }
  return [];
}

export async function listMcpServers(): Promise<McpServersListResponse> {
  const data = await requestJson<unknown>('/mcp/servers');
  const servers = unwrapArray<PublicMcpServerConfig>(data, ['servers', 'items']);
  const statuses =
    data && typeof data === 'object' && 'statuses' in data
      ? normalizeMcpStatuses((data as { statuses?: unknown }).statuses)
      : [];
  return { servers, statuses };
}

export async function createMcpServer(
  input: CreateMcpServerInput,
): Promise<McpServerMutationResponse> {
  const data = await requestJson<unknown>('/mcp/servers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const server = unwrapObject<PublicMcpServerConfig>(data, 'server');
  const status =
    data &&
    typeof data === 'object' &&
    'status' in data &&
    (data as { status?: unknown }).status &&
    typeof (data as { status?: unknown }).status === 'object'
      ? ((data as { status: McpServerStatus }).status)
      : undefined;
  return { server, status };
}

export async function updateMcpServer(
  id: string,
  patch: Partial<CreateMcpServerInput>,
): Promise<McpServerMutationResponse> {
  const data = await requestJson<unknown>(`/mcp/servers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  const server = unwrapObject<PublicMcpServerConfig>(data, 'server');
  const status =
    data &&
    typeof data === 'object' &&
    'status' in data &&
    (data as { status?: unknown }).status &&
    typeof (data as { status?: unknown }).status === 'object'
      ? ((data as { status: McpServerStatus }).status)
      : undefined;
  return { server, status };
}

export async function deleteMcpServer(id: string): Promise<{ ok: boolean }> {
  const data = await requestJson<{ ok?: boolean } | null>(
    `/mcp/servers/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  return { ok: data?.ok !== false };
}

export async function refreshMcpServer(id: string): Promise<McpServerStatus> {
  const data = await requestJson<unknown>(
    `/mcp/servers/${encodeURIComponent(id)}/refresh`,
    { method: 'POST' },
  );
  return unwrapObject<McpServerStatus>(data, 'status');
}

export async function reportDiagnosticError(
  entry: ReportDiagnosticErrorInput,
): Promise<{ ok: boolean; entry?: DiagnosticErrorEntry }> {
  try {
    const headers = withAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(buildApiUrl('/diagnostics/error'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        source: entry.source ?? 'frontend',
        message: entry.message.slice(0, 500),
        stack: entry.stack ? entry.stack.slice(0, 1500) : undefined,
      }),
    });
    if (!res.ok) return { ok: false };
    const text = await res.text();
    if (!text) return { ok: true };
    try {
      const parsed = JSON.parse(text) as { ok?: boolean; entry?: DiagnosticErrorEntry };
      return { ok: parsed.ok !== false, entry: parsed.entry };
    } catch {
      return { ok: true };
    }
  } catch {
    return { ok: false };
  }
}

export async function fetchDiagnosticsBundle(): Promise<DiagnosticsBundle> {
  const data = await requestJson<unknown>('/diagnostics/bundle');
  return unwrapObject<DiagnosticsBundle>(data, 'bundle');
}

export async function generateRemoteToken(): Promise<GenerateRemoteTokenResponse> {
  const data = await requestJson<{
    token?: string;
    accessToken?: string;
    settings?: PublicSettings;
  }>('/settings/remote-token/generate', {
    method: 'POST',
  });
  return {
    token: data.token ?? data.accessToken ?? '',
    settings: data.settings,
  };
}

export async function verifyRemoteToken(token: string): Promise<VerifyRemoteTokenResponse> {
  try {
    const res = await fetch(buildApiUrl('/auth/verify'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MarkLoop-Token': token,
      },
      body: JSON.stringify({ token }),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    if (res.ok && parsed.ok !== false) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        typeof parsed.error === 'string'
          ? parsed.error
          : tApi('api.authVerifyFailed', { status: res.status }),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : tApi('api.authVerifyNetworkError'),
    };
  }
}

export async function forgePlugin(req: ForgePluginRequest): Promise<ForgePluginResponse> {
  const payload: ForgePluginRequest = {
    topic: req.topic,
    goal: req.goal,
    dailyMinutes: req.dailyMinutes,
    icon: req.icon,
    localPaths: req.localPaths && req.localPaths.length > 0 ? req.localPaths : undefined,
    uploadedFiles:
      req.uploadedFiles && req.uploadedFiles.length > 0 ? req.uploadedFiles : undefined,
    webUrls: req.webUrls && req.webUrls.length > 0 ? req.webUrls : undefined,
    mode: req.mode,
    locale: req.locale,
  };
  const data = await requestJson<unknown>('/agent/forge-plugin', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (data && typeof data === 'object' && 'plugin' in data) {
    return data as ForgePluginResponse;
  }
  return { plugin: data as KnowledgePluginWithCards };
}

export async function extractCardsFromReferences(
  pluginId: string,
  payload: ExtractCardsRequest,
): Promise<ExtractCardsResponse> {
  const data = await requestJson<Partial<ExtractCardsResponse>>(
    `/plugins/${encodeURIComponent(pluginId)}/extract-cards`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return {
    cards: Array.isArray(data?.cards) ? data.cards : [],
    plans: Array.isArray(data?.plans) ? data.plans : [],
    extractedFrom: Array.isArray(data?.extractedFrom) ? data.extractedFrom : [],
    offlineMode: Boolean(data?.offlineMode),
  };
}

export async function chunkVideoNotes(req: {
  pluginId: string;
  cardId: string;
  transcriptText: string;
  chunkMinutes?: number;
}): Promise<ChunkVideoNotesResponse> {
  return requestJson<ChunkVideoNotesResponse>('/video/chunk-notes', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

function dispatchSseBlock(rawBlock: string, handlers: AgentStreamHandlers): void {
  const lines = rawBlock.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }

  if (dataLines.length === 0) return;

  const dataStr = dataLines.join('\n');
  let parsed: unknown = dataStr;
  try {
    parsed = JSON.parse(dataStr);
  } catch {
    parsed = dataStr;
  }

  switch (eventName) {
    case 'trace':
      handlers.onTrace?.(parsed as HarnessTraceEvent);
      break;
    case 'budget':
      handlers.onBudget?.(parsed as ContextBudgetSnapshot);
      break;
    case 'reasoning_delta': {
      let delta = '';
      if (typeof parsed === 'string') {
        delta = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.delta === 'string') delta = obj.delta;
        else if (typeof obj.text === 'string') delta = obj.text;
        else if (typeof obj.content === 'string') delta = obj.content;
      }
      if (delta) handlers.onReasoningDelta?.(delta);
      break;
    }
    case 'text_delta': {
      let delta = '';
      if (typeof parsed === 'string') {
        delta = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.delta === 'string') delta = obj.delta;
        else if (typeof obj.text === 'string') delta = obj.text;
        else if (typeof obj.content === 'string') delta = obj.content;
      }
      if (delta) handlers.onTextDelta?.(delta);
      break;
    }
    case 'state_patch':
      handlers.onStatePatch?.(
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      );
      break;
    case 'done':
      handlers.onDone?.(
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      );
      break;
    case 'error': {
      const message =
        typeof parsed === 'string'
          ? parsed
          : parsed && typeof parsed === 'object' && 'message' in parsed
            ? String((parsed as { message: unknown }).message)
            : parsed && typeof parsed === 'object' && 'error' in parsed
              ? String((parsed as { error: unknown }).error)
              : tApi('api.agentErrorDefault');
      handlers.onError?.({ message, raw: parsed });
      break;
    }
    case 'ping':
      break;
    default:
      break;
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

async function streamSseEndpoint(
  path: string,
  body: unknown,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;

  let res: Response;
  try {
    const headers = withAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    });
    res = await fetch(buildApiUrl(path), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    throw err;
  }

  if (signal?.aborted) return;

  if (res.status === 401) {
    const errText = await res.text().catch(() => '');
    let message = tApi('api.authRequiredDefault');
    if (errText) {
      try {
        const parsed = JSON.parse(errText) as { error?: string; message?: string };
        message = parsed.error ?? parsed.message ?? message;
      } catch {
        message = errText;
      }
    }
    notifyAuthRequired(message);
    handlers.onError?.({ message });
    return;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let message = tApi('api.agentRequestFailed', { status: res.status });
    if (errText) {
      try {
        const parsed = JSON.parse(errText) as { error?: string; message?: string };
        message = parsed.error ?? parsed.message ?? message;
      } catch {
        message = errText;
      }
    }
    handlers.onError?.({ message });
    return;
  }

  if (!res.body) {
    handlers.onError?.({ message: tApi('api.streamBodyEmpty') });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done || signal?.aborted) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundaryIdx = buffer.indexOf('\n\n');
      while (boundaryIdx !== -1) {
        const block = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        if (block.trim() && !signal?.aborted) {
          dispatchSseBlock(block, handlers);
        }
        boundaryIdx = buffer.indexOf('\n\n');
      }
    }

    if (!signal?.aborted) {
      buffer += decoder.decode().replace(/\r\n/g, '\n');
      if (buffer.trim()) {
        dispatchSseBlock(buffer, handlers);
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

export async function streamAgentChat(
  req: AgentChatRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  return streamSseEndpoint('/agent/chat', req, handlers, signal);
}

export async function streamOSCommand(
  req: OSCommandRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  return streamSseEndpoint('/agent/os-command', req, handlers, signal);
}
