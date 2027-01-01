export type CardRenderKind =
  | 'markdown'
  | 'interactive-html'
  | 'video-companion'
  | 'pdf-reader'
  | 'quiz';

export type BentoSpan = 'wide' | 'tall' | 'square' | 'feature';

export type AccentToken = 'cream' | 'mint' | 'sky' | 'lilac' | 'coral' | 'paper';

export type PluginIconKind =
  | 'harness'
  | 'finance'
  | 'video'
  | 'english'
  | 'algo'
  | 'book'
  | 'spark';

export interface FSRSCardState {
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview?: string;
}

export interface VideoHighlightNote {
  id: string;
  timestampSec: number;
  timeLabel: string;
  title: string;
  summary: string;
  frameDataUrl?: string;
  frameAssetId?: string;
}

export type HighlightStyle = 'highlight' | 'underline' | 'wavy';

export interface CardHighlight {
  id: string;
  text: string;
  color: 'yellow' | 'mint' | 'coral' | 'sky';
  style?: HighlightStyle;
  note?: string;
  createdAt?: string;
}

export type InkToolKind =
  | 'pencil'
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse';

export type InkAnchorKind = 'card' | 'block' | 'page' | 'frame';

export interface InkStrokeAnchor {
  kind: InkAnchorKind;
  targetId?: string;
  refWidth?: number;
}

export interface InkStroke {
  id: string;
  tool: InkToolKind;
  color: string;
  width: number;
  opacity: number;
  anchor: InkStrokeAnchor;
  points: Array<[number, number, number]>;
  createdAt: string;
}

export interface InkAnnotationDoc {
  targetKey: string;
  strokes: InkStroke[];
  updatedAt: string;
}

export interface InkRegionContext {
  strokeCount: number;
  toolsUsed: InkToolKind[];
  colorsUsed: string[];
  circledExcerpts: Array<{
    text: string;
    tools: InkToolKind[];
    colors: string[];
    bbox: [number, number, number, number];
  }>;
  updatedAt: string;
}

export interface CardOriginChat {
  scopeId: string;
  sessionId?: string;
  label?: string;
}

