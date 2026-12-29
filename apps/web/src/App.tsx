import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  HelpCircle,
  Keyboard,
  Languages,
  Layers,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Minimize2,
  Moon,
  Pause,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Timer,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { AccentToken, KnowledgePluginWithCards, StickyNote } from '@learning-os/shared';
import {
  AUTH_REQUIRED_EVENT,
  OUTBOX_CHANGED_EVENT,
  getStoredServerBaseUrl,
  reportDiagnosticError,
  setStoredRemoteToken,
  verifyRemoteToken,
} from './lib/api';
import {
  floatDesktopSticky,
  getFloatStickyLabel,
  isCapacitorNativeApp,
  isDesktopApp,
  onDesktopCloseBehaviorChanged,
  onDesktopCloseRequested,
  onDesktopContextAction,
  respondDesktopCloseRequest,
  subscribeDesktopPetEvent,
} from './lib/desktop';
import { setupAutoSync } from './lib/syncClient';
import { ambientAudio } from './lib/ambientAudio';
import {
  getMascotQuote,
  isValidMascotId,
  resolveActiveMascot,
} from './lib/mascots';
import { useOsI18n, type OsMessageKey } from './lib/i18n';
import { useIsDesktopViewport } from './lib/viewport';
import {
  BACK_PRIORITY,
  initMobileBackBridge,
  useBackHandler,
  useExitBackToast,
  useMobilePrefs,
} from './mobile';
import { useOSStore } from './store/useOSStore';
import { PluginIcon } from './components/icons/PluginIcons';
import { StudyMascotDock } from './components/fun/StudyMascotDock';
import { StudyStampsModal } from './components/fun/StudyStampsModal';
import { OSHome } from './components/home/OSHome';
import { StudyWorkbench } from './components/workbench/StudyWorkbench';
import { ForgePluginModal } from './components/modals/ForgePluginModal';
import { GlobalCommandPalette } from './components/modals/GlobalCommandPalette';
import { SettingsModal } from './components/modals/SettingsModal';
import { XRayDrawer } from './components/xray/XRayDrawer';

const SHORTCUT_ITEM_KEYS: Array<{ keysKey: OsMessageKey; descKey: OsMessageKey }> = [
  { keysKey: 'shortcuts.item1.keys', descKey: 'shortcuts.item1.desc' },
  { keysKey: 'shortcuts.item2.keys', descKey: 'shortcuts.item2.desc' },
  { keysKey: 'shortcuts.item3.keys', descKey: 'shortcuts.item3.desc' },
  { keysKey: 'shortcuts.item4.keys', descKey: 'shortcuts.item4.desc' },
  { keysKey: 'shortcuts.item5.keys', descKey: 'shortcuts.item5.desc' },
  { keysKey: 'shortcuts.item6.keys', descKey: 'shortcuts.item6.desc' },
];

function stickyFillClass(accent: AccentToken): string {
  switch (accent) {
    case 'cream':
      return 'fill-cream';
    case 'mint':
      return 'fill-mint';
    case 'sky':
      return 'fill-sky';
    case 'lilac':
      return 'fill-lilac';
    case 'coral':
      return 'fill-coral';
    case 'paper':
    default:
      return 'fill-paper';
  }
}

