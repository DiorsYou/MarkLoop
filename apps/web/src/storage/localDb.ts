import {
  mergeAnnotationDocs,
  type AppSettings,
  type ChatMessage,
  type ChatSessionRecord,
  type ChatSessionSummary,
  type InkAnnotationDoc,
  type KnowledgeCard,
  type KnowledgePluginManifest,
  type KnowledgePluginWithCards,
  type LearnerMemoryDoc,
  type LearningSkillDefinition,
  type LocalReferenceRecord,
  type PeerSyncConfig,
  type PluginChatSessionGroup,
  type PluginChatSessionsResponse,
  type StickyNote,
  type StudyPlanItem,
  type UIPreferences,
  type VideoHighlightNote,
} from '@learning-os/shared';

export const LOCAL_DB_NAME = 'markloop-local-v2';
export const LOCAL_DB_VERSION = 1;
const LEGACY_V1_DB_NAME = 'markloop-offline-v1';

export const LOCAL_STORES = {
  plugins: 'plugins',
  cards: 'cards',
  plans: 'plans',
  stickies: 'stickies',
  annotations: 'annotations',
  chats: 'chats',
  chatSessions: 'chatSessions',
  references: 'references',
  blobs: 'blobs',
  outbox: 'outbox',
  kv: 'kv',
} as const;

export const KV_KEYS = {
  localSettings: 'localSettings',
  preferences: 'preferences',
  learnerMemory: 'learnerMemory',
  syncConfig: 'syncConfig',
  customSkills: 'customSkills',
  migratedV1: '__migrated_v1__',
} as const;

const MAX_CHAT_SESSIONS_PER_SCOPE = 30;
const VIDEO_FRAME_KEY_PREFIX = 'frame::';

export interface StoredKnowledgeCard extends KnowledgeCard {
  storageKey: string;
}

export interface LocalChatRecord {
  scopeId: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface LocalChatSessionsDoc {
  scopeId: string;
  activeSessionId: string | null;
  sessions: ChatSessionRecord[];
  updatedAt: string;
}

export interface LocalBlobRecord {
  key: string;
  pluginId: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  kind?: 'reference' | 'frame';
  cardId?: string;
  assetId?: string;
  updatedAt: string;
}

export type LocalOutboxItem =
  | {
      key: string;
      kind: 'plugin_upsert';
      plugin: KnowledgePluginManifest;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'plugin_delete';
      id: string;
      deletedAt: string;
    }
  | {
      key: string;
      kind: 'card_upsert';
      pluginId: string;
      card: KnowledgeCard;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'card_delete';
      pluginId: string;
      id: string;
      deletedAt: string;
    }
  | {
      key: string;
      kind: 'plan_upsert';
      plan: StudyPlanItem;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'plan_delete';
      id: string;
      deletedAt: string;
    }
  | {
      key: string;
      kind: 'sticky_upsert';
      sticky: StickyNote;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'sticky_delete';
      id: string;
      deletedAt: string;
    }
  | {
      key: string;
      kind: 'annotation_upsert';
      doc: InkAnnotationDoc;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'chat_upsert';
      scopeId: string;
      /** Legacy alias kept for v1 compatibility */
      cardId?: string;
      messages: ChatMessage[];
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'chat_delete';
      scopeId: string;
      deletedAt: string;
    };

export interface LocalLibrarySearchHit {
  kind: 'card' | 'reference';
  pluginId: string;
  cardId?: string;
  sourceName: string;
  title: string;
  location: string;
  snippet: string;
  score: number;
}

export interface PruneLocalPluginResult {
  pluginId: string;
  deletedCards: number;
  deletedChats: number;
  deletedAnnotations: number;
  deletedReferences: number;
  deletedBlobs: number;
  removedOutboxItems: number;
}

export interface LocalChatSessionMutationResult {
  session?: ChatSessionSummary | null;
  activeSessionId: string | null;
  sessions: ChatSessionSummary[];
  messages: ChatMessage[];
}

interface LegacyOfflineSnapshot {
  plugins?: KnowledgePluginWithCards[];
  plans?: StudyPlanItem[];
  stickies?: StickyNote[];
  chatsByCard?: Record<string, ChatMessage[]>;
  serverRev?: number;
  lastSyncedAt?: string | null;
}

interface LegacyOutboxRecord {
  key: string;
  kind: string;
  [k: string]: unknown;
}

export const DEFAULT_PEER_SYNC_CONFIG: PeerSyncConfig = {
  serverUrl: '',
  selectedPluginIds: null,
  stripVideoFrames: true,
  serverRev: 0,
  lastSyncedAt: null,
};

let rawDbPromise: Promise<IDBDatabase | null> | null = null;
let migrationPromise: Promise<void> | null = null;

// -------------------- Key & Data Helpers --------------------

export function makeCardStorageKey(pluginId: string, cardId: string): string {
  return `${pluginId}::${cardId}`;
}

export function makeReferenceKey(pluginId: string, name: string): string {
  return `${pluginId}::${name}`;
}

export function makeVideoFrameBlobKey(
  pluginId: string,
  cardId: string,
  assetId: string,
): string {
  return `${VIDEO_FRAME_KEY_PREFIX}${pluginId}::${cardId}::${assetId}`;
}

export function isVideoFrameBlobKey(key: string): boolean {
  return key.startsWith(VIDEO_FRAME_KEY_PREFIX);
}

function makeCardFrameBlobPrefix(pluginId: string, cardId: string): string {
  return `${VIDEO_FRAME_KEY_PREFIX}${pluginId}::${cardId}::`;
}

function generateLocalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function stripPluginCards(
  plugin: KnowledgePluginManifest | KnowledgePluginWithCards,
): KnowledgePluginManifest {
  const {
    id,
    name,
    shortName,
    tagline,
    icon,
    accent,
    tutorPersona,
    systemPrompt,
    createdAt,
    updatedAt,
  } = plugin;
  return {
    id,
    name,
    shortName,
    tagline,
    icon,
    accent,
    tutorPersona,
    systemPrompt,
    createdAt,
    updatedAt,
  };
}

function stripCardStorageKey(raw: StoredKnowledgeCard | KnowledgeCard): KnowledgeCard {
  if ('storageKey' in raw) {
    const { storageKey: _ignored, ...card } = raw;
    return card;
  }
  return raw;
}

function toStoredCard(card: KnowledgeCard): StoredKnowledgeCard {
  return {
    ...card,
    storageKey: makeCardStorageKey(card.pluginId, card.id),
  };
}

function sanitizeAssetSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 64);
}

/**
 * Synchronously decodes an inline base64 data URL (e.g. `data:image/jpeg;base64,...`)
 * into a binary Blob so it can be stored in the lazy IndexedDB `blobs` store.
 */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const trimmed = (dataUrl || '').trim();
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(trimmed);
  if (!match) return null;
  const mimeType = (match[1] || 'application/octet-stream').trim();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';

  try {
    if (isBase64) {
      const normalized = payload.replace(/\s+/g, '');
      const binary = atob(normalized);
      const buffer = new ArrayBuffer(binary.length);
      const bytes = new Uint8Array(buffer);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([buffer], { type: mimeType });
    }
    const decoded = decodeURIComponent(payload);
    return new Blob([decoded], { type: mimeType });
  } catch {
    return null;
  }
}

/**
 * Externalizes any inline `videoMeta.notes[].frameDataUrl` (`data:image/...;base64,...`)
 * into lazy `LocalBlobRecord` entries, replacing inline base64 with `frameAssetId`
 * so stored card JSON and boot RAM remain tiny.
 */
export function externalizeCardVideoFrames(card: KnowledgeCard): {
  card: KnowledgeCard;
  frameBlobs: LocalBlobRecord[];
} {
  const notes = card.videoMeta?.notes;
  if (!Array.isArray(notes) || notes.length === 0) {
    return { card, frameBlobs: [] };
  }

  let changed = false;
  const frameBlobs: LocalBlobRecord[] = [];
  const now = card.updatedAt || new Date().toISOString();

  const nextNotes: VideoHighlightNote[] = notes.map((note, idx) => {
    if (
      !note ||
      typeof note.frameDataUrl !== 'string' ||
      !note.frameDataUrl.trim().startsWith('data:')
    ) {
      return note;
    }

    const blob = dataUrlToBlob(note.frameDataUrl);
    if (!blob || blob.size === 0) {
      return note;
    }

    const assetId =
      (typeof note.frameAssetId === 'string' && note.frameAssetId.trim()) ||
      sanitizeAssetSegment(note.id || '') ||
      `frame-${idx}-${Date.now().toString(36)}`;

    frameBlobs.push({
      key: makeVideoFrameBlobKey(card.pluginId, card.id, assetId),
      pluginId: card.pluginId,
      name: `${card.id}/${assetId}`,
      mimeType: blob.type || 'image/jpeg',
      size: blob.size,
      blob,
      kind: 'frame',
      cardId: card.id,
      assetId,
      updatedAt: now,
    });

    changed = true;
    const { frameDataUrl: _stripped, ...rest } = note;
    return {
      ...rest,
      frameAssetId: assetId,
    };
  });

  if (!changed || !card.videoMeta) {
    return { card, frameBlobs: [] };
  }

  return {
    card: {
      ...card,
      videoMeta: {
        ...card.videoMeta,
        notes: nextNotes,
      },
    },
    frameBlobs,
  };
}

function sortPlans(plans: StudyPlanItem[]): StudyPlanItem[] {
  return [...plans].sort(
    (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''),
  );
}

function sortStickies(stickies: StickyNote[]): StickyNote[] {
  return [...stickies].sort((a, b) => {
    const ap = a.pinned ? 1 : 0;
    const bp = b.pinned ? 1 : 0;
    if (ap !== bp) return bp - ap;
    return (
      Date.parse(b.updatedAt || b.createdAt || '') -
      Date.parse(a.updatedAt || a.createdAt || '')
    );
  });
}

