import {
  scheduleFsrsReview,
  type AccentToken,
  type AppLocale,
  type BentoSpan,
  type CardHighlight,
  type CardOriginChat,
  type CardRenderKind,
  type ChatChoicePrompt,
  type ChatMessage,
  type ForgePluginRequest,
  type FSRSRating,
  type HarnessTraceEvent,
  type InkAnnotationDoc,
  type KnowledgeCard,
  type KnowledgePluginManifest,
  type KnowledgePluginWithCards,
  type LearnerMemoryDoc,
  type LearningSkillDefinition,
  type LocalReferenceRecord,
  type PluginIconKind,
  type StickyNote,
  type StudyPlanItem,
} from '@learning-os/shared';
import type { DirectToolDefinition } from './directLlm';

export interface CreateLocalPluginInput {
  id?: string;
  name: string;
  shortName: string;
  tagline: string;
  icon: PluginIconKind;
  accent: AccentToken;
  tutorPersona: string;
  systemPrompt: string;
}

export interface CreateLocalCardInput {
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

export interface CreateLocalPlanInput {
  text: string;
  done?: boolean;
  estimatedMinutes: number;
  pluginId?: string;
  cardId?: string;
  dueDate?: string;
}

export interface CreateLocalStickyInput {
  title: string;
  text: string;
  accent: AccentToken;
  pinned?: boolean;
  pluginId?: string;
  cardId?: string;
}

export interface LocalLibrarySearchHit {
  kind: 'card' | 'reference';
  pluginId: string;
  cardId?: string;
  refName?: string;
  title: string;
  snippet: string;
  score: number;
  location?: string;
}

export interface LocalImportReferencesInput {
  uploadedFiles?: ForgePluginRequest['uploadedFiles'];
  webUrls?: ForgePluginRequest['webUrls'];
}

/**
 * Dependency-injected host boundary for standalone local AI execution.
 * Keeps `apps/web/src/agent/` completely decoupled from `storage/` and `runtime/`.
 */
export interface LocalAgentHost {
  // Plugins
  listPlugins(): Promise<KnowledgePluginWithCards[]>;
  getPlugin(pluginId: string): Promise<KnowledgePluginWithCards | null>;
  createPlugin(input: CreateLocalPluginInput): Promise<KnowledgePluginManifest>;
  updatePlugin(
    pluginId: string,
    patch: Partial<Omit<KnowledgePluginManifest, 'id' | 'createdAt'>>,
  ): Promise<KnowledgePluginManifest | null>;

  // Cards
  getCard(pluginId: string, cardId: string): Promise<KnowledgeCard | null>;
  createCard(pluginId: string, input: CreateLocalCardInput): Promise<KnowledgeCard>;
  updateCard(
    pluginId: string,
    cardId: string,
    patch: Partial<KnowledgeCard>,
  ): Promise<KnowledgeCard | null>;
  deleteCard?(pluginId: string, cardId: string): Promise<boolean>;

  // Plans
  listPlans(): Promise<StudyPlanItem[]>;
  createPlan(input: CreateLocalPlanInput): Promise<StudyPlanItem>;
  updatePlan(planId: string, patch: Partial<StudyPlanItem>): Promise<StudyPlanItem | null>;
  deletePlan?(planId: string): Promise<boolean>;

  // Stickies
  listStickies(): Promise<StickyNote[]>;
  createSticky(input: CreateLocalStickyInput): Promise<StickyNote>;
  updateSticky(stickyId: string, patch: Partial<StickyNote>): Promise<StickyNote | null>;

  // Annotations
  getAnnotationDoc(targetKey: string): Promise<InkAnnotationDoc | null>;
  listAnnotationDocsByPrefix?(prefix: string): Promise<InkAnnotationDoc[]>;

  // Chats
  getChatMessages(scopeId: string): Promise<ChatMessage[]>;
  saveChatMessages(scopeId: string, messages: ChatMessage[]): Promise<void>;
  getActiveChatSessionId?(scopeId: string): Promise<string | null>;

  // References & local full-text search
  listReferences(pluginId: string): Promise<LocalReferenceRecord[]>;
  getReference?(pluginId: string, name: string): Promise<LocalReferenceRecord | null>;
  searchLocalLibrary(
    pluginIdOrStar: string,
    query: string,
    limit?: number,
  ): Promise<LocalLibrarySearchHit[]>;
  importReferences?(
    pluginId: string,
    input: LocalImportReferencesInput,
  ): Promise<LocalReferenceRecord[]>;

  // Learner Memory
  getLearnerMemory(): Promise<LearnerMemoryDoc>;
  saveLearnerMemory(content: string): Promise<LearnerMemoryDoc>;

