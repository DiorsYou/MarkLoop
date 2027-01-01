import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_ANNOTATION_STROKES,
  OPENCODE_DEFAULT_BASE_URL,
  createInitialFsrsState,
  isIncomingNewerOrEqual,
  isTombstoneStrictlyNewer,
  mergeAnnotationDocs,
  scheduleFsrsReview,
  type AccentToken,
  type AppLocale,
  type AppSettings,
  type CardHighlight,
  type CardOriginChat,
  type CardRevision,
  type ChatChoiceOption,
  type ChatChoicePrompt,
  type ChatMessage,
  type ChatSessionRecord,
  type ChatSessionSummary,
  type CloudflareTunnelConfig,
  type CloudflareTunnelMode,
  type CustomToolDefinition,
  type DesktopCloseBehavior,
  type DiagnosticErrorEntry,
  type HighlightStyle,
  type InkAnnotationDoc,
  type InkStroke,
  type KnowledgeCard,
  type KnowledgePluginManifest,
  type KnowledgePluginWithCards,
  type LearnerMemoryDoc,
  type McpServerConfig,
  type ModelEndpointConfig,
  type PetAiConfig,
  type PluginChatSessionGroup,
  type PluginChatSessionsResponse,
  type PluginIconKind,
  type ProviderKind,
  type PublicMcpServerConfig,
  type PublicSettings,
  type RemoteAccessConfig,
  type StickyNote,
  type StudyPlanItem,
  type SyncCatalogPluginItem,
  type SyncCatalogResponse,
  type SyncChangesResponse,
  type SyncEntityKind,
  type SyncFilterOptions,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncSnapshotResponse,
  type SyncTombstone,
  type TranscriptionConfig,
  type UIPreferences,
  type VideoHighlightNote,
} from '@learning-os/shared';
import { createStarterSeed } from '../data/seed.js';

export interface VaultStoreOptions {
  vaultDir?: string;
  rootDir?: string;
  seedDemo?: boolean;
}

interface SqliteStatementLike {
  run(...params: unknown[]): unknown;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

export interface ReferenceFileMeta {
  id: string;
  pluginId: string;
  filename: string;
  ext: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface ReferenceFileSaved extends ReferenceFileMeta {
  diskPath: string;
}

export interface ReferenceFileHandle {
  id: string;
  filename: string;
  ext: string;
  diskPath: string;
}

export type WebSourceKind = 'webpage' | 'llms-txt' | 'github';

export interface WebSourceMeta {
  id: string;
  filename: string;
  url: string;
  sourceKind: WebSourceKind;
  fetchedAt: string;
  pageCount?: number;
}

export interface SaveWebReferenceInput {
  filename: string;
  content: string;
  url: string;
  sourceKind: WebSourceKind;
  pageCount?: number;
}

interface SourcesStateFile {
  disabledNames: string[];
}

interface SyncMetaFile {
  rev: number;
  minTombstoneRev: number;
  entityRevs: Record<string, number>;
  tombstones: SyncTombstone[];
}

interface ChatSessionsBundle {
  activeSessionId: string | null;
  sessions: ChatSessionRecord[];
}

export interface LinkedReference {
  id: string;
  label: string;
  localPath: string;
  kind: 'file' | 'directory';
  linkedAt: string;
}

export interface ReferenceItem {
  id?: string;
  name: string;
  size: number;
  ext: string;
  source: 'uploaded' | 'linked' | 'web';
  localPath?: string;
  linkId?: string;
  modifiedAt?: string;
  enabled: boolean;
  sourceUrl?: string;
  sourceKind?: WebSourceKind;
  pageCount?: number;
}

export interface ResolvedReferenceFile {
  absPath: string;
  name: string;
  source: 'uploaded' | 'linked' | 'web';
}

interface StoredReferenceEntry extends ReferenceFileMeta {
  storedName: string;
}

interface StoredSettings extends Partial<AppSettings> {
  _cleared?: {
    primary?: boolean;
    reasoner?: boolean;
    vision?: boolean;
    transcription?: boolean;
    remoteAccess?: boolean;
    tunnel?: boolean;
    petAi?: boolean;
  };
}

type EndpointPatch = Partial<ModelEndpointConfig> & {
  clearApiKey?: boolean;
  enabled?: boolean;
};

type TranscriptionPatch = Partial<TranscriptionConfig> & {
  clearApiKey?: boolean;
};

type RemoteAccessPatch = Partial<RemoteAccessConfig> & {
  clearAccessToken?: boolean;
};

type TunnelPatch = Partial<CloudflareTunnelConfig> & {
  clearTunnelToken?: boolean;
};

type PetAiPatch = Partial<PetAiConfig> & {
  clearApiKey?: boolean;
};

type SettingsPatch = Partial<
  Omit<
    AppSettings,
    'primary' | 'reasoner' | 'vision' | 'transcription' | 'remoteAccess' | 'tunnel' | 'petAi'
  >
> & {
  primary?: EndpointPatch;
  reasoner?: EndpointPatch;
  vision?: EndpointPatch;
  transcription?: TranscriptionPatch;
  remoteAccess?: RemoteAccessPatch;
  tunnel?: TunnelPatch;
  petAi?: PetAiPatch;
};

const STARTER_PLUGIN_ORDER: Record<string, number> = {
  'plug-harness': 0,
  'plug-finance': 1,
  'plug-video': 2,
  'plug-english': 3,
  'plug-algo': 4,
};

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/;
const SAFE_FRAME_ASSET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const SAFE_TARGET_KEY_RE = /^[a-zA-Z0-9._:-]{1,160}$/;
const SAFE_TOOL_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{1,63}$/;
const SAFE_EXT_RE = /^\.[a-z0-9]{1,12}$/;
const CLEAR_KEY_SENTINEL = '__CLEAR__';

function isCloudflareTunnelMode(val: unknown): val is CloudflareTunnelMode {
  return val === 'named' || val === 'quick';
}

function normalizeTunnelCustomDomain(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\0/g, '').trim().replace(/\/+$/, '');
}

function normalizeTunnelBinaryPath(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\0/g, '').trim().replace(/^["']|["']$/g, '');
}

function extractCloudflareTunnelToken(raw: string): string {
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned) return '';

  const tokenFlagMatch = /--token(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(cleaned);
  if (tokenFlagMatch) {
    return (tokenFlagMatch[1] || tokenFlagMatch[2] || tokenFlagMatch[3] || '').trim();
  }

  const serviceInstallMatch = /\bservice\s+install\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(cleaned);
  if (serviceInstallMatch) {
    return (serviceInstallMatch[1] || serviceInstallMatch[2] || serviceInstallMatch[3] || '').trim();
  }

  const envTokenMatch = /(?:^|\s)TUNNEL_TOKEN=(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(cleaned);
  if (envTokenMatch) {
    return (envTokenMatch[1] || envTokenMatch[2] || envTokenMatch[3] || '').trim();
  }

  if (/\s/.test(cleaned)) {
    const jwtMatch = /\beyJ[A-Za-z0-9_=-]{16,}\b/.exec(cleaned);
    if (jwtMatch) return jwtMatch[0];
  }

  return cleaned.replace(/^["']|["']$/g, '').trim();
}

const FRAME_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const FRAME_EXT_BY_MIME: Record<string, { ext: '.jpg' | '.png' | '.webp'; mimeType: string }> = {
  'image/jpeg': { ext: '.jpg', mimeType: 'image/jpeg' },
  'image/jpg': { ext: '.jpg', mimeType: 'image/jpeg' },
  'image/png': { ext: '.png', mimeType: 'image/png' },
  'image/webp': { ext: '.webp', mimeType: 'image/webp' },
};
const FRAME_CANDIDATE_EXTS: Array<{ ext: '.jpg' | '.png' | '.webp'; mimeType: string }> = [
  { ext: '.jpg', mimeType: 'image/jpeg' },
  { ext: '.png', mimeType: 'image/png' },
  { ext: '.webp', mimeType: 'image/webp' },
];

const SUPPORTED_LINKED_EXTS = new Set([
  '.pdf',
  '.epub',
  '.docx',
  '.pptx',
  '.xlsx',
  '.xls',
  '.csv',
  '.tsv',
  '.html',
  '.htm',
  '.md',
  '.txt',
  '.srt',
  '.vtt',
  '.json',
  '.ipynb',
  '.tex',
  '.bib',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.sql',
  '.log',
  '.parquet',
  '.h5',
  '.npz',
  '.mat',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.rs',
  '.go',
  '.java',
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.css',
  '.r',
  '.m',
  '.sh',
  '.ps1',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.flac',
  '.mp4',
  '.avi',
  '.mkv',
  '.mov',
  '.webm',
]);

const SKIPPED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.tmp',
  'dist',
  'build',
  '.next',
  '.turbo',
  '__pycache__',
  '$recycle.bin',
  'system volume information',
]);

const MAX_LINKED_DIR_DEPTH = 2;
const MAX_LINKED_DIR_FILES = 150;
const MAX_CONTEXT_TOKENS_CAP = 2_000_000;
const DEFAULT_MAX_CONTEXT_TOKENS = 128_000;
const MAX_CARD_REVISIONS = 15;
const MAX_DIAGNOSTIC_ERRORS = 50;
const MAX_SYNC_TOMBSTONES = 2000;
const MAX_CHAT_SESSIONS_PER_SCOPE = 30;
const MAX_LEARNER_MEMORY_CHARS = 16_384;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const VALID_PLUGIN_ICONS: ReadonlySet<PluginIconKind> = new Set([
  'harness',
  'finance',
  'video',
  'english',
  'algo',
  'book',
  'spark',
]);
const VALID_ACCENT_TOKENS: ReadonlySet<AccentToken> = new Set([
  'cream',
  'mint',
  'sky',
  'lilac',
  'coral',
  'paper',
]);
const VALID_HIGHLIGHT_COLORS: ReadonlySet<CardHighlight['color']> = new Set([
  'yellow',
  'mint',
  'coral',
  'sky',
]);
const VALID_HIGHLIGHT_STYLES: ReadonlySet<HighlightStyle> = new Set([
  'highlight',
  'underline',
  'wavy',
]);

function normalizeChatChoicePrompt(raw: unknown): ChatChoicePrompt | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const question = typeof obj.question === 'string' ? obj.question.trim() : '';
  if (!question || !Array.isArray(obj.options)) return undefined;
  const options: ChatChoiceOption[] = [];
  for (const item of obj.options) {
    if (!item || typeof item !== 'object') continue;
    const opt = item as Record<string, unknown>;
    const label = typeof opt.label === 'string' ? opt.label.trim() : '';
    if (!label) continue;
    const description =
      typeof opt.description === 'string' && opt.description.trim()
        ? opt.description.trim()
        : undefined;
    const value =
      typeof opt.value === 'string' && opt.value.trim() ? opt.value.trim() : undefined;
    options.push({
      label,
      ...(description !== undefined ? { description } : {}),
      ...(value !== undefined ? { value } : {}),
    });
  }
  if (options.length === 0) return undefined;
  return { question, options };
}

function truncateUtf16Safe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let capped = text.slice(0, maxChars);
  if (capped.length > 0) {
    const lastCode = capped.charCodeAt(capped.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      capped = capped.slice(0, -1);
    }
  }
  return capped;
}

function deriveSessionTitle(messages: ChatMessage[], explicitTitle?: string): string {
  const custom = (explicitTitle || '').replace(/\s+/g, ' ').trim();
  if (custom) return custom.slice(0, 36);
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim());
  const source = firstUser || messages.find((m) => m.content.trim());
  if (!source) return '';
  return source.content.replace(/\s+/g, ' ').trim().slice(0, 36);
}

function deriveSessionPreview(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const cleaned = (messages[i]?.content || '').replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned.slice(0, 80);
  }
  return '';
}

function toChatSessionSummary(
  record: ChatSessionRecord,
  activeSessionId: string | null,
): ChatSessionSummary {
  return {
    id: record.id,
    scopeId: record.scopeId,
    title: record.title,
    preview: record.preview,
    messageCount: record.messages.length,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    active: record.id === activeSessionId,
  };
}

function syncEntityKey(kind: SyncEntityKind, id: string, pluginId?: string): string {
  if (kind === 'card') {
    return `card:${pluginId || ''}:${id}`;
  }
  return `${kind}:${id}`;
}

function normalizeOriginChat(raw: unknown): CardOriginChat | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { scopeId?: unknown; sessionId?: unknown; label?: unknown };
  const scopeId = typeof obj.scopeId === 'string' ? obj.scopeId.trim() : '';
  if (!scopeId || scopeId.length > 160) return undefined;
  const sessionId =
    typeof obj.sessionId === 'string' && obj.sessionId.trim()
      ? obj.sessionId.trim().slice(0, 160)
      : undefined;
  const label =
    typeof obj.label === 'string' && obj.label.trim()
      ? obj.label.trim().slice(0, 120)
      : undefined;
  return {
    scopeId,
    ...(sessionId ? { sessionId } : {}),
    ...(label ? { label } : {}),
  };
}

function stripVideoFramesFromCard(card: KnowledgeCard): KnowledgeCard {
  const notes = card.videoMeta?.notes;
  if (!notes || notes.length === 0) return card;
  const hasInlineFrame = notes.some((n) => n && n.frameDataUrl !== undefined);
  if (!hasInlineFrame) return card;
  return {
    ...card,
    videoMeta: {
      ...card.videoMeta!,
      notes: notes.map((note) => {
        if (note.frameDataUrl === undefined) return note;
        const { frameDataUrl: _dropped, ...rest } = note;
        return rest;
      }),
    },
  };
}

function normalizeSelectedPluginIds(pluginIds?: string[]): Set<string> | null {
  if (!Array.isArray(pluginIds)) return null;
  const nonEmpty = pluginIds
    .filter((id): id is string => typeof id === 'string')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (nonEmpty.length === 0) return null;
  return new Set(nonEmpty.filter((id) => SAFE_ID_RE.test(id)));
}

function writeBufferFileAtomic(filePath: string, payload: Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmpPath, payload);
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error.
    }
    fs.writeFileSync(filePath, payload);
  }
}

const DEFAULT_UI_PREFERENCES: UIPreferences = {
  locale: 'zh-CN',
  fontScale: 1,
  lineHeight: 1.7,
  paperTint: 'warm',
  highlightYellow: '#FDE68A',
  defaultReasoningEffort: 'medium',
  closeBehavior: 'ask',
};

function isAppLocale(value: unknown): value is AppLocale {
  return value === 'zh-CN' || value === 'en';
}

function isDesktopCloseBehavior(value: unknown): value is DesktopCloseBehavior {
  return value === 'ask' || value === 'tray' || value === 'quit';
}

function isPaperTint(value: unknown): value is UIPreferences['paperTint'] {
  return value === 'warm' || value === 'ivory' || value === 'sage' || value === 'cool';
}

function isReasoningEffort(value: unknown): value is UIPreferences['defaultReasoningEffort'] {
  return value === 'low' || value === 'medium' || value === 'high';
}

function clampRounded(val: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, val)) * 100) / 100;
}

function normalizeUiPreferences(
  raw: Partial<UIPreferences> | null | undefined,
  base: UIPreferences = DEFAULT_UI_PREFERENCES,
): UIPreferences {
  const locale: AppLocale = isAppLocale(raw?.locale)
    ? raw.locale
    : isAppLocale(base.locale)
      ? base.locale
      : 'zh-CN';
  const fontScale =
    typeof raw?.fontScale === 'number' && Number.isFinite(raw.fontScale)
      ? clampRounded(raw.fontScale, 0.85, 1.35)
      : base.fontScale;
  const lineHeight =
    typeof raw?.lineHeight === 'number' && Number.isFinite(raw.lineHeight)
      ? clampRounded(raw.lineHeight, 1.45, 2.0)
      : base.lineHeight;
  const paperTint = isPaperTint(raw?.paperTint) ? raw.paperTint : base.paperTint;
  const highlightYellow =
    typeof raw?.highlightYellow === 'string' && HEX_COLOR_RE.test(raw.highlightYellow.trim())
      ? raw.highlightYellow.trim().toUpperCase()
      : base.highlightYellow;
  const defaultReasoningEffort = isReasoningEffort(raw?.defaultReasoningEffort)
    ? raw.defaultReasoningEffort
    : base.defaultReasoningEffort;
  const closeBehavior: DesktopCloseBehavior = isDesktopCloseBehavior(raw?.closeBehavior)
    ? raw.closeBehavior
    : isDesktopCloseBehavior(base.closeBehavior)
      ? base.closeBehavior
      : 'ask';

  return {
    locale,
    fontScale,
    lineHeight,
    paperTint,
    ...(highlightYellow ? { highlightYellow } : {}),
    defaultReasoningEffort,
    closeBehavior,
  };
}

