import type {
  AgentChatRequest,
  AppLocale,
  BatchJobRecord,
  CardRevision,
  ChatMessage,
  ChatSessionSummary,
  CodeSandboxRunRequest,
  CodeSandboxRunResult,
  CustomToolDefinition,
  CustomToolRunResult,
  DiagnosticErrorEntry,
  DiagnosticsBundle,
  ExtractCardsRequest,
  ExtractCardsResponse,
  ForgePluginRequest,
  InkAnnotationDoc,
  InkStroke,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearnerMemoryDoc,
  LearningSkillDefinition,
  McpServerStatus,
  NetworkInfoResponse,
  OSCommandRequest,
  PetChatRequest,
  PetChatResponse,
  PluginChatSessionGroup,
  PluginChatSessionsResponse,
  PublicMcpServerConfig,
  PublicSettings,
  RuntimeCapabilities,
  StickyNote,
  StudyPlanItem,
  SyncChangesResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncSnapshotResponse,
  UIPreferences,
} from '@learning-os/shared';
import {
  deleteAnnotation,
  enqueueLocalOutbox,
  getAnnotation,
  saveAnnotation,
} from '../storage/localDb';
import {
  buildApiUrl,
  getServerReferenceRawUrl,
  getServerVideoFrameUrl,
  isLikelyNetworkError,
  normalizeReferenceFile,
  normalizeReferencesList,
  notifyOutboxChanged,
  requestJson,
  requestMultipartJson,
  streamSseEndpoint,
  tApi,
  unwrapArray,
  unwrapObject,
  withAuthHeaders,
} from './serverTransport';
import type {
  AgentStreamHandlers,
  ApproveCustomToolResponse,
  AvailableModelsResponse,
  ChatSessionMutationResponse,
  ChatSessionsListResponse,
  ChunkVideoNotesResponse,
  ClearChatHistoryResponse,
  CompactChatResponse,
  CreateCardInput,
  CreateMcpServerInput,
  CreatePlanInput,
  CreateStickyInput,
  CustomToolsListResponse,
  DeleteReferenceResponse,
  ForgePluginResponse,
  GenerateRemoteTokenResponse,
  ImportUrlReferenceResponse,
  LinkedReferenceItem,
  LinkReferenceResponse,
  McpServerMutationResponse,
  McpServersListResponse,
  PluginReferencesResponse,
  ReferenceFileItem,
  ReindexLibraryResponse,
  ReportDiagnosticErrorInput,
  SeedDemoResponse,
  TestSettingsResult,
  ToggleReferenceResponse,
  TranscribeMediaRequest,
  TranscribeMediaResponse,
  UnlinkReferenceResponse,
  VerifyRemoteTokenResponse,
  VideoFrameNoteLike,
  WorkspaceDriver,
} from './types';

export const SERVER_CAPABILITIES: RuntimeCapabilities = {
  mode: 'server',
  canMountLocalDir: true,
  canRunPythonTools: true,
  canUseMcp: true,
  canSyncPeer: false,
  hasLocalImport: false,
  hasDirectByok: false,
};

function normalizeMcpStatuses(raw: unknown): McpServerStatus[] {
  if (Array.isArray(raw)) return raw as McpServerStatus[];
  if (raw && typeof raw === 'object') {
    return Object.values(raw as Record<string, McpServerStatus>).filter(
      (item): item is McpServerStatus => Boolean(item && typeof item === 'object'),
    );
  }
  return [];
}

export class ServerWorkspaceDriver implements WorkspaceDriver {
  readonly mode = 'server' as const;
  readonly capabilities: RuntimeCapabilities = SERVER_CAPABILITIES;

  // -------------------- Plugins & Cards --------------------

  async fetchPlugins(): Promise<KnowledgePluginWithCards[]> {
    const data = await requestJson<unknown>('/plugins');
    return unwrapArray<KnowledgePluginWithCards>(data, ['plugins', 'items']);
  }

  async deletePlugin(pluginId: string): Promise<{ ok: boolean }> {
    const res = await this.pushSyncChanges({
      deletions: [
        {
          kind: 'plugin',
          id: pluginId,
          deletedAt: new Date().toISOString(),
        },
      ],
    });
    return { ok: res.applied.deletions > 0 || res.serverRev >= 0 };
  }

