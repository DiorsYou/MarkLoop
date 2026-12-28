import { getDocument } from 'pdfjs-dist';
import type { ForgePluginRequest, LocalReferenceRecord } from '@learning-os/shared';
// Ensures GlobalWorkerOptions.workerSrc is configured to the locally bundled offline worker
import '../lib/pdfLoader';
import {
  getReferenceBlob,
  getVideoFrameBlob,
  makeReferenceKey,
  makeVideoFrameBlobKey,
  saveReference,
} from './localDb';

const MAX_PDF_EXTRACT_PAGES = 200;
const MAX_PDF_EXTRACT_CHARS = 300_000;
const MAX_TEXT_EXTRACT_CHARS = 300_000;
const MAX_WEB_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_WEB_SNAPSHOT_CHARS = 180_000;
const DEFAULT_WEB_TIMEOUT_MS = 15_000;

const TEXT_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.htm',
  '.srt',
  '.vtt',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.py',
  '.java',
  '.kt',
  '.swift',
  '.go',
  '.rs',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.css',
  '.scss',
  '.less',
  '.toml',
  '.ini',
  '.env',
  '.log',
  '.tex',
  '.org',
  '.rst',
]);

const HTML_EXTS = new Set(['.html', '.htm']);

const MEDIA_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.bmp',
  '.avif',
  '.ico',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.flac',
  '.aac',
  '.opus',
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.avi',
]);

const EXT_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.srt': 'text/plain',
  '.vtt': 'text/vtt',
  '.js': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.py': 'text/x-python',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

export type LocalWebSourceKind = 'webpage' | 'llms-txt' | 'github';

export interface WebFetchTextResult {
  ok?: boolean;
  status?: number;
  text: string;
  contentType?: string;
}

/**
 * Injectable web text fetcher so Wave 2 can pass `DirectHttpTransport.fetchUrlTextDirect`
 * for zero-CORS Android APK imports, while defaulting cleanly to browser `fetch`.
 */
export type WebFetchTextFn = (
  url: string,
  init?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<string | WebFetchTextResult>;

// -------------------- File Name & Classification Helpers --------------------

function sanitizeFilename(rawName: string): string {
  const base = (rawName || 'reference')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.trim();
  const cleaned = (base || 'reference')
    .replace(/[<>:"|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 140) || 'reference';
}

function extractExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx).toLowerCase();
}

function inferMimeType(ext: string, fallbackType?: string): string {
  if (fallbackType && fallbackType.trim()) return fallbackType.trim();
  return EXT_MIME_MAP[ext] || 'application/octet-stream';
}

function isPdfFile(ext: string, mimeType: string): boolean {
  return ext === '.pdf' || mimeType.toLowerCase() === 'application/pdf';
}

function isMediaFile(ext: string, mimeType: string): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith('image/') ||
    lowerMime.startsWith('audio/') ||
    lowerMime.startsWith('video/')
  ) {
    return true;
  }
  return MEDIA_EXTS.has(ext);
}

function isTextFile(ext: string, mimeType: string): boolean {
  if (TEXT_EXTS.has(ext)) return true;
  const lowerMime = mimeType.toLowerCase();
  return (
    lowerMime.startsWith('text/') ||
    lowerMime === 'application/json' ||
    lowerMime === 'application/xml' ||
    lowerMime === 'application/javascript' ||
    lowerMime === 'application/typescript'
  );
}