interface FloatingStickyCardProps {
  sticky: StickyNote;
  plugins: KnowledgePluginWithCards[];
  pluginShortName?: string;
  floatLabel: string;
  onUpdate: (id: string, patch: Partial<StickyNote>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onJump?: () => void;
}

function FloatingStickyCard({
  sticky,
  plugins,
  pluginShortName,
  floatLabel,
  onUpdate,
  onRemove,
  onJump,
}: FloatingStickyCardProps) {
  const { locale, t } = useOsI18n();
  const [title, setTitle] = useState(sticky.title);
  const [text, setText] = useState(sticky.text);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [draftPluginId, setDraftPluginId] = useState(sticky.pluginId ?? '');
  const [draftCardId, setDraftCardId] = useState(sticky.cardId ?? '');
  const [floated, setFloated] = useState(false);
  const floatFeedbackTimerRef = useRef<number | null>(null);
  const isPinned = Boolean(sticky.pinned);

  useEffect(() => {
    setTitle(sticky.title);
    setText(sticky.text);
  }, [sticky.id, sticky.title, sticky.text]);

  useEffect(() => {
    setDraftPluginId(sticky.pluginId ?? '');
    setDraftCardId(sticky.cardId ?? '');
  }, [sticky.pluginId, sticky.cardId, linkPickerOpen]);

  useEffect(() => {
    return () => {
      if (floatFeedbackTimerRef.current !== null) {
        window.clearTimeout(floatFeedbackTimerRef.current);
      }
    };
  }, []);

  const selectedPlugin = useMemo(
    () => plugins.find((p) => p.id === draftPluginId) ?? null,
    [plugins, draftPluginId],
  );

  const commit = () => {
    if (title !== sticky.title || text !== sticky.text) {
      void onUpdate(sticky.id, {
        title: title.trim() || t('sticky.defaultTitle'),
        text,
      });
    }
  };

  const handleFloat = async () => {
    commit();
    const storeState = useOSStore.getState();
    const activeMascot = storeState.mascotEnabled
      ? resolveActiveMascot(storeState.mascotId, storeState.customMascot, locale)
      : null;
    const ok = await floatDesktopSticky({
      id: sticky.id,
      title: title.trim() || sticky.title || t('sticky.defaultTitle'),
      text,
      accent: sticky.accent,
      locale,
      ...(activeMascot
        ? {
            mascot: {
              name: activeMascot.name,
              imageSrc: activeMascot.imageSrc,
              quote: getMascotQuote(storeState.mascotId, 'idle', locale),
            },
          }
        : {}),
    });
    if (ok) {
      setFloated(true);
      if (floatFeedbackTimerRef.current !== null) {
        window.clearTimeout(floatFeedbackTimerRef.current);
      }
      floatFeedbackTimerRef.current = window.setTimeout(() => {
        floatFeedbackTimerRef.current = null;
        setFloated(false);
      }, 2000);
    }
  };

  return (
    <div
      className={`rounded-xl border-2 border-[var(--ink)] p-2.5 shadow-[2px_2px_0_var(--shadow-ink)] space-y-1.5 overflow-hidden min-w-0 ${stickyFillClass(
        sticky.accent,
      )}`}
    >
      <div className="flex items-center gap-1 min-w-0">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          aria-label={t('sticky.titleAria')}
          placeholder={t('sticky.titlePlaceholder')}
          className="w-0 flex-1 min-w-0 bg-transparent text-xs font-black tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)]"
        />
        <button
          type="button"
          onClick={() => void onUpdate(sticky.id, { pinned: !isPinned })}
          title={isPinned ? t('sticky.unpinShortTitle') : t('sticky.pinShortTitle')}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] transition-colors ${
            isPinned
              ? 'bg-[var(--ink)] text-[var(--bg-surface)]'
              : 'bg-[var(--bg-surface)] text-[var(--ink)]'
          }`}
        >
          <Pin className="w-3 h-3 stroke-[2.5]" />
        </button>
        <button
          type="button"
          onClick={() => void handleFloat()}
          title={t('sticky.floatShortTitle')}
          aria-label={floatLabel}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] transition-colors ${
            floated
              ? 'fill-mint text-[var(--ink)]'
              : 'bg-[var(--bg-surface)] text-[var(--ink)] hover:bg-[var(--fill-sky)]'
          }`}
        >
          {floated ? (
            <Check className="w-3 h-3 stroke-[2.8]" />
          ) : (
            <PictureInPicture2 className="w-3 h-3 stroke-[2.5]" />
          )}
        </button>
        {isPinned ? (
          <span
            title={t('sticky.pinnedLocked')}
            className="inline-flex shrink-0 items-center justify-center p-0.5 text-[var(--ink-soft)]"
          >
            <Lock className="w-3 h-3" />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void onRemove(sticky.id)}
            title={t('sticky.deleteTitle')}
            className="shrink-0 p-0.5 text-[var(--ink-soft)] hover:text-[var(--em-red)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {linkPickerOpen ? (
        <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] p-2 space-y-1.5">
          <select
            value={draftPluginId}
            onChange={(e) => {
              setDraftPluginId(e.target.value);
              setDraftCardId('');
            }}
            aria-label={t('sticky.selectLibraryAria')}
            className="ink-input w-full px-1.5 py-1 text-[11px] font-extrabold"
          >
            <option value="">{t('sticky.selectLibraryPlaceholder')}</option>
            {plugins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {selectedPlugin && selectedPlugin.cards.length > 0 && (
            <select
              value={draftCardId}
              onChange={(e) => setDraftCardId(e.target.value)}
              aria-label={t('sticky.selectCardAria')}
              className="ink-input w-full px-1.5 py-1 text-[11px] font-extrabold"
            >
              <option value="">{t('sticky.libraryHome')}</option>
              {selectedPlugin.cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center justify-between">
            {sticky.pluginId ? (
              <button
                type="button"
                onClick={() => {
                  void onUpdate(sticky.id, { pluginId: '', cardId: '' });
                  setLinkPickerOpen(false);
                }}
                className="text-[10.5px] font-black text-[var(--em-red)] hover:underline"
              >
                {t('sticky.unlink')}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => {
                void onUpdate(sticky.id, {
                  pluginId: draftPluginId,
                  cardId: draftPluginId ? draftCardId : '',
                });
                setLinkPickerOpen(false);
              }}
              className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
            >
              {t('sticky.saveLink')}
            </button>
          </div>
        </div>
      ) : (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          rows={2}
          aria-label={t('sticky.contentAria')}
          placeholder={t('sticky.quickContentPlaceholder')}
          className="w-full resize-none bg-transparent text-[11.5px] font-semibold leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] ink-scroll"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5 min-w-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => void handleFloat()}
            className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-colors ${
              floated ? 'fill-mint' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-sky)]'
            }`}
            title={t('sticky.floatTitle')}
          >
            {floated ? (
              <>
                <Check className="w-3 h-3 stroke-[2.8]" />
                <span>{t('sticky.floatedFeedback')}</span>
              </>
            ) : (
              <>
                <PictureInPicture2 className="w-3 h-3" />
                <span>{floatLabel}</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setLinkPickerOpen((v) => !v)}
            className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-colors ${
              linkPickerOpen ? 'fill-sky' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
            }`}
          >
            <Link2 className="w-3 h-3" />
            <span>{sticky.pluginId ? t('sticky.editLink') : t('sticky.linkAction')}</span>
          </button>
        </div>

        {onJump && (
          <button
            type="button"
            onClick={onJump}
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-transform max-w-full min-w-0"
          >
            <span className="max-w-[96px] truncate">
              {pluginShortName ?? t('common.open')}
            </span>
            <ArrowUpRight className="w-3 h-3 shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
}

const XRayTopButton = React.memo(function XRayTopButton() {
  const traceCount = useOSStore((s) => s.traces.length);
  const xrayOpen = useOSStore((s) => s.xrayOpen);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  return (
    <button
      type="button"
      onClick={() => setXrayOpen(!xrayOpen)}
      className={`ink-btn px-2.5 py-1 text-xs ${xrayOpen ? 'fill-coral' : 'fill-sky'}`}
    >
      <Activity className="w-3.5 h-3.5" />
      <span>X-Ray</span>
      {traceCount > 0 && (
        <span className="rounded-full border border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 text-[10px] font-black leading-tight">
          {traceCount}
        </span>
      )}
    </button>
  );
});

const SyncStatusPill = React.memo(function SyncStatusPill() {
  const { t } = useOsI18n();
  const syncState = useOSStore((s) => s.syncState);
  const runtimeMode = useOSStore((s) => s.runtimeMode);
  const peerServerUrl = useOSStore((s) => s.peerSyncConfig.serverUrl);
  const syncNow = useOSStore((s) => s.syncNow);

  // In pure standalone mode without a paired PC server, stay quiet (zero nagging badges)
  if (runtimeMode === 'standalone' && !peerServerUrl.trim()) {
    return null;
  }

  const visible =
    syncState.status === 'offline' ||
    syncState.status === 'syncing' ||
    syncState.status === 'error' ||
    syncState.pendingCount > 0;

  if (!visible) return null;

  let label: string;
  let fillClass = 'fill-cream';
  if (syncState.status === 'syncing') {
    label = t('sync.statusSyncing');
    fillClass = 'fill-sky';
  } else if (syncState.status === 'offline') {
    label =
      syncState.pendingCount > 0
        ? t('sync.statusOfflinePending', { count: syncState.pendingCount })
        : t('sync.statusOffline');
    fillClass = 'fill-cream';
  } else if (syncState.status === 'error') {
    label = t('sync.statusError');
    fillClass = 'fill-coral';
  } else {
    label = t('sync.statusPending', { count: syncState.pendingCount });
    fillClass = 'fill-mint';
  }

  return (
    <button
      type="button"
      disabled={syncState.status === 'syncing'}
      onClick={() => void syncNow()}
      title={t('sync.clickToSyncTitle')}
      className={`ink-btn px-2 py-1 text-xs max-w-[128px] lg:max-w-none ${fillClass}`}
    >
      {syncState.status === 'syncing' ? (
        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
      ) : syncState.status === 'offline' ? (
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
      ) : syncState.status === 'error' ? (
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
      )}
      <span className="truncate">{label}</span>
    </button>
  );
});

const BatchJobsPill = React.memo(function BatchJobsPill() {
  const { t } = useOsI18n();
  const batchJobs = useOSStore((s) => s.batchJobs);
  const plugins = useOSStore((s) => s.plugins);
  const runtimeMode = useOSStore((s) => s.runtimeMode);
  const refreshBatchJobs = useOSStore((s) => s.refreshBatchJobs);
  const cancelBatchJob = useOSStore((s) => s.cancelBatchJob);
  const dismissFinishedBatchJobs = useOSStore((s) => s.dismissFinishedBatchJobs);
  const openPlugin = useOSStore((s) => s.openPlugin);

  const [open, setOpen] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const runningJobs = useMemo(
    () => batchJobs.filter((j) => j.status === 'running'),
    [batchJobs],
  );
  const hasRunning = runningJobs.length > 0;
  const hasFinished = batchJobs.length > runningJobs.length;
  const hasFailed = batchJobs.some((j) => j.status === 'failed');

  // Single safe initial fetch on connected server boot
  useEffect(() => {
    if (runtimeMode === 'standalone') return;
    if (isCapacitorNativeApp() && !getStoredServerBaseUrl()) return;
    void refreshBatchJobs();
  }, [refreshBatchJobs, runtimeMode]);

  // Poll every 2.5s strictly while at least one batch job is running (zero idle polling!)
  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void refreshBatchJobs();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasRunning, refreshBatchJobs]);

  useEffect(() => {
    if (batchJobs.length === 0 && open) {
      setOpen(false);
    }
  }, [batchJobs.length, open]);

  useBackHandler(BACK_PRIORITY.POPOVER, open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  if (batchJobs.length === 0) return null;

  const primaryRunning = runningJobs[0];
  const pillFill = hasRunning ? 'fill-cream' : hasFailed ? 'fill-coral' : 'fill-mint';

  const statusLabel = (status: string) => {
    switch (status) {
      case 'running':
        return t('batchJobs.statusRunning');
      case 'completed':
        return t('batchJobs.statusCompleted');
      case 'cancelled':
        return t('batchJobs.statusCancelled');
      case 'failed':
      default:
        return t('batchJobs.statusFailed');
    }
  };

  const statusFill = (status: string) => {
    switch (status) {
      case 'running':
        return 'fill-cream';
      case 'completed':
        return 'fill-mint';
      case 'cancelled':
        return 'bg-[var(--bg-muted)]';
      case 'failed':
      default:
        return 'fill-coral';
    }
  };

  const handleCancel = async (jobId: string) => {
    if (cancellingId) return;
    setCancellingId(jobId);
    try {
      await cancelBatchJob(jobId);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="batch-jobs-pill"
        onClick={() => setOpen((v) => !v)}
        title={t('batchJobs.pillTitle')}
        className={`ink-btn px-2 py-1 text-xs max-w-[116px] lg:max-w-none ${pillFill}`}
      >
        {hasRunning ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : hasFailed ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.6]" />
        )}
        <span className="truncate font-mono lg:font-sans">
          {primaryRunning
            ? t('batchJobs.pillRunning', {
                done: primaryRunning.completedItems,
                total: primaryRunning.totalItems,
              })
            : t('batchJobs.pillDone', { count: batchJobs.length })}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.aside
            key="batch-jobs-popover"
            data-no-ai-context="true"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="fixed top-[62px] right-3 z-50 w-[348px] max-w-[calc(100vw-24px)] ink-box overflow-hidden flex flex-col max-h-[72dvh]"
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <Layers className="w-4 h-4 stroke-[2.4] shrink-0" />
                <span className="text-xs font-black truncate">
                  {t('batchJobs.popoverTitle')}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {hasFinished && (
                  <button
                    type="button"
                    data-testid="batch-jobs-clear"
                    onClick={dismissFinishedBatchJobs}
                    className="ink-btn bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                  >
                    {t('batchJobs.clearFinished')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t('common.close')}
                  className="ink-btn p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll p-2.5 space-y-2 bg-[var(--bg-paper)]">
              {batchJobs.map((job) => {
                const safeTotal = Math.max(1, job.totalItems);
                const pct = Math.min(100, Math.round((job.completedItems / safeTotal) * 100));
                const ownerPlugin = plugins.find((p) => p.id === job.pluginId);
                return (
                  <div
                    key={job.id}
                    className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2.5 space-y-1.5 shadow-[2px_2px_0_var(--shadow-ink)] min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-black leading-snug break-words">
                          {job.title}
                        </p>
                        {ownerPlugin && (
                          <p className="text-[10.5px] font-bold text-[var(--ink-muted)] truncate">
                            {ownerPlugin.name}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black ${statusFill(
                          job.status,
                        )}`}
                      >
                        {statusLabel(job.status)}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-1">
                      <div className="h-2.5 w-full overflow-hidden rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)]">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full transition-colors ${
                            job.status === 'failed'
                              ? 'bg-[#FFA896]'
                              : job.status === 'completed'
                                ? 'bg-[#6EE7B7]'
                                : 'bg-[#7CC4FA]'
                          }`}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-bold text-[var(--ink-soft)]">
                        <span className="font-mono">
                          {job.completedItems} / {job.totalItems} ({pct}%)
                        </span>
                        <span>
                          {t('batchJobs.createdCards', { count: job.createdCardIds.length })}
                        </span>
                      </div>
                    </div>

                    {job.status === 'running' && job.currentItem && (
                      <p className="text-[11px] font-bold text-[var(--ink-soft)] truncate">
                        {t('batchJobs.currentItem', { item: job.currentItem })}
                      </p>
                    )}

                    {job.error && (
                      <p className="rounded-lg border border-[var(--ink)] fill-coral px-2 py-1 text-[11px] font-bold break-words">
                        {job.error}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                      {job.pluginId && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            void openPlugin(
                              job.pluginId,
                              job.createdCardIds[job.createdCardIds.length - 1],
                            );
                          }}
                          className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
                        >
                          <span>{t('common.open')}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                      {job.status === 'running' && (
                        <button
                          type="button"
                          data-testid="batch-job-cancel"
                          disabled={cancellingId === job.id}
                          onClick={() => void handleCancel(job.id)}
                          className="ink-btn fill-coral px-2 py-0.5 text-[11px]"
                        >
                          {cancellingId === job.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <X className="w-3 h-3" />
                          )}
                          <span>{t('batchJobs.cancelBtn')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
});

function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const FocusTimerPill = React.memo(function FocusTimerPill() {
  const { t } = useOsI18n();
  const focusTimer = useOSStore((s) => s.focusTimer);
  const ambientMode = useOSStore((s) => s.ambientMode);
  const toggleFocusTimerRunning = useOSStore((s) => s.toggleFocusTimerRunning);
  const tickFocusTimer = useOSStore((s) => s.tickFocusTimer);
  const stopFocusTimer = useOSStore((s) => s.stopFocusTimer);

  const isRunning = Boolean(focusTimer?.running && focusTimer.remainingSec > 0);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      tickFocusTimer();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, tickFocusTimer]);

  if (!focusTimer) return null;

  const isDone = focusTimer.remainingSec <= 0;

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-[10px] border-2 border-[var(--ink)] px-2 py-0.5 text-xs font-black shadow-[2px_2px_0_var(--shadow-ink)] ${
        isDone ? 'fill-mint' : focusTimer.running ? 'fill-cream' : 'bg-[var(--bg-muted)]'
      }`}
      title={`${focusTimer.label} (${
        isDone ? t('timer.done') : focusTimer.running ? t('timer.running') : t('timer.paused')
      })`}
    >
      {isDone ? (
        <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
      ) : (
        <Timer className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
      )}
      {ambientMode !== 'off' && (
        <span
          title={t('fun.ambient.playingIndicator')}
          className="h-2 w-2 rounded-full border border-[var(--ink)] bg-[#38BDF8] animate-pulse shrink-0"
        />
      )}
      <span className="hidden lg:inline max-w-[84px] truncate">{focusTimer.label}</span>
      <span className="font-mono tabular-nums text-[11.5px]">
        {isDone ? t('timer.done') : formatTimerClock(focusTimer.remainingSec)}
      </span>
      <button
        type="button"
        onClick={toggleFocusTimerRunning}
        aria-label={
          isDone
            ? t('timer.restartAria')
            : focusTimer.running
              ? t('timer.pauseAria')
              : t('timer.resumeAria')
        }
        title={
          isDone
            ? t('timer.restart')
            : focusTimer.running
              ? t('timer.pause')
              : t('timer.resume')
        }
        className="inline-flex h-5 w-5 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] hover:bg-[var(--fill-sky)] transition-colors"
      >
        {focusTimer.running && !isDone ? (
          <Pause className="w-3 h-3" />
        ) : (
          <Play className="w-3 h-3" />
        )}
      </button>
      <button
        type="button"
        onClick={stopFocusTimer}
        aria-label={t('timer.dismissAria')}
        title={t('timer.dismiss')}
        className="inline-flex h-5 w-5 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] hover:bg-[var(--fill-coral)] transition-colors"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
});

function sanitizeDiagnosticText(raw: string): string {
  return raw
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(
      /(api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*['"]?[^\s'",;]+/gi,
      '$1=[REDACTED]',
    );
}

export function App() {
  const { locale, setLocale, isEn, t } = useOsI18n();
  const bootstrap = useOSStore((s) => s.bootstrap);
  const loading = useOSStore((s) => s.loading);
  const error = useOSStore((s) => s.error);
  const clearError = useOSStore((s) => s.clearError);
  const level = useOSStore((s) => s.level);
  const theme = useOSStore((s) => s.theme);
  const runtimeMode = useOSStore((s) => s.runtimeMode);
  const plugins = useOSStore((s) => s.plugins);
  const stickies = useOSStore((s) => s.stickies);
  const activePluginId = useOSStore((s) => s.activePluginId);
  const activeCardId = useOSStore((s) => s.activeCardId);
  const compareCardId = useOSStore((s) => s.compareCardId);
  const settings = useOSStore((s) => s.settings);
  const settingsOpen = useOSStore((s) => s.settingsOpen);
  const forgeOpen = useOSStore((s) => s.forgeOpen);
  const xrayOpen = useOSStore((s) => s.xrayOpen);
  const stampsOpen = useOSStore((s) => s.stampsOpen);

  const goHome = useOSStore((s) => s.goHome);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const setCompareCard = useOSStore((s) => s.setCompareCard);
  const addSticky = useOSStore((s) => s.addSticky);
  const updateSticky = useOSStore((s) => s.updateSticky);
  const removeSticky = useOSStore((s) => s.removeSticky);
  const toggleTheme = useOSStore((s) => s.toggleTheme);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);
  const syncCloseBehaviorFromDesktop = useOSStore((s) => s.syncCloseBehaviorFromDesktop);
  const ambientMode = useOSStore((s) => s.ambientMode);
  const ambientVolume = useOSStore((s) => s.ambientVolume);
  const mascotEnabled = useOSStore((s) => s.mascotEnabled);
  const mascotId = useOSStore((s) => s.mascotId);
  const customMascot = useOSStore((s) => s.customMascot);
  const mascotMood = useOSStore((s) => s.mascotMood);
  const recentUnlockedStampId = useOSStore((s) => s.recentUnlockedStampId);
  const focusTimer = useOSStore((s) => s.focusTimer);
  const desktopPetOpen = useOSStore((s) => s.desktopPetOpen);
  const launchDesktopPet = useOSStore((s) => s.launchDesktopPet);
  const dismissDesktopPet = useOSStore((s) => s.dismissDesktopPet);
  const syncDesktopPet = useOSStore((s) => s.syncDesktopPet);
  const setDesktopPetOpenState = useOSStore((s) => s.setDesktopPetOpenState);
  const setMascotId = useOSStore((s) => s.setMascotId);
  const setStampsOpen = useOSStore((s) => s.setStampsOpen);

  const desktopPetBootedRef = useRef(false);
  const lastPetMoodSeqRef = useRef(0);
  const lastPetStampRef = useRef<string | null>(null);

  const [stickyPopoverOpen, setStickyPopoverOpen] = useState(false);
  const [stickyFilter, setStickyFilter] = useState<'pinned' | 'all'>('pinned');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [authGateOpen, setAuthGateOpen] = useState(false);
  const [authGateMessage, setAuthGateMessage] = useState('');
  const [authTokenInput, setAuthTokenInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeRemember, setCloseRemember] = useState(false);
  const [closeSubmitting, setCloseSubmitting] = useState(false);

  const isDesktopViewport = useIsDesktopViewport(1024);
  const exitBackToastVisible = useExitBackToast();
  useMobilePrefs();

  useEffect(() => initMobileBackBridge(), []);

  // Unified LIFO hardware/gesture back handlers (POPOVER > MODAL > SUBMODE > LEVEL > HOME_TAB)
  useBackHandler(BACK_PRIORITY.POPOVER, shortcutsOpen, () =>
    setShortcutsOpen(false),
  );
  useBackHandler(BACK_PRIORITY.POPOVER, stickyPopoverOpen, () =>
    setStickyPopoverOpen(false),
  );
  useBackHandler(BACK_PRIORITY.MODAL, authGateOpen, () => true);
  useBackHandler(BACK_PRIORITY.MODAL, commandPaletteOpen, () =>
    setCommandPaletteOpen(false),
  );
  useBackHandler(BACK_PRIORITY.MODAL, settingsOpen, () =>
    setSettingsOpen(false),
  );
  useBackHandler(BACK_PRIORITY.MODAL, forgeOpen, () => setForgeOpen(false));
  useBackHandler(BACK_PRIORITY.MODAL, xrayOpen, () => setXrayOpen(false));
  useBackHandler(BACK_PRIORITY.MODAL, stampsOpen, () => setStampsOpen(false));
  useBackHandler(BACK_PRIORITY.LEVEL, level === 'plugin', () => goHome());

  const handleDesktopCloseDecision = useCallback(
    async (action: 'tray' | 'quit' | 'cancel') => {
      if (closeSubmitting) return;
      setCloseSubmitting(true);
      const shouldRemember = action !== 'cancel' && closeRemember;
      setCloseModalOpen(false);
      if (shouldRemember) {
        syncCloseBehaviorFromDesktop(action);
      }
      try {
        await respondDesktopCloseRequest({
          action,
          remember: shouldRemember,
        });
      } finally {
        setCloseSubmitting(false);
      }
    },
    [closeRemember, closeSubmitting, syncCloseBehaviorFromDesktop],
  );

  useEffect(() => {
    if (!isDesktopApp()) return;
    const unsubRequest = onDesktopCloseRequested(() => {
      setCloseRemember(false);
      setCloseSubmitting(false);
      setCloseModalOpen(true);
    });
    const unsubChanged = onDesktopCloseBehaviorChanged((behavior) => {
      syncCloseBehaviorFromDesktop(behavior);
    });
    return () => {
      unsubRequest();
      unsubChanged();
    };
  }, [syncCloseBehaviorFromDesktop]);

  useEffect(() => {
    if (!isDesktopApp()) return;
    return onDesktopContextAction((payload) => {
      const trimmed = payload.text.trim();
      if (!trimmed) return;
      const state = useOSStore.getState();
      if (payload.action === 'ask-ai') {
        const quoted = trimmed
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join('\n');
        const draft = `${quoted}\n\n${t('contextMenu.askAiFollowup')}`;
        if (state.level === 'plugin') {
          state.setPendingAgentDraft(draft);
        } else {
          window.dispatchEvent(
            new CustomEvent('markloop:os-draft', { detail: { text: draft } }),
          );
        }
        return;
      }
      if (payload.action === 'pin-sticky') {
        const firstLine =
          trimmed
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean) ?? '';
        const title =
          firstLine.length > 24
            ? `${firstLine.slice(0, 24)}…`
            : firstLine || t('contextMenu.stickyFallbackTitle');
        void state.addSticky(
          title,
          trimmed,
          'cream',
          state.activePluginId ?? undefined,
          state.activeCardId ?? undefined,
        );
      }
    });
  }, [t]);

  useEffect(() => {
    if (!closeModalOpen) return;
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopPropagation();
        void handleDesktopCloseDecision('cancel');
      }
    };
    window.addEventListener('keydown', onCaptureKeyDown, true);
    return () => window.removeEventListener('keydown', onCaptureKeyDown, true);
  }, [closeModalOpen, handleDesktopCloseDecision]);

  useEffect(() => {
    const onAuthRequired = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      setAuthGateMessage(detail?.message || '');
      setAuthGateOpen(true);
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, []);

  const handleUnlockRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = authTokenInput.trim();
    if (!cleaned || authSubmitting) return;
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const res = await verifyRemoteToken(cleaned);
      if (!res.ok) {
        setAuthError(res.error || t('remoteAuth.invalidPassword'));
        return;
      }
      setStoredRemoteToken(cleaned);
      setAuthTokenInput('');
      setAuthGateOpen(false);
      clearError();
      await bootstrap();
    } finally {
      setAuthSubmitting(false);
    }
  };

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Sync offline procedural ambient audio with user's selected mode & volume
  useEffect(() => {
    ambientAudio.setState(ambientMode, ambientVolume);
  }, [ambientMode, ambientVolume]);

  useEffect(() => {
    return () => {
      ambientAudio.dispose();
    };
  }, []);

  // Auto-launch frameless Windows Desktop Pet once on Electron desktop boot when enabled
  useEffect(() => {
    if (!isDesktopApp() || desktopPetBootedRef.current) return;
    desktopPetBootedRef.current = true;
    const cur = useOSStore.getState();
    if (cur.mascotEnabled && cur.desktopPetOpen) {
      void launchDesktopPet();
    }
  }, [launchDesktopPet]);

  // Subscribe to native Desktop Pet events (close, switch companion, open stamps)
  useEffect(() => {
    if (!isDesktopApp()) return;
    return subscribeDesktopPetEvent((ev) => {
      if (ev.type === 'closed') {
        setDesktopPetOpenState(false);
        return;
      }
      if (ev.type === 'switch_mascot' && ev.mascotId && isValidMascotId(ev.mascotId)) {
        setMascotId(ev.mascotId);
        return;
      }
      if (ev.type === 'open_stamps') {
        setStampsOpen(true);
        return;
      }
      if (ev.type === 'open_settings') {
        setSettingsOpen(true, 'api');
      }
    });
  }, [setDesktopPetOpenState, setMascotId, setSettingsOpen, setStampsOpen]);

  // Live-sync active mascot, AI enabled flag, active study context, locale, mood bubble, and focus timer clock to Desktop Pet
  const focusTimerRemaining = focusTimer ? focusTimer.remainingSec : null;
  const petAiEnabled = Boolean(settings?.petAi?.enabled);
  useEffect(() => {
    if (!isDesktopApp()) return;
    if (!mascotEnabled && desktopPetOpen) {
      void dismissDesktopPet();
      return;
    }
    if (!mascotEnabled || !desktopPetOpen) return;

    const moodChanged =
      mascotMood.seq > 0 && mascotMood.seq !== lastPetMoodSeqRef.current;
    const stampChanged =
      Boolean(recentUnlockedStampId) &&
      recentUnlockedStampId !== lastPetStampRef.current;

    if (moodChanged) {
      lastPetMoodSeqRef.current = mascotMood.seq;
    }
    if (stampChanged) {
      lastPetStampRef.current = recentUnlockedStampId;
    }

    void syncDesktopPet(moodChanged || stampChanged);
  }, [
    mascotEnabled,
    desktopPetOpen,
    mascotId,
    customMascot,
    locale,
    mascotMood,
    recentUnlockedStampId,
    focusTimerRemaining,
    petAiEnabled,
    level,
    activePluginId,
    activeCardId,
    dismissDesktopPet,
    syncDesktopPet,
  ]);

  // Auto-sync on reconnect, tab resume, and periodic pull for paired mobile/tablet/web clients
  useEffect(() => {
    const unsubAuto = setupAutoSync(() => {
      const state = useOSStore.getState();
      if (state.runtimeMode === 'standalone' && !state.peerSyncConfig.serverUrl.trim()) {
        return;
      }
      if (
        state.runtimeMode === 'server' &&
        isCapacitorNativeApp() &&
        !getStoredServerBaseUrl()
      ) {
        return;
      }
      void state.syncNow();
    }, isDesktopApp());
    const onOutboxChanged = () => {
      void useOSStore.getState().refreshOutboxCount();
    };
    window.addEventListener(OUTBOX_CHANGED_EVENT, onOutboxChanged);
    return () => {
      unsubAuto();
      window.removeEventListener(OUTBOX_CHANGED_EVENT, onOutboxChanged);
    };
  }, []);

  // Lightweight sanitized frontend runtime error collector (deduplicated & rate-limited)
  useEffect(() => {
    const recentByKey = new Map<string, number>();
    const sentTimestamps: number[] = [];
    let reporting = false;

    const sendError = (rawMessage: string, rawStack?: string) => {
      if (reporting) return;
      const cleanedMsg = sanitizeDiagnosticText(rawMessage.trim()).slice(0, 500);
      if (!cleanedMsg || cleanedMsg.includes('/api/diagnostics/error')) return;

      const now = Date.now();
      while (sentTimestamps.length > 0 && now - sentTimestamps[0] > 60_000) {
        sentTimestamps.shift();
      }
      if (sentTimestamps.length >= 10) return;

      const dedupeKey = cleanedMsg.slice(0, 160);
      const lastSent = recentByKey.get(dedupeKey);
      if (lastSent && now - lastSent < 15_000) return;

      recentByKey.set(dedupeKey, now);
      if (recentByKey.size > 40) {
        const oldestKey = recentByKey.keys().next().value;
        if (oldestKey) recentByKey.delete(oldestKey);
      }
      sentTimestamps.push(now);

      const cleanedStack = rawStack
        ? sanitizeDiagnosticText(rawStack).slice(0, 1500)
        : undefined;

      reporting = true;
      void reportDiagnosticError({
        source: 'frontend',
        message: cleanedMsg,
        stack: cleanedStack,
      }).finally(() => {
        reporting = false;
      });
    };

    const onWindowError = (event: ErrorEvent) => {
      const msg =
        event.message ||
        (event.error instanceof Error ? event.error.message : '') ||
        'Unhandled window error';
      const stack =
        event.error instanceof Error
          ? event.error.stack
          : event.filename
            ? `${event.filename}:${event.lineno}:${event.colno}`
            : undefined;
      sendError(msg, stack);
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      const stack = reason instanceof Error ? reason.stack : undefined;
      sendError(msg, stack);
    };

    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    if (level === 'home') {
      setStickyPopoverOpen(false);
    }
  }, [level]);

  // Global keyboard shortcuts: Ctrl/Cmd+K for Command Palette, Shift+? for Shortcuts Guide
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setCommandPaletteOpen((v) => !v);
        return;
      }

      if (e.key === 'Escape' && shortcutsOpen) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }

      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const active = document.activeElement as HTMLElement | null;
        const tag = active?.tagName?.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          Boolean(active?.isContentEditable);
        if (!isEditable) {
          e.preventDefault();
          setCommandPaletteOpen(false);
          setShortcutsOpen((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsOpen]);

  const floatLabel = getFloatStickyLabel(locale);
  const pluginMap = useMemo(
    () => new Map(plugins.map((p) => [p.id, p])),
    [plugins],
  );
  const activePlugin = plugins.find((p) => p.id === activePluginId) ?? null;
  const activeCard = activePlugin?.cards.find((c) => c.id === activeCardId) ?? null;
  const compareCard =
    activePlugin && compareCardId
      ? (activePlugin.cards.find((c) => c.id === compareCardId) ?? null)
      : null;
  const hasLiveApi = Boolean(
    settings?.primary?.hasApiKey || settings?.primary?.provider === 'ollama',
  );

  const handleMobileHomeBrandClick = () => {
    setStickyPopoverOpen(false);
    setShortcutsOpen(false);
    goHome();
    window.dispatchEvent(new CustomEvent('markloop:home-scroll-top'));
  };

  const sortedStickies = useMemo(
    () =>
      [...stickies].sort((a, b) => {
        const ap = a.pinned ? 1 : 0;
        const bp = b.pinned ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return Date.parse(b.updatedAt || b.createdAt || '') - Date.parse(a.updatedAt || a.createdAt || '');
      }),
    [stickies],
  );
  const pinnedStickies = useMemo(
    () => sortedStickies.filter((s) => Boolean(s.pinned)),
    [sortedStickies],
  );
  const displayedStickies = stickyFilter === 'pinned' ? pinnedStickies : sortedStickies;

  const handleQuickAddWorkbenchSticky = () => {
    const accents: AccentToken[] = ['cream', 'mint', 'sky', 'coral', 'lilac'];
    const nextAccent = accents[stickies.length % accents.length];
    void addSticky(
      activeCard
        ? t('sticky.cardQuickTitle', { cardTitle: activeCard.title.slice(0, 12) })
        : t('sticky.quickTitle'),
      '',
      nextAccent,
      activePluginId ?? undefined,
      activeCardId ?? undefined,
    );
    setStickyFilter('all');
  };

  return (
    <div className="sketch-paper min-h-dvh h-dvh w-full max-w-full overflow-hidden overflow-x-hidden flex flex-col pt-[max(0.375rem,env(safe-area-inset-top))] px-1.5 pb-1.5 sm:px-2.5 sm:pb-2.5 lg:p-3 gap-1.5 lg:gap-2.5">
      {/* Compact Full-Bleed Top Comic Ink Bar */}
      {isDesktopViewport ? (
      <header className="ink-box shrink-0 px-2 py-1.5 lg:px-2.5 flex items-center justify-between gap-1.5 lg:gap-2 relative z-30 min-w-0">
        {/* Left: Home Logo + Breadcrumb */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={goHome}
            className="flex items-center gap-1.5 lg:gap-2 rounded-xl pr-1.5 lg:pr-2 py-0.5 hover:bg-[var(--fill-cream)] transition-colors shrink-0"
            title={t('nav.backHomeTitle')}
          >
            <PluginIcon kind="book" className="w-7 h-7 lg:w-8 lg:h-8 shrink-0" />
            <div className="text-left leading-none">
              <span className="block text-[14px] lg:text-[15px] font-black tracking-tight">
                {t('brand.name')}
              </span>
              <span className="hidden lg:block text-[10px] font-extrabold text-[var(--ink-muted)] mt-0.5 tracking-wide">
                {t('brand.subtitle')}
              </span>
            </div>
          </button>

          {level === 'plugin' && activePlugin && (
            <nav
              aria-label={t('nav.currentPathAria')}
              className="hidden lg:flex items-center gap-1 min-w-0 text-xs font-black"
            >
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
              <button
                type="button"
                onClick={goHome}
                className="text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
              >
                {t('nav.libraries')}
              </button>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
              <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-cream px-2 py-0.5 truncate max-w-[200px]">
                <PluginIcon kind={activePlugin.icon} className="w-4 h-4 shrink-0" />
                <span className="truncate">{activePlugin.name}</span>
              </span>
              {activeCard && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
                  <span className="truncate max-w-[190px] text-[var(--ink-soft)]">
                    {activeCard.title}
                  </span>
                </>
              )}
            </nav>
          )}
        </div>

        {/* Right: Quick OS Action Buttons (compact 3-pill mobile header; full toolbar on lg+) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <BatchJobsPill />
          <SyncStatusPill />

          <button
            type="button"
            onClick={() => {
              setShortcutsOpen(false);
              setCommandPaletteOpen(true);
            }}
            title={t('nav.searchAiTitle')}
            aria-label={t('nav.searchAi')}
            className="ink-btn bg-[var(--bg-surface)] px-2 py-1.5 lg:px-2.5 lg:py-1 text-xs"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t('nav.searchAi')}</span>
            <kbd className="hidden lg:inline-flex items-center rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1 py-0 text-[10px] font-black text-[var(--ink-soft)] leading-tight">
              Ctrl+K
            </kbd>
          </button>

          <div className="hidden lg:flex items-center gap-1.5">
            {level === 'plugin' && (
              <button
                type="button"
                onClick={() => setStickyPopoverOpen((v) => !v)}
                className={`ink-btn px-2.5 py-1 text-xs ${
                  stickyPopoverOpen ? 'fill-coral' : pinnedStickies.length > 0 ? 'fill-cream' : ''
                }`}
                title={t('nav.pinnedNotesTitle')}
              >
                <Pin className="w-3.5 h-3.5" />
                <span>{t('nav.pinnedNotes', { count: pinnedStickies.length })}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setForgeOpen(true)}
              title={t('nav.newLibraryTitle')}
              className="ink-btn fill-cream px-2.5 py-1 text-xs"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('nav.newLibrary')}</span>
            </button>

            <FocusTimerPill />

            <XRayTopButton />

            <button
              type="button"
              onClick={() => void setLocale(isEn ? 'zh-CN' : 'en')}
              className="ink-btn px-2 py-1 text-xs"
              title={t('nav.switchLangTitle')}
              aria-label={t('nav.switchLangTitle')}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{t('nav.switchLangLabel')}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleTheme()}
              className="ink-btn px-2.5 py-1 text-xs"
              title={theme === 'sketch-light' ? t('nav.toDarkTitle') : t('nav.toLightTitle')}
            >
              {theme === 'sketch-light' ? (
                <>
                  <Moon className="w-3.5 h-3.5" />
                  <span>{t('nav.themeDark')}</span>
                </>
              ) : (
                <>
                  <Sun className="w-3.5 h-3.5" />
                  <span>{t('nav.themeLight')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setCommandPaletteOpen(false);
                setShortcutsOpen((v) => !v);
              }}
              aria-label={t('nav.shortcutsAria')}
              title={t('nav.shortcutsTitle')}
              className={`ink-btn px-2 py-1 text-xs ${shortcutsOpen ? 'fill-cream' : ''}`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'api')}
            className="ink-btn fill-mint px-2.5 py-1.5 lg:py-1 text-xs"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {runtimeMode === 'standalone'
                ? t('nav.settingsStandaloneFull')
                : t('nav.settingsFull')}
            </span>
            <span className="lg:hidden">{t('nav.settingsShort')}</span>
            <span
              className={`h-2 w-2 rounded-full border border-[var(--ink)] ${
                hasLiveApi ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>
      </header>
      ) : level === 'plugin' && activePlugin ? (
      /* Mobile Single-Layer 48px Context AppBar (eliminates double header inside Workbench) */
      <header
        data-testid="mobile-plugin-appbar"
        className="ink-box shrink-0 min-h-[48px] px-1.5 py-0.5 flex items-center justify-between gap-1.5 relative z-30 min-w-0"
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={goHome}
            aria-label={t('mobile.nav.backHome')}
            title={t('mobile.nav.backHome')}
            className="ink-btn fill-paper min-h-[44px] min-w-[44px] p-0 shrink-0 cursor-pointer touch-manipulation"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <PluginIcon kind={activePlugin.icon} className="w-6 h-6 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-xs font-black truncate">{activePlugin.name}</div>
            {activeCard && (
              <div className="text-[10.5px] font-bold text-[var(--ink-soft)] truncate">
                {activeCard.title}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {compareCard && (
            <button
              type="button"
              onClick={() => setCompareCard(null)}
              title={compareCard.title}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-lilac text-[10px] font-black max-w-[84px] sm:max-w-[128px] shrink-0 touch-manipulation cursor-pointer"
            >
              <Link2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{compareCard.title}</span>
              <X className="w-2.5 h-2.5 shrink-0" />
            </button>
          )}
          <BatchJobsPill />
          <SyncStatusPill />
          <button
            type="button"
            onClick={() => {
              setShortcutsOpen(false);
              setCommandPaletteOpen(true);
            }}
            title={t('nav.searchAiTitle')}
            aria-label={t('nav.searchAi')}
            className="ink-btn bg-[var(--bg-surface)] min-h-[40px] min-w-[40px] p-0 shrink-0 touch-manipulation"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'api')}
            title={t('nav.settingsFull')}
            aria-label={t('nav.settingsShort')}
            className="ink-btn fill-mint min-h-[40px] px-2 text-xs shrink-0 touch-manipulation"
          >
            <Settings className="w-4 h-4" />
            <span
              className={`h-2 w-2 rounded-full border border-[var(--ink)] ${
                hasLiveApi ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>
      </header>
      ) : (
      /* Mobile Home Header (44px+ Brand Touch Target that resets tab to Libraries & scrolls to top) */
      <header
        data-testid="mobile-home-header"
        className="ink-box shrink-0 px-2 py-1 flex items-center justify-between gap-1.5 relative z-30 min-w-0"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={handleMobileHomeBrandClick}
            className="flex items-center gap-1.5 rounded-xl pr-2 pl-0.5 min-h-[44px] hover:bg-[var(--fill-cream)] active:scale-[0.98] transition-colors shrink-0 touch-manipulation cursor-pointer"
            title={t('nav.backHomeTitle')}
          >
            <PluginIcon kind="book" className="w-7 h-7 shrink-0" />
            <span className="block text-[14px] font-black tracking-tight">
              {t('brand.name')}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <BatchJobsPill />
          <SyncStatusPill />
          <button
            type="button"
            onClick={() => {
              setShortcutsOpen(false);
              setCommandPaletteOpen(true);
            }}
            title={t('nav.searchAiTitle')}
            aria-label={t('nav.searchAi')}
            className="ink-btn bg-[var(--bg-surface)] min-h-[40px] min-w-[40px] p-0 text-xs touch-manipulation"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'api')}
            className="ink-btn fill-mint min-h-[40px] px-2.5 text-xs touch-manipulation"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{t('nav.settingsShort')}</span>
            <span
              className={`h-2 w-2 rounded-full border border-[var(--ink)] ${
                hasLiveApi ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>
      </header>
      )}

      {/* Non-blocking Shortcuts & Usage Guide Popover (?) */}
      <AnimatePresence>
        {shortcutsOpen && (
          <motion.aside
            key="shortcuts-guide-popover"
            data-no-ai-context="true"
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="fixed top-[62px] right-3 z-40 w-[368px] max-w-[calc(100vw-24px)] ink-box overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2">
              <div className="flex items-center gap-1.5">
                <Keyboard className="w-4 h-4 stroke-[2.5]" />
                <span className="text-xs font-black">{t('shortcuts.title')}</span>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label={t('shortcuts.closeAria')}
                className="ink-btn p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-3 space-y-2 bg-[var(--bg-surface)]">
              {SHORTCUT_ITEM_KEYS.map((item) => (
                <div
                  key={item.keysKey}
                  className="flex items-start justify-between gap-2.5 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-paper)] px-2.5 py-1.5"
                >
                  <kbd className="shrink-0 rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[11px] font-black leading-tight whitespace-nowrap">
                    {t(item.keysKey)}
                  </kbd>
                  <span className="text-[11.5px] font-bold leading-snug text-right text-[var(--ink)]">
                    {t(item.descKey)}
                  </span>
                </div>
              ))}
              <p className="pt-0.5 text-[10.5px] font-bold text-[var(--ink-muted)] text-center">
                {t('shortcuts.footerPrefix')}
                <kbd className="rounded border border-[var(--ink)] px-1">?</kbd>
                {t('shortcuts.footerSuffix')}
              </p>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Level 2: Non-blocking Floating Pinned Stickies Popover inside Study Workbench */}
      <AnimatePresence>
        {level === 'plugin' && stickyPopoverOpen && (
          <motion.aside
            key="workbench-sticky-popover"
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 430, damping: 32 }}
            className="fixed top-[62px] right-3 z-40 w-[348px] max-w-[calc(100vw-24px)] max-h-[76dvh] ink-box flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2">
              <div className="flex items-center gap-1.5">
                <Pin className="w-4 h-4 stroke-[2.5]" />
                <span className="text-xs font-black">{t('sticky.popoverTitle')}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleQuickAddWorkbenchSticky}
                  className="ink-btn fill-cream px-2 py-0.5 text-[11px]"
                  title={t('sticky.newNoteTitle')}
                >
                  <Plus className="w-3 h-3" />
                  <span>{t('sticky.newNoteBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStickyPopoverOpen(false)}
                  aria-label={t('sticky.closePopoverAria')}
                  className="ink-btn p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Pinned vs All Switcher */}
            <div className="flex items-center gap-1.5 px-3 pt-2 pb-1.5 border-b border-dashed border-[var(--ink-muted)]">
              <button
                type="button"
                onClick={() => setStickyFilter('pinned')}
                className={`rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-colors ${
                  stickyFilter === 'pinned' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
                }`}
              >
                {t('sticky.filterPinned', { count: pinnedStickies.length })}
              </button>
              <button
                type="button"
                onClick={() => setStickyFilter('all')}
                className={`rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-colors ${
                  stickyFilter === 'all' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                }`}
              >
                {t('sticky.filterAll', { count: sortedStickies.length })}
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll p-2.5 space-y-2">
              {displayedStickies.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-4 text-center space-y-1.5">
                  <p className="text-xs font-black">
                    {stickyFilter === 'pinned'
                      ? t('sticky.emptyPinned')
                      : t('sticky.emptyAll')}
                  </p>
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                    {stickyFilter === 'pinned'
                      ? t('sticky.emptyPinnedHint')
                      : t('sticky.emptyAllHint')}
                  </p>
                </div>
              ) : (
                displayedStickies.map((sticky) => {
                  const linked = sticky.pluginId ? pluginMap.get(sticky.pluginId) : undefined;
                  return (
                    <FloatingStickyCard
                      key={sticky.id}
                      sticky={sticky}
                      plugins={plugins}
                      pluginShortName={linked?.shortName}
                      floatLabel={floatLabel}
                      onUpdate={updateSticky}
                      onRemove={removeSticky}
                      onJump={
                        sticky.pluginId
                          ? () => {
                              void openPlugin(sticky.pluginId!, sticky.cardId);
                            }
                          : undefined
                      }
                    />
                  );
                })
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Non-blocking Dismissible Error Strip */}
      {error && (
        <div className="ink-box fill-coral shrink-0 px-3 py-2 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 text-xs font-black min-w-0">
          <div className="flex items-start gap-1.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words leading-snug">{error}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={() => void bootstrap()}
              className="ink-btn px-2 py-0.5 text-[11px]"
            >
              {t('common.retry')}
            </button>
            <button
              type="button"
              onClick={clearError}
              aria-label={t('app.dismissAlertAria')}
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Two-Level Stage: Home Desktop <-> Study Workbench */}
      <main className="flex-1 min-h-0 min-w-0 relative">
        {loading && plugins.length === 0 ? (
          <div className="ink-box h-full min-h-[360px] flex flex-col items-center justify-center gap-3 p-6">
            <PluginIcon kind="book" className="w-16 h-16 animate-bounce" />
            <div className="flex items-center gap-2 text-sm font-black">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t('app.loadingWorkspace')}</span>
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {level === 'home' ? (
              <motion.div
                key="level-home"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="h-full min-h-0 w-full min-w-0"
              >
                <OSHome />
              </motion.div>
            ) : (
              <motion.div
                key="level-plugin"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="h-full min-h-0 w-full min-w-0"
              >
                <StudyWorkbench />
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </main>

      {/* Modals & Right Slide-Over X-Ray Drawer */}
      <GlobalCommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
      />
      <ForgePluginModal />
      <SettingsModal />
      <XRayDrawer />
      {isDesktopApp() && <StudyMascotDock />}
      <StudyStampsModal />

      {/* Mobile Double-Back Exit Confirmation Toast */}
      {exitBackToastVisible && (
        <div
          role="status"
          aria-live="polite"
          data-testid="mobile-exit-back-toast"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[95] pointer-events-none ink-box fill-cream px-3.5 py-2 text-xs font-black shadow-[3px_3px_0_var(--shadow-ink)]"
        >
          {t('mobile.back.exitPrompt')}
        </div>
      )}

      {/* Remote Access Unlock Gate Modal (only shown on HTTP 401 authRequired from remote tunnel/LAN) */}
      <AnimatePresence>
        {authGateOpen && (
          <motion.div
            key="remote-auth-backdrop"
            data-no-ai-context="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-3"
            style={{ backgroundColor: 'var(--backdrop)' }}
          >
            <motion.div
              key="remote-auth-dialog"
              data-no-ai-context="true"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="ink-box w-full max-w-md p-5 space-y-3.5"
            >
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--ink)] fill-cream">
                  <Lock className="w-5 h-5 stroke-[2.5]" />
                </span>
                <div>
                  <h2 className="text-base font-black tracking-tight">
                    {t('remoteAuth.title')}
                  </h2>
                  <p className="text-xs font-bold text-[var(--ink-soft)]">
                    {authGateMessage || t('remoteAuth.defaultMessage')}
                  </p>
                </div>
              </div>

              <form onSubmit={handleUnlockRemote} className="space-y-3">
                <input
                  type="password"
                  autoFocus
                  value={authTokenInput}
                  onChange={(e) => setAuthTokenInput(e.target.value)}
                  placeholder={t('remoteAuth.placeholder')}
                  className="ink-input w-full px-3 py-2 text-sm"
                />

                {authError && (
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                    {authError}
                  </div>
                )}

                <p className="text-[11px] font-bold text-[var(--ink-muted)]">
                  {t('remoteAuth.hint')}
                </p>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={authSubmitting || !authTokenInput.trim()}
                    className="ink-btn fill-mint px-4 py-2 text-sm"
                  >
                    {authSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{t('remoteAuth.verifying')}</span>
                      </>
                    ) : (
                      <span>{t('remoteAuth.unlock')}</span>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Desktop Close Confirmation Modal (Electron main window close when closeBehavior === 'ask') */}
      <AnimatePresence>
        {closeModalOpen && (
          <motion.div
            key="desktop-close-backdrop"
            data-no-ai-context="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => void handleDesktopCloseDecision('cancel')}
            className="fixed inset-0 z-[75] flex items-center justify-center p-3"
            style={{ backgroundColor: 'var(--backdrop)' }}
          >
            <motion.div
              key="desktop-close-dialog"
              data-no-ai-context="true"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              className="ink-box w-full max-w-md overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-4 py-3">
                <div className="flex items-center gap-2">
                  <PluginIcon kind="book" className="w-7 h-7 shrink-0" />
                  <h2 className="text-base font-black tracking-tight">
                    {t('desktopClose.title')}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDesktopCloseDecision('cancel')}
                  aria-label={t('desktopClose.closeAria')}
                  className="ink-btn p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5 bg-[var(--bg-surface)]">
                <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                  {t('desktopClose.desc')}
                </p>

                <label className="flex items-center gap-2 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-paper)] px-3 py-2 text-xs font-black cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={closeRemember}
                    onChange={(e) => setCloseRemember(e.target.checked)}
                    className="h-4 w-4 accent-[#1E1D1B]"
                  />
                  <span>{t('desktopClose.remember')}</span>
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={closeSubmitting}
                    onClick={() => void handleDesktopCloseDecision('cancel')}
                    className="ink-btn px-3 py-1.5 text-xs"
                  >
                    <span>{t('common.cancel')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={closeSubmitting}
                    onClick={() => void handleDesktopCloseDecision('quit')}
                    className="ink-btn fill-coral px-3 py-1.5 text-xs"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t('desktopClose.quitBtn')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={closeSubmitting}
                    onClick={() => void handleDesktopCloseDecision('tray')}
                    className="ink-btn fill-mint px-3.5 py-1.5 text-xs"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{t('desktopClose.trayBtn')}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