  // Optional workspace context helpers
  getLocale?(): Promise<AppLocale>;
  resolveSkill?(command: string, locale?: AppLocale): Promise<LearningSkillDefinition | null>;
}

export interface LocalStatePatch {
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
    | 'references_updated'
    | 'memory_updated'
    | 'ui_action';
  pluginId?: string;
  cardId?: string;
  plugin?: unknown;
  card?: unknown;
  plan?: unknown;
  sticky?: unknown;
  choicePrompt?: ChatChoicePrompt;
  payload?: unknown;
}

export interface LocalToolExecutionContext {
  host: LocalAgentHost;
  pluginId?: string;
  cardId?: string;
  chatScopeId?: string;
  chatSessionId?: string;
  originChatLabel?: string;
  enabledRefNames?: string[];
  locale?: AppLocale;
  onChoicePrompt?: (prompt: ChatChoicePrompt) => void;
  emitTrace?: (event: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => void | Promise<void>;
  emitStatePatch: (patch: LocalStatePatch) => void | Promise<void>;
}

export interface LocalHtmlValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const VALID_ACCENTS = new Set<AccentToken>(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']);
const VALID_BENTO_SPANS = new Set<BentoSpan>(['square', 'wide', 'tall', 'feature']);
const VALID_ICONS = new Set<PluginIconKind>([
  'harness',
  'finance',
  'video',
  'english',
  'algo',
  'book',
  'spark',
]);
const VALID_HIGHLIGHT_COLORS = new Set<CardHighlight['color']>(['yellow', 'mint', 'sky', 'coral']);
const VALID_HIGHLIGHT_STYLES = new Set<NonNullable<CardHighlight['style']>>([
  'highlight',
  'underline',
  'wavy',
]);

const NON_JS_SCRIPT_TYPES = new Set([
  'application/json',
  'application/ld+json',
  'text/template',
  'text/x-template',
  'text/html',
  'text/plain',
  'text/css',
  'importmap',
  'speculationrules',
]);

function countLinesUpTo(source: string, index: number): number {
  let lines = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

function extractHtmlAttr(attrs: string, attrName: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  );
  const match = re.exec(attrs);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function isExternalCdnUrl(url: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//')
  );
}

/**
 * Lightweight browser-safe parse-only validator for `interactive-html` `/lab` cards.
 * - Verifies balanced `<script>` / `</script>` tags.
 * - Flags external CDN scripts/stylesheets as non-blocking warnings.
 * - Syntax-checks inline JS blocks via `new Function(code)` without ever invoking them.
 */
export function validateInteractiveHtmlLocal(html: string): LocalHtmlValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const source = typeof html === 'string' ? html : '';

  const tokenRe = /<!--[\s\S]*?-->|<script\b([^>]*)>|<\/script\s*>|<link\b([^>]*)>/gi;
  let scriptBlockCount = 0;
  let cursor = 0;

  while (cursor < source.length) {
    tokenRe.lastIndex = cursor;
    const match = tokenRe.exec(source);
    if (!match) break;

    const full = match[0];
    const startIdx = match.index;
    const endIdx = tokenRe.lastIndex;

    if (full.startsWith('<!--')) {
      cursor = endIdx;
      continue;
    }

    if (/^<link\b/i.test(full)) {
      const href = extractHtmlAttr(match[2] ?? '', 'href');
      if (isExternalCdnUrl(href)) {
        warnings.push(
          `External CDN link detected (line ${countLinesUpTo(source, startIdx)}): ${href} — interactive cards should stay 100% offline self-contained.`,
        );
      }
      cursor = endIdx;
      continue;
    }

    if (/^<\/script/i.test(full)) {
      errors.push(`Unmatched </script> closing tag at HTML line ${countLinesUpTo(source, startIdx)}.`);
      cursor = endIdx;
      continue;
    }

    const attrs = match[1] ?? '';
    const openLine = countLinesUpTo(source, startIdx);
    const closeRe = /<\/script\s*>/gi;
    closeRe.lastIndex = endIdx;
    const closeMatch = closeRe.exec(source);

    if (!closeMatch) {
      errors.push(`Unclosed <script> tag starting at HTML line ${openLine}.`);
      break;
    }

    const bodyStart = endIdx;
    const bodyEnd = closeMatch.index;
    const scriptBody = source.slice(bodyStart, bodyEnd);
    cursor = closeRe.lastIndex;

    const srcAttr = extractHtmlAttr(attrs, 'src');
    if (isExternalCdnUrl(srcAttr)) {
      warnings.push(
        `External CDN script detected (line ${openLine}): ${srcAttr} — interactive cards should stay 100% offline self-contained.`,
      );
    }

    const typeAttr = (extractHtmlAttr(attrs, 'type') ?? '').toLowerCase().split(';')[0].trim();
    if (typeAttr && NON_JS_SCRIPT_TYPES.has(typeAttr)) {
      continue;
    }
    if (
      typeAttr &&
      typeAttr !== 'text/javascript' &&
      typeAttr !== 'application/javascript' &&
      typeAttr !== 'application/ecmascript' &&
      typeAttr !== 'text/ecmascript' &&
      typeAttr !== 'module'
    ) {
      continue;
    }

    if (!scriptBody.trim()) continue;

    scriptBlockCount += 1;
    try {
      // Parse-only check: constructs Function without ever calling it.
      new Function(scriptBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCspBlocked =
        err instanceof EvalError ||
        /content security policy|unsafe-eval|code generation from strings/i.test(msg);
      if (isCspBlocked) {
        warnings.push(
          `Skipped inline JS syntax check for script block #${scriptBlockCount} due to strict CSP.`,
        );
        continue;
      }

      const isModuleImportOnly =
        typeAttr === 'module' &&
        /Cannot use import statement outside a module|Unexpected token ['"]export['"]|import declarations may only appear/i.test(
          msg,
        );
      if (isModuleImportOnly) {
        warnings.push(
          `Script block #${scriptBlockCount} uses ES module import/export syntax (line ${openLine}); classic inline <script> is recommended for offline cards.`,
        );
      } else {
        errors.push(`Script block #${scriptBlockCount} (HTML line ${openLine}): ${msg}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim();
}

function asOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  return undefined;
}

function normalizeAccent(value: unknown, fallback: AccentToken = 'paper'): AccentToken {
  const s = asString(value) as AccentToken;
  return VALID_ACCENTS.has(s) ? s : fallback;
}

function normalizeBentoSpan(value: unknown, fallback: BentoSpan = 'square'): BentoSpan {
  const s = asString(value) as BentoSpan;
  return VALID_BENTO_SPANS.has(s) ? s : fallback;
}

function normalizeIcon(value: unknown, fallback: PluginIconKind = 'spark'): PluginIconKind {
  const s = asString(value) as PluginIconKind;
  return VALID_ICONS.has(s) ? s : fallback;
}

function normalizeRenderKind(value: unknown, fallback: CardRenderKind = 'markdown'): CardRenderKind {
  const s = asString(value);
  if (s === 'markdown' || s === 'interactive-html' || s === 'quiz') {
    return s;
  }
  return fallback;
}

function sliceReferenceText(
  ref: LocalReferenceRecord,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const text = ref.extractedText || '';
  const totalChars = text.length;
  const query = asString(args.query);
  const mode = asString(args.mode) || (query ? 'search' : 'chunk');
  const pageStart = asOptionalNumber(args.pageStart);
  const pageEnd = asOptionalNumber(args.pageEnd);
  const maxChars = Math.max(400, Math.min(12_000, Math.floor(asOptionalNumber(args.maxChars) ?? 4000)));
  const offset = Math.max(0, Math.floor(asOptionalNumber(args.offset) ?? 0));

  // Page-based slicing for PDFs with `[Page N]` markers
  if (pageStart !== undefined) {
    const startP = Math.max(1, Math.floor(pageStart));
    const endP = Math.max(startP, Math.floor(pageEnd ?? startP));
    const pageRegex = /\[Page\s+(\d+)\]/gi;
    const markers: Array<{ page: number; index: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = pageRegex.exec(text)) !== null) {
      markers.push({ page: Number(m[1]), index: m.index });
    }
    if (markers.length > 0) {
      const startMarker = markers.find((mk) => mk.page >= startP);
      if (startMarker) {
        const afterEndMarker = markers.find((mk) => mk.page > endP);
        const rawSlice = text.slice(
          startMarker.index,
          afterEndMarker ? afterEndMarker.index : text.length,
        );
        return {
          ok: true,
          refName: ref.name,
          pageStart: startP,
          pageEnd: endP,
          pageCount: ref.pageCount,
          totalChars,
          content: rawSlice.slice(0, maxChars),
          truncated: rawSlice.length > maxChars,
        };
      }
    }
  }

  if (mode === 'toc') {
    const headings = text
      .split(/\r?\n/)
      .filter((line) => /^(\[Page\s+\d+\]|#{1,4}\s+.+)/i.test(line.trim()))
      .slice(0, 40)
      .map((line) => line.trim());
    return {
      ok: true,
      refName: ref.name,
      ext: ref.ext,
      source: ref.source,
      pageCount: ref.pageCount,
      totalChars,
      headings,
      preview: text.slice(0, 1200),
    };
  }

  if (mode === 'search' && query) {
    const lowerText = text.toLowerCase();
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const searchTerms = terms.length > 0 ? terms : [query.toLowerCase()];

    const matches: Array<{ offset: number; snippet: string }> = [];
    const seenOffsets = new Set<number>();

    for (const term of searchTerms) {
      let pos = 0;
      while (matches.length < 8) {
        const found = lowerText.indexOf(term, pos);
        if (found === -1) break;
        const bucket = Math.floor(found / 300);
        if (!seenOffsets.has(bucket)) {
          seenOffsets.add(bucket);
          const start = Math.max(0, found - 160);
          const end = Math.min(text.length, found + term.length + 280);
          matches.push({
            offset: found,
            snippet: text.slice(start, end).trim(),
          });
        }
        pos = found + Math.max(term.length, 200);
      }
    }

    return {
      ok: true,
      refName: ref.name,
      query,
      totalChars,
      matchCount: matches.length,
      matches,
    };
  }

  const chunk = text.slice(offset, offset + maxChars);
  return {
    ok: true,
    refName: ref.name,
    ext: ref.ext,
    pageCount: ref.pageCount,
    offset,
    totalChars,
    hasMore: offset + chunk.length < totalChars,
    nextOffset: offset + chunk.length < totalChars ? offset + chunk.length : null,
    content: chunk,
  };
}

/**
 * Core JSON-schema tool definitions exposed to direct BYOK LLM models in standalone mode.
 */
export function getLocalToolDefinitions(options: { includePluginManagement?: boolean } = {}): DirectToolDefinition[] {
  const tools: DirectToolDefinition[] = [
    {
      name: 'create_card',
      description:
        'Create a new knowledge card in the active or specified plugin. Supports `markdown` (use **bold** and ==highlight==), `interactive-html` (/lab self-contained offline HTML+CSS+JS with MarkLoop notebook aesthetic: #FAF6EC paper, #FFFDF7 surface, 2px solid #1E1D1B, 3px 3px 0 #1E1D1B shadow, no external CDNs, window.LearningBridge?.reportState), and `quiz`. Runs JS syntax validation before saving.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          title: { type: 'string', description: 'Card title.' },
          tag: { type: 'string', description: 'Short category tag (e.g. "Core", "Lab").' },
          summary: { type: 'string', description: 'One-sentence summary of the card.' },
          renderKind: {
            type: 'string',
            enum: ['markdown', 'interactive-html', 'quiz'],
            description: 'Render format: markdown, interactive-html, or quiz.',
          },
          content: {
            type: 'string',
            description: 'Card body (Markdown or 100% offline self-contained HTML+CSS+JS).',
          },
          accent: {
            type: 'string',
            enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'],
            description: 'Card accent color.',
          },
          bentoSpan: {
            type: 'string',
            enum: ['square', 'wide', 'tall', 'feature'],
            description: 'Bento grid span.',
          },
          estimatedMinutes: { type: 'number', description: 'Estimated study minutes (1-60).' },
        },
        required: ['title', 'summary', 'content'],
      },
    },
    {
      name: 'update_card',
      description:
        'Update an existing card (title, tag, summary, content, renderKind, accent, bentoSpan, estimatedMinutes, or pinned). Interactive HTML is syntax-checked before saving.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          cardId: { type: 'string', description: 'Target card ID (defaults to active card).' },
          title: { type: 'string' },
          tag: { type: 'string' },
          summary: { type: 'string' },
          content: { type: 'string' },
          renderKind: { type: 'string', enum: ['markdown', 'interactive-html', 'quiz'] },
          accent: { type: 'string', enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'] },
          bentoSpan: { type: 'string', enum: ['square', 'wide', 'tall', 'feature'] },
          estimatedMinutes: { type: 'number' },
          pinned: { type: 'boolean' },
        },
      },
    },
    {
      name: 'patch_card_html',
      description:
        'Surgically patch an interactive-html or markdown card using multi-edit replacements (`edits`), single replacement (`findText`/`replaceText`), or full rewrite (`newHtml`). Validates inline JS syntax before saving.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          cardId: { type: 'string', description: 'Target card ID (defaults to active card).' },
          findText: { type: 'string', description: 'Exact substring to replace (single-edit mode).' },
          replaceText: { type: 'string', description: 'Replacement text (single-edit mode).' },
          edits: {
            type: 'array',
            description: 'Ordered atomic list of { findText, replaceText } replacements.',
            items: {
              type: 'object',
              properties: {
                findText: { type: 'string' },
                replaceText: { type: 'string' },
              },
              required: ['findText', 'replaceText'],
            },
          },
          newHtml: { type: 'string', description: 'Full card content replacement.' },
          reason: { type: 'string', description: 'Short description of the patch.' },
        },
      },
    },
    {
      name: 'read_card',
      description:
        'Read full or paginated content of a knowledge card (useful before calling patch_card_html).',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          cardId: { type: 'string', description: 'Target card ID (defaults to active card).' },
          offset: { type: 'number', description: 'Character offset to start reading from.' },
          maxChars: { type: 'number', description: 'Maximum characters to return (default 6000).' },
        },
      },
    },
    {
      name: 'add_card_highlight',
      description:
        'Add a colored highlight and optional study note to an excerpt on the active or specified card.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string' },
          cardId: { type: 'string' },
          text: { type: 'string', description: 'Key excerpt from the card to highlight.' },
          color: { type: 'string', enum: ['yellow', 'mint', 'sky', 'coral'] },
          style: { type: 'string', enum: ['highlight', 'underline', 'wavy'] },
          note: { type: 'string', description: 'Optional margin annotation note.' },
        },
        required: ['text'],
      },
    },
    {
      name: 'create_plan',
      description: 'Add a study task to Today Plan Checklist.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Actionable study plan text.' },
          estimatedMinutes: { type: 'number', description: 'Estimated duration in minutes (default 15).' },
          pluginId: { type: 'string' },
          cardId: { type: 'string' },
          dueDate: { type: 'string', description: 'Optional due date (YYYY-MM-DD).' },
        },
        required: ['text'],
      },
    },
    {
      name: 'update_plan',
      description: 'Toggle completion status or update text/duration of an existing study plan item.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Study plan item ID.' },
          done: { type: 'boolean', description: 'Completion flag; omit to toggle.' },
          text: { type: 'string' },
          estimatedMinutes: { type: 'number' },
          dueDate: { type: 'string' },
        },
        required: ['id'],
      },
    },
    {
      name: 'create_sticky',
      description: 'Pin a concise formula, mnemonic, or pitfall note onto the home Sticky Notes wall.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short punchy sticky title.' },
          text: { type: 'string', description: 'Sticky body text.' },
          accent: { type: 'string', enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'] },
          pinned: { type: 'boolean' },
          pluginId: { type: 'string' },
          cardId: { type: 'string' },
        },
        required: ['title', 'text'],
      },
    },
    {
      name: 'update_sticky',
      description:
        'Update an existing sticky note or bind it to a target pluginId/cardId portal link.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Sticky note ID.' },
          title: { type: 'string' },
          text: { type: 'string' },
          accent: { type: 'string', enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'] },
          pinned: { type: 'boolean' },
          pluginId: { type: 'string', description: 'Bind target plugin ID (empty string to unbind).' },
          cardId: { type: 'string', description: 'Bind target card ID (empty string to unbind).' },
        },
        required: ['id'],
      },
    },
    {
      name: 'record_review',
      description:
        'Record an FSRS spaced-repetition review rating for a card (1=Again, 2=Hard, 3=Good, 4=Easy) and compute its next due date.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string' },
          cardId: { type: 'string' },
          rating: {
            type: 'number',
            description: 'FSRS rating: 1 (Again), 2 (Hard), 3 (Good), 4 (Easy).',
          },
        },
        required: ['rating'],
      },
    },
    {
      name: 'search_library',
      description:
        'Search local knowledge cards and enabled imported references by keywords. Pass pluginId="*" to search across all libraries.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query keywords.' },
          pluginId: {
            type: 'string',
            description: 'Plugin ID to search (defaults to active plugin; pass "*" for all libraries).',
          },
          limit: { type: 'number', description: 'Maximum hits to return (default 8).' },
        },
        required: ['query'],
      },
    },
    {
      name: 'read_reference',
      description:
        'Read an excerpt, table of contents, page range, or keyword search matches from an imported local PDF, Markdown, or web reference.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          refName: { type: 'string', description: 'Exact reference filename.' },
          mode: {
            type: 'string',
            enum: ['toc', 'search', 'chunk'],
            description: 'Read mode: toc (outline + preview), search (keyword hits), or chunk (slice).',
          },
          query: { type: 'string', description: 'Keywords to search inside the reference.' },
          pageStart: { type: 'number', description: '1-based start page for PDF references.' },
          pageEnd: { type: 'number', description: '1-based end page for PDF references.' },
          offset: { type: 'number', description: 'Character offset for chunk reading.' },
          maxChars: { type: 'number', description: 'Maximum characters to return (default 4000).' },
        },
        required: ['refName'],
      },
    },
    {
      name: 'ask_user_choices',
      description:
        'Show a structured clickable 2-5 option choice card in chat when the user should pick a direction. Follow up with 1-2 brief sentences and wait for selection.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Clear question for the learner.' },
          options: {
            type: 'array',
            description: '2 to 5 clickable choices.',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: 'Short option label.' },
                description: { type: 'string', description: 'Optional brief explanation.' },
                value: { type: 'string', description: 'Optional exact prompt sent when clicked.' },
              },
              required: ['label'],
            },
          },
        },
        required: ['question', 'options'],
      },
    },
    {
      name: 'update_learner_memory',
      description:
        'Update persistent local learner memory (vault/memory.md) with preferences, goals, or weak spots. Supports mode="append" (deduplicated) or "replace".',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['append', 'replace'],
            description: 'append (deduplicated) or replace (full rewrite).',
          },
          content: { type: 'string', description: 'Markdown content to append or replace.' },
        },
        required: ['content'],
      },
    },
    {
      name: 'create_plugin',
      description: 'Create a new knowledge library plugin in the local workspace.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Full plugin/library name.' },
          shortName: { type: 'string', description: 'Short name (<= 8 chars).' },
          tagline: { type: 'string', description: 'One-sentence study goal or tagline.' },
          icon: {
            type: 'string',
            enum: ['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark'],
          },
          accent: { type: 'string', enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'] },
          tutorPersona: { type: 'string', description: 'Tutor persona description.' },
          systemPrompt: { type: 'string', description: 'Custom domain system prompt.' },
        },
        required: ['name'],
      },
    },
    {
      name: 'update_plugin',
      description: 'Update metadata or tutor persona/systemPrompt of an existing knowledge plugin.',
      parameters: {
        type: 'object',
        properties: {
          pluginId: { type: 'string', description: 'Target plugin ID (defaults to active plugin).' },
          name: { type: 'string' },
          shortName: { type: 'string' },
          tagline: { type: 'string' },
          icon: {
            type: 'string',
            enum: ['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark'],
          },
          accent: { type: 'string', enum: ['cream', 'mint', 'sky', 'lilac', 'coral', 'paper'] },
          tutorPersona: { type: 'string' },
          systemPrompt: { type: 'string' },
        },
      },
    },
  ];

  if (options.includePluginManagement !== false) {
    tools.push({
      name: 'list_plugins',
      description: 'List all local knowledge libraries with their IDs, titles, and card counts.',
      parameters: {
        type: 'object',
        properties: {},
      },
    });
  }

  return tools;
}

const TOOL_NAME_ALIASES: Record<string, string> = {
  create_plan_item: 'create_plan',
  toggle_plan_item: 'update_plan',
  pin_sticky_note: 'create_sticky',
  update_sticky_note: 'update_sticky',
  update_memory: 'update_learner_memory',
  inspect_reference_file: 'read_reference',
};

/**
 * Executes a local tool call against the dependency-injected `LocalAgentHost`
 * and emits exact `state_patch` events understood by `useOSStore.ts`.
 */
export async function executeLocalTool(
  rawToolName: string,
  rawArgs: Record<string, unknown>,
  ctx: LocalToolExecutionContext,
): Promise<Record<string, unknown>> {
  const toolName = TOOL_NAME_ALIASES[rawToolName] ?? rawToolName;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (toolName) {
    case 'list_plugins': {
      const plugins = await ctx.host.listPlugins();
      return {
        ok: true,
        count: plugins.length,
        plugins: plugins.map((p) => {
          const activeCards = p.cards.filter((c) => !c.deletedAt);
          return {
            id: p.id,
            name: p.name,
            shortName: p.shortName,
            tagline: p.tagline,
            cardCount: activeCards.length,
            cards: activeCards.slice(0, 12).map((c) => ({
              id: c.id,
              title: c.title,
              tag: c.tag,
              renderKind: c.renderKind,
            })),
          };
        }),
      };
    }

    case 'create_plugin': {
      const name = asString(args.name);
      if (!name) return { ok: false, error: 'name is required.' };
      const shortName = (asOptionalString(args.shortName) || name).slice(0, 8);
      const created = await ctx.host.createPlugin({
        name,
        shortName,
        tagline: asOptionalString(args.tagline) || `${name} 专属手账学习空间`,
        icon: normalizeIcon(args.icon, 'spark'),
        accent: normalizeAccent(args.accent, 'sky'),
        tutorPersona: asOptionalString(args.tutorPersona) || `${shortName} 实战导师`,
        systemPrompt:
          asOptionalString(args.systemPrompt) ||
          `你是专注「${name}」的漫画手账风学习导师，善于用直观类比、结构化清单和互动练习帮助学习者掌握核心概念。`,
      });

      await ctx.emitStatePatch({
        kind: 'plugin_created',
        pluginId: created.id,
        plugin: created,
        payload: created,
      });

      return { ok: true, pluginId: created.id, name: created.name, plugin: created };
    }

    case 'update_plugin': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      if (!targetPluginId) return { ok: false, error: 'pluginId is required.' };

      const patch: Partial<Omit<KnowledgePluginManifest, 'id' | 'createdAt'>> = {};
      if (asOptionalString(args.name)) patch.name = asString(args.name);
      if (asOptionalString(args.shortName)) patch.shortName = asString(args.shortName);
      if (asOptionalString(args.tagline)) patch.tagline = asString(args.tagline);
      if (asOptionalString(args.icon)) patch.icon = normalizeIcon(args.icon);
      if (asOptionalString(args.accent)) patch.accent = normalizeAccent(args.accent);
      if (asOptionalString(args.tutorPersona)) patch.tutorPersona = asString(args.tutorPersona);
      if (asOptionalString(args.systemPrompt)) patch.systemPrompt = asString(args.systemPrompt);

      const updated = await ctx.host.updatePlugin(targetPluginId, patch);
      if (!updated) return { ok: false, error: `Plugin not found: ${targetPluginId}` };

      await ctx.emitStatePatch({
        kind: 'plugin_updated',
        pluginId: updated.id,
        plugin: updated,
        payload: updated,
      });

      return { ok: true, pluginId: updated.id, name: updated.name, plugin: updated };
    }

    case 'read_card': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const targetCardId = asOptionalString(args.cardId) || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: 'pluginId and cardId are required.' };
      }
      const card = await ctx.host.getCard(targetPluginId, targetCardId);
      if (!card || card.deletedAt) return { ok: false, error: `Card not found: ${targetCardId}` };

      const offset = Math.max(0, Math.floor(asOptionalNumber(args.offset) ?? 0));
      const maxChars = Math.max(400, Math.min(20_000, Math.floor(asOptionalNumber(args.maxChars) ?? 6000)));
      const contentSlice = card.content.slice(offset, offset + maxChars);
      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: card.id,
        title: card.title,
        tag: card.tag,
        renderKind: card.renderKind,
        summary: card.summary,
        totalChars: card.content.length,
        offset,
        hasMore: offset + contentSlice.length < card.content.length,
        content: contentSlice,
      };
    }

    case 'create_card': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: 'pluginId is required (use list_plugins or create_plugin first).' };
      }
      const plugin = await ctx.host.getPlugin(targetPluginId);
      if (!plugin) return { ok: false, error: `Plugin not found: ${targetPluginId}` };

      const title = asString(args.title);
      const summary = asString(args.summary);
      const content = typeof args.content === 'string' ? args.content : '';
      if (!title || !content.trim()) {
        return { ok: false, error: 'title and non-empty content are required.' };
      }

      const renderKind = normalizeRenderKind(args.renderKind, 'markdown');
      let warnings: string[] = [];
      if (renderKind === 'interactive-html') {
        const validation = validateInteractiveHtmlLocal(content);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: 'Interactive HTML contains JavaScript/script-tag syntax errors. Fix the reported lines and call create_card again.',
          };
        }
        warnings = validation.warnings;
      }

      const estMinutes = Math.max(1, Math.min(60, Math.round(asOptionalNumber(args.estimatedMinutes) ?? 5)));
      const originChat: CardOriginChat | undefined = ctx.chatScopeId
        ? {
            scopeId: ctx.chatScopeId,
            ...(ctx.chatSessionId ? { sessionId: ctx.chatSessionId } : {}),
            ...(ctx.originChatLabel ? { label: ctx.originChatLabel } : {}),
          }
        : undefined;
      const created = await ctx.host.createCard(targetPluginId, {
        title,
        tag: asOptionalString(args.tag) || 'AI 沉淀',
        summary: summary || title,
        renderKind,
        content,
        accent: normalizeAccent(args.accent, 'paper'),
        bentoSpan: normalizeBentoSpan(args.bentoSpan, renderKind === 'interactive-html' ? 'wide' : 'square'),
        estimatedMinutes: estMinutes,
        ...(originChat ? { originChat } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'card_created',
        pluginId: targetPluginId,
        cardId: created.id,
        card: created,
        payload: created,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: created.id,
        title: created.title,
        renderKind: created.renderKind,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'update_card': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const targetCardId = asOptionalString(args.cardId) || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: 'pluginId and cardId are required.' };
      }
      const existing = await ctx.host.getCard(targetPluginId, targetCardId);
      if (!existing || existing.deletedAt) return { ok: false, error: `Card not found: ${targetCardId}` };

      const nextRenderKind =
        args.renderKind !== undefined
          ? normalizeRenderKind(args.renderKind, existing.renderKind)
          : existing.renderKind;

      let warnings: string[] = [];
      if (typeof args.content === 'string' && nextRenderKind === 'interactive-html') {
        const validation = validateInteractiveHtmlLocal(args.content);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: 'Interactive HTML syntax check failed; card was not modified. Fix errors and retry.',
          };
        }
        warnings = validation.warnings;
      }

      const patch: Partial<KnowledgeCard> = {};
      if (asOptionalString(args.title)) patch.title = asString(args.title);
      if (asOptionalString(args.tag)) patch.tag = asString(args.tag);
      if (asOptionalString(args.summary)) patch.summary = asString(args.summary);
      if (typeof args.content === 'string' && args.content.trim()) patch.content = args.content;
      if (args.renderKind !== undefined) patch.renderKind = nextRenderKind;
      if (asOptionalString(args.accent)) patch.accent = normalizeAccent(args.accent, existing.accent);
      if (asOptionalString(args.bentoSpan)) {
        patch.bentoSpan = normalizeBentoSpan(args.bentoSpan, existing.bentoSpan);
      }
      const est = asOptionalNumber(args.estimatedMinutes);
      if (est !== undefined) patch.estimatedMinutes = Math.max(1, Math.min(60, Math.round(est)));
      const pinned = asOptionalBoolean(args.pinned);
      if (pinned !== undefined) patch.pinned = pinned;

      const updated = await ctx.host.updateCard(targetPluginId, targetCardId, patch);
      if (!updated) return { ok: false, error: `Failed to update card: ${targetCardId}` };

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        card: updated,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        title: updated.title,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'patch_card_html': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const targetCardId = asOptionalString(args.cardId) || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: 'pluginId and cardId are required.' };
      }
      const existing = await ctx.host.getCard(targetPluginId, targetCardId);
      if (!existing || existing.deletedAt) return { ok: false, error: `Card not found: ${targetCardId}` };

      let nextContent: string;
      let editsApplied = 0;

      if (typeof args.newHtml === 'string' && args.newHtml.length > 0) {
        nextContent = args.newHtml;
        editsApplied = 1;
      } else if (Array.isArray(args.edits) && args.edits.length > 0) {
        let working = existing.content;
        for (let i = 0; i < args.edits.length; i += 1) {
          const item = args.edits[i] as Record<string, unknown>;
          const findText = typeof item?.findText === 'string' ? item.findText : '';
          const replaceText = typeof item?.replaceText === 'string' ? item.replaceText : '';
          if (!findText || !working.includes(findText)) {
            return {
              ok: false,
              failedEditIndex: i,
              error: `Edit #${i + 1} failed: findText was not found in card source. Call read_card to inspect exact text and retry.`,
            };
          }
          working = working.replace(findText, () => replaceText);
          editsApplied += 1;
        }
        nextContent = working;
      } else if (typeof args.findText === 'string' && typeof args.replaceText === 'string') {
        if (!args.findText || !existing.content.includes(args.findText)) {
          return {
            ok: false,
            error: 'findText was not found in card source. Call read_card first and retry.',
          };
        }
        nextContent = existing.content.replace(args.findText, () => args.replaceText as string);
        editsApplied = 1;
      } else {
        return {
          ok: false,
          error: 'Provide edits[], findText+replaceText, or newHtml.',
        };
      }

      let warnings: string[] = [];
      if (existing.renderKind === 'interactive-html') {
        const validation = validateInteractiveHtmlLocal(nextContent);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: 'Patched interactive HTML has JavaScript syntax errors; patch aborted.',
          };
        }
        warnings = validation.warnings;
      }