function sortCards(cards: KnowledgeCard[]): KnowledgeCard[] {
  return [...cards].sort((a, b) => {
    const orderDiff = (a.order ?? 0) - (b.order ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

function matchesPluginAnnotation(
  targetKey: string,
  pluginId: string,
  cardIds: Set<string>,
): boolean {
  if (targetKey.startsWith('card:')) {
    return cardIds.has(targetKey.slice(5));
  }
  if (targetKey.startsWith('pdf:')) {
    const cardId = targetKey.slice(4).split(':')[0] ?? '';
    return cardIds.has(cardId);
  }
  if (targetKey.startsWith('video:')) {
    const cardId = targetKey.slice(6).split(':')[0] ?? '';
    return cardIds.has(cardId);
  }
  if (targetKey.startsWith(`ref:${pluginId}:`) || targetKey.startsWith(`plugin:${pluginId}:`)) {
    return true;
  }
  return false;
}

function matchesCardAnnotation(targetKey: string, cardId: string): boolean {
  if (targetKey === `card:${cardId}`) return true;
  if (targetKey.startsWith(`pdf:${cardId}:`)) return true;
  if (targetKey === `video:${cardId}` || targetKey.startsWith(`video:${cardId}:`)) return true;
  return false;
}

// -------------------- IndexedDB Primitives --------------------

export function isLocalDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.addEventListener('complete', () => resolve(), { once: true });
    tx.addEventListener('error', () => reject(tx.error), { once: true });
    tx.addEventListener(
      'abort',
      () => reject(tx.error ?? new Error('IndexedDB transaction aborted')),
      { once: true },
    );
  });
}

function iterateCursor<T>(
  request: IDBRequest<IDBCursorWithValue | null>,
  onRow: (value: T, cursor: IDBCursorWithValue) => void | boolean,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      try {
        const shouldContinue = onRow(cursor.value as T, cursor);
        if (shouldContinue === false) {
          resolve();
          return;
        }
        cursor.continue();
      } catch (err) {
        reject(err);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

function openRawLocalDb(): Promise<IDBDatabase | null> {
  if (!isLocalDbAvailable()) return Promise.resolve(null);
  if (rawDbPromise) return rawDbPromise;

  rawDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(LOCAL_DB_NAME, LOCAL_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LOCAL_STORES.plugins)) {
          db.createObjectStore(LOCAL_STORES.plugins, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.cards)) {
          const cardsStore = db.createObjectStore(LOCAL_STORES.cards, {
            keyPath: 'storageKey',
          });
          cardsStore.createIndex('byPlugin', 'pluginId', { unique: false });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.plans)) {
          db.createObjectStore(LOCAL_STORES.plans, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.stickies)) {
          db.createObjectStore(LOCAL_STORES.stickies, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.annotations)) {
          db.createObjectStore(LOCAL_STORES.annotations, { keyPath: 'targetKey' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.chats)) {
          db.createObjectStore(LOCAL_STORES.chats, { keyPath: 'scopeId' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.chatSessions)) {
          db.createObjectStore(LOCAL_STORES.chatSessions, { keyPath: 'scopeId' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.references)) {
          const refsStore = db.createObjectStore(LOCAL_STORES.references, {
            keyPath: 'key',
          });
          refsStore.createIndex('byPlugin', 'pluginId', { unique: false });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.blobs)) {
          const blobsStore = db.createObjectStore(LOCAL_STORES.blobs, {
            keyPath: 'key',
          });
          blobsStore.createIndex('byPlugin', 'pluginId', { unique: false });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.outbox)) {
          db.createObjectStore(LOCAL_STORES.outbox, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(LOCAL_STORES.kv)) {
          db.createObjectStore(LOCAL_STORES.kv);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          rawDbPromise = null;
          migrationPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        rawDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      rawDbPromise = null;
      resolve(null);
    }
  });

  return rawDbPromise;
}

// -------------------- Automatic One-Time v1 -> v2 Migration --------------------

async function legacyV1DbExists(): Promise<boolean> {
  if (!isLocalDbAvailable()) return false;
  if (typeof indexedDB.databases === 'function') {
    try {
      const list = await indexedDB.databases();
      return list.some((entry) => entry.name === LEGACY_V1_DB_NAME);
    } catch {
      // Fall through to safe open probe
    }
  }
  return true;
}

async function readLegacyV1Data(): Promise<{
  snapshot: LegacyOfflineSnapshot | null;
  annotations: InkAnnotationDoc[];
  outbox: LegacyOutboxRecord[];
} | null> {
  const mightExist = await legacyV1DbExists();
  if (!mightExist) return null;

  return new Promise((resolve) => {
    let createdFresh = false;
    try {
      const req = indexedDB.open(LEGACY_V1_DB_NAME, 1);
      req.onupgradeneeded = () => {
        createdFresh = true;
        // Abort immediately so we do not create an empty ghost v1 database
        req.transaction?.abort();
      };
      req.onerror = () => {
        if (createdFresh) {
          try {
            indexedDB.deleteDatabase(LEGACY_V1_DB_NAME);
          } catch {
            // Ignore cleanup failure
          }
        }
        resolve(null);
      };
      req.onblocked = () => resolve(null);
      req.onsuccess = async () => {
        const legacyDb = req.result;
        try {
          const hasKv = legacyDb.objectStoreNames.contains('kv');
          const hasAnn = legacyDb.objectStoreNames.contains('annotations');
          const hasOutbox = legacyDb.objectStoreNames.contains('outbox');
          const stores = [
            ...(hasKv ? ['kv'] : []),
            ...(hasAnn ? ['annotations'] : []),
            ...(hasOutbox ? ['outbox'] : []),
          ];
          if (stores.length === 0) {
            legacyDb.close();
            resolve(null);
            return;
          }

          const tx = legacyDb.transaction(stores, 'readonly');
          const [snapshot, annotations, outbox] = await Promise.all([
            hasKv
              ? reqToPromise<LegacyOfflineSnapshot | undefined>(
                  tx.objectStore('kv').get('snapshot'),
                )
              : Promise.resolve(undefined),
            hasAnn
              ? reqToPromise<InkAnnotationDoc[]>(tx.objectStore('annotations').getAll())
              : Promise.resolve([]),
            hasOutbox
              ? reqToPromise<LegacyOutboxRecord[]>(tx.objectStore('outbox').getAll())
              : Promise.resolve([]),
          ]);
          legacyDb.close();
          resolve({
            snapshot: snapshot && typeof snapshot === 'object' ? snapshot : null,
            annotations: Array.isArray(annotations) ? annotations : [],
            outbox: Array.isArray(outbox) ? outbox : [],
          });
        } catch {
          try {
            legacyDb.close();
          } catch {
            // Ignore
          }
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

function convertLegacyOutboxItem(raw: LegacyOutboxRecord): LocalOutboxItem | null {
  if (!raw || typeof raw.key !== 'string' || typeof raw.kind !== 'string') {
    return null;
  }
  switch (raw.kind) {
    case 'card_upsert':
      if (typeof raw.pluginId === 'string' && raw.card && typeof raw.updatedAt === 'string') {
        return {
          key: raw.key,
          kind: 'card_upsert',
          pluginId: raw.pluginId,
          card: raw.card as KnowledgeCard,
          updatedAt: raw.updatedAt,
        };
      }
      return null;
    case 'plan_upsert':
      if (raw.plan && typeof raw.updatedAt === 'string') {
        return {
          key: raw.key,
          kind: 'plan_upsert',
          plan: raw.plan as StudyPlanItem,
          updatedAt: raw.updatedAt,
        };
      }
      return null;
    case 'plan_delete':
      if (typeof raw.id === 'string' && typeof raw.deletedAt === 'string') {
        return {
          key: raw.key,
          kind: 'plan_delete',
          id: raw.id,
          deletedAt: raw.deletedAt,
        };
      }
      return null;
    case 'sticky_upsert':
      if (raw.sticky && typeof raw.updatedAt === 'string') {
        return {
          key: raw.key,
          kind: 'sticky_upsert',
          sticky: raw.sticky as StickyNote,
          updatedAt: raw.updatedAt,
        };
      }
      return null;
    case 'sticky_delete':
      if (typeof raw.id === 'string' && typeof raw.deletedAt === 'string') {
        return {
          key: raw.key,
          kind: 'sticky_delete',
          id: raw.id,
          deletedAt: raw.deletedAt,
        };
      }
      return null;
    case 'annotation_upsert':
      if (raw.doc && typeof raw.updatedAt === 'string') {
        return {
          key: raw.key,
          kind: 'annotation_upsert',
          doc: raw.doc as InkAnnotationDoc,
          updatedAt: raw.updatedAt,
        };
      }
      return null;
    case 'chat_upsert': {
      const scopeId =
        typeof raw.scopeId === 'string'
          ? raw.scopeId
          : typeof raw.cardId === 'string'
            ? raw.cardId
            : '';
      if (scopeId && Array.isArray(raw.messages) && typeof raw.updatedAt === 'string') {
        return {
          key: raw.key,
          kind: 'chat_upsert',
          scopeId,
          cardId: scopeId,
          messages: raw.messages as ChatMessage[],
          updatedAt: raw.updatedAt,
        };
      }
      return null;
    }
    default:
      return null;
  }
}

async function runLegacyV1Migration(db: IDBDatabase): Promise<void> {
  try {
    // 1. Check sentinel & whether v2 is empty
    const checkTx = db.transaction(
      [
        LOCAL_STORES.kv,
        LOCAL_STORES.plugins,
        LOCAL_STORES.plans,
        LOCAL_STORES.stickies,
        LOCAL_STORES.annotations,
        LOCAL_STORES.outbox,
      ],
      'readonly',
    );
    const [sentinel, pluginCount, planCount, stickyCount, annCount, outboxCount] =
      await Promise.all([
        reqToPromise<unknown>(checkTx.objectStore(LOCAL_STORES.kv).get(KV_KEYS.migratedV1)),
        reqToPromise<number>(checkTx.objectStore(LOCAL_STORES.plugins).count()),
        reqToPromise<number>(checkTx.objectStore(LOCAL_STORES.plans).count()),
        reqToPromise<number>(checkTx.objectStore(LOCAL_STORES.stickies).count()),
        reqToPromise<number>(checkTx.objectStore(LOCAL_STORES.annotations).count()),
        reqToPromise<number>(checkTx.objectStore(LOCAL_STORES.outbox).count()),
      ]);

    if (sentinel) return;

    const now = new Date().toISOString();
    const isEmpty =
      pluginCount === 0 &&
      planCount === 0 &&
      stickyCount === 0 &&
      annCount === 0 &&
      outboxCount === 0;

    if (!isEmpty) {
      const markTx = db.transaction([LOCAL_STORES.kv], 'readwrite');
      const markDone = txDone(markTx);
      markTx
        .objectStore(LOCAL_STORES.kv)
        .put({ migratedAt: now, skipped: 'v2-non-empty' }, KV_KEYS.migratedV1);
      await markDone;
      return;
    }

    // 2. Read legacy markloop-offline-v1 if present
    const legacy = await readLegacyV1Data();
    if (!legacy) {
      const markTx = db.transaction([LOCAL_STORES.kv], 'readwrite');
      const markDone = txDone(markTx);
      markTx
        .objectStore(LOCAL_STORES.kv)
        .put({ migratedAt: now, skipped: 'no-v1-db' }, KV_KEYS.migratedV1);
      await markDone;
      return;
    }

    // 3. Prepare normalized records & externalized video frame blobs BEFORE write transaction
    const manifests: KnowledgePluginManifest[] = [];
    const storedCards: StoredKnowledgeCard[] = [];
    const frameBlobs: LocalBlobRecord[] = [];

    if (legacy.snapshot && Array.isArray(legacy.snapshot.plugins)) {
      for (const plugin of legacy.snapshot.plugins) {
        if (!plugin || typeof plugin.id !== 'string') continue;
        manifests.push(stripPluginCards(plugin));
        const cards = Array.isArray(plugin.cards) ? plugin.cards : [];
        for (const card of cards) {
          if (!card || typeof card.id !== 'string') continue;
          const normalizedCard: KnowledgeCard = {
            ...card,
            pluginId: card.pluginId || plugin.id,
          };
          const ext = externalizeCardVideoFrames(normalizedCard);
          storedCards.push(toStoredCard(ext.card));
          frameBlobs.push(...ext.frameBlobs);
        }
      }
    }

    const plans = Array.isArray(legacy.snapshot?.plans) ? legacy.snapshot.plans : [];
    const stickies = Array.isArray(legacy.snapshot?.stickies) ? legacy.snapshot.stickies : [];
    const chatEntries =
      legacy.snapshot?.chatsByCard && typeof legacy.snapshot.chatsByCard === 'object'
        ? Object.entries(legacy.snapshot.chatsByCard)
        : [];
    const outboxItems = legacy.outbox
      .map(convertLegacyOutboxItem)
      .filter((item): item is LocalOutboxItem => item !== null);

    // 4. Write atomically into markloop-local-v2
    const writeTx = db.transaction(
      [
        LOCAL_STORES.plugins,
        LOCAL_STORES.cards,
        LOCAL_STORES.plans,
        LOCAL_STORES.stickies,
        LOCAL_STORES.annotations,
        LOCAL_STORES.chats,
        LOCAL_STORES.blobs,
        LOCAL_STORES.outbox,
        LOCAL_STORES.kv,
      ],
      'readwrite',
    );
    const writeDone = txDone(writeTx);
    writeDone.catch(() => {});

    const pluginsStore = writeTx.objectStore(LOCAL_STORES.plugins);
    for (const m of manifests) pluginsStore.put(m);

    const cardsStore = writeTx.objectStore(LOCAL_STORES.cards);
    for (const c of storedCards) cardsStore.put(c);

    const blobsStore = writeTx.objectStore(LOCAL_STORES.blobs);
    for (const b of frameBlobs) blobsStore.put(b);

    const plansStore = writeTx.objectStore(LOCAL_STORES.plans);
    for (const p of plans) {
      if (p && typeof p.id === 'string') plansStore.put(p);
    }

    const stickiesStore = writeTx.objectStore(LOCAL_STORES.stickies);
    for (const s of stickies) {
      if (s && typeof s.id === 'string') stickiesStore.put(s);
    }

    const annStore = writeTx.objectStore(LOCAL_STORES.annotations);
    for (const doc of legacy.annotations) {
      if (doc && typeof doc.targetKey === 'string') annStore.put(doc);
    }

    const chatsStore = writeTx.objectStore(LOCAL_STORES.chats);
    for (const [scopeId, messages] of chatEntries) {
      if (scopeId && Array.isArray(messages) && messages.length > 0) {
        const lastTs = messages[messages.length - 1]?.timestamp || now;
        const chatRec: LocalChatRecord = {
          scopeId,
          messages,
          updatedAt: lastTs,
        };
        chatsStore.put(chatRec);
      }
    }

    const outboxStore = writeTx.objectStore(LOCAL_STORES.outbox);
    for (const item of outboxItems) outboxStore.put(item);

    const kvStore = writeTx.objectStore(LOCAL_STORES.kv);
    const existingSyncCfg = await reqToPromise<PeerSyncConfig | undefined>(
      kvStore.get(KV_KEYS.syncConfig),
    );
    if (!existingSyncCfg && legacy.snapshot) {
      const migratedSync: PeerSyncConfig = {
        ...DEFAULT_PEER_SYNC_CONFIG,
        serverRev:
          typeof legacy.snapshot.serverRev === 'number' ? legacy.snapshot.serverRev : 0,
        lastSyncedAt:
          typeof legacy.snapshot.lastSyncedAt === 'string'
            ? legacy.snapshot.lastSyncedAt
            : null,
      };
      kvStore.put(migratedSync, KV_KEYS.syncConfig);
    }

    kvStore.put(
      {
        migratedAt: now,
        fromVersion: 1,
        plugins: manifests.length,
        cards: storedCards.length,
        annotations: legacy.annotations.length,
        outbox: outboxItems.length,
      },
      KV_KEYS.migratedV1,
    );

    await writeDone;
  } catch {
    // Migration is fail-soft so local DB remains usable even if v1 was corrupted
  }
}

export async function openLocalDb(): Promise<IDBDatabase | null> {
  const db = await openRawLocalDb();
  if (!db) return null;
  if (!migrationPromise) {
    migrationPromise = runLegacyV1Migration(db);
  }
  await migrationPromise;
  return db;
}

export async function deleteLegacyV1Database(): Promise<boolean> {
  if (!isLocalDbAvailable()) return false;
  const db = await openLocalDb();
  if (!db) return false;
  // Only delete legacy DB after v1 migration sentinel is confirmed
  try {
    const tx = db.transaction([LOCAL_STORES.kv], 'readonly');
    const sentinel = await reqToPromise<unknown>(
      tx.objectStore(LOCAL_STORES.kv).get(KV_KEYS.migratedV1),
    );
    if (!sentinel) return false;
  } catch {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(LEGACY_V1_DB_NAME);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T,
  fallback: T,
): Promise<T> {
  return openLocalDb().then(async (db) => {
    if (!db) return fallback;
    try {
      const tx = db.transaction(storeNames, mode);
      // Attach oncomplete/onerror synchronously before any await so completion is never missed
      const done = mode === 'readwrite' ? txDone(tx) : null;
      done?.catch(() => {});
      const result = await executor(tx);
      if (done) {
        await done;
      }
      return result;
    } catch {
      return fallback;
    }
  });
}

// -------------------- Plugins & Cards CRUD --------------------

export async function listPluginManifests(): Promise<KnowledgePluginManifest[]> {
  return runTx(
    [LOCAL_STORES.plugins],
    'readonly',
    async (tx) => {
      const raw = await reqToPromise<KnowledgePluginManifest[]>(
        tx.objectStore(LOCAL_STORES.plugins).getAll(),
      );
      if (!Array.isArray(raw)) return [];
      return raw.map(stripPluginCards);
    },
    [],
  );
}

export async function getPluginManifest(
  pluginId: string,
): Promise<KnowledgePluginManifest | null> {
  if (!pluginId) return null;
  return runTx(
    [LOCAL_STORES.plugins],
    'readonly',
    async (tx) => {
      const raw = await reqToPromise<KnowledgePluginManifest | undefined>(
        tx.objectStore(LOCAL_STORES.plugins).get(pluginId),
      );
      return raw ? stripPluginCards(raw) : null;
    },
    null,
  );
}

export async function savePluginManifest(
  manifest: KnowledgePluginManifest | KnowledgePluginWithCards,
): Promise<KnowledgePluginManifest> {
  const clean = stripPluginCards(manifest);
  await runTx(
    [LOCAL_STORES.plugins],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.plugins).put(clean);
    },
    undefined,
  );
  return clean;
}

export async function deletePluginManifest(pluginId: string): Promise<void> {
  if (!pluginId) return;
  await runTx(
    [LOCAL_STORES.plugins],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.plugins).delete(pluginId);
    },
    undefined,
  );
}

export function isCardTrashed(card: KnowledgeCard | StoredKnowledgeCard): boolean {
  return typeof card.deletedAt === 'string' && card.deletedAt.trim().length > 0;
}

export async function listCardsByPlugin(
  pluginId: string,
  options?: { includeTrashed?: boolean },
): Promise<KnowledgeCard[]> {
  if (!pluginId) return [];
  const includeTrashed = options?.includeTrashed === true;
  return runTx(
    [LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const index = tx.objectStore(LOCAL_STORES.cards).index('byPlugin');
      const rows = await reqToPromise<StoredKnowledgeCard[]>(
        index.getAll(IDBKeyRange.only(pluginId)),
      );
      if (!Array.isArray(rows)) return [];
      const cards = rows
        .map(stripCardStorageKey)
        .filter((card) => includeTrashed || !isCardTrashed(card));
      return sortCards(cards);
    },
    [],
  );
}

export async function listAllCards(options?: {
  includeTrashed?: boolean;
}): Promise<KnowledgeCard[]> {
  const includeTrashed = options?.includeTrashed === true;
  return runTx(
    [LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const rows = await reqToPromise<StoredKnowledgeCard[]>(
        tx.objectStore(LOCAL_STORES.cards).getAll(),
      );
      if (!Array.isArray(rows)) return [];
      const cards = rows
        .map(stripCardStorageKey)
        .filter((card) => includeTrashed || !isCardTrashed(card));
      return sortCards(cards);
    },
    [],
  );
}

export async function getCard(
  pluginId: string,
  cardId: string,
): Promise<KnowledgeCard | null> {
  if (!pluginId || !cardId) return null;
  return runTx(
    [LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const row = await reqToPromise<StoredKnowledgeCard | undefined>(
        tx.objectStore(LOCAL_STORES.cards).get(makeCardStorageKey(pluginId, cardId)),
      );
      return row ? stripCardStorageKey(row) : null;
    },
    null,
  );
}

export async function findCardById(cardId: string): Promise<KnowledgeCard | null> {
  if (!cardId) return null;
  return runTx(
    [LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      let found: KnowledgeCard | null = null;
      await iterateCursor<StoredKnowledgeCard>(
        tx.objectStore(LOCAL_STORES.cards).openCursor(),
        (val) => {
          if (val.id === cardId) {
            found = stripCardStorageKey(val);
            return false;
          }
          return true;
        },
      );
      return found;
    },
    null,
  );
}

/**
 * Upserts a card into `cards`, automatically externalizing inline `videoMeta.notes[].frameDataUrl`
 * into the lazy `blobs` store and cleaning up any orphaned frame blobs removed from that card.
 */
export async function saveCard(card: KnowledgeCard): Promise<KnowledgeCard> {
  const { card: cleanCard, frameBlobs } = externalizeCardVideoFrames(card);
  const stored = toStoredCard(cleanCard);
  const shouldPruneFrames =
    cleanCard.renderKind === 'video-companion' || cleanCard.videoMeta !== undefined;
  const activeFrameKeys = new Set<string>(
    (cleanCard.videoMeta?.notes ?? [])
      .map((n) => n.frameAssetId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .map((assetId) => makeVideoFrameBlobKey(cleanCard.pluginId, cleanCard.id, assetId)),
  );
  const cardFramePrefix = makeCardFrameBlobPrefix(cleanCard.pluginId, cleanCard.id);

  await runTx(
    [LOCAL_STORES.cards, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.cards).put(stored);
      const blobsStore = tx.objectStore(LOCAL_STORES.blobs);
      for (const blobRec of frameBlobs) {
        blobsStore.put(blobRec);
      }

      if (shouldPruneFrames) {
        const index = blobsStore.index('byPlugin');
        await iterateCursor<LocalBlobRecord>(
          index.openCursor(IDBKeyRange.only(cleanCard.pluginId)),
          (rec, cursor) => {
            if (rec.key.startsWith(cardFramePrefix) && !activeFrameKeys.has(rec.key)) {
              cursor.delete();
            }
          },
        );
      }

    },
    undefined,
  );

  return cleanCard;
}

export async function saveCardsBatch(cards: KnowledgeCard[]): Promise<KnowledgeCard[]> {
  if (cards.length === 0) return [];
  const prepared = cards.map((c) => externalizeCardVideoFrames(c));
  const cleanCards = prepared.map((p) => p.card);
  const allBlobs = prepared.flatMap((p) => p.frameBlobs);

  await runTx(
    [LOCAL_STORES.cards, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      for (const card of cleanCards) {
        cardsStore.put(toStoredCard(card));
      }
      if (allBlobs.length > 0) {
        const blobsStore = tx.objectStore(LOCAL_STORES.blobs);
        for (const b of allBlobs) {
          blobsStore.put(b);
        }
      }
    },
    undefined,
  );

  return cleanCards;
}

/**
 * Soft-deletes a card into the Apple-style Trash Bin by setting `deletedAt` & `updatedAt`.
 * Lossless: preserves chats, chatSessions, ink annotations, and externalized video frame blobs
 * so restoring the card brings everything back intact.
 */
export async function trashCard(
  pluginId: string,
  cardId: string,
): Promise<KnowledgeCard | null> {
  if (!pluginId || !cardId) return null;
  const storageKey = makeCardStorageKey(pluginId, cardId);
  const now = new Date().toISOString();
  return runTx(
    [LOCAL_STORES.cards],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.cards);
      const existing = await reqToPromise<StoredKnowledgeCard | undefined>(
        store.get(storageKey),
      );
      if (!existing) return null;
      const clean = stripCardStorageKey(existing);
      const trashed: KnowledgeCard = {
        ...clean,
        deletedAt: now,
        updatedAt: now,
      };
      store.put(toStoredCard(trashed));
      return trashed;
    },
    null,
  );
}

/**
 * Lists soft-deleted cards in the Trash Bin (for one `pluginId`, or across all plugins if omitted),
 * sorted newest `deletedAt` first.
 */
export async function listTrashedCards(pluginId?: string): Promise<KnowledgeCard[]> {
  return runTx(
    [LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      const rows = pluginId
        ? await reqToPromise<StoredKnowledgeCard[]>(
            cardsStore.index('byPlugin').getAll(IDBKeyRange.only(pluginId)),
          )
        : await reqToPromise<StoredKnowledgeCard[]>(cardsStore.getAll());
      if (!Array.isArray(rows)) return [];
      return rows
        .map(stripCardStorageKey)
        .filter((card) => isCardTrashed(card))
        .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
    },
    [],
  );
}

/**
 * Restores a soft-deleted card from the Trash Bin (clears `deletedAt` and bumps `updatedAt`).
 */
export async function restoreCard(
  pluginId: string,
  cardId: string,
): Promise<KnowledgeCard | null> {
  if (!pluginId || !cardId) return null;
  const storageKey = makeCardStorageKey(pluginId, cardId);
  const now = new Date().toISOString();
  return runTx(
    [LOCAL_STORES.cards],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.cards);
      const existing = await reqToPromise<StoredKnowledgeCard | undefined>(
        store.get(storageKey),
      );
      if (!existing) return null;
      const { deletedAt: _removed, ...rest } = stripCardStorageKey(existing);
      const restored: KnowledgeCard = {
        ...rest,
        updatedAt: now,
      };
      store.put(toStoredCard(restored));
      return restored;
    },
    null,
  );
}

