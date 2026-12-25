import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { SourceCitation } from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';
import { defaultExtractorRegistry, type ExtractorRegistry } from './reference-extractor.js';

interface SqliteStatementLike {
  run(...params: unknown[]): unknown;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

export interface LibraryChunkRecord {
  sourceName: string;
  location: string;
  offset: number;
  text: string;
}

interface PersistedLibraryIndex {
  version: 1;
  updatedAt: string;
  signatures: Record<string, string>;
  chunks: LibraryChunkRecord[];
}

export interface LibraryIndexSummary {
  indexedSources: number;
  totalChunks: number;
  engine: 'sqlite-fts5' | 'js-bm25';
}

export interface LibrarySearchResult extends LibraryIndexSummary {
  citations: SourceCitation[];
}

const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 140;
const MAX_CHARS_PER_SOURCE = 72_000;
const MAX_FILE_BYTES_TO_INDEX = 25 * 1024 * 1024;
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;

function tokenizeForBm25(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  // Latin/alphanumeric words
  const wordMatches = lower.match(/[a-z0-9_+#.-]{2,}/g);
  if (wordMatches) {
    tokens.push(...wordMatches);
  }

  // CJK unigrams + bigrams so Chinese phrases match sharply without external stemmers
  let cjkRun = '';
  const flushRun = () => {
    if (!cjkRun) return;
    if (cjkRun.length === 1) {
      tokens.push(cjkRun);
    } else {
      for (let i = 0; i < cjkRun.length; i++) {
        tokens.push(cjkRun[i]);
        if (i + 1 < cjkRun.length) {
          tokens.push(cjkRun.slice(i, i + 2));
        }
      }
    }
    cjkRun = '';
  };

  for (const ch of lower) {
    if (CJK_RE.test(ch)) {
      cjkRun += ch;
    } else {
      flushRun();
    }
  }
  flushRun();

  return tokens;
}

function buildFtsQuery(raw: string): string | null {
  const terms = raw
    .trim()
    .split(/[\s,，、/]+/)
    .map((t) => t.replace(/["'*^():-]/g, '').trim())
    .filter((t) => t.length >= 2);
  if (terms.length === 0) return null;
  return terms
    .slice(0, 6)
    .map((t) => `"${t}"*`)
    .join(' OR ');
}

function detectChunkLocation(chunkText: string, prevLocation: string, offset: number): string {
  const pageMatch = /---\s*(?:Page|Chapter)\s+(\d+)[^\n]*---/i.exec(chunkText);
  if (pageMatch) {
    return /chapter/i.test(pageMatch[0]) ? `Chapter ${pageMatch[1]}` : `Page ${pageMatch[1]}`;
  }
  const sheetMatch = /^##\s*Sheet:\s*(.+)$/m.exec(chunkText);
  if (sheetMatch) {
    return `Sheet: ${sheetMatch[1].trim().slice(0, 40)}`;
  }
  const headingMatch = /^#{1,3}\s+(.+)$/m.exec(chunkText);
  if (headingMatch) {
    return headingMatch[1].trim().slice(0, 48);
  }
  if (prevLocation && !prevLocation.startsWith('offset ')) {
    return prevLocation;
  }
  return `offset ${offset}`;
}

function splitTextIntoChunks(sourceName: string, fullText: string): LibraryChunkRecord[] {
  const clean = fullText.trim();
  if (!clean) return [];

  const chunks: LibraryChunkRecord[] = [];
  let cursor = 0;
  let lastLocation = '开头';

  while (cursor < clean.length) {
    const end = Math.min(clean.length, cursor + CHUNK_SIZE);
    let sliceEnd = end;
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > cursor + CHUNK_SIZE * 0.6) {
        sliceEnd = nl;
      }
    }
    const piece = clean.slice(cursor, sliceEnd).trim();
    if (piece.length >= 12) {
      lastLocation = detectChunkLocation(piece, lastLocation, cursor);
      chunks.push({
        sourceName,
        location: lastLocation,
        offset: cursor,
        text: piece,
      });
    }
    if (sliceEnd >= clean.length) break;
    cursor = Math.max(cursor + 200, sliceEnd - CHUNK_OVERLAP);
  }

  return chunks;
}

function makeFocusedSnippet(text: string, query: string, maxLen = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= maxLen) return flat;

  const qTerms = query
    .trim()
    .toLowerCase()
    .split(/[\s,，、/]+/)
    .filter((t) => t.length >= 2);
  const lower = flat.toLowerCase();
  let hitPos = lower.indexOf(query.trim().toLowerCase());
  if (hitPos === -1) {
    for (const t of qTerms) {
      const idx = lower.indexOf(t);
      if (idx !== -1) {
        hitPos = idx;
        break;
      }
    }
  }
  if (hitPos === -1) {
    return `${flat.slice(0, maxLen)}…`;
  }
  const start = Math.max(0, hitPos - 90);
  const end = Math.min(flat.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/**
 * Cross-source full-text chunk index per plugin.
 * Uses Node 24 `node:sqlite` FTS5 when available AND persists a fail-soft pure-JS BM25 index
 * (`library-index.json`) so both Node 24 CLI and Electron Node 22 work identically with zero native deps.
 */
export class LibraryIndex {
  private readonly extractor: ExtractorRegistry;
  private readonly inFlight = new Map<
    string,
    Promise<{ persisted: PersistedLibraryIndex; sqliteReady: boolean }>
  >();

  constructor(extractor: ExtractorRegistry = defaultExtractorRegistry) {
    this.extractor = extractor;
  }

  private getPluginRefDir(store: VaultStore, pluginId: string): string {
    return store.getReferencesDir(pluginId);
  }

  private getJsonIndexPath(store: VaultStore, pluginId: string): string {
    return path.join(this.getPluginRefDir(store, pluginId), 'library-index.json');
  }

  private getSqlitePath(store: VaultStore, pluginId: string): string {
    return path.join(this.getPluginRefDir(store, pluginId), 'library.sqlite');
  }

  private openSqlite(sqlitePath: string): SqliteDatabaseLike | null {
    try {
      const req = createRequire(import.meta.url);
      const mod = req('node:sqlite') as {
        DatabaseSync: new (loc: string) => SqliteDatabaseLike;
      };
      const db = new mod.DatabaseSync(sqlitePath);
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS lib_fts USING fts5(
          source_name UNINDEXED,
          location UNINDEXED,
          offset UNINDEXED,
          text
        );
      `);
      return db;
    } catch {
      return null;
    }
  }

  private syncSqliteChunks(sqlitePath: string, chunks: LibraryChunkRecord[]): boolean {
    const db = this.openSqlite(sqlitePath);
    if (!db) return false;
    try {
      db.exec('DELETE FROM lib_fts;');
      const stmt = db.prepare(
        'INSERT INTO lib_fts (source_name, location, offset, text) VALUES (?, ?, ?, ?)',
      );
      for (const ch of chunks) {
        stmt.run(ch.sourceName, ch.location, String(ch.offset), ch.text);
      }
      return true;
    } catch {
      return false;
    } finally {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }

  private loadPersistedIndex(jsonPath: string): PersistedLibraryIndex | null {
    if (!fs.existsSync(jsonPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as PersistedLibraryIndex;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.chunks)) {
        return parsed;
      }
    } catch {
      // ignore corrupted index
    }
    return null;
  }

  private async extractFullTextForIndex(absPath: string): Promise<string> {
    let combined = '';
    let offset = 0;
    const step = 8000;

    while (combined.length < MAX_CHARS_PER_SOURCE) {
      const res = await this.extractor.extract(absPath, {
        mode: 'chunk',
        offset,
        maxChars: step,
      });
      if (!res.ok || !res.text) break;
      combined += (combined ? '\n' : '') + res.text;
      if (!res.hasMore || res.nextOffset === null || res.nextOffset <= offset) {
        break;
      }
      offset = res.nextOffset;
    }

    return combined;
  }

  private async buildOrUpdateIndex(
    store: VaultStore,
    pluginId: string,
    forceFull: boolean,
  ): Promise<{ persisted: PersistedLibraryIndex; sqliteReady: boolean }> {
    const lockKey = `${store.getVaultDir()}::${pluginId}`;
    const existingFlight = this.inFlight.get(lockKey);
    if (existingFlight && !forceFull) {
      return existingFlight;
    }

    const run = async (): Promise<{ persisted: PersistedLibraryIndex; sqliteReady: boolean }> => {
      if (existingFlight) {
        await existingFlight.catch(() => {});
      }
      const refDir = this.getPluginRefDir(store, pluginId);
      fs.mkdirSync(refDir, { recursive: true });
      const jsonPath = this.getJsonIndexPath(store, pluginId);
      const sqlitePath = this.getSqlitePath(store, pluginId);

      const refs = store.listReferences(pluginId);
      const prev = forceFull ? null : this.loadPersistedIndex(jsonPath);

      const nextSignatures: Record<string, string> = {};
      const nextChunks: LibraryChunkRecord[] = [];
      let changed = forceFull || !prev;

      const prevChunksBySource = new Map<string, LibraryChunkRecord[]>();
      if (prev) {
        for (const ch of prev.chunks) {
          const arr = prevChunksBySource.get(ch.sourceName) ?? [];
          arr.push(ch);
          prevChunksBySource.set(ch.sourceName, arr);
        }
      }

      for (const ref of refs) {
        if (ref.size > MAX_FILE_BYTES_TO_INDEX) continue;
        const sig = `${ref.size}:${ref.modifiedAt ?? ''}`;
        nextSignatures[ref.name] = sig;

        if (prev && prev.signatures[ref.name] === sig && prevChunksBySource.has(ref.name)) {
          nextChunks.push(...prevChunksBySource.get(ref.name)!);
          continue;
        }

        changed = true;
        const resolved = store.resolveReferenceFile(pluginId, ref.name);
        if (!resolved) continue;

        try {
          const text = await this.extractFullTextForIndex(resolved.absPath);
          const chunks = splitTextIntoChunks(resolved.name, text);
          nextChunks.push(...chunks);
        } catch {
          // Skip unreadable source cleanly
        }
      }

      if (prev && Object.keys(prev.signatures).length !== Object.keys(nextSignatures).length) {
        changed = true;
      }

      const persisted: PersistedLibraryIndex = {
        version: 1,
        updatedAt: new Date().toISOString(),
        signatures: nextSignatures,
        chunks: nextChunks,
      };

      let sqliteReady = fs.existsSync(sqlitePath);
      if (changed) {
        const tmpPath = `${jsonPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(persisted), 'utf8');
        fs.renameSync(tmpPath, jsonPath);
        sqliteReady = this.syncSqliteChunks(sqlitePath, nextChunks);
      }

      return { persisted, sqliteReady };
    };

    const promise = run().finally(() => {
      if (this.inFlight.get(lockKey) === promise) {
        this.inFlight.delete(lockKey);
      }
    });
    this.inFlight.set(lockKey, promise);
    return promise;
  }

  async ensureIndexed(store: VaultStore, pluginId: string): Promise<LibraryIndexSummary> {
    const { persisted, sqliteReady } = await this.buildOrUpdateIndex(store, pluginId, false);
    return {
      indexedSources: Object.keys(persisted.signatures).length,
      totalChunks: persisted.chunks.length,
      engine: sqliteReady ? 'sqlite-fts5' : 'js-bm25',
    };
  }

  async reindexPlugin(store: VaultStore, pluginId: string): Promise<LibraryIndexSummary> {
    const { persisted, sqliteReady } = await this.buildOrUpdateIndex(store, pluginId, true);
    return {
      indexedSources: Object.keys(persisted.signatures).length,
      totalChunks: persisted.chunks.length,
      engine: sqliteReady ? 'sqlite-fts5' : 'js-bm25',
    };
  }

  async searchLibrary(
    store: VaultStore,
    pluginId: string,
    query: string,
    options: { enabledRefNames?: string[]; limit?: number } = {},
  ): Promise<LibrarySearchResult> {
    const limit = Math.max(1, Math.min(10, Math.floor(options.limit ?? 6)));
    const { persisted, sqliteReady } = await this.buildOrUpdateIndex(store, pluginId, false);

    // Determine allowed source names (respecting persisted disabled flags + per-query enabledRefNames)
    const allRefs = store.listReferences(pluginId);
    const defaultEnabled = new Set(
      allRefs
        .filter((r) => (r as { enabled?: boolean }).enabled !== false)
        .map((r) => r.name),
    );
    const allowedSources =
      options.enabledRefNames !== undefined
        ? new Set(options.enabledRefNames.filter((n) => defaultEnabled.has(n) || allRefs.some((r) => r.name === n)))
        : defaultEnabled;

    const cleanQuery = query.trim();
    const eligibleChunks = persisted.chunks.filter((ch) => allowedSources.has(ch.sourceName));

    if (!cleanQuery || eligibleChunks.length === 0) {
      return {
        citations: [],
        indexedSources: allowedSources.size,
        totalChunks: eligibleChunks.length,
        engine: sqliteReady ? 'sqlite-fts5' : 'js-bm25',
      };
    }

    const scored = new Map<string, { chunk: LibraryChunkRecord; score: number }>();
    const chunkKey = (ch: LibraryChunkRecord) => `${ch.sourceName}::${ch.offset}`;

    // 1. SQLite FTS5 BM25 probe (when available)
    if (sqliteReady) {
      const ftsExpr = buildFtsQuery(cleanQuery);
      if (ftsExpr) {
        const db = this.openSqlite(this.getSqlitePath(store, pluginId));
        if (db) {
          try {
            const rows = db
              .prepare(
                `SELECT source_name, location, offset, text, bm25(lib_fts) AS rank
                 FROM lib_fts
                 WHERE lib_fts MATCH ?
                 ORDER BY rank
                 LIMIT 30`,
              )
              .all(ftsExpr);
            for (const row of rows) {
              const sourceName = String(row.source_name ?? '');
              if (!allowedSources.has(sourceName)) continue;
              const chunk: LibraryChunkRecord = {
                sourceName,
                location: String(row.location ?? ''),
                offset: Number(row.offset ?? 0),
                text: String(row.text ?? ''),
              };
              const rank = typeof row.rank === 'number' ? Math.abs(row.rank) : 1;
              scored.set(chunkKey(chunk), { chunk, score: 5 + 1 / (1 + rank) });
            }
          } catch {
            // Fall through cleanly to JS BM25
          } finally {
            try {
              db.close();
            } catch {
              // ignore
            }
          }
        }
      }
    }

    // 2. Pure-JS BM25 + exact substring boost (handles CJK bigrams & non-SQLite environments!)
    const queryTokens = Array.from(new Set(tokenizeForBm25(cleanQuery)));
    const lowerQuery = cleanQuery.toLowerCase();
    const docFreq = new Map<string, number>();
    const chunkTokensList = eligibleChunks.map((ch) => {
      const toks = tokenizeForBm25(ch.text);
      const unique = new Set(toks);
      for (const qt of queryTokens) {
        if (unique.has(qt)) {
          docFreq.set(qt, (docFreq.get(qt) ?? 0) + 1);
        }
      }
      return { ch, toks };
    });

    const N = eligibleChunks.length;
    const avgLen =
      chunkTokensList.reduce((acc, item) => acc + item.toks.length, 0) / Math.max(1, N);
    const k1 = 1.5;
    const b = 0.75;

    for (const { ch, toks } of chunkTokensList) {
      let score = 0;
      const lowerText = ch.text.toLowerCase();
      if (lowerText.includes(lowerQuery)) {
        score += 8;
      }

      const tfMap = new Map<string, number>();
      for (const t of toks) {
        tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
      }

      for (const qt of queryTokens) {
        const tf = tfMap.get(qt) ?? 0;
        if (tf === 0) continue;
        const df = docFreq.get(qt) ?? 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)));
        score += idf * ((tf * (k1 + 1)) / denom);
      }

      if (score > 0) {
        const key = chunkKey(ch);
        const prev = scored.get(key);
        scored.set(key, { chunk: ch, score: (prev?.score ?? 0) + score });
      }
    }

    const ranked = Array.from(scored.values())
      .sort((a, bItem) => bItem.score - a.score)
      .slice(0, limit);

    const citations: SourceCitation[] = ranked.map((entry, idx) => ({
      index: idx + 1,
      sourceName: entry.chunk.sourceName,
      location: entry.chunk.location,
      snippet: makeFocusedSnippet(entry.chunk.text, cleanQuery, 300),
    }));

    return {
      citations,
      indexedSources: allowedSources.size,
      totalChunks: eligibleChunks.length,
      engine: sqliteReady ? 'sqlite-fts5' : 'js-bm25',
    };
  }
}

export const libraryIndex = new LibraryIndex();
