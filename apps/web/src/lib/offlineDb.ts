import type {
  ChatMessage,
  InkAnnotationDoc,
  KnowledgeCard,
  KnowledgePluginWithCards,
  StickyNote,
  StudyPlanItem,
} from '@learning-os/shared';
import {
  clearSyncedMirrorData,
  deleteAnnotation,
  enqueueLocalOutbox,
  getAnnotation,
  getLocalOutboxCount,
  getSyncConfig,
  isLocalDbAvailable,
  listLocalOutbox,
  listPlans,
  listPluginsWithCards,
  listStickies,
  removeLocalOutbox,
  replaceAllPlans,
  replaceAllPluginsWithCards,
  replaceAllStickies,
  saveAnnotation,
  saveAnnotationsBatch,
  saveChatMessages,
  saveSyncConfig,
  type LocalOutboxItem,
} from '../storage/localDb';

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

export function isOfflineDbAvailable(): boolean {
  return isLocalDbAvailable();
}

/**
 * Compatibility bridge to normalized IndexedDB v2 (`markloop-local-v2`).
 * Loads manifests, cards, plans, stickies, and sync metadata without bulk-loading chats or blobs into RAM.
 */
export async function loadOfflineSnapshot(): Promise<OfflineVaultSnapshot | null> {
  if (!isLocalDbAvailable()) return null;
  const [plugins, plans, stickies, syncConfig] = await Promise.all([
    listPluginsWithCards(),
    listPlans(),
    listStickies(),
    getSyncConfig(),
  ]);

  const hasData =
    plugins.length > 0 ||
    plans.length > 0 ||
    stickies.length > 0 ||
    syncConfig.serverRev > 0 ||
    Boolean(syncConfig.lastSyncedAt);

  if (!hasData) return null;

  return {
    plugins,
    plans,
    stickies,
    chatsByCard: {},
    serverRev: syncConfig.serverRev,
    lastSyncedAt: syncConfig.lastSyncedAt,
  };
}

/**
 * Compatibility bridge that decomposes legacy snapshot writes into normalized IndexedDB v2 stores.
 * Never overwrites device-local BYOK `localSettings`, `references`, or reference `blobs`.
 */
export async function saveOfflineSnapshot(snapshot: OfflineVaultSnapshot): Promise<void> {
  if (!isLocalDbAvailable()) return;

  await Promise.all([
    replaceAllPluginsWithCards(Array.isArray(snapshot.plugins) ? snapshot.plugins : []),
    replaceAllPlans(Array.isArray(snapshot.plans) ? snapshot.plans : []),
    replaceAllStickies(Array.isArray(snapshot.stickies) ? snapshot.stickies : []),
    saveSyncConfig({
      serverRev: typeof snapshot.serverRev === 'number' ? snapshot.serverRev : 0,
      lastSyncedAt:
        typeof snapshot.lastSyncedAt === 'string' ? snapshot.lastSyncedAt : null,
    }),
  ]);

  if (snapshot.chatsByCard && typeof snapshot.chatsByCard === 'object') {
    const entries = Object.entries(snapshot.chatsByCard).filter(
      ([scopeId, msgs]) => Boolean(scopeId) && Array.isArray(msgs) && msgs.length > 0,
    );
    if (entries.length > 0) {
      await Promise.all(
        entries.map(([scopeId, messages]) => saveChatMessages(scopeId, messages)),
      );
    }
  }
}

export async function loadOfflineAnnotation(
  targetKey: string,
): Promise<InkAnnotationDoc | null> {
  return getAnnotation(targetKey);
}

export async function saveOfflineAnnotation(doc: InkAnnotationDoc): Promise<void> {
  await saveAnnotation(doc);
}

export async function saveOfflineAnnotationsBatch(docs: InkAnnotationDoc[]): Promise<void> {
  await saveAnnotationsBatch(docs);
}

export async function deleteOfflineAnnotation(targetKey: string): Promise<void> {
  await deleteAnnotation(targetKey);
}

function toLegacyOutboxItem(item: LocalOutboxItem): OfflineOutboxItem | null {
  switch (item.kind) {
    case 'card_upsert':
    case 'sticky_upsert':
    case 'sticky_delete':
    case 'plan_upsert':
    case 'plan_delete':
    case 'annotation_upsert':
      return item;
    case 'chat_upsert':
      return {
        key: item.key,
        kind: 'chat_upsert',
        cardId: item.cardId ?? item.scopeId,
        messages: item.messages,
        updatedAt: item.updatedAt,
      };
    default:
      return null;
  }
}

export async function listOutboxItems(): Promise<OfflineOutboxItem[]> {
  const items = await listLocalOutbox();
  return items
    .map(toLegacyOutboxItem)
    .filter((item): item is OfflineOutboxItem => item !== null);
}

export async function getOutboxCount(): Promise<number> {
  return getLocalOutboxCount();
}

export async function enqueueOutboxItem(item: OfflineOutboxItem): Promise<number> {
  const normalized: LocalOutboxItem =
    item.kind === 'chat_upsert'
      ? {
          key: item.key,
          kind: 'chat_upsert',
          scopeId: item.cardId,
          cardId: item.cardId,
          messages: item.messages,
          updatedAt: item.updatedAt,
        }
      : item;
  return enqueueLocalOutbox(normalized);
}

export async function removeOutboxItems(keys: string[]): Promise<number> {
  return removeLocalOutbox(keys);
}

export async function clearOfflineMirror(): Promise<void> {
  await clearSyncedMirrorData();
}