/**
 * Permanently hard-deletes a card along with its owned local artifacts (externalized video
 * frame blobs, card-scoped chats & sessions, and card/PDF ink annotations). Does NOT enqueue outbox items.
 */
export async function permanentlyDeleteCard(
  pluginId: string,
  cardId: string,
): Promise<boolean> {
  if (!pluginId || !cardId) return false;
  const storageKey = makeCardStorageKey(pluginId, cardId);
  const framePrefix = makeCardFrameBlobPrefix(pluginId, cardId);

  return runTx(
    [
      LOCAL_STORES.cards,
      LOCAL_STORES.blobs,
      LOCAL_STORES.chats,
      LOCAL_STORES.chatSessions,
      LOCAL_STORES.annotations,
    ],
    'readwrite',
    async (tx) => {
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      const existing = await reqToPromise<StoredKnowledgeCard | undefined>(
        cardsStore.get(storageKey),
      );
      cardsStore.delete(storageKey);
      tx.objectStore(LOCAL_STORES.chats).delete(cardId);
      tx.objectStore(LOCAL_STORES.chatSessions).delete(cardId);

      const blobsIndex = tx.objectStore(LOCAL_STORES.blobs).index('byPlugin');
      await iterateCursor<LocalBlobRecord>(
        blobsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (rec, cursor) => {
          if (rec.key.startsWith(framePrefix)) {
            cursor.delete();
          }
        },
      );

      const annStore = tx.objectStore(LOCAL_STORES.annotations);
      await iterateCursor<InkAnnotationDoc>(annStore.openCursor(), (doc, cursor) => {
        if (matchesCardAnnotation(doc.targetKey, cardId)) {
          cursor.delete();
        }
      });

      return Boolean(existing);
    },
    false,
  );
}

