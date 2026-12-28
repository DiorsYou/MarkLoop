import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type ExtractMode = 'toc' | 'search' | 'chunk';

export interface TocEntry {
  level: number;
  title: string;
  page?: number;
  chapter?: number;
  sheet?: string;
  offset?: number;
  chars?: number;
  headers?: string[];
}

export interface SearchMatchEntry {
  location: string;
  offset: number;
  snippet: string;
  page?: number;
  chapter?: number;
  sheet?: string;
}

export interface ExtractedReferenceResult {
  ok: boolean;
  mode: ExtractMode;
  filename: string;
  ext: string;
  sizeBytes?: number;
  parser: string;
  title?: string | null;
  pageCount?: number;
  chapterCount?: number;
  sheetCount?: number;
  pageStart?: number;
  pageEnd?: number;
  nextPage?: number | null;
  toc?: TocEntry[];
  outline: string[];
  query?: string;
  matchCount?: number;
  matches?: SearchMatchEntry[];
  totalChars: number;
  offset: number;
  returnedChars: number;
  hasMore: boolean;
  nextOffset: number | null;
  text: string;
  mediaMeta?: Record<string, unknown>;
  hint?: string;
  error?: string;
}

export interface FileExtractorOptions {
  mode?: ExtractMode;
  query?: string;
  pageStart?: number;
  pageEnd?: number;
  offset?: number;
  maxChars?: number;
}

/**
 * Pluggable file extraction adapter interface.
 * New file formats or parsers (e.g., OCR, Whisper audio, Parquet) can register cleanly via `ExtractorRegistry`.
 */
export interface FileExtractorProvider {
  name: string;
  extensions: string[];
  priority?: number;
  supports(ext: string): boolean;
  extract(diskPath: string, options: FileExtractorOptions): Promise<ExtractedReferenceResult>;
}

const MAX_CHUNK_CHARS = 8000;

