import type {
  ChatMessage,
  InkAnnotationDoc,
  KnowledgeCard,
  KnowledgePluginManifest,
  KnowledgePluginWithCards,
  PeerSyncConfig,
  StickyNote,
  StudyPlanItem,
  SyncCatalogResponse,
  SyncChangesResponse,
  SyncPushDeletion,
  SyncPushRequest,
  SyncPushResponse,
  SyncSnapshotResponse,
} from '@learning-os/shared';
import { DirectHttpTransport } from '../agent/httpTransport';
import * as localDb from '../storage/localDb';
import {
  revokeCardFrameBlobUrls,
  revokePluginBlobUrls,
} from '../storage/localImport';
import {
  getStoredRemoteToken,
  getStoredServerBaseUrl,
  normalizeServerBaseUrl,
  notifyOutboxChanged,
} from './serverTransport';
import type { PeerSyncResult } from './types';

const CLIENT_ID_STORAGE_KEY = 'markloop-client-id';
const EMPTY_SELECTION_SENTINEL = '__markloop_none__';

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

export interface PruneLocalPluginOutcome {
  pruned: localDb.PruneLocalPluginResult;
  syncConfig: PeerSyncConfig;
  pendingCount: number;
}

function peerApiUrl(baseUrl: string, path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return baseUrl ? `${baseUrl}/api${normalizedPath}` : `/api${normalizedPath}`;
}

function buildPeerHeaders(token?: string): Record<string, string> {
  const resolvedToken = (token !== undefined ? token : getStoredRemoteToken()).trim();
  return resolvedToken ? { 'X-MarkLoop-Token': resolvedToken } : {};
}

function extractPeerError(
  status: number,
  data: unknown,
  rawText: string,
  fallback: string,
): string {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  }
  const trimmed = rawText.trimStart().toLowerCase();
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
    return `${fallback} (HTTP ${status}: HTML response — check server URL)`;
  }
  return `${fallback} (HTTP ${status})`;
}

async function peerRequestJson<T>(
  baseUrl: string,
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    token?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const url = peerApiUrl(baseUrl, path);
  const res = await DirectHttpTransport.requestJson<T>(url, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: buildPeerHeaders(options.token),
    ...(options.body ? { body: options.body } : {}),
    timeoutMs: options.timeoutMs ?? 25_000,
  });

  if (!res.ok || res.data === null) {
    throw new Error(
      extractPeerError(
        res.status,
        res.data,
        res.rawText,
        `Peer sync request failed for ${path}`,
      ),
    );
  }
  return res.data;
}

function buildPushRequestFromOutbox(
  items: localDb.LocalOutboxItem[],
  baseRev: number,
): {
  request: SyncPushRequest;
  pushedPluginIds: string[];
  deletedPluginIds: string[];
} {
  const plugins: KnowledgePluginManifest[] = [];
  const cards: KnowledgeCard[] = [];
  const plans: StudyPlanItem[] = [];
  const stickies: StickyNote[] = [];
  const annotations: InkAnnotationDoc[] = [];
  const chatsByCard: Record<string, ChatMessage[]> = {};
  const deletions: SyncPushDeletion[] = [];
  const pushedPluginIds: string[] = [];
  const deletedPluginIds: string[] = [];

  for (const item of items) {
    switch (item.kind) {
      case 'plugin_upsert':
        plugins.push(item.plugin);
        pushedPluginIds.push(item.plugin.id);
        break;
      case 'plugin_delete':
        deletions.push({ kind: 'plugin', id: item.id, deletedAt: item.deletedAt });
        deletedPluginIds.push(item.id);
        break;
      case 'card_upsert':
        cards.push(item.card);
        break;
      case 'card_delete':
        deletions.push({
          kind: 'card',
          id: item.id,
          pluginId: item.pluginId,
          deletedAt: item.deletedAt,
        });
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
      case 'chat_upsert': {
        const scopeId = item.scopeId || item.cardId || '';
        if (scopeId) {
          chatsByCard[scopeId] = item.messages;
        }
        break;
      }
      case 'chat_delete':
        if (item.scopeId) {
          deletions.push({
            kind: 'chat',
            id: item.scopeId,
            deletedAt: item.deletedAt,
          });
        }
        break;
    }
  }

  return {
    request: {
      clientId: getOrCreateClientId(),
      baseRev,
      ...(plugins.length > 0 ? { plugins } : {}),
      ...(cards.length > 0 ? { cards } : {}),
      ...(plans.length > 0 ? { plans } : {}),
      ...(stickies.length > 0 ? { stickies } : {}),
      ...(Object.keys(chatsByCard).length > 0 ? { chatsByCard } : {}),
      ...(annotations.length > 0 ? { annotations } : {}),
      ...(deletions.length > 0 ? { deletions } : {}),
    },
    pushedPluginIds,
    deletedPluginIds,
  };
}

