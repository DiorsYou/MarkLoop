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
  PeerSyncConfig,
  PetAiConfig,
  PetChatRequest,
  PetChatResponse,
  PluginChatSessionsResponse,
  PublicPetAiConfig,
  PublicSettings,
  SandboxLanguage,
  StickyNote,
  StorageBreakdown,
  StudyPlanItem,
  SyncCatalogResponse,
  SyncChangesResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncSnapshotResponse,
  UIPreferences,
} from '@learning-os/shared';
import {
  clearAllBlobs,
  clearAllChats,
  clearPluginBlobs,
  clearUnusedCache,
  getStorageBreakdown as getLocalStorageBreakdown,
  type StorageCleanupResult,
} from '../storage/storageStats';
import {
  AUTH_REQUIRED_EVENT,
  OUTBOX_CHANGED_EVENT,
  REMOTE_TOKEN_STORAGE_KEY,
  RUNTIME_MODE_STORAGE_KEY,
  SERVER_URL_STORAGE_KEY,
  fetchPeerCatalog,
  getActiveDriver,
  getPeerSyncConfig,
  getRuntimeCapabilities,
  getRuntimeMode,
  getServerDriver,
  getServerReferenceRawUrl,
  getStoredRemoteToken,
  getStoredServerBaseUrl,
  isLikelyNetworkError,
  normalizeServerBaseUrl,
  onRuntimeModeChanged,
  pruneLocalPlugin,
  runPeerSync,
  savePeerSyncConfig,
  setRuntimeMode,
  setStoredRemoteToken,
  setStoredServerBaseUrl,
  type AgentStreamHandlers,
  type ApproveCustomToolResponse,
  type AvailableModelsResponse,
  type ChatSessionMutationResponse,
  type ChatSessionsListResponse,
  type ChunkVideoNotesResponse,
  type ClearChatHistoryResponse,
  type CompactChatResponse,
  type CreateCardInput,
  type CreateMcpServerInput,
  type CreatePlanInput,
  type CreateStickyInput,
  type CustomToolsListResponse,
  type DeleteReferenceResponse,
  type ForgePluginResponse,
  type GenerateRemoteTokenResponse,
  type ImportUrlReferenceResponse,
  type LinkedReferenceItem,
  type LinkReferenceResponse,
  type McpServerMutationResponse,
  type McpServersListResponse,
  type PeerSyncResult,
  type PluginChatSessionGroup,
  type PluginReferencesResponse,
  type PruneLocalPluginOutcome,
  type ReferenceFileItem,
  type ReferenceFileMeta,
  type ReindexLibraryResponse,
  type ReportDiagnosticErrorInput,
  type SeedDemoResponse,
  type TestSettingsResult,
  type ToggleReferenceResponse,
  type TranscribeMediaRequest,
  type TranscribeMediaResponse,
  type UnlinkReferenceResponse,
  type VerifyRemoteTokenResponse,
  type VideoFrameNoteLike,
  type WorkspaceDriver,
} from '../runtime';

export {
  AUTH_REQUIRED_EVENT,
  OUTBOX_CHANGED_EVENT,
  REMOTE_TOKEN_STORAGE_KEY,
  RUNTIME_MODE_STORAGE_KEY,
  SERVER_URL_STORAGE_KEY,
  fetchPeerCatalog,
  getActiveDriver,
  getPeerSyncConfig,
  getRuntimeCapabilities,
  getRuntimeMode,
  getStoredRemoteToken,
  getStoredServerBaseUrl,
  isLikelyNetworkError,
  normalizeServerBaseUrl,
  onRuntimeModeChanged,
  pruneLocalPlugin,
  runPeerSync,
  savePeerSyncConfig,
  setRuntimeMode,
  setStoredRemoteToken,
  setStoredServerBaseUrl,
};

export type {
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
  PeerSyncResult,
  PluginChatSessionGroup,
  PluginChatSessionsResponse,
  PluginReferencesResponse,
  PruneLocalPluginOutcome,
  ReferenceFileItem,
  ReferenceFileMeta,
  ReindexLibraryResponse,
  ReportDiagnosticErrorInput,
  SeedDemoResponse,
  StorageCleanupResult,
  TestSettingsResult,
  ToggleReferenceResponse,
  TranscribeMediaRequest,
  TranscribeMediaResponse,
  UnlinkReferenceResponse,
  VerifyRemoteTokenResponse,
  VideoFrameNoteLike,
  WorkspaceDriver,
};

