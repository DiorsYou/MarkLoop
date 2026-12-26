import type {
  ChatMessage,
  InkAnnotationDoc,
  KnowledgeCard,
  KnowledgePluginWithCards,
  StickyNote,
  StudyPlanItem,
  SyncChangesResponse,
  SyncPushDeletion,
  SyncPushRequest,
} from '@learning-os/shared';
import * as api from './api';
import {
  deleteOfflineAnnotation,
  getOutboxCount,
  listOutboxItems,
  removeOutboxItems,
  saveOfflineAnnotationsBatch,
  saveOfflineSnapshot,
  type OfflineOutboxItem,
} from './offlineDb';

const CLIENT_ID_STORAGE_KEY = 'markloop-client-id';

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return 'ml-server';
  try {
    const existing = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.trim()) return existing.trim();
    const generated = `ml-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `ml-${Date.now().toString(36)}`;
  }
}

export interface SyncStoreStateView {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  chatsByCard: Record<string, ChatMessage[]>;
  serverRev: number;
}

export interface SyncApplyResult {
  plugins: KnowledgePluginWithCards[];
  plans: StudyPlanItem[];
  stickies: StickyNote[];
  chatsByCard: Record<string, ChatMessage[]>;
  serverRev: number;
  lastSyncedAt: string;
  pendingCount: number;
  pushedCount: number;
  pulledChanges: boolean;
}

function buildPushRequestFromOutbox(
  items: OfflineOutboxItem[],
  baseRev: number,
): SyncPushRequest {
  const cards: KnowledgeCard[] = [];
  const plans: StudyPlanItem[] = [];
  const stickies: StickyNote[] = [];
  const annotations: InkAnnotationDoc[] = [];
  const chatsByCard: Record<string, ChatMessage[]> = {};
  const deletions: SyncPushDeletion[] = [];

  for (const item of items) {
    switch (item.kind) {
      case 'card_upsert':
        cards.push(item.card);
        break;
      case 'plan_upsert':
        plans.push(item.plan);
        break;
      case 'plan_delete':
        deletions.push({ kind: 'plan', id: item.id, deletedAt: item.deletedAt });
        break;
      case 'sticky_upsert':
        stickies.push(item.sticky);
        break;
      case 'sticky_delete':
        deletions.push({ kind: 'sticky', id: item.id, deletedAt: item.deletedAt });
        break;
      case 'annotation_upsert':
        annotations.push(item.doc);
        break;
      case 'chat_upsert':
        chatsByCard[item.cardId] = item.messages;
        break;
    }
  }

  return {
    clientId: getOrCreateClientId(),
    baseRev,
    ...(cards.length > 0 ? { cards } : {}),
    ...(plans.length > 0 ? { plans } : {}),
    ...(stickies.length > 0 ? { stickies } : {}),
    ...(Object.keys(chatsByCard).length > 0 ? { chatsByCard } : {}),
    ...(annotations.length > 0 ? { annotations } : {}),
    ...(deletions.length > 0 ? { deletions } : {}),
  };
}

export function applyDeltaToState(
  current: SyncStoreStateView,
  changes: SyncChangesResponse,
): SyncStoreStateView {
  // 1. Plugins + Cards
  const pluginMap = new Map<string, KnowledgePluginWithCards>();
  for (const p of current.plugins) {
    pluginMap.set(p.id, { ...p, cards: [...p.cards] });
  }

  for (const manifest of changes.plugins ?? []) {
    const existing = pluginMap.get(manifest.id);
    if (existing) {
      pluginMap.set(manifest.id, { ...existing, ...manifest });
    } else {
      pluginMap.set(manifest.id, { ...manifest, cards: [] });
    }
  }

  for (const card of changes.cards ?? []) {
    const owner = pluginMap.get(card.pluginId);
    if (!owner) continue;
    const idx = owner.cards.findIndex((c) => c.id === card.id);
    if (idx >= 0) {
      owner.cards[idx] = card;
    } else {
      owner.cards.push(card);
    }
    owner.cards.sort((a, b) => a.order - b.order);
  }

  // 2. Plans
  const planMap = new Map<string, StudyPlanItem>(current.plans.map((p) => [p.id, p]));
  for (const plan of changes.plans ?? []) {
    planMap.set(plan.id, plan);
  }

  // 3. Stickies
  const stickyMap = new Map<string, StickyNote>(current.stickies.map((s) => [s.id, s]));
  for (const sticky of changes.stickies ?? []) {
    stickyMap.set(sticky.id, sticky);
  }

  // 4. Chats
  const chatsByCard: Record<string, ChatMessage[]> = {
    ...current.chatsByCard,
    ...(changes.chatsByCard ?? {}),
  };

  // 5. Apply Tombstones
  for (const tomb of changes.tombstones ?? []) {
    if (tomb.kind === 'plugin') {
      pluginMap.delete(tomb.id);
    } else if (tomb.kind === 'card') {
      if (tomb.pluginId && pluginMap.has(tomb.pluginId)) {
        const owner = pluginMap.get(tomb.pluginId)!;
        owner.cards = owner.cards.filter((c) => c.id !== tomb.id);
      } else {
        for (const owner of pluginMap.values()) {
          owner.cards = owner.cards.filter((c) => c.id !== tomb.id);
        }
      }
      delete chatsByCard[tomb.id];
    } else if (tomb.kind === 'plan') {
      planMap.delete(tomb.id);
    } else if (tomb.kind === 'sticky') {
      stickyMap.delete(tomb.id);
    } else if (tomb.kind === 'chat') {
      delete chatsByCard[tomb.id];
    }
  }

  const plans = Array.from(planMap.values()).sort(
    (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''),
  );
  const stickies = Array.from(stickyMap.values()).sort((a, b) => {
    const ap = a.pinned ? 1 : 0;
    const bp = b.pinned ? 1 : 0;
    if (ap !== bp) return bp - ap;
    return (
      Date.parse(b.updatedAt || b.createdAt || '') -
      Date.parse(a.updatedAt || a.createdAt || '')
    );
  });

  return {
    plugins: Array.from(pluginMap.values()),
    plans,
    stickies,
    chatsByCard,
    serverRev: changes.serverRev,
  };
}

let inFlightSync: Promise<SyncApplyResult> | null = null;

/**
 * Runs a single serialized push-then-pull bidirectional sync cycle:
 * 1. Flushes any queued offline outbox mutations (with server-side annotation stroke-union merge).
 * 2. Pulls either a full snapshot (first sync / pruned tombstone horizon) or incremental delta changes.
 * 3. Persists the resulting state & annotations into IndexedDB for offline cold starts.
 */
export function runFullOrDeltaSync(
  getState: () => SyncStoreStateView,
): Promise<SyncApplyResult> {
  if (inFlightSync) return inFlightSync;

  const task = (async (): Promise<SyncApplyResult> => {
    const initial = getState();
    let pushedCount = 0;

    // 1. Flush offline outbox first
    const outboxSnapshot = await listOutboxItems();
    if (outboxSnapshot.length > 0) {
      const pushReq = buildPushRequestFromOutbox(outboxSnapshot, initial.serverRev);
      const pushRes = await api.pushSyncChanges(pushReq);
      pushedCount = outboxSnapshot.length;

      const mergedDocs = Object.values(pushRes.mergedAnnotations ?? {});
      if (mergedDocs.length > 0) {
        await saveOfflineAnnotationsBatch(mergedDocs);
      }

      // Remove only outbox items that were NOT overwritten with a newer edit mid-flight
      const latestOutbox = await listOutboxItems();
      const latestByKey = new Map(latestOutbox.map((item) => [item.key, item]));
      const removableKeys: string[] = [];
      for (const sent of outboxSnapshot) {
        const cur = latestByKey.get(sent.key);
        const sentTs = 'updatedAt' in sent ? sent.updatedAt : sent.deletedAt;
        const curTs = cur ? ('updatedAt' in cur ? cur.updatedAt : cur.deletedAt) : null;
        if (cur && cur.kind === sent.kind && curTs === sentTs) {
          removableKeys.push(sent.key);
        }
      }
      await removeOutboxItems(removableKeys);
    }

    // 2. Pull full snapshot or incremental delta
    let nextState: SyncStoreStateView;
    let pulledChanges = false;
    const nowIso = new Date().toISOString();

    if (initial.serverRev <= 0) {
      const snap = await api.fetchSyncSnapshot();
      nextState = {
        plugins: snap.plugins,
        plans: snap.plans,
        stickies: snap.stickies,
        chatsByCard: snap.chatsByCard,
        serverRev: snap.serverRev,
      };
      pulledChanges = true;
      await saveOfflineAnnotationsBatch(Object.values(snap.annotations ?? {}));
    } else {
      const changes = await api.fetchSyncChanges(initial.serverRev);
      if (changes.fullResyncRequired) {
        const snap = await api.fetchSyncSnapshot();
        nextState = {
          plugins: snap.plugins,
          plans: snap.plans,
          stickies: snap.stickies,
          chatsByCard: snap.chatsByCard,
          serverRev: snap.serverRev,
        };
        pulledChanges = true;
        await saveOfflineAnnotationsBatch(Object.values(snap.annotations ?? {}));
      } else {
        const hasDelta =
          changes.serverRev !== initial.serverRev ||
          changes.plugins.length > 0 ||
          changes.cards.length > 0 ||
          changes.plans.length > 0 ||
          changes.stickies.length > 0 ||
          Object.keys(changes.chatsByCard ?? {}).length > 0 ||
          Object.keys(changes.annotations ?? {}).length > 0 ||
          changes.tombstones.length > 0;

        nextState = hasDelta
          ? applyDeltaToState(getState(), changes)
          : { ...getState(), serverRev: changes.serverRev };
        pulledChanges = hasDelta;

        const changedDocs = Object.values(changes.annotations ?? {});
        if (changedDocs.length > 0) {
          await saveOfflineAnnotationsBatch(changedDocs);
        }
        for (const tomb of changes.tombstones ?? []) {
          if (tomb.kind === 'annotation') {
            await deleteOfflineAnnotation(tomb.id);
          }
        }
      }
    }

    await saveOfflineSnapshot({
      plugins: nextState.plugins,
      plans: nextState.plans,
      stickies: nextState.stickies,
      chatsByCard: nextState.chatsByCard,
      serverRev: nextState.serverRev,
      lastSyncedAt: nowIso,
    });

    const pendingCount = await getOutboxCount();
    return {
      ...nextState,
      lastSyncedAt: nowIso,
      pendingCount,
      pushedCount,
      pulledChanges,
    };
  })();

  inFlightSync = task.finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

/**
 * Registers online reconnect, tab visibility resume, and gentle 45s mobile/web pull hooks.
 */
export function setupAutoSync(
  onTrigger: () => void,
  isDesktop: boolean,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleOnline = () => {
    onTrigger();
  };

  const handleVisibility = () => {
    if (!isDesktop && document.visibilityState === 'visible' && navigator.onLine !== false) {
      onTrigger();
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);

  let intervalId: number | null = null;
  if (!isDesktop) {
    intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        onTrigger();
      }
    }, 45_000);
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
    if (intervalId !== null) {
      window.clearInterval(intervalId);
    }
  };
}