  async createCard(pluginId: string, input: CreateCardInput): Promise<KnowledgeCard> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/cards`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          bentoSpan: input.bentoSpan ?? 'square',
          estimatedMinutes: input.estimatedMinutes ?? 5,
        }),
      },
    );
    return unwrapObject<KnowledgeCard>(data, 'card');
  }

  async updateCard(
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

  async reorderCards(pluginId: string, orderedIds: string[]): Promise<KnowledgeCard[]> {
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

  async reviewCard(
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

  async deleteCard(
    pluginId: string,
    cardId: string,
    opts?: { permanent?: boolean },
  ): Promise<{ ok: boolean }> {
    const query = opts?.permanent ? '?permanent=1' : '';
    const data = await requestJson<{ ok?: boolean } | null>(
      `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}${query}`,
      { method: 'DELETE' },
    );
    return { ok: data?.ok !== false };
  }

  async listTrashedCards(pluginId: string): Promise<KnowledgeCard[]> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/trash`,
    );
    return unwrapArray<KnowledgeCard>(data, ['cards', 'items']);
  }

  async trashCard(pluginId: string, cardId: string): Promise<KnowledgeCard> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/trash`,
      { method: 'POST' },
    );
    return unwrapObject<KnowledgeCard>(data, 'card');
  }

  async restoreCard(pluginId: string, cardId: string): Promise<KnowledgeCard> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/restore`,
      { method: 'POST' },
    );
    return unwrapObject<KnowledgeCard>(data, 'card');
  }

  async permanentlyDeleteCard(
    pluginId: string,
    cardId: string,
  ): Promise<{ ok: boolean }> {
    return this.deleteCard(pluginId, cardId, { permanent: true });
  }

  async emptyTrash(pluginId: string): Promise<{ ok: boolean; purged: number }> {
    const data = await requestJson<{ ok?: boolean; purged?: number } | null>(
      `/plugins/${encodeURIComponent(pluginId)}/trash`,
      { method: 'DELETE' },
    );
    return {
      ok: data?.ok !== false,
      purged: typeof data?.purged === 'number' ? data.purged : 0,
    };
  }

  async listCardRevisions(pluginId: string, cardId: string): Promise<CardRevision[]> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/revisions`,
    );
    return unwrapArray<CardRevision>(data, ['revisions', 'items']);
  }

  async rollbackCardRevision(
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

  // -------------------- Plans --------------------

  async fetchPlans(): Promise<StudyPlanItem[]> {
    const data = await requestJson<unknown>('/plans');
    return unwrapArray<StudyPlanItem>(data, ['plans', 'items']);
  }

  async createPlan(input: CreatePlanInput): Promise<StudyPlanItem> {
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

  async updatePlan(id: string, patch: Partial<StudyPlanItem>): Promise<StudyPlanItem> {
    const data = await requestJson<unknown>(`/plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<StudyPlanItem>(data, 'plan');
  }

  async deletePlan(id: string): Promise<void> {
    await requestJson<unknown>(`/plans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // -------------------- Stickies --------------------

  async fetchStickies(): Promise<StickyNote[]> {
    const data = await requestJson<unknown>('/stickies');
    return unwrapArray<StickyNote>(data, ['stickies', 'items']);
  }

  async createSticky(input: CreateStickyInput): Promise<StickyNote> {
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

  async updateSticky(id: string, patch: Partial<StickyNote>): Promise<StickyNote> {
    const data = await requestJson<unknown>(`/stickies/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<StickyNote>(data, 'sticky');
  }

  async deleteSticky(id: string): Promise<void> {
    await requestJson<unknown>(`/stickies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // -------------------- Chats & Multi-Session --------------------

  async fetchChatHistory(scopeId: string): Promise<ChatMessage[]> {
    const data = await requestJson<unknown>(`/chats/${encodeURIComponent(scopeId)}`);
    return unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']);
  }

  async clearChatHistory(
    scopeId: string,
    archive = true,
  ): Promise<ClearChatHistoryResponse> {
    const query = archive ? '?archive=1' : '';
    const data = await requestJson<{ ok?: boolean; sessions?: ChatSessionSummary[] } | null>(
      `/chats/${encodeURIComponent(scopeId)}${query}`,
      { method: 'DELETE' },
    );
    return {
      ok: data?.ok !== false,
      sessions: Array.isArray(data?.sessions) ? data.sessions : undefined,
    };
  }

  async fetchChatSessions(scopeId: string): Promise<ChatSessionsListResponse> {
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

  async fetchPluginChatSessions(pluginId: string): Promise<PluginChatSessionsResponse> {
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

  async startNewChatSession(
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

  async resumeChatSession(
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

  async renameChatSession(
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

  async deleteChatSession(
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

  async rewindCardChat(scopeId: string, keepCount: number): Promise<ChatMessage[]> {
    const safeKeep = Math.max(0, Math.floor(keepCount));
    const data = await requestJson<unknown>(
      `/chats/${encodeURIComponent(scopeId)}/rewind`,
      {
        method: 'POST',
        body: JSON.stringify({ keepCount: safeKeep }),
      },
    );
    return unwrapArray<ChatMessage>(data, ['messages', 'history', 'chats']);
  }

  async compactCardChat(
    pluginId: string,
    scopeId: string,
    locale?: AppLocale,
  ): Promise<CompactChatResponse> {
    const data = await requestJson<{
      ok?: boolean;
      messages?: ChatMessage[];
      beforeTokens?: number;
      afterTokens?: number;
      compactedCount?: number;
    }>(`/chats/${encodeURIComponent(scopeId)}/compact`, {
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
      compactedCount:
        typeof data?.compactedCount === 'number' ? data.compactedCount : 0,
    };
  }

  // -------------------- Settings, Models, Memory, Preferences, Skills --------------------

  async fetchSettings(): Promise<PublicSettings> {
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

  async saveSettings(patch: Record<string, unknown>): Promise<PublicSettings> {
    const data = await requestJson<unknown>('/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return unwrapObject<PublicSettings>(data, 'settings');
  }

  async testSettings(
    role: 'primary' | 'reasoner' | 'vision' = 'primary',
  ): Promise<TestSettingsResult> {
    return requestJson<TestSettingsResult>('/settings/test', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  }

  async fetchAvailableModels(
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

  async fetchLearnerMemory(): Promise<LearnerMemoryDoc> {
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

  async saveLearnerMemory(content: string): Promise<LearnerMemoryDoc> {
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

  async fetchPreferences(): Promise<UIPreferences> {
    const data = await requestJson<unknown>('/preferences');
    return unwrapObject<UIPreferences>(data, 'preferences');
  }

  async savePreferences(patch: Partial<UIPreferences>): Promise<UIPreferences> {
    const data = await requestJson<unknown>('/preferences', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return unwrapObject<UIPreferences>(data, 'preferences');
  }

  async resetPreferences(): Promise<UIPreferences> {
    const data = await requestJson<unknown>('/preferences/reset', {
      method: 'POST',
    });
    return unwrapObject<UIPreferences>(data, 'preferences');
  }

  async fetchSkills(locale?: AppLocale): Promise<LearningSkillDefinition[]> {
    const query = locale ? `?locale=${encodeURIComponent(locale)}` : '';
    const data = await requestJson<unknown>(`/skills${query}`);
    return unwrapArray<LearningSkillDefinition>(data, ['skills', 'items']);
  }

  // -------------------- References & Media Resolution --------------------

  async listPluginReferences(pluginId: string): Promise<PluginReferencesResponse> {
    const data = await requestJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/references`,
    );
    const files = normalizeReferencesList(data, pluginId);
    const links =
      data && typeof data === 'object' && Array.isArray((data as { links?: unknown }).links)
        ? (data as { links: LinkedReferenceItem[] }).links
        : [];
    return { files, links };
  }

  async uploadReferenceFile(pluginId: string, file: File): Promise<ReferenceFileItem> {
    const form = new FormData();
    form.append('file', file);

    const parsed = await requestMultipartJson<unknown>(
      `/plugins/${encodeURIComponent(pluginId)}/references`,
      form,
    );

    let item: Record<string, unknown> = {};
    if (parsed && typeof parsed === 'object') {
      if (
        'reference' in parsed &&
        typeof (parsed as { reference?: unknown }).reference === 'object' &&
        (parsed as { reference?: unknown }).reference !== null
      ) {
        item = (parsed as { reference: Record<string, unknown> }).reference;
      } else if (
        'file' in parsed &&
        typeof (parsed as { file?: unknown }).file === 'object' &&
        (parsed as { file?: unknown }).file !== null
      ) {
        item = (parsed as { file: Record<string, unknown> }).file;
      } else {
        item = parsed as Record<string, unknown>;
      }
    }
    return normalizeReferenceFile(item, pluginId);
  }

  async importPluginUrlReference(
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

  async togglePluginReference(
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

  async deletePluginReference(
    pluginId: string,
    name: string,
  ): Promise<DeleteReferenceResponse> {
    const res = await this.togglePluginReference(pluginId, name, false);
    return {
      ok: true,
      files: res.files,
      links: res.links,
    };
  }

  async linkPluginReference(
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

  async unlinkPluginReference(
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

  async reindexPluginLibrary(pluginId: string): Promise<ReindexLibraryResponse> {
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

  async resolveReferenceMediaUrl(pluginId: string, refName: string): Promise<string> {
    return getServerReferenceRawUrl(pluginId, refName);
  }

  async resolveVideoFrameUrl(
    pluginId: string,
    cardId: string,
    note: VideoFrameNoteLike,
  ): Promise<string | null> {
    if (note?.frameAssetId && note.frameAssetId.trim()) {
      return getServerVideoFrameUrl(pluginId, cardId, note.frameAssetId.trim());
    }
    if (note?.frameDataUrl && note.frameDataUrl.trim()) {
      return note.frameDataUrl;
    }
    return null;
  }

  // -------------------- Annotations (with offline cache/outbox fallback) --------------------

  async fetchAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc> {
    try {
      const data = await requestJson<Partial<InkAnnotationDoc>>(
        `/annotations/${encodeURIComponent(targetKey)}`,
      );
      const doc: InkAnnotationDoc = {
        targetKey: typeof data?.targetKey === 'string' ? data.targetKey : targetKey,
        strokes: Array.isArray(data?.strokes) ? data.strokes : [],
        updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : '',
      };
      void saveAnnotation(doc);
      return doc;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const cached = await getAnnotation(targetKey);
        if (cached) return cached;
        return { targetKey, strokes: [], updatedAt: '' };
      }
      throw err;
    }
  }

  async saveAnnotationDoc(
    targetKey: string,
    strokes: InkStroke[],
  ): Promise<InkAnnotationDoc> {
    const localDoc: InkAnnotationDoc = {
      targetKey,
      strokes,
      updatedAt: new Date().toISOString(),
    };
    void saveAnnotation(localDoc);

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
      void saveAnnotation(saved);
      return saved;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        await enqueueLocalOutbox({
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

  async deleteAnnotationDoc(targetKey: string): Promise<void> {
    void deleteAnnotation(targetKey);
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
        await enqueueLocalOutbox({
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

  // -------------------- Demo Seed & AI Harness --------------------

  async seedDemoWorkspace(locale?: AppLocale): Promise<SeedDemoResponse> {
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

  async forgePlugin(req: ForgePluginRequest): Promise<ForgePluginResponse> {
    const payload: ForgePluginRequest = {
      topic: req.topic,
      goal: req.goal,
      dailyMinutes: req.dailyMinutes,
      icon: req.icon,
      localPaths:
        req.localPaths && req.localPaths.length > 0 ? req.localPaths : undefined,
      uploadedFiles:
        req.uploadedFiles && req.uploadedFiles.length > 0
          ? req.uploadedFiles
          : undefined,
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

  async extractCardsFromReferences(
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

  async chunkVideoNotes(req: {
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

  async streamAgentChat(
    req: AgentChatRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    return streamSseEndpoint('/agent/chat', req, handlers, signal);
  }

  async streamOSCommand(
    req: OSCommandRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    return streamSseEndpoint('/agent/os-command', req, handlers, signal);
  }

  async petChat(payload: PetChatRequest): Promise<PetChatResponse> {
    try {
      const data = await requestJson<Partial<PetChatResponse>>('/pet/chat', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return {
        ok: Boolean(data?.ok),
        mode: data?.mode === 'ai' ? 'ai' : 'offline',
        reply: typeof data?.reply === 'string' ? data.reply : '',
        ...(data?.mood ? { mood: data.mood } : {}),
        ...(typeof data?.error === 'string' && data.error
          ? { error: data.error }
          : {}),
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'offline',
        reply: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // -------------------- Server-Only Operations --------------------

  async fetchBatchJobs(pluginId?: string): Promise<BatchJobRecord[]> {
    const query = pluginId ? `?pluginId=${encodeURIComponent(pluginId)}` : '';
    const data = await requestJson<{ jobs?: BatchJobRecord[] }>(`/jobs${query}`);
    return unwrapArray<BatchJobRecord>(data, ['jobs', 'items']);
  }

  async cancelBatchJob(jobId: string): Promise<BatchJobRecord> {
    const data = await requestJson<{ ok?: boolean; job?: BatchJobRecord }>(
      `/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' },
    );
    return unwrapObject<BatchJobRecord>(data, 'job');
  }

  async transcribeMedia(
    payload: TranscribeMediaRequest,
  ): Promise<TranscribeMediaResponse> {
    const data = await requestJson<Partial<TranscribeMediaResponse>>(
      '/media/transcribe',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return {
      ok: Boolean(data?.ok),
      text: typeof data?.text === 'string' ? data.text : '',
      segments: Array.isArray(data?.segments) ? data.segments : [],
      error: typeof data?.error === 'string' ? data.error : undefined,
    };
  }

  async listCustomTools(): Promise<CustomToolsListResponse> {
    const data = await requestJson<Partial<CustomToolsListResponse>>('/tools/custom');
    return {
      tools: Array.isArray(data?.tools) ? data.tools : [],
      proposals: Array.isArray(data?.proposals) ? data.proposals : [],
    };
  }

  async approveCustomToolProposal(
    proposalId: string,
    opts?: { runSample?: boolean; scriptCode?: string },
  ): Promise<ApproveCustomToolResponse> {
    return requestJson<ApproveCustomToolResponse>(
      `/tools/custom/proposals/${encodeURIComponent(proposalId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(opts ?? { runSample: true }),
      },
    );
  }

  async rejectCustomToolProposal(proposalId: string): Promise<{ ok: boolean }> {
    const data = await requestJson<{ ok?: boolean }>(
      `/tools/custom/proposals/${encodeURIComponent(proposalId)}/reject`,
      { method: 'POST' },
    );
    return { ok: data?.ok !== false };
  }

  async updateCustomTool(
    id: string,
    patch: Partial<
      Pick<
        CustomToolDefinition,
        'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
      >
    >,
  ): Promise<CustomToolDefinition> {
    const data = await requestJson<unknown>(
      `/tools/custom/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
    return unwrapObject<CustomToolDefinition>(data, 'tool');
  }

  async deleteCustomTool(id: string): Promise<{ ok: boolean }> {
    const data = await requestJson<{ ok?: boolean } | null>(
      `/tools/custom/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    return { ok: data?.ok !== false };
  }

  async runCodeSandbox(req: CodeSandboxRunRequest): Promise<CodeSandboxRunResult> {
    try {
      const headers = withAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(buildApiUrl('/sandbox/run'), {
        method: 'POST',
        headers,
        body: JSON.stringify(req),
      });
      const text = await res.text();
      let parsed: Partial<CodeSandboxRunResult> & { error?: string } = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Partial<CodeSandboxRunResult> & {
            error?: string;
          };
        } catch {
          parsed = {};
        }
      }
      if (!res.ok && parsed.ok === undefined) {
        return {
          ok: false,
          language: req.language,
          runtime: 'server',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error:
            typeof parsed.error === 'string' && parsed.error
              ? parsed.error
              : `Sandbox request failed (HTTP ${res.status})`,
        };
      }
      return {
        ok: Boolean(parsed.ok),
        language: parsed.language ?? req.language,
        runtime: typeof parsed.runtime === 'string' ? parsed.runtime : 'server',
        exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : null,
        timedOut: Boolean(parsed.timedOut),
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : 0,
        stdout: typeof parsed.stdout === 'string' ? parsed.stdout : '',
        stderr: typeof parsed.stderr === 'string' ? parsed.stderr : '',
        ...(typeof parsed.error === 'string' && parsed.error
          ? { error: parsed.error }
          : {}),
      };
    } catch (err) {
      return {
        ok: false,
        language: req.language,
        runtime: 'server',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async runCustomTool(
    nameOrId: string,
    args?: Record<string, unknown>,
  ): Promise<CustomToolRunResult> {
    try {
      const headers = withAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(
        buildApiUrl(`/custom-tools/${encodeURIComponent(nameOrId)}/run`),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ args: args ?? {} }),
        },
      );
      const text = await res.text();
      let parsed: Partial<CustomToolRunResult> & { error?: string } = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Partial<CustomToolRunResult> & {
            error?: string;
          };
        } catch {
          parsed = {};
        }
      }
      if (!res.ok && parsed.ok === undefined) {
        return {
          ok: false,
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error:
            typeof parsed.error === 'string' && parsed.error
              ? parsed.error
              : `Custom tool request failed (HTTP ${res.status})`,
        };
      }
      return {
        ok: Boolean(parsed.ok),
        exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : null,
        timedOut: Boolean(parsed.timedOut),
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : 0,
        stdout: typeof parsed.stdout === 'string' ? parsed.stdout : '',
        stderr: typeof parsed.stderr === 'string' ? parsed.stderr : '',
        ...(parsed.parsed !== undefined ? { parsed: parsed.parsed } : {}),
        ...(typeof parsed.error === 'string' && parsed.error
          ? { error: parsed.error }
          : {}),
      };
    } catch (err) {
      return {
        ok: false,
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listMcpServers(): Promise<McpServersListResponse> {
    const data = await requestJson<unknown>('/mcp/servers');
    const servers = unwrapArray<PublicMcpServerConfig>(data, ['servers', 'items']);
    const statuses =
      data && typeof data === 'object' && 'statuses' in data
        ? normalizeMcpStatuses((data as { statuses?: unknown }).statuses)
        : [];
    return { servers, statuses };
  }

  async createMcpServer(input: CreateMcpServerInput): Promise<McpServerMutationResponse> {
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
        ? (data as { status: McpServerStatus }).status
        : undefined;
    return { server, status };
  }

  async updateMcpServer(
    id: string,
    patch: Partial<CreateMcpServerInput>,
  ): Promise<McpServerMutationResponse> {
    const data = await requestJson<unknown>(
      `/mcp/servers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
    const server = unwrapObject<PublicMcpServerConfig>(data, 'server');
    const status =
      data &&
      typeof data === 'object' &&
      'status' in data &&
      (data as { status?: unknown }).status &&
      typeof (data as { status?: unknown }).status === 'object'
        ? (data as { status: McpServerStatus }).status
        : undefined;
    return { server, status };
  }

  async deleteMcpServer(id: string): Promise<{ ok: boolean }> {
    const data = await requestJson<{ ok?: boolean } | null>(
      `/mcp/servers/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    return { ok: data?.ok !== false };
  }

  async refreshMcpServer(id: string): Promise<McpServerStatus> {
    const data = await requestJson<unknown>(
      `/mcp/servers/${encodeURIComponent(id)}/refresh`,
      { method: 'POST' },
    );
    return unwrapObject<McpServerStatus>(data, 'status');
  }

  async fetchNetworkInfo(): Promise<NetworkInfoResponse> {
    return requestJson<NetworkInfoResponse>('/network');
  }

  async reportDiagnosticError(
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
        const parsed = JSON.parse(text) as {
          ok?: boolean;
          entry?: DiagnosticErrorEntry;
        };
        return { ok: parsed.ok !== false, entry: parsed.entry };
      } catch {
        return { ok: true };
      }
    } catch {
      return { ok: false };
    }
  }

  async fetchDiagnosticsBundle(): Promise<DiagnosticsBundle> {
    const data = await requestJson<unknown>('/diagnostics/bundle');
    return unwrapObject<DiagnosticsBundle>(data, 'bundle');
  }

  async generateRemoteToken(): Promise<GenerateRemoteTokenResponse> {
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

  async verifyRemoteToken(token: string): Promise<VerifyRemoteTokenResponse> {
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

  // -------------------- Sync HTTP Endpoints --------------------

  async fetchSyncSnapshot(): Promise<SyncSnapshotResponse> {
    return requestJson<SyncSnapshotResponse>('/sync/snapshot');
  }

  async fetchSyncChanges(sinceRev: number): Promise<SyncChangesResponse> {
    const safeRev = Math.max(0, Math.floor(Number.isFinite(sinceRev) ? sinceRev : 0));
    return requestJson<SyncChangesResponse>(
      `/sync/changes?sinceRev=${encodeURIComponent(String(safeRev))}`,
    );
  }

  async pushSyncChanges(req: SyncPushRequest): Promise<SyncPushResponse> {
    return requestJson<SyncPushResponse>('/sync/push', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }
}
