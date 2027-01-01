import {
  PROVIDER_DEFAULT_BASE_URLS,
  PROVIDER_DEFAULT_MODELS,
  compactHistoryMessages,
  createInitialFsrsState,
  estimateTokens,
  formatTimeLabel,
  scheduleFsrsReview,
  type AgentChatRequest,
  type AppLocale,
  type AppSettings,
  type BatchJobRecord,
  type CardRevision,
  type ChatMessage,
  type ChatSessionSummary,
  type CloudflareTunnelConfig,
  type CodeSandboxRunRequest,
  type CodeSandboxRunResult,
  type CustomToolDefinition,
  type CustomToolRunResult,
  type DiagnosticErrorEntry,
  type DiagnosticsBundle,
  type ExtractCardsRequest,
  type ExtractCardsResponse,
  type ForgePluginRequest,
  type FSRSRating,
  type InkAnnotationDoc,
  type InkStroke,
  type KnowledgeCard,
  type KnowledgePluginManifest,
  type KnowledgePluginWithCards,
  type LearnerMemoryDoc,
  type LearningSkillDefinition,
  type LocalReferenceRecord,
  type McpServerStatus,
  type ModelEndpointConfig,
  type NetworkInfoResponse,
  type OSCommandRequest,
  type PetAiConfig,
  type PetChatRequest,
  type PetChatResponse,
  type PluginChatSessionsResponse,
  type ProviderKind,
  type PublicSettings,
  type RuntimeCapabilities,
  type StickyNote,
  type StudyPlanItem,
  type TranscriptionConfig,
  type UIPreferences,
  type VideoHighlightNote,
} from '@learning-os/shared';
import {
  DirectHttpTransport,
  extractLocalCardsFromReferences,
  fetchDirectAvailableModels,
  forgeLocalPlugin,
  generateDirectChatCompletion,
  resolveDirectEndpoint,
  runLocalAgentChat,
  runLocalOSCommand,
  testDirectEndpoint,
  type CreateLocalCardInput,
  type CreateLocalPlanInput,
  type CreateLocalPluginInput,
  type CreateLocalStickyInput,
  type LocalAgentHost,
  type LocalImportReferencesInput,
  type LocalLibrarySearchHit,
} from '../agent';
import * as localDb from '../storage/localDb';
import {
  importLocalBase64Files,
  importLocalFiles,
  importLocalWebUrl,
  resolveReferenceBlobUrl,
  resolveVideoFrameBlobUrl,
  revokeCardFrameBlobUrls,
  revokePluginBlobUrls,
  revokeReferenceBlobUrl,
} from '../storage/localImport';
import { getStoredLocale, tOs } from '../lib/i18nCore';
import {
  getServerReferenceRawUrl,
  getServerVideoFrameUrl,
  getStoredServerBaseUrl,
  normalizeServerBaseUrl,
  notifyOutboxChanged,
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

export const STANDALONE_CAPABILITIES: RuntimeCapabilities = {
  mode: 'standalone',
  canMountLocalDir: false,
  canRunPythonTools: false,
  canUseMcp: false,
  canSyncPeer: true,
  hasLocalImport: true,
  hasDirectByok: true,
};

const CLEAR_KEY_SENTINEL = '__CLEAR__';
const MAX_CONTEXT_TOKENS_CAP = 2_000_000;

const VALID_PROVIDERS = new Set<ProviderKind>([
  'deepseek',
  'openai-compatible',
  'openai',
  'anthropic',
  'google',
  'ollama',
]);

const VALID_CONTEXT_BUDGET_MODES = new Set(['agile', 'deep', 'max', 'custom']);
const VALID_PAPER_TINTS = new Set<UIPreferences['paperTint']>([
  'warm',
  'ivory',
  'sage',
  'cool',
]);
const VALID_EFFORTS = new Set<UIPreferences['defaultReasoningEffort']>([
  'low',
  'medium',
  'high',
]);

function generateLocalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && VALID_PROVIDERS.has(value as ProviderKind);
}

function maskApiKey(raw: string): { hasApiKey: boolean; apiKeyMasked: string } {
  const key = (raw || '').trim();
  if (!key) {
    return { hasApiKey: false, apiKeyMasked: '' };
  }
  if (key.length <= 8) {
    return { hasApiKey: true, apiKeyMasked: `${key.slice(0, 2)}****` };
  }
  return {
    hasApiKey: true,
    apiKeyMasked: `${key.slice(0, 4)}****${key.slice(-4)}`,
  };
}

export function buildDefaultLocalSettings(): AppSettings {
  return {
    theme: 'sketch-light',
    primary: {
      provider: 'deepseek',
      apiKey: '',
      baseUrl: PROVIDER_DEFAULT_BASE_URLS.deepseek || 'https://api.deepseek.com/v1',
      model: PROVIDER_DEFAULT_MODELS.deepseek.primary || 'deepseek-chat',
    },
    reasoner: {
      enabled: false,
      provider: 'deepseek',
      apiKey: '',
      baseUrl: PROVIDER_DEFAULT_BASE_URLS.deepseek || 'https://api.deepseek.com/v1',
      model: PROVIDER_DEFAULT_MODELS.deepseek.reasoner || 'deepseek-reasoner',
    },
    vision: {
      enabled: false,
      provider: 'openai',
      apiKey: '',
      baseUrl: PROVIDER_DEFAULT_BASE_URLS.openai || 'https://api.openai.com/v1',
      model: PROVIDER_DEFAULT_MODELS.openai.vision || 'gpt-4o-mini',
    },
    transcription: {
      enabled: false,
      provider: 'openai-compatible',
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: 'whisper-1',
    },
    remoteAccess: {
      enabled: false,
      publicUrl: '',
      accessToken: '',
    },
    tunnel: {
      mode: 'named',
      autoStart: false,
      binaryPath: '',
      tunnelToken: '',
      customDomain: '',
    },
    petAi: {
      enabled: false,
      usePrimaryApi: true,
      provider: 'openai-compatible',
      baseUrl: '',
      model: '',
      apiKey: '',
      personaPrompt: '',
      autoReact: false,
    },
    compactionThresholdPct: 75,
    maxContextTokens: 128_000,
    permissionGateEnabled: false,
    contextBudgetMode: 'agile',
    strictSourceGrounding: false,
  };
}

export function toPublicSettings(s: AppSettings): PublicSettings {
  const primaryMask = maskApiKey(s.primary.apiKey);
  const reasonerMask = maskApiKey(s.reasoner.apiKey);
  const visionMask = maskApiKey(s.vision.apiKey);
  const transcriptionCfg: TranscriptionConfig = s.transcription ?? {
    enabled: false,
    provider: 'openai-compatible',
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'whisper-1',
  };
  const transcriptionMask = maskApiKey(transcriptionCfg.apiKey);
  const remoteCfg = s.remoteAccess ?? {
    enabled: false,
    publicUrl: '',
    accessToken: '',
  };
  const remoteMask = maskApiKey(remoteCfg.accessToken);
  const tunnelCfg: CloudflareTunnelConfig = s.tunnel ?? {
    mode: 'named',
    autoStart: false,
    binaryPath: '',
    tunnelToken: '',
    customDomain: '',
  };
  const tunnelMask = maskApiKey(tunnelCfg.tunnelToken);
  const petAiCfg: PetAiConfig = s.petAi ?? {
    enabled: false,
    usePrimaryApi: true,
    provider: 'openai-compatible',
    baseUrl: '',
    model: '',
    apiKey: '',
    personaPrompt: '',
    autoReact: false,
  };
  const petAiMask = maskApiKey(petAiCfg.apiKey);

  return {
    theme: s.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light',
    primary: {
      provider: s.primary.provider,
      baseUrl: s.primary.baseUrl,
      model: s.primary.model,
      ...primaryMask,
    },
    reasoner: {
      enabled: Boolean(s.reasoner.enabled),
      provider: s.reasoner.provider,
      baseUrl: s.reasoner.baseUrl,
      model: s.reasoner.model,
      ...reasonerMask,
    },
    vision: {
      enabled: Boolean(s.vision.enabled),
      provider: s.vision.provider,
      baseUrl: s.vision.baseUrl,
      model: s.vision.model,
      ...visionMask,
    },
    transcription: {
      enabled: Boolean(transcriptionCfg.enabled),
      provider: transcriptionCfg.provider,
      baseUrl: transcriptionCfg.baseUrl,
      model: transcriptionCfg.model,
      ...transcriptionMask,
    },
    remoteAccess: {
      enabled: Boolean(remoteCfg.enabled),
      publicUrl: remoteCfg.publicUrl,
      hasAccessToken: remoteMask.hasApiKey,
      accessTokenMasked: remoteMask.apiKeyMasked,
    },
    tunnel: {
      mode: tunnelCfg.mode === 'quick' ? 'quick' : 'named',
      autoStart: Boolean(tunnelCfg.autoStart),
      binaryPath: tunnelCfg.binaryPath,
      hasTunnelToken: tunnelMask.hasApiKey,
      tunnelTokenMasked: tunnelMask.apiKeyMasked,
      customDomain: tunnelCfg.customDomain,
    },
    petAi: {
      enabled: Boolean(petAiCfg.enabled),
      usePrimaryApi: petAiCfg.usePrimaryApi !== false,
      provider: petAiCfg.provider,
      baseUrl: petAiCfg.baseUrl,
      model: petAiCfg.model,
      ...petAiMask,
      personaPrompt: petAiCfg.personaPrompt,
      autoReact: Boolean(petAiCfg.autoReact),
    },
    compactionThresholdPct: s.compactionThresholdPct,
    maxContextTokens: s.maxContextTokens,
    permissionGateEnabled: s.permissionGateEnabled,
    ...(s.primaryModelContextLimit !== undefined
      ? { primaryModelContextLimit: s.primaryModelContextLimit }
      : {}),
    ...(s.primarySupportsVision !== undefined
      ? { primarySupportsVision: s.primarySupportsVision }
      : {}),
    ...(s.contextBudgetMode !== undefined
      ? { contextBudgetMode: s.contextBudgetMode }
      : {}),
    ...(s.strictSourceGrounding !== undefined
      ? { strictSourceGrounding: s.strictSourceGrounding }
      : {}),
  };
}