function buildSyncFilterQuery(
  selectedPluginIds: string[] | null,
  stripVideoFrames: boolean,
  sinceRev?: number,
): string {
  const params = new URLSearchParams();
  if (sinceRev !== undefined) {
    const safeRev = Math.max(0, Math.floor(Number.isFinite(sinceRev) ? sinceRev : 0));
    params.set('sinceRev', String(safeRev));
  }
  if (selectedPluginIds !== null) {
    // If the user explicitly deselected all PC plugins, pass a sentinel ID so the server
    // does not interpret an omitted pluginIds query param as "sync everything".
    params.set(
      'pluginIds',
      selectedPluginIds.length > 0
        ? selectedPluginIds.join(',')
        : EMPTY_SELECTION_SENTINEL,
    );
  }
  if (stripVideoFrames) {
    params.set('stripVideoFrames', '1');
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function getOutboxItemTimestamp(item: localDb.LocalOutboxItem): string {
  return 'updatedAt' in item ? item.updatedAt : item.deletedAt;
}

async function mergeSnapshotIntoLocalDb(
  snap: SyncSnapshotResponse,
  selectedPluginIds: string[] | null,
): Promise<void> {
  // Never touch kv.localSettings (BYOK API keys) or local-only reference blobs!
  const remainingOutbox = await localDb.listLocalOutbox();
  const pendingPluginUpserts = new Set<string>();
  const pendingPlanUpserts = new Map<string, StudyPlanItem>();
  const pendingStickyUpserts = new Map<string, StickyNote>();

  for (const item of remainingOutbox) {
    if (item.kind === 'plugin_upsert') pendingPluginUpserts.add(item.plugin.id);
    if (item.kind === 'plan_upsert') pendingPlanUpserts.set(item.plan.id, item.plan);
    if (item.kind === 'sticky_upsert')
      pendingStickyUpserts.set(item.sticky.id, item.sticky);
  }

  // 1. Plugins & Cards
  const incomingPlugins =
    selectedPluginIds === null
      ? (snap.plugins ?? [])
      : (snap.plugins ?? []).filter((p) => selectedPluginIds.includes(p.id));

  if (incomingPlugins.length > 0) {
    await localDb.upsertPluginsWithCards(incomingPlugins);
  }

  if (selectedPluginIds === null) {
    // Reconcile full mirror: remove local plugins that no longer exist on server
    // (unless newly created locally in pending outbox).
    const incomingIds = new Set(incomingPlugins.map((p) => p.id));
    const existingManifests = await localDb.listPluginManifests();
    for (const manifest of existingManifests) {
      if (!incomingIds.has(manifest.id) && !pendingPluginUpserts.has(manifest.id)) {
        revokePluginBlobUrls(manifest.id);
        await localDb.pruneLocalPlugin(manifest.id);
      }
    }
  } else {
    // Also reconcile permanently deleted cards within each synced plugin
    for (const plugin of incomingPlugins) {
      const incomingCardIds = new Set((plugin.cards ?? []).map((c) => c.id));
      const localCards = await localDb.listCardsByPlugin(plugin.id, {
        includeTrashed: true,
      });
      for (const localCard of localCards) {
        const hasPendingCard = remainingOutbox.some(
          (item) => item.kind === 'card_upsert' && item.card.id === localCard.id,
        );
        if (!incomingCardIds.has(localCard.id) && !hasPendingCard) {
          revokeCardFrameBlobUrls(plugin.id, localCard.id);
          await localDb.deleteCard(plugin.id, localCard.id);
        }
      }
    }
  }

  // 2. Plans & Stickies (preserve any mid-flight local edits)
  const mergedPlans = new Map<string, StudyPlanItem>();
  for (const p of snap.plans ?? []) mergedPlans.set(p.id, p);
  for (const [id, p] of pendingPlanUpserts) mergedPlans.set(id, p);
  await localDb.replaceAllPlans(Array.from(mergedPlans.values()));

  const mergedStickies = new Map<string, StickyNote>();
  for (const s of snap.stickies ?? []) mergedStickies.set(s.id, s);
  for (const [id, s] of pendingStickyUpserts) mergedStickies.set(id, s);
  await localDb.replaceAllStickies(Array.from(mergedStickies.values()));

  // 3. Annotations (stroke-union merge via mergeAnnotationDocs)
  const incomingAnnotations = Object.values(snap.annotations ?? {});
  for (const doc of incomingAnnotations) {
    if (doc && typeof doc.targetKey === 'string') {
      await localDb.mergeAndSaveAnnotation(doc);
    }
  }

  // 4. Chats (persisted lazily into IndexedDB chats store; never bulk-hydrated to RAM)
  const chatEntries = Object.entries(snap.chatsByCard ?? {});
  for (const [scopeId, messages] of chatEntries) {
    if (scopeId && Array.isArray(messages)) {
      await localDb.saveChatMessages(scopeId, messages);
    }
  }
}

async function mergeChangesIntoLocalDb(
  changes: SyncChangesResponse,
  selectedPluginIds: string[] | null,
): Promise<boolean> {
  const selectedSet = selectedPluginIds ? new Set(selectedPluginIds) : null;
  const incomingPlugins = (changes.plugins ?? []).filter(
    (p) => !selectedSet || selectedSet.has(p.id),
  );
  const incomingCards = (changes.cards ?? []).filter(
    (c) => !selectedSet || selectedSet.has(c.pluginId),
  );
  const incomingPlans = changes.plans ?? [];
  const incomingStickies = changes.stickies ?? [];
  const incomingChatEntries = Object.entries(changes.chatsByCard ?? {});
  const incomingAnnotations = Object.values(changes.annotations ?? {});
  const tombstones = changes.tombstones ?? [];

  const hasDelta =
    incomingPlugins.length > 0 ||
    incomingCards.length > 0 ||
    incomingPlans.length > 0 ||
    incomingStickies.length > 0 ||
    incomingChatEntries.length > 0 ||
    incomingAnnotations.length > 0 ||
    tombstones.length > 0;

  if (!hasDelta) return false;

  for (const manifest of incomingPlugins) {
    await localDb.savePluginManifest(manifest);
  }
  if (incomingCards.length > 0) {
    await localDb.saveCardsBatch(incomingCards);
  }
  if (incomingPlans.length > 0) {
    await localDb.savePlansBatch(incomingPlans);
  }
  if (incomingStickies.length > 0) {
    await localDb.saveStickiesBatch(incomingStickies);
  }
  for (const doc of incomingAnnotations) {
    if (doc && typeof doc.targetKey === 'string') {
      await localDb.mergeAndSaveAnnotation(doc);
    }
  }
  for (const [scopeId, messages] of incomingChatEntries) {
    if (scopeId && Array.isArray(messages)) {
      await localDb.saveChatMessages(scopeId, messages);
    }
  }

  for (const tomb of tombstones) {
    if (tomb.kind === 'plugin') {
      revokePluginBlobUrls(tomb.id);
      await localDb.pruneLocalPlugin(tomb.id);
    } else if (tomb.kind === 'card') {
      let ownerPluginId = tomb.pluginId;
      if (!ownerPluginId) {
        const found = await localDb.findCardById(tomb.id);
        ownerPluginId = found?.pluginId;
      }
      if (ownerPluginId) {
        revokeCardFrameBlobUrls(ownerPluginId, tomb.id);
        await localDb.deleteCard(ownerPluginId, tomb.id);
      }
    } else if (tomb.kind === 'plan') {
      await localDb.deletePlan(tomb.id);
    } else if (tomb.kind === 'sticky') {
      await localDb.deleteSticky(tomb.id);
    } else if (tomb.kind === 'chat') {
      await localDb.deleteChatScope(tomb.id);
    } else if (tomb.kind === 'annotation') {
      await localDb.deleteAnnotation(tomb.id);
    }
  }

  return true;
}

export async function getPeerSyncConfig(): Promise<PeerSyncConfig> {
  const stored = await localDb.getSyncConfig();
  if (!stored.serverUrl) {
    const legacyUrl = getStoredServerBaseUrl();
    if (legacyUrl) {
      return {
        ...stored,
        serverUrl: legacyUrl,
      };
    }
  }
  return stored;
}

export async function savePeerSyncConfig(
  patch: Partial<PeerSyncConfig>,
): Promise<PeerSyncConfig> {
  const normalizedPatch: Partial<PeerSyncConfig> = { ...patch };
  if (typeof patch.serverUrl === 'string') {
    const prev = await getPeerSyncConfig();
    const nextUrl = normalizeServerBaseUrl(patch.serverUrl);
    normalizedPatch.serverUrl = nextUrl;
    // Switching to a different peer server resets serverRev so the first sync fetches a full snapshot
    if (nextUrl !== normalizeServerBaseUrl(prev.serverUrl)) {
      normalizedPatch.serverRev = 0;
    }
  }
  return localDb.saveSyncConfig(normalizedPatch);
}

export async function fetchPeerCatalog(
  serverUrl: string,
  token?: string,
): Promise<SyncCatalogResponse> {
  const baseUrl = normalizeServerBaseUrl(serverUrl);
  if (!baseUrl) {
    throw new Error('Invalid or empty PC server URL (expected http:// or https://).');
  }
  return peerRequestJson<SyncCatalogResponse>(baseUrl, '/sync/catalog', {
    method: 'GET',
    token,
    timeoutMs: 15_000,
  });
}

let inFlightPeerSync: Promise<PeerSyncResult> | null = null;

export class PeerSyncEngine {
  async fetchCatalog(serverUrl: string, token?: string): Promise<SyncCatalogResponse> {
    return fetchPeerCatalog(serverUrl, token);
  }

  async getConfig(): Promise<PeerSyncConfig> {
    return getPeerSyncConfig();
  }

  async saveConfig(patch: Partial<PeerSyncConfig>): Promise<PeerSyncConfig> {
    return savePeerSyncConfig(patch);
  }

  /**
   * Runs a serialized bidirectional sync cycle between normalized `localDb` and a peer
   * MarkLoop server (either an explicit PC `serverUrl` in standalone mode, or same-origin
   * `""` in server mode). Never overwrites device-local BYOK `localSettings` or local-only `blobs`.
   */
  runPeerSync(
    configOverride?: Partial<PeerSyncConfig> & {
      token?: string;
      allowSameOrigin?: boolean;
      forceFullSnapshot?: boolean;
    },
  ): Promise<PeerSyncResult> {
    if (inFlightPeerSync) return inFlightPeerSync;

    const task = (async (): Promise<PeerSyncResult> => {
      const storedConfig = await getPeerSyncConfig();
      const effectiveConfig: PeerSyncConfig = {
        ...storedConfig,
        ...(configOverride?.serverUrl !== undefined
          ? { serverUrl: normalizeServerBaseUrl(configOverride.serverUrl) }
          : {}),
        ...(configOverride?.selectedPluginIds !== undefined
          ? { selectedPluginIds: configOverride.selectedPluginIds }
          : {}),
        ...(configOverride?.stripVideoFrames !== undefined
          ? { stripVideoFrames: configOverride.stripVideoFrames }
          : {}),
        ...(configOverride?.serverRev !== undefined
          ? { serverRev: configOverride.serverRev }
          : {}),
      };

      const baseUrl = normalizeServerBaseUrl(effectiveConfig.serverUrl);
      if (!baseUrl && !configOverride?.allowSameOrigin) {
        throw new Error('Peer sync requires a configured PC server URL.');
      }

      const token = configOverride?.token;
      let pushedCount = 0;
      let effectiveSelectedPluginIds: string[] | null =
        effectiveConfig.selectedPluginIds === null
          ? null
          : Array.from(new Set(effectiveConfig.selectedPluginIds));

      // 1. Push local outbox to peer PC server first
      const outboxSnapshot = await localDb.listLocalOutbox();
      if (outboxSnapshot.length > 0) {
        const { request, pushedPluginIds, deletedPluginIds } =
          buildPushRequestFromOutbox(outboxSnapshot, effectiveConfig.serverRev);
        const pushRes = await peerRequestJson<SyncPushResponse>(baseUrl, '/sync/push', {
          method: 'POST',
          body: request as unknown as Record<string, unknown>,
          token,
        });
        pushedCount = outboxSnapshot.length;

        const mergedDocs = Object.values(pushRes.mergedAnnotations ?? {});
        if (mergedDocs.length > 0) {
          await localDb.saveAnnotationsBatch(mergedDocs);
        }

        // Remove only outbox entries that were NOT overwritten mid-flight
        const latestOutbox = await localDb.listLocalOutbox();
        const latestByKey = new Map(latestOutbox.map((item) => [item.key, item]));
        const removableKeys: string[] = [];
        for (const sent of outboxSnapshot) {
          const cur = latestByKey.get(sent.key);
          if (
            cur &&
            cur.kind === sent.kind &&
            getOutboxItemTimestamp(cur) === getOutboxItemTimestamp(sent)
          ) {
            removableKeys.push(sent.key);
          }
        }
        await localDb.removeLocalOutbox(removableKeys);
        notifyOutboxChanged();

        // Keep newly created mobile plugins automatically included in selective sync
        if (effectiveSelectedPluginIds !== null) {
          const nextSet = new Set(effectiveSelectedPluginIds);
          for (const pid of pushedPluginIds) nextSet.add(pid);
          for (const pid of deletedPluginIds) nextSet.delete(pid);
          effectiveSelectedPluginIds = Array.from(nextSet);
        }
      }

      // 2. Determine whether a full snapshot is needed (first sync, or newly selected
      //    PC libraries are not yet present in localDb).
      let needFullSnapshot =
        Boolean(configOverride?.forceFullSnapshot) || effectiveConfig.serverRev <= 0;

      if (!needFullSnapshot && effectiveSelectedPluginIds !== null) {
        const localManifests = await localDb.listPluginManifests();
        const localIds = new Set(localManifests.map((m) => m.id));
        for (const wantedId of effectiveSelectedPluginIds) {
          if (!localIds.has(wantedId)) {
            needFullSnapshot = true;
            break;
          }
        }
      }

      // 3. Pull snapshot or incremental delta from peer PC server
      const nowIso = new Date().toISOString();
      let nextServerRev = effectiveConfig.serverRev;
      let pulledChanges = false;

      if (needFullSnapshot) {
        const qs = buildSyncFilterQuery(
          effectiveSelectedPluginIds,
          effectiveConfig.stripVideoFrames,
        );
        const snap = await peerRequestJson<SyncSnapshotResponse>(
          baseUrl,
          `/sync/snapshot${qs}`,
          { method: 'GET', token },
        );
        await mergeSnapshotIntoLocalDb(snap, effectiveSelectedPluginIds);
        nextServerRev = snap.serverRev;
        pulledChanges = true;
      } else {
        const qs = buildSyncFilterQuery(
          effectiveSelectedPluginIds,
          effectiveConfig.stripVideoFrames,
          effectiveConfig.serverRev,
        );
        const changes = await peerRequestJson<SyncChangesResponse>(
          baseUrl,
          `/sync/changes${qs}`,
          { method: 'GET', token },
        );

        if (changes.fullResyncRequired) {
          const snapQs = buildSyncFilterQuery(
            effectiveSelectedPluginIds,
            effectiveConfig.stripVideoFrames,
          );
          const snap = await peerRequestJson<SyncSnapshotResponse>(
            baseUrl,
            `/sync/snapshot${snapQs}`,
            { method: 'GET', token },
          );
          await mergeSnapshotIntoLocalDb(snap, effectiveSelectedPluginIds);
          nextServerRev = snap.serverRev;
          pulledChanges = true;
        } else {
          const appliedDelta = await mergeChangesIntoLocalDb(
            changes,
            effectiveSelectedPluginIds,
          );
          nextServerRev = changes.serverRev;
          pulledChanges = appliedDelta || changes.serverRev !== effectiveConfig.serverRev;
        }
      }

      // 4. Persist updated sync metadata & return lean state (no bulk chats in RAM!)
      const nextSyncConfig = await localDb.saveSyncConfig({
        serverUrl: baseUrl || storedConfig.serverUrl,
        selectedPluginIds: effectiveSelectedPluginIds,
        stripVideoFrames: effectiveConfig.stripVideoFrames,
        serverRev: nextServerRev,
        lastSyncedAt: nowIso,
      });

      const [plugins, plans, stickies, pendingCount] = await Promise.all([
        localDb.listPluginsWithCards(),
        localDb.listPlans(),
        localDb.listStickies(),
        localDb.getLocalOutboxCount(),
      ]);

      return {
        plugins,
        plans,
        stickies,
        serverRev: nextServerRev,
        lastSyncedAt: nowIso,
        pendingCount,
        pushedCount,
        pulledChanges,
        selectedPluginIds: effectiveSelectedPluginIds,
        syncConfig: nextSyncConfig,
      };
    })();

    inFlightPeerSync = task.finally(() => {
      inFlightPeerSync = null;
    });

    return inFlightPeerSync;
  }

  /**
   * Removes a plugin's local copy on this device (freeing storage) and excludes it from
   * `syncConfig.selectedPluginIds` WITHOUT pushing any deletion tombstone to the PC server.
   */
  async pruneLocalPlugin(pluginId: string): Promise<PruneLocalPluginOutcome> {
    const [existingManifests, currentConfig] = await Promise.all([
      localDb.listPluginManifests(),
      getPeerSyncConfig(),
    ]);

    revokePluginBlobUrls(pluginId);
    const pruned = await localDb.pruneLocalPlugin(pluginId);

    const nextSelectedIds =
      currentConfig.selectedPluginIds === null
        ? existingManifests.map((m) => m.id).filter((id) => id !== pluginId)
        : currentConfig.selectedPluginIds.filter((id) => id !== pluginId);

    const syncConfig = await localDb.saveSyncConfig({
      selectedPluginIds: nextSelectedIds,
    });
    const pendingCount = await localDb.getLocalOutboxCount();
    notifyOutboxChanged();

    return {
      pruned,
      syncConfig,
      pendingCount,
    };
  }
}

export const peerSyncEngine = new PeerSyncEngine();

export function runPeerSync(
  config?: Partial<PeerSyncConfig> & {
    token?: string;
    allowSameOrigin?: boolean;
    forceFullSnapshot?: boolean;
  },
): Promise<PeerSyncResult> {
  return peerSyncEngine.runPeerSync(config);
}

export function pruneLocalPlugin(pluginId: string): Promise<PruneLocalPluginOutcome> {
  return peerSyncEngine.pruneLocalPlugin(pluginId);
}

/**
 * Pure helper preserved for backward compatibility with `lib/syncClient.ts` consumers.
 */
export function applyDeltaToState(
  current: SyncStoreStateView,
  changes: SyncChangesResponse,
): SyncStoreStateView {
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
    const isTrashed = Boolean(card.deletedAt && card.deletedAt.trim());
    const idx = owner.cards.findIndex((c) => c.id === card.id);
    if (isTrashed) {
      if (idx >= 0) owner.cards.splice(idx, 1);
      continue;
    }
    if (idx >= 0) {
      owner.cards[idx] = card;
    } else {
      owner.cards.push(card);
    }
    owner.cards.sort((a, b) => a.order - b.order);
  }

  const planMap = new Map<string, StudyPlanItem>(current.plans.map((p) => [p.id, p]));
  for (const plan of changes.plans ?? []) {
    planMap.set(plan.id, plan);
  }

  const stickyMap = new Map<string, StickyNote>(current.stickies.map((s) => [s.id, s]));
  for (const sticky of changes.stickies ?? []) {
    stickyMap.set(sticky.id, sticky);
  }

  const chatsByCard: Record<string, ChatMessage[]> = {
    ...current.chatsByCard,
    ...(changes.chatsByCard ?? {}),
  };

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