export interface KnowledgeCard {
  id: string;
  pluginId: string;
  title: string;
  tag: string;
  bentoSpan: BentoSpan;
  accent: AccentToken;
  estimatedMinutes: number;
  summary: string;
  renderKind: CardRenderKind;
  content: string; // Markdown text OR full sandboxed HTML source for interactive-html
  highlights?: CardHighlight[];
  videoMeta?: {
    sourceUrl?: string;
    sourceRefName?: string;
    durationSec?: number;
    transcript?: Array<{ startSec: number; endSec: number; text: string }>;
    notes: VideoHighlightNote[];
  };
  pdfMeta?: {
    sourceRefName: string;
    totalPages?: number;
    lastPage?: number;
  };
  originChat?: CardOriginChat;
  deletedAt?: string;
  fsrs: FSRSCardState;
  pinned?: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgePluginManifest {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  icon: PluginIconKind;
  accent: AccentToken;
  tutorPersona: string;
  systemPrompt: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgePluginWithCards extends KnowledgePluginManifest {
  cards: KnowledgeCard[];
}

export interface StudyPlanItem {
  id: string;
  text: string;
  done: boolean;
  estimatedMinutes: number;
  pluginId?: string;
  cardId?: string;
  dueDate?: string;
  createdAt: string;
}

export interface StickyNote {
  id: string;
  title: string;
  text: string;
  accent: AccentToken;
  pinned?: boolean;
  pluginId?: string;
  cardId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatChoiceOption {
  label: string;
  description?: string;
  value?: string;
}

export interface ChatChoicePrompt {
  question: string;
  options: ChatChoiceOption[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  comparedCardTitle?: string;
  modelUsed?: string;
  cardId?: string;
  cardTitle?: string;
  choicePrompt?: ChatChoicePrompt;
}

export interface ChatSessionSummary {
  id: string;
  scopeId: string;
  title: string;
  preview: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  active: boolean;
}

export interface ChatSessionRecord extends ChatSessionSummary {
  messages: ChatMessage[];
}

export interface PluginChatSessionGroup {
  scopeId: string;
  scopeKind: 'plugin' | 'card';
  cardId?: string;
  label: string;
  activeSessionId: string | null;
  sessions: ChatSessionSummary[];
}

export interface PluginChatSessionsResponse {
  pluginId: string;
  pluginScopeId: string;
  groups: PluginChatSessionGroup[];
}

export type ProviderKind =
  | 'deepseek'
  | 'openai-compatible'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'ollama';

export interface ModelEndpointConfig {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface ModelCapabilityInfo {
  id: string;
  name?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsReasoning?: boolean;
  supportsTools?: boolean;
  source: 'api' | 'catalog' | 'fallback';
}

export interface SourceCitation {
  index: number;
  sourceName: string;
  location: string;
  snippet: string;
}

export interface TranscriptionConfig {
  enabled: boolean;
  provider: 'openai-compatible' | 'local-whisper';
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface RemoteAccessConfig {
  enabled: boolean;
  publicUrl: string;
  accessToken: string;
}

export type CloudflareTunnelMode = 'named' | 'quick';
export type DesktopTunnelState = 'stopped' | 'starting' | 'running' | 'error';

export interface CloudflareTunnelConfig {
  mode: CloudflareTunnelMode;
  autoStart: boolean;
  binaryPath: string;
  tunnelToken: string;
  customDomain: string;
}

export interface PublicCloudflareTunnelConfig {
  mode: CloudflareTunnelMode;
  autoStart: boolean;
  binaryPath: string;
  hasTunnelToken: boolean;
  tunnelTokenMasked: string;
  customDomain: string;
}

export interface DesktopTunnelStatus {
  state: DesktopTunnelState;
  mode: CloudflareTunnelMode;
  publicUrl: string | null;
  binaryFound: boolean;
  binaryPath: string | null;
  pid: number | null;
  startedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

export interface PetAiConfig {
  enabled: boolean;
  usePrimaryApi: boolean;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  personaPrompt: string;
  autoReact: boolean;
}

export interface PublicPetAiConfig {
  enabled: boolean;
  usePrimaryApi: boolean;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  personaPrompt: string;
  autoReact: boolean;
}

export interface PetChatRequest {
  message?: string;
  trigger?: 'chat' | 'poke' | 'study_event';
  locale?: AppLocale;
  context?: {
    pluginName?: string;
    cardTitle?: string;
    cardSnippet?: string;
    mood?: string;
    eventNote?: string;
  };
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface PetChatResponse {
  ok: boolean;
  mode: 'ai' | 'offline';
  reply: string;
  mood?: 'idle' | 'celebrate' | 'encourage' | 'thinking' | 'focus_done';
  error?: string;
}

export interface CustomToolDefinition {
  id: string;
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
  scriptCode: string;
  allowedPaths?: string[];
  enabled: boolean;
  approvedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingToolProposal {
  proposalId: string;
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
  scriptCode: string;
  allowedPaths?: string[];
  safetyWarnings: string[];
  sampleArgs?: Record<string, unknown>;
  replacesToolId?: string;
  changeSummary?: string;
  createdAt: string;
}

export interface DesktopCaptureSource {
  id: string;
  name: string;
  kind: 'window' | 'screen';
  thumbnailDataUrl: string;
}

export interface AppSettings {
  theme: 'sketch-light' | 'chalk-dark';
  primary: ModelEndpointConfig;
  reasoner: ModelEndpointConfig & { enabled?: boolean };
  vision: ModelEndpointConfig & { enabled: boolean };
  transcription?: TranscriptionConfig;
  remoteAccess?: RemoteAccessConfig;
  tunnel?: CloudflareTunnelConfig;
  petAi?: PetAiConfig;
  compactionThresholdPct: number;
  maxContextTokens: number;
  permissionGateEnabled: boolean;
  /** Auto-detected physical context window of active primary model (e.g. 1_000_000 for deepseek-v4.1-flash) */
  primaryModelContextLimit?: number;
  /** Auto-detected native vision support on active primary model (modalities.input includes image/*) */
  primarySupportsVision?: boolean;
  /** Preset context budget tier: 'agile' (128K) | 'deep' (50%) | 'max' (100% of model limit) | 'custom' */
  contextBudgetMode?: 'agile' | 'deep' | 'max' | 'custom';
  /** Strict source grounding mode */
  strictSourceGrounding?: boolean;
}

export interface PublicSettings {
  theme: AppSettings['theme'];
  primary: Omit<ModelEndpointConfig, 'apiKey'> & { hasApiKey: boolean; apiKeyMasked: string };
  reasoner: Omit<ModelEndpointConfig, 'apiKey'> & {
    enabled?: boolean;
    hasApiKey: boolean;
    apiKeyMasked: string;
  };
  vision: Omit<ModelEndpointConfig, 'apiKey'> & {
    enabled: boolean;
    hasApiKey: boolean;
    apiKeyMasked: string;
  };
  transcription?: Omit<TranscriptionConfig, 'apiKey'> & {
    hasApiKey: boolean;
    apiKeyMasked: string;
  };
  remoteAccess?: Omit<RemoteAccessConfig, 'accessToken'> & {
    hasAccessToken: boolean;
    accessTokenMasked: string;
  };
  tunnel?: PublicCloudflareTunnelConfig;
  petAi?: PublicPetAiConfig;
  compactionThresholdPct: number;
  maxContextTokens: number;
  permissionGateEnabled: boolean;
  primaryModelContextLimit?: number;
  primarySupportsVision?: boolean;
  contextBudgetMode?: 'agile' | 'deep' | 'max' | 'custom';
  strictSourceGrounding?: boolean;
}

export interface ContextBudgetSnapshot {
  systemTokens: number;
  cardTokens: number;
  compareTokens: number;
  historyTokens: number;
  totalTokens: number;
  maxTokens: number;
  usagePct: number;
  compacted: boolean;
  cachePrefixStable: boolean;
}

export interface HarnessTraceEvent {
  id: string;
  timestamp: string;
  type:
    | 'loop_start'
    | 'context_built'
    | 'compaction'
    | 'tool_call'
    | 'permission_gate'
    | 'tool_proposal'
    | 'tool_result'
    | 'vision_bridge'
    | 'llm_done'
    | 'error';
  summary: string;
  detail?: Record<string, unknown>;
}

export interface LearningSkillDefinition {
  id: string;
  command: string;
  name: string;
  description: string;
  category: 'create' | 'drill' | 'analyze' | 'session';
  preferredMode?: AgentChatRequest['mode'];
  promptTemplate: string;
  localAction?: 'clear_chat' | 'compact_chat' | 'resume_chat';
}

export type TutorVoiceSkin =
  | 'default'
  | 'neon-cat'
  | 'blue-whale'
  | 'amber-senior'
  | 'strict-interviewer'
  | 'eli5';

export interface AgentChatRequest {
  pluginId: string;
  cardId: string;
  /** Optional chat session scope ID (defaults to cardId; pass `plugin-<pluginId>` for cross-card continuous library chat) */
  chatScopeId?: string;
  message: string;
  mode: 'explain' | 'socratic' | 'quiz' | 'reasoner';
  /** Optional tutor voice skin / persona tone */
  tutorStyle?: TutorVoiceSkin;
  compareCardId?: string;
  widgetTelemetry?: Record<string, unknown>;
  frameDataUrl?: string; // Single frame capture from video player for Vision Slot -> DeepSeek bridge
  videoTimestampSec?: number;
  /** Optional Learning Skill slash command (e.g. '/card', '/feynman', '/quiz', '/plan', '/sticky', '/deep') */
  skillCommand?: string;
  /** Explicit @-mentioned reference filenames from this plugin's reference library */
  mentionedRefNames?: string[];
  /** Explicit @-mentioned sticky note IDs */
  mentionedStickyIds?: string[];
  /** Partial assistant output when the user interrupted mid-stream and steered with a follow-up */
  interruptedPreviousText?: string;
  /** Enabled reference filenames for this query */
  enabledRefNames?: string[];
  /** Strict source grounding: answer strictly from selected sources with [n: source · loc] citations */
  strictGrounding?: boolean;
  /** Optional reasoning / thinking effort level for unified cloud reasoning models */
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** Active UI locale for response language alignment */
  locale?: AppLocale;
  /** Live perception of user's ink annotations on the active card */
  inkContext?: InkRegionContext;
}

export interface OSCommandRequest {
  message: string;
  mode?: 'auto' | 'reasoner';
  reasoningEffort?: 'low' | 'medium' | 'high';
  locale?: AppLocale;
  /** Optional tutor voice skin / persona tone */
  tutorStyle?: TutorVoiceSkin;
  stickyId?: string;
  pluginId?: string;
  cardId?: string;
  skillCommand?: string;
  localPaths?: string[];
  interruptedPreviousText?: string;
}

export interface ForgePluginRequest {
  topic: string;
  goal?: string;
  dailyMinutes?: number;
  icon?: PluginIconKind;
  /** Zero-copy local file or folder paths to mount onto the newly created plugin before AI extraction */
  localPaths?: string[];
  /** Uploaded reference files (UTF-8 text or base64) attached directly during plugin creation */
  uploadedFiles?: Array<{
    name: string;
    contentBase64?: string;
    contentText?: string;
  }>;
  /** 'ai-extract' (default): AI inspects references & generates native cards; 'blank': instant starter plugin */
  mode?: 'ai-extract' | 'blank';
  /** Optional online URLs (webpage / llms.txt / GitHub repo) to ingest into the new plugin's library */
  webUrls?: Array<{ url: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' }>;
  /** Active UI locale for newly generated plugin & cards */
  locale?: AppLocale;
}

export interface ExtractCardsRequest {
  refNames?: string[];
  localPaths?: string[];
  focusPrompt?: string;
  maxCards?: number;
}

export interface ExtractCardsResponse {
  cards: KnowledgeCard[];
  plans: StudyPlanItem[];
  extractedFrom: string[];
  offlineMode: boolean;
}

export type AppLocale = 'zh-CN' | 'en';

export type DesktopCloseBehavior = 'ask' | 'tray' | 'quit';

export interface DesktopContextActionPayload {
  action: 'ask-ai' | 'pin-sticky';
  text: string;
}

export interface DesktopPetPayload {
  id: string;
  name: string;
  imageSrc: string;
  accent?: AccentToken;
  locale?: AppLocale;
  quotes?: string[];
  bubbleText?: string;
  mood?: 'idle' | 'thinking' | 'celebrate' | 'encourage' | 'focus_done' | 'error';
  focusTimerText?: string;
  availableMascots?: Array<{ id: string; name: string }>;
  aiEnabled?: boolean;
  activeContext?: {
    pluginName?: string;
    cardTitle?: string;
    cardSnippet?: string;
  };
}

export interface DesktopPetEvent {
  type: 'closed' | 'focus_main' | 'switch_mascot' | 'open_stamps' | 'open_settings' | 'poked';
  mascotId?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickFiles: () => Promise<string[]>;
  pickFolder: () => Promise<string | null>;
  revealInExplorer: (localPath: string) => Promise<void>;
  floatSticky: (sticky: {
    id: string;
    title: string;
    text: string;
    accent: AccentToken;
    locale?: AppLocale;
    mascot?: { name: string; imageSrc: string; quote?: string };
  }) => Promise<{ ok: boolean; windowCount?: number } | void>;
  listCaptureSources?: () => Promise<DesktopCaptureSource[]>;
  selectCaptureSource?: (sourceId: string | null) => Promise<void>;
  getCloseBehavior?: () => Promise<DesktopCloseBehavior>;
  setCloseBehavior?: (behavior: DesktopCloseBehavior) => Promise<DesktopCloseBehavior>;
  onCloseRequested?: (handler: () => void) => () => void;
  respondCloseRequest?: (decision: {
    action: 'tray' | 'quit' | 'cancel';
    remember?: boolean;
  }) => Promise<void>;
  onCloseBehaviorChanged?: (handler: (behavior: DesktopCloseBehavior) => void) => () => void;
  onContextAction?: (handler: (payload: DesktopContextActionPayload) => void) => () => void;
  openDesktopPet?: (pet: DesktopPetPayload) => Promise<{ ok: boolean; open: boolean }>;
  updateDesktopPet?: (pet: DesktopPetPayload) => Promise<{ ok: boolean; open: boolean }>;
  closeDesktopPet?: () => Promise<{ ok: boolean; open: boolean }>;
  isDesktopPetOpen?: () => Promise<boolean>;
  onDesktopPetEvent?: (handler: (event: DesktopPetEvent) => void) => () => void;
  setWindowBackgroundColor?: (hex: string) => Promise<{ ok: boolean; color?: string } | void> | void;
  captureCurrentView?: () => Promise<{
    ok: boolean;
    dataUrl?: string;
    width?: number;
    height?: number;
    error?: string;
  }>;
  getTunnelStatus?: () => Promise<DesktopTunnelStatus>;
  startTunnel?: (opts?: {
    mode?: CloudflareTunnelMode;
    binaryPath?: string;
    customDomain?: string;
    tunnelToken?: string;
  }) => Promise<DesktopTunnelStatus>;
  stopTunnel?: () => Promise<DesktopTunnelStatus>;
  pickTunnelBinary?: () => Promise<string | null>;
  onTunnelStatusChanged?: (handler: (status: DesktopTunnelStatus) => void) => () => void;
}

export interface NetworkInfoResponse {
  port: number;
  webPort: number;
  lanUrls: string[];
  tailscaleUrls?: string[];
  publicUrl?: string | null;
  remoteAuthEnabled?: boolean;
  qrSvg: string | null;
}

export interface UIPreferences {
  locale?: AppLocale;
  fontScale: number;
  lineHeight: number;
  paperTint: 'warm' | 'ivory' | 'sage' | 'cool';
  highlightYellow?: string;
  defaultReasoningEffort: 'low' | 'medium' | 'high';
  closeBehavior: DesktopCloseBehavior;
}

export type UIActionEvent =
  | { type: 'open_plugin'; pluginId: string; cardId?: string }
  | { type: 'select_card'; cardId: string }
  | { type: 'compare_card'; cardId: string | null }
  | { type: 'set_theme'; theme: 'sketch-light' | 'chalk-dark' }
  | { type: 'set_bento_collapsed'; collapsed: boolean }
  | { type: 'toggle_fullscreen_card'; open: boolean }
  | { type: 'start_focus_timer'; minutes: number; label?: string }
  | { type: 'apply_preferences'; preferences: UIPreferences };

export interface CardRevision {
  revisionId: string;
  cardId: string;
  pluginId: string;
  content: string;
  title: string;
  summary: string;
  reason: string;
  createdAt: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicMcpServerConfig extends Omit<McpServerConfig, 'headers'> {
  headerKeys?: string[];
  hasHeaders?: boolean;
}

export interface McpServerStatus {
  id: string;
  name: string;
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  tools: Array<{ name: string; description: string }>;
  lastError?: string;
}

export interface DiagnosticErrorEntry {
  id: string;
  timestamp: string;
  source: 'frontend' | 'backend' | 'desktop';
  message: string;
  stack?: string;
}

export interface DiagnosticsBundle {
  generatedAt: string;
  appVersion: string;
  platform: string;
  nodeVersion: string;
  vaultDir: string;
  bootLogTail: string[];
  recentTraces: HarnessTraceEvent[];
  recentErrors: DiagnosticErrorEntry[];
  gitInfo?: {
    available: boolean;
    branch?: string;
    clean?: boolean;
    repoRoot?: string;
  };
}

export type SyncEntityKind = 'plugin' | 'card' | 'plan' | 'sticky' | 'chat' | 'annotation';

export interface SyncTombstone {
  kind: SyncEntityKind;
  id: string;
  pluginId?: string;
  deletedAt: string;
  rev: number;
}

export interface SyncSnapshotResponse {
  serverRev: number;
  generatedAt: string;
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  chatsByCard: Record<string, ChatMessage[]>;
  annotations: Record<string, InkAnnotationDoc>;
}

export interface SyncChangesResponse {
  serverRev: number;
  sinceRev: number;
  fullResyncRequired: boolean;
  plugins: KnowledgePluginManifest[];
  cards: KnowledgeCard[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  chatsByCard: Record<string, ChatMessage[]>;
  annotations: Record<string, InkAnnotationDoc>;
  tombstones: SyncTombstone[];
}

export interface SyncPushDeletion {
  kind: SyncEntityKind;
  id: string;
  pluginId?: string;
  deletedAt: string;
}

export interface SyncPushRequest {
  clientId?: string;
  baseRev?: number;
  plugins?: KnowledgePluginManifest[];
  cards?: KnowledgeCard[];
  plans?: StudyPlanItem[];
  stickies?: StickyNote[];
  chatsByCard?: Record<string, ChatMessage[]>;
  annotations?: InkAnnotationDoc[];
  deletions?: SyncPushDeletion[];
}

export interface SyncPushResponse {
  serverRev: number;
  applied: {
    plugins: number;
    cards: number;
    plans: number;
    stickies: number;
    chats: number;
    annotations: number;
    deletions: number;
  };
  skippedStale: number;
  mergedAnnotations: Record<string, InkAnnotationDoc>;
}

export interface LearnerMemoryDoc {
  content: string;
  updatedAt: string | null;
}

export type BatchJobStatus = 'running' | 'completed' | 'cancelled' | 'failed';

export interface BatchJobRecord {
  id: string;
  pluginId: string;
  title: string;
  status: BatchJobStatus;
  totalItems: number;
  completedItems: number;
  currentItem?: string;
  createdCardIds: string[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WidgetCommandPayload {
  cardId: string;
  command: string;
  args?: Record<string, unknown>;
  issuedAt: string;
}

export type SandboxLanguage = 'python' | 'javascript' | 'typescript' | 'cpp' | 'c';

export interface CodeSandboxRunRequest {
  language: SandboxLanguage;
  files: Record<string, string>;
  entry?: string;
  stdin?: string;
  timeoutMs?: number;
}

export interface CodeSandboxRunResult {
  ok: boolean;
  language: SandboxLanguage;
  runtime: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface CustomToolRunResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  parsed?: unknown;
  error?: string;
}

export interface WorkspaceStatePatch {
  kind:
    | 'plugin_created'
    | 'plugin_updated'
    | 'card_created'
    | 'card_updated'
    | 'card_deleted'
    | 'plan_created'
    | 'plan_updated'
    | 'plan_deleted'
    | 'sticky_created'
    | 'sticky_updated'
    | 'reference_linked'
    | 'references_updated'
    | 'skills_updated'
    | 'custom_tools_updated'
    | 'memory_updated'
    | 'widget_command'
    | 'jobs_updated'
    | 'ui_action';
  pluginId?: string;
  cardId?: string;
  plugin?: unknown;
  card?: unknown;
  sticky?: unknown;
  action?: UIActionEvent;
  payload?: unknown;
}

export type RuntimeMode = 'server' | 'standalone';

export interface RuntimeCapabilities {
  mode: RuntimeMode;
  canMountLocalDir: boolean;
  canRunPythonTools: boolean;
  canUseMcp: boolean;
  canSyncPeer: boolean;
  hasLocalImport: boolean;
  hasDirectByok: boolean;
}

export interface SyncCatalogPluginItem {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  icon: PluginIconKind;
  accent: AccentToken;
  cardCount: number;
  approxBytes: number;
  updatedAt: string;
}

export interface SyncCatalogResponse {
  serverRev: number;
  generatedAt: string;
  plugins: SyncCatalogPluginItem[];
  planCount: number;
  stickyCount: number;
}

export interface SyncFilterOptions {
  pluginIds?: string[];
  stripVideoFrames?: boolean;
}

export interface StorageCategoryStats {
  count: number;
  bytes: number;
}

export interface StorageBreakdown {
  plugins: StorageCategoryStats;
  cards: StorageCategoryStats;
  chats: StorageCategoryStats;
  annotations: StorageCategoryStats;
  references: StorageCategoryStats;
  blobs: StorageCategoryStats;
  totalBytes: number;
  quotaBytes?: number;
  usageBytes?: number;
}

export interface PeerSyncConfig {
  serverUrl: string;
  selectedPluginIds: string[] | null;
  stripVideoFrames: boolean;
  serverRev: number;
  lastSyncedAt: string | null;
}

export interface LocalReferenceRecord {
  key: string;
  pluginId: string;
  name: string;
  filename: string;
  ext: string;
  mimeType: string;
  size: number;
  source: 'uploaded' | 'web';
  sourceUrl?: string;
  sourceKind?: 'webpage' | 'llms-txt' | 'github';
  enabled: boolean;
  extractedText: string;
  pageCount?: number;
  hasBlob: boolean;
  uploadedAt: string;
  modifiedAt: string;
}

export * from './llm-catalog.js';
export * from './fsrs.js';
export * from './sync-merge.js';
export * from './prompt-core.js';