function cleanPlainText(raw: string, maxChars = MAX_TEXT_EXTRACT_CHARS): string {
  const normalized = raw
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars)}\n\n[Truncated at ${maxChars.toLocaleString()} characters]`;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

// -------------------- HTML -> Clean Markdown --------------------

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    });
}

export function extractCleanHtmlToMarkdown(
  html: string,
  fallbackTitle = 'document',
): { title: string; markdown: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    decodeHtmlEntities(titleMatch ? titleMatch[1] : '')
      .replace(/\s+/g, ' ')
      .trim() || fallbackTitle;

  let body = html;
  const mainMatch = /<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(html);
  if (mainMatch && mainMatch[1].length > 300) {
    body = mainMatch[1];
  } else {
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    if (bodyMatch) body = bodyMatch[1];
  }

  body = body
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '\n')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '\n')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Preserve preformatted code blocks
  body = body.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
  });

  // Preserve headings H1..H4
  for (let level = 1; level <= 4; level++) {
    const re = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
    body = body.replace(re, (_m, inner: string) => {
      const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      return clean ? `\n\n${'#'.repeat(level)} ${clean}\n\n` : '\n';
    });
  }

  body = body
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
      const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      return clean ? `\n- ${clean}` : '';
    })
    .replace(/<\/?(?:p|div|section|br|hr|tr|blockquote|dt|dd)[^>]*>/gi, '\n')
    .replace(/<\/?(?:td|th)[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '');

  body = decodeHtmlEntities(body);

  const lines = body.split('\n').map((ln) => ln.replace(/[ \t]+/g, ' ').trim());
  const compact: string[] = [];
  let prevBlank = false;
  for (const ln of lines) {
    if (!ln) {
      if (!prevBlank && compact.length > 0) {
        compact.push('');
      }
      prevBlank = true;
    } else {
      compact.push(ln);
      prevBlank = false;
    }
  }

  return {
    title,
    markdown: compact.join('\n').trim(),
  };
}

// -------------------- Offline PDF Text Extraction (pdfjs-dist) --------------------

export interface PdfExtractionResult {
  pageCount: number;
  extractedText: string;
  truncated: boolean;
}

/**
 * Extracts per-page text (`[Page N]\n...`) from a local PDF Blob using the bundled
 * offline `pdfjs-dist` worker, enforcing page & character caps to avoid mobile OOM.
 */
export async function extractPdfTextFromBlob(blob: Blob): Promise<PdfExtractionResult> {
  const arrayBuffer = await blob.arrayBuffer();
  const loadingTask = getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true,
    isEvalSupported: false,
  });

  let pdfDoc: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const pagesToRead = Math.min(totalPages, MAX_PDF_EXTRACT_PAGES);
    const parts: string[] = [];
    let charCount = 0;
    let truncated = totalPages > MAX_PDF_EXTRACT_PAGES;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      let pageText = '';
      try {
        const page = await pdfDoc.getPage(pageNum);
        const content = await page.getTextContent();
        const chunks: string[] = [];
        for (const item of content.items) {
          if ('str' in item && typeof item.str === 'string') {
            chunks.push(item.str);
            if ('hasEOL' in item && item.hasEOL) {
              chunks.push('\n');
            } else {
              chunks.push(' ');
            }
          }
        }
        pageText = chunks
          .join('')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/[ \t]{2,}/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        page.cleanup();
      } catch {
        pageText = '';
      }

      if (!pageText) continue;

      const block = `[Page ${pageNum}]\n${pageText}`;
      const remaining = MAX_PDF_EXTRACT_CHARS - charCount;
      if (remaining <= 0) {
        truncated = true;
        break;
      }

      if (block.length > remaining) {
        parts.push(block.slice(0, remaining));
        charCount += remaining;
        truncated = true;
        break;
      }

      parts.push(block);
      charCount += block.length + 2;
    }

    let extractedText = parts.join('\n\n').trim();
    if (truncated && extractedText) {
      extractedText += `\n\n[Truncated PDF text extraction: read up to ${pagesToRead} of ${totalPages} pages]`;
    }

    return {
      pageCount: totalPages,
      extractedText,
      truncated,
    };
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    } else {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

// -------------------- Local File & Base64 Importers --------------------

async function importSingleBlobOrFile(
  pluginId: string,
  name: string,
  blob: Blob,
  mimeHint?: string,
): Promise<LocalReferenceRecord> {
  const safeName = sanitizeFilename(name);
  const ext = extractExtension(safeName);
  const mimeType = inferMimeType(ext, mimeHint || blob.type);
  const now = new Date().toISOString();
  const key = makeReferenceKey(pluginId, safeName);

  // 1. PDF: store raw Blob in lazy `blobs` store + extract bounded per-page text
  if (isPdfFile(ext, mimeType)) {
    let pageCount: number | undefined;
    let extractedText = '';
    try {
      const pdfInfo = await extractPdfTextFromBlob(blob);
      pageCount = pdfInfo.pageCount;
      extractedText = pdfInfo.extractedText;
    } catch {
      // Still persist the PDF binary so PdfReaderSurface can open it even if text extraction fails
      extractedText = '';
    }

    const record: LocalReferenceRecord = {
      key,
      pluginId,
      name: safeName,
      filename: safeName,
      ext: ext || '.pdf',
      mimeType: 'application/pdf',
      size: blob.size,
      source: 'uploaded',
      enabled: true,
      extractedText,
      ...(pageCount !== undefined ? { pageCount } : {}),
      hasBlob: true,
      uploadedAt: now,
      modifiedAt: now,
    };
    const saved = await saveReference(record, blob);
    objectUrlManager.revokeReferenceBlobUrl(pluginId, safeName);
    return saved;
  }

  // 2. Text / Code / Markdown / CSV / JSON / HTML / SRT / VTT: store clean text only (no duplicate blob!)
  if (isTextFile(ext, mimeType) && !isMediaFile(ext, mimeType)) {
    const rawText = await blob.text();
    const cleaned = HTML_EXTS.has(ext)
      ? cleanPlainText(extractCleanHtmlToMarkdown(rawText, safeName).markdown)
      : cleanPlainText(rawText);

    const record: LocalReferenceRecord = {
      key,
      pluginId,
      name: safeName,
      filename: safeName,
      ext,
      mimeType,
      size: blob.size || utf8ByteLength(rawText),
      source: 'uploaded',
      enabled: true,
      extractedText: cleaned,
      hasBlob: false,
      uploadedAt: now,
      modifiedAt: now,
    };
    return saveReference(record);
  }

  // 3. Images / Audio / Video (or other binaries): store raw Blob in `blobs` + metadata in `references`
  const record: LocalReferenceRecord = {
    key,
    pluginId,
    name: safeName,
    filename: safeName,
    ext,
    mimeType,
    size: blob.size,
    source: 'uploaded',
    enabled: true,
    extractedText: '',
    hasBlob: true,
    uploadedAt: now,
    modifiedAt: now,
  };
  const saved = await saveReference(record, blob);
  objectUrlManager.revokeReferenceBlobUrl(pluginId, safeName);
  return saved;
}

/**
 * First-class standalone mobile/web local file importer.
 * Handles PDFs (blob + offline pdfjs-dist per-page text), text/code/markdown/html
 * (clean extractedText without duplicate binary blob), and images/audio/video (lazy blob + metadata).
 */
export async function importLocalFiles(
  pluginId: string,
  files: File[],
): Promise<LocalReferenceRecord[]> {
  if (!pluginId || !Array.isArray(files) || files.length === 0) return [];
  const results: LocalReferenceRecord[] = [];
  for (const file of files) {
    if (!file) continue;
    const saved = await importSingleBlobOrFile(pluginId, file.name, file, file.type);
    results.push(saved);
  }
  return results;
}

function decodeBase64ToBuffer(rawBase64: string): ArrayBuffer {
  const commaIdx = rawBase64.startsWith('data:') ? rawBase64.indexOf(',') : -1;
  const payload = (commaIdx >= 0 ? rawBase64.slice(commaIdx + 1) : rawBase64).replace(
    /\s+/g,
    '',
  );
  const binary = atob(payload);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

/**
 * Imports `ForgePluginRequest['uploadedFiles']` entries (`contentText` or `contentBase64`)
 * directly into local IndexedDB storage without requiring any backend server.
 */
export async function importLocalBase64Files(
  pluginId: string,
  uploadedFiles: NonNullable<ForgePluginRequest['uploadedFiles']>,
): Promise<LocalReferenceRecord[]> {
  if (!pluginId || !Array.isArray(uploadedFiles) || uploadedFiles.length === 0) return [];

  const results: LocalReferenceRecord[] = [];
  for (const item of uploadedFiles) {
    if (!item || !item.name) continue;
    const safeName = sanitizeFilename(item.name);
    const ext = extractExtension(safeName);
    const mimeType = inferMimeType(ext);

    if (typeof item.contentText === 'string') {
      const now = new Date().toISOString();
      const cleaned = HTML_EXTS.has(ext)
        ? cleanPlainText(extractCleanHtmlToMarkdown(item.contentText, safeName).markdown)
        : cleanPlainText(item.contentText);

      const record: LocalReferenceRecord = {
        key: makeReferenceKey(pluginId, safeName),
        pluginId,
        name: safeName,
        filename: safeName,
        ext,
        mimeType,
        size: utf8ByteLength(item.contentText),
        source: 'uploaded',
        enabled: true,
        extractedText: cleaned,
        hasBlob: false,
        uploadedAt: now,
        modifiedAt: now,
      };
      results.push(await saveReference(record));
      continue;
    }

    if (typeof item.contentBase64 === 'string' && item.contentBase64.trim()) {
      const buffer = decodeBase64ToBuffer(item.contentBase64);
      const blob = new Blob([buffer], { type: mimeType });
      results.push(await importSingleBlobOrFile(pluginId, safeName, blob, mimeType));
    }
  }

  return results;
}

// -------------------- Standalone Web URL / GitHub / llms.txt Importer --------------------

function validateWebUrl(rawUrl: string): URL {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed;
}

function detectWebSourceKind(
  url: URL,
  requestedKind?: 'auto' | LocalWebSourceKind,
): LocalWebSourceKind {
  if (requestedKind && requestedKind !== 'auto') return requestedKind;
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();

  if (
    pathname === '/llms.txt' ||
    pathname === '/llms-full.txt' ||
    pathname.endsWith('/llms.txt') ||
    pathname.endsWith('/llms-full.txt')
  ) {
    return 'llms-txt';
  }
  if (host === 'github.com' || host === 'www.github.com') {
    const segs = url.pathname.split('/').filter(Boolean);
    if (segs.length >= 2) return 'github';
  }
  return 'webpage';
}

function slugifyWebFilename(prefix: string, raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `${prefix}-${cleaned || 'source'}.md`;
}

async function defaultFetchText(
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<WebFetchTextResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_WEB_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  init?.signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'text/plain, text/markdown, text/html, application/json;q=0.9, */*;q=0.8',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      return { ok: false, status: res.status, text: '', contentType };
    }

    if (!res.body) {
      const text = (await res.text()).slice(0, MAX_WEB_RESPONSE_BYTES);
      return { ok: true, status: res.status, text, contentType };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const chunks: string[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const remaining = MAX_WEB_RESPONSE_BYTES - totalBytes;
        if (value.byteLength >= remaining) {
          chunks.push(decoder.decode(value.subarray(0, remaining), { stream: false }));
          totalBytes += remaining;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(decoder.decode(value, { stream: true }));
        totalBytes += value.byteLength;
      }
      chunks.push(decoder.decode());
    } finally {
      reader.releaseLock();
    }

    return {
      ok: true,
      status: res.status,
      text: chunks.join(''),
      contentType,
    };
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener('abort', onOuterAbort);
  }
}

async function callFetchText(
  fetchTextFn: WebFetchTextFn,
  url: string,
  headers?: Record<string, string>,
): Promise<WebFetchTextResult> {
  try {
    const result = await fetchTextFn(url, headers ? { headers } : undefined);
    if (typeof result === 'string') {
      return { ok: true, status: 200, text: result, contentType: '' };
    }
    return {
      ok: result.ok ?? (typeof result.status === 'number' ? result.status >= 200 && result.status < 300 : true),
      status: result.status ?? 200,
      text: typeof result.text === 'string' ? result.text : '',
      contentType: result.contentType ?? '',
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      text: '',
      contentType: err instanceof Error ? err.message : '',
    };
  }
}

async function fetchGitHubContent(
  url: URL,
  fetchTextFn: WebFetchTextFn,
): Promise<{ filename: string; content: string; pageCount: number }> {
  const segs = url.pathname.split('/').filter(Boolean);
  const owner = segs[0];
  const repo = (segs[1] || '').replace(/\.git$/i, '');
  if (!owner || !repo) {
    throw new Error('GitHub URL must be https://github.com/<owner>/<repo>');
  }

  // Case A: GitHub single blob file URL -> https://github.com/<owner>/<repo>/blob/<branch>/<path...>
  if (segs[2] === 'blob' && segs.length >= 5) {
    const branch = segs[3];
    const filePath = segs.slice(4).join('/');
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${filePath}`;
    const res = await callFetchText(fetchTextFn, rawUrl);
    if (!res.ok || !res.text.trim()) {
      throw new Error(`Failed to fetch GitHub file ${owner}/${repo}/${filePath} (HTTP ${res.status})`);
    }
    const baseName = filePath.split('/').pop() || `${repo}-file`;
    const body = HTML_EXTS.has(extractExtension(baseName))
      ? extractCleanHtmlToMarkdown(res.text, baseName).markdown
      : res.text.trim();
    const content = [
      `# ${owner}/${repo}: ${filePath}`,
      '',
      `> Source URL: ${url.toString()}`,
      `> Raw URL: ${rawUrl}`,
      '',
      body,
    ]
      .join('\n')
      .slice(0, MAX_WEB_SNAPSHOT_CHARS);

    return {
      filename: slugifyWebFilename('gh', `${owner}-${repo}-${baseName}`),
      content,
      pageCount: 1,
    };
  }

  // Case B: GitHub repository overview + README + key docs
  const metaRes = await callFetchText(
    fetchTextFn,
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { Accept: 'application/vnd.github+json' },
  );

  let defaultBranch = segs[2] === 'tree' && segs[3] ? segs[3] : 'main';
  let description = '';
  let language = '';
  let stars: number | null = null;

  if (metaRes.ok && metaRes.text) {
    try {
      const meta = JSON.parse(metaRes.text) as Record<string, unknown>;
      if (
        !(segs[2] === 'tree' && segs[3]) &&
        typeof meta.default_branch === 'string' &&
        meta.default_branch
      ) {
        defaultBranch = meta.default_branch;
      }
      if (typeof meta.description === 'string') description = meta.description;
      if (typeof meta.language === 'string') language = meta.language;
      if (typeof meta.stargazers_count === 'number') stars = meta.stargazers_count;
    } catch {
      // Ignore metadata JSON parse errors
    }
  }

  const sections: string[] = [
    `# GitHub Repository: ${owner}/${repo}`,
    '',
    `> Source URL: ${url.toString()}`,
    ...(description ? [`> Description: ${description}`] : []),
    [
      language ? `Language: ${language}` : '',
      stars !== null ? `Stars: ${stars}` : '',
      `Default Branch: ${defaultBranch}`,
    ]
      .filter(Boolean)
      .map((s) => `> ${s}`)
      .join(' | '),
  ].filter(Boolean);

  let pageCount = 0;
  const rawBase = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(defaultBranch)}`;

  for (const readmeName of ['README.md', 'readme.md', 'README.MD']) {
    const readmeRes = await callFetchText(fetchTextFn, `${rawBase}/${readmeName}`);
    if (readmeRes.ok && readmeRes.text.trim()) {
      sections.push(`\n## README\n\n${readmeRes.text.trim().slice(0, 35_000)}`);
      pageCount += 1;
      break;
    }
  }

  const treeRes = await callFetchText(
    fetchTextFn,
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
    { Accept: 'application/vnd.github+json' },
  );

  const keyDocPaths: string[] = [];
  if (treeRes.ok && treeRes.text) {
    try {
      const treeJson = JSON.parse(treeRes.text) as {
        tree?: Array<{ path?: string; type?: string }>;
      };
      const items = Array.isArray(treeJson.tree) ? treeJson.tree : [];
      const topTree = items
        .map((it) => it.path || '')
        .filter((p) => p && p.split('/').length <= 2)
        .slice(0, 60);
      if (topTree.length > 0) {
        sections.push(
          `\n## Repository Structure (top ${topTree.length})\n\n\`\`\`\n${topTree.join('\n')}\n\`\`\``,
        );
      }

      const mdCandidates = items
        .filter(
          (it) =>
            it.type === 'blob' &&
            typeof it.path === 'string' &&
            it.path.toLowerCase().endsWith('.md') &&
            !/^readme\.md$/i.test(it.path),
        )
        .map((it) => it.path as string);

      mdCandidates.sort((a, b) => {
        const rank = (p: string) =>
          /docs\/|guide|arch|overview|design|spec/i.test(p) ? 0 : p.split('/').length;
        return rank(a) - rank(b);
      });
      keyDocPaths.push(...mdCandidates.slice(0, 4));
    } catch {
      // Ignore tree parse failure
    }
  }

  for (const docPath of keyDocPaths) {
    const docRes = await callFetchText(fetchTextFn, `${rawBase}/${docPath}`);
    if (docRes.ok && docRes.text.trim()) {
      sections.push(`\n## Document: ${docPath}\n\n${docRes.text.trim().slice(0, 16_000)}`);
      pageCount += 1;
    }
  }

  if (pageCount === 0 && !metaRes.ok) {
    throw new Error(`Failed to fetch GitHub repository ${owner}/${repo} (HTTP ${metaRes.status})`);
  }

  return {
    filename: slugifyWebFilename('gh', `${owner}-${repo}`),
    content: sections.join('\n').slice(0, MAX_WEB_SNAPSHOT_CHARS),
    pageCount: Math.max(1, pageCount),
  };
}

