import type {
  AccentToken,
  AgentChatRequest,
  AppLocale,
  BatchJobRecord,
  BentoSpan,
  CardOriginChat,
  CardRenderKind,
  CardRevision,
  ChatMessage,
  ChatSessionSummary,
  CodeSandboxRunRequest,
  CodeSandboxRunResult,
  ContextBudgetSnapshot,
  CustomToolDefinition,
  CustomToolRunResult,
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
  PeerSyncConfig,
  PendingToolProposal,
  PetChatRequest,
  PetChatResponse,
  PluginChatSessionGroup,
  PluginChatSessionsResponse,
  PublicMcpServerConfig,
  PublicSettings,
  RuntimeCapabilities,
  RuntimeMode,
  StickyNote,
  StudyPlanItem,
  UIPreferences,
  VideoHighlightNote,
} from '@learning-os/shared';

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
  originChat?: CardOriginChat;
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

export type ReferenceFileMeta = ReferenceFileItem;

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

export interface DeleteReferenceResponse {
  ok: boolean;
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

export type VideoFrameNoteLike = Pick<
  VideoHighlightNote,
  'frameAssetId' | 'frameDataUrl'
>;

export interface PeerSyncResult {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  serverRev: number;
  lastSyncedAt: string;
  pendingCount: number;
  pushedCount: number;
  pulledChanges: boolean;
  selectedPluginIds: string[] | null;
  syncConfig: PeerSyncConfig;
}

export interface WorkspaceDriver {
  readonly mode: RuntimeMode;
  readonly capabilities: RuntimeCapabilities;

  // Plugins & Cards
  fetchPlugins(): Promise<KnowledgePluginWithCards[]>;
  deletePlugin(pluginId: string): Promise<{ ok: boolean }>;
  createCard(pluginId: string, input: CreateCardInput): Promise<KnowledgeCard>;
  updateCard(
    pluginId: string,
    cardId: string,
    patch: Partial<KnowledgeCard>,
  ): Promise<KnowledgeCard>;
  reorderCards(pluginId: string, orderedIds: string[]): Promise<KnowledgeCard[]>;
  reviewCard(pluginId: string, cardId: string, rating: 1 | 2 | 3 | 4): Promise<KnowledgeCard>;
  deleteCard(
    pluginId: string,
    cardId: string,
    opts?: { permanent?: boolean },
  ): Promise<{ ok: boolean }>;
  listTrashedCards(pluginId: string): Promise<KnowledgeCard[]>;
  trashCard(pluginId: string, cardId: string): Promise<KnowledgeCard>;
  restoreCard(pluginId: string, cardId: string): Promise<KnowledgeCard>;
  permanentlyDeleteCard(pluginId: string, cardId: string): Promise<{ ok: boolean }>;
  emptyTrash(pluginId: string): Promise<{ ok: boolean; purged: number }>;
  listCardRevisions(pluginId: string, cardId: string): Promise<CardRevision[]>;
  rollbackCardRevision(
    pluginId: string,
    cardId: string,
    revisionId: string,
  ): Promise<KnowledgeCard>;

  // Study Plans
  fetchPlans(): Promise<StudyPlanItem[]>;
  createPlan(input: CreatePlanInput): Promise<StudyPlanItem>;
  updatePlan(id: string, patch: Partial<StudyPlanItem>): Promise<StudyPlanItem>;
  deletePlan(id: string): Promise<void>;

  // Sticky Notes
  fetchStickies(): Promise<StickyNote[]>;
  createSticky(input: CreateStickyInput): Promise<StickyNote>;
  updateSticky(id: string, patch: Partial<StickyNote>): Promise<StickyNote>;
  deleteSticky(id: string): Promise<void>;

