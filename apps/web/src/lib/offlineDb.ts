import type {
  ChatMessage,
  InkAnnotationDoc,
  KnowledgeCard,
  KnowledgePluginWithCards,
  StickyNote,
  StudyPlanItem,
} from '@learning-os/shared';

export interface OfflineVaultSnapshot {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  chatsByCard: Record<string, ChatMessage[]>;
  serverRev: number;
  lastSyncedAt: string | null;
}

export type OfflineOutboxItem =
  | {
      key: string;
      kind: 'card_upsert';
      pluginId: string;
      card: KnowledgeCard;
      updatedAt: string;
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
      kind: 'annotation_upsert';
      doc: InkAnnotationDoc;
      updatedAt: string;
    }
  | {
      key: string;
      kind: 'chat_upsert';
      cardId: string;
      messages: ChatMessage[];
      updatedAt: string;
    };

const DB_NAME = 'markloop-offline-v1';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_ANNOTATIONS = 'annotations';
const STORE_OUTBOX = 'outbox';
const SNAPSHOT_KEY = 'snapshot';

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function isOfflineDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!isOfflineDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
          db.createObjectStore(STORE_ANNOTATIONS, { keyPath: 'targetKey' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T,
  fallback: T,
): Promise<T> {
  return openOfflineDb().then(async (db) => {
    if (!db) return fallback;
    try {
      const tx = db.transaction(storeNames, mode);
      return await executor(tx);
    } catch {
      return fallback;
    }
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function loadOfflineSnapshot(): Promise<OfflineVaultSnapshot | null> {
  return runTx(
    [STORE_KV],
    'readonly',
    async (tx) => {
      const raw = await reqToPromise<OfflineVaultSnapshot | undefined>(
        tx.objectStore(STORE_KV).get(SNAPSHOT_KEY),
      );
      if (!raw || !Array.isArray(raw.plugins)) return null;
      return {
        plugins: raw.plugins,
        plans: Array.isArray(raw.plans) ? raw.plans : [],
        stickies: Array.isArray(raw.stickies) ? raw.stickies : [],
        chatsByCard:
          raw.chatsByCard && typeof raw.chatsByCard === 'object' ? raw.chatsByCard : {},
        serverRev: typeof raw.serverRev === 'number' ? raw.serverRev : 0,
        lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
      };
    },
    null,
  );
}

export async function saveOfflineSnapshot(snapshot: OfflineVaultSnapshot): Promise<void> {
  await runTx(
    [STORE_KV],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORE_KV).put(snapshot, SNAPSHOT_KEY);
      await txDone(tx);
    },
    undefined,
  );
}

export async function loadOfflineAnnotation(
  targetKey: string,
): Promise<InkAnnotationDoc | null> {
  return runTx(
    [STORE_ANNOTATIONS],
    'readonly',
    async (tx) => {
      const doc = await reqToPromise<InkAnnotationDoc | undefined>(
        tx.objectStore(STORE_ANNOTATIONS).get(targetKey),
      );
      return doc && Array.isArray(doc.strokes) ? doc : null;
    },
    null,
  );
}

export async function saveOfflineAnnotation(doc: InkAnnotationDoc): Promise<void> {
  await runTx(
    [STORE_ANNOTATIONS],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORE_ANNOTATIONS).put(doc);
      await txDone(tx);
    },
    undefined,
  );
}

export async function saveOfflineAnnotationsBatch(docs: InkAnnotationDoc[]): Promise<void> {
  if (docs.length === 0) return;
  await runTx(
    [STORE_ANNOTATIONS],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(STORE_ANNOTATIONS);
      for (const doc of docs) {
        if (doc && typeof doc.targetKey === 'string') {
          store.put(doc);
        }
      }
      await txDone(tx);
    },
    undefined,
  );
}

export async function deleteOfflineAnnotation(targetKey: string): Promise<void> {
  await runTx(
    [STORE_ANNOTATIONS],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORE_ANNOTATIONS).delete(targetKey);
      await txDone(tx);
    },
    undefined,
  );
}

export async function listOutboxItems(): Promise<OfflineOutboxItem[]> {
  return runTx(
    [STORE_OUTBOX],
    'readonly',
    async (tx) => {
      const items = await reqToPromise<OfflineOutboxItem[]>(
        tx.objectStore(STORE_OUTBOX).getAll(),
      );
      return Array.isArray(items) ? items : [];
    },
    [],
  );
}

export async function getOutboxCount(): Promise<number> {
  return runTx(
    [STORE_OUTBOX],
    'readonly',
    async (tx) => {
      const count = await reqToPromise<number>(tx.objectStore(STORE_OUTBOX).count());
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function enqueueOutboxItem(item: OfflineOutboxItem): Promise<number> {
  return runTx(
    [STORE_OUTBOX],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(STORE_OUTBOX);
      store.put(item);
      const count = await reqToPromise<number>(store.count());
      await txDone(tx);
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function removeOutboxItems(keys: string[]): Promise<number> {
  if (keys.length === 0) return getOutboxCount();
  return runTx(
    [STORE_OUTBOX],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(STORE_OUTBOX);
      for (const key of keys) {
        store.delete(key);
      }
      const count = await reqToPromise<number>(store.count());
      await txDone(tx);
      return typeof count === 'number' ? count : 0;
    },
    0,
  );
}

export async function clearOfflineMirror(): Promise<void> {
  await runTx(
    [STORE_KV, STORE_ANNOTATIONS, STORE_OUTBOX],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORE_KV).clear();
      tx.objectStore(STORE_ANNOTATIONS).clear();
      tx.objectStore(STORE_OUTBOX).clear();
      await txDone(tx);
    },
    undefined,
  );
}