export function getBuiltinSkills(locale: AppLocale): LearningSkillDefinition[] {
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

function toReferenceFileItem(rec: LocalReferenceRecord): ReferenceFileItem {
  return {
    id: rec.key,
    pluginId: rec.pluginId,
    name: rec.name,
    filename: rec.filename,
    ext: rec.ext,
    size: rec.size,
    sizeBytes: rec.size,
    source: rec.source,
    sourceUrl: rec.sourceUrl,
    sourceKind: rec.sourceKind,
    enabled: rec.enabled,
    modifiedAt: rec.modifiedAt,
    uploadedAt: rec.uploadedAt,
  };
}

function buildDefaultLocalPreferences(locale?: AppLocale): UIPreferences {
  return {
    locale: locale ?? getStoredLocale(),
    fontScale: 1,
    lineHeight: 1.72,
    paperTint: 'warm',
    highlightYellow: '#FFE77A',
    defaultReasoningEffort: 'medium',
    closeBehavior: 'ask',
  };
}

function normalizeLocalPreferences(
  input?: Partial<UIPreferences> | null,
  base: UIPreferences = buildDefaultLocalPreferences(),
): UIPreferences {
  const fontScale =
    typeof input?.fontScale === 'number' && Number.isFinite(input.fontScale)
      ? Math.round(Math.min(1.35, Math.max(0.85, input.fontScale)) * 100) / 100
      : base.fontScale;
  const lineHeight =
    typeof input?.lineHeight === 'number' && Number.isFinite(input.lineHeight)
      ? Math.round(Math.min(2.0, Math.max(1.45, input.lineHeight)) * 100) / 100
      : base.lineHeight;
  const paperTint =
    input?.paperTint && VALID_PAPER_TINTS.has(input.paperTint)
      ? input.paperTint
      : base.paperTint;
  const highlightYellow =
    typeof input?.highlightYellow === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(input.highlightYellow.trim())
      ? input.highlightYellow.trim().toUpperCase()
      : base.highlightYellow;
  const defaultReasoningEffort =
    input?.defaultReasoningEffort && VALID_EFFORTS.has(input.defaultReasoningEffort)
      ? input.defaultReasoningEffort
      : base.defaultReasoningEffort;
  const locale: AppLocale | undefined =
    input?.locale === 'en' || input?.locale === 'zh-CN' ? input.locale : base.locale;
  const closeBehavior =
    input?.closeBehavior === 'ask' ||
    input?.closeBehavior === 'tray' ||
    input?.closeBehavior === 'quit'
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

function parseTimestampSec(token: string): number | null {
  const parts = token
    .trim()
    .split(':')
    .map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function chunkTranscriptDeterministically(
  transcriptText: string,
  chunkMinutes = 5,
): VideoHighlightNote[] {
  const chunkSec = Math.max(60, Math.round((chunkMinutes || 5) * 60));
  const lines = transcriptText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const buckets = new Map<number, { startSec: number; lines: string[] }>();
  let fallbackSec = 0;

  for (const line of lines) {
    const match = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/.exec(line);
    const ts = match ? parseTimestampSec(match[1]) : null;
    const text = match ? match[2].trim() : line;
    const effectiveSec = ts ?? fallbackSec;
    if (ts === null) {
      fallbackSec += 20;
    } else {
      fallbackSec = ts + 10;
    }
    const bucketIdx = Math.floor(effectiveSec / chunkSec);
    const existing = buckets.get(bucketIdx);
    if (existing) {
      if (text) existing.lines.push(text);
    } else {
      buckets.set(bucketIdx, {
        startSec: effectiveSec,
        lines: text ? [text] : [],
      });
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, bucket], idx) => {
      const joined = bucket.lines.join(' ').replace(/\s+/g, ' ').trim();
      const titleBase = joined.slice(0, 28) || `Segment ${idx + 1}`;
      return {
        id: generateLocalId('vnote'),
        timestampSec: bucket.startSec,
        timeLabel: formatTimeLabel(bucket.startSec),
        title: titleBase.length < joined.length ? `${titleBase}…` : titleBase,
        summary: joined.slice(0, 260) || titleBase,
      };
    });
}

function buildDemoInteractiveFsrsHtml(locale: AppLocale): string {
  const isEn = locale === 'en';
  return `<!DOCTYPE html>
<html lang="${isEn ? 'en' : 'zh-CN'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 14px; font-family: system-ui, sans-serif; background: #FAF6EC; color: #1E1D1B; }
  .card { background: #FFFDF8; border: 2px solid #1E1D1B; border-radius: 14px; padding: 14px; box-shadow: 3px 3px 0 #1E1D1B; }
  h2 { margin: 0 0 6px; font-size: 16px; }
  p { margin: 0 0 12px; font-size: 12.5px; color: #43403A; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; }
  label { font-size: 12px; font-weight: 800; display: flex; align-items: center; gap: 6px; }
  input[type="range"] { accent-color: #1E1D1B; }
  svg { width: 100%; height: 170px; background: #F7FBF5; border: 2px solid #1E1D1B; border-radius: 10px; display: block; }
  .pill { display: inline-block; padding: 2px 8px; border: 1.5px solid #1E1D1B; border-radius: 999px; background: #FDF0C4; font-size: 11.5px; font-weight: 800; }
</style>
</head>
<body>
  <div class="card">
    <h2>${isEn ? 'FSRS Retention Curve Lab' : 'FSRS 记忆保持率交互实验'}</h2>
    <p>${isEn ? 'Drag stability (days) to see how recall probability decays over 30 days.' : '拖动记忆稳定性（天），实时观察 30 天内回忆概率衰减曲线。'}</p>
    <div class="row">
      <label>${isEn ? 'Stability S:' : '稳定性 S：'}<input id="stab" type="range" min="1" max="30" value="7" /><span id="stabVal" class="pill">7d</span></label>
      <span id="day7" class="pill"></span>
    </div>
    <svg id="chart" viewBox="0 0 360 170"></svg>
  </div>
  <script>
    const stabEl = document.getElementById('stab');
    const stabVal = document.getElementById('stabVal');
    const day7 = document.getElementById('day7');
    const chart = document.getElementById('chart');
    function recall(t, s) { return Math.pow(1 + t / (9 * s), -1); }
    function draw() {
      const s = Number(stabEl.value);
      stabVal.textContent = s + 'd';
      const r7 = Math.round(recall(7, s) * 100);
      day7.textContent = '${isEn ? 'Day 7 Recall' : '第 7 天保持率'}: ' + r7 + '%';
      let pts = [];
      for (let d = 0; d <= 30; d++) {
        const x = 24 + (d / 30) * 316;
        const y = 148 - recall(d, s) * 124;
        pts.push(x.toFixed(1) + ',' + y.toFixed(1));
      }
      chart.innerHTML =
        '<line x1="24" y1="24" x2="24" y2="148" stroke="#1E1D1B" stroke-width="2" />' +
        '<line x1="24" y1="148" x2="340" y2="148" stroke="#1E1D1B" stroke-width="2" />' +
        '<line x1="24" y1="' + (148 - 0.9 * 124).toFixed(1) + '" x2="340" y2="' + (148 - 0.9 * 124).toFixed(1) + '" stroke="#147A4E" stroke-dasharray="4 4" stroke-width="1.5" />' +
        '<polyline fill="none" stroke="#1D4ED8" stroke-width="3" points="' + pts.join(' ') + '" />';
    }
    stabEl.addEventListener('input', draw);
    draw();
  </script>
</body>
</html>`;
}

export class LocalWorkspaceDriver implements WorkspaceDriver {
  readonly mode = 'standalone' as const;
  readonly capabilities: RuntimeCapabilities = STANDALONE_CAPABILITIES;

  private async enqueue(item: localDb.LocalOutboxItem): Promise<void> {
    await localDb.enqueueLocalOutbox(item);
    notifyOutboxChanged();
  }

  async getRawSettings(): Promise<AppSettings> {
    const defaults = buildDefaultLocalSettings();
    const stored = await localDb.getLocalSettings();
    if (!stored) return defaults;

    return {
      theme: stored.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light',
      primary: {
        provider: isProviderKind(stored.primary?.provider)
          ? stored.primary.provider
          : defaults.primary.provider,
        apiKey: typeof stored.primary?.apiKey === 'string' ? stored.primary.apiKey : '',
        baseUrl:
          typeof stored.primary?.baseUrl === 'string' && stored.primary.baseUrl.trim()
            ? stored.primary.baseUrl.trim()
            : defaults.primary.baseUrl,
        model:
          typeof stored.primary?.model === 'string' && stored.primary.model.trim()
            ? stored.primary.model.trim()
            : defaults.primary.model,
      },
      reasoner: {
        enabled: Boolean(stored.reasoner?.enabled),
        provider: isProviderKind(stored.reasoner?.provider)
          ? stored.reasoner.provider
          : defaults.reasoner.provider,
        apiKey: typeof stored.reasoner?.apiKey === 'string' ? stored.reasoner.apiKey : '',
        baseUrl:
          typeof stored.reasoner?.baseUrl === 'string' && stored.reasoner.baseUrl.trim()
            ? stored.reasoner.baseUrl.trim()
            : defaults.reasoner.baseUrl,
        model:
          typeof stored.reasoner?.model === 'string' && stored.reasoner.model.trim()
            ? stored.reasoner.model.trim()
            : defaults.reasoner.model,
      },
      vision: {
        enabled: Boolean(stored.vision?.enabled),
        provider: isProviderKind(stored.vision?.provider)
          ? stored.vision.provider
          : defaults.vision.provider,
        apiKey: typeof stored.vision?.apiKey === 'string' ? stored.vision.apiKey : '',
        baseUrl:
          typeof stored.vision?.baseUrl === 'string'
            ? stored.vision.baseUrl.trim()
            : defaults.vision.baseUrl,
        model:
          typeof stored.vision?.model === 'string'
            ? stored.vision.model.trim()
            : defaults.vision.model,
      },
      transcription: {
        enabled: Boolean(stored.transcription?.enabled),
        provider:
          stored.transcription?.provider === 'local-whisper'
            ? 'local-whisper'
            : 'openai-compatible',
        apiKey:
          typeof stored.transcription?.apiKey === 'string'
            ? stored.transcription.apiKey
            : '',
        baseUrl:
          typeof stored.transcription?.baseUrl === 'string'
            ? stored.transcription.baseUrl.trim()
            : defaults.transcription!.baseUrl,
        model:
          typeof stored.transcription?.model === 'string'
            ? stored.transcription.model.trim()
            : defaults.transcription!.model,
      },
      remoteAccess: {
        enabled: Boolean(stored.remoteAccess?.enabled),
        publicUrl:
          typeof stored.remoteAccess?.publicUrl === 'string'
            ? stored.remoteAccess.publicUrl.trim()
            : '',
        accessToken:
          typeof stored.remoteAccess?.accessToken === 'string'
            ? stored.remoteAccess.accessToken
            : '',
      },
      compactionThresholdPct:
        typeof stored.compactionThresholdPct === 'number' &&
        Number.isFinite(stored.compactionThresholdPct)
          ? Math.min(95, Math.max(30, stored.compactionThresholdPct))
          : defaults.compactionThresholdPct,
      maxContextTokens:
        typeof stored.maxContextTokens === 'number' &&
        Number.isFinite(stored.maxContextTokens)
          ? Math.min(MAX_CONTEXT_TOKENS_CAP, Math.max(4000, Math.round(stored.maxContextTokens)))
          : defaults.maxContextTokens,
      permissionGateEnabled:
        typeof stored.permissionGateEnabled === 'boolean'
          ? stored.permissionGateEnabled
          : defaults.permissionGateEnabled,
      ...(typeof stored.primaryModelContextLimit === 'number' &&
      Number.isFinite(stored.primaryModelContextLimit) &&
      stored.primaryModelContextLimit > 0
        ? {
            primaryModelContextLimit: Math.min(
              MAX_CONTEXT_TOKENS_CAP,
              Math.max(4000, Math.round(stored.primaryModelContextLimit)),
            ),
          }
        : {}),
      ...(typeof stored.primarySupportsVision === 'boolean'
        ? { primarySupportsVision: stored.primarySupportsVision }
        : {}),
      ...(typeof stored.contextBudgetMode === 'string' &&
      VALID_CONTEXT_BUDGET_MODES.has(stored.contextBudgetMode)
        ? { contextBudgetMode: stored.contextBudgetMode }
        : {}),
      ...(typeof stored.strictSourceGrounding === 'boolean'
        ? { strictSourceGrounding: stored.strictSourceGrounding }
        : {}),
    };
  }

  private createAgentHost(): LocalAgentHost {
    return {
      listPlugins: () => localDb.listPluginsWithCards(),
      getPlugin: (pluginId) => localDb.getPluginWithCards(pluginId),
      createPlugin: async (input: CreateLocalPluginInput) => {
        const now = new Date().toISOString();
        const manifest: KnowledgePluginManifest = {
          id: input.id?.trim() || generateLocalId('plug'),
          name: input.name.trim(),
          shortName: input.shortName.trim() || input.name.trim().slice(0, 8),
          tagline: input.tagline.trim(),
          icon: input.icon,
          accent: input.accent,
          tutorPersona: input.tutorPersona.trim(),
          systemPrompt: input.systemPrompt.trim(),
          createdAt: now,
          updatedAt: now,
        };
        const saved = await localDb.savePluginManifest(manifest);
        await this.enqueue({
          key: `plugin:${saved.id}`,
          kind: 'plugin_upsert',
          plugin: saved,
          updatedAt: saved.updatedAt,
        });
        return saved;
      },
      updatePlugin: async (pluginId, patch) => {
        const existing = await localDb.getPluginManifest(pluginId);
        if (!existing) return null;
        const now = new Date().toISOString();
        const updated: KnowledgePluginManifest = {
          ...existing,
          ...patch,
          id: existing.id,
          createdAt: existing.createdAt,
          updatedAt: now,
        };
        const saved = await localDb.savePluginManifest(updated);
        await this.enqueue({
          key: `plugin:${saved.id}`,
          kind: 'plugin_upsert',
          plugin: saved,
          updatedAt: saved.updatedAt,
        });
        return saved;
      },
      getCard: (pluginId, cardId) => localDb.getCard(pluginId, cardId),
      createCard: async (pluginId, input: CreateLocalCardInput) => {
        return this.createCard(pluginId, input);
      },
      updateCard: async (pluginId, cardId, patch) => {
        const existing = await localDb.getCard(pluginId, cardId);
        if (!existing) return null;
        return this.updateCard(pluginId, cardId, patch);
      },
      deleteCard: async (pluginId, cardId) => {
        const existing = await localDb.getCard(pluginId, cardId);
        if (!existing) return false;
        await this.deleteCard(pluginId, cardId);
        return true;
      },
      listPlans: () => localDb.listPlans(),
      createPlan: async (input: CreateLocalPlanInput) => {
        const now = new Date().toISOString();
        const plan: StudyPlanItem = {
          id: generateLocalId('plan'),
          text: input.text.trim(),
          done: Boolean(input.done),
          estimatedMinutes: input.estimatedMinutes || 10,
          pluginId: input.pluginId,
          cardId: input.cardId,
          dueDate: input.dueDate,
          createdAt: now,
        };
        const saved = await localDb.savePlan(plan);
        await this.enqueue({
          key: `plan:${saved.id}`,
          kind: 'plan_upsert',
          plan: saved,
          updatedAt: now,
        });
        return saved;
      },
      updatePlan: async (planId, patch) => {
        const existing = await localDb.getPlan(planId);
        if (!existing) return null;
        return this.updatePlan(planId, patch);
      },
      deletePlan: async (planId) => {
        const existing = await localDb.getPlan(planId);
        if (!existing) return false;
        await this.deletePlan(planId);
        return true;
      },
      listStickies: () => localDb.listStickies(),
      createSticky: async (input: CreateLocalStickyInput) => {
        return this.createSticky(input);
      },
      updateSticky: async (stickyId, patch) => {
        const existing = await localDb.getSticky(stickyId);
        if (!existing) return null;
        return this.updateSticky(stickyId, patch);
      },
      getAnnotationDoc: (targetKey) => localDb.getAnnotation(targetKey),
      listAnnotationDocsByPrefix: (prefix) => localDb.listAnnotationsByPrefix(prefix),
      getChatMessages: (scopeId) => localDb.getChatMessages(scopeId),
      getActiveChatSessionId: async (scopeId) => {
        const res = await localDb.listChatSessions(scopeId);
        return res.activeSessionId;
      },
      saveChatMessages: async (scopeId, messages) => {
        await localDb.saveChatMessages(scopeId, messages);
        const now = new Date().toISOString();
        await this.enqueue({
          key: `chat:${scopeId}`,
          kind: 'chat_upsert',
          scopeId,
          cardId: scopeId,
          messages,
          updatedAt: now,
        });
      },
      listReferences: (pluginId) => localDb.listReferences(pluginId),
      getReference: (pluginId, name) => localDb.getReference(pluginId, name),
      searchLocalLibrary: async (
        pluginIdOrStar,
        query,
        limit = 8,
      ): Promise<LocalLibrarySearchHit[]> => {
        const hits = await localDb.searchLocalLibrary(pluginIdOrStar, query, limit);
        return hits.map((h) => ({
          kind: h.kind,
          pluginId: h.pluginId,
          cardId: h.cardId,
          refName: h.kind === 'reference' ? h.sourceName : undefined,
          title: h.title,
          snippet: h.snippet,
          score: h.score,
          location: h.location,
        }));
      },
      importReferences: async (
        pluginId: string,
        input: LocalImportReferencesInput,
      ): Promise<LocalReferenceRecord[]> => {
        const imported: LocalReferenceRecord[] = [];
        if (input.uploadedFiles && input.uploadedFiles.length > 0) {
          const files = await importLocalBase64Files(pluginId, input.uploadedFiles);
          imported.push(...files);
        }
        if (input.webUrls && input.webUrls.length > 0) {
          for (const entry of input.webUrls) {
            if (!entry?.url?.trim()) continue;
            const rec = await importLocalWebUrl(
              pluginId,
              entry.url.trim(),
              entry.kind,
              DirectHttpTransport.fetchText,
            );
            imported.push(rec);
          }
        }
        return imported;
      },
      getLearnerMemory: () => localDb.getLearnerMemory(),
      saveLearnerMemory: (content) => localDb.saveLearnerMemory(content),
      getLocale: async () => {
        const prefs = await localDb.getLocalPreferences();
        return prefs?.locale ?? getStoredLocale();
      },
      resolveSkill: async (command, locale) => {
        const cleaned = command.trim().toLowerCase();
        if (!cleaned) return null;
        const all = await this.fetchSkills(locale);
        return (
          all.find(
            (s) =>
              s.command.toLowerCase() === cleaned ||
              s.command.toLowerCase() === `/${cleaned.replace(/^\/+/, '')}`,
          ) ?? null
        );
      },
    };
  }

  // -------------------- Plugins & Cards --------------------

  async fetchPlugins(): Promise<KnowledgePluginWithCards[]> {
    return localDb.listPluginsWithCards();
  }

  async deletePlugin(pluginId: string): Promise<{ ok: boolean }> {
    const now = new Date().toISOString();
    revokePluginBlobUrls(pluginId);
    await localDb.pruneLocalPlugin(pluginId);

    // Enqueue an intentional deletion tombstone (unlike pruneLocalPlugin)
    await this.enqueue({
      key: `plugin:${pluginId}`,
      kind: 'plugin_delete',
      id: pluginId,
      deletedAt: now,
    });

    const syncConfig = await localDb.getSyncConfig();
    if (syncConfig.selectedPluginIds !== null) {
      await localDb.saveSyncConfig({
        selectedPluginIds: syncConfig.selectedPluginIds.filter((id) => id !== pluginId),
      });
    }

    return { ok: true };
  }

  async createCard(pluginId: string, input: CreateCardInput): Promise<KnowledgeCard> {
    const existingCards = await localDb.listCardsByPlugin(pluginId);
    const now = new Date().toISOString();
    const card: KnowledgeCard = {
      id: generateLocalId('card'),
      pluginId,
      title: input.title.trim(),
      tag: input.tag.trim() || 'NOTE',
      bentoSpan: input.bentoSpan ?? 'square',
      accent: input.accent ?? 'cream',
      estimatedMinutes: input.estimatedMinutes ?? 5,
      summary: input.summary.trim(),
      renderKind: input.renderKind ?? 'markdown',
      content: input.content,
      ...(input.videoMeta ? { videoMeta: input.videoMeta } : {}),
      ...(input.pdfMeta ? { pdfMeta: input.pdfMeta } : {}),
      ...(input.originChat ? { originChat: input.originChat } : {}),
      fsrs: createInitialFsrsState(),
      order: existingCards.length,
      createdAt: now,
      updatedAt: now,
    };

    const saved = await localDb.saveCard(card);
    await this.enqueue({
      key: `card:${saved.id}`,
      kind: 'card_upsert',
      pluginId,
      card: saved,
      updatedAt: saved.updatedAt,
    });
    return saved;
  }

  async updateCard(
    pluginId: string,
    cardId: string,
    patch: Partial<KnowledgeCard>,
  ): Promise<KnowledgeCard> {
    const existing = await localDb.getCard(pluginId, cardId);
    if (!existing) {
      throw new Error(`Card not found: ${cardId}`);
    }
    const now = new Date().toISOString();
    const next: KnowledgeCard = {
      ...existing,
      ...patch,
      id: existing.id,
      pluginId: existing.pluginId,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    const saved = await localDb.saveCard(next);
    await this.enqueue({
      key: `card:${saved.id}`,
      kind: 'card_upsert',
      pluginId,
      card: saved,
      updatedAt: saved.updatedAt,
    });
    return saved;
  }

  async reorderCards(pluginId: string, orderedIds: string[]): Promise<KnowledgeCard[]> {
    const current = await localDb.listCardsByPlugin(pluginId);
    const map = new Map(current.map((c) => [c.id, c]));
    const now = new Date().toISOString();
    const ordered: KnowledgeCard[] = [];
    const seen = new Set<string>();

    for (const id of orderedIds) {
      const card = map.get(id);
      if (card && !seen.has(id)) {
        seen.add(id);
        ordered.push(card);
      }
    }
    for (const card of current) {
      if (!seen.has(card.id)) {
        ordered.push(card);
      }
    }

    const updatedCards: KnowledgeCard[] = [];
    const changedCards: KnowledgeCard[] = [];
    ordered.forEach((card, idx) => {
      if (card.order !== idx) {
        const nextCard: KnowledgeCard = { ...card, order: idx, updatedAt: now };
        updatedCards.push(nextCard);
        changedCards.push(nextCard);
      } else {
        updatedCards.push(card);
      }
    });

    if (changedCards.length > 0) {
      const saved = await localDb.saveCardsBatch(changedCards);
      for (const card of saved) {
        await this.enqueue({
          key: `card:${card.id}`,
          kind: 'card_upsert',
          pluginId,
          card,
          updatedAt: card.updatedAt,
        });
      }
    }

    return updatedCards;
  }

  async reviewCard(
    pluginId: string,
    cardId: string,
    rating: 1 | 2 | 3 | 4,
  ): Promise<KnowledgeCard> {
    const existing = await localDb.getCard(pluginId, cardId);
    if (!existing) {
      throw new Error(`Card not found: ${cardId}`);
    }
    const nowDate = new Date();
    const nextFsrs = scheduleFsrsReview(existing.fsrs, rating as FSRSRating, nowDate);
    return this.updateCard(pluginId, cardId, { fsrs: nextFsrs });
  }

  async deleteCard(
    pluginId: string,
    cardId: string,
    opts?: { permanent?: boolean },
  ): Promise<{ ok: boolean }> {
    if (opts?.permanent) {
      return this.permanentlyDeleteCard(pluginId, cardId);
    }
    await this.trashCard(pluginId, cardId);
    return { ok: true };
  }

  async listTrashedCards(pluginId: string): Promise<KnowledgeCard[]> {
    return localDb.listTrashedCards(pluginId);
  }

  async trashCard(pluginId: string, cardId: string): Promise<KnowledgeCard> {
    const trashed = await localDb.trashCard(pluginId, cardId);
    if (!trashed) {
      throw new Error(`Card not found: ${cardId}`);
    }
    await this.enqueue({
      key: `card:${trashed.id}`,
      kind: 'card_upsert',
      pluginId,
      card: trashed,
      updatedAt: trashed.updatedAt,
    });
    return trashed;
  }

  async restoreCard(pluginId: string, cardId: string): Promise<KnowledgeCard> {
    const restored = await localDb.restoreCard(pluginId, cardId);
    if (!restored) {
      throw new Error(`Card not found: ${cardId}`);
    }
    await this.enqueue({
      key: `card:${restored.id}`,
      kind: 'card_upsert',
      pluginId,
      card: restored,
      updatedAt: restored.updatedAt,
    });
    return restored;
  }

  async permanentlyDeleteCard(
    pluginId: string,
    cardId: string,
  ): Promise<{ ok: boolean }> {
    const now = new Date().toISOString();
    revokeCardFrameBlobUrls(pluginId, cardId);
    const ok = await localDb.permanentlyDeleteCard(pluginId, cardId);
    await this.enqueue({
      key: `card:${cardId}`,
      kind: 'card_delete',
      pluginId,
      id: cardId,
      deletedAt: now,
    });
    return { ok };
  }

  async emptyTrash(pluginId: string): Promise<{ ok: boolean; purged: number }> {
    const now = new Date().toISOString();
    const { purged, deletedCardIds } = await localDb.emptyTrash(pluginId);
    for (const cardId of deletedCardIds) {
      revokeCardFrameBlobUrls(pluginId, cardId);
      await this.enqueue({
        key: `card:${cardId}`,
        kind: 'card_delete',
        pluginId,
        id: cardId,
        deletedAt: now,
      });
    }
    return { ok: true, purged };
  }

  async listCardRevisions(_pluginId: string, _cardId: string): Promise<CardRevision[]> {
    return [];
  }

  async rollbackCardRevision(
    _pluginId: string,
    _cardId: string,
    _revisionId: string,
  ): Promise<KnowledgeCard> {
    throw new Error('Card revision history is only available in desktop server mode.');
  }

  // -------------------- Plans --------------------

  async fetchPlans(): Promise<StudyPlanItem[]> {
    return localDb.listPlans();
  }

  async createPlan(input: CreatePlanInput): Promise<StudyPlanItem> {
    const now = new Date().toISOString();
    const plan: StudyPlanItem = {
      id: generateLocalId('plan'),
      text: input.text.trim(),
      done: false,
      estimatedMinutes: input.estimatedMinutes ?? 10,
      pluginId: input.pluginId,
      cardId: input.cardId,
      dueDate: input.dueDate,
      createdAt: now,
    };
    const saved = await localDb.savePlan(plan);
    await this.enqueue({
      key: `plan:${saved.id}`,
      kind: 'plan_upsert',
      plan: saved,
      updatedAt: now,
    });
    return saved;
  }

  async updatePlan(id: string, patch: Partial<StudyPlanItem>): Promise<StudyPlanItem> {
    const existing = await localDb.getPlan(id);
    if (!existing) {
      throw new Error(`Plan not found: ${id}`);
    }
    const now = new Date().toISOString();
    const next: StudyPlanItem = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
    };
    const saved = await localDb.savePlan(next);
    await this.enqueue({
      key: `plan:${saved.id}`,
      kind: 'plan_upsert',
      plan: saved,
      updatedAt: now,
    });
    return saved;
  }

  async deletePlan(id: string): Promise<void> {
    const now = new Date().toISOString();
    await localDb.deletePlan(id);
    await this.enqueue({
      key: `plan:${id}`,
      kind: 'plan_delete',
      id,
      deletedAt: now,
    });
  }

  // -------------------- Stickies --------------------

  async fetchStickies(): Promise<StickyNote[]> {
    return localDb.listStickies();
  }

  async createSticky(input: CreateStickyInput): Promise<StickyNote> {
    const now = new Date().toISOString();
    const sticky: StickyNote = {
      id: generateLocalId('sticky'),
      title: input.title.trim(),
      text: input.text,
      accent: input.accent ?? 'cream',
      pinned: input.pinned,
      pluginId: input.pluginId,
      cardId: input.cardId,
      createdAt: now,
      updatedAt: now,
    };
    const saved = await localDb.saveSticky(sticky);
    await this.enqueue({
      key: `sticky:${saved.id}`,
      kind: 'sticky_upsert',
      sticky: saved,
      updatedAt: saved.updatedAt,
    });
    return saved;
  }

  async updateSticky(id: string, patch: Partial<StickyNote>): Promise<StickyNote> {
    const existing = await localDb.getSticky(id);
    if (!existing) {
      throw new Error(`Sticky note not found: ${id}`);
    }
    const now = new Date().toISOString();
    const next: StickyNote = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    const saved = await localDb.saveSticky(next);
    await this.enqueue({
      key: `sticky:${saved.id}`,
      kind: 'sticky_upsert',
      sticky: saved,
      updatedAt: saved.updatedAt,
    });
    return saved;
  }

  async deleteSticky(id: string): Promise<void> {
    const now = new Date().toISOString();
    await localDb.deleteSticky(id);
    await this.enqueue({
      key: `sticky:${id}`,
      kind: 'sticky_delete',
      id,
      deletedAt: now,
    });
  }

  // -------------------- Chats & Multi-Session --------------------

  async fetchChatHistory(scopeId: string): Promise<ChatMessage[]> {
    return localDb.getChatMessages(scopeId);
  }

  async clearChatHistory(
    scopeId: string,
    archive = true,
  ): Promise<ClearChatHistoryResponse> {
    const now = new Date().toISOString();
    if (archive) {
      const res = await localDb.startNewChatSession(scopeId);
      await this.enqueue({
        key: `chat:${scopeId}`,
        kind: 'chat_delete',
        scopeId,
        deletedAt: now,
      });
      return { ok: true, sessions: res.sessions };
    }
    await localDb.deleteChatScope(scopeId);
    await this.enqueue({
      key: `chat:${scopeId}`,
      kind: 'chat_delete',
      scopeId,
      deletedAt: now,
    });
    return { ok: true, sessions: [] };
  }

  async fetchChatSessions(scopeId: string): Promise<ChatSessionsListResponse> {
    return localDb.listChatSessions(scopeId);
  }

  async fetchPluginChatSessions(pluginId: string): Promise<PluginChatSessionsResponse> {
    const res = await localDb.listPluginChatSessions(pluginId);
    if (res) return res;
    return {
      pluginId,
      pluginScopeId: `plugin-${pluginId}`,
      groups: [],
    };
  }

  async startNewChatSession(
    scopeId: string,
    title?: string,
  ): Promise<ChatSessionMutationResponse> {
    const res = await localDb.startNewChatSession(scopeId, title);
    return {
      session: res.session ?? null,
      activeSessionId: res.activeSessionId,
      sessions: res.sessions,
      messages: res.messages,
    };
  }

  async resumeChatSession(
    scopeId: string,
    sessionId: string,
  ): Promise<ChatSessionMutationResponse> {
    const res = await localDb.resumeChatSession(scopeId, sessionId);
    return {
      session: res.session ?? null,
      activeSessionId: res.activeSessionId,
      sessions: res.sessions,
      messages: res.messages,
    };
  }

  async renameChatSession(
    scopeId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionSummary> {
    const updated = await localDb.renameChatSession(scopeId, sessionId, title);
    if (!updated) {
      throw new Error(`Chat session not found: ${sessionId}`);
    }
    return updated;
  }

  async deleteChatSession(
    scopeId: string,
    sessionId: string,
  ): Promise<ChatSessionMutationResponse> {
    const res = await localDb.deleteChatSession(scopeId, sessionId);
    const now = new Date().toISOString();
    if (res.messages.length > 0) {
      await this.enqueue({
        key: `chat:${scopeId}`,
        kind: 'chat_upsert',
        scopeId,
        cardId: scopeId,
        messages: res.messages,
        updatedAt: now,
      });
    } else {
      await this.enqueue({
        key: `chat:${scopeId}`,
        kind: 'chat_delete',
        scopeId,
        deletedAt: now,
      });
    }
    return {
      session: res.session ?? null,
      activeSessionId: res.activeSessionId,
      sessions: res.sessions,
      messages: res.messages,
    };
  }

  async rewindCardChat(scopeId: string, keepCount: number): Promise<ChatMessage[]> {
    const safeKeep = Math.max(0, Math.floor(keepCount));
    const current = await localDb.getChatMessages(scopeId);
    const kept = current.slice(0, safeKeep);
    await localDb.saveChatMessages(scopeId, kept);
    const now = new Date().toISOString();
    if (kept.length > 0) {
      await this.enqueue({
        key: `chat:${scopeId}`,
        kind: 'chat_upsert',
        scopeId,
        cardId: scopeId,
        messages: kept,
        updatedAt: now,
      });
    } else {
      await this.enqueue({
        key: `chat:${scopeId}`,
        kind: 'chat_delete',
        scopeId,
        deletedAt: now,
      });
    }
    return kept;
  }

  async compactCardChat(
    _pluginId: string,
    scopeId: string,
    locale?: AppLocale,
  ): Promise<CompactChatResponse> {
    const messages = await localDb.getChatMessages(scopeId);
    const beforeTokens = messages.reduce(
      (sum, m) => sum + estimateTokens(m.content || ''),
      0,
    );
    if (messages.length <= 4) {
      return {
        ok: true,
        messages,
        beforeTokens,
        afterTokens: beforeTokens,
        compactedCount: 0,
      };
    }

    const older = messages.slice(0, -4);
    const recent = messages.slice(-4);
    const settings = await this.getRawSettings();
    const endpoint = resolveDirectEndpoint(settings, 'primary', {
      sessionId: scopeId,
    });

    const compacted = await compactHistoryMessages(older, {
      locale: locale ?? getStoredLocale(),
      summarizer: endpoint
        ? async ({ system, prompt }) => {
            const res = await generateDirectChatCompletion({
              settings,
              endpoint,
              system,
              messages: [{ role: 'user', content: prompt }],
              maxTokens: 600,
              temperature: 0.2,
              timeoutMs: 25_000,
            });
            return res.text;
          }
        : undefined,
    });

    const summaryMsg: ChatMessage = {
      id: generateLocalId('compact'),
      role: 'assistant',
      content: compacted.summary,
      timestamp: new Date().toISOString(),
    };
    const nextMessages = [summaryMsg, ...recent];
    await localDb.saveChatMessages(scopeId, nextMessages);
    await this.enqueue({
      key: `chat:${scopeId}`,
      kind: 'chat_upsert',
      scopeId,
      cardId: scopeId,
      messages: nextMessages,
      updatedAt: new Date().toISOString(),
    });

    const afterTokens = nextMessages.reduce(
      (sum, m) => sum + estimateTokens(m.content || ''),
      0,
    );
    return {
      ok: true,
      messages: nextMessages,
      beforeTokens,
      afterTokens,
      compactedCount: older.length,
    };
  }

  // -------------------- Device-Local BYOK Settings (NEVER synced) --------------------

  async fetchSettings(): Promise<PublicSettings> {
    const raw = await this.getRawSettings();
    return toPublicSettings(raw);
  }

  async saveSettings(patch: Record<string, unknown>): Promise<PublicSettings> {
    const current = await this.getRawSettings();

    const mergeEndpoint = (
      existing: ModelEndpointConfig,
      incoming: unknown,
    ): ModelEndpointConfig => {
      if (!incoming || typeof incoming !== 'object') {
        return { ...existing };
      }
      const obj = incoming as Record<string, unknown>;
      const explicitlyCleared =
        obj.clearApiKey === true ||
        obj.apiKey === CLEAR_KEY_SENTINEL ||
        obj.apiKey === null;

      let nextApiKey = existing.apiKey;
      if (explicitlyCleared) {
        nextApiKey = '';
      } else if (
        typeof obj.apiKey === 'string' &&
        obj.apiKey.trim().length > 0 &&
        !obj.apiKey.includes('****')
      ) {
        nextApiKey = obj.apiKey.trim();
      }

      return {
        provider: isProviderKind(obj.provider) ? obj.provider : existing.provider,
        apiKey: nextApiKey,
        baseUrl:
          typeof obj.baseUrl === 'string' ? obj.baseUrl.trim() : existing.baseUrl,
        model: typeof obj.model === 'string' ? obj.model.trim() : existing.model,
      };
    };

    const nextPrimary = mergeEndpoint(current.primary, patch.primary);
    const nextReasonerBase = mergeEndpoint(current.reasoner, patch.reasoner);
    const nextVisionBase = mergeEndpoint(current.vision, patch.vision);

    const incReasoner =
      patch.reasoner && typeof patch.reasoner === 'object'
        ? (patch.reasoner as Record<string, unknown>)
        : null;
    const incVision =
      patch.vision && typeof patch.vision === 'object'
        ? (patch.vision as Record<string, unknown>)
        : null;
    const incTranscription =
      patch.transcription && typeof patch.transcription === 'object'
        ? (patch.transcription as Record<string, unknown>)
        : null;
    const incRemote =
      patch.remoteAccess && typeof patch.remoteAccess === 'object'
        ? (patch.remoteAccess as Record<string, unknown>)
        : null;
    const incTunnel =
      patch.tunnel && typeof patch.tunnel === 'object'
        ? (patch.tunnel as Record<string, unknown>)
        : null;
    const incPetAi =
      patch.petAi && typeof patch.petAi === 'object'
        ? (patch.petAi as Record<string, unknown>)
        : null;

    const curTrans = current.transcription!;
    let nextTransKey = curTrans.apiKey;
    if (incTranscription) {
      if (
        incTranscription.clearApiKey === true ||
        incTranscription.apiKey === CLEAR_KEY_SENTINEL ||
        incTranscription.apiKey === null
      ) {
        nextTransKey = '';
      } else if (
        typeof incTranscription.apiKey === 'string' &&
        incTranscription.apiKey.trim().length > 0 &&
        !incTranscription.apiKey.includes('****')
      ) {
        nextTransKey = incTranscription.apiKey.trim();
      }
    }

    const curRemote = current.remoteAccess!;
    let nextRemoteToken = curRemote.accessToken;
    if (incRemote) {
      if (
        incRemote.clearAccessToken === true ||
        incRemote.accessToken === CLEAR_KEY_SENTINEL ||
        incRemote.accessToken === null
      ) {
        nextRemoteToken = '';
      } else if (
        typeof incRemote.accessToken === 'string' &&
        incRemote.accessToken.trim().length > 0 &&
        !incRemote.accessToken.includes('****')
      ) {
        nextRemoteToken = incRemote.accessToken.trim();
      }
    }

    const next: AppSettings = {
      theme:
        patch.theme === 'chalk-dark'
          ? 'chalk-dark'
          : patch.theme === 'sketch-light'
            ? 'sketch-light'
            : current.theme,
      primary: nextPrimary,
      reasoner: {
        ...nextReasonerBase,
        enabled:
          incReasoner && typeof incReasoner.enabled === 'boolean'
            ? incReasoner.enabled
            : Boolean(current.reasoner.enabled),
      },
      vision: {
        ...nextVisionBase,
        enabled:
          incVision && typeof incVision.enabled === 'boolean'
            ? incVision.enabled
            : Boolean(current.vision.enabled),
      },
      transcription: {
        enabled:
          incTranscription && typeof incTranscription.enabled === 'boolean'
            ? incTranscription.enabled
            : curTrans.enabled,
        provider:
          incTranscription?.provider === 'local-whisper'
            ? 'local-whisper'
            : incTranscription?.provider === 'openai-compatible'
              ? 'openai-compatible'
              : curTrans.provider,
        apiKey: nextTransKey,
        baseUrl:
          incTranscription && typeof incTranscription.baseUrl === 'string'
            ? incTranscription.baseUrl.trim()
            : curTrans.baseUrl,
        model:
          incTranscription && typeof incTranscription.model === 'string'
            ? incTranscription.model.trim()
            : curTrans.model,
      },
      remoteAccess: {
        enabled:
          incRemote && typeof incRemote.enabled === 'boolean'
            ? incRemote.enabled
            : curRemote.enabled,
        publicUrl:
          incRemote && typeof incRemote.publicUrl === 'string'
            ? incRemote.publicUrl.trim()
            : curRemote.publicUrl,
        accessToken: nextRemoteToken,
      },
      tunnel: (() => {
        const curTunnel: CloudflareTunnelConfig = current.tunnel ?? {
          mode: 'named',
          autoStart: false,
          binaryPath: '',
          tunnelToken: '',
          customDomain: '',
        };
        if (!incTunnel) return { ...curTunnel };
        let nextTunnelToken = curTunnel.tunnelToken;
        if (
          incTunnel.clearTunnelToken === true ||
          incTunnel.tunnelToken === CLEAR_KEY_SENTINEL ||
          incTunnel.tunnelToken === null
        ) {
          nextTunnelToken = '';
        } else if (
          typeof incTunnel.tunnelToken === 'string' &&
          incTunnel.tunnelToken.trim().length > 0 &&
          !incTunnel.tunnelToken.includes('****')
        ) {
          const rawTok = incTunnel.tunnelToken.trim();
          const flagMatch = rawTok.match(/(?:--token|-t)\s+['"]?([^\s'"]+)['"]?/i);
          const svcMatch = rawTok.match(/\bservice\s+install\s+['"]?([^\s'"]+)['"]?/i);
          const envMatch = rawTok.match(/\bTUNNEL_TOKEN=['"]?([^\s'"]+)['"]?/i);
          nextTunnelToken = (
            flagMatch?.[1] ??
            svcMatch?.[1] ??
            envMatch?.[1] ??
            rawTok
          ).trim();
        }
        return {
          mode:
            incTunnel.mode === 'quick'
              ? 'quick'
              : incTunnel.mode === 'named'
                ? 'named'
                : curTunnel.mode,
          autoStart:
            typeof incTunnel.autoStart === 'boolean'
              ? incTunnel.autoStart
              : curTunnel.autoStart,
          binaryPath:
            typeof incTunnel.binaryPath === 'string'
              ? incTunnel.binaryPath.trim()
              : curTunnel.binaryPath,
          tunnelToken: nextTunnelToken,
          customDomain:
            typeof incTunnel.customDomain === 'string'
              ? incTunnel.customDomain.trim().replace(/\/+$/, '')
              : curTunnel.customDomain,
        };
      })(),
      petAi: (() => {
        const curPetAi: PetAiConfig = current.petAi ?? {
          enabled: false,
          usePrimaryApi: true,
          provider: 'openai-compatible',
          baseUrl: '',
          model: '',
          apiKey: '',
          personaPrompt: '',
          autoReact: false,
        };
        if (!incPetAi) return { ...curPetAi };
        let nextPetKey = curPetAi.apiKey;
        if (
          incPetAi.clearApiKey === true ||
          incPetAi.apiKey === CLEAR_KEY_SENTINEL ||
          incPetAi.apiKey === null
        ) {
          nextPetKey = '';
        } else if (
          typeof incPetAi.apiKey === 'string' &&
          incPetAi.apiKey.trim().length > 0 &&
          !incPetAi.apiKey.includes('****')
        ) {
          nextPetKey = incPetAi.apiKey.trim();
        }
        return {
          enabled:
            typeof incPetAi.enabled === 'boolean'
              ? incPetAi.enabled
              : curPetAi.enabled,
          usePrimaryApi:
            typeof incPetAi.usePrimaryApi === 'boolean'
              ? incPetAi.usePrimaryApi
              : curPetAi.usePrimaryApi,
          provider: isProviderKind(incPetAi.provider)
            ? incPetAi.provider
            : curPetAi.provider,
          baseUrl:
            typeof incPetAi.baseUrl === 'string'
              ? incPetAi.baseUrl.trim()
              : curPetAi.baseUrl,
          model:
            typeof incPetAi.model === 'string'
              ? incPetAi.model.trim()
              : curPetAi.model,
          apiKey: nextPetKey,
          personaPrompt:
            typeof incPetAi.personaPrompt === 'string'
              ? incPetAi.personaPrompt.slice(0, 1200)
              : curPetAi.personaPrompt,
          autoReact:
            typeof incPetAi.autoReact === 'boolean'
              ? incPetAi.autoReact
              : curPetAi.autoReact,
        };
      })(),
      compactionThresholdPct:
        typeof patch.compactionThresholdPct === 'number' &&
        Number.isFinite(patch.compactionThresholdPct)
          ? Math.min(95, Math.max(30, patch.compactionThresholdPct))
          : current.compactionThresholdPct,
      maxContextTokens:
        typeof patch.maxContextTokens === 'number' &&
        Number.isFinite(patch.maxContextTokens)
          ? Math.min(MAX_CONTEXT_TOKENS_CAP, Math.max(4000, Math.round(patch.maxContextTokens)))
          : current.maxContextTokens,
      permissionGateEnabled:
        typeof patch.permissionGateEnabled === 'boolean'
          ? patch.permissionGateEnabled
          : current.permissionGateEnabled,
      ...(typeof patch.primaryModelContextLimit === 'number' &&
      Number.isFinite(patch.primaryModelContextLimit) &&
      patch.primaryModelContextLimit > 0
        ? {
            primaryModelContextLimit: Math.min(
              MAX_CONTEXT_TOKENS_CAP,
              Math.max(4000, Math.round(patch.primaryModelContextLimit)),
            ),
          }
        : current.primaryModelContextLimit !== undefined
          ? { primaryModelContextLimit: current.primaryModelContextLimit }
          : {}),
      ...(typeof patch.primarySupportsVision === 'boolean'
        ? { primarySupportsVision: patch.primarySupportsVision }
        : current.primarySupportsVision !== undefined
          ? { primarySupportsVision: current.primarySupportsVision }
          : {}),
      ...(typeof patch.contextBudgetMode === 'string' &&
      VALID_CONTEXT_BUDGET_MODES.has(patch.contextBudgetMode)
        ? {
            contextBudgetMode: patch.contextBudgetMode as AppSettings['contextBudgetMode'],
          }
        : current.contextBudgetMode !== undefined
          ? { contextBudgetMode: current.contextBudgetMode }
          : {}),
      ...(typeof patch.strictSourceGrounding === 'boolean'
        ? { strictSourceGrounding: patch.strictSourceGrounding }
        : current.strictSourceGrounding !== undefined
          ? { strictSourceGrounding: current.strictSourceGrounding }
          : {}),
    };

    await localDb.saveLocalSettings(next);
    return toPublicSettings(next);
  }

  async testSettings(
    role: 'primary' | 'reasoner' | 'vision' = 'primary',
  ): Promise<TestSettingsResult> {
    const settings = await this.getRawSettings();
    return testDirectEndpoint(settings, role);
  }

  async fetchAvailableModels(
    role: 'primary' | 'reasoner' | 'vision' = 'primary',
  ): Promise<AvailableModelsResponse> {
    const settings = await this.getRawSettings();
    return fetchDirectAvailableModels(settings, role);
  }

  // -------------------- Memory, Preferences, Skills --------------------

  async fetchLearnerMemory(): Promise<LearnerMemoryDoc> {
    return localDb.getLearnerMemory();
  }

  async saveLearnerMemory(content: string): Promise<LearnerMemoryDoc> {
    return localDb.saveLearnerMemory(content);
  }

  async fetchPreferences(): Promise<UIPreferences> {
    const stored = await localDb.getLocalPreferences();
    return normalizeLocalPreferences(stored, buildDefaultLocalPreferences());
  }

  async savePreferences(patch: Partial<UIPreferences>): Promise<UIPreferences> {
    const current = await this.fetchPreferences();
    const next = normalizeLocalPreferences(patch, current);
    await localDb.saveLocalPreferences(next);
    return next;
  }

  async resetPreferences(): Promise<UIPreferences> {
    const current = await this.fetchPreferences();
    const reset = buildDefaultLocalPreferences(current.locale ?? getStoredLocale());
    await localDb.saveLocalPreferences(reset);
    return reset;
  }

  async fetchSkills(locale?: AppLocale): Promise<LearningSkillDefinition[]> {
    const effectiveLocale = locale ?? getStoredLocale();
    const builtins = getBuiltinSkills(effectiveLocale);
    const custom = await localDb.getCustomSkills();
    return [...builtins, ...custom];
  }

  // -------------------- References & Media Resolution --------------------

  async listPluginReferences(pluginId: string): Promise<PluginReferencesResponse> {
    const refs = await localDb.listReferences(pluginId);
    return {
      files: refs.map(toReferenceFileItem),
      links: [],
    };
  }

  async uploadReferenceFile(pluginId: string, file: File): Promise<ReferenceFileItem> {
    const imported = await importLocalFiles(pluginId, [file]);
    if (imported.length === 0) {
      throw new Error('Failed to import local file.');
    }
    return toReferenceFileItem(imported[0]);
  }

  async importPluginUrlReference(
    pluginId: string,
    payload: { url: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' },
  ): Promise<ImportUrlReferenceResponse> {
    const rec = await importLocalWebUrl(
      pluginId,
      payload.url,
      payload.kind,
      DirectHttpTransport.fetchText,
    );
    const allRefs = await localDb.listReferences(pluginId);
    return {
      file: toReferenceFileItem(rec),
      files: allRefs.map(toReferenceFileItem),
      links: [],
    };
  }

  async togglePluginReference(
    pluginId: string,
    name: string,
    enabled: boolean,
  ): Promise<ToggleReferenceResponse> {
    await localDb.toggleReference(pluginId, name, enabled);
    const allRefs = await localDb.listReferences(pluginId);
    return {
      files: allRefs.map(toReferenceFileItem),
      links: [],
    };
  }

  async deletePluginReference(
    pluginId: string,
    name: string,
  ): Promise<DeleteReferenceResponse> {
    revokeReferenceBlobUrl(pluginId, name);
    await localDb.deleteReference(pluginId, name);
    const allRefs = await localDb.listReferences(pluginId);
    return {
      ok: true,
      files: allRefs.map(toReferenceFileItem),
      links: [],
    };
  }

  async linkPluginReference(
    _pluginId: string,
    _localPath: string,
  ): Promise<LinkReferenceResponse> {
    throw new Error(
      'Mounting local filesystem directories is only supported in Desktop Server mode. Use local file import instead.',
    );
  }

  async unlinkPluginReference(
    pluginId: string,
    _linkId: string,
  ): Promise<UnlinkReferenceResponse> {
    const allRefs = await localDb.listReferences(pluginId);
    return {
      ok: true,
      files: allRefs.map(toReferenceFileItem),
      links: [],
    };
  }

  async reindexPluginLibrary(pluginId: string): Promise<ReindexLibraryResponse> {
    const [cards, refs] = await Promise.all([
      localDb.listCardsByPlugin(pluginId),
      localDb.listReferences(pluginId),
    ]);
    const enabledRefs = refs.filter((r) => r.enabled !== false);
    const sourceCount = cards.length + enabledRefs.length;
    const chunkCount =
      cards.length +
      enabledRefs.reduce(
        (sum, r) => sum + Math.max(1, Math.ceil((r.extractedText?.length ?? 0) / 1000)),
        0,
      );
    return {
      ok: true,
      chunkCount,
      sourceCount,
      backend: 'indexeddb-local',
      totalChunks: chunkCount,
      indexedSources: sourceCount,
      engine: 'indexeddb-local',
    };
  }

  async resolveReferenceMediaUrl(pluginId: string, refName: string): Promise<string> {
    const localBlobUrl = await resolveReferenceBlobUrl(pluginId, refName);
    if (localBlobUrl) return localBlobUrl;

    // Optional fallback: if synced from a PC peer server and online, stream from PC
    const syncConfig = await localDb.getSyncConfig();
    const peerBase = normalizeServerBaseUrl(
      syncConfig.serverUrl || getStoredServerBaseUrl(),
    );
    if (peerBase) {
      return getServerReferenceRawUrl(pluginId, refName, peerBase);
    }
    return '';
  }

  async resolveVideoFrameUrl(
    pluginId: string,
    cardId: string,
    note: VideoFrameNoteLike,
  ): Promise<string | null> {
    if (note?.frameAssetId && note.frameAssetId.trim()) {
      const assetId = note.frameAssetId.trim();
      const localUrl = await resolveVideoFrameBlobUrl(pluginId, cardId, assetId);
      if (localUrl) return localUrl;

      if (note.frameDataUrl && note.frameDataUrl.trim()) {
        return note.frameDataUrl;
      }

      const syncConfig = await localDb.getSyncConfig();
      const peerBase = normalizeServerBaseUrl(
        syncConfig.serverUrl || getStoredServerBaseUrl(),
      );
      if (peerBase) {
        return getServerVideoFrameUrl(pluginId, cardId, assetId, peerBase);
      }
      return null;
    }

    if (note?.frameDataUrl && note.frameDataUrl.trim()) {
      return note.frameDataUrl;
    }
    return null;
  }

  // -------------------- Vector Ink Annotations --------------------

  async fetchAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc> {
    const cached = await localDb.getAnnotation(targetKey);
    return cached ?? { targetKey, strokes: [], updatedAt: '' };
  }

  async saveAnnotationDoc(
    targetKey: string,
    strokes: InkStroke[],
  ): Promise<InkAnnotationDoc> {
    const doc: InkAnnotationDoc = {
      targetKey,
      strokes,
      updatedAt: new Date().toISOString(),
    };
    const saved = await localDb.saveAnnotation(doc);
    await this.enqueue({
      key: `annotation:${targetKey}`,
      kind: 'annotation_upsert',
      doc: saved,
      updatedAt: saved.updatedAt,
    });
    return saved;
  }

  async deleteAnnotationDoc(targetKey: string): Promise<void> {
    await localDb.deleteAnnotation(targetKey);
    const emptyDoc: InkAnnotationDoc = {
      targetKey,
      strokes: [],
      updatedAt: new Date().toISOString(),
    };
    await this.enqueue({
      key: `annotation:${targetKey}`,
      kind: 'annotation_upsert',
      doc: emptyDoc,
      updatedAt: emptyDoc.updatedAt,
    });
  }

  // -------------------- Local Demo Workspace Seeding --------------------

  async seedDemoWorkspace(locale?: AppLocale): Promise<SeedDemoResponse> {
    const effectiveLocale = locale ?? getStoredLocale();
    const isEn = effectiveLocale === 'en';
    const now = new Date().toISOString();
    const pluginId = 'plug-starter-guide';

    const existingPlugin = await localDb.getPluginWithCards(pluginId);
    if (!existingPlugin) {
      const manifest: KnowledgePluginManifest = {
        id: pluginId,
        name: isEn ? 'MarkLoop Standalone Guide' : 'MarkLoop 独立手账入门',
        shortName: isEn ? 'Starter' : '入门指南',
        tagline: isEn
          ? 'Offline-first study cards, local PDF import, ink circling & BYOK AI'
          : '零服务器独立学习 · 本地导入 PDF/网页 · 圈画标注与 BYOK AI 伴学',
        icon: 'spark',
        accent: 'cream',
        tutorPersona: isEn ? 'MarkLoop Study Companion' : 'MarkLoop 伴学向导',
        systemPrompt: isEn
          ? 'You are a warm, structured learning guide helping the learner master active recall and MarkLoop workflows.'
          : '你是温暖、结构化的 MarkLoop 伴学向导，帮助学习者高效掌握主动回忆与手账卡片学习法。',
        createdAt: now,
        updatedAt: now,
      };
      await localDb.savePluginManifest(manifest);
      await this.enqueue({
        key: `plugin:${manifest.id}`,
        kind: 'plugin_upsert',
        plugin: manifest,
        updatedAt: now,
      });

      const welcomeCard: KnowledgeCard = {
        id: 'card-starter-welcome',
        pluginId,
        title: isEn
          ? 'Welcome to Standalone Mode'
          : '欢迎使用 MarkLoop 独立学习模式',
        tag: isEn ? 'GUIDE' : '指南',
        bentoSpan: 'wide',
        accent: 'cream',
        estimatedMinutes: 4,
        summary: isEn
          ? 'Everything works right on this device: configure your own API key, import PDFs or URLs, draw ink, and optionally sync with a PC later.'
          : '无需连接电脑即可独立运行：配置本机 API Key、导入本地 PDF/网页、自由圈画复习，有需要时再按需同步到 PC。',
        renderKind: 'markdown',
        content: isEn
          ? [
              '## Study Anywhere, Zero Server Required',
              '',
              'Your workspace is stored locally in **IndexedDB v2** with lazy memory loading:',
              '',
              '1. **Direct BYOK AI**: Open **Settings → API Keys** to add your own DeepSeek, OpenAI, Anthropic, Gemini, OpenAI-compatible, or Ollama key. Keys never leave this device.',
              '2. **Local PDF & URL Import**: Upload PDFs, Markdown, or web pages directly in any library — text is extracted offline for instant AI search and citations.',
              '3. **Ink & FSRS Review**: Circle tricky lines with the pen tool and rate cards (`Again / Hard / Good / Easy`) using built-in FSRS v4.5 scheduling.',
              '4. **Optional PC Peer Sync**: Whenever you want, open **Settings → Mobile / Sync** to enter your PC address, inspect its catalog, and pull only the libraries you need.',
            ].join('\n')
          : [
              '## 随时随地，零服务器独立学习',
              '',
              '当前工作台直接运行在本机 **IndexedDB v2** 存储与按需懒加载引擎之上：',
              '',
              '1. **本机直连 AI（BYOK）**：前往 **设置 → API 配置** 填写你的 DeepSeek / OpenAI / Anthropic / Gemini / 兼容接口 Key，密钥仅保存在本机，永不上传同步。',
              '2. **本地导入 PDF / 网页**：在任意知识库直接导入本地 PDF、Markdown 或网页链接，离线提取全文供 AI 精准检索与溯源。',
              '3. **圈画标注与 FSRS 复习**：用画笔在卡片或 PDF 上自由圈画，并按内置 FSRS v4.5 间隔重复算法安排复习。',
              '4. **可选 PC 双向同步**：需要与电脑互通时，在 **设置 → 同步与存储** 输入 PC 地址，自由勾选需要拉取的知识库，也可随时释放本地空间。',
            ].join('\n'),
        fsrs: createInitialFsrsState(),
        order: 0,
        createdAt: now,
        updatedAt: now,
      };

      const labCard: KnowledgeCard = {
        id: 'card-starter-fsrs-lab',
        pluginId,
        title: isEn ? 'Interactive FSRS Memory Curve' : 'FSRS 遗忘曲线交互实验',
        tag: 'LAB',
        bentoSpan: 'square',
        accent: 'mint',
        estimatedMinutes: 5,
        summary: isEn
          ? 'Experiment with memory stability and observe how spaced repetition protects long-term recall.'
          : '动手拖动稳定性参数，直观感受间隔重复如何拉平遗忘曲线。',
        renderKind: 'interactive-html',
        content: buildDemoInteractiveFsrsHtml(effectiveLocale),
        fsrs: createInitialFsrsState(),
        order: 1,
        createdAt: now,
        updatedAt: now,
      };

      const savedCards = await localDb.saveCardsBatch([welcomeCard, labCard]);
      for (const card of savedCards) {
        await this.enqueue({
          key: `card:${card.id}`,
          kind: 'card_upsert',
          pluginId,
          card,
          updatedAt: now,
        });
      }
    }

    const existingPlans = await localDb.listPlans();
    if (existingPlans.length === 0) {
      await this.createPlan({
        text: isEn
          ? 'Configure your own BYOK API key in Settings'
          : '在「设置 → API 配置」填入本机大模型 API Key',
        pluginId,
        cardId: 'card-starter-welcome',
        estimatedMinutes: 3,
      });
      await this.createPlan({
        text: isEn
          ? 'Import a PDF or create your first study library'
          : '导入一份 PDF 或点击「锻造新知识库」开启第一份笔记',
        pluginId,
        cardId: 'card-starter-fsrs-lab',
        estimatedMinutes: 10,
      });
    }

    const existingStickies = await localDb.listStickies();
    if (existingStickies.length === 0) {
      await this.createSticky({
        title: isEn ? 'Quick Tip' : '手账小贴士',
        text: isEn
          ? 'Your API keys stay strictly on this device. Optional PC sync only syncs libraries, cards, plans, stickies, ink & chats.'
          : '本机 API Key 永不被 PC 同步覆盖；在移动设备上也可以直接锻造知识库、导入 PDF 并离线复习。',
        accent: 'mint',
        pinned: true,
        pluginId,
        cardId: 'card-starter-welcome',
      });
    }

    const [plugins, plans, stickies] = await Promise.all([
      localDb.listPluginsWithCards(),
      localDb.listPlans(),
      localDb.listStickies(),
    ]);

    return {
      ok: true,
      plugins,
      plans,
      stickies,
    };
  }

  // -------------------- AI Harness (Local Direct BYOK) --------------------

  async forgePlugin(req: ForgePluginRequest): Promise<ForgePluginResponse> {
    const settings = await this.getRawSettings();
    const host = this.createAgentHost();
    return forgeLocalPlugin(host, settings, req);
  }

  async extractCardsFromReferences(
    pluginId: string,
    payload: ExtractCardsRequest,
  ): Promise<ExtractCardsResponse> {
    const settings = await this.getRawSettings();
    const host = this.createAgentHost();
    return extractLocalCardsFromReferences(host, settings, pluginId, payload);
  }

  async chunkVideoNotes(req: {
    pluginId: string;
    cardId: string;
    transcriptText: string;
    chunkMinutes?: number;
  }): Promise<ChunkVideoNotesResponse> {
    const existing = await localDb.getCard(req.pluginId, req.cardId);
    if (!existing) {
      throw new Error(`Card not found: ${req.cardId}`);
    }

    const notes = chunkTranscriptDeterministically(
      req.transcriptText || '',
      req.chunkMinutes ?? 5,
    );
    const mergedNotes = [...(existing.videoMeta?.notes ?? []), ...notes];
    const updatedCard = await this.updateCard(req.pluginId, req.cardId, {
      videoMeta: {
        ...(existing.videoMeta ?? { notes: [] }),
        notes: mergedNotes,
      },
    });
    return {
      card: updatedCard,
      notes,
    };
  }

  async streamAgentChat(
    req: AgentChatRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    const settings = await this.getRawSettings();
    const host = this.createAgentHost();
    return runLocalAgentChat(host, settings, req, handlers, signal);
  }

  async streamOSCommand(
    req: OSCommandRequest,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    const settings = await this.getRawSettings();
    const host = this.createAgentHost();
    return runLocalOSCommand(host, settings, req, handlers, signal);
  }

  async petChat(_payload: PetChatRequest): Promise<PetChatResponse> {
    return {
      ok: true,
      mode: 'offline',
      reply: '',
    };
  }

  // -------------------- Server-Only Operations (Graceful Standalone Stubs) --------------------

  async fetchBatchJobs(_pluginId?: string): Promise<BatchJobRecord[]> {
    return [];
  }

  async cancelBatchJob(_jobId: string): Promise<BatchJobRecord> {
    throw new Error('Background batch jobs are only supported in Desktop Server mode.');
  }

  async transcribeMedia(
    _payload: TranscribeMediaRequest,
  ): Promise<TranscribeMediaResponse> {
    return {
      ok: false,
      text: '',
      segments: [],
      error: 'Media transcription requires Desktop Server mode.',
    };
  }

  async listCustomTools(): Promise<CustomToolsListResponse> {
    return { tools: [], proposals: [] };
  }

  async approveCustomToolProposal(
    _proposalId: string,
  ): Promise<ApproveCustomToolResponse> {
    throw new Error('Custom Python tools are only supported in Desktop Server mode.');
  }

  async rejectCustomToolProposal(_proposalId: string): Promise<{ ok: boolean }> {
    return { ok: false };
  }

  async updateCustomTool(
    _id: string,
    _patch: Partial<
      Pick<
        CustomToolDefinition,
        'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
      >
    >,
  ): Promise<CustomToolDefinition> {
    throw new Error('Custom Python tools are only supported in Desktop Server mode.');
  }

  async deleteCustomTool(_id: string): Promise<{ ok: boolean }> {
    return { ok: false };
  }

  async runCodeSandbox(req: CodeSandboxRunRequest): Promise<CodeSandboxRunResult> {
    if (req.language !== 'javascript') {
      return {
        ok: false,
        language: req.language,
        runtime: 'browser-worker',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: `Running ${req.language} code requires Desktop Server mode or connecting to your PC server / Cloudflare Tunnel.`,
      };
    }

    const rawFiles =
      req.files && typeof req.files === 'object' && !Array.isArray(req.files)
        ? req.files
        : {};
    const entries = Object.entries(rawFiles).filter(
      ([k, v]) => typeof k === 'string' && k.trim().length > 0 && typeof v === 'string',
    );
    if (entries.length === 0 || entries.length > 24) {
      return {
        ok: false,
        language: 'javascript',
        runtime: 'browser-worker',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: 'Sandbox requires between 1 and 24 source files.',
      };
    }

    const cleanFiles: Record<string, string> = {};
    let totalBytes = 0;
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    for (const [k, v] of entries) {
      const norm = k.replace(/^\.\//, '').trim();
      if (
        !norm ||
        norm.includes('..') ||
        norm.includes('\\') ||
        norm.includes('\0') ||
        norm.startsWith('/') ||
        /^[a-zA-Z]:/.test(norm)
      ) {
        return {
          ok: false,
          language: 'javascript',
          runtime: 'browser-worker',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: `Invalid virtual file path: ${k}`,
        };
      }
      totalBytes += encoder ? encoder.encode(v).byteLength : v.length * 2;
      if (totalBytes > 256 * 1024) {
        return {
          ok: false,
          language: 'javascript',
          runtime: 'browser-worker',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: 'Total source size exceeds 256 KB limit.',
        };
      }
      cleanFiles[norm] = v;
    }

    const entryName =
      typeof req.entry === 'string' && req.entry.replace(/^\.\//, '').trim() in cleanFiles
        ? req.entry.replace(/^\.\//, '').trim()
        : 'main.js' in cleanFiles
          ? 'main.js'
          : 'index.js' in cleanFiles
            ? 'index.js'
            : Object.keys(cleanFiles)[0];

    if (
      typeof Worker === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return {
        ok: false,
        language: 'javascript',
        runtime: 'browser-worker',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: 'Isolated Web Worker execution is unavailable in this environment.',
      };
    }

    const timeoutMs = Math.min(
      5_000,
      Math.max(500, Math.round(Number(req.timeoutMs) || 5_000)),
    );
    const stdinStr =
      typeof req.stdin === 'string' ? req.stdin.slice(0, 64 * 1024) : '';

    const workerScript = `
(function () {
  'use strict';
  var FILES = ${JSON.stringify(cleanFiles)};
  var ENTRY = ${JSON.stringify(entryName)};
  var STDIN = ${JSON.stringify(stdinStr)};
  var MAX_OUT = ${96 * 1024};

  var blocked = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches'];
  for (var b = 0; b < blocked.length; b++) {
    try {
      Object.defineProperty(self, blocked[b], { value: undefined, configurable: false, writable: false });
    } catch (_e) {}
  }

  var stdout = '';
  var stderr = '';
  var stdoutTrunc = false;
  var stderrTrunc = false;

  function appendOut(isErr, text) {
    if (isErr) {
      if (stderrTrunc) return;
      if (stderr.length + text.length > MAX_OUT) {
        stderr += text.slice(0, Math.max(0, MAX_OUT - stderr.length)) + '\\n[output truncated]';
        stderrTrunc = true;
      } else {
        stderr += text;
      }
    } else {
      if (stdoutTrunc) return;
      if (stdout.length + text.length > MAX_OUT) {
        stdout += text.slice(0, Math.max(0, MAX_OUT - stdout.length)) + '\\n[output truncated]';
        stdoutTrunc = true;
      } else {
        stdout += text;
      }
    }
  }

  function fmt(val) {
    if (typeof val === 'string') return val;
    if (val instanceof Error) return val.stack || val.message || String(val);
    if (val === null) return 'null';
    if (val === undefined) return 'undefined';
    if (typeof val === 'object') {
      try { return JSON.stringify(val); } catch (_e) { return String(val); }
    }
    return String(val);
  }

  function writeLine(isErr, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) parts.push(fmt(args[i]));
    appendOut(isErr, parts.join(' ') + '\\n');
  }

  var safeConsole = {
    log: function () { writeLine(false, arguments); },
    info: function () { writeLine(false, arguments); },
    debug: function () { writeLine(false, arguments); },
    warn: function () { writeLine(true, arguments); },
    error: function () { writeLine(true, arguments); }
  };

  try { self.console = safeConsole; } catch (_e) {}
  self.__STDIN__ = STDIN;
  self.readStdin = function () { return STDIN; };

  var moduleCache = Object.create(null);
  function resolveVirtualPath(fromFile, spec) {
    var clean = String(spec || '').replace(/^\\.\\//, '');
    if (Object.prototype.hasOwnProperty.call(FILES, clean)) return clean;
    if (Object.prototype.hasOwnProperty.call(FILES, clean + '.js')) return clean + '.js';
    var baseParts = fromFile.split('/').slice(0, -1);
    var relParts = String(spec || '').split('/');
    var stack = baseParts.slice();
    for (var i = 0; i < relParts.length; i++) {
      var seg = relParts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') stack.pop();
      else stack.push(seg);
    }
    var joined = stack.join('/');
    if (Object.prototype.hasOwnProperty.call(FILES, joined)) return joined;
    if (Object.prototype.hasOwnProperty.call(FILES, joined + '.js')) return joined + '.js';
    throw new Error('Module not found in sandbox: ' + spec);
  }

  function makeRequire(currentFile) {
    return function localRequire(spec) {
      var resolved = resolveVirtualPath(currentFile, spec);
      if (Object.prototype.hasOwnProperty.call(moduleCache, resolved)) {
        return moduleCache[resolved].exports;
      }
      var mod = { exports: {} };
      moduleCache[resolved] = mod;
      var fn = new Function('require', 'module', 'exports', 'console', '__filename', FILES[resolved]);
      fn(makeRequire(resolved), mod, mod.exports, safeConsole, resolved);
      return mod.exports;
    };
  }

  var settled = false;
  function finish(ok, exitCode, errMsg) {
    if (settled) return;
    settled = true;
    self.postMessage({
      ok: ok,
      exitCode: exitCode,
      stdout: stdout,
      stderr: stderr,
      error: errMsg
    });
  }

  self.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason instanceof Error ? (reason.stack || reason.message) : String(reason || 'Unhandled rejection');
    appendOut(true, msg + '\\n');
    finish(false, 1, msg);
  });

  (async function runEntry() {
    try {
      var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      var entryMod = { exports: {} };
      moduleCache[ENTRY] = entryMod;
      var runner = new AsyncFunction('require', 'module', 'exports', 'console', '__filename', FILES[ENTRY]);
      await runner(makeRequire(ENTRY), entryMod, entryMod.exports, safeConsole, ENTRY);
      finish(true, 0, undefined);
    } catch (err) {
      var msg = err instanceof Error ? (err.stack || err.message) : String(err);
      appendOut(true, msg + '\\n');
      finish(false, 1, msg);
    }
  })();
})();
`;

    const startedAt = Date.now();
    let blobUrl: string | null = null;
    let worker: Worker | null = null;
    let timerId: number | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore terminate errors
        }
        worker = null;
      }
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore revoke errors
        }
        blobUrl = null;
      }
    };

    try {
      const blob = new Blob([workerScript], { type: 'text/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);

      return await new Promise<CodeSandboxRunResult>((resolve) => {
        let done = false;
        const complete = (result: CodeSandboxRunResult) => {
          if (done) return;
          done = true;
          cleanup();
          resolve(result);
        };

        timerId = globalThis.setTimeout(() => {
          complete({
            ok: false,
            language: 'javascript',
            runtime: 'browser-worker',
            exitCode: null,
            timedOut: true,
            durationMs: Date.now() - startedAt,
            stdout: '',
            stderr: '',
            error: `Execution timed out after ${timeoutMs}ms in standalone browser worker.`,
          });
        }, timeoutMs) as unknown as number;

        worker!.onmessage = (ev: MessageEvent) => {
          const payload = (ev.data && typeof ev.data === 'object'
            ? ev.data
            : {}) as Record<string, unknown>;
          complete({
            ok: Boolean(payload.ok),
            language: 'javascript',
            runtime: 'browser-worker',
            exitCode:
              typeof payload.exitCode === 'number' ? payload.exitCode : null,
            timedOut: false,
            durationMs: Date.now() - startedAt,
            stdout: typeof payload.stdout === 'string' ? payload.stdout : '',
            stderr: typeof payload.stderr === 'string' ? payload.stderr : '',
            ...(typeof payload.error === 'string' && payload.error
              ? { error: payload.error }
              : {}),
          });
        };

        worker!.onerror = (ev: ErrorEvent) => {
          const msg = ev.message || 'Worker execution error';
          complete({
            ok: false,
            language: 'javascript',
            runtime: 'browser-worker',
            exitCode: 1,
            timedOut: false,
            durationMs: Date.now() - startedAt,
            stdout: '',
            stderr: `${msg}\n`,
            error: msg,
          });
        };
      });
    } catch (err) {
      cleanup();
      return {
        ok: false,
        language: 'javascript',
        runtime: 'browser-worker',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - startedAt,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async runCustomTool(
    nameOrId: string,
    _args?: Record<string, unknown>,
  ): Promise<CustomToolRunResult> {
    return {
      ok: false,
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: '',
      error: `Custom tool "${nameOrId}" requires Desktop Server mode or connecting to your PC server / Cloudflare Tunnel.`,
    };
  }

  async listMcpServers(): Promise<McpServersListResponse> {
    return { servers: [], statuses: [] };
  }

  async createMcpServer(_input: CreateMcpServerInput): Promise<McpServerMutationResponse> {
    throw new Error('MCP servers are only supported in Desktop Server mode.');
  }

  async updateMcpServer(
    _id: string,
    _patch: Partial<CreateMcpServerInput>,
  ): Promise<McpServerMutationResponse> {
    throw new Error('MCP servers are only supported in Desktop Server mode.');
  }

  async deleteMcpServer(_id: string): Promise<{ ok: boolean }> {
    return { ok: false };
  }

  async refreshMcpServer(_id: string): Promise<McpServerStatus> {
    throw new Error('MCP servers are only supported in Desktop Server mode.');
  }

  async fetchNetworkInfo(): Promise<NetworkInfoResponse> {
    return {
      port: 0,
      webPort: 0,
      lanUrls: [],
      publicUrl: null,
      remoteAuthEnabled: false,
      qrSvg: null,
    };
  }

  async reportDiagnosticError(
    _entry: ReportDiagnosticErrorInput,
  ): Promise<{ ok: boolean; entry?: DiagnosticErrorEntry }> {
    return { ok: false };
  }

  async fetchDiagnosticsBundle(): Promise<DiagnosticsBundle> {
    return {
      generatedAt: new Date().toISOString(),
      appVersion: 'standalone',
      platform: typeof navigator !== 'undefined' ? navigator.userAgent : 'standalone',
      nodeVersion: 'browser',
      vaultDir: `IndexedDB (${localDb.LOCAL_DB_NAME})`,
      bootLogTail: [],
      recentTraces: [],
      recentErrors: [],
    };
  }

  async generateRemoteToken(): Promise<GenerateRemoteTokenResponse> {
    throw new Error('Remote access token generation is only available on Desktop Server.');
  }

  async verifyRemoteToken(token: string): Promise<VerifyRemoteTokenResponse> {
    const syncConfig = await localDb.getSyncConfig();
    const peerBase = normalizeServerBaseUrl(
      syncConfig.serverUrl || getStoredServerBaseUrl(),
    );
    if (!peerBase) {
      return { ok: false, error: 'No PC peer server URL configured.' };
    }
    try {
      const res = await DirectHttpTransport.requestJson<{
        ok?: boolean;
        error?: string;
      }>(`${peerBase}/api/auth/verify`, {
        method: 'POST',
        headers: {
          'X-MarkLoop-Token': token.trim(),
        },
        body: { token: token.trim() },
        timeoutMs: 12_000,
      });
      if (res.ok && res.data?.ok !== false) {
        return { ok: true };
      }
      return {
        ok: false,
        error: res.data?.error || `Verification failed (${res.status})`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