async function fetchLlmsTxtContent(
  url: URL,
  fetchTextFn: WebFetchTextFn,
): Promise<{ filename: string; content: string; pageCount: number }> {
  const indexRes = await callFetchText(fetchTextFn, url.toString());
  if (!indexRes.ok || !indexRes.text.trim()) {
    throw new Error(`Failed to fetch llms.txt (HTTP ${indexRes.status})`);
  }

  const baseContent = indexRes.text.trim();
  const titleLine = baseContent
    .split('\n')
    .find((line) => line.trim().startsWith('#'))
    ?.replace(/^#+\s*/, '')
    .trim();
  const title = titleLine || `${url.hostname} llms.txt`;

  const sections: string[] = [
    `# ${title}`,
    '',
    `> Source URL: ${url.toString()}`,
    `> Fetched At: ${new Date().toISOString()}`,
    '',
    baseContent.slice(0, 60_000),
  ];

  let pageCount = 1;

  if (!url.pathname.toLowerCase().endsWith('llms-full.txt')) {
    const linkMatches = Array.from(baseContent.matchAll(/\[([^\]]{1,80})\]\(([^)\s]+)\)/g));
    const seen = new Set<string>([url.toString()]);

    for (const match of linkMatches) {
      if (pageCount >= 7) break;
      const linkTitle = match[1].trim();
      const rawHref = match[2].trim();
      if (!/\.md(?:$|[?#])|\.txt(?:$|[?#])/i.test(rawHref)) continue;

      let targetUrl: URL;
      try {
        targetUrl = validateWebUrl(new URL(rawHref, url).toString());
      } catch {
        continue;
      }

      const href = targetUrl.toString();
      if (seen.has(href)) continue;
      seen.add(href);

      const subRes = await callFetchText(fetchTextFn, href, {
        Accept: 'text/markdown, text/plain, */*',
      });
      if (subRes.ok && subRes.text.trim()) {
        sections.push(
          `\n\n---\n\n## Sub-document: ${linkTitle}\n> URL: ${href}\n\n${subRes.text.trim().slice(0, 14_000)}`,
        );
        pageCount += 1;
      }
    }
  }

  return {
    filename: slugifyWebFilename('llms', `${url.hostname}-${titleLine || 'docs'}`),
    content: sections.join('\n').slice(0, MAX_WEB_SNAPSHOT_CHARS),
    pageCount,
  };
}

async function fetchWebpageContent(
  url: URL,
  fetchTextFn: WebFetchTextFn,
): Promise<{ filename: string; content: string; pageCount: number }> {
  const res = await callFetchText(fetchTextFn, url.toString());
  if (!res.ok) {
    throw new Error(`Failed to fetch webpage (HTTP ${res.status})`);
  }

  const ct = (res.contentType || '').toLowerCase();
  let title = url.hostname;
  let bodyMd = res.text.trim();

  if (ct.includes('text/html') || /<html|<body|<h1|<p\b/i.test(bodyMd.slice(0, 800))) {
    const parsed = extractCleanHtmlToMarkdown(bodyMd, url.hostname);
    title = parsed.title;
    bodyMd = parsed.markdown;
  } else {
    const firstHeading = bodyMd
      .split('\n')
      .find((ln) => ln.trim().startsWith('#'))
      ?.replace(/^#+\s*/, '')
      .trim();
    if (firstHeading) title = firstHeading;
  }

  const content = [
    `# ${title}`,
    '',
    `> Source URL: ${url.toString()}`,
    `> Fetched At: ${new Date().toISOString()}`,
    '',
    bodyMd,
  ]
    .join('\n')
    .slice(0, MAX_WEB_SNAPSHOT_CHARS);

  return {
    filename: slugifyWebFilename('web', title || url.hostname),
    content,
    pageCount: 1,
  };
}

/**
 * Imports a webpage, `llms.txt`, or GitHub repository/blob URL into local IndexedDB `references`
 * as a clean offline Markdown `LocalReferenceRecord`.
 * Pass a custom `fetchTextFn` (e.g. `DirectHttpTransport.fetchUrlTextDirect`) for zero-CORS APK support.
 */
export async function importLocalWebUrl(
  pluginId: string,
  url: string,
  kind?: 'auto' | LocalWebSourceKind,
  fetchTextFn: WebFetchTextFn = defaultFetchText,
): Promise<LocalReferenceRecord> {
  if (!pluginId) {
    throw new Error('pluginId is required');
  }
  const parsedUrl = validateWebUrl(url);
  const sourceKind = detectWebSourceKind(parsedUrl, kind);

  const ingested =
    sourceKind === 'github'
      ? await fetchGitHubContent(parsedUrl, fetchTextFn)
      : sourceKind === 'llms-txt'
        ? await fetchLlmsTxtContent(parsedUrl, fetchTextFn)
        : await fetchWebpageContent(parsedUrl, fetchTextFn);

  const now = new Date().toISOString();
  const safeName = sanitizeFilename(ingested.filename);
  const record: LocalReferenceRecord = {
    key: makeReferenceKey(pluginId, safeName),
    pluginId,
    name: safeName,
    filename: safeName,
    ext: '.md',
    mimeType: 'text/markdown',
    size: utf8ByteLength(ingested.content),
    source: 'web',
    sourceUrl: parsedUrl.toString(),
    sourceKind,
    enabled: true,
    extractedText: ingested.content,
    pageCount: ingested.pageCount,
    hasBlob: false,
    uploadedAt: now,
    modifiedAt: now,
  };

  return saveReference(record);
}

// -------------------- Object URL Manager (Zero-Leak Blob URL Lifecycle) --------------------

interface ManagedObjectUrlEntry {
  url: string;
  pluginId: string;
  lastUsedAt: number;
}

const DEFAULT_MAX_ACTIVE_OBJECT_URLS = 64;

/**
 * Safely manages `URL.createObjectURL` lifecycles for lazy IndexedDB blobs (PDFs, media,
 * externalized video highlight frames) with bounded LRU eviction so long study sessions
 * on mobile never leak object URL memory.
 */
export class ObjectUrlManager {
  private readonly entries = new Map<string, ManagedObjectUrlEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_ACTIVE_OBJECT_URLS) {
    this.maxEntries = Math.max(8, Math.floor(maxEntries));
  }

  private evictIfNeeded(): void {
    if (this.entries.size < this.maxEntries) return;
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [key, entry] of this.entries.entries()) {
      if (entry.lastUsedAt < oldestTs) {
        oldestTs = entry.lastUsedAt;
        oldestKey = key;
      }
    }
    if (oldestKey) {
      this.revokeByKey(oldestKey);
    }
  }

  private revokeByKey(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.entries.delete(key);
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(existing.url);
      }
    } catch {
      // Ignore revoke error
    }
  }

  private registerBlob(key: string, pluginId: string, blob: Blob): string | null {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }
    const existing = this.entries.get(key);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing.url;
    }
    this.evictIfNeeded();
    const url = URL.createObjectURL(blob);
    this.entries.set(key, {
      url,
      pluginId,
      lastUsedAt: Date.now(),
    });
    return url;
  }

  async resolveReferenceBlobUrl(
    pluginId: string,
    name: string,
  ): Promise<string | null> {
    if (!pluginId || !name) return null;
    const key = makeReferenceKey(pluginId, name);
    const cached = this.entries.get(key);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return cached.url;
    }
    const blob = await getReferenceBlob(pluginId, name);
    if (!blob) return null;
    return this.registerBlob(key, pluginId, blob);
  }

  revokeReferenceBlobUrl(pluginId: string, name: string): void {
    if (!pluginId || !name) return;
    this.revokeByKey(makeReferenceKey(pluginId, name));
  }

  async resolveVideoFrameBlobUrl(
    pluginId: string,
    cardId: string,
    assetId: string,
  ): Promise<string | null> {
    if (!pluginId || !cardId || !assetId) return null;
    const key = makeVideoFrameBlobKey(pluginId, cardId, assetId);
    const cached = this.entries.get(key);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return cached.url;
    }
    const blob = await getVideoFrameBlob(pluginId, cardId, assetId);
    if (!blob) return null;
    return this.registerBlob(key, pluginId, blob);
  }

  revokeVideoFrameBlobUrl(pluginId: string, cardId: string, assetId: string): void {
    if (!pluginId || !cardId || !assetId) return;
    this.revokeByKey(makeVideoFrameBlobKey(pluginId, cardId, assetId));
  }

  revokeCardFrameBlobUrls(pluginId: string, cardId: string): void {
    if (!pluginId || !cardId) return;
    const prefix = `frame::${pluginId}::${cardId}::`;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.revokeByKey(key);
      }
    }
  }

  revokePluginBlobUrls(pluginId: string): void {
    if (!pluginId) return;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.pluginId === pluginId) {
        this.revokeByKey(key);
      }
    }
  }

  revokeAllBlobUrls(): void {
    for (const key of Array.from(this.entries.keys())) {
      this.revokeByKey(key);
    }
  }

  getActiveCount(): number {
    return this.entries.size;
  }
}