/**
 * Permanently deletes all soft-deleted (trashed) cards in `pluginId` along with their
 * externalized video frame blobs, chats/sessions, and ink annotations in one atomic transaction.
 */
export async function emptyTrash(
  pluginId: string,
): Promise<{ purged: number; deletedCardIds: string[] }> {
  if (!pluginId) return { purged: 0, deletedCardIds: [] };

  return runTx(
    [
      LOCAL_STORES.cards,
      LOCAL_STORES.blobs,
      LOCAL_STORES.chats,
      LOCAL_STORES.chatSessions,
      LOCAL_STORES.annotations,
    ],
    'readwrite',
    async (tx) => {
      const deletedCardIds: string[] = [];
      const cardsIndex = tx.objectStore(LOCAL_STORES.cards).index('byPlugin');
      await iterateCursor<StoredKnowledgeCard>(
        cardsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (card, cursor) => {
          if (isCardTrashed(card)) {
            deletedCardIds.push(card.id);
            cursor.delete();
          }
        },
      );

      if (deletedCardIds.length === 0) {
        return { purged: 0, deletedCardIds: [] };
      }

      const deletedSet = new Set(deletedCardIds);
      const chatsStore = tx.objectStore(LOCAL_STORES.chats);
      const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);
      for (const cardId of deletedCardIds) {
        chatsStore.delete(cardId);
        sessionsStore.delete(cardId);
      }

      const framePrefixes = deletedCardIds.map((cardId) =>
        makeCardFrameBlobPrefix(pluginId, cardId),
      );
      const blobsIndex = tx.objectStore(LOCAL_STORES.blobs).index('byPlugin');
      await iterateCursor<LocalBlobRecord>(
        blobsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (rec, cursor) => {
          if (framePrefixes.some((prefix) => rec.key.startsWith(prefix))) {
            cursor.delete();
          }
        },
      );

      const annStore = tx.objectStore(LOCAL_STORES.annotations);
      await iterateCursor<InkAnnotationDoc>(annStore.openCursor(), (doc, cursor) => {
        for (const cardId of deletedSet) {
          if (matchesCardAnnotation(doc.targetKey, cardId)) {
            cursor.delete();
            break;
          }
        }
      });

      return { purged: deletedCardIds.length, deletedCardIds };
    },
    { purged: 0, deletedCardIds: [] },
  );
}

/**
 * Deletes a card along with its owned local artifacts (externalized video frame blobs,
 * card-scoped chats & sessions, and card/PDF ink annotations). Does NOT enqueue outbox items.
 */
export async function deleteCard(pluginId: string, cardId: string): Promise<void> {
  await permanentlyDeleteCard(pluginId, cardId);
}

/**
 * Fast boot loader: assembles normalized plugin manifests + active cards sorted by `order`
 * (excludes soft-deleted Trash cards unless `includeTrashed: true`).
 * Zero chats, chatSessions, references, or blobs are touched or loaded into RAM!
 */
export async function listPluginsWithCards(options?: {
  includeTrashed?: boolean;
}): Promise<KnowledgePluginWithCards[]> {
  const includeTrashed = options?.includeTrashed === true;
  return runTx(
    [LOCAL_STORES.plugins, LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const [manifests, cardRows] = await Promise.all([
        reqToPromise<KnowledgePluginManifest[]>(
          tx.objectStore(LOCAL_STORES.plugins).getAll(),
        ),
        reqToPromise<StoredKnowledgeCard[]>(tx.objectStore(LOCAL_STORES.cards).getAll()),
      ]);

      const cardsByPlugin = new Map<string, KnowledgeCard[]>();
      for (const row of Array.isArray(cardRows) ? cardRows : []) {
        const card = stripCardStorageKey(row);
        if (!includeTrashed && isCardTrashed(card)) continue;
        const list = cardsByPlugin.get(card.pluginId);
        if (list) {
          list.push(card);
        } else {
          cardsByPlugin.set(card.pluginId, [card]);
        }
      }

      const result: KnowledgePluginWithCards[] = [];
      for (const manifest of Array.isArray(manifests) ? manifests : []) {
        const clean = stripPluginCards(manifest);
        const pluginCards = sortCards(cardsByPlugin.get(clean.id) ?? []);
        result.push({
          ...clean,
          cards: pluginCards,
        });
      }
      return result;
    },
    [],
  );
}

export async function getPluginWithCards(
  pluginId: string,
  options?: { includeTrashed?: boolean },
): Promise<KnowledgePluginWithCards | null> {
  if (!pluginId) return null;
  const includeTrashed = options?.includeTrashed === true;
  return runTx(
    [LOCAL_STORES.plugins, LOCAL_STORES.cards],
    'readonly',
    async (tx) => {
      const [manifest, cardRows] = await Promise.all([
        reqToPromise<KnowledgePluginManifest | undefined>(
          tx.objectStore(LOCAL_STORES.plugins).get(pluginId),
        ),
        reqToPromise<StoredKnowledgeCard[]>(
          tx
            .objectStore(LOCAL_STORES.cards)
            .index('byPlugin')
            .getAll(IDBKeyRange.only(pluginId)),
        ),
      ]);
      if (!manifest) return null;
      const cards = (Array.isArray(cardRows) ? cardRows : [])
        .map(stripCardStorageKey)
        .filter((card) => includeTrashed || !isCardTrashed(card));
      return {
        ...stripPluginCards(manifest),
        cards: sortCards(cards),
      };
    },
    null,
  );
}

/**
 * Replaces all local plugin manifests and cards (for full snapshot sync).
 * Automatically externalizes any inline video frames and never touches `localSettings`,
 * `references`, or `chats`.
 */
export async function replaceAllPluginsWithCards(
  plugins: KnowledgePluginWithCards[],
): Promise<void> {
  const manifests: KnowledgePluginManifest[] = [];
  const storedCards: StoredKnowledgeCard[] = [];
  const frameBlobs: LocalBlobRecord[] = [];

  for (const plugin of plugins) {
    if (!plugin || typeof plugin.id !== 'string') continue;
    manifests.push(stripPluginCards(plugin));
    for (const card of Array.isArray(plugin.cards) ? plugin.cards : []) {
      const normalizedCard: KnowledgeCard = {
        ...card,
        pluginId: card.pluginId || plugin.id,
      };
      const ext = externalizeCardVideoFrames(normalizedCard);
      storedCards.push(toStoredCard(ext.card));
      frameBlobs.push(...ext.frameBlobs);
    }
  }

  await runTx(
    [LOCAL_STORES.plugins, LOCAL_STORES.cards, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      const pluginsStore = tx.objectStore(LOCAL_STORES.plugins);
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      const blobsStore = tx.objectStore(LOCAL_STORES.blobs);

      pluginsStore.clear();
      cardsStore.clear();

      for (const m of manifests) pluginsStore.put(m);
      for (const c of storedCards) cardsStore.put(c);
      for (const b of frameBlobs) blobsStore.put(b);

    },
    undefined,
  );
}

/**
 * Upserts a subset of plugins and their cards (ideal for selective peer sync without
 * deleting unrelated local-only plugins!).
 */
export async function upsertPluginsWithCards(
  plugins: KnowledgePluginWithCards[],
): Promise<void> {
  if (plugins.length === 0) return;
  const manifests: KnowledgePluginManifest[] = [];
  const storedCards: StoredKnowledgeCard[] = [];
  const frameBlobs: LocalBlobRecord[] = [];

  for (const plugin of plugins) {
    if (!plugin || typeof plugin.id !== 'string') continue;
    manifests.push(stripPluginCards(plugin));
    for (const card of Array.isArray(plugin.cards) ? plugin.cards : []) {
      const normalizedCard: KnowledgeCard = {
        ...card,
        pluginId: card.pluginId || plugin.id,
      };
      const ext = externalizeCardVideoFrames(normalizedCard);
      storedCards.push(toStoredCard(ext.card));
      frameBlobs.push(...ext.frameBlobs);
    }
  }

  await runTx(
    [LOCAL_STORES.plugins, LOCAL_STORES.cards, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      const pluginsStore = tx.objectStore(LOCAL_STORES.plugins);
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      const blobsStore = tx.objectStore(LOCAL_STORES.blobs);

      for (const m of manifests) pluginsStore.put(m);
      for (const c of storedCards) cardsStore.put(c);
      for (const b of frameBlobs) blobsStore.put(b);

    },
    undefined,
  );
}

// -------------------- Plans CRUD --------------------

export async function listPlans(): Promise<StudyPlanItem[]> {
  return runTx(
    [LOCAL_STORES.plans],
    'readonly',
    async (tx) => {
      const rows = await reqToPromise<StudyPlanItem[]>(
        tx.objectStore(LOCAL_STORES.plans).getAll(),
      );
      return Array.isArray(rows) ? sortPlans(rows) : [];
    },
    [],
  );
}

export async function getPlan(id: string): Promise<StudyPlanItem | null> {
  if (!id) return null;
  return runTx(
    [LOCAL_STORES.plans],
    'readonly',
    async (tx) => {
      const row = await reqToPromise<StudyPlanItem | undefined>(
        tx.objectStore(LOCAL_STORES.plans).get(id),
      );
      return row ?? null;
    },
    null,
  );
}

export async function savePlan(plan: StudyPlanItem): Promise<StudyPlanItem> {
  await runTx(
    [LOCAL_STORES.plans],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.plans).put(plan);
    },
    undefined,
  );
  return plan;
}

export async function savePlansBatch(plans: StudyPlanItem[]): Promise<void> {
  if (plans.length === 0) return;
  await runTx(
    [LOCAL_STORES.plans],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.plans);
      for (const p of plans) {
        if (p && typeof p.id === 'string') store.put(p);
      }
    },
    undefined,
  );
}

export async function replaceAllPlans(plans: StudyPlanItem[]): Promise<void> {
  await runTx(
    [LOCAL_STORES.plans],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.plans);
      store.clear();
      for (const p of plans) {
        if (p && typeof p.id === 'string') store.put(p);
      }
    },
    undefined,
  );
}

export async function deletePlan(id: string): Promise<void> {
  if (!id) return;
  await runTx(
    [LOCAL_STORES.plans],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.plans).delete(id);
    },
    undefined,
  );
}

// -------------------- Stickies CRUD --------------------

export async function listStickies(): Promise<StickyNote[]> {
  return runTx(
    [LOCAL_STORES.stickies],
    'readonly',
    async (tx) => {
      const rows = await reqToPromise<StickyNote[]>(
        tx.objectStore(LOCAL_STORES.stickies).getAll(),
      );
      return Array.isArray(rows) ? sortStickies(rows) : [];
    },
    [],
  );
}

