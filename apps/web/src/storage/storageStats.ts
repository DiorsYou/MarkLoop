import type {
  LocalReferenceRecord,
  StorageBreakdown,
  StorageCategoryStats,
} from '@learning-os/shared';
import {
  LOCAL_STORES,
  deleteLegacyV1Database,
  isLocalDbAvailable,
  isVideoFrameBlobKey,
  openLocalDb,
  type LocalBlobRecord,
  type LocalChatRecord,
  type LocalChatSessionsDoc,
  type StoredKnowledgeCard,
} from './localDb';
import { revokeAllBlobUrls, revokePluginBlobUrls } from './localImport';

export interface StorageCleanupResult {
  deletedCount: number;
  freedBytes: number;
}

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function estimateJsonBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    if (!json) return 0;
    return textEncoder ? textEncoder.encode(json).byteLength : json.length * 2;
  } catch {
    return 0;
  }
}

function estimateBlobRecordBytes(rec: LocalBlobRecord): number {
  if (typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size >= 0) {
    return rec.size;
  }
  if (rec.blob instanceof Blob) {
    return rec.blob.size;
  }
  return 0;
}

function iterateStore<T>(
  store: IDBObjectStore | IDBIndex,
  range: IDBKeyRange | null,
  onRow: (value: T, cursor: IDBCursorWithValue) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const req = range ? store.openCursor(range) : store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      try {
        onRow(cursor.value as T, cursor);
        cursor.continue();
      } catch (err) {
        reject(err);
      }
    };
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

function emptyStats(): StorageCategoryStats {
  return { count: 0, bytes: 0 };
}

/**
 * Computes an accurate per-category count & byte breakdown across all local stores
 * (`plugins`, `cards`, `chats` + `chatSessions`, `annotations`, `references`, `blobs`
 * including both imported reference binaries AND externalized video frame blobs),
 * plus browser `navigator.storage.estimate()` quota/usage when available.
 */
export async function getStorageBreakdown(): Promise<StorageBreakdown> {
  const breakdown: StorageBreakdown = {
    plugins: emptyStats(),
    cards: emptyStats(),
    chats: emptyStats(),
    annotations: emptyStats(),
    references: emptyStats(),
    blobs: emptyStats(),
    totalBytes: 0,
  };

  if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number' && Number.isFinite(est.quota)) {
        breakdown.quotaBytes = est.quota;
      }
      if (typeof est.usage === 'number' && Number.isFinite(est.usage)) {
        breakdown.usageBytes = est.usage;
      }
    } catch {
      // Ignore storage estimate failure
    }
  }

  if (!isLocalDbAvailable()) return breakdown;
  const db = await openLocalDb();
  if (!db) return breakdown;

  try {
    const tx = db.transaction(
      [
        LOCAL_STORES.plugins,
        LOCAL_STORES.cards,
        LOCAL_STORES.chats,
        LOCAL_STORES.chatSessions,
        LOCAL_STORES.annotations,
        LOCAL_STORES.references,
        LOCAL_STORES.blobs,
      ],
      'readonly',
    );

    const chatScopes = new Set<string>();

    await Promise.all([
      iterateStore(tx.objectStore(LOCAL_STORES.plugins), null, (val) => {
        breakdown.plugins.count += 1;
        breakdown.plugins.bytes += estimateJsonBytes(val);
      }),
      iterateStore(tx.objectStore(LOCAL_STORES.cards), null, (val) => {
        breakdown.cards.count += 1;
        breakdown.cards.bytes += estimateJsonBytes(val);
      }),
      iterateStore<LocalChatRecord>(tx.objectStore(LOCAL_STORES.chats), null, (rec) => {
        chatScopes.add(rec.scopeId);
        breakdown.chats.bytes += estimateJsonBytes(rec);
      }),
      iterateStore<LocalChatSessionsDoc>(
        tx.objectStore(LOCAL_STORES.chatSessions),
        null,
        (doc) => {
          chatScopes.add(doc.scopeId);
          breakdown.chats.bytes += estimateJsonBytes(doc);
        },
      ),
      iterateStore(tx.objectStore(LOCAL_STORES.annotations), null, (val) => {
        breakdown.annotations.count += 1;
        breakdown.annotations.bytes += estimateJsonBytes(val);
      }),
      iterateStore(tx.objectStore(LOCAL_STORES.references), null, (val) => {
        breakdown.references.count += 1;
        breakdown.references.bytes += estimateJsonBytes(val);
      }),
      iterateStore<LocalBlobRecord>(tx.objectStore(LOCAL_STORES.blobs), null, (rec) => {
        breakdown.blobs.count += 1;
        breakdown.blobs.bytes += estimateBlobRecordBytes(rec);
      }),
    ]);

    breakdown.chats.count = chatScopes.size;
    breakdown.totalBytes =
      breakdown.plugins.bytes +
      breakdown.cards.bytes +
      breakdown.chats.bytes +
      breakdown.annotations.bytes +
      breakdown.references.bytes +
      breakdown.blobs.bytes;
  } catch {
    // Return partial/empty breakdown fail-soft
  }

  return breakdown;
}