export const objectUrlManager = new ObjectUrlManager();

export function resolveReferenceBlobUrl(
  pluginId: string,
  name: string,
): Promise<string | null> {
  return objectUrlManager.resolveReferenceBlobUrl(pluginId, name);
}

export function revokeReferenceBlobUrl(pluginId: string, name: string): void {
  objectUrlManager.revokeReferenceBlobUrl(pluginId, name);
}

export function resolveVideoFrameBlobUrl(
  pluginId: string,
  cardId: string,
  assetId: string,
): Promise<string | null> {
  return objectUrlManager.resolveVideoFrameBlobUrl(pluginId, cardId, assetId);
}

export function revokeVideoFrameBlobUrl(
  pluginId: string,
  cardId: string,
  assetId: string,
): void {
  objectUrlManager.revokeVideoFrameBlobUrl(pluginId, cardId, assetId);
}

export function revokeCardFrameBlobUrls(pluginId: string, cardId: string): void {
  objectUrlManager.revokeCardFrameBlobUrls(pluginId, cardId);
}

export function revokePluginBlobUrls(pluginId: string): void {
  objectUrlManager.revokePluginBlobUrls(pluginId);
}

export function revokeAllBlobUrls(): void {
  objectUrlManager.revokeAllBlobUrls();
}