export async function getSticky(id: string): Promise<StickyNote | null> {
  if (!id) return null;
  return runTx(
    [LOCAL_STORES.stickies],
    'readonly',
    async (tx) => {
      const row = await reqToPromise<StickyNote | undefined>(
        tx.objectStore(LOCAL_STORES.stickies).get(id),
      );
      return row ?? null;
    },
    null,
  );
}

export async function saveSticky(sticky: StickyNote): Promise<StickyNote> {
  await runTx(
    [LOCAL_STORES.stickies],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.stickies).put(sticky);
    },
    undefined,
  );
  return sticky;
}

export async function saveStickiesBatch(stickies: StickyNote[]): Promise<void> {
  if (stickies.length === 0) return;
  await runTx(
    [LOCAL_STORES.stickies],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.stickies);
      for (const s of stickies) {
        if (s && typeof s.id === 'string') store.put(s);
      }
    },
    undefined,
  );
}

export async function replaceAllStickies(stickies: StickyNote[]): Promise<void> {
  await runTx(
    [LOCAL_STORES.stickies],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.stickies);
      store.clear();
      for (const s of stickies) {
        if (s && typeof s.id === 'string') store.put(s);
      }
    },
    undefined,
  );
}

export async function deleteSticky(id: string): Promise<void> {
  if (!id) return;
  await runTx(
    [LOCAL_STORES.stickies],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.stickies).delete(id);
    },
    undefined,
  );
}

// -------------------- Annotations CRUD --------------------

export async function getAnnotation(
  targetKey: string,
): Promise<InkAnnotationDoc | null> {
  if (!targetKey) return null;
  return runTx(
    [LOCAL_STORES.annotations],
    'readonly',
    async (tx) => {
      const doc = await reqToPromise<InkAnnotationDoc | undefined>(
        tx.objectStore(LOCAL_STORES.annotations).get(targetKey),
      );
      return doc && Array.isArray(doc.strokes) ? doc : null;
    },
    null,
  );
}

export async function listAnnotationsByPrefix(
  prefix: string,
): Promise<InkAnnotationDoc[]> {
  return runTx(
    [LOCAL_STORES.annotations],
    'readonly',
    async (tx) => {
      const docs: InkAnnotationDoc[] = [];
      await iterateCursor<InkAnnotationDoc>(
        tx.objectStore(LOCAL_STORES.annotations).openCursor(),
        (doc) => {
          if (doc && typeof doc.targetKey === 'string' && doc.targetKey.startsWith(prefix)) {
            docs.push(doc);
          }
        },
      );
      return docs;
    },
    [],
  );
}

export async function listAllAnnotations(): Promise<InkAnnotationDoc[]> {
  return runTx(
    [LOCAL_STORES.annotations],
    'readonly',
    async (tx) => {
      const rows = await reqToPromise<InkAnnotationDoc[]>(
        tx.objectStore(LOCAL_STORES.annotations).getAll(),
      );
      return Array.isArray(rows) ? rows : [];
    },
    [],
  );
}

export async function saveAnnotation(doc: InkAnnotationDoc): Promise<InkAnnotationDoc> {
  await runTx(
    [LOCAL_STORES.annotations],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.annotations).put(doc);
    },
    undefined,
  );
  return doc;
}

export async function saveAnnotationsBatch(docs: InkAnnotationDoc[]): Promise<void> {
  if (docs.length === 0) return;
  await runTx(
    [LOCAL_STORES.annotations],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.annotations);
      for (const doc of docs) {
        if (doc && typeof doc.targetKey === 'string') {
          store.put(doc);
        }
      }
    },
    undefined,
  );
}

export async function mergeAndSaveAnnotation(
  incoming: InkAnnotationDoc,
): Promise<InkAnnotationDoc> {
  return runTx(
    [LOCAL_STORES.annotations],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.annotations);
      const existing = await reqToPromise<InkAnnotationDoc | undefined>(
        store.get(incoming.targetKey),
      );
      const merged = mergeAnnotationDocs(existing ?? null, incoming);
      store.put(merged);
      return merged;
    },
    incoming,
  );
}

export async function deleteAnnotation(targetKey: string): Promise<void> {
  if (!targetKey) return;
  await runTx(
    [LOCAL_STORES.annotations],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.annotations).delete(targetKey);
    },
    undefined,
  );
}

// -------------------- Lazy Chats & Multi-Session CRUD --------------------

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

function toSessionSummary(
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

function sortSessionSummaries(doc: LocalChatSessionsDoc): ChatSessionSummary[] {
  return doc.sessions
    .filter((s) => s.messages.length > 0 || s.id === doc.activeSessionId)
    .map((s) => toSessionSummary(s, doc.activeSessionId))
    .sort((a, b) => {
      const timeDiff = (b.updatedAt || '').localeCompare(a.updatedAt || '');
      if (timeDiff !== 0) return timeDiff;
      if (a.active !== b.active) return a.active ? -1 : 1;
      return b.id.localeCompare(a.id);
    });
}

function pruneSessionsDoc(doc: LocalChatSessionsDoc): LocalChatSessionsDoc {
  const kept = doc.sessions.filter(
    (s) => s.messages.length > 0 || s.id === doc.activeSessionId,
  );
  let trimmed = kept;
  if (kept.length > MAX_CHAT_SESSIONS_PER_SCOPE) {
    const active = kept.find((s) => s.id === doc.activeSessionId) ?? null;
    const inactive = kept
      .filter((s) => s.id !== doc.activeSessionId)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(
        0,
        active ? MAX_CHAT_SESSIONS_PER_SCOPE - 1 : MAX_CHAT_SESSIONS_PER_SCOPE,
      );
    trimmed = active ? [active, ...inactive] : inactive;
  }

  return {
    scopeId: doc.scopeId,
    activeSessionId: doc.activeSessionId,
    updatedAt: doc.updatedAt || new Date().toISOString(),
    sessions: trimmed.map((s) => ({
      ...s,
      scopeId: doc.scopeId,
      messageCount: s.messages.length,
      active: s.id === doc.activeSessionId,
    })),
  };
}

function normalizeSessionsDoc(
  scopeId: string,
  raw: LocalChatSessionsDoc | undefined,
  fallbackMessages: ChatMessage[],
): LocalChatSessionsDoc {
  const now = new Date().toISOString();
  if (raw && Array.isArray(raw.sessions)) {
    const validSessions: ChatSessionRecord[] = raw.sessions
      .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.messages))
      .map((s) => ({
        id: s.id,
        scopeId,
        title: typeof s.title === 'string' ? s.title : deriveSessionTitle(s.messages),
        preview:
          typeof s.preview === 'string' ? s.preview : deriveSessionPreview(s.messages),
        messageCount: s.messages.length,
        createdAt: typeof s.createdAt === 'string' && s.createdAt ? s.createdAt : now,
        updatedAt: typeof s.updatedAt === 'string' && s.updatedAt ? s.updatedAt : now,
        active: s.id === raw.activeSessionId,
        messages: s.messages,
      }));

    const activeSessionId =
      typeof raw.activeSessionId === 'string' &&
      validSessions.some((s) => s.id === raw.activeSessionId)
        ? raw.activeSessionId
        : (validSessions[0]?.id ?? null);

    return {
      scopeId,
      activeSessionId,
      sessions: validSessions,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
    };
  }

  if (fallbackMessages.length > 0) {
    const firstTs = fallbackMessages[0]?.timestamp || now;
    const lastTs = fallbackMessages[fallbackMessages.length - 1]?.timestamp || firstTs;
    const adopted: ChatSessionRecord = {
      id: generateLocalId('sess'),
      scopeId,
      title: deriveSessionTitle(fallbackMessages),
      preview: deriveSessionPreview(fallbackMessages),
      messageCount: fallbackMessages.length,
      createdAt: firstTs,
      updatedAt: lastTs,
      active: true,
      messages: [...fallbackMessages],
    };
    return {
      scopeId,
      activeSessionId: adopted.id,
      sessions: [adopted],
      updatedAt: lastTs,
    };
  }

  return {
    scopeId,
    activeSessionId: null,
    sessions: [],
    updatedAt: now,
  };
}

/**
 * Lazy-loads chat history for a single `scopeId`. Never bulk-loads other scopes.
 */
export async function getChatMessages(scopeId: string): Promise<ChatMessage[]> {
  if (!scopeId) return [];
  return runTx(
    [LOCAL_STORES.chats, LOCAL_STORES.chatSessions],
    'readonly',
    async (tx) => {
      const [sessionsDoc, chatRec] = await Promise.all([
        reqToPromise<LocalChatSessionsDoc | undefined>(
          tx.objectStore(LOCAL_STORES.chatSessions).get(scopeId),
        ),
        reqToPromise<LocalChatRecord | undefined>(
          tx.objectStore(LOCAL_STORES.chats).get(scopeId),
        ),
      ]);

      if (sessionsDoc && Array.isArray(sessionsDoc.sessions)) {
        const active = sessionsDoc.sessions.find(
          (s) => s.id === sessionsDoc.activeSessionId,
        );
        if (active && Array.isArray(active.messages)) {
          return [...active.messages];
        }
      }

      return chatRec && Array.isArray(chatRec.messages) ? [...chatRec.messages] : [];
    },
    [],
  );
}

/**
 * Persists chat messages for `scopeId` and keeps the active `chatSessions` record in sync.
 */
export async function saveChatMessages(
  scopeId: string,
  messages: ChatMessage[],
): Promise<ChatMessage[]> {
  if (!scopeId) return [];
  const now = new Date().toISOString();
  const normalized: ChatMessage[] = (Array.isArray(messages) ? messages : [])
    .filter(
      (m) =>
        m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
    )
    .map((m) => ({
      ...m,
      id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : generateLocalId('msg'),
      timestamp:
        typeof m.timestamp === 'string' && m.timestamp.trim() ? m.timestamp : now,
    }));

  await runTx(
    [LOCAL_STORES.chats, LOCAL_STORES.chatSessions],
    'readwrite',
    async (tx) => {
      const chatsStore = tx.objectStore(LOCAL_STORES.chats);
      const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);

      if (normalized.length > 0) {
        const rec: LocalChatRecord = {
          scopeId,
          messages: normalized,
          updatedAt: normalized[normalized.length - 1]?.timestamp || now,
        };
        chatsStore.put(rec);
      } else {
        chatsStore.delete(scopeId);
      }

      const rawSessions = await reqToPromise<LocalChatSessionsDoc | undefined>(
        sessionsStore.get(scopeId),
      );
      if (rawSessions || normalized.length > 0) {
        const doc = normalizeSessionsDoc(scopeId, rawSessions, []);
        let active = doc.sessions.find((s) => s.id === doc.activeSessionId);
        if (!active && normalized.length > 0) {
          active = {
            id: generateLocalId('sess'),
            scopeId,
            title: deriveSessionTitle(normalized),
            preview: deriveSessionPreview(normalized),
            messageCount: normalized.length,
            createdAt: normalized[0]?.timestamp || now,
            updatedAt: now,
            active: true,
            messages: [...normalized],
          };
          doc.sessions.unshift(active);
          doc.activeSessionId = active.id;
        } else if (active) {
          active.messages = [...normalized];
          active.messageCount = normalized.length;
          if (!active.title.trim()) {
            active.title = deriveSessionTitle(normalized);
          }
          active.preview = deriveSessionPreview(normalized);
          active.updatedAt = normalized[normalized.length - 1]?.timestamp || now;
        }
        doc.updatedAt = now;
        const pruned = pruneSessionsDoc(doc);
        if (pruned.sessions.length === 0) {
          sessionsStore.delete(scopeId);
        } else {
          sessionsStore.put(pruned);
        }
      }

    },
    undefined,
  );

  return normalized;
}

export async function appendChatMessage(
  scopeId: string,
  msg: ChatMessage | Omit<ChatMessage, 'id' | 'timestamp'>,
): Promise<ChatMessage> {
  const now = new Date().toISOString();
  const created: ChatMessage = {
    ...msg,
    id:
      'id' in msg && typeof msg.id === 'string' && msg.id.trim()
        ? msg.id.trim()
        : generateLocalId('msg'),
    timestamp:
      'timestamp' in msg && typeof msg.timestamp === 'string' && msg.timestamp.trim()
        ? msg.timestamp
        : now,
  };
  const existing = await getChatMessages(scopeId);
  await saveChatMessages(scopeId, [...existing, created]);
  return created;
}

