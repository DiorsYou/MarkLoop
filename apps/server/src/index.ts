import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { serve } from '@hono/node-server';
import { generateText } from 'ai';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  PROVIDER_DEFAULT_BASE_URLS,
  type AccentToken,
  type AgentChatRequest,
  type AppLocale,
  type AppSettings,
  type BentoSpan,
  type CardRenderKind,
  type CodeSandboxRunRequest,
  type CustomToolDefinition,
  type CustomToolRunResult,
  type ExtractCardsRequest,
  type ForgePluginRequest,
  type InkStroke,
  type KnowledgeCard,
  type McpServerConfig,
  type NetworkInfoResponse,
  type OSCommandRequest,
  type PetChatResponse,
  type PluginIconKind,
  type StickyNote,
  type SyncFilterOptions,
  type SyncPushRequest,
  type UIPreferences,
} from '@learning-os/shared';
import { createVaultStore, getDefaultVaultStore, type VaultStore } from './vault/store.js';
import {
  fetchAvailableModels,
  resolveLanguageModel,
  testEndpointConnection,
  type ModelRole,
} from './llm/router.js';
import {
  extractCardsFromReferencesWithHarness,
  forgePluginWithHarness,
  resolveAgentChatScopeId,
  runAgentLoop,
  runOSHarnessLoop,
  summarizeTranscriptChunks,
} from './harness/agent-loop.js';
import { batchJobManager } from './harness/batch-jobs.js';
import {
  cleanupStaleSandboxRuns,
  runCodeSandbox,
  validateSandboxFiles,
} from './harness/code-sandbox.js';
import {
  executeCustomTool,
  pendingProposalStore,
} from './harness/custom-tools.js';
import {
  buildDiagnosticsBundle,
  recentTraceBuffer,
  redactSensitiveText,
} from './harness/diagnostics.js';
import { libraryIndex } from './harness/library-index.js';
import {
  defaultMcpClientManager,
  type McpClientManager,
} from './harness/mcp-client.js';
import { compactCardChatHistory } from './harness/context-engine.js';
import { transcribeMedia } from './harness/media-transcriber.js';
import { defaultSkillRegistry } from './harness/skills.js';
import { ingestWebSource } from './harness/web-ingestor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadWorkspaceEnv(): void {
  const candidates = [
    path.resolve(__dirname, '../../../.env.local'),
    path.resolve(__dirname, '../../../.env'),
    path.resolve(__dirname, '../../.env.local'),
    path.resolve(__dirname, '../../.env'),
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  }
}

loadWorkspaceEnv();

function isPrivateLanIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  const match = /^172\.(\d+)\./.exec(ip);
  if (match) {
    const second = Number(match[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function isTailscaleIpv4(ip: string): boolean {
  const match = /^100\.(\d+)\.\d+\.\d+$/.exec(ip);
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 64 && second <= 127;
}

export interface ClassifiedNetworkIps {
  lanIps: string[];
  tailscaleIps: string[];
}

export function classifyNetworkInterfaces(
  nets: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): ClassifiedNetworkIps {
  const preferredLan: string[] = [];
  const otherPhysical: string[] = [];
  const virtualBridges: string[] = [];
  const tailscaleIps: string[] = [];

  for (const [ifaceName, entries] of Object.entries(nets)) {
    if (!entries) continue;
    const lowerName = ifaceName.toLowerCase();
    const isTailscaleIface = /tailscale/i.test(lowerName);
    const isTunnelIface = /^(utun\d*|tun\d*|wg\d*)|wireguard|wintun/i.test(lowerName);
    const isVirtualBridge =
      /vethernet|wsl|docker|vmware|virtualbox|vboxnet|hyper-v|loopback|^br-|^veth/.test(lowerName);

    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue; // APIPA link-local

      if (isTailscaleIface || (isTunnelIface && isTailscaleIpv4(info.address))) {
        tailscaleIps.push(info.address);
      } else if (isPrivateLanIpv4(info.address) && !isVirtualBridge) {
        preferredLan.push(info.address);
      } else if (!isVirtualBridge) {
        otherPhysical.push(info.address);
      } else {
        virtualBridges.push(info.address);
      }
    }
  }

  const lanIps =
    preferredLan.length > 0
      ? Array.from(new Set([...preferredLan, ...otherPhysical]))
      : otherPhysical.length > 0
        ? Array.from(new Set(otherPhysical))
        : Array.from(new Set(virtualBridges));

  return {
    lanIps,
    tailscaleIps: Array.from(new Set(tailscaleIps)),
  };
}

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function isServeWebFlagEnabled(): boolean {
  const raw = (process.env.SERVE_WEB || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export function resolveWebDistDir(explicitDir?: string | null): string | null {
  if (explicitDir === null) return null;

  const explicit = (explicitDir ?? process.env.WEB_DIST_DIR ?? '').trim();
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (fs.existsSync(path.join(resolved, 'index.html'))) {
      return resolved;
    }
    return null;
  }

  if (!isServeWebFlagEnabled()) {
    return null;
  }

  const candidates = [
    path.resolve(__dirname, 'web'),
    path.resolve(__dirname, '../../web/dist'),
    path.resolve(__dirname, '../../../apps/web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return null;
}

function isPathWithinRoot(targetPath: string, rootDir: string): boolean {
  const rel = path.relative(rootDir, targetPath);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

const IMAGE_PREVIEW_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const MAX_IMAGE_PREVIEW_BYTES = Math.floor(1.5 * 1024 * 1024);

const RAW_MEDIA_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const SAFE_ANNOTATION_KEY_RE = /^[a-zA-Z0-9._:-]{1,160}$/;

function isValidAnnotationKey(targetKey: string): boolean {
  if (!targetKey || !SAFE_ANNOTATION_KEY_RE.test(targetKey)) return false;
  if (targetKey.startsWith('.') || targetKey.includes('..')) return false;
  return true;
}

function isQueryTokenMediaPath(reqPath: string): boolean {
  return (
    /^\/api\/plugins\/[^/]+\/references\/(?:raw|[^/]+\/preview)$/.test(reqPath) ||
    /^\/api\/plugins\/[^/]+\/cards\/[^/]+\/frames\/[^/]+$/.test(reqPath)
  );
}

function parseSyncFilterOptions(c: Context): SyncFilterOptions | undefined {
  const rawPluginIds = c.req.query('pluginIds');
  const rawStrip = c.req.query('stripVideoFrames');
  const opts: SyncFilterOptions = {};
  if (rawPluginIds !== undefined && rawPluginIds.trim() !== '') {
    const ids = rawPluginIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length > 0) {
      opts.pluginIds = ids;
    }
  }
  if (rawStrip !== undefined) {
    const lower = rawStrip.trim().toLowerCase();
    if (lower === '1' || lower === 'true') {
      opts.stripVideoFrames = true;
    }
  }
  return opts.pluginIds || opts.stripVideoFrames ? opts : undefined;
}

function parseSingleByteRange(
  rangeHeader: string,
  fileSize: number,
): { ok: true; start: number; end: number } | { ok: false } {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || fileSize <= 0) return { ok: false };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { ok: false };

  let start: number;
  let end: number;

  if (!rawStart) {
    // Suffix byte range: bytes=-500 (last 500 bytes)
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return { ok: false };
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : fileSize - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return { ok: false };
    if (start < 0 || start >= fileSize || end < start) return { ok: false };
    end = Math.min(end, fileSize - 1);
  }

  return { ok: true, start, end };
}

function constantTimeTokenEquals(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function isDirectLocalLoopback(c: Context): boolean {
  // Any request arriving via Cloudflare Tunnel or a reverse proxy is treated as remote
  if (c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')) {
    return false;
  }
  const envObj = c.env as
    | { incoming?: { socket?: { remoteAddress?: string } } }
    | undefined;
  const remoteAddr = envObj?.incoming?.socket?.remoteAddress;
  if (remoteAddr) {
    const clean = remoteAddr.trim().toLowerCase();
    return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
  }
  // Direct in-memory Hono tests without socket/forwarded headers default to local loopback
  return true;
}

function extractRequestAuthToken(c: Context): string {
  const custom = c.req.header('x-markloop-token')?.trim();
  if (custom) return custom;
  const auth = c.req.header('authorization')?.trim() || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  return bearer ? bearer[1].trim() : '';
}

export async function getNetworkInfo(
  port = Number(process.env.PORT || 3456),
  webPort?: number,
  servingWeb?: boolean,
  remoteOpts?: { publicUrl?: string | null; remoteAuthEnabled?: boolean },
): Promise<NetworkInfoResponse> {
  const { lanIps, tailscaleIps } = classifyNetworkInterfaces(os.networkInterfaces());
  const isHostingWebDirectly =
    servingWeb ?? Boolean(resolveWebDistDir() || isServeWebFlagEnabled());
  const effectiveWebPort =
    webPort ?? (isHostingWebDirectly ? port : Number(process.env.WEB_PORT || 5173));
  const lanUrls = lanIps.map((ip) => `http://${ip}:${effectiveWebPort}`);
  const tailscaleUrls = tailscaleIps.map((ip) => `http://${ip}:${effectiveWebPort}`);

  const cleanPublicUrl = remoteOpts?.publicUrl?.trim()
    ? remoteOpts.publicUrl.trim().replace(/\/+$/, '')
    : null;
  const qrTarget = cleanPublicUrl || lanUrls[0] || tailscaleUrls[0] || null;

  let qrSvg: string | null = null;
  if (qrTarget) {
    try {
      qrSvg = await QRCode.toString(qrTarget, {
        type: 'svg',
        margin: 1,
        color: {
          dark: '#1E1D1B',
          light: '#FAF6EC',
        },
      });
    } catch {
      qrSvg = null;
    }
  }

  return {
    port,
    webPort: effectiveWebPort,
    lanUrls,
    tailscaleUrls,
    publicUrl: cleanPublicUrl,
    remoteAuthEnabled: Boolean(remoteOpts?.remoteAuthEnabled),
    qrSvg,
  };
}

const inkToolEnum = z.enum([
  'pencil',
  'pen',
  'highlighter',
  'line',
  'arrow',
  'rect',
  'ellipse',
]);

const inkContextSchema = z.object({
  strokeCount: z.number().int().min(0),
  toolsUsed: z.array(inkToolEnum),
  colorsUsed: z.array(z.string().max(40)),
  circledExcerpts: z
    .array(
      z.object({
        text: z.string().max(1000),
        tools: z.array(inkToolEnum),
        colors: z.array(z.string().max(40)),
        bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      }),
    )
    .max(40),
  updatedAt: z.string().max(64),
});

const tutorStyleEnum = z.enum([
  'default',
  'neon-cat',
  'blue-whale',
  'amber-senior',
  'strict-interviewer',
  'eli5',
]);

const agentChatSchema = z.object({
  pluginId: z.string().min(1),
  cardId: z.string().min(1),
  chatScopeId: z.string().min(1).max(160).optional(),
  message: z.string().min(1),
  mode: z.enum(['explain', 'socratic', 'quiz', 'reasoner']).default('explain'),
  compareCardId: z.string().optional(),
  widgetTelemetry: z.record(z.unknown()).optional(),
  frameDataUrl: z.string().optional(),
  videoTimestampSec: z.number().min(0).optional(),
  skillCommand: z.string().optional(),
  mentionedRefNames: z.array(z.string().min(1)).optional(),
  mentionedStickyIds: z.array(z.string().min(1)).optional(),
  interruptedPreviousText: z.string().optional(),
  enabledRefNames: z.array(z.string()).optional(),
  strictGrounding: z.boolean().optional(),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  tutorStyle: tutorStyleEnum.optional(),
  locale: z.enum(['zh-CN', 'en']).optional(),
  inkContext: inkContextSchema.optional(),
});

const osCommandSchema = z.object({
  message: z.string().min(1),
  mode: z.enum(['auto', 'reasoner']).optional().default('auto'),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  tutorStyle: tutorStyleEnum.optional(),
  locale: z.enum(['zh-CN', 'en']).optional(),
  stickyId: z.string().min(1).optional(),
  pluginId: z.string().min(1).optional(),
  cardId: z.string().min(1).optional(),
  skillCommand: z.string().min(1).optional(),
  localPaths: z.array(z.string().min(1)).optional(),
  interruptedPreviousText: z.string().optional(),
});

const forgePluginSchema = z
  .object({
    topic: z.string().optional().default(''),
    goal: z.string().optional(),
    dailyMinutes: z.number().int().min(5).max(240).optional(),
    icon: z.enum(['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark']).optional(),
    localPaths: z.array(z.string().min(1)).optional(),
    uploadedFiles: z
      .array(
        z.object({
          name: z.string().min(1),
          contentBase64: z.string().optional(),
          contentText: z.string().optional(),
        }),
      )
      .optional(),
    webUrls: z
      .array(
        z.object({
          url: z.string().min(1),
          kind: z.enum(['auto', 'webpage', 'llms-txt', 'github']).optional(),
        }),
      )
      .optional(),
    mode: z.enum(['ai-extract', 'blank']).optional().default('ai-extract'),
    locale: z.enum(['zh-CN', 'en']).optional(),
  })
  .refine(
    (data) =>
      data.topic.trim().length > 0 ||
      (data.localPaths && data.localPaths.length > 0) ||
      (data.uploadedFiles && data.uploadedFiles.length > 0) ||
      (data.webUrls && data.webUrls.length > 0),
    {
      message: 'Please provide a topic or attach at least one reference file, local path, or web URL.',
    },
  );

const extractCardsSchema = z.object({
  refNames: z.array(z.string().min(1)).optional(),
  localPaths: z.array(z.string().min(1)).optional(),
  focusPrompt: z.string().optional(),
  maxCards: z.number().int().min(1).max(5).optional(),
});

const chunkNotesSchema = z.object({
  pluginId: z.string().min(1),
  cardId: z.string().min(1),
  transcriptText: z.string().min(1),
  chunkMinutes: z.number().min(5).max(20).optional(),
});

const petChatSchema = z.object({
  message: z.string().max(1000).optional(),
  trigger: z.enum(['chat', 'poke', 'study_event']).optional().default('chat'),
  locale: z.enum(['zh-CN', 'en']).optional(),
  context: z
    .object({
      pluginName: z.string().max(160).optional(),
      cardTitle: z.string().max(200).optional(),
      cardSnippet: z.string().max(600).optional(),
      mood: z.string().max(64).optional(),
      eventNote: z.string().max(300).optional(),
    })
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(600),
      }),
    )
    .max(20)
    .optional(),
});

const sandboxRunSchema = z.object({
  language: z.enum(['python', 'javascript', 'typescript', 'cpp', 'c']),
  files: z.record(z.string(), z.string()),
  entry: z.string().max(160).optional(),
  stdin: z.string().max(64 * 1024).optional(),
  timeoutMs: z.number().int().min(1000).max(10_000).optional(),
});

const customToolRunSchema = z.object({
  args: z.record(z.unknown()).optional(),
});

function buildOfflinePetReply(
  locale: AppLocale,
  trigger: 'chat' | 'poke' | 'study_event',
  reason: 'disabled' | 'unconfigured' | 'error',
): string {
  if (locale === 'en') {
    if (reason === 'unconfigured') {
      return 'AI companion is on, but the API endpoint needs a base URL, model, and API key first. Staying in offline companion mode for now!';
    }
    if (reason === 'error') {
      return 'Oops, my cloud brain blinked for a second — still right here cheering you on!';
    }
    if (trigger === 'study_event') {
      return 'Awesome milestone! Every focused step compounds — keep going!';
    }
    if (trigger === 'poke') {
      return 'Right here on your desk! Enable AI Companion Chat in Settings whenever you want to chat.';
    }
    return 'AI companion chat is currently off (0 token usage). Turn it on in Settings anytime to chat!';
  }

  if (reason === 'unconfigured') {
    return 'AI 桌宠已开启，但当前 API 尚未配置完整（需填写地址、模型与密钥），先用离线陪伴模式陪你学习～';
  }
  if (reason === 'error') {
    return '哎呀刚才云端信号晃了一下，我还在桌边陪着你，稍后再试一次吧～';
  }
  if (trigger === 'study_event') {
    return '太棒啦！每完成一个小目标都在稳步积累，继续保持这个好节奏～';
  }
  if (trigger === 'poke') {
    return '我在桌面陪着你呢！随时去「设置 → 学习桌宠」开启 AI 灵动对话就能跟我聊天啦～';
  }
  return 'AI 灵动对话当前未开启（不消耗任何额度）。去「设置 → 学习桌宠」打开后就能随时和我聊天啦～';
}

function formatPetContextBlock(
  ctx: z.infer<typeof petChatSchema>['context'],
  locale: AppLocale,
): string {
  if (!ctx) return '';
  const parts: string[] = [];
  if (ctx.pluginName?.trim()) {
    parts.push(
      locale === 'en' ? `Library: ${ctx.pluginName.trim()}` : `知识库：${ctx.pluginName.trim()}`,
    );
  }
  if (ctx.cardTitle?.trim()) {
    parts.push(
      locale === 'en' ? `Card: ${ctx.cardTitle.trim()}` : `当前卡片：${ctx.cardTitle.trim()}`,
    );
  }
  if (ctx.cardSnippet?.trim()) {
    parts.push(
      locale === 'en'
        ? `Excerpt: ${ctx.cardSnippet.trim()}`
        : `内容摘录：${ctx.cardSnippet.trim()}`,
    );
  }
  if (ctx.eventNote?.trim()) {
    parts.push(
      locale === 'en'
        ? `Recent event: ${ctx.eventNote.trim()}`
        : `刚刚动态：${ctx.eventNote.trim()}`,
    );
  }
  if (ctx.mood?.trim()) {
    parts.push(locale === 'en' ? `Mood: ${ctx.mood.trim()}` : `当前情绪：${ctx.mood.trim()}`);
  }
  const combined = parts.join('\n').trim();
  return combined.length > 400 ? `${combined.slice(0, 397)}...` : combined;
}

const inkStrokeSchema = z.object({
  id: z.string().min(1).max(120),
  tool: inkToolEnum,
  color: z.string().min(1).max(40),
  width: z.number().positive().max(100),
  opacity: z.number().min(0).max(1),
  anchor: z.object({
    kind: z.enum(['card', 'block', 'page', 'frame']),
    targetId: z.string().max(160).optional(),
    refWidth: z.number().positive().finite().optional(),
  }),
  points: z
    .array(z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]))
    .min(1)
    .max(20_000),
  createdAt: z.string().min(1).max(64),
});

const cardRenderKindEnum = z.enum([
  'markdown',
  'interactive-html',
  'video-companion',
  'pdf-reader',
  'quiz',
]);

const pdfMetaSchema = z.object({
  sourceRefName: z.string().min(1).max(260),
  totalPages: z.number().int().min(1).max(100_000).optional(),
  lastPage: z.number().int().min(1).max(100_000).optional(),
});

const cardOriginChatSchema = z.object({
  scopeId: z.string().min(1).max(160),
  sessionId: z.string().min(1).max(160).optional(),
  label: z.string().max(120).optional(),
});

const createCardBodySchema = z
  .object({
    id: z.string().min(1).optional(),
    title: z.string().min(1),
    tag: z.string().optional(),
    bentoSpan: z.enum(['wide', 'tall', 'square', 'feature']).optional(),
    accent: z.enum(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']).optional(),
    estimatedMinutes: z.number().int().min(1).max(600).optional(),
    summary: z.string().optional(),
    renderKind: cardRenderKindEnum.optional(),
    content: z.string().optional(),
    pinned: z.boolean().optional(),
    highlights: z.array(z.any()).optional(),
    videoMeta: z.any().optional(),
    pdfMeta: pdfMetaSchema.optional(),
    originChat: cardOriginChatSchema.optional(),
  })
  .passthrough();

const patchCardBodySchema = z
  .object({
    renderKind: cardRenderKindEnum.optional(),
    pdfMeta: pdfMetaSchema.optional(),
    originChat: cardOriginChatSchema.optional(),
    deletedAt: z.string().max(64).nullable().optional(),
  })
  .passthrough();

const saveAnnotationSchema = z.object({
  strokes: z.array(inkStrokeSchema).max(2000),
});

const syncEntityKindEnum = z.enum([
  'plugin',
  'card',
  'plan',
  'sticky',
  'chat',
  'annotation',
]);

const syncAnnotationDocSchema = z.object({
  targetKey: z
    .string()
    .min(1)
    .max(160)
    .refine(isValidAnnotationKey, 'Invalid annotation targetKey'),
  strokes: z.array(inkStrokeSchema).max(2000),
  updatedAt: z.string(),
});

const syncPluginManifestSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(200),
    shortName: z.string().max(64).optional(),
    tagline: z.string().max(400).optional(),
    icon: z.enum(['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark']).optional(),
    accent: z.enum(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']).optional(),
    tutorPersona: z.string().max(2000).optional(),
    systemPrompt: z.string().max(12000).optional(),
    createdAt: z.string().max(64).optional(),
    updatedAt: z.string().max(64).optional(),
  })
  .passthrough();