// -------------------- Plugins & Cards --------------------

export async function fetchPlugins(): Promise<KnowledgePluginWithCards[]> {
  return getActiveDriver().fetchPlugins();
}

export async function deletePlugin(pluginId: string): Promise<{ ok: boolean }> {
  return getActiveDriver().deletePlugin(pluginId);
}

export async function createCard(
  pluginId: string,
  input: CreateCardInput,
): Promise<KnowledgeCard> {
  return getActiveDriver().createCard(pluginId, input);
}

export async function updateCard(
  pluginId: string,
  cardId: string,
  patch: Partial<KnowledgeCard>,
): Promise<KnowledgeCard> {
  return getActiveDriver().updateCard(pluginId, cardId, patch);
}

export async function reorderCards(
  pluginId: string,
  orderedIds: string[],
): Promise<KnowledgeCard[]> {
  return getActiveDriver().reorderCards(pluginId, orderedIds);
}

export async function reviewCard(
  pluginId: string,
  cardId: string,
  rating: 1 | 2 | 3 | 4,
): Promise<KnowledgeCard> {
  return getActiveDriver().reviewCard(pluginId, cardId, rating);
}

export async function deleteCard(
  pluginId: string,
  cardId: string,
  opts?: { permanent?: boolean },
): Promise<{ ok: boolean }> {
  return getActiveDriver().deleteCard(pluginId, cardId, opts);
}

export async function listTrashedCards(pluginId: string): Promise<KnowledgeCard[]> {
  return getActiveDriver().listTrashedCards(pluginId);
}

export async function trashCard(
  pluginId: string,
  cardId: string,
): Promise<KnowledgeCard> {
  return getActiveDriver().trashCard(pluginId, cardId);
}

export async function restoreCard(
  pluginId: string,
  cardId: string,
): Promise<KnowledgeCard> {
  return getActiveDriver().restoreCard(pluginId, cardId);
}

export async function permanentlyDeleteCard(
  pluginId: string,
  cardId: string,
): Promise<{ ok: boolean }> {
  return getActiveDriver().permanentlyDeleteCard(pluginId, cardId);
}

export async function emptyTrash(
  pluginId: string,
): Promise<{ ok: boolean; purged: number }> {
  return getActiveDriver().emptyTrash(pluginId);
}

export async function listCardRevisions(
  pluginId: string,
  cardId: string,
): Promise<CardRevision[]> {
  return getActiveDriver().listCardRevisions(pluginId, cardId);
}

export async function rollbackCardRevision(
  pluginId: string,
  cardId: string,
  revisionId: string,
): Promise<KnowledgeCard> {
  return getActiveDriver().rollbackCardRevision(pluginId, cardId, revisionId);
}

// -------------------- Plans --------------------

export async function fetchPlans(): Promise<StudyPlanItem[]> {
  return getActiveDriver().fetchPlans();
}

export async function createPlan(input: CreatePlanInput): Promise<StudyPlanItem> {
  return getActiveDriver().createPlan(input);
}

export async function updatePlan(
  id: string,
  patch: Partial<StudyPlanItem>,
): Promise<StudyPlanItem> {
  return getActiveDriver().updatePlan(id, patch);
}

export async function deletePlan(id: string): Promise<void> {
  return getActiveDriver().deletePlan(id);
}

// -------------------- Stickies --------------------

export async function fetchStickies(): Promise<StickyNote[]> {
  return getActiveDriver().fetchStickies();
}

export async function createSticky(input: CreateStickyInput): Promise<StickyNote> {
  return getActiveDriver().createSticky(input);
}

export async function updateSticky(
  id: string,
  patch: Partial<StickyNote>,
): Promise<StickyNote> {
  return getActiveDriver().updateSticky(id, patch);
}

export async function deleteSticky(id: string): Promise<void> {
  return getActiveDriver().deleteSticky(id);
}

// -------------------- Chats & Multi-Session --------------------