export async function deleteChatScope(scopeId: string): Promise<void> {
  if (!scopeId) return;
  await runTx(
    [LOCAL_STORES.chats, LOCAL_STORES.chatSessions],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.chats).delete(scopeId);
      tx.objectStore(LOCAL_STORES.chatSessions).delete(scopeId);
    },
    undefined,
  );
}

/**
 * Returns only chat scope keys (never loads message payloads into RAM).
 */
export async function listChatScopes(): Promise<string[]> {
  return runTx(
    [LOCAL_STORES.chats],
    'readonly',
    async (tx) => {
      const keys = await reqToPromise<IDBValidKey[]>(
        tx.objectStore(LOCAL_STORES.chats).getAllKeys(),
      );
      return Array.isArray(keys) ? keys.map(String) : [];
    },
    [],
  );
}

export async function getChatsMapForScopes(
  scopeIds: string[],
): Promise<Record<string, ChatMessage[]>> {
  if (scopeIds.length === 0) return {};
  return runTx(
    [LOCAL_STORES.chats],
    'readonly',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.chats);
      const out: Record<string, ChatMessage[]> = {};
      await Promise.all(
        scopeIds.map(async (scopeId) => {
          const rec = await reqToPromise<LocalChatRecord | undefined>(store.get(scopeId));
          if (rec && Array.isArray(rec.messages) && rec.messages.length > 0) {
            out[scopeId] = rec.messages;
          }
        }),
      );
      return out;
    },
    {},
  );
}

export async function getChatSessionsDoc(scopeId: string): Promise<LocalChatSessionsDoc> {
  const empty: LocalChatSessionsDoc = {
    scopeId,
    activeSessionId: null,
    sessions: [],
    updatedAt: new Date().toISOString(),
  };
  if (!scopeId) return empty;

  return runTx(
    [LOCAL_STORES.chatSessions, LOCAL_STORES.chats],
    'readwrite',
    async (tx) => {
      const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);
      const chatsStore = tx.objectStore(LOCAL_STORES.chats);
      const [rawDoc, chatRec] = await Promise.all([
        reqToPromise<LocalChatSessionsDoc | undefined>(sessionsStore.get(scopeId)),
        reqToPromise<LocalChatRecord | undefined>(chatsStore.get(scopeId)),
      ]);
      const fallback = chatRec && Array.isArray(chatRec.messages) ? chatRec.messages : [];
      const doc = normalizeSessionsDoc(scopeId, rawDoc, fallback);
      if (!rawDoc && doc.sessions.length > 0) {
        sessionsStore.put(pruneSessionsDoc(doc));
      }
      return doc;
    },
    empty,
  );
}

export async function saveChatSessionsDoc(
  doc: LocalChatSessionsDoc,
): Promise<LocalChatSessionsDoc> {
  const pruned = pruneSessionsDoc(doc);
  const active = pruned.sessions.find((s) => s.id === pruned.activeSessionId);
  await runTx(
    [LOCAL_STORES.chatSessions, LOCAL_STORES.chats],
    'readwrite',
    async (tx) => {
      const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);
      const chatsStore = tx.objectStore(LOCAL_STORES.chats);
      if (pruned.sessions.length === 0) {
        sessionsStore.delete(pruned.scopeId);
      } else {
        sessionsStore.put(pruned);
      }
      if (active && active.messages.length > 0) {
        chatsStore.put({
          scopeId: pruned.scopeId,
          messages: active.messages,
          updatedAt: active.updatedAt,
        } satisfies LocalChatRecord);
      } else {
        chatsStore.delete(pruned.scopeId);
      }
    },
    undefined,
  );
  return pruned;
}

export async function listChatSessions(scopeId: string): Promise<{
  activeSessionId: string | null;
  sessions: ChatSessionSummary[];
}> {
  if (!scopeId) return { activeSessionId: null, sessions: [] };
  const doc = await getChatSessionsDoc(scopeId);
  return {
    activeSessionId: doc.activeSessionId,
    sessions: sortSessionSummaries(doc),
  };
}

export async function listPluginChatSessions(
  pluginId: string,
): Promise<PluginChatSessionsResponse | null> {
  const plugin = await getPluginWithCards(pluginId);
  if (!plugin) return null;

  const pluginScopeId = `plugin-${plugin.id}`;
  const groups: PluginChatSessionGroup[] = [];

  const pluginSessions = await listChatSessions(pluginScopeId);
  if (pluginSessions.sessions.length > 0) {
    groups.push({
      scopeId: pluginScopeId,
      scopeKind: 'plugin',
      label: plugin.name,
      activeSessionId: pluginSessions.activeSessionId,
      sessions: pluginSessions.sessions,
    });
  }

  for (const card of plugin.cards) {
    const cardSessions = await listChatSessions(card.id);
    if (cardSessions.sessions.length > 0) {
      groups.push({
        scopeId: card.id,
        scopeKind: 'card',
        cardId: card.id,
        label: card.title,
        activeSessionId: cardSessions.activeSessionId,
        sessions: cardSessions.sessions,
      });
    }
  }

  return {
    pluginId: plugin.id,
    pluginScopeId,
    groups,
  };
}

export async function startNewChatSession(
  scopeId: string,
  title?: string,
): Promise<LocalChatSessionMutationResult> {
  const doc = await getChatSessionsDoc(scopeId);
  const now = new Date().toISOString();

  // Drop empty drafts before creating the new session
  const nonEmpty = doc.sessions.filter((s) => s.messages.length > 0);
  const newSession: ChatSessionRecord = {
    id: generateLocalId('sess'),
    scopeId,
    title: deriveSessionTitle([], title),
    preview: '',
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
    active: true,
    messages: [],
  };

  const saved = await saveChatSessionsDoc({
    scopeId,
    activeSessionId: newSession.id,
    sessions: [newSession, ...nonEmpty],
    updatedAt: now,
  });

  return {
    session: toSessionSummary(newSession, saved.activeSessionId),
    activeSessionId: saved.activeSessionId,
    sessions: sortSessionSummaries(saved),
    messages: [],
  };
}

export async function resumeChatSession(
  scopeId: string,
  sessionId: string,
): Promise<LocalChatSessionMutationResult> {
  const doc = await getChatSessionsDoc(scopeId);
  const target = doc.sessions.find((s) => s.id === sessionId);
  if (!target) {
    const active = doc.sessions.find((s) => s.id === doc.activeSessionId);
    return {
      session: active ? toSessionSummary(active, doc.activeSessionId) : null,
      activeSessionId: doc.activeSessionId,
      sessions: sortSessionSummaries(doc),
      messages: active ? [...active.messages] : [],
    };
  }

  const now = new Date().toISOString();
  const saved = await saveChatSessionsDoc({
    ...doc,
    activeSessionId: target.id,
    updatedAt: now,
  });
  const active = saved.sessions.find((s) => s.id === saved.activeSessionId);

  return {
    session: active ? toSessionSummary(active, saved.activeSessionId) : null,
    activeSessionId: saved.activeSessionId,
    sessions: sortSessionSummaries(saved),
    messages: active ? [...active.messages] : [],
  };
}

export async function renameChatSession(
  scopeId: string,
  sessionId: string,
  title: string,
): Promise<ChatSessionSummary | null> {
  const doc = await getChatSessionsDoc(scopeId);
  const target = doc.sessions.find((s) => s.id === sessionId);
  if (!target) return null;

  const now = new Date().toISOString();
  target.title = deriveSessionTitle(target.messages, title);
  target.updatedAt = now;

  const saved = await saveChatSessionsDoc({
    ...doc,
    updatedAt: now,
  });
  const updated = saved.sessions.find((s) => s.id === sessionId);
  return updated ? toSessionSummary(updated, saved.activeSessionId) : null;
}

export async function deleteChatSession(
  scopeId: string,
  sessionId: string,
): Promise<LocalChatSessionMutationResult> {
  const doc = await getChatSessionsDoc(scopeId);
  const remaining = doc.sessions.filter((s) => s.id !== sessionId);
  const now = new Date().toISOString();

  let nextActiveId = doc.activeSessionId;
  if (nextActiveId === sessionId) {
    const sorted = [...remaining].sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || ''),
    );
    nextActiveId = sorted[0]?.id ?? null;
  }

  const saved = await saveChatSessionsDoc({
    scopeId,
    activeSessionId: nextActiveId,
    sessions: remaining,
    updatedAt: now,
  });
  const active = saved.sessions.find((s) => s.id === saved.activeSessionId);

  return {
    session: active ? toSessionSummary(active, saved.activeSessionId) : null,
    activeSessionId: saved.activeSessionId,
    sessions: sortSessionSummaries(saved),
    messages: active ? [...active.messages] : [],
  };
}

// -------------------- Lazy References & Blobs CRUD --------------------

export async function listReferences(pluginId: string): Promise<LocalReferenceRecord[]> {
  if (!pluginId) return [];
  return runTx(
    [LOCAL_STORES.references],
    'readonly',
    async (tx) => {
      const rows = await reqToPromise<LocalReferenceRecord[]>(
        tx
          .objectStore(LOCAL_STORES.references)
          .index('byPlugin')
          .getAll(IDBKeyRange.only(pluginId)),
      );
      if (!Array.isArray(rows)) return [];
      return [...rows].sort((a, b) =>
        (b.modifiedAt || b.uploadedAt || '').localeCompare(
          a.modifiedAt || a.uploadedAt || '',
        ),
      );
    },
    [],
  );
}

export async function getReference(
  pluginId: string,
  name: string,
): Promise<LocalReferenceRecord | null> {
  if (!pluginId || !name) return null;
  return runTx(
    [LOCAL_STORES.references],
    'readonly',
    async (tx) => {
      const row = await reqToPromise<LocalReferenceRecord | undefined>(
        tx.objectStore(LOCAL_STORES.references).get(makeReferenceKey(pluginId, name)),
      );
      return row ?? null;
    },
    null,
  );
}

export async function saveReference(
  record: LocalReferenceRecord,
  blob?: Blob,
): Promise<LocalReferenceRecord> {
  const key = record.key || makeReferenceKey(record.pluginId, record.name);
  const now = new Date().toISOString();
  const normalized: LocalReferenceRecord = {
    ...record,
    key,
    hasBlob: blob ? true : Boolean(record.hasBlob),
    size: blob ? blob.size : record.size,
    modifiedAt: record.modifiedAt || now,
    uploadedAt: record.uploadedAt || now,
  };

  await runTx(
    [LOCAL_STORES.references, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.references).put(normalized);
      if (blob) {
        const blobRec: LocalBlobRecord = {
          key,
          pluginId: normalized.pluginId,
          name: normalized.name,
          mimeType: blob.type || normalized.mimeType || 'application/octet-stream',
          size: blob.size,
          blob,
          kind: 'reference',
          updatedAt: normalized.modifiedAt,
        };
        tx.objectStore(LOCAL_STORES.blobs).put(blobRec);
      }
    },
    undefined,
  );

  return normalized;
}

export async function getReferenceBlobRecord(
  pluginId: string,
  name: string,
): Promise<LocalBlobRecord | null> {
  if (!pluginId || !name) return null;
  return runTx(
    [LOCAL_STORES.blobs],
    'readonly',
    async (tx) => {
      const rec = await reqToPromise<LocalBlobRecord | undefined>(
        tx.objectStore(LOCAL_STORES.blobs).get(makeReferenceKey(pluginId, name)),
      );
      return rec && rec.blob instanceof Blob ? rec : null;
    },
    null,
  );
}

export async function getReferenceBlob(
  pluginId: string,
  name: string,
): Promise<Blob | null> {
  const rec = await getReferenceBlobRecord(pluginId, name);
  return rec?.blob ?? null;
}