const syncPushSchema = z.object({
  clientId: z.string().max(120).optional(),
  baseRev: z.number().int().min(0).optional(),
  plugins: z.array(syncPluginManifestSchema).max(200).optional(),
  cards: z.array(z.record(z.unknown())).max(1000).optional(),
  plans: z.array(z.record(z.unknown())).max(1000).optional(),
  stickies: z.array(z.record(z.unknown())).max(1000).optional(),
  chatsByCard: z.record(z.array(z.record(z.unknown())).max(2000)).optional(),
  annotations: z.array(syncAnnotationDocSchema).max(500).optional(),
  deletions: z
    .array(
      z.object({
        kind: syncEntityKindEnum,
        id: z.string().min(1).max(200),
        pluginId: z.string().min(1).max(120).optional(),
        deletedAt: z.string().min(1).max(64),
      }),
    )
    .max(1000)
    .optional(),
});

export interface CreateAppOptions {
  webDistDir?: string | null;
  port?: number;
  mcpManager?: McpClientManager;
}

export function createApp(store: VaultStore, options: CreateAppOptions = {}): Hono {
  const app = new Hono();
  const webDistDir = resolveWebDistDir(options.webDistDir);
  const mcpManager = options.mcpManager ?? defaultMcpClientManager;

  app.use(
    '*',
    cors({
      origin: (origin) => origin || '*',
      allowMethods: ['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS'],
      allowHeaders: [
        'Content-Type',
        'Authorization',
        'X-MarkLoop-Token',
        'Range',
        'Accept',
        'Cache-Control',
      ],
      exposeHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges'],
      maxAge: 86400,
    }),
  );

  // Cloudflare Tunnel / Remote Access Token Auth Middleware
  // Local loopback passes freely; remote/proxied `/api/*` requests require Bearer or X-MarkLoop-Token
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }
    const reqPath = c.req.path;
    if (reqPath === '/api/health' || reqPath === '/api/auth/verify') {
      return next();
    }

    const remote = store.getSettings().remoteAccess;
    if (!remote?.enabled || !remote.accessToken?.trim()) {
      return next();
    }

    if (isDirectLocalLoopback(c)) {
      return next();
    }

    const queryToken =
      c.req.method === 'GET' && isQueryTokenMediaPath(reqPath)
        ? c.req.query('token')?.trim() || ''
        : '';
    const provided = extractRequestAuthToken(c) || queryToken;
    if (!provided || !constantTimeTokenEquals(provided, remote.accessToken.trim())) {
      return c.json({ error: '需要远程访问口令', authRequired: true }, 401);
    }

    return next();
  });

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    try {
      store.recordDiagnosticError({
        source: 'backend',
        message: redactSensitiveText(message),
        ...(err instanceof Error && err.stack
          ? { stack: redactSensitiveText(err.stack).slice(0, 2000) }
          : {}),
      });
    } catch {
      // Never throw inside error handler
    }
    return c.json({ error: message }, 500);
  });

  // Health & Remote Auth Verification
  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      status: 'ok',
      service: 'learning-os-server',
      servingWeb: Boolean(webDistDir),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/verify', async (c) => {
    const remote = store.getSettings().remoteAccess;
    const remoteAuthEnabled = Boolean(remote?.enabled && remote.accessToken?.trim());
    if (!remoteAuthEnabled) {
      return c.json({ ok: true, remoteAuthEnabled: false });
    }
    let bodyToken = '';
    try {
      const body = (await c.req.json()) as { token?: string };
      bodyToken = body.token?.trim() || '';
    } catch {
      // Allow token via header too
    }
    const provided = bodyToken || extractRequestAuthToken(c);
    if (!provided || !constantTimeTokenEquals(provided, remote!.accessToken.trim())) {
      return c.json({ ok: false, error: '访问口令不正确', authRequired: true }, 401);
    }
    return c.json({ ok: true, remoteAuthEnabled: true });
  });

  app.post('/api/settings/remote-token/generate', (c) => {
    const token = store.generateRemoteAccessToken();
    const publicSettings = store.getPublicSettings();
    return c.json({ ok: true, token, settings: publicSettings });
  });

  // Optional one-click generic demo workspace seeding (for fresh empty vaults)
  app.post('/api/vault/seed-demo', async (c) => {
    let locale: AppLocale | undefined;
    try {
      const body = (await c.req.json()) as { locale?: unknown };
      if (body?.locale === 'en' || body?.locale === 'zh-CN') {
        locale = body.locale;
      }
    } catch {
      // Allow empty body (defaults to 'zh-CN')
    }
    store.seedDemoWorkspace(locale);
    return c.json({
      ok: true,
      locale: locale ?? 'zh-CN',
      plugins: store.listPlugins(),
      plans: store.listPlans(),
      stickies: store.listStickies(),
    });
  });

  app.get('/api/network', async (c) => {
    const port = options.port ?? Number(process.env.PORT || 3456);
    const remote = store.getSettings().remoteAccess;
    const remoteAuthEnabled = Boolean(remote?.enabled && remote.accessToken?.trim());
    const publicUrl =
      remote?.enabled && remote.publicUrl?.trim() ? remote.publicUrl.trim() : null;
    const info = await getNetworkInfo(port, undefined, Boolean(webDistDir || isServeWebFlagEnabled()), {
      publicUrl,
      remoteAuthEnabled,
    });
    return c.json(info);
  });

  // Plugins
  app.get('/api/plugins', (c) => {
    return c.json(store.listPlugins());
  });

  app.post('/api/plugins', async (c) => {
    const body = (await c.req.json()) as Partial<{
      id?: string;
      name: string;
      shortName: string;
      tagline: string;
      icon: PluginIconKind;
      accent: AccentToken;
      tutorPersona: string;
      systemPrompt: string;
    }>;

    if (!body.name?.trim()) {
      return c.json({ error: 'name is required' }, 400);
    }

    const created = store.createPlugin({
      ...(body.id ? { id: body.id } : {}),
      name: body.name.trim(),
      shortName: body.shortName?.trim() || body.name.trim().slice(0, 6),
      tagline: body.tagline?.trim() || `${body.name.trim()} 学习工作台`,
      icon: body.icon ?? 'spark',
      accent: body.accent ?? 'sky',
      tutorPersona: body.tutorPersona?.trim() || `${body.name.trim()} 专属导师`,
      systemPrompt: body.systemPrompt?.trim() || `你是 ${body.name.trim()} 学科的精讲与启发导师。`,
    });

    return c.json(created, 201);
  });

  app.get('/api/plugins/:pluginId', (c) => {
    const plugin = store.getPlugin(c.req.param('pluginId'));
    if (!plugin) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    return c.json(plugin);
  });

  app.get('/api/plugins/:pluginId/chat-sessions', (c) => {
    const result = store.listPluginChatSessions(c.req.param('pluginId'));
    if (!result) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    return c.json(result);
  });

  // Cards
  app.post('/api/plugins/:pluginId/cards', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = createCardBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid card payload', issues: parsed.error.issues }, 400);
    }
    const body = parsed.data as Partial<KnowledgeCard>;
    if (!body.title?.trim()) {
      return c.json({ error: 'title is required' }, 400);
    }

    const card = store.createCard(pluginId, {
      ...(body.id ? { id: body.id } : {}),
      title: body.title.trim(),
      tag: body.tag?.trim() || '精读笔记',
      bentoSpan: (body.bentoSpan ?? 'square') as BentoSpan,
      accent: (body.accent ?? 'paper') as AccentToken,
      estimatedMinutes: body.estimatedMinutes ?? 5,
      summary: body.summary?.trim() || body.title.trim(),
      renderKind: (body.renderKind ?? 'markdown') as CardRenderKind,
      content: body.content ?? '',
      ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {}),
      ...(body.highlights ? { highlights: body.highlights } : {}),
      ...(body.videoMeta ? { videoMeta: body.videoMeta } : {}),
      ...(body.pdfMeta ? { pdfMeta: body.pdfMeta } : {}),
      ...(body.originChat ? { originChat: body.originChat } : {}),
    });

    return c.json(card, 201);
  });

  app.post('/api/plugins/:pluginId/cards/reorder', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    const body = (await c.req.json()) as {
      orderedCardIds?: string[];
      orderedIds?: string[];
      cardIds?: string[];
    };
    const ids = body.orderedCardIds ?? body.orderedIds ?? body.cardIds;
    if (!Array.isArray(ids)) {
      return c.json({ error: 'orderedCardIds array is required' }, 400);
    }
    const reordered = store.reorderCards(pluginId, ids);
    return c.json(reordered);
  });

  app.patch('/api/plugins/:pluginId/cards/:cardId', async (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    let rawPatch: unknown;
    try {
      rawPatch = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsedPatch = patchCardBodySchema.safeParse(rawPatch);
    if (!parsedPatch.success) {
      return c.json({ error: 'Invalid card patch payload', issues: parsedPatch.error.issues }, 400);
    }
    const patch = parsedPatch.data as Partial<KnowledgeCard>;
    const updated = store.updateCard(pluginId, cardId, patch);
    if (!updated) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json(updated);
  });

  app.get('/api/plugins/:pluginId/trash', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    return c.json({ cards: store.listTrashedCards(pluginId) });
  });

  app.delete('/api/plugins/:pluginId/trash', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    const purged = store.emptyTrash(pluginId);
    return c.json({ ok: true, purged });
  });

  app.post('/api/plugins/:pluginId/cards/:cardId/trash', (c) => {
    const card = store.trashCard(c.req.param('pluginId'), c.req.param('cardId'));
    if (!card) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json({ card });
  });

  app.post('/api/plugins/:pluginId/cards/:cardId/restore', (c) => {
    const card = store.restoreCard(c.req.param('pluginId'), c.req.param('cardId'));
    if (!card) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json({ card });
  });

  app.delete('/api/plugins/:pluginId/cards/:cardId', (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    const rawPermanent = (c.req.query('permanent') || '').trim().toLowerCase();
    const isPermanent = rawPermanent === '1' || rawPermanent === 'true';

    if (isPermanent) {
      const ok = store.permanentlyDeleteCard(pluginId, cardId);
      if (!ok) {
        return c.json({ error: 'Card not found' }, 404);
      }
      return c.json({ ok: true, permanent: true });
    }

    const card = store.trashCard(pluginId, cardId);
    if (!card) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json({ ok: true, trashed: true, card });
  });

  app.post('/api/plugins/:pluginId/cards/:cardId/review', async (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    const body = (await c.req.json()) as { rating?: number };
    const rating = body.rating;
    if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) {
      return c.json({ error: 'rating must be 1 | 2 | 3 | 4' }, 400);
    }
    const updated = store.reviewCard(pluginId, cardId, rating);
    if (!updated) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json(updated);
  });

  // Card Revision History & 1-Click Rollback
  app.get('/api/plugins/:pluginId/cards/:cardId/revisions', (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    if (!store.getCard(pluginId, cardId)) {
      return c.json({ error: 'Card not found' }, 404);
    }
    return c.json({ revisions: store.listCardRevisions(pluginId, cardId) });
  });

  app.post('/api/plugins/:pluginId/cards/:cardId/revisions/:revisionId/rollback', (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    const revisionId = c.req.param('revisionId');
    const card = store.rollbackCardRevision(pluginId, cardId, revisionId);
    if (!card) {
      return c.json({ error: 'Card or revision not found' }, 404);
    }
    return c.json({
      ok: true,
      card,
      revisions: store.listCardRevisions(pluginId, cardId),
    });
  });

  // Reference Files (Uploaded + Zero-Copy Local Linked Files & Directories)
  app.get('/api/plugins/:pluginId/references', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    return c.json({
      files: store.listReferences(pluginId),
      links: store.listLinkedReferences(pluginId),
    });
  });

  app.post('/api/plugins/:pluginId/references/link', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }

    let body: { localPath?: string };
    try {
      body = (await c.req.json()) as { localPath?: string };
    } catch {
      return c.json({ error: 'Invalid JSON body; localPath is required' }, 400);
    }

    const localPath = body.localPath?.trim();
    if (!localPath) {
      return c.json({ error: 'localPath is required' }, 400);
    }

    try {
      const link = store.addLinkedReference(pluginId, localPath);
      return c.json(
        {
          link,
          files: store.listReferences(pluginId),
          links: store.listLinkedReferences(pluginId),
        },
        201,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to link local path';
      return c.json({ error: message }, 400);
    }
  });

  app.delete('/api/plugins/:pluginId/references/link/:linkId', (c) => {
    const pluginId = c.req.param('pluginId');
    const linkId = c.req.param('linkId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }

    const removed = store.removeLinkedReference(pluginId, linkId);
    if (!removed) {
      return c.json({ error: 'Linked reference not found' }, 404);
    }

    return c.json({
      ok: true,
      files: store.listReferences(pluginId),
      links: store.listLinkedReferences(pluginId),
    });
  });

  // Online URL Ingestion (webpage / llms.txt / GitHub repo)
  app.post('/api/plugins/:pluginId/references/url', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    let body: { url?: string; kind?: 'auto' | 'webpage' | 'llms-txt' | 'github' };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'Invalid JSON body; url is required' }, 400);
    }
    if (!body.url?.trim()) {
      return c.json({ error: 'url is required' }, 400);
    }
    try {
      const ingested = await ingestWebSource({ url: body.url, kind: body.kind });
      const reference = store.saveWebReference(pluginId, {
        filename: ingested.filename,
        content: ingested.content,
        url: ingested.url,
        sourceKind: ingested.sourceKind,
        pageCount: ingested.pageCount,
      });
      await libraryIndex.ensureIndexed(store, pluginId).catch(() => {});
      return c.json(
        {
          reference,
          files: store.listReferences(pluginId),
          links: store.listLinkedReferences(pluginId),
        },
        201,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Per-Source Enable/Disable Toggle
  app.post('/api/plugins/:pluginId/references/toggle', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    let body: { name?: string; enabled?: boolean };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!body.name?.trim() || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'name and boolean enabled are required' }, 400);
    }
    const files = store.setReferenceEnabled(pluginId, body.name.trim(), body.enabled);
    return c.json({
      ok: true,
      files,
      links: store.listLinkedReferences(pluginId),
    });
  });

  // Rebuild Cross-Source LibraryIndex (SQLite FTS5 + fail-soft JS BM25)
  app.post('/api/plugins/:pluginId/references/reindex', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    const summary = await libraryIndex.reindexPlugin(store, pluginId);
    return c.json({
      ok: true,
      ...summary,
    });
  });

  // Zero-Copy Local Media Streaming (supports HTTP 206 Range requests for <video>/<audio>/PDF)
  app.get('/api/plugins/:pluginId/references/raw', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    const refName = (c.req.query('name') || '').trim();
    if (!refName) {
      return c.json({ error: 'Query parameter "name" is required' }, 400);
    }
    const resolved = store.resolveReferenceFile(pluginId, refName);
    if (!resolved) {
      return c.json({ error: 'Reference file not found' }, 404);
    }

    const ext = path.extname(resolved.absPath).toLowerCase();
    const mimeType = RAW_MEDIA_MIME[ext];
    if (!mimeType) {
      return c.json({ error: `Unsupported media type for raw streaming (${ext || 'unknown'})` }, 415);
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved.absPath);
      if (!stat.isFile()) {
        return c.json({ error: 'Reference target is not a file' }, 404);
      }
    } catch {
      return c.json({ error: 'Reference file not accessible' }, 404);
    }

    const fileSize = stat.size;
    const rangeHeader = c.req.header('range');
    if (rangeHeader) {
      const parsedRange = parseSingleByteRange(rangeHeader, fileSize);
      if (!parsedRange.ok) {
        return new Response(null, {
          status: 416,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes */${fileSize}`,
          },
        });
      }
      const { start, end } = parsedRange;
      const chunkLength = end - start + 1;
      const nodeStream = fs.createReadStream(resolved.absPath, { start, end });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new Response(webStream, {
        status: 206,
        headers: {
          'Content-Type': mimeType,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(chunkLength),
          'Cache-Control': 'private, max-age=300',
        },
      });
    }

    const nodeStream = fs.createReadStream(resolved.absPath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(fileSize),
        'Cache-Control': 'private, max-age=300',
      },
    });
  });

  // Image Reference Preview (capped <= 1.5 MB)
  app.get('/api/plugins/:pluginId/references/:name/preview', (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    let decodedName = c.req.param('name');
    try {
      decodedName = decodeURIComponent(decodedName);
    } catch {
      return c.json({ error: 'Invalid reference name encoding' }, 400);
    }
    const resolved = store.resolveReferenceFile(pluginId, decodedName);
    if (!resolved) {
      return c.json({ error: 'Reference image not found' }, 404);
    }
    const ext = path.extname(resolved.absPath).toLowerCase();
    const mimeType = IMAGE_PREVIEW_MIME[ext];
    if (!mimeType) {
      return c.json({ error: `Preview only supports image files (${ext})` }, 400);
    }
    const stat = fs.statSync(resolved.absPath);
    if (stat.size > MAX_IMAGE_PREVIEW_BYTES) {
      return c.json({ error: '图片超过 1.5 MB 预览上限' }, 413);
    }
    const buf = fs.readFileSync(resolved.absPath);
    if (c.req.query('raw') === '1') {
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Cache-Control': 'private, max-age=300',
        },
      });
    }
    return c.json({
      ok: true,
      name: resolved.name,
      mimeType,
      sizeBytes: buf.byteLength,
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
    });
  });

  app.post('/api/plugins/:pluginId/references', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }

    const contentType = (c.req.header('content-type') || '').toLowerCase();
    let filename = '';
    let buffer: Buffer | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const uploaded = formData.get('file');
      if (
        !uploaded ||
        typeof uploaded === 'string' ||
        typeof uploaded.arrayBuffer !== 'function'
      ) {
        return c.json({ error: 'multipart field "file" is required' }, 400);
      }
      filename = uploaded.name || 'reference.txt';
      buffer = Buffer.from(await uploaded.arrayBuffer());
    } else {
      const body = (await c.req.json()) as {
        filename?: string;
        contentBase64?: string;
        content?: string;
      };
      if (!body.filename?.trim()) {
        return c.json({ error: 'filename is required' }, 400);
      }
      filename = body.filename.trim();
      if (typeof body.contentBase64 === 'string') {
        buffer = Buffer.from(body.contentBase64, 'base64');
      } else if (typeof body.content === 'string') {
        buffer = Buffer.from(body.content, 'utf8');
      } else {
        return c.json({ error: 'contentBase64 or content is required' }, 400);
      }
    }

    if (!buffer || buffer.length === 0) {
      return c.json({ error: 'Uploaded file is empty' }, 400);
    }
    if (buffer.length > 30 * 1024 * 1024) {
      return c.json({ error: 'File exceeds 30MB limit' }, 413);
    }

    let saved;
    try {
      saved = store.saveReferenceFile(pluginId, filename, buffer);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Invalid reference filename' },
        400,
      );
    }
    return c.json(
      {
        id: saved.id,
        pluginId: saved.pluginId,
        name: saved.filename,
        filename: saved.filename,
        ext: saved.ext,
        size: saved.sizeBytes,
        sizeBytes: saved.sizeBytes,
        source: 'uploaded' as const,
        uploadedAt: saved.uploadedAt,
        modifiedAt: saved.uploadedAt,
      },
      201,
    );
  });

  // Search
  app.get('/api/search', (c) => {
    const q = c.req.query('q') ?? '';
    return c.json(store.searchCards(q));
  });

  // Externalized Video Frame Assets (inherits Remote Access Auth middleware + ?token= query support)
  app.get('/api/plugins/:pluginId/cards/:cardId/frames/:assetId', (c) => {
    const pluginId = c.req.param('pluginId');
    const cardId = c.req.param('cardId');
    const assetId = c.req.param('assetId');
    const frame = store.getVideoFrameFile(pluginId, cardId, assetId);
    if (!frame) {
      return c.json({ error: 'Video frame asset not found' }, 404);
    }
    let buf: Buffer;
    try {
      buf = fs.readFileSync(frame.absPath);
    } catch {
      return c.json({ error: 'Video frame asset not readable' }, 404);
    }
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': frame.mimeType,
        'Content-Length': String(buf.byteLength),
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });

  // Bidirectional Multi-Device Delta Sync (inherits Remote Access Auth middleware)
  app.get('/api/sync/catalog', (c) => {
    return c.json(store.getSyncCatalog());
  });

  app.get('/api/sync/snapshot', (c) => {
    return c.json(store.getSyncSnapshot(parseSyncFilterOptions(c)));
  });

  app.get('/api/sync/changes', (c) => {
    const rawSince = c.req.query('sinceRev');
    let sinceRev = 0;
    if (rawSince !== undefined && rawSince.trim() !== '') {
      if (!/^\d+$/.test(rawSince.trim())) {
        return c.json({ error: 'sinceRev must be a non-negative integer' }, 400);
      }
      sinceRev = Number(rawSince.trim());
    }
    return c.json(store.getSyncChanges(sinceRev, parseSyncFilterOptions(c)));
  });

  app.post('/api/sync/push', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = syncPushSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid sync push payload', issues: parsed.error.issues }, 400);
    }
    try {
      const result = store.applySyncPush(parsed.data as unknown as SyncPushRequest);
      return c.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to apply sync push';
      return c.json({ error: message }, 400);
    }
  });

  // Vector Ink Annotations (vault/annotations/)
  app.get('/api/annotations/:targetKey', (c) => {
    let targetKey = c.req.param('targetKey');
    try {
      targetKey = decodeURIComponent(targetKey);
    } catch {
      return c.json({ error: 'Invalid annotation targetKey encoding' }, 400);
    }
    if (!isValidAnnotationKey(targetKey)) {
      return c.json({ error: 'Invalid annotation targetKey' }, 400);
    }
    try {
      return c.json(store.getAnnotationDoc(targetKey));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid annotation targetKey';
      return c.json({ error: message }, 400);
    }
  });

  app.put('/api/annotations/:targetKey', async (c) => {
    let targetKey = c.req.param('targetKey');
    try {
      targetKey = decodeURIComponent(targetKey);
    } catch {
      return c.json({ error: 'Invalid annotation targetKey encoding' }, 400);
    }
    if (!isValidAnnotationKey(targetKey)) {
      return c.json({ error: 'Invalid annotation targetKey' }, 400);
    }
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = saveAnnotationSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid annotation strokes payload', issues: parsed.error.issues }, 400);
    }
    try {
      const saved = store.saveAnnotationDoc(targetKey, parsed.data.strokes as InkStroke[]);
      return c.json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save annotation doc';
      return c.json({ error: message }, 400);
    }
  });

  app.delete('/api/annotations/:targetKey', (c) => {
    let targetKey = c.req.param('targetKey');
    try {
      targetKey = decodeURIComponent(targetKey);
    } catch {
      return c.json({ error: 'Invalid annotation targetKey encoding' }, 400);
    }
    if (!isValidAnnotationKey(targetKey)) {
      return c.json({ error: 'Invalid annotation targetKey' }, 400);
    }
    try {
      const deleted = store.deleteAnnotationDoc(targetKey);
      return c.json({ ok: true, deleted });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid annotation targetKey';
      return c.json({ error: message }, 400);
    }
  });

  // Plans
  app.get('/api/plans', (c) => {
    return c.json(store.listPlans());
  });

  app.post('/api/plans', async (c) => {
    const body = (await c.req.json()) as Partial<{
      text: string;
      done: boolean;
      estimatedMinutes: number;
      pluginId?: string;
      cardId?: string;
      dueDate?: string;
    }>;
    if (!body.text?.trim()) {
      return c.json({ error: 'text is required' }, 400);
    }
    const created = store.createPlan({
      text: body.text.trim(),
      done: Boolean(body.done),
      estimatedMinutes: body.estimatedMinutes ?? 15,
      ...(body.pluginId ? { pluginId: body.pluginId } : {}),
      ...(body.cardId ? { cardId: body.cardId } : {}),
      ...(body.dueDate ? { dueDate: body.dueDate } : {}),
    });
    return c.json(created, 201);
  });

  app.patch('/api/plans/:id', async (c) => {
    const patch = (await c.req.json()) as Record<string, unknown>;
    const updated = store.updatePlan(c.req.param('id'), patch);
    if (!updated) {
      return c.json({ error: 'Plan item not found' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/plans/:id', (c) => {
    const ok = store.deletePlan(c.req.param('id'));
    if (!ok) {
      return c.json({ error: 'Plan item not found' }, 404);
    }
    return c.json({ ok: true });
  });

  // Stickies
  app.get('/api/stickies', (c) => {
    return c.json(store.listStickies());
  });

  app.post('/api/stickies', async (c) => {
    const body = (await c.req.json()) as Partial<{
      title: string;
      text: string;
      accent: AccentToken;
      pinned?: boolean;
      pluginId?: string;
      cardId?: string;
    }>;
    if (!body.title?.trim() && !body.text?.trim()) {
      return c.json({ error: 'title or text is required' }, 400);
    }
    const created = store.createSticky({
      title: body.title?.trim() || '速记便签',
      text: body.text?.trim() || '',
      accent: body.accent ?? 'cream',
      ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {}),
      ...(body.pluginId ? { pluginId: body.pluginId } : {}),
      ...(body.cardId ? { cardId: body.cardId } : {}),
    });
    return c.json(created, 201);
  });

  app.patch('/api/stickies/:id', async (c) => {
    const patch = (await c.req.json()) as Partial<StickyNote>;
    const updated = store.updateSticky(c.req.param('id'), patch);
    if (!updated) {
      return c.json({ error: 'Sticky note not found' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/stickies/:id', (c) => {
    const ok = store.deleteSticky(c.req.param('id'));
    if (!ok) {
      return c.json({ error: 'Sticky note not found' }, 404);
    }
    return c.json({ ok: true });
  });

  // Chats & Multi-Session History
  app.get('/api/chats/:cardId', (c) => {
    return c.json(store.getChatHistory(c.req.param('cardId')));
  });

  app.delete('/api/chats/:cardId', (c) => {
    const cardId = c.req.param('cardId');
    const rawArchive = (c.req.query('archive') || '').trim().toLowerCase();
    const archive = rawArchive === '1' || rawArchive === 'true';
    store.clearChatHistory(cardId, { archive });
    if (archive) {
      const { sessions } = store.listChatSessions(cardId);
      return c.json({ ok: true, sessions });
    }
    return c.json({ ok: true });
  });

  app.get('/api/chats/:scopeId/sessions', (c) => {
    return c.json(store.listChatSessions(c.req.param('scopeId')));
  });

  app.post('/api/chats/:scopeId/sessions/new', async (c) => {
    const scopeId = c.req.param('scopeId');
    let title: string | undefined;
    try {
      const body = (await c.req.json()) as { title?: unknown };
      if (typeof body?.title === 'string' && body.title.trim()) {
        title = body.title.trim();
      }
    } catch {
      // Allow empty body
    }
    try {
      const result = store.startNewChatSession(scopeId, title);
      return c.json(result, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid scopeId';
      return c.json({ error: message }, 400);
    }
  });

  app.post('/api/chats/:scopeId/sessions/:sessionId/resume', (c) => {
    const scopeId = c.req.param('scopeId');
    const sessionId = c.req.param('sessionId');
    const result = store.resumeChatSession(scopeId, sessionId);
    if (!result) {
      return c.json({ error: 'Chat session not found' }, 404);
    }
    return c.json(result);
  });

  app.patch('/api/chats/:scopeId/sessions/:sessionId', async (c) => {
    const scopeId = c.req.param('scopeId');
    const sessionId = c.req.param('sessionId');
    let body: { title?: unknown };
    try {
      body = (await c.req.json()) as { title?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body; title is required' }, 400);
    }
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title) {
      return c.json({ error: 'title is required' }, 400);
    }
    const updated = store.renameChatSession(scopeId, sessionId, title);
    if (!updated) {
      return c.json({ error: 'Chat session not found' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/chats/:scopeId/sessions/:sessionId', (c) => {
    const scopeId = c.req.param('scopeId');
    const sessionId = c.req.param('sessionId');
    return c.json(store.deleteChatSession(scopeId, sessionId));
  });

  app.post('/api/chats/:cardId/rewind', async (c) => {
    const cardId = c.req.param('cardId');
    let body: { keepCount?: unknown };
    try {
      body = (await c.req.json()) as { keepCount?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body; keepCount is required' }, 400);
    }
    const keepCount = Number(body.keepCount);
    if (!Number.isInteger(keepCount) || keepCount < 0) {
      return c.json({ error: 'keepCount must be a non-negative integer' }, 400);
    }
    const messages = store.rewindChatHistory(cardId, keepCount);
    return c.json({ ok: true, messages });
  });

  app.post('/api/chats/:cardId/compact', async (c) => {
    const cardId = c.req.param('cardId');
    let locale: AppLocale | undefined;
    try {
      const body = (await c.req.json()) as { pluginId?: string; locale?: unknown };
      if (body?.locale === 'en' || body?.locale === 'zh-CN') {
        locale = body.locale;
      }
    } catch {
      // Allow empty body
    }
    const result = await compactCardChatHistory(store, cardId, { locale });
    return c.json(result);
  });

  // Settings
  app.get('/api/settings', (c) => {
    return c.json(store.getPublicSettings());
  });

  app.put('/api/settings', async (c) => {
    const patch = (await c.req.json()) as Partial<AppSettings>;
    const updated = store.updateSettings(patch);
    return c.json(updated);
  });

  app.post('/api/settings/test', async (c) => {
    let role: ModelRole = 'primary';
    try {
      const body = (await c.req.json()) as { role?: ModelRole };
      if (body.role === 'primary' || body.role === 'reasoner' || body.role === 'vision') {
        role = body.role;
      }
    } catch {
      // Allow empty body defaulting to 'primary'
    }
    const result = await testEndpointConnection(store.getSettings(), role);
    return c.json(result);
  });

  app.get('/api/settings/models', async (c) => {
    const rawRole = c.req.query('role');
    const role: ModelRole =
      rawRole === 'reasoner' || rawRole === 'vision' ? rawRole : 'primary';
    const result = await fetchAvailableModels(store.getSettings(), role);

    // Persist auto-detected physical context window & native vision support for active primary model
    if (role === 'primary' && result.ok && result.activeCapability) {
      const capPatch: Partial<AppSettings> = {};
      if (typeof result.activeCapability.contextWindow === 'number') {
        capPatch.primaryModelContextLimit = result.activeCapability.contextWindow;
      }
      if (typeof result.activeCapability.supportsVision === 'boolean') {
        capPatch.primarySupportsVision = result.activeCapability.supportsVision;
      }
      if (Object.keys(capPatch).length > 0) {
        try {
          store.updateSettings(capPatch);
        } catch {
          // Non-fatal capability cache update
        }
      }
    }

    return c.json(result);
  });

  // Learning Skills Registry (built-in + vault/skills/*.md)
  app.get('/api/skills', (c) => {
    const locale: AppLocale = c.req.query('locale') === 'en' ? 'en' : 'zh-CN';
    return c.json(defaultSkillRegistry.listSkills(store.getVaultDir(), locale));
  });

  // Opt-in AI Study Pet Companion Chat (zero network calls when petAi.enabled is false)
  app.post('/api/pet/chat', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      rawBody = {};
    }
    const parsed = petChatSchema.safeParse(rawBody);
    if (!parsed.success) {
      const resp: PetChatResponse = {
        ok: false,
        mode: 'offline',
        reply: buildOfflinePetReply('zh-CN', 'chat', 'error'),
        error: parsed.error.issues[0]?.message || 'Invalid pet chat payload',
      };
      return c.json(resp, 400);
    }

    const req = parsed.data;
    const locale: AppLocale = req.locale ?? store.getPreferences().locale ?? 'zh-CN';
    const trigger = req.trigger ?? 'chat';
    const defaultMood: PetChatResponse['mood'] =
      trigger === 'study_event' ? 'celebrate' : trigger === 'poke' ? 'encourage' : 'idle';

    const settings = store.getSettings();
    const petAi = settings.petAi;

    if (!petAi?.enabled) {
      const resp: PetChatResponse = {
        ok: true,
        mode: 'offline',
        reply: buildOfflinePetReply(locale, trigger, 'disabled'),
        mood: defaultMood,
      };
      return c.json(resp);
    }

    const effective = petAi.usePrimaryApi ? settings.primary : petAi;
    const effectiveBaseUrl =
      effective.baseUrl?.trim() || PROVIDER_DEFAULT_BASE_URLS[effective.provider] || '';
    const effectiveModel = effective.model?.trim() || '';
    const effectiveApiKey = effective.apiKey?.trim() || '';

    if (
      !effectiveBaseUrl ||
      !effectiveModel ||
      (effective.provider !== 'ollama' && !effectiveApiKey)
    ) {
      const resp: PetChatResponse = {
        ok: true,
        mode: 'offline',
        reply: buildOfflinePetReply(locale, trigger, 'unconfigured'),
        mood: 'encourage',
      };
      return c.json(resp);
    }

    const petRuntimeSettings: AppSettings = petAi.usePrimaryApi
      ? settings
      : {
          ...settings,
          primary: {
            provider: petAi.provider,
            baseUrl: effectiveBaseUrl,
            model: effectiveModel,
            apiKey: effectiveApiKey,
          },
        };

    const resolved = resolveLanguageModel(petRuntimeSettings, 'primary', {
      sessionId: 'pet-companion',
    });
    if (!resolved) {
      const resp: PetChatResponse = {
        ok: true,
        mode: 'offline',
        reply: buildOfflinePetReply(locale, trigger, 'unconfigured'),
        mood: 'encourage',
      };
      return c.json(resp);
    }

    const defaultPersona =
      locale === 'en'
        ? 'You are a warm, lively miniature study desk companion inside MarkLoop. Speak concisely in 1-3 natural sentences, encouraging the learner with wit and warmth.'
        : '你是「圈圈划划」桌面上的一只元气灵动学习桌宠伙伴。用轻松、鲜活、自然的一两句话陪伴与鼓励学习者，不要长篇大论。';
    const persona = petAi.personaPrompt?.trim().slice(0, 1200) || defaultPersona;
    const contextBlock = formatPetContextBlock(req.context, locale);
    const styleDirective =
      locale === 'en'
        ? 'Reply in English. Plain conversational text only (no Markdown headings, code fences, or bullet lists). Keep it brief, expressive, and grounded in what the user is studying when relevant.'
        : '使用自然口语中文回复。仅输出纯文本气泡对话（禁止 Markdown 标题、表格或长列表），简短灵动，可自然呼应用户当前学习内容。';

    const systemPrompt = [
      persona,
      styleDirective,
      contextBlock
        ? locale === 'en'
          ? `[Current Study Context]\n${contextBlock}`
          : `[当前学习上下文]\n${contextBlock}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const rollingHistory = (req.history ?? [])
      .slice(-6)
      .map((turn) => ({
        role: turn.role,
        content: turn.content.trim().slice(0, 300),
      }))
      .filter((turn) => turn.content.length > 0);

    const trimmedMsg = req.message?.trim().slice(0, 600) || '';
    const userCue =
      trigger === 'chat' && trimmedMsg
        ? trimmedMsg
        : trigger === 'poke'
          ? locale === 'en'
            ? '(The user playfully poked you on their desk. Give a lively 1-sentence reaction or quick study cheer in character.)'
            : '（用户轻轻戳了你一下，用你的角色性格给一句俏皮的回应或学习小打气。）'
          : locale === 'en'
            ? `(The user just hit a study milestone${req.context?.eventNote ? `: ${req.context.eventNote.trim().slice(0, 160)}` : ''}. Celebrate briefly in character!)`
            : `（用户刚刚完成了一个学习小里程碑${req.context?.eventNote ? `：${req.context.eventNote.trim().slice(0, 160)}` : ''}。用角色口吻简短夸夸并鼓励一下！）`;

    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...rollingHistory,
      { role: 'user', content: userCue },
    ];

    try {
      const result = await generateText({
        model: resolved.model,
        system: systemPrompt,
        messages,
        maxTokens: trigger === 'chat' ? 280 : 120,
        temperature: 0.8,
        abortSignal: AbortSignal.timeout(15_000),
      });
      const reply =
        result.text.trim() || buildOfflinePetReply(locale, trigger, 'error');
      const resp: PetChatResponse = {
        ok: true,
        mode: 'ai',
        reply,
        mood: defaultMood,
      };
      return c.json(resp);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeErr = redactSensitiveText(rawMsg).slice(0, 240);
      const resp: PetChatResponse = {
        ok: false,
        mode: 'offline',
        reply: buildOfflinePetReply(locale, trigger, 'error'),
        mood: 'encourage',
        error: safeErr,
      };
      return c.json(resp);
    }
  });

  // Audio / Video Speech-to-Text Transcription (OpenAI-compatible Whisper or local whisper CLI)
  app.post('/api/media/transcribe', async (c) => {
    const contentType = (c.req.header('content-type') || '').toLowerCase();
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const uploaded = form.get('file');
      if (
        !uploaded ||
        typeof uploaded === 'string' ||
        typeof uploaded.arrayBuffer !== 'function'
      ) {
        return c.json({ ok: false, text: '', segments: [], error: 'multipart field "file" is required' }, 400);
      }
      const offsetRaw = form.get('timestampOffsetSec');
      const languageRaw = form.get('language');
      const result = await transcribeMedia(store, {
        audioBuffer: Buffer.from(await uploaded.arrayBuffer()),
        filename: uploaded.name || 'chunk.webm',
        mimeType: uploaded.type || 'audio/webm',
        timestampOffsetSec: typeof offsetRaw === 'string' ? Number(offsetRaw) || 0 : 0,
        language: typeof languageRaw === 'string' ? languageRaw : undefined,
      });
      return c.json(result);
    }

    let body: {
      audioBase64?: string;
      filename?: string;
      mimeType?: string;
      pluginId?: string;
      refName?: string;
      timestampOffsetSec?: number;
      language?: string;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, text: '', segments: [], error: 'Invalid JSON body' }, 400);
    }

    const result = await transcribeMedia(store, body);
    return c.json(result);
  });

  // Dynamic Custom Python Tools (Tier-2 Approval + Local Vault Persistence)
  app.get('/api/tools/custom', (c) => {
    return c.json({
      tools: store.listCustomTools(),
      proposals: pendingProposalStore.list(),
    });
  });

  app.post('/api/tools/custom/proposals/:proposalId/approve', async (c) => {
    const proposalId = c.req.param('proposalId');
    const proposal = pendingProposalStore.get(proposalId);
    if (!proposal) {
      return c.json({ error: 'Tool proposal not found or already resolved' }, 404);
    }

    let body: { runSample?: boolean; scriptCode?: string; allowedPaths?: string[] } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      // Allow empty body
    }

    const now = new Date().toISOString();
    const finalCode = typeof body.scriptCode === 'string' && body.scriptCode.trim()
      ? body.scriptCode
      : proposal.scriptCode;
    const finalAllowedPaths = body.allowedPaths ?? proposal.allowedPaths;

    let saved: CustomToolDefinition;
    let statusCode: 200 | 201 = 201;
    if (proposal.replacesToolId) {
      let replaced: CustomToolDefinition | null;
      try {
        replaced = store.replaceCustomTool(proposal.replacesToolId, {
          description: proposal.description,
          parametersSchema: proposal.parametersSchema,
          scriptCode: finalCode,
          ...(finalAllowedPaths ? { allowedPaths: finalAllowedPaths } : {}),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
      if (!replaced) {
        return c.json(
          { error: `Custom tool not found for replacement: ${proposal.replacesToolId}` },
          404,
        );
      }
      saved = replaced;
      statusCode = 200;
    } else {
      const toolDef: CustomToolDefinition = {
        id: `ctool-${proposal.name}-${Date.now().toString(36).slice(-4)}`,
        name: proposal.name,
        description: proposal.description,
        parametersSchema: proposal.parametersSchema,
        scriptCode: finalCode,
        ...(finalAllowedPaths ? { allowedPaths: finalAllowedPaths } : {}),
        enabled: true,
        approvedAt: now,
        createdAt: now,
        updatedAt: now,
      };

      try {
        saved = store.saveCustomTool(toolDef);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    }
    pendingProposalStore.remove(proposalId);

    let runResult = null;
    if (body.runSample === true || (body.runSample !== false && proposal.sampleArgs !== undefined)) {
      runResult = await executeCustomTool(store, saved, proposal.sampleArgs ?? {});
    }

    return c.json(
      { tool: saved, runResult, ...(proposal.replacesToolId ? { replaced: true } : {}) },
      statusCode,
    );
  });

  app.post('/api/tools/custom/proposals/:proposalId/reject', (c) => {
    const proposalId = c.req.param('proposalId');
    const removed = pendingProposalStore.remove(proposalId);
    if (!removed) {
      return c.json({ error: 'Tool proposal not found' }, 404);
    }
    return c.json({ ok: true });
  });

  app.patch('/api/tools/custom/:id', async (c) => {
    const id = c.req.param('id');
    let patch: Partial<
      Pick<
        CustomToolDefinition,
        'enabled' | 'description' | 'scriptCode' | 'parametersSchema' | 'allowedPaths'
      >
    >;
    try {
      patch = (await c.req.json()) as typeof patch;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const updated = store.updateCustomTool(id, patch);
    if (!updated) {
      return c.json({ error: 'Custom tool not found' }, 404);
    }
    return c.json({ tool: updated });
  });

  app.delete('/api/tools/custom/:id', (c) => {
    const ok = store.deleteCustomTool(c.req.param('id'));
    if (!ok) {
      return c.json({ error: 'Custom tool not found' }, 404);
    }
    return c.json({ ok: true });
  });

  // Ephemeral Multi-File Code Sandbox Execution (zero LLM token cost, vault-local isolated runner)
  app.post('/api/sandbox/run', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          ok: false,
          language: 'python',
          runtime: 'validator',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: 'Invalid JSON body',
        },
        400,
      );
    }
    const parsed = sandboxRunSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          language: 'python',
          runtime: 'validator',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: parsed.error.issues[0]?.message || 'Invalid sandbox run payload',
        },
        400,
      );
    }

    const reqData: CodeSandboxRunRequest = parsed.data;
    const filesCheck = validateSandboxFiles(reqData.files);
    if (!filesCheck.ok) {
      return c.json(
        {
          ok: false,
          language: reqData.language,
          runtime: 'validator',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: filesCheck.error,
        },
        400,
      );
    }

    const result = await runCodeSandbox(store.getVaultDir(), reqData);
    return c.json(result);
  });

  // Direct Execution of Enabled Local Custom Tools (for LearningBridge.callTool, zero LLM token cost)
  app.post('/api/custom-tools/:id/run', async (c) => {
    const rawId = (c.req.param('id') || '').trim();
    const allTools = store.listCustomTools();
    const tool =
      allTools.find((t) => t.id === rawId) ||
      allTools.find((t) => t.name === rawId) ||
      null;
    if (!tool) {
      const missingResp: CustomToolRunResult = {
        ok: false,
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: `Custom tool not found: ${rawId}`,
      };
      return c.json(missingResp, 404);
    }
    if (!tool.enabled) {
      const disabledResp: CustomToolRunResult = {
        ok: false,
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        stdout: '',
        stderr: '',
        error: `Custom tool is disabled: ${tool.name}`,
      };
      return c.json(disabledResp, 403);
    }

    let args: Record<string, unknown> = {};
    try {
      const rawText = await c.req.text();
      if (rawText.trim().length > 0) {
        const parsed = customToolRunSchema.safeParse(JSON.parse(rawText));
        if (!parsed.success) {
          return c.json(
            {
              ok: false,
              exitCode: null,
              timedOut: false,
              durationMs: 0,
              stdout: '',
              stderr: '',
              error: parsed.error.issues[0]?.message || 'Invalid custom tool run payload',
            } satisfies CustomToolRunResult,
            400,
          );
        }
        args = parsed.data.args ?? {};
      }
    } catch {
      return c.json(
        {
          ok: false,
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: 'Invalid JSON body',
        } satisfies CustomToolRunResult,
        400,
      );
    }

    const result: CustomToolRunResult = await executeCustomTool(store, tool, args);
    return c.json(result);
  });

  // Reading Appearance & Layout Preferences
  app.get('/api/preferences', (c) => {
    return c.json(store.getPreferences());
  });

  app.put('/api/preferences', async (c) => {
    let patch: Partial<UIPreferences>;
    try {
      patch = (await c.req.json()) as Partial<UIPreferences>;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    return c.json(store.updatePreferences(patch));
  });

  app.post('/api/preferences/reset', (c) => {
    return c.json(store.resetPreferences());
  });

  // Transparent Editable Long-Term Learner Memory (vault/memory.md)
  const saveMemorySchema = z.object({
    content: z.string(),
  });

  app.get('/api/memory', (c) => {
    return c.json(store.getLearnerMemory());
  });

  app.put('/api/memory', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body; content string is required' }, 400);
    }
    const parsed = saveMemorySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'content string is required', issues: parsed.error.issues }, 400);
    }
    return c.json(store.saveLearnerMemory(parsed.data.content));
  });

  // Cancellable Background Batch Extraction Jobs
  app.get('/api/jobs', (c) => {
    const pluginId = c.req.query('pluginId')?.trim() || undefined;
    return c.json({ jobs: batchJobManager.listJobs(pluginId) });
  });

  app.post('/api/jobs/:id/cancel', (c) => {
    const job = batchJobManager.cancelJob(c.req.param('id'));
    if (!job) {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    return c.json({ ok: true, job });
  });

  // External MCP Server Registry & Runtime Status
  app.get('/api/mcp/servers', (c) => {
    const fullConfigs = store.listMcpServers();
    return c.json({
      servers: store.listPublicMcpServers(),
      statuses: mcpManager.getStatuses(fullConfigs),
    });
  });

  app.post('/api/mcp/servers', async (c) => {
    let body: Partial<McpServerConfig>;
    try {
      body = (await c.req.json()) as Partial<McpServerConfig>;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!body.name?.trim()) {
      return c.json({ error: 'name is required' }, 400);
    }
    if (body.transport !== 'http' && body.transport !== 'stdio') {
      return c.json({ error: 'transport must be "http" or "stdio"' }, 400);
    }
    if (body.transport === 'http' && !body.url?.trim()) {
      return c.json({ error: 'url is required for http MCP servers' }, 400);
    }
    if (body.transport === 'stdio' && !body.command?.trim()) {
      return c.json({ error: 'command is required for stdio MCP servers' }, 400);
    }

    let saved: McpServerConfig;
    try {
      saved = store.saveMcpServer({
        ...(body.id ? { id: body.id } : {}),
        name: body.name.trim(),
        transport: body.transport,
        ...(body.command?.trim() ? { command: body.command.trim() } : {}),
        ...(Array.isArray(body.args) ? { args: body.args.map(String) } : {}),
        ...(body.url?.trim() ? { url: body.url.trim() } : {}),
        ...(body.headers && typeof body.headers === 'object' ? { headers: body.headers } : {}),
        enabled: body.enabled !== false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }

    const status = await mcpManager.connectOrRefresh(saved);
    const pub = store.listPublicMcpServers().find((s) => s.id === saved.id);
    return c.json({ server: pub ?? saved, status }, 201);
  });

  app.patch('/api/mcp/servers/:id', async (c) => {
    const id = c.req.param('id');
    let patch: Partial<McpServerConfig>;
    try {
      patch = (await c.req.json()) as Partial<McpServerConfig>;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const updated = store.updateMcpServer(id, patch);
    if (!updated) {
      return c.json({ error: 'MCP server not found' }, 404);
    }
    const status = updated.enabled
      ? await mcpManager.connectOrRefresh(updated)
      : (await mcpManager.disconnectServer(updated.id),
        mcpManager.getStatuses([updated])[0]);
    const pub = store.listPublicMcpServers().find((s) => s.id === updated.id);
    return c.json({ server: pub ?? updated, status });
  });

  app.delete('/api/mcp/servers/:id', async (c) => {
    const id = c.req.param('id');
    await mcpManager.disconnectServer(id);
    const ok = store.deleteMcpServer(id);
    if (!ok) {
      return c.json({ error: 'MCP server not found' }, 404);
    }
    return c.json({ ok: true });
  });

  app.post('/api/mcp/servers/:id/refresh', async (c) => {
    const id = c.req.param('id');
    const cfg = store.getMcpServer(id);
    if (!cfg) {
      return c.json({ error: 'MCP server not found' }, 404);
    }
    const status = await mcpManager.connectOrRefresh(cfg);
    return c.json({ ok: status.connected, status });
  });

  // Safe Read-Only Runtime Diagnostics
  app.post('/api/diagnostics/error', async (c) => {
    let body: { source?: 'frontend' | 'backend' | 'desktop'; message?: string; stack?: string };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const rawMsg = typeof body.message === 'string' ? body.message.trim() : '';
    if (!rawMsg) {
      return c.json({ error: 'message is required' }, 400);
    }
    const source =
      body.source === 'backend' || body.source === 'desktop' ? body.source : 'frontend';
    const entry = store.recordDiagnosticError({
      source,
      message: redactSensitiveText(rawMsg).slice(0, 1000),
      ...(typeof body.stack === 'string' && body.stack.trim()
        ? { stack: redactSensitiveText(body.stack.trim()).slice(0, 2000) }
        : {}),
    });
    return c.json({ ok: true, entry }, 201);
  });

  app.get('/api/diagnostics/bundle', async (c) => {
    const bundle = await buildDiagnosticsBundle(store, recentTraceBuffer.list(30));
    return c.json(bundle);
  });

  // Agent Harness SSE Chat (with real AbortSignal interruption + Skill & @-mention injection)
  app.post('/api/agent/chat', async (c) => {
    const raw = await c.req.json();
    const parsed = agentChatSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid agent chat payload', issues: parsed.error.issues }, 400);
    }

    const reqBody: AgentChatRequest = parsed.data;
    if (!store.getPlugin(reqBody.pluginId)) {
      return c.json({ error: `Plugin not found: ${reqBody.pluginId}` }, 404);
    }
    if (!store.getCard(reqBody.pluginId, reqBody.cardId)) {
      return c.json({ error: `Card not found: ${reqBody.cardId}` }, 404);
    }
    try {
      resolveAgentChatScopeId(reqBody.pluginId, reqBody.cardId, reqBody.chatScopeId, store);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid chatScopeId';
      return c.json({ error: message }, 400);
    }

    const reqSignal = c.req.raw.signal;

    return streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const onExternalAbort = () => {
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
      };
      if (reqSignal) {
        if (reqSignal.aborted) {
          abortController.abort();
        } else {
          reqSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      stream.onAbort(onExternalAbort);
      const keepaliveTimer = setInterval(() => {
        if (abortController.signal.aborted) return;
        void stream
          .writeSSE({
            event: 'ping',
            data: JSON.stringify({ ts: Date.now() }),
          })
          .catch(() => {});
      }, 10_000);
      keepaliveTimer.unref?.();

      try {
        const result = await runAgentLoop(store, reqBody, {
          abortSignal: abortController.signal,
          mcpManager,
          onTrace: async (evt) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'trace',
              data: JSON.stringify(evt),
            });
          },
          onBudget: async (budget) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'budget',
              data: JSON.stringify(budget),
            });
          },
          onReasoningDelta: async (delta) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'reasoning_delta',
              data: JSON.stringify({ delta }),
            });
          },
          onTextDelta: async (delta) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'text_delta',
              data: JSON.stringify({ delta }),
            });
          },
          onStatePatch: async (patch) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'state_patch',
              data: JSON.stringify(patch),
            });
          },
        });

        if (!abortController.signal.aborted && !result.aborted) {
          await stream.writeSSE({
            event: 'done',
            data: JSON.stringify({
              message: result.message,
              budget: result.budget,
              offlineMode: result.offlineMode,
              modelUsed: result.modelUsed,
              ...(result.choicePrompt ? { choicePrompt: result.choicePrompt } : {}),
            }),
          });
        }
      } catch (err) {
        if (abortController.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ message }),
        });
      } finally {
        clearInterval(keepaliveTimer);
        reqSignal?.removeEventListener('abort', onExternalAbort);
      }
    });
  });

  // OS-Level Freeform Master Harness SSE Endpoint (full OS tool access + Sticky-to-AI portal binding)
  app.post('/api/agent/os-command', async (c) => {
    const raw = await c.req.json();
    const parsed = osCommandSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid OS command payload', issues: parsed.error.issues }, 400);
    }

    const reqBody: OSCommandRequest = parsed.data;
    const reqSignal = c.req.raw.signal;

    return streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const onExternalAbort = () => {
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
      };
      if (reqSignal) {
        if (reqSignal.aborted) {
          abortController.abort();
        } else {
          reqSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      stream.onAbort(onExternalAbort);
      const keepaliveTimer = setInterval(() => {
        if (abortController.signal.aborted) return;
        void stream
          .writeSSE({
            event: 'ping',
            data: JSON.stringify({ ts: Date.now() }),
          })
          .catch(() => {});
      }, 10_000);
      keepaliveTimer.unref?.();

      try {
        const result = await runOSHarnessLoop(store, reqBody, {
          abortSignal: abortController.signal,
          mcpManager,
          onTrace: async (evt) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'trace',
              data: JSON.stringify(evt),
            });
          },
          onBudget: async (budget) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'budget',
              data: JSON.stringify(budget),
            });
          },
          onReasoningDelta: async (delta) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'reasoning_delta',
              data: JSON.stringify({ delta }),
            });
          },
          onTextDelta: async (delta) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'text_delta',
              data: JSON.stringify({ delta }),
            });
          },
          onStatePatch: async (patch) => {
            if (abortController.signal.aborted) return;
            await stream.writeSSE({
              event: 'state_patch',
              data: JSON.stringify(patch),
            });
          },
        });

        if (!abortController.signal.aborted && !result.aborted) {
          await stream.writeSSE({
            event: 'done',
            data: JSON.stringify({
              message: result.message,
              budget: result.budget,
              offlineMode: result.offlineMode,
              modelUsed: result.modelUsed,
              statePatches: result.statePatches,
              ...(result.choicePrompt ? { choicePrompt: result.choicePrompt } : {}),
            }),
          });
        }
      } catch (err) {
        if (abortController.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ message }),
        });
      } finally {
        clearInterval(keepaliveTimer);
        reqSignal?.removeEventListener('abort', onExternalAbort);
      }
    });
  });

  // Agent Plugin Forger (supports reference-first AI extraction & blank mode)
  app.post('/api/agent/forge-plugin', async (c) => {
    const raw = await c.req.json();
    const parsed = forgePluginSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid forge plugin payload', issues: parsed.error.issues }, 400);
    }
    try {
      const forged = await forgePluginWithHarness(store, parsed.data as ForgePluginRequest);
      return c.json(forged, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Extract native manga Bento cards from plugin's uploaded/linked reference materials
  app.post('/api/plugins/:pluginId/extract-cards', async (c) => {
    const pluginId = c.req.param('pluginId');
    if (!store.getPlugin(pluginId)) {
      return c.json({ error: 'Plugin not found' }, 404);
    }
    let raw: unknown = {};
    try {
      raw = await c.req.json();
    } catch {
      raw = {};
    }
    const parsed = extractCardsSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      return c.json({ error: 'Invalid extract-cards payload', issues: parsed.error.issues }, 400);
    }
    try {
      const result = await extractCardsFromReferencesWithHarness(
        store,
        pluginId,
        parsed.data as ExtractCardsRequest,
      );
      return c.json(result, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Video Map-Reduce Chunk Notes
  app.post('/api/video/chunk-notes', async (c) => {
    const raw = await c.req.json();
    const parsed = chunkNotesSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Invalid video chunk payload', issues: parsed.error.issues }, 400);
    }

    const { pluginId, cardId, transcriptText, chunkMinutes } = parsed.data;
    const card = store.getCard(pluginId, cardId);
    if (!card) {
      return c.json({ error: `Card not found: ${cardId}` }, 404);
    }

    const chunkResult = await summarizeTranscriptChunks(
      store,
      store.getSettings(),
      transcriptText,
      chunkMinutes,
    );

    const existingNotes = card.videoMeta?.notes ?? [];
    const mergedNotes = [...existingNotes, ...chunkResult.notes].sort(
      (a, b) => a.timestampSec - b.timestampSec,
    );

    const updated = store.updateCard(pluginId, cardId, {
      videoMeta: {
        ...(card.videoMeta ?? { notes: [] }),
        transcript:
          chunkResult.transcript.length > 0
            ? chunkResult.transcript
            : card.videoMeta?.transcript,
        notes: mergedNotes,
      },
    });

    if (!updated) {
      return c.json({ error: 'Failed to save video highlight notes' }, 500);
    }

    return c.json({
      card: updated,
      notes: chunkResult.notes,
      chunkCount: chunkResult.chunkCount,
      offlineMode: chunkResult.offlineMode,
    });
  });

  // Production / Electron Desktop Static SPA Hosting (serves WEB_DIST_DIR for non-/api routes)
  if (webDistDir) {
    const indexHtmlPath = path.join(webDistDir, 'index.html');
    app.get('*', (c) => {
      const reqPath = c.req.path;
      if (reqPath === '/api' || reqPath.startsWith('/api/')) {
        return c.json({ error: 'API route not found' }, 404);
      }

      let decodedPath = reqPath;
      try {
        decodedPath = decodeURIComponent(reqPath);
      } catch {
        return c.text('Bad Request', 400);
      }

      const relPath = decodedPath.replace(/^\/+/, '');
      if (relPath) {
        const candidatePath = path.resolve(webDistDir, relPath);
        if (isPathWithinRoot(candidatePath, webDistDir) && fs.existsSync(candidatePath)) {
          try {
            if (fs.statSync(candidatePath).isFile()) {
              const ext = path.extname(candidatePath).toLowerCase();
              const mime = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
              const content = fs.readFileSync(candidatePath);
              const cacheControl =
                relPath.startsWith('assets/') && ext !== '.html'
                  ? 'public, max-age=31536000, immutable'
                  : 'no-cache';
              return new Response(content, {
                status: 200,
                headers: {
                  'Content-Type': mime,
                  'Cache-Control': cacheControl,
                },
              });
            }
          } catch {
            // Fall through to SPA index fallback
          }
        }
      }

      // SPA fallback to index.html for client-side routes
      const html = fs.readFileSync(indexHtmlPath);
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    });
  }

  return app;
}

export interface StartServerOptions {
  host?: string;
  port?: number;
  webDistDir?: string | null;
  vaultDir?: string;
  samplesDir?: string;
  pythonExtractorPath?: string;
  store?: VaultStore;
}

export interface StartedServerHandle {
  port: number;
  host: string;
  close: () => Promise<void>;
}

/**
 * Starts the Hono server in-process (used directly by Electron `main.cjs` AND CLI entrypoint).
 * Resolves once the HTTP listener is bound and returns a clean `close()` handle.
 */
export async function startServer(
  options: StartServerOptions = {},
): Promise<StartedServerHandle> {
  if (options.samplesDir) {
    process.env.SAMPLES_DIR = options.samplesDir;
  }
  if (options.pythonExtractorPath) {
    process.env.PYTHON_EXTRACTOR_PATH = options.pythonExtractorPath;
  }

  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const requestedPort =
    options.port !== undefined ? options.port : Number(process.env.PORT || 3456);

  const ownsStore = !options.store && Boolean(options.vaultDir);
  const activeStore =
    options.store ?? (options.vaultDir ? createVaultStore(options.vaultDir) : getDefaultVaultStore());

  await activeStore.init();
  cleanupStaleSandboxRuns(activeStore.getVaultDir());
  const webDistDir = resolveWebDistDir(options.webDistDir);

  // Use a mutable ref so `/api/network` reports the actual bound port even when requestedPort === 0
  let actualPort = requestedPort;
  const app = createApp(activeStore, {
    webDistDir,
    get port() {
      return actualPort;
    },
  });

  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    let settled = false;
    const srv = serve(
      {
        fetch: app.fetch,
        hostname: host,
        port: requestedPort,
      },
      (info) => {
        actualPort = info.port;
        if (!settled) {
          settled = true;
          resolve(srv);
        }
      },
    );
    srv.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

  const netInfo = await getNetworkInfo(actualPort, undefined, Boolean(webDistDir));
  if (process.env.LEARNING_OS_EMBEDDED !== '1' && process.env.VITEST !== 'true') {
    try {
      console.log(`[圈圈划划 (MarkLoop)] Server listening on http://${host}:${actualPort}`);
      if (webDistDir) {
        console.log(`[圈圈划划 (MarkLoop)] Static Web SPA hosted from: ${webDistDir}`);
      }
      if (netInfo.lanUrls.length > 0) {
        console.log(`[圈圈划划 (MarkLoop)] Mobile LAN PWA URL: ${netInfo.lanUrls[0]}`);
      }
    } catch {
      // Ignore stdout EPIPE in GUI environments
    }
  }

  const close = async (): Promise<void> => {
    await defaultMcpClientManager.closeAll().catch(() => {});
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      const closable = server as {
        closeIdleConnections?: () => void;
        closeAllConnections?: () => void;
      };
      closable.closeIdleConnections?.();
      closable.closeAllConnections?.();
    });
    if (ownsStore) {
      activeStore.close();
    }
  };

  return {
    port: actualPort,
    host,
    close,
  };
}

function isSameModulePath(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

const isMainModule =
  process.env.VITEST !== 'true' &&
  process.env.LEARNING_OS_EMBEDDED !== '1' &&
  Boolean(process.argv[1]) &&
  isSameModulePath(process.argv[1], __filename);

if (isMainModule) {
  startServer().catch((err) => {
    try {
      console.error('[圈圈划划 (MarkLoop)] Fatal startup error:', err);
    } catch {
      // ignore stderr failure
    }
    process.exitCode = 1;
  });
}