export async function fetchChatHistory(cardId: string): Promise<ChatMessage[]> {
  return getActiveDriver().fetchChatHistory(cardId);
}

export async function clearChatHistory(
  cardId: string,
  archive = true,
): Promise<ClearChatHistoryResponse> {
  return getActiveDriver().clearChatHistory(cardId, archive);
}

export async function fetchChatSessions(
  scopeId: string,
): Promise<ChatSessionsListResponse> {
  return getActiveDriver().fetchChatSessions(scopeId);
}

export async function fetchPluginChatSessions(
  pluginId: string,
): Promise<PluginChatSessionsResponse> {
  return getActiveDriver().fetchPluginChatSessions(pluginId);
}

export async function startNewChatSession(
  scopeId: string,
  title?: string,
): Promise<ChatSessionMutationResponse> {
  return getActiveDriver().startNewChatSession(scopeId, title);
}

export async function resumeChatSession(
  scopeId: string,
  sessionId: string,
): Promise<ChatSessionMutationResponse> {
  return getActiveDriver().resumeChatSession(scopeId, sessionId);
}

export async function renameChatSession(
  scopeId: string,
  sessionId: string,
  title: string,
): Promise<ChatSessionSummary> {
  return getActiveDriver().renameChatSession(scopeId, sessionId, title);
}

export async function deleteChatSession(
  scopeId: string,
  sessionId: string,
): Promise<ChatSessionMutationResponse> {
  return getActiveDriver().deleteChatSession(scopeId, sessionId);
}

export async function rewindCardChat(
  cardId: string,
  keepCount: number,
): Promise<ChatMessage[]> {
  return getActiveDriver().rewindCardChat(cardId, keepCount);
}

export async function compactCardChat(
  pluginId: string,
  cardId: string,
  locale?: AppLocale,
): Promise<CompactChatResponse> {
  return getActiveDriver().compactCardChat(pluginId, cardId, locale);
}

// -------------------- Settings, Models, Memory, Preferences, Skills --------------------

export async function fetchSettings(): Promise<PublicSettings> {
  return getActiveDriver().fetchSettings();
}

export async function saveSettings(
  patch: Record<string, unknown>,
): Promise<PublicSettings> {
  return getActiveDriver().saveSettings(patch);
}

export async function fetchLearnerMemory(): Promise<LearnerMemoryDoc> {
  return getActiveDriver().fetchLearnerMemory();
}

export async function saveLearnerMemory(content: string): Promise<LearnerMemoryDoc> {
  return getActiveDriver().saveLearnerMemory(content);
}

export async function fetchBatchJobs(pluginId?: string): Promise<BatchJobRecord[]> {
  return getActiveDriver().fetchBatchJobs(pluginId);
}

export async function cancelBatchJob(jobId: string): Promise<BatchJobRecord> {
  return getActiveDriver().cancelBatchJob(jobId);
}

export async function testSettings(
  role: 'primary' | 'reasoner' | 'vision' = 'primary',
): Promise<TestSettingsResult> {
  return getActiveDriver().testSettings(role);
}

export async function fetchAvailableModels(
  role: 'primary' | 'reasoner' | 'vision' = 'primary',
): Promise<AvailableModelsResponse> {
  return getActiveDriver().fetchAvailableModels(role);
}

export const fetchModels = fetchAvailableModels;

// -------------------- References & Media Resolution --------------------

export async function listPluginReferences(
  pluginId: string,
): Promise<PluginReferencesResponse> {
  return getActiveDriver().listPluginReferences(pluginId);
}

export async function linkPluginReference(
  pluginId: string,
  localPath: string,
): Promise<LinkReferenceResponse> {
  return getActiveDriver().linkPluginReference(pluginId, localPath);
}

export async function unlinkPluginReference(
  pluginId: string,
  linkId: string,
): Promise<UnlinkReferenceResponse> {
  return getActiveDriver().unlinkPluginReference(pluginId, linkId);
}