export async function toggleReference(
  pluginId: string,
  name: string,
  enabled: boolean,
): Promise<LocalReferenceRecord | null> {
  if (!pluginId || !name) return null;
  const key = makeReferenceKey(pluginId, name);
  return runTx(
    [LOCAL_STORES.references],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.references);
      const existing = await reqToPromise<LocalReferenceRecord | undefined>(store.get(key));
      if (!existing) return null;
      const updated: LocalReferenceRecord = {
        ...existing,
        enabled: Boolean(enabled),
        modifiedAt: new Date().toISOString(),
      };
      store.put(updated);
      return updated;
    },
    null,
  );
}

export async function deleteReference(pluginId: string, name: string): Promise<void> {
  if (!pluginId || !name) return;
  const key = makeReferenceKey(pluginId, name);
  await runTx(
    [LOCAL_STORES.references, LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.references).delete(key);
      tx.objectStore(LOCAL_STORES.blobs).delete(key);
    },
    undefined,
  );
}

// -------------------- Externalized Video Frame Blobs --------------------

export async function getVideoFrameBlob(
  pluginId: string,
  cardId: string,
  assetId: string,
): Promise<Blob | null> {
  if (!pluginId || !cardId || !assetId) return null;
  const key = makeVideoFrameBlobKey(pluginId, cardId, assetId);
  return runTx(
    [LOCAL_STORES.blobs],
    'readonly',
    async (tx) => {
      const rec = await reqToPromise<LocalBlobRecord | undefined>(
        tx.objectStore(LOCAL_STORES.blobs).get(key),
      );
      return rec && rec.blob instanceof Blob ? rec.blob : null;
    },
    null,
  );
}

export async function saveVideoFrameBlob(
  pluginId: string,
  cardId: string,
  assetId: string,
  blob: Blob,
): Promise<void> {
  if (!pluginId || !cardId || !assetId) return;
  const rec: LocalBlobRecord = {
    key: makeVideoFrameBlobKey(pluginId, cardId, assetId),
    pluginId,
    name: `${cardId}/${assetId}`,
    mimeType: blob.type || 'image/jpeg',
    size: blob.size,
    blob,
    kind: 'frame',
    cardId,
    assetId,
    updatedAt: new Date().toISOString(),
  };
  await runTx(
    [LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.blobs).put(rec);
    },
    undefined,
  );
}

export async function deleteCardFrameBlobs(
  pluginId: string,
  cardId: string,
): Promise<number> {
  if (!pluginId || !cardId) return 0;
  const prefix = makeCardFrameBlobPrefix(pluginId, cardId);
  return runTx(
    [LOCAL_STORES.blobs],
    'readwrite',
    async (tx) => {
      let deleted = 0;
      const index = tx.objectStore(LOCAL_STORES.blobs).index('byPlugin');
      await iterateCursor<LocalBlobRecord>(
        index.openCursor(IDBKeyRange.only(pluginId)),
        (rec, cursor) => {
          if (rec.key.startsWith(prefix)) {
            cursor.delete();
            deleted += 1;
          }
        },
      );
      return deleted;
    },
    0,
  );
}

// -------------------- Outbox CRUD --------------------

export async function listLocalOutbox(): Promise<LocalOutboxItem[]> {
  return runTx(
    [LOCAL_STORES.outbox],
    'readonly',
    async (tx) => {
      const items = await reqToPromise<LocalOutboxItem[]>(
        tx.objectStore(LOCAL_STORES.outbox).getAll(),
      );
      return Array.isArray(items) ? items : [];
    },
    [],
  );
}