/**
 * Deletes all binary blobs (imported PDFs/media AND externalized video frames),
 * revokes all active object URLs, and updates `references.hasBlob` to `false`
 * while keeping extracted reference text intact for AI & search!
 */
export async function clearAllBlobs(): Promise<StorageCleanupResult> {
  revokeAllBlobUrls();
  if (!isLocalDbAvailable()) return { deletedCount: 0, freedBytes: 0 };
  const db = await openLocalDb();
  if (!db) return { deletedCount: 0, freedBytes: 0 };

  try {
    let deletedCount = 0;
    let freedBytes = 0;
    const tx = db.transaction([LOCAL_STORES.blobs, LOCAL_STORES.references], 'readwrite');
    const done = txDone(tx);
    done.catch(() => {});
    const blobsStore = tx.objectStore(LOCAL_STORES.blobs);
    const refsStore = tx.objectStore(LOCAL_STORES.references);

    await iterateStore<LocalBlobRecord>(blobsStore, null, (rec, cursor) => {
      deletedCount += 1;
      freedBytes += estimateBlobRecordBytes(rec);
      cursor.delete();
    });

    await iterateStore<LocalReferenceRecord>(refsStore, null, (ref, cursor) => {
      if (ref.hasBlob) {
        cursor.update({
          ...ref,
          hasBlob: false,
          modifiedAt: new Date().toISOString(),
        });
      }
    });

    await done;
    return { deletedCount, freedBytes };
  } catch {
    return { deletedCount: 0, freedBytes: 0 };
  }
}

/**
 * Deletes all binary blobs belonging to `pluginId` (both reference binaries and
 * externalized video frame blobs), revokes that plugin's object URLs, and clears
 * `hasBlob` flags on its references while keeping extracted text intact.
 */
export async function clearPluginBlobs(pluginId: string): Promise<StorageCleanupResult> {
  if (!pluginId) return { deletedCount: 0, freedBytes: 0 };
  revokePluginBlobUrls(pluginId);

  if (!isLocalDbAvailable()) return { deletedCount: 0, freedBytes: 0 };
  const db = await openLocalDb();
  if (!db) return { deletedCount: 0, freedBytes: 0 };

  try {
    let deletedCount = 0;
    let freedBytes = 0;
    const range = IDBKeyRange.only(pluginId);
    const tx = db.transaction([LOCAL_STORES.blobs, LOCAL_STORES.references], 'readwrite');
    const done = txDone(tx);
    done.catch(() => {});
    const blobsIndex = tx.objectStore(LOCAL_STORES.blobs).index('byPlugin');
    const refsIndex = tx.objectStore(LOCAL_STORES.references).index('byPlugin');

    await iterateStore<LocalBlobRecord>(blobsIndex, range, (rec, cursor) => {
      deletedCount += 1;
      freedBytes += estimateBlobRecordBytes(rec);
      cursor.delete();
    });

    await iterateStore<LocalReferenceRecord>(refsIndex, range, (ref, cursor) => {
      if (ref.hasBlob) {
        cursor.update({
          ...ref,
          hasBlob: false,
          modifiedAt: new Date().toISOString(),
        });
      }
    });

    await done;
    return { deletedCount, freedBytes };
  } catch {
    return { deletedCount: 0, freedBytes: 0 };
  }
}

/**
 * Clears all local chat messages and multi-session chat histories.
 */
export async function clearAllChats(): Promise<StorageCleanupResult> {
  if (!isLocalDbAvailable()) return { deletedCount: 0, freedBytes: 0 };
  const db = await openLocalDb();
  if (!db) return { deletedCount: 0, freedBytes: 0 };

  try {
    let deletedCount = 0;
    let freedBytes = 0;
    const tx = db.transaction([LOCAL_STORES.chats, LOCAL_STORES.chatSessions], 'readwrite');
    const done = txDone(tx);
    done.catch(() => {});
    const chatsStore = tx.objectStore(LOCAL_STORES.chats);
    const sessionsStore = tx.objectStore(LOCAL_STORES.chatSessions);

    await iterateStore<LocalChatRecord>(chatsStore, null, (rec, cursor) => {
      deletedCount += 1;
      freedBytes += estimateJsonBytes(rec);
      cursor.delete();
    });

    await iterateStore<LocalChatSessionsDoc>(sessionsStore, null, (doc, cursor) => {
      freedBytes += estimateJsonBytes(doc);
      cursor.delete();
    });

    await done;
    return { deletedCount, freedBytes };
  } catch {
    return { deletedCount: 0, freedBytes: 0 };
  }
}