export async function importPluginUrlReference(
  pluginId: string,
  payload: { url: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' },
): Promise<ImportUrlReferenceResponse> {
  return getActiveDriver().importPluginUrlReference(pluginId, payload);
}

export async function togglePluginReference(
  pluginId: string,
  name: string,
  enabled: boolean,
): Promise<ToggleReferenceResponse> {
  return getActiveDriver().togglePluginReference(pluginId, name, enabled);
}

export async function deletePluginReference(
  pluginId: string,
  name: string,
): Promise<DeleteReferenceResponse> {
  return getActiveDriver().deletePluginReference(pluginId, name);
}

export async function reindexPluginLibrary(
  pluginId: string,
): Promise<ReindexLibraryResponse> {
  return getActiveDriver().reindexPluginLibrary(pluginId);
}

export async function listReferenceFiles(
  pluginId: string,
): Promise<ReferenceFileItem[]> {
  const res = await listPluginReferences(pluginId);
  return res.files;
}

export function getReferenceRawUrl(pluginId: string, refName: string): string {
  return getServerReferenceRawUrl(pluginId, refName);
}

export async function resolveReferenceMediaUrl(
  pluginId: string,
  refName: string,
): Promise<string> {
  return getActiveDriver().resolveReferenceMediaUrl(pluginId, refName);
}

export async function resolveVideoFrameUrl(
  pluginId: string,
  cardId: string,
  note: VideoFrameNoteLike,
): Promise<string | null> {
  return getActiveDriver().resolveVideoFrameUrl(pluginId, cardId, note);
}

export async function uploadReferenceFile(
  pluginId: string,
  file: File,
): Promise<ReferenceFileItem> {
  return getActiveDriver().uploadReferenceFile(pluginId, file);
}

// -------------------- Vector Ink Annotations --------------------

export async function fetchAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc> {
  return getActiveDriver().fetchAnnotationDoc(targetKey);
}

export async function saveAnnotationDoc(
  targetKey: string,
  strokes: InkStroke[],
): Promise<InkAnnotationDoc> {
  return getActiveDriver().saveAnnotationDoc(targetKey, strokes);
}

export async function deleteAnnotationDoc(targetKey: string): Promise<void> {
  return getActiveDriver().deleteAnnotationDoc(targetKey);
}

// -------------------- Raw Server Sync Endpoints --------------------

export async function fetchSyncSnapshot(): Promise<SyncSnapshotResponse> {
  return getServerDriver().fetchSyncSnapshot();
}

export async function fetchSyncChanges(sinceRev: number): Promise<SyncChangesResponse> {
  return getServerDriver().fetchSyncChanges(sinceRev);
}

export async function pushSyncChanges(req: SyncPushRequest): Promise<SyncPushResponse> {
  return getServerDriver().pushSyncChanges(req);
}

// -------------------- Local Storage Stats & Cleanup --------------------

export async function getStorageBreakdown(): Promise<StorageBreakdown> {
  return getLocalStorageBreakdown();
}

export async function clearLocalBlobs(
  pluginId?: string,
): Promise<StorageCleanupResult> {
  return pluginId ? clearPluginBlobs(pluginId) : clearAllBlobs();
}

export async function clearLocalChats(): Promise<StorageCleanupResult> {
  return clearAllChats();
}

export async function clearLocalCache(): Promise<StorageCleanupResult> {
  return clearUnusedCache();
}

// -------------------- Vault, Network, Tools, MCP, Diagnostics --------------------

export async function fetchNetworkInfo(): Promise<NetworkInfoResponse> {
  return getActiveDriver().fetchNetworkInfo();
}

export async function fetchSkills(
  locale?: AppLocale,
): Promise<LearningSkillDefinition[]> {
  return getActiveDriver().fetchSkills(locale);
}

export async function seedDemoWorkspace(
  locale?: AppLocale,
): Promise<SeedDemoResponse> {
  return getActiveDriver().seedDemoWorkspace(locale);
}

export async function transcribeMedia(
  payload: TranscribeMediaRequest,
): Promise<TranscribeMediaResponse> {
  return getActiveDriver().transcribeMedia(payload);
}

export async function listCustomTools(): Promise<CustomToolsListResponse> {
  return getActiveDriver().listCustomTools();
}

export async function approveCustomToolProposal(
  proposalId: string,
  opts?: { runSample?: boolean; scriptCode?: string },
): Promise<ApproveCustomToolResponse> {
  return getActiveDriver().approveCustomToolProposal(proposalId, opts);
}

export async function rejectCustomToolProposal(
  proposalId: string,
): Promise<{ ok: boolean }> {
  return getActiveDriver().rejectCustomToolProposal(proposalId);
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
  return getActiveDriver().updateCustomTool(id, patch);
}

export async function deleteCustomTool(id: string): Promise<{ ok: boolean }> {
  return getActiveDriver().deleteCustomTool(id);
}

export async function fetchPreferences(): Promise<UIPreferences> {
  return getActiveDriver().fetchPreferences();
}

export async function savePreferences(
  patch: Partial<UIPreferences>,
): Promise<UIPreferences> {
  return getActiveDriver().savePreferences(patch);
}

export async function resetPreferences(): Promise<UIPreferences> {
  return getActiveDriver().resetPreferences();
}

export async function listMcpServers(): Promise<McpServersListResponse> {
  return getActiveDriver().listMcpServers();
}

export async function createMcpServer(
  input: CreateMcpServerInput,
): Promise<McpServerMutationResponse> {
  return getActiveDriver().createMcpServer(input);
}

export async function updateMcpServer(
  id: string,
  patch: Partial<CreateMcpServerInput>,
): Promise<McpServerMutationResponse> {
  return getActiveDriver().updateMcpServer(id, patch);
}

export async function deleteMcpServer(id: string): Promise<{ ok: boolean }> {
  return getActiveDriver().deleteMcpServer(id);
}

export async function refreshMcpServer(id: string): Promise<McpServerStatus> {
  return getActiveDriver().refreshMcpServer(id);
}

export async function reportDiagnosticError(
  entry: ReportDiagnosticErrorInput,
): Promise<{ ok: boolean; entry?: DiagnosticErrorEntry }> {
  return getActiveDriver().reportDiagnosticError(entry);
}

export async function fetchDiagnosticsBundle(): Promise<DiagnosticsBundle> {
  return getActiveDriver().fetchDiagnosticsBundle();
}

export async function generateRemoteToken(): Promise<GenerateRemoteTokenResponse> {
  return getActiveDriver().generateRemoteToken();
}

export async function verifyRemoteToken(
  token: string,
): Promise<VerifyRemoteTokenResponse> {
  return getActiveDriver().verifyRemoteToken(token);
}

// -------------------- AI Forging, Extraction & Streaming --------------------

export async function forgePlugin(
  req: ForgePluginRequest,
): Promise<ForgePluginResponse> {
  return getActiveDriver().forgePlugin(req);
}

export async function extractCardsFromReferences(
  pluginId: string,
  payload: ExtractCardsRequest,
): Promise<ExtractCardsResponse> {
  return getActiveDriver().extractCardsFromReferences(pluginId, payload);
}

export async function chunkVideoNotes(req: {
  pluginId: string;
  cardId: string;
  transcriptText: string;
  chunkMinutes?: number;
}): Promise<ChunkVideoNotesResponse> {
  return getActiveDriver().chunkVideoNotes(req);
}

export async function streamAgentChat(
  req: AgentChatRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  return getActiveDriver().streamAgentChat(req, handlers, signal);
}

export async function streamOSCommand(
  req: OSCommandRequest,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  return getActiveDriver().streamOSCommand(req, handlers, signal);
}

export async function petChat(
  payload: PetChatRequest,
): Promise<PetChatResponse> {
  return getActiveDriver().petChat(payload);
}

export async function runCodeSandbox(
  req: CodeSandboxRunRequest,
): Promise<CodeSandboxRunResult> {
  return getActiveDriver().runCodeSandbox(req);
}

export async function runCustomTool(
  nameOrId: string,
  args?: Record<string, unknown>,
): Promise<CustomToolRunResult> {
  return getActiveDriver().runCustomTool(nameOrId, args);
}

export type {
  CodeSandboxRunRequest,
  CodeSandboxRunResult,
  CustomToolRunResult,
  PeerSyncConfig,
  PetAiConfig,
  PetChatRequest,
  PetChatResponse,
  PublicPetAiConfig,
  SandboxLanguage,
  StorageBreakdown,
  SyncCatalogResponse,
};