export async function getLocalOutboxCount(): Promise<number> {
  return runTx(
    [LOCAL_STORES.outbox],
    'readonly',
    async (tx) => {
      const count = await reqToPromise<number>(
        tx.objectStore(LOCAL_STORES.outbox).count(),
      );
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function enqueueLocalOutbox(item: LocalOutboxItem): Promise<number> {
  return runTx(
    [LOCAL_STORES.outbox],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.outbox);
      store.put(item);
      const count = await reqToPromise<number>(store.count());
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function removeLocalOutbox(keys: string[]): Promise<number> {
  if (keys.length === 0) return getLocalOutboxCount();
  return runTx(
    [LOCAL_STORES.outbox],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(LOCAL_STORES.outbox);
      for (const key of keys) {
        store.delete(key);
      }
      const count = await reqToPromise<number>(store.count());
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function clearLocalOutbox(): Promise<void> {
  await runTx(
    [LOCAL_STORES.outbox],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.outbox).clear();
    },
    undefined,
  );
}

// -------------------- Device-Local KV Store --------------------

async function getKvValue<T>(key: string): Promise<T | null> {
  return runTx(
    [LOCAL_STORES.kv],
    'readonly',
    async (tx) => {
      const val = await reqToPromise<T | undefined>(tx.objectStore(LOCAL_STORES.kv).get(key));
      return val === undefined ? null : val;
    },
    null,
  );
}

async function setKvValue<T>(key: string, value: T): Promise<T> {
  await runTx(
    [LOCAL_STORES.kv],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.kv).put(value, key);
    },
    undefined,
  );
  return value;
}

/**
 * Device-local BYOK API keys & model settings. NEVER pushed to or overwritten by peer sync!
 */
export async function getLocalSettings(): Promise<AppSettings | null> {
  return getKvValue<AppSettings>(KV_KEYS.localSettings);
}

export async function saveLocalSettings(settings: AppSettings): Promise<AppSettings> {
  return setKvValue(KV_KEYS.localSettings, settings);
}

export async function getLocalPreferences(): Promise<UIPreferences | null> {
  return getKvValue<UIPreferences>(KV_KEYS.preferences);
}

export async function saveLocalPreferences(prefs: UIPreferences): Promise<UIPreferences> {
  return setKvValue(KV_KEYS.preferences, prefs);
}

export async function getLearnerMemory(): Promise<LearnerMemoryDoc> {
  const existing = await getKvValue<LearnerMemoryDoc>(KV_KEYS.learnerMemory);
  if (existing && typeof existing.content === 'string') {
    return existing;
  }
  return { content: '', updatedAt: null };
}

export async function saveLearnerMemory(
  input: LearnerMemoryDoc | string,
): Promise<LearnerMemoryDoc> {
  const doc: LearnerMemoryDoc =
    typeof input === 'string'
      ? { content: input, updatedAt: new Date().toISOString() }
      : {
          content: typeof input.content === 'string' ? input.content : '',
          updatedAt: input.updatedAt ?? new Date().toISOString(),
        };
  return setKvValue(KV_KEYS.learnerMemory, doc);
}

export async function getSyncConfig(): Promise<PeerSyncConfig> {
  const existing = await getKvValue<Partial<PeerSyncConfig>>(KV_KEYS.syncConfig);
  if (!existing || typeof existing !== 'object') {
    return { ...DEFAULT_PEER_SYNC_CONFIG };
  }
  return {
    serverUrl: typeof existing.serverUrl === 'string' ? existing.serverUrl : '',
    selectedPluginIds: Array.isArray(existing.selectedPluginIds)
      ? existing.selectedPluginIds.filter((id): id is string => typeof id === 'string')
      : null,
    stripVideoFrames:
      typeof existing.stripVideoFrames === 'boolean'
        ? existing.stripVideoFrames
        : true,
    serverRev: typeof existing.serverRev === 'number' ? existing.serverRev : 0,
    lastSyncedAt:
      typeof existing.lastSyncedAt === 'string' ? existing.lastSyncedAt : null,
  };
}

export async function saveSyncConfig(
  patch: Partial<PeerSyncConfig>,
): Promise<PeerSyncConfig> {
  const current = await getSyncConfig();
  const next: PeerSyncConfig = {
    ...current,
    ...patch,
  };
  return setKvValue(KV_KEYS.syncConfig, next);
}

export async function getCustomSkills(): Promise<LearningSkillDefinition[]> {
  const rows = await getKvValue<LearningSkillDefinition[]>(KV_KEYS.customSkills);
  return Array.isArray(rows) ? rows : [];
}

export async function saveCustomSkills(
  skills: LearningSkillDefinition[],
): Promise<LearningSkillDefinition[]> {
  const normalized = Array.isArray(skills) ? skills : [];
  return setKvValue(KV_KEYS.customSkills, normalized);
}

// -------------------- Client-Side Full-Text & Keyword Search --------------------

const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const SEARCH_WINDOW_SIZE = 900;
const SEARCH_WINDOW_STEP = 760;

function tokenizeSearchText(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  const latinMatches = lower.match(/[a-z0-9_+#.-]{2,}/g);
  if (latinMatches) {
    tokens.push(...latinMatches);
  }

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
    if (CJK_CHAR_RE.test(ch)) {
      cjkRun += ch;
    } else {
      flushRun();
    }
  }
  flushRun();

  return tokens;
}

function stripHtmlForSearch(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreFieldText(
  text: string,
  queryLower: string,
  queryTokenSet: Set<string>,
  queryTerms: string[],
): number {
  if (!text) return 0;
  const lower = text.toLowerCase();
  let score = 0;

  if (queryLower.length >= 2 && lower.includes(queryLower)) {
    score += 12;
  }

  for (const term of queryTerms) {
    if (term.length >= 2 && lower.includes(term)) {
      score += 3;
    }
  }

  if (queryTokenSet.size > 0) {
    const tokens = tokenizeSearchText(lower);
    if (tokens.length > 0) {
      const counts = new Map<string, number>();
      for (const tok of tokens) {
        if (queryTokenSet.has(tok)) {
          counts.set(tok, (counts.get(tok) ?? 0) + 1);
        }
      }
      const matchedUnique = counts.size;
      if (matchedUnique > 0) {
        const coverage = matchedUnique / queryTokenSet.size;
        let tfSum = 0;
        for (const tf of counts.values()) {
          // Diminishing returns TF (BM25-inspired)
          tfSum += (tf * 2.2) / (tf + 1.2);
        }
        score += tfSum * (1 + coverage * 1.5);
      }
    }
  }

  return score;
}

function makeFocusedSnippet(text: string, queryLower: string, queryTerms: string[], maxLen = 260): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= maxLen) return flat;

  const lower = flat.toLowerCase();
  let hitPos = queryLower.length >= 2 ? lower.indexOf(queryLower) : -1;
  if (hitPos === -1) {
    for (const term of queryTerms) {
      const idx = lower.indexOf(term);
      if (idx !== -1) {
        hitPos = idx;
        break;
      }
    }
  }
  if (hitPos === -1) {
    return `${flat.slice(0, maxLen)}…`;
  }
  const start = Math.max(0, hitPos - 80);
  const end = Math.min(flat.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

function detectReferenceLocation(windowText: string, fullText: string, offset: number): string {
  const pageInWindow = /(?:\[Page\s+(\d+)\]|---\s*(?:Page|Chapter)\s+(\d+)[^\n]*---)/i.exec(
    windowText,
  );
  if (pageInWindow) {
    const num = pageInWindow[1] || pageInWindow[2];
    return /chapter/i.test(pageInWindow[0]) ? `Chapter ${num}` : `Page ${num}`;
  }
  const headingInWindow = /^#{1,3}\s+(.+)$/m.exec(windowText);
  if (headingInWindow) {
    return headingInWindow[1].trim().slice(0, 48);
  }
  // Look backwards up to 4000 chars for the nearest [Page N] marker
  if (offset > 0) {
    const lookback = fullText.slice(Math.max(0, offset - 4000), offset);
    const pageMatches = Array.from(lookback.matchAll(/\[Page\s+(\d+)\]/gi));
    if (pageMatches.length > 0) {
      return `Page ${pageMatches[pageMatches.length - 1][1]}`;
    }
  }
  return offset === 0 ? 'Top' : `offset ${offset}`;
}

/**
 * Fast client-side full-text / keyword search over local cards AND enabled `references.extractedText`.
 * Supports `pluginIdOrStar === '*'` for cross-library search.
 * Streams via IndexedDB cursors so memory stays lean on large libraries.
 */
export async function searchLocalLibrary(
  pluginIdOrStar: string,
  query: string,
  limit = 8,
): Promise<LocalLibrarySearchHit[]> {
  const trimmedQuery = (query || '').trim();
  if (!trimmedQuery) return [];

  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const isWildcard = pluginIdOrStar === '*' || !pluginIdOrStar.trim();
  const queryLower = trimmedQuery.toLowerCase();
  const queryTokens = tokenizeSearchText(queryLower);
  const queryTokenSet = new Set(queryTokens);
  const queryTerms = Array.from(
    new Set(
      queryLower
        .split(/[\s,，、/;:|]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  );

  return runTx(
    [LOCAL_STORES.cards, LOCAL_STORES.references],
    'readonly',
    async (tx) => {
      const hits: LocalLibrarySearchHit[] = [];

      // 1. Scan cards
      const cardsStore = tx.objectStore(LOCAL_STORES.cards);
      const cardsCursorReq = isWildcard
        ? cardsStore.openCursor()
        : cardsStore.index('byPlugin').openCursor(IDBKeyRange.only(pluginIdOrStar));

      await iterateCursor<StoredKnowledgeCard>(cardsCursorReq, (row) => {
        const card = stripCardStorageKey(row);
        if (isCardTrashed(card)) return;
        const metaText = `${card.title} ${card.tag} ${card.summary}`;
        const highlightsText = (card.highlights ?? [])
          .map((h) => `${h.text} ${h.note ?? ''}`)
          .join('\n');
        const bodyRaw =
          card.renderKind === 'interactive-html'
            ? stripHtmlForSearch(card.content || '')
            : card.content || '';
        const bodyText = highlightsText ? `${bodyRaw}\n${highlightsText}` : bodyRaw;

        const metaScore = scoreFieldText(metaText, queryLower, queryTokenSet, queryTerms) * 2.4;
        const bodyScore = scoreFieldText(
          bodyText.slice(0, 40_000),
          queryLower,
          queryTokenSet,
          queryTerms,
        );
        const totalScore = metaScore + bodyScore;
        if (totalScore > 0) {
          const snippetSource = bodyScore > 0 ? bodyText : `${card.summary}\n${bodyText}`;
          hits.push({
            kind: 'card',
            pluginId: card.pluginId,
            cardId: card.id,
            sourceName: card.title,
            title: card.title,
            location: card.tag || 'Card',
            snippet: makeFocusedSnippet(snippetSource, queryLower, queryTerms),
            score: Number(totalScore.toFixed(3)),
          });
        }
      });

      // 2. Scan enabled references
      const refsStore = tx.objectStore(LOCAL_STORES.references);
      const refsCursorReq = isWildcard
        ? refsStore.openCursor()
        : refsStore.index('byPlugin').openCursor(IDBKeyRange.only(pluginIdOrStar));

      await iterateCursor<LocalReferenceRecord>(refsCursorReq, (ref) => {
        if (ref.enabled === false) return;
        const text = (ref.extractedText || '').trim();
        const nameScore =
          scoreFieldText(
            `${ref.name} ${ref.filename} ${ref.sourceUrl ?? ''}`,
            queryLower,
            queryTokenSet,
            queryTerms,
          ) * 2.0;

        let bestWindowScore = 0;
        let bestWindowText = '';
        let bestOffset = 0;

        if (text.length > 0) {
          if (text.length <= SEARCH_WINDOW_SIZE) {
            bestWindowScore = scoreFieldText(text, queryLower, queryTokenSet, queryTerms);
            bestWindowText = text;
            bestOffset = 0;
          } else {
            // Scan overlapping windows so multi-page PDFs return the exact best page
            for (let off = 0; off < text.length; off += SEARCH_WINDOW_STEP) {
              const win = text.slice(off, off + SEARCH_WINDOW_SIZE);
              const winScore = scoreFieldText(win, queryLower, queryTokenSet, queryTerms);
              if (winScore > bestWindowScore) {
                bestWindowScore = winScore;
                bestWindowText = win;
                bestOffset = off;
              }
              if (off + SEARCH_WINDOW_SIZE >= text.length) break;
            }
          }
        }

        const totalScore = nameScore + bestWindowScore;
        if (totalScore > 0) {
          const snippet = bestWindowText
            ? makeFocusedSnippet(bestWindowText, queryLower, queryTerms)
            : ref.sourceUrl || ref.name;
          const location = bestWindowText
            ? detectReferenceLocation(bestWindowText, text, bestOffset)
            : 'Reference';
          hits.push({
            kind: 'reference',
            pluginId: ref.pluginId,
            sourceName: ref.name,
            title: ref.name,
            location,
            snippet,
            score: Number(totalScore.toFixed(3)),
          });
        }
      });

      hits.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.title.localeCompare(b.title);
      });

      return hits.slice(0, safeLimit);
    },
    [],
  );
}

// -------------------- Selective Sync Local Prune --------------------

/**
 * Deletes a plugin's local copy (manifest, cards, chats, chatSessions, annotations,
 * references, blobs — including externalized video frames — AND any pending outbox items
 * for that plugin) WITHOUT enqueueing a server deletion tombstone.
 */
export async function pruneLocalPlugin(
  pluginId: string,
): Promise<PruneLocalPluginResult> {
  const emptyResult: PruneLocalPluginResult = {
    pluginId,
    deletedCards: 0,
    deletedChats: 0,
    deletedAnnotations: 0,
    deletedReferences: 0,
    deletedBlobs: 0,
    removedOutboxItems: 0,
  };
  if (!pluginId) return emptyResult;

  return runTx(
    [
      LOCAL_STORES.plugins,
      LOCAL_STORES.cards,
      LOCAL_STORES.chats,
      LOCAL_STORES.chatSessions,
      LOCAL_STORES.annotations,
      LOCAL_STORES.references,
      LOCAL_STORES.blobs,
      LOCAL_STORES.outbox,
    ],
    'readwrite',
    async (tx) => {
      const result: PruneLocalPluginResult = { ...emptyResult };

      // 1. Delete manifest
      tx.objectStore(LOCAL_STORES.plugins).delete(pluginId);

      // 2. Delete all cards for this plugin and collect their IDs
      const cardIds = new Set<string>();
      const cardsIndex = tx.objectStore(LOCAL_STORES.cards).index('byPlugin');
      await iterateCursor<StoredKnowledgeCard>(
        cardsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (card, cursor) => {
          cardIds.add(card.id);
          cursor.delete();
          result.deletedCards += 1;
        },
      );

      // 3. Delete plugin-level & card-level chats and chatSessions
      const scopeIds = new Set<string>([`plugin-${pluginId}`, ...cardIds]);
      const chatsStore = tx.objectStore(LOCAL_STORES.chats);
      const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);
      const [existingChatKeys, existingSessionKeys] = await Promise.all([
        reqToPromise<IDBValidKey[]>(chatsStore.getAllKeys()),
        reqToPromise<IDBValidKey[]>(sessionsStore.getAllKeys()),
      ]);
      const existingChatSet = new Set(existingChatKeys.map(String));
      const existingSessionSet = new Set(existingSessionKeys.map(String));
      for (const scopeId of scopeIds) {
        const hadChat = existingChatSet.has(scopeId);
        const hadSessions = existingSessionSet.has(scopeId);
        if (hadChat || hadSessions) {
          result.deletedChats += 1;
        }
        if (hadChat) chatsStore.delete(scopeId);
        if (hadSessions) sessionsStore.delete(scopeId);
      }

      // 4. Delete annotations belonging to this plugin's cards / refs
      const annStore = tx.objectStore(LOCAL_STORES.annotations);
      await iterateCursor<InkAnnotationDoc>(annStore.openCursor(), (doc, cursor) => {
        if (matchesPluginAnnotation(doc.targetKey, pluginId, cardIds)) {
          cursor.delete();
          result.deletedAnnotations += 1;
        }
      });

      // 5. Delete all references for this plugin
      const refsIndex = tx.objectStore(LOCAL_STORES.references).index('byPlugin');
      await iterateCursor<LocalReferenceRecord>(
        refsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (_ref, cursor) => {
          cursor.delete();
          result.deletedReferences += 1;
        },
      );

      // 6. Delete all blobs for this plugin (reference binaries + externalized video frames)
      const blobsIndex = tx.objectStore(LOCAL_STORES.blobs).index('byPlugin');
      await iterateCursor<LocalBlobRecord>(
        blobsIndex.openCursor(IDBKeyRange.only(pluginId)),
        (_blob, cursor) => {
          cursor.delete();
          result.deletedBlobs += 1;
        },
      );

      // 7. Remove pending outbox mutations belonging to this plugin (NO tombstones!)
      const outboxStore = tx.objectStore(LOCAL_STORES.outbox);
      await iterateCursor<LocalOutboxItem>(outboxStore.openCursor(), (item, cursor) => {
        let belongs = false;
        switch (item.kind) {
          case 'plugin_upsert':
            belongs = item.plugin.id === pluginId;
            break;
          case 'plugin_delete':
            belongs = item.id === pluginId;
            break;
          case 'card_upsert':
            belongs =
              item.pluginId === pluginId ||
              item.card.pluginId === pluginId ||
              cardIds.has(item.card.id);
            break;
          case 'card_delete':
            belongs = item.pluginId === pluginId || cardIds.has(item.id);
            break;
          case 'chat_upsert':
            belongs = scopeIds.has(item.scopeId || item.cardId || '');
            break;
          case 'chat_delete':
            belongs = scopeIds.has(item.scopeId);
            break;
          case 'annotation_upsert':
            belongs = matchesPluginAnnotation(item.doc.targetKey, pluginId, cardIds);
            break;
          default:
            belongs = false;
        }
        if (belongs) {
          cursor.delete();
          result.removedOutboxItems += 1;
        }
      });

      return result;
    },
    emptyResult,
  );
}

// -------------------- Mirror & Full Reset Helpers --------------------

/**
 * Clears synced mirror stores (plugins, cards, plans, stickies, annotations, chats,
 * chatSessions, outbox) while preserving device-local `localSettings` and `preferences`.
 */
export async function clearSyncedMirrorData(): Promise<void> {
  await runTx(
    [
      LOCAL_STORES.plugins,
      LOCAL_STORES.cards,
      LOCAL_STORES.plans,
      LOCAL_STORES.stickies,
      LOCAL_STORES.annotations,
      LOCAL_STORES.chats,
      LOCAL_STORES.chatSessions,
      LOCAL_STORES.outbox,
      LOCAL_STORES.kv,
    ],
    'readwrite',
    async (tx) => {
      tx.objectStore(LOCAL_STORES.plugins).clear();
      tx.objectStore(LOCAL_STORES.cards).clear();
      tx.objectStore(LOCAL_STORES.plans).clear();
      tx.objectStore(LOCAL_STORES.stickies).clear();
      tx.objectStore(LOCAL_STORES.annotations).clear();
      tx.objectStore(LOCAL_STORES.chats).clear();
      tx.objectStore(LOCAL_STORES.chatSessions).clear();
      tx.objectStore(LOCAL_STORES.outbox).clear();

      const kvStore = tx.objectStore(LOCAL_STORES.kv);
      const currentSync = await reqToPromise<PeerSyncConfig | undefined>(
        kvStore.get(KV_KEYS.syncConfig),
      );
      if (currentSync) {
        kvStore.put(
          {
            ...currentSync,
            serverRev: 0,
            lastSyncedAt: null,
          } satisfies PeerSyncConfig,
          KV_KEYS.syncConfig,
        );
      }

    },
    undefined,
  );
}

export async function clearAllLocalData(options?: {
  preserveLocalSettings?: boolean;
}): Promise<void> {
  const preserveSettings = options?.preserveLocalSettings ?? true;
  await runTx(Object.values(LOCAL_STORES), 'readwrite', async (tx) => {
    const kvStore = tx.objectStore(LOCAL_STORES.kv);
    const savedSettings = preserveSettings
      ? await reqToPromise<AppSettings | undefined>(kvStore.get(KV_KEYS.localSettings))
      : undefined;
    const savedSentinel = await reqToPromise<unknown>(kvStore.get(KV_KEYS.migratedV1));

    for (const storeName of Object.values(LOCAL_STORES)) {
      tx.objectStore(storeName).clear();
    }

    if (savedSettings !== undefined) {
      kvStore.put(savedSettings, KV_KEYS.localSettings);
    }
    if (savedSentinel !== undefined) {
      kvStore.put(savedSentinel, KV_KEYS.migratedV1);
    }

  }, undefined);
}
