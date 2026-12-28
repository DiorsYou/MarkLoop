import {
  applyDeltaToState,
  fetchPeerCatalog,
  getOrCreateClientId,
  getPeerSyncConfig,
  getRuntimeMode,
  getStoredServerBaseUrl,
  pruneLocalPlugin,
  runPeerSync,
  savePeerSyncConfig,
  type PruneLocalPluginOutcome,
  type SyncApplyResult,
  type SyncStoreStateView,
} from '../runtime';

export {
  applyDeltaToState,
  fetchPeerCatalog,
  getOrCreateClientId,
  getPeerSyncConfig,
  pruneLocalPlugin,
  runPeerSync,
  savePeerSyncConfig,
  type PruneLocalPluginOutcome,
  type SyncApplyResult,
  type SyncStoreStateView,
};

/**
 * Backward-compatible wrapper delegating cleanly to `PeerSyncEngine` in `runtime/syncEngine.ts`.
 * Keeps `chatsByCard` lazy (does not bulk-hydrate all chats into RAM).
 */
export async function runFullOrDeltaSync(
  getState: () => SyncStoreStateView,
): Promise<SyncApplyResult> {
  const initial = getState();
  const mode = getRuntimeMode();
  const storedConfig = await getPeerSyncConfig();
  const effectiveUrl =
    storedConfig.serverUrl || (mode === 'server' ? getStoredServerBaseUrl() : '');

  const res = await runPeerSync({
    serverUrl: effectiveUrl,
    serverRev: initial.serverRev > 0 ? initial.serverRev : storedConfig.serverRev,
    allowSameOrigin: mode === 'server',
  });

  return {
    plugins: res.plugins,
    plans: res.plans,
    stickies: res.stickies,
    chatsByCard: getState().chatsByCard,
    serverRev: res.serverRev,
    lastSyncedAt: res.lastSyncedAt,
    pendingCount: res.pendingCount,
    pushedCount: res.pushedCount,
    pulledChanges: res.pulledChanges,
  };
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