/**
 * Reclaims unused local cache safely without removing any active user data:
 * 1. Revokes cached object URLs in RAM.
 * 2. Removes orphaned cards, references, and blobs whose plugin no longer exists.
 * 3. Removes orphaned video frame blobs no longer referenced by any card note.
 * 4. Drops empty inactive chat session drafts.
 * 5. Removes legacy `markloop-offline-v1` DB after v2 migration is verified.
 */
export async function clearUnusedCache(): Promise<StorageCleanupResult> {
  revokeAllBlobUrls();
  if (!isLocalDbAvailable()) return { deletedCount: 0, freedBytes: 0 };
  const db = await openLocalDb();
  if (!db) return { deletedCount: 0, freedBytes: 0 };

  let deletedCount = 0;
  let freedBytes = 0;

  try {
    const tx = db.transaction(
      [
        LOCAL_STORES.plugins,
        LOCAL_STORES.cards,
        LOCAL_STORES.references,
        LOCAL_STORES.blobs,
        LOCAL_STORES.chatSessions,
      ],
      'readwrite',
    );
    const done = txDone(tx);
    done.catch(() => {});

    const pluginIds = new Set<string>();
    const activeFrameKeys = new Set<string>();
    const activeRefKeys = new Set<string>();

    await iterateStore<{ id: string }>(tx.objectStore(LOCAL_STORES.plugins), null, (p) => {
      if (p && typeof p.id === 'string') pluginIds.add(p.id);
    });

    // Clean orphaned cards & collect active video frame keys
    await iterateStore<StoredKnowledgeCard>(
      tx.objectStore(LOCAL_STORES.cards),
      null,
      (card, cursor) => {
        if (!pluginIds.has(card.pluginId)) {
          deletedCount += 1;
          freedBytes += estimateJsonBytes(card);
          cursor.delete();
          return;
        }
        for (const note of card.videoMeta?.notes ?? []) {
          if (note.frameAssetId) {
            activeFrameKeys.add(`frame::${card.pluginId}::${card.id}::${note.frameAssetId}`);
          }
        }
      },
    );

    // Clean orphaned references & collect valid reference keys
    await iterateStore<LocalReferenceRecord>(
      tx.objectStore(LOCAL_STORES.references),
      null,
      (ref, cursor) => {
        if (!pluginIds.has(ref.pluginId)) {
          deletedCount += 1;
          freedBytes += estimateJsonBytes(ref);
          cursor.delete();
          return;
        }
        activeRefKeys.add(ref.key);
      },
    );

    // Clean orphaned blobs (missing plugin, missing reference, or unreferenced video frame)
    await iterateStore<LocalBlobRecord>(
      tx.objectStore(LOCAL_STORES.blobs),
      null,
      (blobRec, cursor) => {
        const orphanPlugin = !pluginIds.has(blobRec.pluginId);
        const orphanFrame =
          isVideoFrameBlobKey(blobRec.key) && !activeFrameKeys.has(blobRec.key);
        const orphanRef =
          !isVideoFrameBlobKey(blobRec.key) && !activeRefKeys.has(blobRec.key);

        if (orphanPlugin || orphanFrame || orphanRef) {
          deletedCount += 1;
          freedBytes += estimateBlobRecordBytes(blobRec);
          cursor.delete();
        }
      },
    );

    // Prune empty inactive chat session drafts
    await iterateStore<LocalChatSessionsDoc>(
      tx.objectStore(LOCAL_STORES.chatSessions),
      null,
      (doc, cursor) => {
        const beforeCount = doc.sessions.length;
        const kept = doc.sessions.filter(
          (s) => s.messages.length > 0 || s.id === doc.activeSessionId,
        );
        if (kept.length === 0) {
          deletedCount += beforeCount;
          freedBytes += estimateJsonBytes(doc);
          cursor.delete();
        } else if (kept.length < beforeCount) {
          const beforeBytes = estimateJsonBytes(doc);
          const nextDoc: LocalChatSessionsDoc = { ...doc, sessions: kept };
          const afterBytes = estimateJsonBytes(nextDoc);
          deletedCount += beforeCount - kept.length;
          freedBytes += Math.max(0, beforeBytes - afterBytes);
          cursor.update(nextDoc);
        }
      },
    );

    await done;
  } catch {
    // Ignore fail-soft cleanup errors
  }

  // Safely drop legacy v1 DB if migration sentinel is confirmed
  await deleteLegacyV1Database();

  return { deletedCount, freedBytes };
}