function resolveExtractorScriptPath(): string {
  const envOverride = process.env.PYTHON_EXTRACTOR_PATH?.trim();
  const candidates = [
    ...(envOverride ? [path.resolve(envOverride)] : []),
    path.resolve(__dirname, 'extract_file.py'),
    path.resolve(__dirname, '../../src/harness/extract_file.py'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

function normalizeResult(
  raw: Partial<ExtractedReferenceResult>,
  fallbackMeta: { filename: string; ext: string; mode: ExtractMode; offset: number },
): ExtractedReferenceResult {
  return {
    ok: Boolean(raw.ok),
    mode: raw.mode ?? fallbackMeta.mode,
    filename: raw.filename ?? fallbackMeta.filename,
    ext: raw.ext ?? fallbackMeta.ext,
    ...(raw.sizeBytes !== undefined ? { sizeBytes: raw.sizeBytes } : {}),
    parser: raw.parser ?? 'unknown',
    ...(raw.title !== undefined ? { title: raw.title } : {}),
    ...(raw.pageCount !== undefined ? { pageCount: raw.pageCount } : {}),
    ...(raw.chapterCount !== undefined ? { chapterCount: raw.chapterCount } : {}),
    ...(raw.sheetCount !== undefined ? { sheetCount: raw.sheetCount } : {}),
    ...(raw.pageStart !== undefined ? { pageStart: raw.pageStart } : {}),
    ...(raw.pageEnd !== undefined ? { pageEnd: raw.pageEnd } : {}),
    ...(raw.nextPage !== undefined ? { nextPage: raw.nextPage } : {}),
    ...(raw.toc !== undefined ? { toc: raw.toc } : {}),
    outline: Array.isArray(raw.outline) ? raw.outline : [],
    ...(raw.query !== undefined ? { query: raw.query } : {}),
    ...(raw.matchCount !== undefined ? { matchCount: raw.matchCount } : {}),
    ...(raw.matches !== undefined ? { matches: raw.matches } : {}),
    totalChars: typeof raw.totalChars === 'number' ? raw.totalChars : 0,
    offset: typeof raw.offset === 'number' ? raw.offset : fallbackMeta.offset,
    returnedChars: typeof raw.returnedChars === 'number' ? raw.returnedChars : 0,
    hasMore: Boolean(raw.hasMore),
    nextOffset: raw.nextOffset ?? null,
    text: typeof raw.text === 'string' ? raw.text : '',
    ...(raw.mediaMeta !== undefined ? { mediaMeta: raw.mediaMeta } : {}),
    ...(raw.hint !== undefined ? { hint: raw.hint } : {}),
    ...(raw.error !== undefined ? { error: raw.error } : {}),
  };
}

export const pythonUniversalExtractor: FileExtractorProvider = {
  name: 'python-universal',
  extensions: [
    '.pdf',
    '.docx',
    '.xlsx',
    '.epub',
    '.html',
    '.htm',
    '.csv',
    '.tsv',
    '.json',
    '.md',
    '.txt',
    '.srt',
    '.vtt',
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
    '*',
  ],
  priority: 100,
  supports(): boolean {
    return true;
  },
  async extract(diskPath: string, options: FileExtractorOptions): Promise<ExtractedReferenceResult> {
    const mode: ExtractMode = options.mode ?? 'chunk';
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const maxChars = Math.max(200, Math.min(MAX_CHUNK_CHARS, Math.floor(options.maxChars ?? 6000)));
    const scriptPath = resolveExtractorScriptPath();
    const filename = path.basename(diskPath);
    const ext = path.extname(diskPath).toLowerCase();

    if (!fs.existsSync(diskPath)) {
      return normalizeResult(
        { ok: false, parser: 'python-universal', error: `File not found: ${diskPath}` },
        { filename, ext, mode, offset },
      );
    }

    const cliArgs = [
      scriptPath,
      diskPath,
      '--mode',
      mode,
      '--offset',
      String(offset),
      '--max-chars',
      String(maxChars),
    ];
    if (options.query) {
      cliArgs.push('--query', options.query);
    }
    if (options.pageStart !== undefined && Number.isFinite(options.pageStart)) {
      cliArgs.push('--page-start', String(Math.max(1, Math.floor(options.pageStart))));
    }
    if (options.pageEnd !== undefined && Number.isFinite(options.pageEnd)) {
      cliArgs.push('--page-end', String(Math.max(1, Math.floor(options.pageEnd))));
    }

    const pythonCommands: Array<{ cmd: string; prefixArgs: string[] }> =
      process.platform === 'win32'
        ? [
            { cmd: 'python', prefixArgs: [] },
            { cmd: 'py', prefixArgs: ['-3'] },
            { cmd: 'python3', prefixArgs: [] },
          ]
        : [
            { cmd: 'python3', prefixArgs: [] },
            { cmd: 'python', prefixArgs: [] },
          ];

    let lastErr = 'Python interpreter unavailable';

    for (const { cmd, prefixArgs } of pythonCommands) {
      try {
        const { stdout } = await execFileAsync(cmd, [...prefixArgs, ...cliArgs], {
          timeout: 25_000,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            PYTHONUTF8: '1',
          },
        });
        const parsed = JSON.parse(stdout.trim()) as Partial<ExtractedReferenceResult>;
        return normalizeResult(parsed, { filename, ext, mode, offset });
      } catch (err) {
        const maybeStdout = (err as { stdout?: string })?.stdout;
        if (typeof maybeStdout === 'string' && maybeStdout.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(maybeStdout.trim()) as Partial<ExtractedReferenceResult>;
            return normalizeResult(parsed, { filename, ext, mode, offset });
          } catch {
            // fall through
          }
        }
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    return normalizeResult(
      { ok: false, parser: 'python-universal', error: lastErr },
      { filename, ext, mode, offset },
    );
  },
};

const NODE_TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.srt',
  '.vtt',
  '.csv',
  '.tsv',
  '.json',
  '.html',
  '.htm',
  '.ipynb',
  '.tex',
  '.bib',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.sql',
  '.log',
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
]);

export const nodePlainTextExtractor: FileExtractorProvider = {
  name: 'node-plain-text',
  extensions: Array.from(NODE_TEXT_EXTENSIONS),
  priority: 10,
  supports(ext: string): boolean {
    return NODE_TEXT_EXTENSIONS.has(ext.toLowerCase());
  },
  async extract(diskPath: string, options: FileExtractorOptions): Promise<ExtractedReferenceResult> {
    const mode: ExtractMode = options.mode ?? 'chunk';
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const maxChars = Math.max(200, Math.min(MAX_CHUNK_CHARS, Math.floor(options.maxChars ?? 6000)));
    const filename = path.basename(diskPath);
    const ext = path.extname(diskPath).toLowerCase();

    if (!fs.existsSync(diskPath)) {
      return normalizeResult(
        { ok: false, parser: 'node-plain-text', error: `File not found: ${diskPath}` },
        { filename, ext, mode, offset },
      );
    }

    const sizeBytes = fs.statSync(diskPath).size;
    const raw = fs.readFileSync(diskPath, 'utf8');
    let title: string | null = null;
    const toc: TocEntry[] = [];

    const fullText =
      ext === '.html' || ext === '.htm'
        ? (() => {
            const tMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
            if (tMatch) title = tMatch[1].replace(/\s+/g, ' ').trim();
            return raw
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
              .replace(/<[^>]+>/g, '\n')
              .replace(/\n{3,}/g, '\n\n')
              .trim();
          })()
        : raw;

    const lines = fullText.split('\n');
    let cursor = 0;
    for (const line of lines) {
      const m = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (m && toc.length < 60) {
        toc.push({ level: m[1].length, title: m[2].trim().slice(0, 100), offset: cursor });
      }
      cursor += line.length + 1;
    }

    if (mode === 'toc') {
      return normalizeResult(
        {
          ok: true,
          mode: 'toc',
          sizeBytes,
          parser: 'node-plain-text',
          title,
          totalChars: fullText.length,
          toc,
          outline: toc.map((t) => t.title),
        },
        { filename, ext, mode, offset: 0 },
      );
    }

    if (mode === 'search') {
      const q = (options.query ?? '').trim().toLowerCase();
      const matches: SearchMatchEntry[] = [];
      if (q) {
        const lower = fullText.toLowerCase();
        let pos = 0;
        while (matches.length < 8) {
          const idx = lower.indexOf(q, pos);
          if (idx === -1) break;
          const start = Math.max(0, idx - 110);
          const end = Math.min(fullText.length, idx + 150);
          matches.push({
            location: filename,
            offset: idx,
            snippet: fullText.slice(start, end).replace(/\s+/g, ' ').trim(),
          });
          pos = idx + Math.max(q.length, 180);
        }
      }
      return normalizeResult(
        {
          ok: true,
          mode: 'search',
          sizeBytes,
          parser: 'node-plain-text',
          title,
          totalChars: fullText.length,
          query: options.query ?? '',
          matchCount: matches.length,
          matches,
        },
        { filename, ext, mode, offset: 0 },
      );
    }

    const safeOffset = Math.max(0, Math.min(offset, fullText.length));
    const sliced = fullText.slice(safeOffset, safeOffset + maxChars);
    const nextOffset = safeOffset + sliced.length;
    const hasMore = nextOffset < fullText.length;

    return normalizeResult(
      {
        ok: true,
        mode: 'chunk',
        sizeBytes,
        parser: 'node-plain-text',
        title,
        outline: toc.map((t) => t.title),
        totalChars: fullText.length,
        offset: safeOffset,
        returnedChars: sliced.length,
        hasMore,
        nextOffset: hasMore ? nextOffset : null,
        text: sliced,
      },
      { filename, ext, mode, offset: safeOffset },
    );
  },
};

export class ExtractorRegistry {
  private readonly providers = new Map<string, FileExtractorProvider>();

  registerExtractor(provider: FileExtractorProvider): this {
    this.providers.set(provider.name, provider);
    return this;
  }

  unregisterExtractor(name: string): boolean {
    return this.providers.delete(name);
  }

  listExtractors(): Array<{ name: string; extensions: string[]; priority: number }> {
    return Array.from(this.providers.values())
      .map((p) => ({
        name: p.name,
        extensions: [...p.extensions],
        priority: p.priority ?? 0,
      }))
      .sort((a, b) => b.priority - a.priority);
  }

  resolveExtractors(ext: string): FileExtractorProvider[] {
    const normalizedExt = ext.toLowerCase();
    return Array.from(this.providers.values())
      .filter((p) => p.supports(normalizedExt))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  async extract(
    diskPath: string,
    options: FileExtractorOptions = {},
  ): Promise<ExtractedReferenceResult> {
    const filename = path.basename(diskPath);
    const ext = path.extname(diskPath).toLowerCase();
    const candidates = this.resolveExtractors(ext);

    let lastResult: ExtractedReferenceResult | null = null;
    for (const provider of candidates) {
      const res = await provider.extract(diskPath, options);
      if (res.ok) {
        return res;
      }
      lastResult = res;
    }

    return (
      lastResult ??
      normalizeResult(
        {
          ok: false,
          parser: 'none',
          error: `No extractor registered for extension "${ext}"`,
        },
        { filename, ext, mode: options.mode ?? 'chunk', offset: options.offset ?? 0 },
      )
    );
  }
}

export function createDefaultExtractorRegistry(): ExtractorRegistry {
  return new ExtractorRegistry()
    .registerExtractor(pythonUniversalExtractor)
    .registerExtractor(nodePlainTextExtractor);
}

export const defaultExtractorRegistry = createDefaultExtractorRegistry();

export async function extractReferenceFile(
  diskPath: string,
  options: FileExtractorOptions = {},
  registry: ExtractorRegistry = defaultExtractorRegistry,
): Promise<ExtractedReferenceResult> {
  return registry.extract(diskPath, options);
}