function redactDiagnosticText(input: string, maxLen: number): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')
    .replace(/\b(oc-[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')
    .slice(0, maxLen);
}

const INTERNAL_REF_FILES = new Set([
  '_links.json',
  '_web_sources.json',
  '_sources_state.json',
  'index.json',
  'library.sqlite',
  'library.sqlite-wal',
  'library.sqlite-shm',
  'library.sqlite-journal',
  'library-index.json',
]);

function isContextBudgetMode(
  value: unknown,
): value is NonNullable<AppSettings['contextBudgetMode']> {
  return value === 'agile' || value === 'deep' || value === 'max' || value === 'custom';
}

function sanitizeWebSnapshotFilename(raw: string): string {
  const base = path
    .basename(raw || 'web-snapshot.md')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
  if (!base || base === '.' || base === '..') return 'web-snapshot.md';
  const ext = path.extname(base).toLowerCase();
  if (!ext || !SAFE_EXT_RE.test(ext)) {
    return `${base.replace(/\.+$/, '') || 'web-snapshot'}.md`;
  }
  return base;
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isRealPathInsideDir(targetPath: string, baseDir: string): boolean {
  if (!isPathInsideDir(targetPath, baseDir)) return false;
  try {
    const realTarget = fs.realpathSync(targetPath);
    const realBase = fs.realpathSync(baseDir);
    return isPathInsideDir(realTarget, realBase);
  } catch {
    return false;
  }
}

function defaultVaultDir(): string {
  const envDir =
    process.env.LEARNING_OS_VAULT_DIR?.trim() || process.env.VAULT_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../../../vault');
}

function assertSafeId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: "${id}"`);
  }
  return trimmed;
}

export function assertSafeAnnotationKey(targetKey: string): string {
  if (typeof targetKey !== 'string') {
    throw new Error('Invalid annotation targetKey: expected string');
  }
  const trimmed = targetKey.trim();
  if (
    !trimmed ||
    trimmed.startsWith('.') ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    !SAFE_TARGET_KEY_RE.test(trimmed)
  ) {
    throw new Error(`Invalid annotation targetKey: "${targetKey}"`);
  }
  return trimmed;
}

function slugifyId(prefix: string, raw: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const rand = crypto.randomBytes(3).toString('hex');
  return ascii ? `${prefix}-${ascii}-${rand}` : `${prefix}-${rand}`;
}

function generateId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}-${ts}-${rand}`;
}

function extractSearchableText(card: KnowledgeCard): string {
  const parts: string[] = [];
  if (card.renderKind === 'interactive-html') {
    const visibleHtml = card.content
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    parts.push(visibleHtml);
  } else {
    parts.push(card.content);
  }

  if (card.videoMeta?.notes?.length) {
    for (const note of card.videoMeta.notes) {
      parts.push(`${note.timeLabel} ${note.title} ${note.summary}`);
    }
  }
  if (card.videoMeta?.transcript?.length) {
    for (const seg of card.videoMeta.transcript) {
      parts.push(seg.text);
    }
  }
  return parts.join('\n').trim();
}

function maskApiKey(raw: string): { hasApiKey: boolean; apiKeyMasked: string } {
  const key = raw.trim();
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

function isProviderKind(value: unknown): value is ProviderKind {
  return (
    value === 'deepseek' ||
    value === 'openai-compatible' ||
    value === 'openai' ||
    value === 'anthropic' ||
    value === 'google' ||
    value === 'ollama'
  );
}

function readJsonFile<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function isTranscriptionProvider(value: unknown): value is TranscriptionConfig['provider'] {
  return value === 'openai-compatible' || value === 'local-whisper';
}

function writeTextFileAtomic(filePath: string, payload: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error.
    }
    fs.writeFileSync(filePath, payload, 'utf8');
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  writeTextFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function buildFtsQuery(raw: string): string | null {
  const terms = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["'*^():-]/g, '').trim())
    .filter((t) => t.length >= 2);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t}"*`).join(' AND ');
}

export class VaultStore {
  private readonly vaultDir: string;
  private readonly pluginsDir: string;
  private readonly chatsDir: string;
  private readonly chatSessionsDir: string;
  private readonly snapshotsDir: string;
  private readonly revisionsDir: string;
  private readonly annotationsDir: string;
  private readonly referencesDir: string;
  private readonly mediaFramesDir: string;
  private readonly toolsDir: string;
  private readonly plansFile: string;
  private readonly stickiesFile: string;
  private readonly settingsFile: string;
  private readonly preferencesFile: string;
  private readonly mcpServersFile: string;
  private readonly diagnosticErrorsFile: string;
  private readonly syncMetaFile: string;
  private readonly memoryFile: string;
  private readonly sqliteFile: string;
  private readonly seedDemo: boolean;

  private db: SqliteDatabaseLike | null = null;
  private ftsEnabled = false;
  private initialized = false;

  constructor(dirOrOptions?: string | VaultStoreOptions) {
    const opts: VaultStoreOptions =
      typeof dirOrOptions === 'string' ? { vaultDir: dirOrOptions } : dirOrOptions || {};
    const resolvedDir = opts.vaultDir || opts.rootDir || defaultVaultDir();
    this.seedDemo =
      typeof opts.seedDemo === 'boolean' ? opts.seedDemo : process.env.VITEST === 'true';

    this.vaultDir = path.resolve(resolvedDir);
    this.pluginsDir = path.join(this.vaultDir, 'plugins');
    this.chatsDir = path.join(this.vaultDir, 'chats');
    this.chatSessionsDir = path.join(this.vaultDir, 'chat-sessions');
    this.snapshotsDir = path.join(this.vaultDir, 'snapshots');
    this.revisionsDir = path.join(this.vaultDir, 'revisions');
    this.annotationsDir = path.join(this.vaultDir, 'annotations');
    this.referencesDir = path.join(this.vaultDir, 'references');
    this.mediaFramesDir = path.join(this.vaultDir, 'media', 'frames');
    this.toolsDir = path.join(this.vaultDir, 'tools');
    this.plansFile = path.join(this.vaultDir, 'plans.json');
    this.stickiesFile = path.join(this.vaultDir, 'stickies.json');
    this.settingsFile = path.join(this.vaultDir, 'settings.json');
    this.preferencesFile = path.join(this.vaultDir, 'preferences.json');
    this.mcpServersFile = path.join(this.vaultDir, 'mcp-servers.json');
    this.diagnosticErrorsFile = path.join(this.vaultDir, 'diagnostic-errors.json');
    this.syncMetaFile = path.join(this.vaultDir, 'sync-meta.json');
    this.memoryFile = path.join(this.vaultDir, 'memory.md');
    this.sqliteFile = path.join(this.vaultDir, 'index.sqlite');
  }

  getVaultDir(): string {
    return this.vaultDir;
  }

  getToolsDir(): string {
    return this.toolsDir;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.vaultDir, { recursive: true });
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    fs.mkdirSync(this.chatsDir, { recursive: true });
    fs.mkdirSync(this.chatSessionsDir, { recursive: true });
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    fs.mkdirSync(this.revisionsDir, { recursive: true });
    fs.mkdirSync(this.annotationsDir, { recursive: true });
    fs.mkdirSync(this.referencesDir, { recursive: true });
    fs.mkdirSync(this.toolsDir, { recursive: true });
  }

  private initSqlite(): void {
    if (this.db) return;
    try {
      const req = createRequire(import.meta.url);
      const sqliteMod = req('node:sqlite') as {
        DatabaseSync: new (location: string) => SqliteDatabaseLike;
      };
      const db = new sqliteMod.DatabaseSync(this.sqliteFile);
      db.exec(`
        CREATE TABLE IF NOT EXISTS cards_meta (
          card_id TEXT PRIMARY KEY,
          plugin_id TEXT NOT NULL,
          title TEXT NOT NULL,
          tag TEXT NOT NULL,
          summary TEXT NOT NULL,
          content TEXT NOT NULL
        );
      `);
      try {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS cards_fts USING fts5(
            card_id UNINDEXED,
            plugin_id UNINDEXED,
            title,
            tag,
            summary,
            content
          );
        `);
        this.ftsEnabled = true;
      } catch {
        this.ftsEnabled = false;
      }
      this.db = db;
    } catch {
      this.db = null;
      this.ftsEnabled = false;
    }
  }

  private indexCard(card: KnowledgeCard): void {
    if (!this.db) return;
    if (card.deletedAt) {
      this.removeCardFromIndex(card.id);
      return;
    }
    const searchableContent = extractSearchableText(card);
    try {
      this.db
        .prepare(
          `INSERT INTO cards_meta (card_id, plugin_id, title, tag, summary, content)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(card_id) DO UPDATE SET
             plugin_id = excluded.plugin_id,
             title = excluded.title,
             tag = excluded.tag,
             summary = excluded.summary,
             content = excluded.content`,
        )
        .run(card.id, card.pluginId, card.title, card.tag, card.summary, searchableContent);

      if (this.ftsEnabled) {
        this.db.prepare('DELETE FROM cards_fts WHERE card_id = ?').run(card.id);
        this.db
          .prepare(
            'INSERT INTO cards_fts (card_id, plugin_id, title, tag, summary, content) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(card.id, card.pluginId, card.title, card.tag, card.summary, searchableContent);
      }
    } catch {
      // Fail-soft on search index writes; JSON files remain source of truth.
    }
  }

  private removeCardFromIndex(cardId: string): void {
    if (!this.db) return;
    try {
      this.db.prepare('DELETE FROM cards_meta WHERE card_id = ?').run(cardId);
      if (this.ftsEnabled) {
        this.db.prepare('DELETE FROM cards_fts WHERE card_id = ?').run(cardId);
      }
    } catch {
      // Fail-soft.
    }
  }

  private rebuildSearchIndex(): void {
    if (!this.db) return;
    try {
      this.db.exec('DELETE FROM cards_meta;');
      if (this.ftsEnabled) {
        this.db.exec('DELETE FROM cards_fts;');
      }
      const plugins = this.listPlugins();
      for (const plugin of plugins) {
        for (const card of plugin.cards) {
          this.indexCard(card);
        }
      }
    } catch {
      // Fail-soft.
    }
  }

  private pluginManifestPath(pluginId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    return path.join(this.pluginsDir, safePluginId, 'manifest.json');
  }

  private pluginCardsDir(pluginId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    return path.join(this.pluginsDir, safePluginId, 'cards');
  }

  private cardFilePath(pluginId: string, cardId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const safeCardId = assertSafeId(cardId, 'cardId');
    return path.join(this.pluginsDir, safePluginId, 'cards', `${safeCardId}.json`);
  }

  private chatFilePath(cardId: string): string {
    const safeCardId = assertSafeId(cardId, 'cardId');
    return path.join(this.chatsDir, `${safeCardId}.json`);
  }

  private chatSessionsFilePath(scopeId: string): string {
    const safeScopeId = assertSafeId(scopeId, 'scopeId');
    return path.join(this.chatSessionsDir, `${safeScopeId}.json`);
  }

  private saveCardSnapshot(card: KnowledgeCard, reason: 'update' | 'delete'): string {
    this.ensureDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rand = crypto.randomBytes(2).toString('hex');
    const filename = `${card.pluginId}__${card.id}__${reason}__${stamp}_${rand}.json`;
    const filePath = path.join(this.snapshotsDir, filename);
    writeJsonFile(filePath, {
      snapshotAt: new Date().toISOString(),
      reason,
      pluginId: card.pluginId,
      cardId: card.id,
      card,
    });
    return filePath;
  }

  private hasAnyPluginsOnDisk(): boolean {
    if (!fs.existsSync(this.pluginsDir)) return false;
    const entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(this.pluginsDir, entry.name, 'manifest.json');
      if (fs.existsSync(manifestPath)) return true;
    }
    return false;
  }

  async init(): Promise<void> {
    this.ensureDirs();
    this.initSqlite();

    if (!this.hasAnyPluginsOnDisk() && this.seedDemo) {
      this.seedDemoWorkspace();
    } else {
      if (!fs.existsSync(this.plansFile)) {
        writeJsonFile(this.plansFile, []);
      }
      if (!fs.existsSync(this.stickiesFile)) {
        writeJsonFile(this.stickiesFile, []);
      }
      this.rebuildSearchIndex();
    }

    this.initialized = true;
  }

  seedDemoWorkspace(locale: AppLocale = 'zh-CN'): {
    plugins: KnowledgePluginWithCards[];
    plans: StudyPlanItem[];
    stickies: StickyNote[];
  } {
    this.ensureDirs();
    if (!this.db) {
      this.initSqlite();
    }

    const seed = createStarterSeed(isAppLocale(locale) ? locale : 'zh-CN');
    for (const plugin of seed.plugins) {
      const { cards, ...manifest } = plugin;
      const manifestPath = this.pluginManifestPath(manifest.id);
      if (!fs.existsSync(manifestPath)) {
        writeJsonFile(manifestPath, manifest);
      }
      fs.mkdirSync(this.pluginCardsDir(manifest.id), { recursive: true });
      for (const card of cards) {
        const cardPath = this.cardFilePath(manifest.id, card.id);
        if (!fs.existsSync(cardPath)) {
          writeJsonFile(cardPath, card);
        }
      }
    }

    const existingPlans = this.listPlans();
    if (existingPlans.length === 0) {
      writeJsonFile(this.plansFile, seed.plans);
    }

    const existingStickies = this.readRawStickies();
    if (existingStickies.length === 0) {
      writeJsonFile(this.stickiesFile, seed.stickies);
    }

    this.rebuildSearchIndex();
    this.recordBulkSeedSync();
    return {
      plugins: this.listPlugins(),
      plans: this.listPlans(),
      stickies: this.listStickies(),
    };
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors.
      }
      this.db = null;
      this.ftsEnabled = false;
    }
  }

  listSnapshots(pluginId?: string, cardId?: string): string[] {
    if (!fs.existsSync(this.snapshotsDir)) return [];
    const prefix =
      pluginId && cardId
        ? `${pluginId}__${cardId}__`
        : pluginId
          ? `${pluginId}__`
          : '';
    return fs
      .readdirSync(this.snapshotsDir)
      .filter((name) => name.endsWith('.json') && (!prefix || name.startsWith(prefix)))
      .sort();
  }

  // -------------------- Plugins --------------------

  private readAllCardsForPlugin(pluginId: string): KnowledgeCard[] {
    const cardsDir = this.pluginCardsDir(pluginId);
    const cards: KnowledgeCard[] = [];
    if (fs.existsSync(cardsDir)) {
      const files = fs.readdirSync(cardsDir);
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const card = readJsonFile<KnowledgeCard>(path.join(cardsDir, file));
        if (card && typeof card.id === 'string' && typeof card.title === 'string') {
          cards.push(card);
        }
      }
    }

    cards.sort((a, b) => {
      const orderDiff = (a.order ?? 0) - (b.order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
    return cards;
  }

  private getPluginWithAllCards(pluginId: string): KnowledgePluginWithCards | null {
    if (!SAFE_ID_RE.test(pluginId.trim())) return null;
    const manifest = readJsonFile<KnowledgePluginManifest>(this.pluginManifestPath(pluginId));
    if (!manifest || typeof manifest.id !== 'string' || typeof manifest.name !== 'string') {
      return null;
    }

    return {
      ...manifest,
      cards: this.readAllCardsForPlugin(pluginId),
    };
  }

  private listPluginsIncludingTrashed(): KnowledgePluginWithCards[] {
    if (!fs.existsSync(this.pluginsDir)) return [];
    const entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
    const plugins: KnowledgePluginWithCards[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!SAFE_ID_RE.test(entry.name)) continue;
      const plugin = this.getPluginWithAllCards(entry.name);
      if (plugin) plugins.push(plugin);
    }

    plugins.sort((a, b) => {
      const rankA = STARTER_PLUGIN_ORDER[a.id];
      const rankB = STARTER_PLUGIN_ORDER[b.id];
      if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
      if (rankA !== undefined) return -1;
      if (rankB !== undefined) return 1;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    return plugins;
  }

  listPlugins(): KnowledgePluginWithCards[] {
    return this.listPluginsIncludingTrashed().map((plugin) => ({
      ...plugin,
      cards: plugin.cards.filter((c) => !c.deletedAt),
    }));
  }

  getPlugin(pluginId: string): KnowledgePluginWithCards | null {
    const full = this.getPluginWithAllCards(pluginId);
    if (!full) return null;
    return {
      ...full,
      cards: full.cards.filter((c) => !c.deletedAt),
    };
  }

  listTrashedCards(pluginId: string): KnowledgeCard[] {
    if (!SAFE_ID_RE.test((pluginId || '').trim())) return [];
    if (!fs.existsSync(this.pluginManifestPath(pluginId.trim()))) return [];
    return this.readAllCardsForPlugin(pluginId.trim())
      .filter((c) => Boolean(c.deletedAt))
      .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  }

  createPlugin(
    input: Omit<KnowledgePluginManifest, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): KnowledgePluginManifest {
    this.ensureDirs();
    const id = input.id
      ? assertSafeId(input.id, 'pluginId')
      : slugifyId('plug', input.shortName || input.name);
    const now = new Date().toISOString();
    const manifest: KnowledgePluginManifest = {
      id,
      name: input.name,
      shortName: input.shortName,
      tagline: input.tagline,
      icon: input.icon,
      accent: input.accent,
      tutorPersona: input.tutorPersona,
      systemPrompt: input.systemPrompt,
      createdAt: now,
      updatedAt: now,
    };
    writeJsonFile(this.pluginManifestPath(id), manifest);
    fs.mkdirSync(this.pluginCardsDir(id), { recursive: true });
    this.recordSyncMutation('plugin', id);
    return manifest;
  }

  updatePlugin(
    pluginId: string,
    patch: Partial<
      Pick<
        KnowledgePluginManifest,
        'name' | 'shortName' | 'tagline' | 'icon' | 'accent' | 'tutorPersona' | 'systemPrompt'
      >
    >,
  ): KnowledgePluginWithCards | null {
    if (!SAFE_ID_RE.test((pluginId || '').trim())) return null;
    const safePluginId = pluginId.trim();
    const existing = this.getPlugin(safePluginId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const updatedManifest: KnowledgePluginManifest = {
      id: existing.id,
      name:
        typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : existing.name,
      shortName:
        typeof patch.shortName === 'string' && patch.shortName.trim()
          ? patch.shortName.trim()
          : existing.shortName,
      tagline: typeof patch.tagline === 'string' ? patch.tagline.trim() : existing.tagline,
      icon:
        typeof patch.icon === 'string' && VALID_PLUGIN_ICONS.has(patch.icon as PluginIconKind)
          ? (patch.icon as PluginIconKind)
          : existing.icon,
      accent:
        typeof patch.accent === 'string' && VALID_ACCENT_TOKENS.has(patch.accent as AccentToken)
          ? (patch.accent as AccentToken)
          : existing.accent,
      tutorPersona:
        typeof patch.tutorPersona === 'string' ? patch.tutorPersona.trim() : existing.tutorPersona,
      systemPrompt:
        typeof patch.systemPrompt === 'string' ? patch.systemPrompt.trim() : existing.systemPrompt,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    writeJsonFile(this.pluginManifestPath(safePluginId), updatedManifest);
    this.recordSyncMutation('plugin', safePluginId);
    return {
      ...updatedManifest,
      cards: existing.cards,
    };
  }

  private cleanupPluginData(existing: KnowledgePluginWithCards, deletedAt?: string): void {
    const safePluginId = existing.id;
    const pluginScopeId = `plugin-${safePluginId}`;
    const allCards = this.readAllCardsForPlugin(safePluginId);

    for (const c of allCards) {
      this.removeCardFromIndex(c.id);
      try {
        this.deleteAnnotationDoc(`card:${c.id}`);
        for (const pageDoc of this.listAnnotationDocsByPrefix(`pdf:${c.id}:`)) {
          this.deleteAnnotationDoc(pageDoc.targetKey);
        }
        const cardSessionsFile = this.chatSessionsFilePath(c.id);
        if (fs.existsSync(cardSessionsFile)) {
          fs.unlinkSync(cardSessionsFile);
        }
        const cardChatFile = this.chatFilePath(c.id);
        if (fs.existsSync(cardChatFile)) {
          fs.unlinkSync(cardChatFile);
          this.recordSyncDeletion('chat', c.id, undefined, deletedAt);
        }
      } catch {
        // Fail-soft on optional per-card cleanup.
      }
    }

    try {
      const pluginSessionsFile = this.chatSessionsFilePath(pluginScopeId);
      if (fs.existsSync(pluginSessionsFile)) {
        fs.unlinkSync(pluginSessionsFile);
      }
      const pluginChatFile = this.chatFilePath(pluginScopeId);
      if (fs.existsSync(pluginChatFile)) {
        fs.unlinkSync(pluginChatFile);
        this.recordSyncDeletion('chat', pluginScopeId, undefined, deletedAt);
      }
    } catch {
      // Fail-soft on plugin chat cleanup.
    }

    try {
      const pluginRevisionsDir = path.join(this.revisionsDir, safePluginId);
      if (isPathInsideDir(pluginRevisionsDir, this.revisionsDir) && fs.existsSync(pluginRevisionsDir)) {
        fs.rmSync(pluginRevisionsDir, { recursive: true, force: true });
      }
    } catch {
      // Fail-soft on revision directory cleanup.
    }

    try {
      const pluginFramesDir = path.join(this.mediaFramesDir, safePluginId);
      if (isPathInsideDir(pluginFramesDir, this.mediaFramesDir) && fs.existsSync(pluginFramesDir)) {
        fs.rmSync(pluginFramesDir, { recursive: true, force: true });
      }
    } catch {
      // Fail-soft on video frames directory cleanup.
    }

    const pluginDir = path.join(this.pluginsDir, safePluginId);
    if (isPathInsideDir(pluginDir, this.pluginsDir) && fs.existsSync(pluginDir)) {
      fs.rmSync(pluginDir, { recursive: true, force: true });
    }
  }

  deletePlugin(pluginId: string): boolean {
    if (!SAFE_ID_RE.test((pluginId || '').trim())) return false;
    const safePluginId = pluginId.trim();
    const existing = this.getPlugin(safePluginId);
    if (!existing) return false;

    this.cleanupPluginData(existing);
    this.recordSyncDeletion('plugin', safePluginId);
    return true;
  }

  // -------------------- Cards --------------------

  getCard(pluginId: string, cardId: string): KnowledgeCard | null {
    if (!SAFE_ID_RE.test(pluginId.trim()) || !SAFE_ID_RE.test(cardId.trim())) return null;
    const card = readJsonFile<KnowledgeCard>(this.cardFilePath(pluginId, cardId));
    if (!card || typeof card.id !== 'string' || typeof card.title !== 'string') return null;
    return card;
  }

  private cardFramesDir(pluginId: string, cardId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const safeCardId = assertSafeId(cardId, 'cardId');
    return path.join(this.mediaFramesDir, safePluginId, safeCardId);
  }

  private externalizeCardVideoFrames(
    pluginId: string,
    cardId: string,
    videoMeta: KnowledgeCard['videoMeta'],
  ): KnowledgeCard['videoMeta'] {
    if (!videoMeta || !Array.isArray(videoMeta.notes) || videoMeta.notes.length === 0) {
      return videoMeta;
    }

    const framesDir = this.cardFramesDir(pluginId, cardId);
    if (!isPathInsideDir(framesDir, this.mediaFramesDir)) {
      return videoMeta;
    }

    let changed = false;
    const nextNotes: VideoHighlightNote[] = videoMeta.notes.map((note) => {
      if (!note || typeof note.frameDataUrl !== 'string') return note;
      const trimmed = note.frameDataUrl.trim();
      if (!trimmed) {
        const { frameDataUrl: _empty, ...rest } = note;
        changed = true;
        return rest;
      }
      const match = FRAME_DATA_URL_RE.exec(trimmed);
      if (!match) return note;

      const mimeKey = match[1].toLowerCase();
      const format = FRAME_EXT_BY_MIME[mimeKey];
      if (!format) return note;

      const base64Payload = match[2].replace(/\s+/g, '');
      if (!base64Payload) return note;

      const buf = Buffer.from(base64Payload, 'base64');
      if (buf.byteLength === 0) return note;

      const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
      const assetId = `frm-${hash}`;
      const targetPath = path.join(framesDir, `${assetId}${format.ext}`);
      if (!isPathInsideDir(targetPath, this.mediaFramesDir)) return note;

      if (!fs.existsSync(targetPath)) {
        writeBufferFileAtomic(targetPath, buf);
      }

      const { frameDataUrl: _inline, ...rest } = note;
      changed = true;
      return {
        ...rest,
        frameAssetId: assetId,
      };
    });

    if (!changed) return videoMeta;
    return {
      ...videoMeta,
      notes: nextNotes,
    };
  }

  private pruneOrphanedCardFrames(
    pluginId: string,
    cardId: string,
    videoMeta: KnowledgeCard['videoMeta'],
  ): void {
    try {
      const framesDir = this.cardFramesDir(pluginId, cardId);
      if (!isPathInsideDir(framesDir, this.mediaFramesDir) || !fs.existsSync(framesDir)) {
        return;
      }

      const activeAssetIds = new Set<string>();
      for (const note of videoMeta?.notes ?? []) {
        if (typeof note?.frameAssetId === 'string' && SAFE_FRAME_ASSET_ID_RE.test(note.frameAssetId.trim())) {
          activeAssetIds.add(note.frameAssetId.trim());
        }
      }

      const entries = fs.readdirSync(framesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (ext !== '.jpg' && ext !== '.png' && ext !== '.webp') continue;
        const stem = entry.name.slice(0, -ext.length);
        if (!activeAssetIds.has(stem)) {
          const fp = path.join(framesDir, entry.name);
          if (isPathInsideDir(fp, framesDir)) {
            fs.unlinkSync(fp);
          }
        }
      }

      const remaining = fs.readdirSync(framesDir);
      if (remaining.length === 0) {
        fs.rmdirSync(framesDir);
      }
    } catch {
      // Fail-soft on orphaned video frame cleanup.
    }
  }

  private deleteCardFramesDir(pluginId: string, cardId: string): void {
    try {
      const framesDir = this.cardFramesDir(pluginId, cardId);
      if (isPathInsideDir(framesDir, this.mediaFramesDir) && fs.existsSync(framesDir)) {
        fs.rmSync(framesDir, { recursive: true, force: true });
      }
    } catch {
      // Fail-soft on video frame directory cleanup.
    }
  }

  getVideoFrameFile(
    pluginId: string,
    cardId: string,
    assetId: string,
  ): { absPath: string; mimeType: string; size: number } | null {
    const cleanPluginId = (pluginId || '').trim();
    const cleanCardId = (cardId || '').trim();
    const rawAssetId = (assetId || '').trim();
    if (!SAFE_ID_RE.test(cleanPluginId) || !SAFE_ID_RE.test(cleanCardId) || !rawAssetId) {
      return null;
    }

    const strippedAssetId = rawAssetId.replace(/\.(?:jpg|jpeg|png|webp)$/i, '');
    if (!SAFE_FRAME_ASSET_ID_RE.test(strippedAssetId)) {
      return null;
    }

    const framesDir = path.join(this.mediaFramesDir, cleanPluginId, cleanCardId);
    if (!isPathInsideDir(framesDir, this.mediaFramesDir) || !fs.existsSync(framesDir)) {
      return null;
    }

    for (const candidate of FRAME_CANDIDATE_EXTS) {
      const candidatePath = path.join(framesDir, `${strippedAssetId}${candidate.ext}`);
      if (!fs.existsSync(candidatePath)) continue;
      if (!isRealPathInsideDir(candidatePath, framesDir)) continue;
      try {
        const stat = fs.statSync(candidatePath);
        if (stat.isFile()) {
          return {
            absPath: candidatePath,
            mimeType: candidate.mimeType,
            size: stat.size,
          };
        }
      } catch {
        continue;
      }
    }

    return null;
  }

  createCard(
    pluginId: string,
    input: Omit<KnowledgeCard, 'id' | 'pluginId' | 'fsrs' | 'order' | 'createdAt' | 'updatedAt'> & {
      id?: string;
    },
  ): KnowledgeCard {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const plugin = this.getPlugin(safePluginId);
    if (!plugin) {
      throw new Error(`Plugin not found: ${safePluginId}`);
    }

    const id = input.id ? assertSafeId(input.id, 'cardId') : generateId('card');
    const maxOrder = plugin.cards.reduce((max, c) => Math.max(max, c.order), -1);
    const now = new Date().toISOString();
    const normalizedVideoMeta =
      input.videoMeta !== undefined
        ? this.externalizeCardVideoFrames(safePluginId, id, input.videoMeta)
        : undefined;

    const normalizedOriginChat = normalizeOriginChat(input.originChat);
    const normalizedDeletedAt =
      typeof input.deletedAt === 'string' && input.deletedAt.trim()
        ? input.deletedAt.trim()
        : undefined;

    const card: KnowledgeCard = {
      id,
      pluginId: safePluginId,
      title: input.title,
      tag: input.tag,
      bentoSpan: input.bentoSpan,
      accent: input.accent,
      estimatedMinutes: input.estimatedMinutes,
      summary: input.summary,
      renderKind: input.renderKind,
      content: input.content,
      ...(input.highlights !== undefined ? { highlights: input.highlights } : {}),
      ...(normalizedVideoMeta !== undefined ? { videoMeta: normalizedVideoMeta } : {}),
      ...(input.pdfMeta !== undefined ? { pdfMeta: input.pdfMeta } : {}),
      ...(normalizedOriginChat ? { originChat: normalizedOriginChat } : {}),
      ...(normalizedDeletedAt ? { deletedAt: normalizedDeletedAt } : {}),
      ...(input.pinned !== undefined ? { pinned: Boolean(input.pinned) } : {}),
      fsrs: createInitialFsrsState(),
      order: maxOrder + 1,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonFile(this.cardFilePath(safePluginId, id), card);
    this.touchPluginUpdatedAt(safePluginId, now);
    this.indexCard(card);
    this.recordSyncMutation('card', id, safePluginId);
    return card;
  }

  private cardRevisionsPath(pluginId: string, cardId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const safeCardId = assertSafeId(cardId, 'cardId');
    return path.join(this.revisionsDir, safePluginId, `${safeCardId}.json`);
  }

  listCardRevisions(pluginId: string, cardId: string): CardRevision[] {
    if (!SAFE_ID_RE.test((pluginId || '').trim()) || !SAFE_ID_RE.test((cardId || '').trim())) {
      return [];
    }
    const raw = readJsonFile<CardRevision[]>(this.cardRevisionsPath(pluginId, cardId));
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (rev) =>
        rev &&
        typeof rev.revisionId === 'string' &&
        typeof rev.cardId === 'string' &&
        typeof rev.content === 'string',
    );
  }

  saveCardRevision(pluginId: string, cardId: string, reason = '更新前自动备份'): CardRevision | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    this.ensureDirs();
    const revisions = this.listCardRevisions(existing.pluginId, existing.id);
    const rev: CardRevision = {
      revisionId: generateId('rev'),
      cardId: existing.id,
      pluginId: existing.pluginId,
      content: existing.content,
      title: existing.title,
      summary: existing.summary,
      reason: (reason || '更新前自动备份').trim().slice(0, 120) || '更新前自动备份',
      createdAt: new Date().toISOString(),
    };
    const next = [rev, ...revisions].slice(0, MAX_CARD_REVISIONS);
    writeJsonFile(this.cardRevisionsPath(existing.pluginId, existing.id), next);
    return rev;
  }

  rollbackCardRevision(pluginId: string, cardId: string, revisionId: string): KnowledgeCard | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    const targetId = (revisionId || '').trim();
    if (!targetId) return null;
    const revisions = this.listCardRevisions(existing.pluginId, existing.id);
    const target = revisions.find((r) => r.revisionId === targetId);
    if (!target) return null;

    // Save current version as a revision first so rollback itself can be undone
    this.saveCardRevision(existing.pluginId, existing.id, `回退前保存（目标：${target.reason}）`);
    this.saveCardSnapshot(existing, 'update');

    const now = new Date().toISOString();
    const restored: KnowledgeCard = {
      ...existing,
      content: target.content,
      title: target.title,
      summary: target.summary,
      updatedAt: now,
    };

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), restored);
    this.touchPluginUpdatedAt(existing.pluginId, now);
    this.indexCard(restored);
    this.recordSyncMutation('card', existing.id, existing.pluginId);
    return restored;
  }

  updateCard(
    pluginId: string,
    cardId: string,
    patch: Partial<KnowledgeCard>,
    options?: { revisionReason?: string; skipAutoRevision?: boolean },
  ): KnowledgeCard | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    this.saveCardSnapshot(existing, 'update');

    if (
      patch.content !== undefined &&
      patch.content !== existing.content &&
      !options?.skipAutoRevision
    ) {
      const latest = this.listCardRevisions(existing.pluginId, existing.id)[0];
      const recentlySavedIdentical =
        latest &&
        latest.content === existing.content &&
        latest.title === existing.title &&
        Date.now() - Date.parse(latest.createdAt) < 5000;
      if (!recentlySavedIdentical) {
        this.saveCardRevision(
          existing.pluginId,
          existing.id,
          options?.revisionReason || '编辑内容前自动备份',
        );
      }
    }

    const now = new Date().toISOString();
    const mergedVideoMeta =
      patch.videoMeta !== undefined
        ? this.externalizeCardVideoFrames(existing.pluginId, existing.id, patch.videoMeta)
        : existing.videoMeta;
    const normalizedOriginChat =
      patch.originChat !== undefined
        ? normalizeOriginChat(patch.originChat)
        : existing.originChat;
    const updated: KnowledgeCard = {
      ...existing,
      ...patch,
      ...(mergedVideoMeta !== undefined ? { videoMeta: mergedVideoMeta } : {}),
      ...(normalizedOriginChat ? { originChat: normalizedOriginChat } : {}),
      id: existing.id,
      pluginId: existing.pluginId,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    if (patch.originChat !== undefined && !normalizedOriginChat) {
      delete updated.originChat;
    }
    if (patch.deletedAt !== undefined && (!patch.deletedAt || !String(patch.deletedAt).trim())) {
      delete updated.deletedAt;
    }

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), updated);
    if (patch.videoMeta !== undefined) {
      this.pruneOrphanedCardFrames(existing.pluginId, existing.id, updated.videoMeta);
    }
    this.touchPluginUpdatedAt(existing.pluginId, now);
    this.indexCard(updated);
    this.recordSyncMutation('card', existing.id, existing.pluginId);
    return updated;
  }

  addCardHighlight(
    pluginId: string,
    cardId: string,
    input: {
      text: string;
      color?: CardHighlight['color'];
      style?: CardHighlight['style'];
      note?: string;
    },
  ): { card: KnowledgeCard; highlight: CardHighlight; deduplicated: boolean } | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    const text = typeof input?.text === 'string' ? input.text.trim() : '';
    if (!text) return null;

    const validColor: CardHighlight['color'] | undefined =
      typeof input.color === 'string' &&
      VALID_HIGHLIGHT_COLORS.has(input.color as CardHighlight['color'])
        ? (input.color as CardHighlight['color'])
        : undefined;
    const validStyle: HighlightStyle | undefined =
      typeof input.style === 'string' && VALID_HIGHLIGHT_STYLES.has(input.style as HighlightStyle)
        ? (input.style as HighlightStyle)
        : undefined;
    const hasNoteInput = input.note !== undefined;
    const normalizedNote = typeof input.note === 'string' ? input.note.trim() : '';

    const currentHighlights: CardHighlight[] = Array.isArray(existing.highlights)
      ? existing.highlights.map((h) => ({ ...h }))
      : [];
    const key = text.toLowerCase();
    const existingIdx = currentHighlights.findIndex(
      (h) => typeof h?.text === 'string' && h.text.trim().toLowerCase() === key,
    );

    const now = new Date().toISOString();
    let savedHighlight: CardHighlight;
    let deduplicated = false;

    if (existingIdx !== -1) {
      deduplicated = true;
      const prev = currentHighlights[existingIdx];
      const nextNote = hasNoteInput ? normalizedNote || undefined : prev.note;
      savedHighlight = {
        id: prev.id || generateId('hl'),
        text: prev.text.trim() || text,
        color: validColor ?? prev.color ?? 'yellow',
        style: validStyle ?? prev.style ?? 'highlight',
        ...(nextNote ? { note: nextNote } : {}),
        createdAt: prev.createdAt || now,
      };
      currentHighlights[existingIdx] = savedHighlight;
    } else {
      savedHighlight = {
        id: generateId('hl'),
        text,
        color: validColor ?? 'yellow',
        style: validStyle ?? 'highlight',
        ...(normalizedNote ? { note: normalizedNote } : {}),
        createdAt: now,
      };
      currentHighlights.push(savedHighlight);
    }

    this.saveCardSnapshot(existing, 'update');
    this.saveCardRevision(
      existing.pluginId,
      existing.id,
      deduplicated ? '更新高亮标注前自动备份' : '添加高亮标注前自动备份',
    );

    const updated: KnowledgeCard = {
      ...existing,
      highlights: currentHighlights,
      updatedAt: now,
    };

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), updated);
    this.touchPluginUpdatedAt(existing.pluginId, now);
    this.indexCard(updated);
    this.recordSyncMutation('card', existing.id, existing.pluginId);

    return {
      card: updated,
      highlight: savedHighlight,
      deduplicated,
    };
  }

  reorderCards(pluginId: string, orderedCardIds: string[]): KnowledgeCard[] {
    const plugin = this.getPlugin(pluginId);
    if (!plugin) return [];

    const byId = new Map<string, KnowledgeCard>(plugin.cards.map((c) => [c.id, c]));
    const ordered: KnowledgeCard[] = [];
    const seen = new Set<string>();

    for (const id of orderedCardIds) {
      if (seen.has(id)) continue;
      const card = byId.get(id);
      if (card) {
        ordered.push(card);
        seen.add(id);
      }
    }

    for (const card of plugin.cards) {
      if (!seen.has(card.id)) {
        ordered.push(card);
        seen.add(card.id);
      }
    }

    const now = new Date().toISOString();
    const result: KnowledgeCard[] = [];
    const changedCardIds: string[] = [];
    for (let idx = 0; idx < ordered.length; idx++) {
      const card = ordered[idx];
      if (card.order !== idx) {
        const updated: KnowledgeCard = { ...card, order: idx, updatedAt: now };
        writeJsonFile(this.cardFilePath(plugin.id, updated.id), updated);
        result.push(updated);
        changedCardIds.push(updated.id);
      } else {
        result.push(card);
      }
    }

    this.touchPluginUpdatedAt(plugin.id, now);
    for (const cid of changedCardIds) {
      this.recordSyncMutation('card', cid, plugin.id);
    }
    return result;
  }

  reviewCard(pluginId: string, cardId: string, rating: 1 | 2 | 3 | 4): KnowledgeCard | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    const now = new Date();
    const nextFsrs = scheduleFsrsReview(existing.fsrs, rating, now);

    const updated: KnowledgeCard = {
      ...existing,
      fsrs: nextFsrs,
      updatedAt: now.toISOString(),
    };

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), updated);
    this.recordSyncMutation('card', existing.id, existing.pluginId);
    return updated;
  }

  trashCard(pluginId: string, cardId: string): KnowledgeCard | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const trashed: KnowledgeCard = {
      ...existing,
      deletedAt: existing.deletedAt || now,
      updatedAt: now,
    };

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), trashed);
    this.removeCardFromIndex(existing.id);
    this.touchPluginUpdatedAt(existing.pluginId, now);
    this.recordSyncMutation('card', existing.id, existing.pluginId);
    return trashed;
  }

  restoreCard(pluginId: string, cardId: string): KnowledgeCard | null {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const { deletedAt: _cleared, ...rest } = existing;
    const restored: KnowledgeCard = {
      ...rest,
      updatedAt: now,
    };

    writeJsonFile(this.cardFilePath(existing.pluginId, existing.id), restored);
    this.indexCard(restored);
    this.touchPluginUpdatedAt(existing.pluginId, now);
    this.recordSyncMutation('card', existing.id, existing.pluginId);
    return restored;
  }

  permanentlyDeleteCard(pluginId: string, cardId: string): boolean {
    const existing = this.getCard(pluginId, cardId);
    if (!existing) return false;

    this.saveCardSnapshot(existing, 'delete');
    const filePath = this.cardFilePath(existing.pluginId, existing.id);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    this.removeCardFromIndex(existing.id);
    this.deleteCardFramesDir(existing.pluginId, existing.id);
    try {
      this.deleteAnnotationDoc(`card:${existing.id}`);
      const pageDocs = this.listAnnotationDocsByPrefix(`pdf:${existing.id}:`);
      for (const pageDoc of pageDocs) {
        this.deleteAnnotationDoc(pageDoc.targetKey);
      }
      const sessionsFile = this.chatSessionsFilePath(existing.id);
      if (fs.existsSync(sessionsFile)) {
        fs.unlinkSync(sessionsFile);
      }
      const chatFile = this.chatFilePath(existing.id);
      if (fs.existsSync(chatFile)) {
        fs.unlinkSync(chatFile);
        this.recordSyncDeletion('chat', existing.id);
      }
      const revisionsFile = this.cardRevisionsPath(existing.pluginId, existing.id);
      if (fs.existsSync(revisionsFile)) {
        fs.unlinkSync(revisionsFile);
      }
    } catch {
      // Fail-soft on optional annotation/session/chat/revision cleanup.
    }
    this.touchPluginUpdatedAt(existing.pluginId, new Date().toISOString());
    this.recordSyncDeletion('card', existing.id, existing.pluginId);
    return true;
  }

  emptyTrash(pluginId: string): number {
    const trashed = this.listTrashedCards(pluginId);
    let purged = 0;
    for (const card of trashed) {
      if (this.permanentlyDeleteCard(card.pluginId, card.id)) {
        purged += 1;
      }
    }
    return purged;
  }

  deleteCard(pluginId: string, cardId: string): boolean {
    return this.permanentlyDeleteCard(pluginId, cardId);
  }

  // -------------------- Vector Ink Annotations (vault/annotations/) --------------------

  private annotationFilePath(targetKey: string): string {
    const safeKey = assertSafeAnnotationKey(targetKey);
    const safeFilename = `${encodeURIComponent(safeKey)}.json`;
    const filePath = path.join(this.annotationsDir, safeFilename);
    if (!isPathInsideDir(filePath, this.annotationsDir)) {
      throw new Error(`Invalid annotation targetKey: "${targetKey}"`);
    }
    return filePath;
  }

  listAnnotationDocsByPrefix(prefix: string): InkAnnotationDoc[] {
    if (typeof prefix !== 'string') return [];
    const trimmed = prefix.trim();
    if (
      !trimmed ||
      trimmed.startsWith('.') ||
      trimmed.includes('..') ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0')
    ) {
      return [];
    }
    if (!fs.existsSync(this.annotationsDir)) return [];

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.annotationsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const docs: InkAnnotationDoc[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.') || entry.name.endsWith('.tmp')) {
        continue;
      }
      let decodedKey: string;
      try {
        decodedKey = decodeURIComponent(entry.name.slice(0, -5));
      } catch {
        continue;
      }
      if (!decodedKey.startsWith(trimmed)) continue;

      const fullPath = path.join(this.annotationsDir, entry.name);
      if (!isRealPathInsideDir(fullPath, this.annotationsDir)) continue;
      const raw = readJsonFile<InkAnnotationDoc>(fullPath);
      if (!raw || !Array.isArray(raw.strokes)) continue;

      docs.push({
        targetKey: decodedKey,
        strokes: raw.strokes.slice(-MAX_ANNOTATION_STROKES),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      });
    }

    docs.sort((a, b) => a.targetKey.localeCompare(b.targetKey, undefined, { numeric: true }));
    return docs;
  }

  getAnnotationDoc(targetKey: string): InkAnnotationDoc {
    const safeKey = assertSafeAnnotationKey(targetKey);
    const filePath = this.annotationFilePath(safeKey);
    const raw = readJsonFile<InkAnnotationDoc>(filePath);
    if (!raw || !Array.isArray(raw.strokes)) {
      return {
        targetKey: safeKey,
        strokes: [],
        updatedAt: '',
      };
    }
    return {
      targetKey: safeKey,
      strokes: raw.strokes.slice(-MAX_ANNOTATION_STROKES),
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    };
  }

  saveAnnotationDoc(targetKey: string, strokes: InkStroke[]): InkAnnotationDoc {
    const safeKey = assertSafeAnnotationKey(targetKey);
    this.ensureDirs();
    const filePath = this.annotationFilePath(safeKey);
    const validStrokes = (Array.isArray(strokes) ? strokes : [])
      .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.points))
      .slice(-MAX_ANNOTATION_STROKES);
    const doc: InkAnnotationDoc = {
      targetKey: safeKey,
      strokes: validStrokes,
      updatedAt: new Date().toISOString(),
    };
    writeJsonFile(filePath, doc);
    this.recordSyncMutation('annotation', safeKey);
    return doc;
  }

  deleteAnnotationDoc(targetKey: string): boolean {
    const safeKey = assertSafeAnnotationKey(targetKey);
    const filePath = this.annotationFilePath(safeKey);
    if (!fs.existsSync(filePath)) return false;
    try {
      fs.unlinkSync(filePath);
      this.recordSyncDeletion('annotation', safeKey);
      return true;
    } catch {
      return false;
    }
  }

  searchCards(query: string): KnowledgeCard[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    if (!this.db && this.initialized) {
      this.initSqlite();
    }

    const matchedRefs: Array<{ pluginId: string; cardId: string }> = [];
    const seenIds = new Set<string>();

    const pushRef = (pluginId: unknown, cardId: unknown) => {
      if (typeof pluginId !== 'string' || typeof cardId !== 'string') return;
      if (seenIds.has(cardId)) return;
      seenIds.add(cardId);
      matchedRefs.push({ pluginId, cardId });
    };

    if (this.db) {
      // 1. FTS5 search for tokenized / prefix relevance
      if (this.ftsEnabled) {
        const ftsExpr = buildFtsQuery(trimmed);
        if (ftsExpr) {
          try {
            const rows = this.db
              .prepare(
                `SELECT plugin_id, card_id FROM cards_fts
                 WHERE cards_fts MATCH ?
                 ORDER BY bm25(cards_fts)
                 LIMIT 50`,
              )
              .all(ftsExpr);
            for (const row of rows) {
              pushRef(row.plugin_id, row.card_id);
            }
          } catch {
            // Fall through to LIKE query.
          }
        }
      }

      // 2. LIKE query over cards_meta (essential for 1-2 char CJK substring queries!)
      try {
        const terms = trimmed.split(/\s+/).filter(Boolean);
        const clauses = terms.map(
          () =>
            '(LOWER(title) LIKE LOWER(?) OR LOWER(tag) LIKE LOWER(?) OR LOWER(summary) LIKE LOWER(?) OR LOWER(content) LIKE LOWER(?))',
        );
        const params: string[] = [];
        for (const t of terms) {
          const pattern = `%${t}%`;
          params.push(pattern, pattern, pattern, pattern);
        }
        const rows = this.db
          .prepare(
            `SELECT plugin_id, card_id FROM cards_meta
             WHERE ${clauses.join(' AND ')}
             LIMIT 50`,
          )
          .all(...params);
        for (const row of rows) {
          pushRef(row.plugin_id, row.card_id);
        }
      } catch {
        // Fall through to in-memory search below.
      }

      if (matchedRefs.length > 0) {
        const results: KnowledgeCard[] = [];
        for (const ref of matchedRefs) {
          const card = this.getCard(ref.pluginId, ref.cardId);
          if (card && !card.deletedAt) results.push(card);
        }
        return results;
      }
    }

    // 3. Fail-soft in-memory fallback (works even if SQLite disabled or DB empty)
    const lowerTerms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    const allPlugins = this.listPlugins();
    const fallbackResults: KnowledgeCard[] = [];
    for (const plugin of allPlugins) {
      for (const card of plugin.cards) {
        const haystack = [
          card.title,
          card.tag,
          card.summary,
          extractSearchableText(card),
        ]
          .join('\n')
          .toLowerCase();
        if (lowerTerms.every((term) => haystack.includes(term))) {
          fallbackResults.push(card);
        }
      }
    }
    return fallbackResults;
  }

  private touchPluginUpdatedAt(pluginId: string, nowIso: string): void {
    const manifestPath = this.pluginManifestPath(pluginId);
    const manifest = readJsonFile<KnowledgePluginManifest>(manifestPath);
    if (!manifest) return;
    writeJsonFile(manifestPath, { ...manifest, updatedAt: nowIso });
  }

  // -------------------- Study Plans --------------------

  listPlans(): StudyPlanItem[] {
    const plans = readJsonFile<StudyPlanItem[]>(this.plansFile);
    return Array.isArray(plans) ? plans : [];
  }

  createPlan(input: Omit<StudyPlanItem, 'id' | 'createdAt'>): StudyPlanItem {
    this.ensureDirs();
    const plans = this.listPlans();
    const item: StudyPlanItem = {
      id: generateId('plan'),
      text: input.text,
      done: Boolean(input.done),
      estimatedMinutes: input.estimatedMinutes,
      ...(input.pluginId !== undefined ? { pluginId: input.pluginId } : {}),
      ...(input.cardId !== undefined ? { cardId: input.cardId } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      createdAt: new Date().toISOString(),
    };
    plans.push(item);
    writeJsonFile(this.plansFile, plans);
    this.recordSyncMutation('plan', item.id);
    return item;
  }

  updatePlan(id: string, patch: Partial<StudyPlanItem>): StudyPlanItem | null {
    const plans = this.listPlans();
    const idx = plans.findIndex((p) => p.id === id);
    if (idx === -1) return null;

    const existing = plans[idx];
    const updated: StudyPlanItem = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
    };
    plans[idx] = updated;
    writeJsonFile(this.plansFile, plans);
    this.recordSyncMutation('plan', updated.id);
    return updated;
  }

  deletePlan(id: string): boolean {
    const plans = this.listPlans();
    const next = plans.filter((p) => p.id !== id);
    if (next.length === plans.length) return false;
    writeJsonFile(this.plansFile, next);
    this.recordSyncDeletion('plan', id);
    return true;
  }

  // -------------------- Sticky Notes --------------------

  private readRawStickies(): StickyNote[] {
    const stickies = readJsonFile<StickyNote[]>(this.stickiesFile);
    return Array.isArray(stickies) ? stickies : [];
  }

  listStickies(): StickyNote[] {
    return this.readRawStickies()
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.item.pinned)) - Number(Boolean(a.item.pinned));
        if (pinDiff !== 0) return pinDiff;
        const timeDiff = (b.item.updatedAt || '').localeCompare(a.item.updatedAt || '');
        if (timeDiff !== 0) return timeDiff;
        return b.idx - a.idx;
      })
      .map((entry) => entry.item);
  }

  createSticky(input: Omit<StickyNote, 'id' | 'createdAt' | 'updatedAt'>): StickyNote {
    this.ensureDirs();
    const stickies = this.readRawStickies();
    const now = new Date().toISOString();
    const sticky: StickyNote = {
      id: generateId('sticky'),
      title: input.title,
      text: input.text,
      accent: input.accent,
      ...(input.pluginId !== undefined ? { pluginId: input.pluginId } : {}),
      ...(input.cardId !== undefined ? { cardId: input.cardId } : {}),
      ...(input.pinned !== undefined ? { pinned: Boolean(input.pinned) } : {}),
      createdAt: now,
      updatedAt: now,
    };
    stickies.push(sticky);
    writeJsonFile(this.stickiesFile, stickies);
    this.recordSyncMutation('sticky', sticky.id);
    return sticky;
  }

  updateSticky(id: string, patch: Partial<StickyNote>): StickyNote | null {
    const stickies = this.readRawStickies();
    const idx = stickies.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    const existing = stickies[idx];
    const updated: StickyNote = {
      ...existing,
      ...patch,
      ...(patch.pinned !== undefined ? { pinned: Boolean(patch.pinned) } : {}),
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    stickies[idx] = updated;
    writeJsonFile(this.stickiesFile, stickies);
    this.recordSyncMutation('sticky', updated.id);
    return updated;
  }

  deleteSticky(id: string): boolean {
    const stickies = this.readRawStickies();
    const next = stickies.filter((s) => s.id !== id);
    if (next.length === stickies.length) return false;
    writeJsonFile(this.stickiesFile, next);
    this.recordSyncDeletion('sticky', id);
    return true;
  }

  // -------------------- Chat History & Multi-Session History --------------------

  private sortSessionSummaries(bundle: ChatSessionsBundle): ChatSessionSummary[] {
    return bundle.sessions
      .filter((s) => s.messages.length > 0 || s.id === bundle.activeSessionId)
      .map((s) => toChatSessionSummary(s, bundle.activeSessionId))
      .sort((a, b) => {
        const timeDiff = (b.updatedAt || '').localeCompare(a.updatedAt || '');
        if (timeDiff !== 0) return timeDiff;
        if (a.active !== b.active) return a.active ? -1 : 1;
        return b.id.localeCompare(a.id);
      });
  }

  private pruneSessionsBundle(bundle: ChatSessionsBundle): ChatSessionsBundle {
    // Drop empty inactive drafts
    const kept = bundle.sessions.filter(
      (s) => s.messages.length > 0 || s.id === bundle.activeSessionId,
    );
    if (kept.length <= MAX_CHAT_SESSIONS_PER_SCOPE) {
      return { activeSessionId: bundle.activeSessionId, sessions: kept };
    }
    const active = kept.find((s) => s.id === bundle.activeSessionId) || null;
    const inactive = kept
      .filter((s) => s.id !== bundle.activeSessionId)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, active ? MAX_CHAT_SESSIONS_PER_SCOPE - 1 : MAX_CHAT_SESSIONS_PER_SCOPE);
    return {
      activeSessionId: bundle.activeSessionId,
      sessions: active ? [active, ...inactive] : inactive,
    };
  }

  private loadChatSessionsBundle(safeScopeId: string, persistAdopted = false): ChatSessionsBundle {
    const filePath = this.chatSessionsFilePath(safeScopeId);
    const raw = readJsonFile<ChatSessionsBundle>(filePath);
    if (raw && Array.isArray(raw.sessions)) {
      const validSessions: ChatSessionRecord[] = raw.sessions
        .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.messages))
        .map((s) => ({
          id: s.id,
          scopeId: safeScopeId,
          title: typeof s.title === 'string' ? s.title : deriveSessionTitle(s.messages),
          preview: typeof s.preview === 'string' ? s.preview : deriveSessionPreview(s.messages),
          messageCount: s.messages.length,
          createdAt: typeof s.createdAt === 'string' && s.createdAt ? s.createdAt : new Date().toISOString(),
          updatedAt: typeof s.updatedAt === 'string' && s.updatedAt ? s.updatedAt : new Date().toISOString(),
          active: s.id === raw.activeSessionId,
          messages: s.messages,
        }));
      const activeId =
        typeof raw.activeSessionId === 'string' && validSessions.some((s) => s.id === raw.activeSessionId)
          ? raw.activeSessionId
          : validSessions[0]?.id ?? null;
      return { activeSessionId: activeId, sessions: validSessions };
    }

    // Transparently adopt legacy vault/chats/<scopeId>.json into the initial active session
    const legacyMessages = readJsonFile<ChatMessage[]>(this.chatFilePath(safeScopeId));
    if (Array.isArray(legacyMessages) && legacyMessages.length > 0) {
      const firstTs = legacyMessages[0]?.timestamp || new Date().toISOString();
      const lastTs = legacyMessages[legacyMessages.length - 1]?.timestamp || firstTs;
      const adopted: ChatSessionRecord = {
        id: generateId('sess'),
        scopeId: safeScopeId,
        title: deriveSessionTitle(legacyMessages),
        preview: deriveSessionPreview(legacyMessages),
        messageCount: legacyMessages.length,
        createdAt: firstTs,
        updatedAt: lastTs,
        active: true,
        messages: legacyMessages,
      };
      const bundle: ChatSessionsBundle = {
        activeSessionId: adopted.id,
        sessions: [adopted],
      };
      if (persistAdopted) {
        this.ensureDirs();
        writeJsonFile(filePath, bundle);
      }
      return bundle;
    }

    return { activeSessionId: null, sessions: [] };
  }

  private saveChatSessionsBundle(safeScopeId: string, bundle: ChatSessionsBundle): ChatSessionsBundle {
    this.ensureDirs();
    const pruned = this.pruneSessionsBundle(bundle);
    const normalized: ChatSessionsBundle = {
      activeSessionId: pruned.activeSessionId,
      sessions: pruned.sessions.map((s) => ({
        ...s,
        scopeId: safeScopeId,
        messageCount: s.messages.length,
        active: s.id === pruned.activeSessionId,
      })),
    };
    const filePath = this.chatSessionsFilePath(safeScopeId);
    if (normalized.sessions.length === 0) {
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Ignore cleanup error.
        }
      }
    } else {
      writeJsonFile(filePath, normalized);
    }
    return normalized;
  }

  private syncActiveSessionMessages(safeScopeId: string, messages: ChatMessage[]): void {
    const filePath = this.chatSessionsFilePath(safeScopeId);
    if (!fs.existsSync(filePath)) return;
    const bundle = this.loadChatSessionsBundle(safeScopeId);
    const now = new Date().toISOString();
    let active = bundle.sessions.find((s) => s.id === bundle.activeSessionId);
    if (!active) {
      if (messages.length === 0) return;
      active = {
        id: generateId('sess'),
        scopeId: safeScopeId,
        title: deriveSessionTitle(messages),
        preview: deriveSessionPreview(messages),
        messageCount: messages.length,
        createdAt: messages[0]?.timestamp || now,
        updatedAt: messages[messages.length - 1]?.timestamp || now,
        active: true,
        messages: [...messages],
      };
      bundle.sessions.unshift(active);
      bundle.activeSessionId = active.id;
    } else {
      active.messages = [...messages];
      active.messageCount = messages.length;
      if (!active.title.trim()) {
        active.title = deriveSessionTitle(messages);
      }
      active.preview = deriveSessionPreview(messages);
      active.updatedAt = messages[messages.length - 1]?.timestamp || now;
    }
    this.saveChatSessionsBundle(safeScopeId, bundle);
  }

  private mirrorActiveChatToLegacyFile(safeScopeId: string, messages: ChatMessage[]): void {
    const legacyPath = this.chatFilePath(safeScopeId);
    if (messages.length > 0) {
      writeJsonFile(legacyPath, messages);
      this.recordSyncMutation('chat', safeScopeId);
    } else if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
      this.recordSyncDeletion('chat', safeScopeId);
    }
  }

  getChatHistory(cardId: string): ChatMessage[] {
    if (!SAFE_ID_RE.test(cardId.trim())) return [];
    const safeCardId = cardId.trim();
    const sessionsPath = this.chatSessionsFilePath(safeCardId);
    if (fs.existsSync(sessionsPath)) {
      const bundle = this.loadChatSessionsBundle(safeCardId);
      const active = bundle.sessions.find((s) => s.id === bundle.activeSessionId);
      return active ? [...active.messages] : [];
    }
    const history = readJsonFile<ChatMessage[]>(this.chatFilePath(safeCardId));
    return Array.isArray(history) ? history : [];
  }

  appendChatMessage(cardId: string, msg: Omit<ChatMessage, 'id' | 'timestamp'>): ChatMessage {
    this.ensureDirs();
    const safeCardId = assertSafeId(cardId, 'cardId');
    const now = new Date().toISOString();
    const choicePrompt = normalizeChatChoicePrompt(msg.choicePrompt);
    const created: ChatMessage = {
      id: generateId('msg'),
      role: msg.role,
      content: msg.content,
      timestamp: now,
      ...(msg.comparedCardTitle !== undefined ? { comparedCardTitle: msg.comparedCardTitle } : {}),
      ...(msg.modelUsed !== undefined ? { modelUsed: msg.modelUsed } : {}),
      ...(typeof msg.cardId === 'string' && msg.cardId.trim() ? { cardId: msg.cardId.trim() } : {}),
      ...(typeof msg.cardTitle === 'string' && msg.cardTitle.trim()
        ? { cardTitle: msg.cardTitle.trim() }
        : {}),
      ...(choicePrompt ? { choicePrompt } : {}),
    };

    const bundle = this.loadChatSessionsBundle(safeCardId);
    let active = bundle.sessions.find((s) => s.id === bundle.activeSessionId);
    if (!active) {
      active = {
        id: generateId('sess'),
        scopeId: safeCardId,
        title: '',
        preview: '',
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
        active: true,
        messages: [],
      };
      bundle.sessions.unshift(active);
      bundle.activeSessionId = active.id;
    }

    active.messages.push(created);
    active.messageCount = active.messages.length;
    if (!active.title.trim()) {
      active.title = deriveSessionTitle(active.messages);
    }
    active.preview = deriveSessionPreview(active.messages);
    active.updatedAt = now;

    this.saveChatSessionsBundle(safeCardId, bundle);
    writeJsonFile(this.chatFilePath(safeCardId), active.messages);
    this.recordSyncMutation('chat', safeCardId);
    return created;
  }

  clearChatHistory(cardId: string, options?: { archive?: boolean }): void {
    if (!SAFE_ID_RE.test(cardId.trim())) return;
    const safeCardId = cardId.trim();
    if (options?.archive === true) {
      this.startNewChatSession(safeCardId);
      return;
    }

    const sessionsPath = this.chatSessionsFilePath(safeCardId);
    if (fs.existsSync(sessionsPath)) {
      const bundle = this.loadChatSessionsBundle(safeCardId);
      if (bundle.activeSessionId) {
        bundle.sessions = bundle.sessions.filter((s) => s.id !== bundle.activeSessionId);
        bundle.activeSessionId = null;
        this.saveChatSessionsBundle(safeCardId, bundle);
      }
    }

    const filePath = this.chatFilePath(safeCardId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      this.recordSyncDeletion('chat', safeCardId);
    }
  }

  replaceChatHistory(cardId: string, messages: ChatMessage[]): ChatMessage[] {
    this.ensureDirs();
    const safeCardId = assertSafeId(cardId, 'cardId');
    const now = new Date().toISOString();
    const normalized: ChatMessage[] = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => {
        const choicePrompt = normalizeChatChoicePrompt(m.choicePrompt);
        return {
          id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : generateId('msg'),
          role: m.role,
          content: m.content,
          timestamp: typeof m.timestamp === 'string' && m.timestamp.trim() ? m.timestamp : now,
          ...(m.comparedCardTitle !== undefined ? { comparedCardTitle: m.comparedCardTitle } : {}),
          ...(m.modelUsed !== undefined ? { modelUsed: m.modelUsed } : {}),
          ...(typeof m.cardId === 'string' && m.cardId.trim() ? { cardId: m.cardId.trim() } : {}),
          ...(typeof m.cardTitle === 'string' && m.cardTitle.trim()
            ? { cardTitle: m.cardTitle.trim() }
            : {}),
          ...(choicePrompt ? { choicePrompt } : {}),
        };
      });

    const bundle = this.loadChatSessionsBundle(safeCardId);
    let active = bundle.sessions.find((s) => s.id === bundle.activeSessionId);
    if (!active && normalized.length > 0) {
      active = {
        id: generateId('sess'),
        scopeId: safeCardId,
        title: deriveSessionTitle(normalized),
        preview: deriveSessionPreview(normalized),
        messageCount: normalized.length,
        createdAt: normalized[0]?.timestamp || now,
        updatedAt: now,
        active: true,
        messages: normalized,
      };
      bundle.sessions.unshift(active);
      bundle.activeSessionId = active.id;
      this.saveChatSessionsBundle(safeCardId, bundle);
    } else if (active) {
      active.messages = normalized;
      active.messageCount = normalized.length;
      if (!active.title.trim()) {
        active.title = deriveSessionTitle(normalized);
      }
      active.preview = deriveSessionPreview(normalized);
      active.updatedAt = now;
      this.saveChatSessionsBundle(safeCardId, bundle);
    }

    writeJsonFile(this.chatFilePath(safeCardId), normalized);
    this.recordSyncMutation('chat', safeCardId);
    return normalized;
  }

  rewindChatHistory(cardId: string, keepCount: number): ChatMessage[] {
    this.ensureDirs();
    const safeCardId = assertSafeId(cardId, 'cardId');
    const current = this.getChatHistory(safeCardId);
    const bounded = Number.isFinite(keepCount)
      ? Math.max(0, Math.min(current.length, Math.floor(keepCount)))
      : current.length;
    return this.replaceChatHistory(safeCardId, current.slice(0, bounded));
  }

  listChatSessions(scopeId: string): {
    activeSessionId: string | null;
    sessions: ChatSessionSummary[];
  } {
    if (!SAFE_ID_RE.test((scopeId || '').trim())) {
      return { activeSessionId: null, sessions: [] };
    }
    const safeScopeId = scopeId.trim();
    const bundle = this.loadChatSessionsBundle(safeScopeId, true);
    return {
      activeSessionId: bundle.activeSessionId,
      sessions: this.sortSessionSummaries(bundle),
    };
  }

  listPluginChatSessions(pluginId: string): PluginChatSessionsResponse | null {
    const plugin = this.getPlugin(pluginId);
    if (!plugin) return null;

    const pluginScopeId = `plugin-${plugin.id}`;
    const groups: PluginChatSessionGroup[] = [];

    const pluginSessions = this.listChatSessions(pluginScopeId);
    if (pluginSessions.sessions.length > 0) {
      groups.push({
        scopeId: pluginScopeId,
        scopeKind: 'plugin',
        label: plugin.name,
        activeSessionId: pluginSessions.activeSessionId,
        sessions: pluginSessions.sessions,
      });
    }

    const cardGroups: PluginChatSessionGroup[] = [];
    for (const card of plugin.cards) {
      const cardSessions = this.listChatSessions(card.id);
      if (cardSessions.sessions.length > 0) {
        cardGroups.push({
          scopeId: card.id,
          scopeKind: 'card',
          cardId: card.id,
          label: card.title,
          activeSessionId: cardSessions.activeSessionId,
          sessions: cardSessions.sessions,
        });
      }
    }

    const newestUpdatedAt = (group: PluginChatSessionGroup): string =>
      group.sessions.reduce(
        (latest, s) => ((s.updatedAt || '') > latest ? s.updatedAt : latest),
        '',
      );

    cardGroups.sort((a, b) => {
      const timeDiff = newestUpdatedAt(b).localeCompare(newestUpdatedAt(a));
      if (timeDiff !== 0) return timeDiff;
      return a.scopeId.localeCompare(b.scopeId);
    });

    groups.push(...cardGroups);

    return {
      pluginId: plugin.id,
      pluginScopeId,
      groups,
    };
  }

  startNewChatSession(
    scopeId: string,
    title?: string,
  ): {
    session: ChatSessionSummary;
    sessions: ChatSessionSummary[];
    messages: ChatMessage[];
  } {
    this.ensureDirs();
    const safeScopeId = assertSafeId(scopeId, 'scopeId');
    const bundle = this.loadChatSessionsBundle(safeScopeId);
    const now = new Date().toISOString();
    const cleanTitle = (title || '').replace(/\s+/g, ' ').trim().slice(0, 36);

    // Drop any empty inactive sessions while preserving all non-empty archived sessions
    bundle.sessions = bundle.sessions.filter(
      (s) => s.messages.length > 0 || s.id === bundle.activeSessionId,
    );

    const existingActive = bundle.sessions.find((s) => s.id === bundle.activeSessionId);
    let fresh: ChatSessionRecord;
    if (existingActive && existingActive.messages.length === 0) {
      if (cleanTitle) existingActive.title = cleanTitle;
      existingActive.updatedAt = now;
      fresh = existingActive;
    } else {
      fresh = {
        id: generateId('sess'),
        scopeId: safeScopeId,
        title: cleanTitle,
        preview: '',
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
        active: true,
        messages: [],
      };
      bundle.sessions.unshift(fresh);
      bundle.activeSessionId = fresh.id;
    }

    const saved = this.saveChatSessionsBundle(safeScopeId, bundle);
    this.mirrorActiveChatToLegacyFile(safeScopeId, []);
    const activeRecord = saved.sessions.find((s) => s.id === fresh.id) || fresh;
    return {
      session: toChatSessionSummary(activeRecord, saved.activeSessionId),
      sessions: this.sortSessionSummaries(saved),
      messages: [],
    };
  }

  resumeChatSession(
    scopeId: string,
    sessionId: string,
  ): {
    session: ChatSessionSummary;
    sessions: ChatSessionSummary[];
    messages: ChatMessage[];
  } | null {
    if (!SAFE_ID_RE.test((scopeId || '').trim()) || !sessionId.trim()) return null;
    const safeScopeId = scopeId.trim();
    const targetId = sessionId.trim();
    const bundle = this.loadChatSessionsBundle(safeScopeId);
    const target = bundle.sessions.find((s) => s.id === targetId);
    if (!target) return null;

    // Discard empty draft session when switching away, while keeping non-empty sessions archived
    bundle.sessions = bundle.sessions.filter(
      (s) => s.id === targetId || s.messages.length > 0,
    );
    bundle.activeSessionId = target.id;
    const saved = this.saveChatSessionsBundle(safeScopeId, bundle);
    const activeRecord = saved.sessions.find((s) => s.id === target.id) || target;
    this.mirrorActiveChatToLegacyFile(safeScopeId, activeRecord.messages);

    return {
      session: toChatSessionSummary(activeRecord, saved.activeSessionId),
      sessions: this.sortSessionSummaries(saved),
      messages: [...activeRecord.messages],
    };
  }

  renameChatSession(
    scopeId: string,
    sessionId: string,
    title: string,
  ): ChatSessionSummary | null {
    if (!SAFE_ID_RE.test((scopeId || '').trim()) || !sessionId.trim()) return null;
    const safeScopeId = scopeId.trim();
    const targetId = sessionId.trim();
    const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!cleanTitle) return null;

    const bundle = this.loadChatSessionsBundle(safeScopeId);
    const target = bundle.sessions.find((s) => s.id === targetId);
    if (!target) return null;

    target.title = cleanTitle;
    target.updatedAt = new Date().toISOString();
    const saved = this.saveChatSessionsBundle(safeScopeId, bundle);
    const updated = saved.sessions.find((s) => s.id === targetId) || target;
    return toChatSessionSummary(updated, saved.activeSessionId);
  }

  deleteChatSession(
    scopeId: string,
    sessionId: string,
  ): {
    activeSessionId: string | null;
    sessions: ChatSessionSummary[];
    messages: ChatMessage[];
  } {
    if (!SAFE_ID_RE.test((scopeId || '').trim()) || !sessionId.trim()) {
      return { activeSessionId: null, sessions: [], messages: [] };
    }
    const safeScopeId = scopeId.trim();
    const targetId = sessionId.trim();
    const bundle = this.loadChatSessionsBundle(safeScopeId);
    const wasActive = bundle.activeSessionId === targetId;

    bundle.sessions = bundle.sessions.filter((s) => s.id !== targetId);
    if (wasActive) {
      const sortedRemaining = [...bundle.sessions]
        .filter((s) => s.messages.length > 0)
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      bundle.activeSessionId = sortedRemaining[0]?.id ?? null;
    }

    const saved = this.saveChatSessionsBundle(safeScopeId, bundle);
    const activeRecord = saved.sessions.find((s) => s.id === saved.activeSessionId) || null;
    const activeMessages = activeRecord ? [...activeRecord.messages] : [];
    if (wasActive) {
      this.mirrorActiveChatToLegacyFile(safeScopeId, activeMessages);
    }

    return {
      activeSessionId: saved.activeSessionId,
      sessions: this.sortSessionSummaries(saved),
      messages: activeMessages,
    };
  }

  // -------------------- Bidirectional Delta Sync (vault/sync-meta.json) --------------------

  private listAllChatsByCard(): Record<string, ChatMessage[]> {
    const out: Record<string, ChatMessage[]> = {};
    if (!fs.existsSync(this.chatsDir)) return out;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.chatsDir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.') || entry.name.endsWith('.tmp')) {
        continue;
      }
      const cardId = entry.name.slice(0, -5);
      if (!SAFE_ID_RE.test(cardId)) continue;
      const history = this.getChatHistory(cardId);
      out[cardId] = history;
    }
    return out;
  }

  private listAllAnnotationDocs(): Record<string, InkAnnotationDoc> {
    const out: Record<string, InkAnnotationDoc> = {};
    if (!fs.existsSync(this.annotationsDir)) return out;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.annotationsDir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.') || entry.name.endsWith('.tmp')) {
        continue;
      }
      let decodedKey: string;
      try {
        decodedKey = decodeURIComponent(entry.name.slice(0, -5));
      } catch {
        continue;
      }
      const fullPath = path.join(this.annotationsDir, entry.name);
      if (!isRealPathInsideDir(fullPath, this.annotationsDir)) continue;
      const raw = readJsonFile<InkAnnotationDoc>(fullPath);
      if (!raw || !Array.isArray(raw.strokes)) continue;
      out[decodedKey] = {
        targetKey: decodedKey,
        strokes: raw.strokes.slice(-MAX_ANNOTATION_STROKES),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      };
    }
    return out;
  }

  private readSyncMeta(): SyncMetaFile {
    const existing = readJsonFile<SyncMetaFile>(this.syncMetaFile);
    if (
      existing &&
      typeof existing.rev === 'number' &&
      Number.isFinite(existing.rev) &&
      existing.entityRevs &&
      typeof existing.entityRevs === 'object'
    ) {
      return {
        rev: Math.max(0, Math.floor(existing.rev)),
        minTombstoneRev:
          typeof existing.minTombstoneRev === 'number' && Number.isFinite(existing.minTombstoneRev)
            ? Math.max(0, Math.floor(existing.minTombstoneRev))
            : 0,
        entityRevs: { ...existing.entityRevs },
        tombstones: Array.isArray(existing.tombstones) ? [...existing.tombstones] : [],
      };
    }

    // Bootstrap sync-meta cleanly for upgraded pre-Phase-3 vaults without mutating existing entity files
    const entityRevs: Record<string, number> = {};
    let hasAny = false;
    for (const plugin of this.listPluginsIncludingTrashed()) {
      entityRevs[syncEntityKey('plugin', plugin.id)] = 1;
      hasAny = true;
      for (const card of plugin.cards) {
        entityRevs[syncEntityKey('card', card.id, plugin.id)] = 1;
      }
    }
    for (const plan of this.listPlans()) {
      entityRevs[syncEntityKey('plan', plan.id)] = 1;
      hasAny = true;
    }
    for (const sticky of this.readRawStickies()) {
      entityRevs[syncEntityKey('sticky', sticky.id)] = 1;
      hasAny = true;
    }
    for (const cardId of Object.keys(this.listAllChatsByCard())) {
      entityRevs[syncEntityKey('chat', cardId)] = 1;
      hasAny = true;
    }
    for (const targetKey of Object.keys(this.listAllAnnotationDocs())) {
      entityRevs[syncEntityKey('annotation', targetKey)] = 1;
      hasAny = true;
    }

    const bootstrapped: SyncMetaFile = {
      rev: hasAny ? 1 : 0,
      minTombstoneRev: 0,
      entityRevs,
      tombstones: [],
    };
    if (fs.existsSync(this.vaultDir)) {
      writeJsonFile(this.syncMetaFile, bootstrapped);
    }
    return bootstrapped;
  }

  private writeSyncMeta(meta: SyncMetaFile): void {
    this.ensureDirs();
    writeJsonFile(this.syncMetaFile, meta);
  }

  private recordBulkSeedSync(): void {
    const meta = this.readSyncMeta();
    const nextRev = meta.rev + 1;
    let changed = false;
    for (const plugin of this.listPlugins()) {
      const pk = syncEntityKey('plugin', plugin.id);
      if (!meta.entityRevs[pk]) {
        meta.entityRevs[pk] = nextRev;
        changed = true;
      }
      for (const card of plugin.cards) {
        const ck = syncEntityKey('card', card.id, plugin.id);
        if (!meta.entityRevs[ck]) {
          meta.entityRevs[ck] = nextRev;
          changed = true;
        }
      }
    }
    for (const plan of this.listPlans()) {
      const k = syncEntityKey('plan', plan.id);
      if (!meta.entityRevs[k]) {
        meta.entityRevs[k] = nextRev;
        changed = true;
      }
    }
    for (const sticky of this.readRawStickies()) {
      const k = syncEntityKey('sticky', sticky.id);
      if (!meta.entityRevs[k]) {
        meta.entityRevs[k] = nextRev;
        changed = true;
      }
    }
    if (changed) {
      meta.rev = nextRev;
      this.writeSyncMeta(meta);
    }
  }

  private recordSyncMutation(kind: SyncEntityKind, id: string, pluginId?: string): number {
    const meta = this.readSyncMeta();
    meta.rev += 1;
    const key = syncEntityKey(kind, id, pluginId);
    meta.entityRevs[key] = meta.rev;
    this.writeSyncMeta(meta);
    return meta.rev;
  }

  private recordSyncDeletion(
    kind: SyncEntityKind,
    id: string,
    pluginId?: string,
    deletedAt?: string,
  ): number {
    const meta = this.readSyncMeta();
    meta.rev += 1;
    const key = syncEntityKey(kind, id, pluginId);
    delete meta.entityRevs[key];

    const filtered = meta.tombstones.filter(
      (t) => !(t.kind === kind && t.id === id && (t.pluginId || '') === (pluginId || '')),
    );
    filtered.push({
      kind,
      id,
      ...(pluginId ? { pluginId } : {}),
      deletedAt: deletedAt || new Date().toISOString(),
      rev: meta.rev,
    });

    if (filtered.length > MAX_SYNC_TOMBSTONES) {
      const overflow = filtered.length - MAX_SYNC_TOMBSTONES;
      const dropped = filtered.splice(0, overflow);
      const lastDropped = dropped[dropped.length - 1];
      if (lastDropped && lastDropped.rev > meta.minTombstoneRev) {
        meta.minTombstoneRev = lastDropped.rev;
      }
    }
    meta.tombstones = filtered;
    this.writeSyncMeta(meta);
    return meta.rev;
  }

  private findTombstone(
    meta: SyncMetaFile,
    kind: SyncEntityKind,
    id: string,
    pluginId?: string,
  ): SyncTombstone | undefined {
    return meta.tombstones.find(
      (t) => t.kind === kind && t.id === id && (t.pluginId || '') === (pluginId || ''),
    );
  }

  private collectSelectedRefNames(selectedPluginIds: Set<string>): Set<string> {
    const names = new Set<string>();
    for (const pluginId of selectedPluginIds) {
      try {
        for (const ref of this.listReferences(pluginId)) {
          if (ref.name) names.add(ref.name);
        }
      } catch {
        // Ignore missing reference dirs.
      }
    }
    return names;
  }

  private doesAnnotationMatchSelection(
    targetKey: string,
    selectedPluginIds: Set<string>,
    selectedCardIds: Set<string>,
    deletedCardToPlugin?: Map<string, string>,
    getSelectedRefNames?: () => Set<string>,
  ): boolean {
    const matchesCardId = (cid: string): boolean => {
      if (!cid) return false;
      if (selectedCardIds.has(cid)) return true;
      const deletedPluginId = deletedCardToPlugin?.get(cid);
      return Boolean(deletedPluginId && selectedPluginIds.has(deletedPluginId));
    };

    if (targetKey.startsWith('card:')) {
      const rest = targetKey.slice('card:'.length);
      const colonIdx = rest.indexOf(':');
      const cid = colonIdx === -1 ? rest : rest.slice(0, colonIdx);
      return matchesCardId(cid);
    }
    if (targetKey.startsWith('pdf:') || targetKey.startsWith('frame:')) {
      const firstColon = targetKey.indexOf(':');
      const rest = targetKey.slice(firstColon + 1);
      const secondColon = rest.indexOf(':');
      const cid = secondColon === -1 ? rest : rest.slice(0, secondColon);
      return matchesCardId(cid);
    }
    if (targetKey.startsWith('plugin:')) {
      const rest = targetKey.slice('plugin:'.length);
      const colonIdx = rest.indexOf(':');
      const pid = colonIdx === -1 ? rest : rest.slice(0, colonIdx);
      return selectedPluginIds.has(pid);
    }
    if (targetKey.startsWith('ref:')) {
      const rest = targetKey.slice('ref:'.length);
      const colonIdx = rest.indexOf(':');
      if (colonIdx !== -1) {
        const maybePluginId = rest.slice(0, colonIdx);
        if (selectedPluginIds.has(maybePluginId)) return true;
      }
      if (getSelectedRefNames) {
        const refNames = getSelectedRefNames();
        if (refNames.has(rest)) return true;
      }
      return false;
    }
    return false;
  }

  private doesChatScopeMatchSelection(
    scopeId: string,
    selectedPluginIds: Set<string>,
    selectedCardIds: Set<string>,
    deletedCardToPlugin?: Map<string, string>,
  ): boolean {
    if (scopeId === 'os-home' || scopeId === '__os_home__') return true;
    if (selectedCardIds.has(scopeId)) return true;
    if (scopeId.startsWith('plugin-')) {
      return selectedPluginIds.has(scopeId.slice('plugin-'.length));
    }
    const deletedPluginId = deletedCardToPlugin?.get(scopeId);
    return Boolean(deletedPluginId && selectedPluginIds.has(deletedPluginId));
  }

  getSyncCatalog(): SyncCatalogResponse {
    const meta = this.readSyncMeta();
    const plugins = this.listPlugins();
    const allChats = this.listAllChatsByCard();
    const allAnnotations = this.listAllAnnotationDocs();
    const plans = this.listPlans();
    const stickies = this.listStickies();

    const catalogPlugins: SyncCatalogPluginItem[] = plugins.map((plugin) => {
      const { cards, ...manifest } = plugin;
      const pluginIdSet = new Set([plugin.id]);
      const cardIdSet = new Set(cards.map((c) => c.id));
      let cachedRefNames: Set<string> | null = null;
      const getRefNames = () => {
        if (!cachedRefNames) {
          cachedRefNames = this.collectSelectedRefNames(pluginIdSet);
        }
        return cachedRefNames;
      };

      let approxBytes = Buffer.byteLength(JSON.stringify(manifest), 'utf8');
      for (const card of cards) {
        approxBytes += Buffer.byteLength(JSON.stringify(card), 'utf8');
      }

      const pluginScopeId = `plugin-${plugin.id}`;
      if (allChats[pluginScopeId]) {
        approxBytes += Buffer.byteLength(JSON.stringify(allChats[pluginScopeId]), 'utf8');
      }
      for (const cardId of cardIdSet) {
        if (allChats[cardId]) {
          approxBytes += Buffer.byteLength(JSON.stringify(allChats[cardId]), 'utf8');
        }
      }

      for (const [targetKey, doc] of Object.entries(allAnnotations)) {
        if (this.doesAnnotationMatchSelection(targetKey, pluginIdSet, cardIdSet, undefined, getRefNames)) {
          approxBytes += Buffer.byteLength(JSON.stringify(doc), 'utf8');
        }
      }

      return {
        id: plugin.id,
        name: plugin.name,
        shortName: plugin.shortName,
        tagline: plugin.tagline,
        icon: plugin.icon,
        accent: plugin.accent,
        cardCount: cards.length,
        approxBytes,
        updatedAt: plugin.updatedAt,
      };
    });

    return {
      serverRev: meta.rev,
      generatedAt: new Date().toISOString(),
      plugins: catalogPlugins,
      planCount: plans.length,
      stickyCount: stickies.length,
    };
  }

  getSyncSnapshot(opts?: SyncFilterOptions): SyncSnapshotResponse {
    const meta = this.readSyncMeta();
    const selectedPluginIds = normalizeSelectedPluginIds(opts?.pluginIds);
    const stripFrames = Boolean(opts?.stripVideoFrames);

    const allPlugins = this.listPluginsIncludingTrashed();
    const filteredPlugins = selectedPluginIds
      ? allPlugins.filter((p) => selectedPluginIds.has(p.id))
      : allPlugins;
    const outputPlugins = stripFrames
      ? filteredPlugins.map((p) => ({
          ...p,
          cards: p.cards.map(stripVideoFramesFromCard),
        }))
      : filteredPlugins;

    const allChats = this.listAllChatsByCard();
    const allAnnotations = this.listAllAnnotationDocs();

    let chatsByCard = allChats;
    let annotations = allAnnotations;

    if (selectedPluginIds) {
      const selectedCardIds = new Set<string>();
      for (const plugin of filteredPlugins) {
        for (const card of plugin.cards) {
          selectedCardIds.add(card.id);
        }
      }
      let cachedRefNames: Set<string> | null = null;
      const getRefNames = () => {
        if (!cachedRefNames) {
          cachedRefNames = this.collectSelectedRefNames(selectedPluginIds);
        }
        return cachedRefNames;
      };

      chatsByCard = {};
      for (const [scopeId, messages] of Object.entries(allChats)) {
        if (this.doesChatScopeMatchSelection(scopeId, selectedPluginIds, selectedCardIds)) {
          chatsByCard[scopeId] = messages;
        }
      }

      annotations = {};
      for (const [targetKey, doc] of Object.entries(allAnnotations)) {
        if (
          this.doesAnnotationMatchSelection(
            targetKey,
            selectedPluginIds,
            selectedCardIds,
            undefined,
            getRefNames,
          )
        ) {
          annotations[targetKey] = doc;
        }
      }
    }

    return {
      serverRev: meta.rev,
      generatedAt: new Date().toISOString(),
      plugins: outputPlugins,
      plans: this.listPlans(),
      stickies: this.listStickies(),
      chatsByCard,
      annotations,
    };
  }

  getSyncChanges(sinceRev: number, opts?: SyncFilterOptions): SyncChangesResponse {
    const meta = this.readSyncMeta();
    const safeSince = Number.isFinite(sinceRev) ? Math.floor(sinceRev) : -1;

    if (safeSince < 0 || (meta.minTombstoneRev > 0 && safeSince < meta.minTombstoneRev)) {
      return {
        serverRev: meta.rev,
        sinceRev: safeSince,
        fullResyncRequired: true,
        plugins: [],
        cards: [],
        plans: [],
        stickies: [],
        chatsByCard: {},
        annotations: {},
        tombstones: [],
      };
    }

    const selectedPluginIds = normalizeSelectedPluginIds(opts?.pluginIds);
    const stripFrames = Boolean(opts?.stripVideoFrames);

    const allPlugins = this.listPluginsIncludingTrashed();
    const selectedCardIds = new Set<string>();
    const deletedCardToPlugin = new Map<string, string>();
    if (selectedPluginIds) {
      for (const plugin of allPlugins) {
        if (!selectedPluginIds.has(plugin.id)) continue;
        for (const card of plugin.cards) {
          selectedCardIds.add(card.id);
        }
      }
      for (const tomb of meta.tombstones) {
        if (tomb.kind === 'card' && tomb.pluginId) {
          deletedCardToPlugin.set(tomb.id, tomb.pluginId);
        }
      }
    }

    let cachedRefNames: Set<string> | null = null;
    const getRefNames = () => {
      if (!cachedRefNames) {
        cachedRefNames = selectedPluginIds ? this.collectSelectedRefNames(selectedPluginIds) : new Set();
      }
      return cachedRefNames;
    };

    const plugins: KnowledgePluginManifest[] = [];
    const cards: KnowledgeCard[] = [];
    for (const plugin of allPlugins) {
      if (selectedPluginIds && !selectedPluginIds.has(plugin.id)) continue;
      const pRev = meta.entityRevs[syncEntityKey('plugin', plugin.id)] ?? 0;
      if (pRev > safeSince) {
        const { cards: _cards, ...manifest } = plugin;
        plugins.push(manifest);
      }
      for (const card of plugin.cards) {
        const cRev = meta.entityRevs[syncEntityKey('card', card.id, plugin.id)] ?? 0;
        if (cRev > safeSince) {
          cards.push(stripFrames ? stripVideoFramesFromCard(card) : card);
        }
      }
    }

    const plans = this.listPlans().filter(
      (p) => (meta.entityRevs[syncEntityKey('plan', p.id)] ?? 0) > safeSince,
    );

    const stickies = this.listStickies().filter(
      (s) => (meta.entityRevs[syncEntityKey('sticky', s.id)] ?? 0) > safeSince,
    );

    const chatsByCard: Record<string, ChatMessage[]> = {};
    const allChats = this.listAllChatsByCard();
    for (const [scopeId, messages] of Object.entries(allChats)) {
      if ((meta.entityRevs[syncEntityKey('chat', scopeId)] ?? 0) > safeSince) {
        if (
          !selectedPluginIds ||
          this.doesChatScopeMatchSelection(
            scopeId,
            selectedPluginIds,
            selectedCardIds,
            deletedCardToPlugin,
          )
        ) {
          chatsByCard[scopeId] = messages;
        }
      }
    }

    const annotations: Record<string, InkAnnotationDoc> = {};
    const allAnnotations = this.listAllAnnotationDocs();
    for (const [targetKey, doc] of Object.entries(allAnnotations)) {
      if ((meta.entityRevs[syncEntityKey('annotation', targetKey)] ?? 0) > safeSince) {
        if (
          !selectedPluginIds ||
          this.doesAnnotationMatchSelection(
            targetKey,
            selectedPluginIds,
            selectedCardIds,
            deletedCardToPlugin,
            getRefNames,
          )
        ) {
          annotations[targetKey] = doc;
        }
      }
    }

    const tombstones = meta.tombstones.filter((t) => {
      if (t.rev <= safeSince) return false;
      if (!selectedPluginIds) return true;
      if (t.kind === 'plugin') return selectedPluginIds.has(t.id);
      if (t.kind === 'card') {
        return t.pluginId ? selectedPluginIds.has(t.pluginId) : selectedCardIds.has(t.id);
      }
      if (t.kind === 'plan' || t.kind === 'sticky') return true;
      if (t.kind === 'chat') {
        return this.doesChatScopeMatchSelection(
          t.id,
          selectedPluginIds,
          selectedCardIds,
          deletedCardToPlugin,
        );
      }
      if (t.kind === 'annotation') {
        return this.doesAnnotationMatchSelection(
          t.id,
          selectedPluginIds,
          selectedCardIds,
          deletedCardToPlugin,
          getRefNames,
        );
      }
      return false;
    });

    return {
      serverRev: meta.rev,
      sinceRev: safeSince,
      fullResyncRequired: false,
      plugins,
      cards,
      plans,
      stickies,
      chatsByCard,
      annotations,
      tombstones,
    };
  }

  applySyncPush(req: SyncPushRequest): SyncPushResponse {
    this.ensureDirs();
    const applied = {
      plugins: 0,
      cards: 0,
      plans: 0,
      stickies: 0,
      chats: 0,
      annotations: 0,
      deletions: 0,
    };
    let skippedStale = 0;
    const mergedAnnotations: Record<string, InkAnnotationDoc> = {};
    const nowIso = new Date().toISOString();

    // 1. Plugins (LWW by updatedAt)
    if (Array.isArray(req.plugins)) {
      for (const incoming of req.plugins) {
        if (!incoming || typeof incoming.id !== 'string' || !SAFE_ID_RE.test(incoming.id.trim())) {
          continue;
        }
        const safeId = incoming.id.trim();
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'plugin', safeId);
        if (tomb && isTombstoneStrictlyNewer(tomb.deletedAt, incoming.updatedAt)) {
          skippedStale += 1;
          continue;
        }
        const existing = readJsonFile<KnowledgePluginManifest>(this.pluginManifestPath(safeId));
        if (existing && !isIncomingNewerOrEqual(incoming.updatedAt, existing.updatedAt)) {
          skippedStale += 1;
          continue;
        }
        const normalizedName =
          typeof incoming.name === 'string' && incoming.name.trim()
            ? incoming.name.trim()
            : existing?.name || safeId;
        const manifest: KnowledgePluginManifest = {
          id: safeId,
          name: normalizedName,
          shortName:
            typeof incoming.shortName === 'string' && incoming.shortName.trim()
              ? incoming.shortName.trim()
              : existing?.shortName || normalizedName.slice(0, 12),
          tagline:
            typeof incoming.tagline === 'string' ? incoming.tagline : existing?.tagline || '',
          icon:
            typeof incoming.icon === 'string' && VALID_PLUGIN_ICONS.has(incoming.icon as PluginIconKind)
              ? (incoming.icon as PluginIconKind)
              : existing?.icon || 'spark',
          accent:
            typeof incoming.accent === 'string' && VALID_ACCENT_TOKENS.has(incoming.accent as AccentToken)
              ? (incoming.accent as AccentToken)
              : existing?.accent || 'cream',
          tutorPersona:
            typeof incoming.tutorPersona === 'string'
              ? incoming.tutorPersona
              : existing?.tutorPersona || '',
          systemPrompt:
            typeof incoming.systemPrompt === 'string'
              ? incoming.systemPrompt
              : existing?.systemPrompt || '',
          createdAt: existing?.createdAt || incoming.createdAt || nowIso,
          updatedAt: incoming.updatedAt || nowIso,
        };
        writeJsonFile(this.pluginManifestPath(safeId), manifest);
        fs.mkdirSync(this.pluginCardsDir(safeId), { recursive: true });
        this.recordSyncMutation('plugin', safeId);
        applied.plugins += 1;
      }
    }

    // 2. Cards (LWW by updatedAt)
    if (Array.isArray(req.cards)) {
      for (const incoming of req.cards) {
        if (
          !incoming ||
          typeof incoming.id !== 'string' ||
          typeof incoming.pluginId !== 'string' ||
          !SAFE_ID_RE.test(incoming.id.trim()) ||
          !SAFE_ID_RE.test(incoming.pluginId.trim())
        ) {
          continue;
        }
        const safePluginId = incoming.pluginId.trim();
        const safeCardId = incoming.id.trim();
        if (!fs.existsSync(this.pluginManifestPath(safePluginId))) {
          skippedStale += 1;
          continue;
        }
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'card', safeCardId, safePluginId);
        if (tomb && isTombstoneStrictlyNewer(tomb.deletedAt, incoming.updatedAt)) {
          skippedStale += 1;
          continue;
        }
        const existing = this.getCard(safePluginId, safeCardId);
        if (existing && !isIncomingNewerOrEqual(incoming.updatedAt, existing.updatedAt)) {
          skippedStale += 1;
          continue;
        }
        if (existing) {
          this.saveCardSnapshot(existing, 'update');
          if (incoming.content !== existing.content) {
            this.saveCardRevision(safePluginId, safeCardId, '同步更新前自动备份');
          }
        }
        const normalizedVideoMeta =
          incoming.videoMeta !== undefined
            ? this.externalizeCardVideoFrames(safePluginId, safeCardId, incoming.videoMeta)
            : existing?.videoMeta;
        const normalizedOriginChat =
          incoming.originChat !== undefined
            ? normalizeOriginChat(incoming.originChat)
            : existing?.originChat;
        const normalizedDeletedAt =
          typeof incoming.deletedAt === 'string' && incoming.deletedAt.trim()
            ? incoming.deletedAt.trim()
            : undefined;
        const nextCard: KnowledgeCard = {
          ...incoming,
          ...(normalizedVideoMeta !== undefined ? { videoMeta: normalizedVideoMeta } : {}),
          ...(normalizedOriginChat ? { originChat: normalizedOriginChat } : {}),
          id: safeCardId,
          pluginId: safePluginId,
          fsrs: incoming.fsrs || existing?.fsrs || createInitialFsrsState(),
          createdAt: existing?.createdAt || incoming.createdAt || nowIso,
          updatedAt: incoming.updatedAt || nowIso,
        };
        if (!normalizedOriginChat) {
          delete nextCard.originChat;
        }
        if (normalizedDeletedAt) {
          nextCard.deletedAt = normalizedDeletedAt;
        } else {
          delete nextCard.deletedAt;
        }
        writeJsonFile(this.cardFilePath(safePluginId, safeCardId), nextCard);
        if (incoming.videoMeta !== undefined) {
          this.pruneOrphanedCardFrames(safePluginId, safeCardId, nextCard.videoMeta);
        }
        this.indexCard(nextCard);
        this.recordSyncMutation('card', safeCardId, safePluginId);
        applied.cards += 1;
      }
    }

    // 3. Plans
    if (Array.isArray(req.plans) && req.plans.length > 0) {
      const plans = this.listPlans();
      let plansDirty = false;
      const changedPlanIds: string[] = [];
      for (const incoming of req.plans) {
        if (!incoming || typeof incoming.id !== 'string' || !incoming.id.trim()) continue;
        const planId = incoming.id.trim();
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'plan', planId);
        if (tomb && isTombstoneStrictlyNewer(tomb.deletedAt, incoming.createdAt)) {
          skippedStale += 1;
          continue;
        }
        const existingRev = meta.entityRevs[syncEntityKey('plan', planId)] ?? 0;
        const idx = plans.findIndex((p) => p.id === planId);
        if (
          idx !== -1 &&
          typeof req.baseRev === 'number' &&
          Number.isFinite(req.baseRev) &&
          existingRev > req.baseRev
        ) {
          skippedStale += 1;
          continue;
        }
        const normalized: StudyPlanItem = {
          id: planId,
          text: incoming.text,
          done: Boolean(incoming.done),
          estimatedMinutes: incoming.estimatedMinutes,
          ...(incoming.pluginId !== undefined ? { pluginId: incoming.pluginId } : {}),
          ...(incoming.cardId !== undefined ? { cardId: incoming.cardId } : {}),
          ...(incoming.dueDate !== undefined ? { dueDate: incoming.dueDate } : {}),
          createdAt: idx !== -1 ? plans[idx].createdAt : incoming.createdAt || nowIso,
        };
        if (idx !== -1) {
          plans[idx] = normalized;
        } else {
          plans.push(normalized);
        }
        plansDirty = true;
        changedPlanIds.push(planId);
        applied.plans += 1;
      }
      if (plansDirty) {
        writeJsonFile(this.plansFile, plans);
        for (const pid of changedPlanIds) {
          this.recordSyncMutation('plan', pid);
        }
      }
    }

    // 4. Stickies (LWW by updatedAt)
    if (Array.isArray(req.stickies) && req.stickies.length > 0) {
      const stickies = this.readRawStickies();
      let stickiesDirty = false;
      const changedStickyIds: string[] = [];
      for (const incoming of req.stickies) {
        if (!incoming || typeof incoming.id !== 'string' || !incoming.id.trim()) continue;
        const stickyId = incoming.id.trim();
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'sticky', stickyId);
        if (tomb && isTombstoneStrictlyNewer(tomb.deletedAt, incoming.updatedAt)) {
          skippedStale += 1;
          continue;
        }
        const idx = stickies.findIndex((s) => s.id === stickyId);
        if (idx !== -1 && !isIncomingNewerOrEqual(incoming.updatedAt, stickies[idx].updatedAt)) {
          skippedStale += 1;
          continue;
        }
        const normalized: StickyNote = {
          id: stickyId,
          title: incoming.title,
          text: incoming.text,
          accent: incoming.accent,
          ...(incoming.pinned !== undefined ? { pinned: Boolean(incoming.pinned) } : {}),
          ...(incoming.pluginId !== undefined ? { pluginId: incoming.pluginId } : {}),
          ...(incoming.cardId !== undefined ? { cardId: incoming.cardId } : {}),
          createdAt: idx !== -1 ? stickies[idx].createdAt : incoming.createdAt || nowIso,
          updatedAt: incoming.updatedAt || nowIso,
        };
        if (idx !== -1) {
          stickies[idx] = normalized;
        } else {
          stickies.push(normalized);
        }
        stickiesDirty = true;
        changedStickyIds.push(stickyId);
        applied.stickies += 1;
      }
      if (stickiesDirty) {
        writeJsonFile(this.stickiesFile, stickies);
        for (const sid of changedStickyIds) {
          this.recordSyncMutation('sticky', sid);
        }
      }
    }

    // 5. Chats (message-id union sorted by timestamp)
    if (req.chatsByCard && typeof req.chatsByCard === 'object') {
      for (const [cardId, incomingMessages] of Object.entries(req.chatsByCard)) {
        if (!SAFE_ID_RE.test(cardId.trim()) || !Array.isArray(incomingMessages)) continue;
        const safeCardId = cardId.trim();
        const latestIncomingTs = incomingMessages.reduce(
          (latest, m) => (m?.timestamp && m.timestamp > latest ? m.timestamp : latest),
          '',
        );
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'chat', safeCardId);
        if (tomb && latestIncomingTs && isTombstoneStrictlyNewer(tomb.deletedAt, latestIncomingTs)) {
          skippedStale += 1;
          continue;
        }
        const existing = this.getChatHistory(safeCardId);
        const byId = new Map<string, ChatMessage>();
        for (const msg of existing) {
          byId.set(msg.id, msg);
        }
        for (const msg of incomingMessages) {
          if (
            msg &&
            typeof msg.id === 'string' &&
            (msg.role === 'user' || msg.role === 'assistant') &&
            typeof msg.content === 'string'
          ) {
            if (!byId.has(msg.id)) {
              const choicePrompt = normalizeChatChoicePrompt(msg.choicePrompt);
              byId.set(msg.id, {
                id: msg.id,
                role: msg.role,
                content: msg.content,
                timestamp: msg.timestamp || nowIso,
                ...(msg.comparedCardTitle !== undefined
                  ? { comparedCardTitle: msg.comparedCardTitle }
                  : {}),
                ...(msg.modelUsed !== undefined ? { modelUsed: msg.modelUsed } : {}),
                ...(typeof msg.cardId === 'string' && msg.cardId.trim()
                  ? { cardId: msg.cardId.trim() }
                  : {}),
                ...(typeof msg.cardTitle === 'string' && msg.cardTitle.trim()
                  ? { cardTitle: msg.cardTitle.trim() }
                  : {}),
                ...(choicePrompt ? { choicePrompt } : {}),
              });
            }
          }
        }
        const merged = Array.from(byId.values()).sort((a, b) =>
          (a.timestamp || '').localeCompare(b.timestamp || ''),
        );
        writeJsonFile(this.chatFilePath(safeCardId), merged);
        this.syncActiveSessionMessages(safeCardId, merged);
        this.recordSyncMutation('chat', safeCardId);
        applied.chats += 1;
      }
    }

    // 6. Annotations (Stroke-Set Union Merge by stroke.id — PC + iPad concurrent strokes never clobber!)
    if (Array.isArray(req.annotations)) {
      for (const incoming of req.annotations) {
        if (!incoming || typeof incoming.targetKey !== 'string') continue;
        let safeKey: string;
        try {
          safeKey = assertSafeAnnotationKey(incoming.targetKey);
        } catch {
          continue;
        }
        const meta = this.readSyncMeta();
        const tomb = this.findTombstone(meta, 'annotation', safeKey);
        if (tomb && isTombstoneStrictlyNewer(tomb.deletedAt, incoming.updatedAt)) {
          skippedStale += 1;
          continue;
        }

        const existing = this.getAnnotationDoc(safeKey);
        const mergedDoc = mergeAnnotationDocs(
          existing,
          {
            ...incoming,
            targetKey: safeKey,
          },
          nowIso,
        );
        writeJsonFile(this.annotationFilePath(safeKey), mergedDoc);
        this.recordSyncMutation('annotation', safeKey);
        mergedAnnotations[safeKey] = mergedDoc;
        applied.annotations += 1;
      }
    }

    // 7. Deletions (apply only when deletedAt >= existing updatedAt)
    if (Array.isArray(req.deletions)) {
      for (const del of req.deletions) {
        if (!del || typeof del.id !== 'string' || !del.id.trim()) continue;
        const delId = del.id.trim();
        const delAt = del.deletedAt || nowIso;

        if (del.kind === 'annotation') {
          let safeKey: string;
          try {
            safeKey = assertSafeAnnotationKey(delId);
          } catch {
            continue;
          }
          const existing = this.getAnnotationDoc(safeKey);
          if (existing.updatedAt && !isIncomingNewerOrEqual(delAt, existing.updatedAt)) {
            skippedStale += 1;
            continue;
          }
          const fp = this.annotationFilePath(safeKey);
          if (fs.existsSync(fp)) {
            try {
              fs.unlinkSync(fp);
            } catch {
              // Ignore unlink error.
            }
          }
          this.recordSyncDeletion('annotation', safeKey, undefined, delAt);
          applied.deletions += 1;
        } else if (del.kind === 'card') {
          const pluginId = (del.pluginId || '').trim();
          if (!SAFE_ID_RE.test(pluginId) || !SAFE_ID_RE.test(delId)) continue;
          const existing = this.getCard(pluginId, delId);
          if (existing && !isIncomingNewerOrEqual(delAt, existing.updatedAt)) {
            skippedStale += 1;
            continue;
          }
          if (existing) {
            this.saveCardSnapshot(existing, 'delete');
            const fp = this.cardFilePath(pluginId, delId);
            if (fs.existsSync(fp)) fs.unlinkSync(fp);
            this.removeCardFromIndex(delId);
            this.deleteCardFramesDir(pluginId, delId);
            try {
              this.deleteAnnotationDoc(`card:${delId}`);
              for (const pageDoc of this.listAnnotationDocsByPrefix(`pdf:${delId}:`)) {
                this.deleteAnnotationDoc(pageDoc.targetKey);
              }
            } catch {
              // Fail-soft.
            }
          }
          this.recordSyncDeletion('card', delId, pluginId, delAt);
          applied.deletions += 1;
        } else if (del.kind === 'plugin') {
          if (!SAFE_ID_RE.test(delId)) continue;
          const existing = this.getPlugin(delId);
          if (existing && !isIncomingNewerOrEqual(delAt, existing.updatedAt)) {
            skippedStale += 1;
            continue;
          }
          if (existing) {
            this.cleanupPluginData(existing, delAt);
          }
          this.recordSyncDeletion('plugin', delId, undefined, delAt);
          applied.deletions += 1;
        } else if (del.kind === 'plan') {
          const plans = this.listPlans();
          const existing = plans.find((p) => p.id === delId);
          if (existing && !isIncomingNewerOrEqual(delAt, existing.createdAt)) {
            skippedStale += 1;
            continue;
          }
          if (existing) {
            writeJsonFile(
              this.plansFile,
              plans.filter((p) => p.id !== delId),
            );
          }
          this.recordSyncDeletion('plan', delId, undefined, delAt);
          applied.deletions += 1;
        } else if (del.kind === 'sticky') {
          const stickies = this.readRawStickies();
          const existing = stickies.find((s) => s.id === delId);
          if (existing && !isIncomingNewerOrEqual(delAt, existing.updatedAt)) {
            skippedStale += 1;
            continue;
          }
          if (existing) {
            writeJsonFile(
              this.stickiesFile,
              stickies.filter((s) => s.id !== delId),
            );
          }
          this.recordSyncDeletion('sticky', delId, undefined, delAt);
          applied.deletions += 1;
        } else if (del.kind === 'chat') {
          if (!SAFE_ID_RE.test(delId)) continue;
          const existing = this.getChatHistory(delId);
          const latestTs = existing.reduce(
            (latest, m) => (m.timestamp > latest ? m.timestamp : latest),
            '',
          );
          if (latestTs && !isIncomingNewerOrEqual(delAt, latestTs)) {
            skippedStale += 1;
            continue;
          }
          const fp = this.chatFilePath(delId);
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
          this.recordSyncDeletion('chat', delId, undefined, delAt);
          applied.deletions += 1;
        }
      }
    }

    return {
      serverRev: this.readSyncMeta().rev,
      applied,
      skippedStale,
      mergedAnnotations,
    };
  }

  // -------------------- Reference Files --------------------

  private pluginReferencesDir(pluginId: string): string {
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    return path.join(this.referencesDir, safePluginId);
  }

  getReferencesDir(pluginId: string): string {
    return this.pluginReferencesDir(pluginId);
  }

  private pluginReferencesIndexPath(pluginId: string): string {
    return path.join(this.pluginReferencesDir(pluginId), 'index.json');
  }

  private pluginReferencesLinksPath(pluginId: string): string {
    return path.join(this.pluginReferencesDir(pluginId), '_links.json');
  }

  private pluginWebSourcesPath(pluginId: string): string {
    return path.join(this.pluginReferencesDir(pluginId), '_web_sources.json');
  }

  private pluginSourcesStatePath(pluginId: string): string {
    return path.join(this.pluginReferencesDir(pluginId), '_sources_state.json');
  }

  private readDisabledReferenceSet(pluginId: string): Set<string> {
    const raw = readJsonFile<SourcesStateFile>(this.pluginSourcesStatePath(pluginId));
    if (!raw || !Array.isArray(raw.disabledNames)) return new Set();
    return new Set(
      raw.disabledNames
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean),
    );
  }

  private readWebSources(pluginId: string): WebSourceMeta[] {
    const raw = readJsonFile<WebSourceMeta[]>(this.pluginWebSourcesPath(pluginId));
    return Array.isArray(raw) ? raw : [];
  }

  saveWebReference(pluginId: string, input: SaveWebReferenceInput): ReferenceItem {
    this.ensureDirs();
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const refDir = this.pluginReferencesDir(safePluginId);
    fs.mkdirSync(refDir, { recursive: true });

    const webSources = this.readWebSources(safePluginId);
    const normalizedUrl = input.url.trim();
    const existingByUrlIdx = webSources.findIndex((item) => item.url === normalizedUrl);

    let finalFilename: string;
    if (existingByUrlIdx !== -1) {
      finalFilename = webSources[existingByUrlIdx].filename;
    } else {
      const candidate = sanitizeWebSnapshotFilename(input.filename);
      const takenNames = new Set<string>([
        ...INTERNAL_REF_FILES,
        ...webSources.map((w) => w.filename.toLowerCase()),
      ]);
      if (!takenNames.has(candidate.toLowerCase()) && !fs.existsSync(path.join(refDir, candidate))) {
        finalFilename = candidate;
      } else {
        const ext = path.extname(candidate) || '.md';
        const stem = candidate.slice(0, candidate.length - ext.length);
        const suffix = crypto.randomBytes(2).toString('hex');
        finalFilename = `${stem}-${suffix}${ext}`;
      }
    }

    const diskPath = path.join(refDir, finalFilename);
    if (!isPathInsideDir(diskPath, refDir)) {
      throw new Error(`Invalid web snapshot filename: "${input.filename}"`);
    }

    const contentStr = String(input.content ?? '');
    fs.writeFileSync(diskPath, contentStr, 'utf8');

    const fetchedAt = new Date().toISOString();
    const record: WebSourceMeta = {
      id: existingByUrlIdx !== -1 ? webSources[existingByUrlIdx].id : generateId('web'),
      filename: finalFilename,
      url: normalizedUrl,
      sourceKind: input.sourceKind,
      fetchedAt,
      ...(typeof input.pageCount === 'number' && Number.isFinite(input.pageCount)
        ? { pageCount: input.pageCount }
        : {}),
    };

    if (existingByUrlIdx !== -1) {
      webSources[existingByUrlIdx] = record;
    } else {
      webSources.push(record);
    }
    writeJsonFile(this.pluginWebSourcesPath(safePluginId), webSources);

    const disabledSet = this.readDisabledReferenceSet(safePluginId);
    return {
      id: record.id,
      name: record.filename,
      size: Buffer.byteLength(contentStr, 'utf8'),
      ext: path.extname(record.filename).toLowerCase() || '.md',
      source: 'web',
      modifiedAt: record.fetchedAt,
      enabled: !disabledSet.has(record.filename),
      sourceUrl: record.url,
      sourceKind: record.sourceKind,
      ...(record.pageCount !== undefined ? { pageCount: record.pageCount } : {}),
    };
  }

  setReferenceEnabled(pluginId: string, refName: string, enabled: boolean): ReferenceItem[] {
    this.ensureDirs();
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const target = (refName || '').trim();
    if (!target) {
      return this.listReferences(safePluginId);
    }

    const refDir = this.pluginReferencesDir(safePluginId);
    fs.mkdirSync(refDir, { recursive: true });

    const disabledSet = this.readDisabledReferenceSet(safePluginId);
    if (enabled) {
      disabledSet.delete(target);
    } else {
      disabledSet.add(target);
    }

    writeJsonFile(this.pluginSourcesStatePath(safePluginId), {
      disabledNames: Array.from(disabledSet).sort(),
    });

    return this.listReferences(safePluginId);
  }

  listLinkedReferences(pluginId: string): LinkedReference[] {
    if (!SAFE_ID_RE.test(pluginId.trim())) return [];
    const safePluginId = pluginId.trim();
    const raw = readJsonFile<LinkedReference[]>(this.pluginReferencesLinksPath(safePluginId));
    return Array.isArray(raw) ? raw : [];
  }

  addLinkedReference(pluginId: string, localPath: string): LinkedReference {
    this.ensureDirs();
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    if (typeof localPath !== 'string' || localPath.includes('\0')) {
      throw new Error('Invalid localPath');
    }
    const cleaned = localPath.trim().replace(/^["']|["']$/g, '').trim();
    if (!cleaned) {
      throw new Error('localPath is required');
    }

    const resolved = path.resolve(cleaned);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Local path not found: ${resolved}`);
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile() && !stat.isDirectory()) {
      throw new Error(`Unsupported local path type: ${resolved}`);
    }

    const existing = this.listLinkedReferences(safePluginId);
    const targetNorm = normalizePathForCompare(resolved);
    const duplicate = existing.find(
      (item) => normalizePathForCompare(item.localPath) === targetNorm,
    );
    if (duplicate) {
      return duplicate;
    }

    const label = path.basename(resolved) || resolved;
    const created: LinkedReference = {
      id: generateId('link'),
      label,
      localPath: resolved,
      kind: stat.isDirectory() ? 'directory' : 'file',
      linkedAt: new Date().toISOString(),
    };

    existing.push(created);
    writeJsonFile(this.pluginReferencesLinksPath(safePluginId), existing);
    return created;
  }

  removeLinkedReference(pluginId: string, linkId: string): boolean {
    if (!SAFE_ID_RE.test(pluginId.trim()) || !linkId.trim()) return false;
    const safePluginId = pluginId.trim();
    const existing = this.listLinkedReferences(safePluginId);
    const next = existing.filter((item) => item.id !== linkId.trim());
    if (next.length === existing.length) return false;
    writeJsonFile(this.pluginReferencesLinksPath(safePluginId), next);
    return true;
  }

  private scanLinkedDirectory(link: LinkedReference): ReferenceItem[] {
    const rootDir = path.resolve(link.localPath);
    if (!fs.existsSync(rootDir)) return [];

    const results: ReferenceItem[] = [];
    const walk = (currentDir: string, depth: number): void => {
      if (results.length >= MAX_LINKED_DIR_FILES) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of entries) {
        if (results.length >= MAX_LINKED_DIR_FILES) return;
        if (!entry.name || entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const fullPath = path.join(currentDir, entry.name);

        if (entry.isDirectory()) {
          if (depth >= MAX_LINKED_DIR_DEPTH) continue;
          if (SKIPPED_SCAN_DIRS.has(entry.name.toLowerCase())) continue;
          if (!isRealPathInsideDir(fullPath, rootDir)) continue;
          walk(fullPath, depth + 1);
          continue;
        }

        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_LINKED_EXTS.has(ext)) continue;
        if (!isRealPathInsideDir(fullPath, rootDir)) continue;

        try {
          const stat = fs.statSync(fullPath);
          const relPosix = path.relative(rootDir, fullPath).split(path.sep).join('/');
          results.push({
            id: `${link.id}:${relPosix}`,
            name: `${link.label}/${relPosix}`,
            size: stat.size,
            ext,
            source: 'linked',
            localPath: fullPath,
            linkId: link.id,
            modifiedAt: stat.mtime.toISOString(),
            enabled: true,
          });
        } catch {
          // Skip unreadable files gracefully.
        }
      }
    };

    walk(rootDir, 0);
    return results;
  }

  listReferences(pluginId: string): ReferenceItem[] {
    if (!SAFE_ID_RE.test(pluginId.trim())) return [];
    const safePluginId = pluginId.trim();
    const refDir = this.pluginReferencesDir(safePluginId);
    const items: ReferenceItem[] = [];
    const usedNames = new Set<string>();
    const knownManagedFiles = new Set<string>(INTERNAL_REF_FILES);
    const disabledSet = this.readDisabledReferenceSet(safePluginId);

    const makeUniqueName = (candidate: string, disambiguator: string): string => {
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
      const ext = path.extname(candidate);
      const stem = ext ? candidate.slice(0, -ext.length) : candidate;
      const alt = `${stem} (${disambiguator})${ext}`;
      usedNames.add(alt);
      return alt;
    };

    // Track web snapshot filenames first so untracked raw scan doesn't misclassify them as uploaded
    const webSources = this.readWebSources(safePluginId);
    for (const ws of webSources) {
      knownManagedFiles.add(ws.filename);
    }

    // 1. Uploaded files tracked in index.json
    const uploadedEntries = readJsonFile<StoredReferenceEntry[]>(
      this.pluginReferencesIndexPath(safePluginId),
    );
    if (Array.isArray(uploadedEntries)) {
      for (const entry of uploadedEntries) {
        knownManagedFiles.add(entry.storedName);
        const diskPath = path.join(refDir, entry.storedName);
        if (!fs.existsSync(diskPath)) continue;
        let size = entry.sizeBytes;
        let modifiedAt = entry.uploadedAt;
        try {
          const stat = fs.statSync(diskPath);
          size = stat.size;
          modifiedAt = stat.mtime.toISOString();
        } catch {
          // Keep metadata fallback.
        }
        const name = makeUniqueName(entry.filename, entry.id.slice(-4));
        items.push({
          id: entry.id,
          name,
          size,
          ext: entry.ext,
          source: 'uploaded',
          modifiedAt,
          enabled: !disabledSet.has(name),
        });
      }
    }

    // 2. Web snapshots tracked in _web_sources.json
    for (const ws of webSources) {
      const diskPath = path.join(refDir, ws.filename);
      if (!fs.existsSync(diskPath)) continue;
      let size = 0;
      let modifiedAt = ws.fetchedAt;
      try {
        const stat = fs.statSync(diskPath);
        if (!stat.isFile()) continue;
        size = stat.size;
        modifiedAt = ws.fetchedAt || stat.mtime.toISOString();
      } catch {
        continue;
      }
      const name = makeUniqueName(ws.filename, ws.id.slice(-4));
      items.push({
        id: ws.id,
        name,
        size,
        ext: path.extname(ws.filename).toLowerCase() || '.md',
        source: 'web',
        modifiedAt,
        enabled: !disabledSet.has(name),
        sourceUrl: ws.url,
        sourceKind: ws.sourceKind,
        ...(ws.pageCount !== undefined ? { pageCount: ws.pageCount } : {}),
      });
    }

    // Also pick up any untracked raw uploaded files dropped in vault/references/<pluginId>/ (excluding internal files)
    if (fs.existsSync(refDir)) {
      try {
        const rawEntries = fs.readdirSync(refDir, { withFileTypes: true });
        for (const dirent of rawEntries) {
          if (!dirent.isFile() || dirent.isSymbolicLink()) continue;
          if (
            dirent.name.startsWith('.') ||
            dirent.name.endsWith('.tmp') ||
            knownManagedFiles.has(dirent.name) ||
            INTERNAL_REF_FILES.has(dirent.name)
          ) {
            continue;
          }
          const fullPath = path.join(refDir, dirent.name);
          const stat = fs.statSync(fullPath);
          const name = makeUniqueName(dirent.name, 'raw');
          items.push({
            id: dirent.name,
            name,
            size: stat.size,
            ext: path.extname(dirent.name).toLowerCase(),
            source: 'uploaded',
            modifiedAt: stat.mtime.toISOString(),
            enabled: !disabledSet.has(name),
          });
        }
      } catch {
        // Ignore scan failure.
      }
    }

    // 3. Zero-copy linked local files and directories from _links.json
    const links = this.listLinkedReferences(safePluginId);
    for (const link of links) {
      if (!fs.existsSync(link.localPath)) continue;
      if (link.kind === 'file') {
        try {
          const stat = fs.statSync(link.localPath);
          if (!stat.isFile()) continue;
          const name = makeUniqueName(link.label, link.id.slice(-4));
          items.push({
            id: link.id,
            name,
            size: stat.size,
            ext: path.extname(link.localPath).toLowerCase(),
            source: 'linked',
            localPath: link.localPath,
            linkId: link.id,
            modifiedAt: stat.mtime.toISOString(),
            enabled: !disabledSet.has(name),
          });
        } catch {
          // Skip inaccessible file.
        }
      } else if (link.kind === 'directory') {
        const scanned = this.scanLinkedDirectory(link);
        for (const fileItem of scanned) {
          fileItem.name = makeUniqueName(fileItem.name, link.id.slice(-4));
          fileItem.enabled = !disabledSet.has(fileItem.name);
          items.push(fileItem);
        }
      }
    }

    return items;
  }

  resolveReferenceFile(pluginId: string, refName: string): ResolvedReferenceFile | null {
    if (!SAFE_ID_RE.test(pluginId.trim())) return null;
    const safePluginId = pluginId.trim();
    if (typeof refName !== 'string' || refName.includes('\0')) return null;
    const rawQuery = refName.trim();
    if (!rawQuery) return null;

    // Block obvious traversal attempts and internal metadata files
    const normalizedQuery = rawQuery.replace(/\\/g, '/');
    const segments = normalizedQuery.split('/');
    if (segments.some((seg) => seg === '..')) {
      return null;
    }
    if (INTERNAL_REF_FILES.has(rawQuery) || INTERNAL_REF_FILES.has(path.basename(normalizedQuery))) {
      return null;
    }

    const refDir = path.resolve(this.pluginReferencesDir(safePluginId));

    // 1. Check uploaded files (tracked by index.json)
    const uploadedEntries = readJsonFile<StoredReferenceEntry[]>(
      this.pluginReferencesIndexPath(safePluginId),
    );
    if (Array.isArray(uploadedEntries)) {
      const matched = uploadedEntries.find(
        (e) => e.filename === rawQuery || e.id === rawQuery || e.storedName === rawQuery,
      );
      if (matched) {
        const absPath = path.resolve(refDir, matched.storedName);
        if (fs.existsSync(absPath) && isRealPathInsideDir(absPath, refDir)) {
          return {
            absPath,
            name: matched.filename,
            source: 'uploaded',
          };
        }
      }
    }

    // 2. Check web snapshot files (tracked by _web_sources.json)
    const webSources = this.readWebSources(safePluginId);
    if (webSources.length > 0) {
      const matchedWeb = webSources.find(
        (w) => w.filename === rawQuery || w.id === rawQuery || w.url === rawQuery,
      );
      if (matchedWeb) {
        const absPath = path.resolve(refDir, matchedWeb.filename);
        if (fs.existsSync(absPath) && isRealPathInsideDir(absPath, refDir)) {
          return {
            absPath,
            name: matchedWeb.filename,
            source: 'web',
          };
        }
      }
    }

    // 3. Safe single-segment raw uploaded file check (never internal files or symlinks escaping refDir)
    if (
      !normalizedQuery.includes('/') &&
      !path.isAbsolute(rawQuery) &&
      !rawQuery.startsWith('.') &&
      !rawQuery.endsWith('.tmp') &&
      !INTERNAL_REF_FILES.has(rawQuery)
    ) {
      const candidate = path.resolve(refDir, rawQuery);
      if (fs.existsSync(candidate) && isRealPathInsideDir(candidate, refDir)) {
        try {
          if (fs.statSync(candidate).isFile()) {
            return { absPath: candidate, name: rawQuery, source: 'uploaded' };
          }
        } catch {
          // Ignore.
        }
      }
    }

    // 4. Check linked references (exact display name, id, linkId, and unambiguous basename)
    const allRefs = this.listReferences(safePluginId);
    const linkedRefs = allRefs.filter(
      (item): item is ReferenceItem & { localPath: string } =>
        item.source === 'linked' && typeof item.localPath === 'string',
    );

    const exactLinked = linkedRefs.find(
      (item) =>
        item.name === normalizedQuery ||
        item.id === rawQuery ||
        (item.linkId === rawQuery && !item.id?.includes(':')),
    );

    const lowerQuery = normalizedQuery.toLowerCase();
    const ciLinked =
      exactLinked ||
      linkedRefs.find((item) => item.name.toLowerCase() === lowerQuery);

    let chosen = ciLinked;
    if (!chosen && !normalizedQuery.includes('/')) {
      const basenameMatches = linkedRefs.filter(
        (item) => path.basename(item.name).toLowerCase() === lowerQuery,
      );
      if (basenameMatches.length === 1) {
        chosen = basenameMatches[0];
      }
    }

    if (chosen && fs.existsSync(chosen.localPath)) {
      try {
        if (chosen.linkId) {
          const parentLink = this.listLinkedReferences(safePluginId).find(
            (l) => l.id === chosen.linkId,
          );
          if (parentLink?.kind === 'directory' && !isRealPathInsideDir(chosen.localPath, parentLink.localPath)) {
            return null;
          }
        }
        if (fs.statSync(chosen.localPath).isFile()) {
          return {
            absPath: chosen.localPath,
            name: chosen.name,
            source: 'linked',
          };
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  saveReferenceFile(pluginId: string, filename: string, data: Buffer): ReferenceFileSaved {
    this.ensureDirs();
    const safePluginId = assertSafeId(pluginId, 'pluginId');
    const refDir = this.pluginReferencesDir(safePluginId);
    fs.mkdirSync(refDir, { recursive: true });

    const rawName = String(filename || '');
    if (rawName.includes('\0')) {
      throw new Error(`Invalid reference filename: "${filename}"`);
    }

    const baseName = path
      .basename(rawName.replace(/\\/g, '/') || 'reference.bin')
      .replace(/[\r\n\0]/g, '')
      .trim();
    if (!baseName || baseName === '.' || baseName === '..') {
      throw new Error(`Invalid reference filename: "${filename}"`);
    }
    const cleanFilename = baseName;
    const rawExt = path.extname(cleanFilename).toLowerCase();
    const ext = SAFE_EXT_RE.test(rawExt) ? rawExt : '';

    const id = generateId('ref');
    const storedName = `${id}${ext}`;
    const diskPath = path.join(refDir, storedName);
    if (!isPathInsideDir(diskPath, refDir)) {
      throw new Error(`Invalid reference path for "${filename}"`);
    }
    fs.writeFileSync(diskPath, data);

    const uploadedAt = new Date().toISOString();
    const entry: StoredReferenceEntry = {
      id,
      pluginId: safePluginId,
      filename: cleanFilename,
      ext,
      sizeBytes: data.byteLength,
      uploadedAt,
      storedName,
    };

    const indexPath = this.pluginReferencesIndexPath(safePluginId);
    const existing = readJsonFile<StoredReferenceEntry[]>(indexPath);
    const list = Array.isArray(existing) ? existing : [];
    list.push(entry);
    writeJsonFile(indexPath, list);

    return {
      id: entry.id,
      pluginId: entry.pluginId,
      filename: entry.filename,
      ext: entry.ext,
      sizeBytes: entry.sizeBytes,
      uploadedAt: entry.uploadedAt,
      diskPath,
    };
  }

  listReferenceFiles(pluginId: string): ReferenceFileMeta[] {
    if (!SAFE_ID_RE.test(pluginId.trim())) return [];
    const safePluginId = pluginId.trim();
    const refDir = this.pluginReferencesDir(safePluginId);
    const entries = readJsonFile<StoredReferenceEntry[]>(this.pluginReferencesIndexPath(safePluginId));
    if (!Array.isArray(entries)) return [];

    const results: ReferenceFileMeta[] = [];
    for (const entry of entries) {
      const diskPath = path.join(refDir, entry.storedName);
      if (!fs.existsSync(diskPath)) continue;
      results.push({
        id: entry.id,
        pluginId: entry.pluginId,
        filename: entry.filename,
        ext: entry.ext,
        sizeBytes: entry.sizeBytes,
        uploadedAt: entry.uploadedAt,
      });
    }
    return results;
  }

  getReferenceFile(pluginId: string, fileId: string): ReferenceFileHandle | null {
    if (!SAFE_ID_RE.test(pluginId.trim()) || !SAFE_ID_RE.test(fileId.trim())) return null;
    const safePluginId = pluginId.trim();
    const safeFileId = fileId.trim();
    const refDir = this.pluginReferencesDir(safePluginId);
    const entries = readJsonFile<StoredReferenceEntry[]>(this.pluginReferencesIndexPath(safePluginId));
    if (!Array.isArray(entries)) return null;

    const entry = entries.find((item) => item.id === safeFileId);
    if (!entry) return null;
    const diskPath = path.join(refDir, entry.storedName);
    if (!fs.existsSync(diskPath)) return null;

    return {
      id: entry.id,
      filename: entry.filename,
      ext: entry.ext,
      diskPath,
    };
  }

  // -------------------- Custom Tools (vault/tools/) --------------------

  private customToolJsonPath(id: string): string {
    const safeId = assertSafeId(id, 'toolId');
    return path.join(this.toolsDir, `${safeId}.json`);
  }

  getCustomToolScriptPath(id: string): string {
    const safeId = assertSafeId(id, 'toolId');
    return path.join(this.toolsDir, `${safeId}.py`);
  }

  listCustomTools(): CustomToolDefinition[] {
    if (!fs.existsSync(this.toolsDir)) return [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.toolsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const tools: CustomToolDefinition[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
      const fullPath = path.join(this.toolsDir, entry.name);
      if (!isRealPathInsideDir(fullPath, this.toolsDir)) continue;
      const parsed = readJsonFile<CustomToolDefinition>(fullPath);
      if (
        !parsed ||
        typeof parsed.id !== 'string' ||
        typeof parsed.name !== 'string' ||
        typeof parsed.description !== 'string' ||
        typeof parsed.scriptCode !== 'string'
      ) {
        continue;
      }
      tools.push({
        id: parsed.id,
        name: parsed.name,
        description: parsed.description,
        parametersSchema:
          parsed.parametersSchema && typeof parsed.parametersSchema === 'object'
            ? parsed.parametersSchema
            : { type: 'object', properties: {} },
        scriptCode: parsed.scriptCode,
        ...(Array.isArray(parsed.allowedPaths)
          ? { allowedPaths: parsed.allowedPaths.filter((p): p is string => typeof p === 'string') }
          : {}),
        enabled: parsed.enabled !== false,
        approvedAt: parsed.approvedAt || parsed.createdAt || new Date().toISOString(),
        createdAt: parsed.createdAt || parsed.approvedAt || new Date().toISOString(),
        updatedAt: parsed.updatedAt || parsed.createdAt || new Date().toISOString(),
      });
    }

    tools.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    return tools;
  }

  getCustomTool(idOrName: string): CustomToolDefinition | null {
    const query = (idOrName || '').trim();
    if (!query || query.includes('\0')) return null;

    if (SAFE_ID_RE.test(query)) {
      const jsonPath = path.join(this.toolsDir, `${query}.json`);
      if (fs.existsSync(jsonPath) && isRealPathInsideDir(jsonPath, this.toolsDir)) {
        const parsed = readJsonFile<CustomToolDefinition>(jsonPath);
        if (
          parsed &&
          typeof parsed.id === 'string' &&
          typeof parsed.name === 'string' &&
          typeof parsed.scriptCode === 'string'
        ) {
          return {
            ...parsed,
            enabled: parsed.enabled !== false,
            parametersSchema:
              parsed.parametersSchema && typeof parsed.parametersSchema === 'object'
                ? parsed.parametersSchema
                : { type: 'object', properties: {} },
          };
        }
      }
    }

    return this.listCustomTools().find((t) => t.id === query || t.name === query) || null;
  }

  saveCustomTool(tool: CustomToolDefinition): CustomToolDefinition {
    this.ensureDirs();
    const safeId = assertSafeId(tool.id, 'tool.id');
    const safeName = (tool.name || '').trim();
    if (!SAFE_TOOL_NAME_RE.test(safeName)) {
      throw new Error(`Invalid tool name: "${tool.name}"`);
    }
    if (typeof tool.scriptCode !== 'string' || !tool.scriptCode.trim()) {
      throw new Error('tool.scriptCode is required');
    }

    const now = new Date().toISOString();
    const normalized: CustomToolDefinition = {
      id: safeId,
      name: safeName,
      description: String(tool.description || '').trim() || safeName,
      parametersSchema:
        tool.parametersSchema && typeof tool.parametersSchema === 'object'
          ? tool.parametersSchema
          : { type: 'object', properties: {} },
      scriptCode: tool.scriptCode,
      ...(Array.isArray(tool.allowedPaths)
        ? { allowedPaths: tool.allowedPaths.filter((p): p is string => typeof p === 'string') }
        : {}),
      enabled: tool.enabled !== false,
      approvedAt: tool.approvedAt || now,
      createdAt: tool.createdAt || now,
      updatedAt: now,
    };

    writeJsonFile(this.customToolJsonPath(safeId), normalized);
    writeTextFileAtomic(this.getCustomToolScriptPath(safeId), normalized.scriptCode);
    return normalized;
  }

  updateCustomTool(
    id: string,
    patch: Partial<
      Pick<
        CustomToolDefinition,
        'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
      >
    >,
  ): CustomToolDefinition | null {
    if (!SAFE_ID_RE.test((id || '').trim())) return null;
    const existing = this.getCustomTool(id.trim());
    if (!existing || existing.id !== id.trim()) return null;

    const updated: CustomToolDefinition = {
      ...existing,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(typeof patch.description === 'string' && patch.description.trim()
        ? { description: patch.description.trim() }
        : {}),
      ...(typeof patch.scriptCode === 'string' && patch.scriptCode.trim()
        ? { scriptCode: patch.scriptCode }
        : {}),
      ...(patch.parametersSchema && typeof patch.parametersSchema === 'object'
        ? { parametersSchema: patch.parametersSchema }
        : {}),
      ...(Array.isArray(patch.allowedPaths)
        ? { allowedPaths: patch.allowedPaths.filter((p): p is string => typeof p === 'string') }
        : {}),
      id: existing.id,
      name: existing.name,
      createdAt: existing.createdAt,
      approvedAt: existing.approvedAt,
      updatedAt: new Date().toISOString(),
    };

    writeJsonFile(this.customToolJsonPath(updated.id), updated);
    if (patch.scriptCode !== undefined || !fs.existsSync(this.getCustomToolScriptPath(updated.id))) {
      writeTextFileAtomic(this.getCustomToolScriptPath(updated.id), updated.scriptCode);
    }
    return updated;
  }

  replaceCustomTool(
    toolId: string,
    patch: {
      description?: string;
      parametersSchema?: Record<string, unknown>;
      scriptCode: string;
      allowedPaths?: string[];
    },
  ): CustomToolDefinition | null {
    const query = (toolId || '').trim();
    if (!query || query.includes('\0')) return null;

    const allTools = this.listCustomTools();
    const existing =
      allTools.find((t) => t.id === query) || allTools.find((t) => t.name === query) || null;
    if (!existing) return null;

    if (typeof patch?.scriptCode !== 'string' || !patch.scriptCode.trim()) {
      throw new Error('patch.scriptCode is required');
    }

    this.ensureDirs();
    const now = new Date().toISOString();
    const nextAllowedPaths =
      patch.allowedPaths !== undefined
        ? Array.isArray(patch.allowedPaths)
          ? patch.allowedPaths.filter((p): p is string => typeof p === 'string')
          : []
        : existing.allowedPaths;

    const updated: CustomToolDefinition = {
      id: existing.id,
      name: existing.name,
      description:
        typeof patch.description === 'string' && patch.description.trim()
          ? patch.description.trim()
          : existing.description,
      parametersSchema:
        patch.parametersSchema && typeof patch.parametersSchema === 'object'
          ? patch.parametersSchema
          : existing.parametersSchema,
      scriptCode: patch.scriptCode,
      ...(nextAllowedPaths !== undefined ? { allowedPaths: nextAllowedPaths } : {}),
      enabled: existing.enabled,
      approvedAt: now,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    writeTextFileAtomic(this.getCustomToolScriptPath(updated.id), updated.scriptCode);
    writeJsonFile(this.customToolJsonPath(updated.id), updated);
    return updated;
  }

  deleteCustomTool(id: string): boolean {
    if (!SAFE_ID_RE.test((id || '').trim())) return false;
    const safeId = id.trim();
    const jsonPath = this.customToolJsonPath(safeId);
    const pyPath = this.getCustomToolScriptPath(safeId);
    if (!fs.existsSync(jsonPath)) return false;

    try {
      fs.unlinkSync(jsonPath);
    } catch {
      return false;
    }
    try {
      if (fs.existsSync(pyPath)) fs.unlinkSync(pyPath);
    } catch {
      // Ignore optional .py cleanup error.
    }
    return true;
  }

  // -------------------- Learner Memory (vault/memory.md) --------------------

  getLearnerMemory(): LearnerMemoryDoc {
    if (!fs.existsSync(this.memoryFile)) {
      return { content: '', updatedAt: null };
    }
    if (!isRealPathInsideDir(this.memoryFile, this.vaultDir)) {
      return { content: '', updatedAt: null };
    }
    try {
      const raw = fs.readFileSync(this.memoryFile, 'utf8');
      const stat = fs.statSync(this.memoryFile);
      return {
        content: truncateUtf16Safe(raw, MAX_LEARNER_MEMORY_CHARS),
        updatedAt: stat.mtime.toISOString(),
      };
    } catch {
      return { content: '', updatedAt: null };
    }
  }

  saveLearnerMemory(content: string): LearnerMemoryDoc {
    this.ensureDirs();
    const raw = typeof content === 'string' ? content : String(content ?? '');
    const capped = truncateUtf16Safe(raw, MAX_LEARNER_MEMORY_CHARS);
    writeTextFileAtomic(this.memoryFile, capped);
    let updatedAt = new Date().toISOString();
    try {
      updatedAt = fs.statSync(this.memoryFile).mtime.toISOString();
    } catch {
      // Fallback to current timestamp.
    }
    return {
      content: capped,
      updatedAt,
    };
  }

  // -------------------- UI Preferences --------------------

  getPreferences(): UIPreferences {
    const stored = readJsonFile<Partial<UIPreferences>>(this.preferencesFile);
    return normalizeUiPreferences(stored, DEFAULT_UI_PREFERENCES);
  }

  updatePreferences(patch: Partial<UIPreferences>): UIPreferences {
    this.ensureDirs();
    const current = this.getPreferences();
    const next = normalizeUiPreferences(patch, current);
    writeJsonFile(this.preferencesFile, next);
    return next;
  }

  resetPreferences(): UIPreferences {
    this.ensureDirs();
    const reset = { ...DEFAULT_UI_PREFERENCES };
    writeJsonFile(this.preferencesFile, reset);
    return reset;
  }

  // -------------------- MCP Server Configs --------------------

  private readRawMcpServers(): McpServerConfig[] {
    const raw = readJsonFile<McpServerConfig[]>(this.mcpServersFile);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        (item.transport === 'http' || item.transport === 'stdio'),
    );
  }

  listMcpServers(): McpServerConfig[] {
    return this.readRawMcpServers().sort((a, b) =>
      (a.createdAt || '').localeCompare(b.createdAt || ''),
    );
  }

  listPublicMcpServers(): PublicMcpServerConfig[] {
    return this.listMcpServers().map((cfg) => {
      const { headers, ...rest } = cfg;
      const headerKeys = headers ? Object.keys(headers).filter(Boolean) : [];
      return {
        ...rest,
        headerKeys,
        hasHeaders: headerKeys.length > 0,
      };
    });
  }

  getMcpServer(id: string): McpServerConfig | null {
    const query = (id || '').trim();
    if (!query || !SAFE_ID_RE.test(query)) return null;
    return this.readRawMcpServers().find((s) => s.id === query) || null;
  }

  saveMcpServer(
    input: Omit<McpServerConfig, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): McpServerConfig {
    this.ensureDirs();
    const name = String(input.name || '').trim();
    if (!name) throw new Error('MCP server name is required');
    if (input.transport !== 'http' && input.transport !== 'stdio') {
      throw new Error(`Invalid MCP transport: "${String(input.transport)}"`);
    }
    if (input.command && input.command.includes('\0')) {
      throw new Error('Invalid MCP command');
    }
    if (input.url && input.url.includes('\0')) {
      throw new Error('Invalid MCP url');
    }

    const id = input.id ? assertSafeId(input.id, 'mcpServerId') : slugifyId('mcp', name);
    const list = this.readRawMcpServers();
    const existingIdx = list.findIndex((s) => s.id === id);
    const now = new Date().toISOString();

    const cleanHeaders =
      input.headers && typeof input.headers === 'object'
        ? Object.fromEntries(
            Object.entries(input.headers)
              .filter(([k, v]) => typeof k === 'string' && k.trim() && typeof v === 'string')
              .map(([k, v]) => [k.trim(), v]),
          )
        : undefined;

    const cleanArgs = Array.isArray(input.args)
      ? input.args.filter((a): a is string => typeof a === 'string')
      : undefined;

    const record: McpServerConfig = {
      id,
      name,
      transport: input.transport,
      ...(input.command?.trim() ? { command: input.command.trim() } : {}),
      ...(cleanArgs !== undefined ? { args: cleanArgs } : {}),
      ...(input.url?.trim() ? { url: input.url.trim() } : {}),
      ...(cleanHeaders && Object.keys(cleanHeaders).length > 0 ? { headers: cleanHeaders } : {}),
      enabled: input.enabled !== false,
      createdAt: existingIdx !== -1 ? list[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx !== -1) {
      list[existingIdx] = record;
    } else {
      list.push(record);
    }
    writeJsonFile(this.mcpServersFile, list);
    return record;
  }

  updateMcpServer(
    id: string,
    patch: Partial<Omit<McpServerConfig, 'id' | 'createdAt' | 'updatedAt'>>,
  ): McpServerConfig | null {
    const safeId = (id || '').trim();
    if (!SAFE_ID_RE.test(safeId)) return null;
    const list = this.readRawMcpServers();
    const idx = list.findIndex((s) => s.id === safeId);
    if (idx === -1) return null;

    const existing = list[idx];
    if (patch.command && patch.command.includes('\0')) {
      throw new Error('Invalid MCP command');
    }
    if (patch.url && patch.url.includes('\0')) {
      throw new Error('Invalid MCP url');
    }

    let nextHeaders = existing.headers;
    if (patch.headers !== undefined) {
      const cleaned = Object.fromEntries(
        Object.entries(patch.headers)
          .filter(([k, v]) => typeof k === 'string' && k.trim() && typeof v === 'string')
          .map(([k, v]) => [k.trim(), v]),
      );
      nextHeaders = Object.keys(cleaned).length > 0 ? cleaned : undefined;
    }

    const updated: McpServerConfig = {
      id: existing.id,
      name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : existing.name,
      transport:
        patch.transport === 'http' || patch.transport === 'stdio'
          ? patch.transport
          : existing.transport,
      ...(patch.command !== undefined
        ? patch.command.trim()
          ? { command: patch.command.trim() }
          : {}
        : existing.command
          ? { command: existing.command }
          : {}),
      ...(patch.args !== undefined
        ? { args: patch.args.filter((a): a is string => typeof a === 'string') }
        : existing.args !== undefined
          ? { args: existing.args }
          : {}),
      ...(patch.url !== undefined
        ? patch.url.trim()
          ? { url: patch.url.trim() }
          : {}
        : existing.url
          ? { url: existing.url }
          : {}),
      ...(nextHeaders ? { headers: nextHeaders } : {}),
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    list[idx] = updated;
    writeJsonFile(this.mcpServersFile, list);
    return updated;
  }

  deleteMcpServer(id: string): boolean {
    const safeId = (id || '').trim();
    if (!SAFE_ID_RE.test(safeId)) return false;
    const list = this.readRawMcpServers();
    const next = list.filter((s) => s.id !== safeId);
    if (next.length === list.length) return false;
    writeJsonFile(this.mcpServersFile, next);
    return true;
  }

  // -------------------- Diagnostic Errors (ring buffer max 50) --------------------

  recordDiagnosticError(
    entry: Omit<DiagnosticErrorEntry, 'id' | 'timestamp'>,
  ): DiagnosticErrorEntry {
    this.ensureDirs();
    const source: DiagnosticErrorEntry['source'] =
      entry.source === 'frontend' || entry.source === 'backend' || entry.source === 'desktop'
        ? entry.source
        : 'backend';
    const created: DiagnosticErrorEntry = {
      id: generateId('err'),
      timestamp: new Date().toISOString(),
      source,
      message: redactDiagnosticText(String(entry.message || 'Unknown error').trim(), 1000),
      ...(typeof entry.stack === 'string' && entry.stack.trim()
        ? { stack: redactDiagnosticText(entry.stack.trim(), 4000) }
        : {}),
    };

    const existing = this.listDiagnosticErrors(MAX_DIAGNOSTIC_ERRORS);
    const next = [created, ...existing].slice(0, MAX_DIAGNOSTIC_ERRORS);
    writeJsonFile(this.diagnosticErrorsFile, next);
    return created;
  }

  listDiagnosticErrors(limit?: number): DiagnosticErrorEntry[] {
    const raw = readJsonFile<DiagnosticErrorEntry[]>(this.diagnosticErrorsFile);
    if (!Array.isArray(raw)) return [];
    const valid = raw.filter(
      (item) => item && typeof item.id === 'string' && typeof item.message === 'string',
    );
    if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0) {
      return valid.slice(0, Math.floor(limit));
    }
    return valid;
  }

  // -------------------- Settings --------------------

  generateRemoteAccessToken(): string {
    const token = crypto.randomBytes(24).toString('base64url');
    const current = this.getSettings();
    this.updateSettings({
      remoteAccess: {
        enabled: true,
        publicUrl: current.remoteAccess?.publicUrl ?? '',
        accessToken: token,
      },
    });
    return token;
  }

  private getOcApiKey(): string {
    return (process.env.oc_api || process.env.OC_API || '').trim();
  }

  private buildDefaultSettings(): AppSettings {
    const ocApi = this.getOcApiKey();
    const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim() || '';
    const deepseekBaseUrl =
      process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com/v1';
    const primaryModel = process.env.DEEPSEEK_PRIMARY_MODEL?.trim() || 'deepseek-chat';
    const reasonerModel = process.env.DEEPSEEK_REASONER_MODEL?.trim() || 'deepseek-reasoner';

    const useOcDefault = Boolean(ocApi);
    const ocBaseUrl = process.env.OC_BASE_URL?.trim() || OPENCODE_DEFAULT_BASE_URL;
    const ocPrimaryModel = process.env.OC_PRIMARY_MODEL?.trim() || 'deepseek-v4.1-flash';
    const ocReasonerModel = process.env.OC_REASONER_MODEL?.trim() || 'deepseek-v4-pro';

    const visionProviderRaw = process.env.VISION_PROVIDER?.trim();
    const visionProvider: ProviderKind = isProviderKind(visionProviderRaw)
      ? visionProviderRaw
      : 'openai-compatible';
    const visionApiKey = process.env.VISION_API_KEY?.trim() || '';
    const visionBaseUrl = process.env.VISION_BASE_URL?.trim() || '';
    const visionModel = process.env.VISION_MODEL?.trim() || '';

    const transcriptionProviderRaw = process.env.TRANSCRIPTION_PROVIDER?.trim();
    const transcriptionProvider: TranscriptionConfig['provider'] = isTranscriptionProvider(
      transcriptionProviderRaw,
    )
      ? transcriptionProviderRaw
      : 'openai-compatible';
    const transcriptionApiKey = process.env.TRANSCRIPTION_API_KEY?.trim() || '';
    const transcriptionBaseUrl =
      process.env.TRANSCRIPTION_BASE_URL?.trim() || 'https://api.openai.com/v1';
    const transcriptionModel = process.env.TRANSCRIPTION_MODEL?.trim() || 'whisper-1';

    const remoteToken = process.env.MARKLOOP_REMOTE_TOKEN?.trim() || '';
    const remotePublicUrl = process.env.MARKLOOP_PUBLIC_URL?.trim() || '';

    return {
      theme: 'sketch-light',
      primary: useOcDefault
        ? {
            provider: 'openai-compatible',
            apiKey: ocApi,
            baseUrl: ocBaseUrl,
            model: ocPrimaryModel,
          }
        : {
            provider: 'deepseek',
            apiKey: deepseekKey,
            baseUrl: deepseekBaseUrl,
            model: primaryModel,
          },
      reasoner: useOcDefault
        ? {
            enabled: false,
            provider: 'openai-compatible',
            apiKey: ocApi,
            baseUrl: ocBaseUrl,
            model: ocReasonerModel,
          }
        : {
            enabled: false,
            provider: 'deepseek',
            apiKey: deepseekKey,
            baseUrl: deepseekBaseUrl,
            model: reasonerModel,
          },
      vision: {
        enabled: Boolean(visionApiKey && visionModel),
        provider: visionProvider,
        apiKey: visionApiKey,
        baseUrl: visionBaseUrl,
        model: visionModel,
      },
      transcription: {
        enabled: Boolean(transcriptionApiKey && transcriptionModel),
        provider: transcriptionProvider,
        apiKey: transcriptionApiKey,
        baseUrl: transcriptionBaseUrl,
        model: transcriptionModel,
      },
      remoteAccess: {
        enabled: Boolean(remoteToken),
        publicUrl: remotePublicUrl,
        accessToken: remoteToken,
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
      maxContextTokens: DEFAULT_MAX_CONTEXT_TOKENS,
      permissionGateEnabled: false,
    };
  }

  getSettings(): AppSettings {
    const defaults = this.buildDefaultSettings();
    const stored = readJsonFile<StoredSettings>(this.settingsFile);
    if (!stored) return defaults;

    const cleared = stored._cleared || {};
    const ocApi = this.getOcApiKey();

    const storedPrimaryKey = stored.primary?.apiKey?.trim() || '';
    const storedReasonerKey = stored.reasoner?.apiKey?.trim() || '';
    const storedVisionKey = stored.vision?.apiKey?.trim() || '';
    const storedTranscriptionKey = stored.transcription?.apiKey?.trim() || '';
    const storedRemoteToken = stored.remoteAccess?.accessToken?.trim() || '';
    const storedTunnelToken = stored.tunnel?.tunnelToken?.trim() || '';
    const storedPetAiKey = stored.petAi?.apiKey?.trim() || '';

    const primaryUsesEnvFallback = !storedPrimaryKey && !cleared.primary;
    const shouldUpgradePrimaryToOc =
      primaryUsesEnvFallback &&
      Boolean(ocApi) &&
      (!stored.primary?.provider ||
        (stored.primary.provider === 'deepseek' &&
          (!stored.primary.baseUrl || stored.primary.baseUrl.includes('deepseek.com'))));

    const primaryProvider = shouldUpgradePrimaryToOc
      ? defaults.primary.provider
      : isProviderKind(stored.primary?.provider)
        ? stored.primary.provider
        : defaults.primary.provider;
    const primaryBaseUrl = shouldUpgradePrimaryToOc
      ? defaults.primary.baseUrl
      : stored.primary?.baseUrl?.trim() || defaults.primary.baseUrl;
    const primaryApiKey = cleared.primary
      ? ''
      : storedPrimaryKey || defaults.primary.apiKey;

    const reasonerUsesEnvFallback = !storedReasonerKey && !cleared.reasoner;
    const shouldUpgradeReasonerToOc =
      reasonerUsesEnvFallback &&
      Boolean(ocApi) &&
      (!stored.reasoner?.provider ||
        (stored.reasoner.provider === 'deepseek' &&
          (!stored.reasoner.baseUrl || stored.reasoner.baseUrl.includes('deepseek.com'))));

    const reasonerProvider = shouldUpgradeReasonerToOc
      ? defaults.reasoner.provider
      : isProviderKind(stored.reasoner?.provider)
        ? stored.reasoner.provider
        : defaults.reasoner.provider;
    const reasonerBaseUrl = shouldUpgradeReasonerToOc
      ? defaults.reasoner.baseUrl
      : stored.reasoner?.baseUrl?.trim() || defaults.reasoner.baseUrl;
    let reasonerApiKey = cleared.reasoner
      ? ''
      : storedReasonerKey || defaults.reasoner.apiKey;

    if (
      !reasonerApiKey &&
      !cleared.reasoner &&
      primaryApiKey &&
      reasonerProvider === primaryProvider &&
      (primaryProvider === 'deepseek' || reasonerBaseUrl === primaryBaseUrl)
    ) {
      reasonerApiKey = primaryApiKey;
    }

    const visionProvider = isProviderKind(stored.vision?.provider)
      ? stored.vision.provider
      : defaults.vision.provider;
    const visionApiKey = cleared.vision
      ? ''
      : storedVisionKey || defaults.vision.apiKey;

    const defaultTranscription = defaults.transcription!;
    const transcriptionProvider: TranscriptionConfig['provider'] = isTranscriptionProvider(
      stored.transcription?.provider,
    )
      ? stored.transcription.provider
      : defaultTranscription.provider;
    const transcriptionApiKey = cleared.transcription
      ? ''
      : storedTranscriptionKey || defaultTranscription.apiKey;

    const defaultRemote = defaults.remoteAccess!;
    const remoteAccessToken = cleared.remoteAccess
      ? ''
      : storedRemoteToken || defaultRemote.accessToken;

    const defaultTunnel = defaults.tunnel!;
    const tunnelToken = cleared.tunnel ? '' : storedTunnelToken || defaultTunnel.tunnelToken;

    const defaultPetAi = defaults.petAi!;
    const petAiProvider = isProviderKind(stored.petAi?.provider)
      ? stored.petAi.provider
      : defaultPetAi.provider;
    const petAiApiKey = cleared.petAi ? '' : storedPetAiKey || defaultPetAi.apiKey;

    return {
      theme: stored.theme === 'chalk-dark' ? 'chalk-dark' : 'sketch-light',
      primary: {
        provider: primaryProvider,
        apiKey: primaryApiKey,
        baseUrl: primaryBaseUrl,
        model:
          shouldUpgradePrimaryToOc &&
          (!stored.primary?.model?.trim() || stored.primary.model.trim() === 'deepseek-chat')
            ? defaults.primary.model
            : stored.primary?.model?.trim() || defaults.primary.model,
      },
      reasoner: {
        enabled:
          typeof stored.reasoner?.enabled === 'boolean' ? stored.reasoner.enabled : false,
        provider: reasonerProvider,
        apiKey: reasonerApiKey,
        baseUrl: reasonerBaseUrl,
        model:
          shouldUpgradeReasonerToOc &&
          (!stored.reasoner?.model?.trim() || stored.reasoner.model.trim() === 'deepseek-reasoner')
            ? defaults.reasoner.model
            : stored.reasoner?.model?.trim() || defaults.reasoner.model,
      },
      vision: {
        enabled:
          typeof stored.vision?.enabled === 'boolean'
            ? stored.vision.enabled
            : defaults.vision.enabled,
        provider: visionProvider,
        apiKey: visionApiKey,
        baseUrl: stored.vision?.baseUrl ?? defaults.vision.baseUrl,
        model: stored.vision?.model ?? defaults.vision.model,
      },
      transcription: {
        enabled:
          typeof stored.transcription?.enabled === 'boolean'
            ? stored.transcription.enabled
            : defaultTranscription.enabled,
        provider: transcriptionProvider,
        apiKey: transcriptionApiKey,
        baseUrl: stored.transcription?.baseUrl ?? defaultTranscription.baseUrl,
        model: stored.transcription?.model ?? defaultTranscription.model,
      },
      remoteAccess: {
        enabled:
          typeof stored.remoteAccess?.enabled === 'boolean'
            ? stored.remoteAccess.enabled
            : defaultRemote.enabled,
        publicUrl: (stored.remoteAccess?.publicUrl ?? defaultRemote.publicUrl).trim(),
        accessToken: remoteAccessToken,
      },
      tunnel: {
        mode: isCloudflareTunnelMode(stored.tunnel?.mode)
          ? stored.tunnel.mode
          : defaultTunnel.mode,
        autoStart:
          typeof stored.tunnel?.autoStart === 'boolean'
            ? stored.tunnel.autoStart
            : defaultTunnel.autoStart,
        binaryPath: normalizeTunnelBinaryPath(
          stored.tunnel?.binaryPath ?? defaultTunnel.binaryPath,
        ),
        tunnelToken,
        customDomain: normalizeTunnelCustomDomain(
          stored.tunnel?.customDomain ?? defaultTunnel.customDomain,
        ),
      },
      petAi: {
        enabled:
          typeof stored.petAi?.enabled === 'boolean'
            ? stored.petAi.enabled
            : defaultPetAi.enabled,
        usePrimaryApi:
          typeof stored.petAi?.usePrimaryApi === 'boolean'
            ? stored.petAi.usePrimaryApi
            : defaultPetAi.usePrimaryApi,
        provider: petAiProvider,
        baseUrl: (stored.petAi?.baseUrl ?? defaultPetAi.baseUrl).trim(),
        model: (stored.petAi?.model ?? defaultPetAi.model).trim(),
        apiKey: petAiApiKey,
        personaPrompt:
          typeof stored.petAi?.personaPrompt === 'string'
            ? stored.petAi.personaPrompt.trim().slice(0, 1200)
            : defaultPetAi.personaPrompt,
        autoReact:
          typeof stored.petAi?.autoReact === 'boolean'
            ? stored.petAi.autoReact
            : defaultPetAi.autoReact,
      },
      compactionThresholdPct:
        typeof stored.compactionThresholdPct === 'number' &&
        Number.isFinite(stored.compactionThresholdPct)
          ? Math.min(95, Math.max(30, stored.compactionThresholdPct))
          : defaults.compactionThresholdPct,
      maxContextTokens:
        typeof stored.maxContextTokens === 'number' && Number.isFinite(stored.maxContextTokens)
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
      ...(isContextBudgetMode(stored.contextBudgetMode)
        ? { contextBudgetMode: stored.contextBudgetMode }
        : {}),
      ...(typeof stored.strictSourceGrounding === 'boolean'
        ? { strictSourceGrounding: stored.strictSourceGrounding }
        : {}),
    };
  }

  getPublicSettings(): PublicSettings {
    const s = this.getSettings();
    const primaryMask = maskApiKey(s.primary.apiKey);
    const reasonerMask = maskApiKey(s.reasoner.apiKey);
    const visionMask = maskApiKey(s.vision.apiKey);
    const transcriptionCfg = s.transcription!;
    const transcriptionMask = maskApiKey(transcriptionCfg.apiKey);
    const remoteCfg = s.remoteAccess!;
    const remoteMask = maskApiKey(remoteCfg.accessToken);
    const tunnelCfg = s.tunnel!;
    const tunnelMask = maskApiKey(tunnelCfg.tunnelToken);
    const petAiCfg = s.petAi!;
    const petAiMask = maskApiKey(petAiCfg.apiKey);

    return {
      theme: s.theme,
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
        enabled: s.vision.enabled,
        provider: s.vision.provider,
        baseUrl: s.vision.baseUrl,
        model: s.vision.model,
        ...visionMask,
      },
      transcription: {
        enabled: transcriptionCfg.enabled,
        provider: transcriptionCfg.provider,
        baseUrl: transcriptionCfg.baseUrl,
        model: transcriptionCfg.model,
        ...transcriptionMask,
      },
      remoteAccess: {
        enabled: remoteCfg.enabled,
        publicUrl: remoteCfg.publicUrl,
        hasAccessToken: remoteMask.hasApiKey,
        accessTokenMasked: remoteMask.apiKeyMasked,
      },
      tunnel: {
        mode: tunnelCfg.mode,
        autoStart: tunnelCfg.autoStart,
        binaryPath: tunnelCfg.binaryPath,
        hasTunnelToken: tunnelMask.hasApiKey,
        tunnelTokenMasked: tunnelMask.apiKeyMasked,
        customDomain: tunnelCfg.customDomain,
      },
      petAi: {
        enabled: petAiCfg.enabled,
        usePrimaryApi: petAiCfg.usePrimaryApi,
        provider: petAiCfg.provider,
        baseUrl: petAiCfg.baseUrl,
        model: petAiCfg.model,
        ...petAiMask,
        personaPrompt: petAiCfg.personaPrompt,
        autoReact: petAiCfg.autoReact,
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
      ...(s.contextBudgetMode !== undefined ? { contextBudgetMode: s.contextBudgetMode } : {}),
      ...(s.strictSourceGrounding !== undefined
        ? { strictSourceGrounding: s.strictSourceGrounding }
        : {}),
    };
  }

  updateSettings(patch: Partial<AppSettings>): PublicSettings {
    this.ensureDirs();
    const current = this.getSettings();
    const prevStored = readJsonFile<StoredSettings>(this.settingsFile);
    const cleared = { ...(prevStored?._cleared || {}) };
    const typedPatch = patch as SettingsPatch;

    const mergeEndpoint = (
      existing: ModelEndpointConfig,
      prevStoredKey: string,
      incoming: EndpointPatch | undefined,
      slot: 'primary' | 'reasoner' | 'vision',
    ): ModelEndpointConfig => {
      if (!incoming) {
        return {
          ...existing,
          apiKey: prevStoredKey,
        };
      }
      const explicitlyCleared =
        incoming.clearApiKey === true ||
        incoming.apiKey === CLEAR_KEY_SENTINEL ||
        (incoming.apiKey as unknown) === null;

      let nextApiKey = prevStoredKey;
      if (explicitlyCleared) {
        nextApiKey = '';
        cleared[slot] = true;
      } else if (
        typeof incoming.apiKey === 'string' &&
        incoming.apiKey.trim().length > 0 &&
        !incoming.apiKey.includes('****')
      ) {
        nextApiKey = incoming.apiKey.trim();
        cleared[slot] = false;
      }

      return {
        provider: isProviderKind(incoming.provider) ? incoming.provider : existing.provider,
        apiKey: nextApiKey,
        baseUrl:
          typeof incoming.baseUrl === 'string'
            ? incoming.baseUrl.trim()
            : existing.baseUrl,
        model:
          typeof incoming.model === 'string' ? incoming.model.trim() : existing.model,
      };
    };

    const nextPrimary = mergeEndpoint(
      current.primary,
      prevStored?.primary?.apiKey?.trim() || '',
      typedPatch.primary,
      'primary',
    );
    const nextReasoner = mergeEndpoint(
      current.reasoner,
      prevStored?.reasoner?.apiKey?.trim() || '',
      typedPatch.reasoner,
      'reasoner',
    );
    const nextVisionBase = mergeEndpoint(
      current.vision,
      prevStored?.vision?.apiKey?.trim() || '',
      typedPatch.vision,
      'vision',
    );

    const curTranscription = current.transcription!;
    const prevTranscriptionKey = prevStored?.transcription?.apiKey?.trim() || '';
    const incTranscription = typedPatch.transcription;
    let nextTranscriptionKey = prevTranscriptionKey;
    if (incTranscription) {
      const clearT =
        incTranscription.clearApiKey === true ||
        incTranscription.apiKey === CLEAR_KEY_SENTINEL ||
        (incTranscription.apiKey as unknown) === null;
      if (clearT) {
        nextTranscriptionKey = '';
        cleared.transcription = true;
      } else if (
        typeof incTranscription.apiKey === 'string' &&
        incTranscription.apiKey.trim().length > 0 &&
        !incTranscription.apiKey.includes('****')
      ) {
        nextTranscriptionKey = incTranscription.apiKey.trim();
        cleared.transcription = false;
      }
    }
    const nextTranscription: TranscriptionConfig = {
      enabled:
        typeof incTranscription?.enabled === 'boolean'
          ? incTranscription.enabled
          : curTranscription.enabled,
      provider: isTranscriptionProvider(incTranscription?.provider)
        ? incTranscription.provider
        : curTranscription.provider,
      apiKey: nextTranscriptionKey,
      baseUrl:
        typeof incTranscription?.baseUrl === 'string'
          ? incTranscription.baseUrl.trim()
          : curTranscription.baseUrl,
      model:
        typeof incTranscription?.model === 'string'
          ? incTranscription.model.trim()
          : curTranscription.model,
    };

    const curRemote = current.remoteAccess!;
    const prevRemoteToken = prevStored?.remoteAccess?.accessToken?.trim() || '';
    const incRemote = typedPatch.remoteAccess;
    let nextRemoteToken = prevRemoteToken;
    if (incRemote) {
      const clearR =
        incRemote.clearAccessToken === true ||
        incRemote.accessToken === CLEAR_KEY_SENTINEL ||
        (incRemote.accessToken as unknown) === null;
      if (clearR) {
        nextRemoteToken = '';
        cleared.remoteAccess = true;
      } else if (
        typeof incRemote.accessToken === 'string' &&
        incRemote.accessToken.trim().length > 0 &&
        !incRemote.accessToken.includes('****')
      ) {
        nextRemoteToken = incRemote.accessToken.trim();
        cleared.remoteAccess = false;
      }
    }
    const nextRemoteAccess: RemoteAccessConfig = {
      enabled:
        typeof incRemote?.enabled === 'boolean' ? incRemote.enabled : curRemote.enabled,
      publicUrl:
        typeof incRemote?.publicUrl === 'string'
          ? incRemote.publicUrl.trim()
          : curRemote.publicUrl,
      accessToken: nextRemoteToken,
    };

    const curTunnel = current.tunnel!;
    const prevTunnelToken = prevStored?.tunnel?.tunnelToken?.trim() || '';
    const incTunnel = typedPatch.tunnel;
    let nextTunnelToken = prevTunnelToken;
    if (incTunnel) {
      const clearT =
        incTunnel.clearTunnelToken === true ||
        incTunnel.tunnelToken === CLEAR_KEY_SENTINEL ||
        (incTunnel.tunnelToken as unknown) === null;
      if (clearT) {
        nextTunnelToken = '';
        cleared.tunnel = true;
      } else if (
        typeof incTunnel.tunnelToken === 'string' &&
        incTunnel.tunnelToken.trim().length > 0 &&
        !incTunnel.tunnelToken.includes('****')
      ) {
        const extracted = extractCloudflareTunnelToken(incTunnel.tunnelToken);
        if (extracted.length > 0) {
          nextTunnelToken = extracted;
          cleared.tunnel = false;
        }
      }
    }
    const nextTunnel: CloudflareTunnelConfig = {
      mode: isCloudflareTunnelMode(incTunnel?.mode) ? incTunnel.mode : curTunnel.mode,
      autoStart:
        typeof incTunnel?.autoStart === 'boolean' ? incTunnel.autoStart : curTunnel.autoStart,
      binaryPath:
        typeof incTunnel?.binaryPath === 'string'
          ? normalizeTunnelBinaryPath(incTunnel.binaryPath)
          : curTunnel.binaryPath,
      tunnelToken: nextTunnelToken,
      customDomain:
        typeof incTunnel?.customDomain === 'string'
          ? normalizeTunnelCustomDomain(incTunnel.customDomain)
          : curTunnel.customDomain,
    };

    const curPetAi = current.petAi!;
    const prevPetAiKey = prevStored?.petAi?.apiKey?.trim() || '';
    const incPetAi = typedPatch.petAi;
    let nextPetAiKey = prevPetAiKey;
    if (incPetAi) {
      const clearP =
        incPetAi.clearApiKey === true ||
        incPetAi.apiKey === CLEAR_KEY_SENTINEL ||
        (incPetAi.apiKey as unknown) === null;
      if (clearP) {
        nextPetAiKey = '';
        cleared.petAi = true;
      } else if (
        typeof incPetAi.apiKey === 'string' &&
        incPetAi.apiKey.trim().length > 0 &&
        !incPetAi.apiKey.includes('****')
      ) {
        nextPetAiKey = incPetAi.apiKey.trim();
        cleared.petAi = false;
      }
    }
    const nextPetAi: PetAiConfig = {
      enabled:
        typeof incPetAi?.enabled === 'boolean' ? incPetAi.enabled : curPetAi.enabled,
      usePrimaryApi:
        typeof incPetAi?.usePrimaryApi === 'boolean'
          ? incPetAi.usePrimaryApi
          : curPetAi.usePrimaryApi,
      provider: isProviderKind(incPetAi?.provider) ? incPetAi.provider : curPetAi.provider,
      baseUrl:
        typeof incPetAi?.baseUrl === 'string' ? incPetAi.baseUrl.trim() : curPetAi.baseUrl,
      model: typeof incPetAi?.model === 'string' ? incPetAi.model.trim() : curPetAi.model,
      apiKey: nextPetAiKey,
      personaPrompt:
        typeof incPetAi?.personaPrompt === 'string'
          ? incPetAi.personaPrompt.trim().slice(0, 1200)
          : curPetAi.personaPrompt,
      autoReact:
        typeof incPetAi?.autoReact === 'boolean' ? incPetAi.autoReact : curPetAi.autoReact,
    };

    const nextStored: StoredSettings = {
      theme:
        typedPatch.theme === 'chalk-dark' || typedPatch.theme === 'sketch-light'
          ? typedPatch.theme
          : current.theme,
      primary: nextPrimary,
      reasoner: {
        ...nextReasoner,
        enabled:
          typeof typedPatch.reasoner?.enabled === 'boolean'
            ? typedPatch.reasoner.enabled
            : Boolean(current.reasoner.enabled),
      },
      vision: {
        ...nextVisionBase,
        enabled:
          typeof typedPatch.vision?.enabled === 'boolean'
            ? typedPatch.vision.enabled
            : current.vision.enabled,
      },
      transcription: nextTranscription,
      remoteAccess: nextRemoteAccess,
      tunnel: nextTunnel,
      petAi: nextPetAi,
      compactionThresholdPct:
        typeof typedPatch.compactionThresholdPct === 'number' &&
        Number.isFinite(typedPatch.compactionThresholdPct)
          ? Math.min(95, Math.max(30, typedPatch.compactionThresholdPct))
          : current.compactionThresholdPct,
      maxContextTokens:
        typeof typedPatch.maxContextTokens === 'number' &&
        Number.isFinite(typedPatch.maxContextTokens)
          ? Math.min(
              MAX_CONTEXT_TOKENS_CAP,
              Math.max(4000, Math.round(typedPatch.maxContextTokens)),
            )
          : current.maxContextTokens,
      permissionGateEnabled:
        typeof typedPatch.permissionGateEnabled === 'boolean'
          ? typedPatch.permissionGateEnabled
          : current.permissionGateEnabled,
      ...(typeof typedPatch.primaryModelContextLimit === 'number' &&
      Number.isFinite(typedPatch.primaryModelContextLimit) &&
      typedPatch.primaryModelContextLimit > 0
        ? {
            primaryModelContextLimit: Math.min(
              MAX_CONTEXT_TOKENS_CAP,
              Math.max(4000, Math.round(typedPatch.primaryModelContextLimit)),
            ),
          }
        : current.primaryModelContextLimit !== undefined
          ? { primaryModelContextLimit: current.primaryModelContextLimit }
          : {}),
      ...(typeof typedPatch.primarySupportsVision === 'boolean'
        ? { primarySupportsVision: typedPatch.primarySupportsVision }
        : current.primarySupportsVision !== undefined
          ? { primarySupportsVision: current.primarySupportsVision }
          : {}),
      ...(isContextBudgetMode(typedPatch.contextBudgetMode)
        ? { contextBudgetMode: typedPatch.contextBudgetMode }
        : current.contextBudgetMode !== undefined
          ? { contextBudgetMode: current.contextBudgetMode }
          : {}),
      ...(typeof typedPatch.strictSourceGrounding === 'boolean'
        ? { strictSourceGrounding: typedPatch.strictSourceGrounding }
        : current.strictSourceGrounding !== undefined
          ? { strictSourceGrounding: current.strictSourceGrounding }
          : {}),
      _cleared: cleared,
    };

    writeJsonFile(this.settingsFile, nextStored);
    return this.getPublicSettings();
  }
}

export function createVaultStore(dirOrOptions?: string | VaultStoreOptions): VaultStore {
  return new VaultStore(dirOrOptions);
}

let defaultVaultStoreInstance: VaultStore | null = null;

export function getDefaultVaultStore(): VaultStore {
  if (!defaultVaultStoreInstance) {
    defaultVaultStoreInstance = createVaultStore();
  }
  return defaultVaultStoreInstance;
}

/**
 * Lazily instantiated default VaultStore singleton so importing `store.ts` or `index.ts`
 * (e.g. from Electron `startServer({ vaultDir })`) never constructs a throwaway store on import.
 */
export const vaultStore: VaultStore = new Proxy({} as VaultStore, {
  get(_target, prop) {
    const inst = getDefaultVaultStore();
    const val = Reflect.get(inst, prop, inst);
    return typeof val === 'function' ? val.bind(inst) : val;
  },
  getPrototypeOf() {
    return VaultStore.prototype;
  },
});