  // Chats & Multi-Session
  fetchChatHistory(scopeId: string): Promise<ChatMessage[]>;
  clearChatHistory(scopeId: string, archive?: boolean): Promise<ClearChatHistoryResponse>;
  fetchChatSessions(scopeId: string): Promise<ChatSessionsListResponse>;
  fetchPluginChatSessions(pluginId: string): Promise<PluginChatSessionsResponse>;
  startNewChatSession(
    scopeId: string,
    title?: string,
  ): Promise<ChatSessionMutationResponse>;
  resumeChatSession(
    scopeId: string,
    sessionId: string,
  ): Promise<ChatSessionMutationResponse>;
  renameChatSession(
    scopeId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionSummary>;
  deleteChatSession(
    scopeId: string,
    sessionId: string,
  ): Promise<ChatSessionMutationResponse>;
  rewindCardChat(scopeId: string, keepCount: number): Promise<ChatMessage[]>;
  compactCardChat(
    pluginId: string,
    scopeId: string,
    locale?: AppLocale,
  ): Promise<CompactChatResponse>;

  // Settings, Models, Memory, Preferences, Skills
  fetchSettings(): Promise<PublicSettings>;
  saveSettings(patch: Record<string, unknown>): Promise<PublicSettings>;
  testSettings(role?: 'primary' | 'reasoner' | 'vision'): Promise<TestSettingsResult>;
  fetchAvailableModels(
    role?: 'primary' | 'reasoner' | 'vision',
  ): Promise<AvailableModelsResponse>;
  fetchLearnerMemory(): Promise<LearnerMemoryDoc>;
  saveLearnerMemory(content: string): Promise<LearnerMemoryDoc>;
  fetchPreferences(): Promise<UIPreferences>;
  savePreferences(patch: Partial<UIPreferences>): Promise<UIPreferences>;
  resetPreferences(): Promise<UIPreferences>;
  fetchSkills(locale?: AppLocale): Promise<LearningSkillDefinition[]>;

  // References & Media Resolution
  listPluginReferences(pluginId: string): Promise<PluginReferencesResponse>;
  uploadReferenceFile(pluginId: string, file: File): Promise<ReferenceFileItem>;
  importPluginUrlReference(
    pluginId: string,
    payload: { url: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' },
  ): Promise<ImportUrlReferenceResponse>;
  togglePluginReference(
    pluginId: string,
    name: string,
    enabled: boolean,
  ): Promise<ToggleReferenceResponse>;
  deletePluginReference(
    pluginId: string,
    name: string,
  ): Promise<DeleteReferenceResponse>;
  linkPluginReference(pluginId: string, localPath: string): Promise<LinkReferenceResponse>;
  unlinkPluginReference(pluginId: string, linkId: string): Promise<UnlinkReferenceResponse>;
  reindexPluginLibrary(pluginId: string): Promise<ReindexLibraryResponse>;
  resolveReferenceMediaUrl(pluginId: string, refName: string): Promise<string>;
  resolveVideoFrameUrl(
    pluginId: string,
    cardId: string,
    note: VideoFrameNoteLike,
  ): Promise<string | null>;

  // Vector Ink Annotations
  fetchAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc>;
  saveAnnotationDoc(targetKey: string, strokes: InkStroke[]): Promise<InkAnnotationDoc>;
  deleteAnnotationDoc(targetKey: string): Promise<void>;

  // Demo Seed & AI Harness
  seedDemoWorkspace(locale?: AppLocale): Promise<SeedDemoResponse>;
  forgePlugin(req: ForgePluginRequest): Promise<ForgePluginResponse>;
  extractCardsFromReferences(
    pluginId: string,
    payload: ExtractCardsRequest,
  ): Promise<ExtractCardsResponse>;
  chunkVideoNotes(req: {
    pluginId: string;
    cardId: string;
    transcriptText: string;
    chunkMinutes?: number;
  }): Promise<ChunkVideoNotesResponse>;
  streamAgentChat(
    req: AgentChatRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void>;
  streamOSCommand(
    req: OSCommandRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void>;
  petChat(payload: PetChatRequest): Promise<PetChatResponse>;

  // Server-only optional operations (graceful empty/unsupported in standalone mode)
  fetchBatchJobs(pluginId?: string): Promise<BatchJobRecord[]>;
  cancelBatchJob(jobId: string): Promise<BatchJobRecord>;
  transcribeMedia(payload: TranscribeMediaRequest): Promise<TranscribeMediaResponse>;
  listCustomTools(): Promise<CustomToolsListResponse>;
  approveCustomToolProposal(
    proposalId: string,
    opts?: { runSample?: boolean; scriptCode?: string },
  ): Promise<ApproveCustomToolResponse>;
  rejectCustomToolProposal(proposalId: string): Promise<{ ok: boolean }>;
  updateCustomTool(
    id: string,
    patch: Partial<
      Pick<
        CustomToolDefinition,
        'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
      >
    >,
  ): Promise<CustomToolDefinition>;
  deleteCustomTool(id: string): Promise<{ ok: boolean }>;
  runCodeSandbox(req: CodeSandboxRunRequest): Promise<CodeSandboxRunResult>;
  runCustomTool(
    nameOrId: string,
    args?: Record<string, unknown>,
  ): Promise<CustomToolRunResult>;
  listMcpServers(): Promise<McpServersListResponse>;
  createMcpServer(input: CreateMcpServerInput): Promise<McpServerMutationResponse>;
  updateMcpServer(
    id: string,
    patch: Partial<CreateMcpServerInput>,
  ): Promise<McpServerMutationResponse>;
  deleteMcpServer(id: string): Promise<{ ok: boolean }>;
  refreshMcpServer(id: string): Promise<McpServerStatus>;
  fetchNetworkInfo(): Promise<NetworkInfoResponse>;
  reportDiagnosticError(
    entry: ReportDiagnosticErrorInput,
  ): Promise<{ ok: boolean; entry?: DiagnosticErrorEntry }>;
  fetchDiagnosticsBundle(): Promise<DiagnosticsBundle>;
  generateRemoteToken(): Promise<GenerateRemoteTokenResponse>;
  verifyRemoteToken(token: string): Promise<VerifyRemoteTokenResponse>;
}

export type { PluginChatSessionGroup, PluginChatSessionsResponse };