      const updated = await ctx.host.updateCard(targetPluginId, targetCardId, {
        content: nextContent,
      });
      if (!updated) return { ok: false, error: `Failed to patch card ${targetCardId}` };

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        card: updated,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        title: updated.title,
        editsApplied,
        reason: asOptionalString(args.reason) || 'AI patched card',
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'add_card_highlight': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const targetCardId = asOptionalString(args.cardId) || ctx.cardId;
      const text = asString(args.text);
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: 'pluginId and cardId are required.' };
      }
      if (!text) return { ok: false, error: 'text is required.' };

      const existing = await ctx.host.getCard(targetPluginId, targetCardId);
      if (!existing || existing.deletedAt) return { ok: false, error: `Card not found: ${targetCardId}` };

      const colorCandidate = asString(args.color) as CardHighlight['color'];
      const color: CardHighlight['color'] = VALID_HIGHLIGHT_COLORS.has(colorCandidate)
        ? colorCandidate
        : 'yellow';
      const styleCandidate = asString(args.style) as NonNullable<CardHighlight['style']>;
      const style: CardHighlight['style'] = VALID_HIGHLIGHT_STYLES.has(styleCandidate)
        ? styleCandidate
        : 'highlight';
      const note = asOptionalString(args.note);

      const currentHighlights = Array.isArray(existing.highlights) ? existing.highlights : [];
      const duplicate = currentHighlights.find(
        (h) => h.text.trim().toLowerCase() === text.toLowerCase(),
      );

      if (duplicate) {
        return {
          ok: true,
          pluginId: targetPluginId,
          cardId: existing.id,
          highlight: duplicate,
          deduplicated: true,
        };
      }

      const newHighlight: CardHighlight = {
        id: `hl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        text: text.slice(0, 600),
        color,
        style,
        ...(note ? { note: note.slice(0, 400) } : {}),
        createdAt: new Date().toISOString(),
      };

      const updated = await ctx.host.updateCard(targetPluginId, targetCardId, {
        highlights: [...currentHighlights, newHighlight],
      });
      if (!updated) return { ok: false, error: `Failed to save highlight on ${targetCardId}` };

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        card: updated,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        highlight: newHighlight,
        deduplicated: false,
      };
    }

    case 'create_plan': {
      const text = asString(args.text);
      if (!text) return { ok: false, error: 'text is required.' };
      const targetPluginId = asOptionalString(args.pluginId) ?? (ctx.pluginId || undefined);
      const targetCardId = asOptionalString(args.cardId) ?? (ctx.cardId || undefined);
      const estimatedMinutes = Math.max(
        1,
        Math.min(240, Math.round(asOptionalNumber(args.estimatedMinutes) ?? 15)),
      );
      const dueDate = asOptionalString(args.dueDate);

      const created = await ctx.host.createPlan({
        text,
        done: false,
        estimatedMinutes,
        ...(targetPluginId ? { pluginId: targetPluginId } : {}),
        ...(targetCardId ? { cardId: targetCardId } : {}),
        ...(dueDate ? { dueDate } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'plan_created',
        pluginId: created.pluginId,
        cardId: created.cardId,
        plan: created,
        payload: created,
      });

      return { ok: true, planId: created.id, plan: created };
    }

    case 'update_plan': {
      const id = asString(args.id);
      if (!id) return { ok: false, error: 'id is required.' };
      const plans = await ctx.host.listPlans();
      const existing = plans.find((p) => p.id === id);
      if (!existing) return { ok: false, error: `Plan not found: ${id}` };

      const doneArg = asOptionalBoolean(args.done);
      const patch: Partial<StudyPlanItem> = {
        done: doneArg !== undefined ? doneArg : !existing.done,
      };
      if (asOptionalString(args.text)) patch.text = asString(args.text);
      const est = asOptionalNumber(args.estimatedMinutes);
      if (est !== undefined) patch.estimatedMinutes = Math.max(1, Math.min(240, Math.round(est)));
      if (asOptionalString(args.dueDate)) patch.dueDate = asString(args.dueDate);

      const updated = await ctx.host.updatePlan(id, patch);
      if (!updated) return { ok: false, error: `Failed to update plan ${id}` };

      await ctx.emitStatePatch({
        kind: 'plan_updated',
        pluginId: updated.pluginId,
        cardId: updated.cardId,
        plan: updated,
        payload: updated,
      });

      return { ok: true, plan: updated };
    }

    case 'create_sticky': {
      const title = asString(args.title);
      const text = asString(args.text);
      if (!title || !text) return { ok: false, error: 'title and text are required.' };

      const targetPluginId = asOptionalString(args.pluginId) ?? (ctx.pluginId || undefined);
      const targetCardId = asOptionalString(args.cardId) ?? (ctx.cardId || undefined);
      const pinned = asOptionalBoolean(args.pinned);

      const created = await ctx.host.createSticky({
        title,
        text,
        accent: normalizeAccent(args.accent, 'cream'),
        ...(pinned !== undefined ? { pinned } : {}),
        ...(targetPluginId ? { pluginId: targetPluginId } : {}),
        ...(targetCardId ? { cardId: targetCardId } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'sticky_created',
        pluginId: created.pluginId,
        cardId: created.cardId,
        sticky: created,
        payload: created,
      });

      return { ok: true, stickyId: created.id, title: created.title, sticky: created };
    }

    case 'update_sticky': {
      const id = asString(args.id);
      if (!id) return { ok: false, error: 'id is required.' };

      const patch: Partial<StickyNote> = {};
      if (asOptionalString(args.title)) patch.title = asString(args.title);
      if (typeof args.text === 'string') patch.text = args.text;
      if (asOptionalString(args.accent)) patch.accent = normalizeAccent(args.accent, 'cream');
      const pinned = asOptionalBoolean(args.pinned);
      if (pinned !== undefined) patch.pinned = pinned;
      if (args.pluginId !== undefined) {
        patch.pluginId = typeof args.pluginId === 'string' && args.pluginId.trim()
          ? args.pluginId.trim()
          : undefined;
      }
      if (args.cardId !== undefined) {
        patch.cardId = typeof args.cardId === 'string' && args.cardId.trim()
          ? args.cardId.trim()
          : undefined;
      }

      const updated = await ctx.host.updateSticky(id, patch);
      if (!updated) return { ok: false, error: `Sticky note not found: ${id}` };

      await ctx.emitStatePatch({
        kind: 'sticky_updated',
        pluginId: updated.pluginId,
        cardId: updated.cardId,
        sticky: updated,
        payload: updated,
      });

      return { ok: true, stickyId: updated.id, title: updated.title, sticky: updated };
    }

    case 'record_review': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const targetCardId = asOptionalString(args.cardId) || ctx.cardId;
      const rawRating = asOptionalNumber(args.rating);
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: 'pluginId and cardId are required.' };
      }
      if (rawRating !== 1 && rawRating !== 2 && rawRating !== 3 && rawRating !== 4) {
        return { ok: false, error: 'rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy).' };
      }

      const card = await ctx.host.getCard(targetPluginId, targetCardId);
      if (!card || card.deletedAt) return { ok: false, error: `Card not found: ${targetCardId}` };

      const nextFsrs = scheduleFsrsReview(card.fsrs, rawRating as FSRSRating, new Date());
      const updated = await ctx.host.updateCard(targetPluginId, targetCardId, {
        fsrs: nextFsrs,
      });
      if (!updated) return { ok: false, error: `Failed to save FSRS state for ${targetCardId}` };

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        card: updated,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        rating: rawRating,
        fsrs: updated.fsrs,
      };
    }

    case 'search_library': {
      const query = asString(args.query);
      if (!query) return { ok: false, error: 'query is required.' };
      const scope = asOptionalString(args.pluginId) || ctx.pluginId || '*';
      const limit = Math.max(1, Math.min(20, Math.round(asOptionalNumber(args.limit) ?? 8)));

      const hits = await ctx.host.searchLocalLibrary(scope, query, limit);
      const enabledSet =
        ctx.enabledRefNames && scope !== '*' ? new Set(ctx.enabledRefNames) : null;
      const filtered = enabledSet
        ? hits.filter((h) => h.kind !== 'reference' || !h.refName || enabledSet.has(h.refName))
        : hits;

      return {
        ok: true,
        scope,
        query,
        count: filtered.length,
        results: filtered.map((hit, idx) => ({
          citationIndex: idx + 1,
          citation: `[${idx + 1}: ${hit.refName || hit.title}${hit.location ? ` · ${hit.location}` : ''}]`,
          ...hit,
        })),
      };
    }

    case 'read_reference': {
      const targetPluginId = asOptionalString(args.pluginId) || ctx.pluginId;
      const refName = asString(args.refName);
      if (!targetPluginId || !refName) {
        return { ok: false, error: 'pluginId and refName are required.' };
      }

      let ref: LocalReferenceRecord | null = null;
      if (ctx.host.getReference) {
        ref = await ctx.host.getReference(targetPluginId, refName);
      }
      if (!ref) {
        const refs = await ctx.host.listReferences(targetPluginId);
        ref =
          refs.find((r) => r.name === refName || r.filename === refName) ??
          refs.find((r) => r.name.toLowerCase() === refName.toLowerCase()) ??
          null;
      }

      if (!ref) {
        return { ok: false, error: `Reference not found: ${refName}` };
      }

      return sliceReferenceText(ref, args);
    }

    case 'ask_user_choices': {
      const question = asString(args.question).slice(0, 300);
      const rawOptions = Array.isArray(args.options) ? args.options : [];
      const options = rawOptions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const label = asString(item.label).slice(0, 80);
          const description = asOptionalString(item.description)?.slice(0, 180);
          const value = asOptionalString(item.value)?.slice(0, 300);
          return {
            label,
            ...(description ? { description } : {}),
            ...(value ? { value } : {}),
          };
        })
        .filter((opt) => opt.label.length > 0)
        .slice(0, 5);

      if (!question || options.length < 2) {
        return { ok: false, error: 'question and at least 2 non-empty options are required.' };
      }

      const prompt: ChatChoicePrompt = { question, options };
      ctx.onChoicePrompt?.(prompt);

      return {
        ok: true,
        choicePrompt: prompt,
        note: 'Choice card presented to the learner. Wrap up briefly and wait for their selection.',
      };
    }

    case 'update_learner_memory': {
      const mode = asString(args.mode) === 'replace' ? 'replace' : 'append';
      const rawContent = typeof args.content === 'string' ? args.content : '';
      const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();
      const current = await ctx.host.getLearnerMemory();

      let nextContent: string;
      if (mode === 'replace') {
        nextContent = norm(rawContent);
      } else {
        const addition = norm(rawContent);
        if (!addition) {
          return {
            ok: false,
            error: 'append mode requires non-empty content; use mode="replace" with empty string to clear.',
          };
        }
        const existingNorm = norm(current.content);
        if (existingNorm && existingNorm.includes(addition)) {
          return {
            ok: true,
            mode: 'append',
            deduplicated: true,
            content: current.content,
            updatedAt: current.updatedAt,
          };
        }
        nextContent = existingNorm ? `${existingNorm}\n\n${addition}` : addition;
      }

      const saved = await ctx.host.saveLearnerMemory(nextContent);
      await ctx.emitStatePatch({
        kind: 'memory_updated',
        payload: saved,
      });

      return {
        ok: true,
        mode,
        deduplicated: false,
        content: saved.content,
        updatedAt: saved.updatedAt,
      };
    }

    default:
      return { ok: false, error: `Unknown local tool: ${rawToolName}` };
  }
}
