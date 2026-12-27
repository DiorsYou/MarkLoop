import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckSquare,
  Clock,
  Flame,
  Globe,
  Link2,
  Loader2,
  Lock,
  PictureInPicture2,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Settings,
  Sparkles,
  StickyNote as StickyIcon,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccentToken,
  KnowledgeCard,
  KnowledgePluginWithCards,
  StickyNote,
} from '@learning-os/shared';
import * as api from '../../lib/api';
import {
  floatDesktopSticky,
  getFloatStickyLabel,
  isCapacitorNativeApp,
  isDesktopApp,
} from '../../lib/desktop';
import { useOsI18n } from '../../lib/i18n';
import { getMascotQuote, resolveActiveMascot } from '../../lib/mascots';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';
import { OSHarnessBar } from './OSHarnessBar';

const STICKY_ACCENTS: AccentToken[] = ['cream', 'mint', 'sky', 'coral', 'lilac'];

type MobileHomeTab = 'libraries' | 'ai' | 'plans' | 'stickies';

function accentFillClass(accent: AccentToken): string {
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

interface StickyTileProps {
  sticky: StickyNote;
  plugins: KnowledgePluginWithCards[];
  pluginShortName?: string;
  onUpdate: (id: string, patch: Partial<StickyNote>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSendToAI: (sticky: { id: string; title: string; text: string }) => void;
  onJump?: () => void;
}

function StickyTile({
  sticky,
  plugins,
  pluginShortName,
  onUpdate,
  onRemove,
  onSendToAI,
  onJump,
}: StickyTileProps) {
  const { locale, t } = useOsI18n();
  const [title, setTitle] = useState(sticky.title);
  const [text, setText] = useState(sticky.text);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [draftPluginId, setDraftPluginId] = useState(sticky.pluginId ?? '');
  const [draftCardId, setDraftCardId] = useState(sticky.cardId ?? '');
  const [floated, setFloated] = useState(false);
  const floatFeedbackTimerRef = useRef<number | null>(null);

  const floatLabel = getFloatStickyLabel(locale);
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

  const cycleAccent = () => {
    const idx = STICKY_ACCENTS.indexOf(sticky.accent);
    const next = STICKY_ACCENTS[(idx + 1) % STICKY_ACCENTS.length];
    void onUpdate(sticky.id, { accent: next });
  };

  const togglePin = () => {
    void onUpdate(sticky.id, { pinned: !isPinned });
  };

  const handleFloatDesktop = async () => {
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

  const handleSaveLink = () => {
    void onUpdate(sticky.id, {
      pluginId: draftPluginId,
      cardId: draftPluginId ? draftCardId : '',
    });
    setLinkPickerOpen(false);
  };

  const handleClearLink = () => {
    setDraftPluginId('');
    setDraftCardId('');
    void onUpdate(sticky.id, { pluginId: '', cardId: '' });
    setLinkPickerOpen(false);
  };

  return (
    <div
      className={`ink-card relative flex flex-col p-2.5 pt-3.5 min-h-[136px] min-w-0 ${accentFillClass(sticky.accent)}`}
    >
      {/* Hand-drawn top masking tape notch */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 h-3.5 w-11 rounded-sm border-2 border-[var(--ink)] opacity-95 ${
          isPinned ? 'bg-[var(--ink)]' : 'bg-[var(--bg-surface)]'
        }`}
      />

      {/* Top Row: Title + [Pin] [Float on Desktop] [Color] [Lock/Trash] */}
      <div className="flex items-center gap-1 mb-1 min-w-0">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          aria-label={t('sticky.titleAria')}
          placeholder={t('sticky.titlePlaceholder')}
          className="flex-1 min-w-0 bg-transparent text-[13px] font-black tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)]"
        />
        <button
          type="button"
          onClick={togglePin}
          title={isPinned ? t('sticky.unpinTitle') : t('sticky.pinTitle')}
          aria-label={isPinned ? t('sticky.unpinAria') : t('sticky.pinAria')}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] transition-all ${
            isPinned
              ? 'bg-[var(--ink)] text-[var(--bg-surface)]'
              : 'bg-[var(--bg-surface)] text-[var(--ink)] hover:scale-105'
          }`}
        >
          <Pin className="w-3 h-3 stroke-[2.5]" />
        </button>
        <button
          type="button"
          onClick={() => void handleFloatDesktop()}
          title={t('sticky.floatTitle')}
          aria-label={floatLabel}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] hover:scale-105 transition-all ${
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
        <button
          type="button"
          onClick={cycleAccent}
          title={t('sticky.cycleColorTitle')}
          className="h-4 w-4 shrink-0 rounded-full border-2 border-[var(--ink)] bg-[var(--bg-surface)] hover:scale-110 transition-transform"
        />
        {isPinned ? (
          <span
            title={t('sticky.pinnedLockedLong')}
            className="inline-flex items-center justify-center p-0.5 text-[var(--ink-soft)]"
          >
            <Lock className="w-3 h-3" />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void onRemove(sticky.id)}
            title={t('sticky.tearOffTitle')}
            className="p-0.5 rounded text-[var(--ink-soft)] hover:text-[var(--em-red)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Inline Portal Linker Popover */}
      {linkPickerOpen ? (
        <div className="my-1 rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2 space-y-1.5 shadow-[2px_2px_0_var(--shadow-ink)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black flex items-center gap-1">
              <Link2 className="w-3 h-3" />
              <span>{t('sticky.linkHeader')}</span>
            </span>
            <button
              type="button"
              onClick={() => setLinkPickerOpen(false)}
              aria-label={t('sticky.cancelLinkAria')}
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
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
              <option value="">{t('sticky.libraryHomeFirstCard')}</option>
              {selectedPlugin.cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center justify-between gap-1 pt-0.5">
            {sticky.pluginId ? (
              <button
                type="button"
                onClick={handleClearLink}
                className="text-[10.5px] font-black text-[var(--em-red)] hover:underline"
              >
                {t('sticky.unlink')}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={handleSaveLink}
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
          rows={3}
          aria-label={t('sticky.contentAria')}
          placeholder={t('sticky.contentPlaceholder')}
          className="w-full flex-1 resize-none bg-transparent text-xs font-semibold leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] ink-scroll"
        />
      )}

      {/* Bottom Action Strip */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => void handleFloatDesktop()}
            title={t('sticky.floatTitle')}
            className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black hover:-translate-y-0.5 transition-all ${
              floated ? 'fill-mint' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-sky)]'
            }`}
          >
            {floated ? (
              <>
                <Check className="w-2.5 h-2.5 stroke-[2.8]" />
                <span>{t('sticky.floatedFeedback')}</span>
              </>
            ) : (
              <>
                <PictureInPicture2 className="w-2.5 h-2.5 stroke-[2.4]" />
                <span>{floatLabel}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setLinkPickerOpen((v) => !v)}
            title={sticky.pluginId ? t('sticky.editLinkTitle') : t('sticky.linkActionTitle')}
            className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black hover:-translate-y-0.5 transition-all ${
              linkPickerOpen ? 'fill-sky' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
            }`}
          >
            <Link2 className="w-2.5 h-2.5 stroke-[2.4]" />
            <span>{sticky.pluginId ? t('sticky.editLink') : t('sticky.linkAction')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              commit();
              onSendToAI({
                id: sticky.id,
                title: title.trim() || sticky.title || t('sticky.newTitle'),
                text: text.trim(),
              });
            }}
            title={t('sticky.askAiTitle')}
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[10px] font-black hover:bg-[var(--fill-mint)] hover:-translate-y-0.5 transition-all"
          >
            <Sparkles className="w-2.5 h-2.5 stroke-[2.4]" />
            <span>{t('sticky.askAi')}</span>
          </button>
        </div>

        {onJump && (
          <button
            type="button"
            onClick={onJump}
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-transform"
            title={t('sticky.openLinkedTitle')}
          >
            <span>{pluginShortName ?? t('common.open')}</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}

export function OSHome() {
  const { t } = useOsI18n();
  const plugins = useOSStore((s) => s.plugins);
  const plans = useOSStore((s) => s.plans);
  const stickies = useOSStore((s) => s.stickies);
  const settings = useOSStore((s) => s.settings);
  const syncState = useOSStore((s) => s.syncState);
  const osCommandRunning = useOSStore((s) => s.osCommandState.running);
  const bootstrap = useOSStore((s) => s.bootstrap);
  const syncNow = useOSStore((s) => s.syncNow);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const addPlan = useOSStore((s) => s.addPlan);
  const togglePlan = useOSStore((s) => s.togglePlan);
  const removePlan = useOSStore((s) => s.removePlan);
  const addSticky = useOSStore((s) => s.addSticky);
  const updateSticky = useOSStore((s) => s.updateSticky);
  const removeSticky = useOSStore((s) => s.removeSticky);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const loadDemoWorkspace = useOSStore((s) => s.loadDemoWorkspace);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  const [planText, setPlanText] = useState('');
  const [planPluginId, setPlanPluginId] = useState('');
  const [planMinutes, setPlanMinutes] = useState(10);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileHomeTab>('libraries');
  const [connectUrlDraft, setConnectUrlDraft] = useState(() => api.getStoredServerBaseUrl());
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectingPc, setConnectingPc] = useState(false);

  const isUnconnectedApk = isCapacitorNativeApp() && !api.getStoredServerBaseUrl();

  const showConnectPcCard =
    !isDesktopApp() &&
    plugins.length === 0 &&
    (isUnconnectedApk || syncState.status === 'offline');

  const handleConnectPc = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = api.normalizeServerBaseUrl(connectUrlDraft);
    if (!normalized) {
      setConnectError(t('home.connectPc.invalidUrl'));
      return;
    }
    setConnectError(null);
    setConnectingPc(true);
    try {
      api.setStoredServerBaseUrl(normalized);
      setConnectUrlDraft(normalized);
      await bootstrap();
      await syncNow();
    } finally {
      setConnectingPc(false);
    }
  };

  const handleLoadDemo = async () => {
    if (loadingDemo) return;
    setLoadingDemo(true);
    try {
      await loadDemoWorkspace();
    } finally {
      setLoadingDemo(false);
    }
  };

  const pluginMap = useMemo(
    () => new Map(plugins.map((p) => [p.id, p])),
    [plugins],
  );

  const allSortedStickies = useMemo(
    () =>
      [...stickies].sort((a, b) => {
        const ap = a.pinned ? 1 : 0;
        const bp = b.pinned ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return (
          Date.parse(b.updatedAt || b.createdAt || '') -
          Date.parse(a.updatedAt || a.createdAt || '')
        );
      }),
    [stickies],
  );

  const visibleStickies = useMemo(() => {
    const pinnedCount = allSortedStickies.filter((s) => s.pinned).length;
    return allSortedStickies.slice(0, Math.max(6, pinnedCount));
  }, [allSortedStickies]);

  const { dueCards, totalCards, dueCountByPlugin } = useMemo(() => {
    const now = Date.now();
    const due: KnowledgeCard[] = [];
    const perPlugin = new Map<string, number>();
    let total = 0;

    for (const plugin of plugins) {
      let pluginDue = 0;
      for (const card of plugin.cards) {
        total += 1;
        const dueMs = Date.parse(card.fsrs?.due ?? '');
        if (!Number.isNaN(dueMs) && dueMs <= now) {
          due.push(card);
          pluginDue += 1;
        }
      }
      perPlugin.set(plugin.id, pluginDue);
    }

    due.sort((a, b) => Date.parse(a.fsrs.due) - Date.parse(b.fsrs.due));
    return { dueCards: due, totalCards: total, dueCountByPlugin: perPlugin };
  }, [plugins]);

  const completedPlans = plans.filter((p) => p.done).length;
  const incompletePlans = plans.length - completedPlans;
  const remainingMinutes = plans
    .filter((p) => !p.done)
    .reduce((sum, item) => sum + (item.estimatedMinutes || 0), 0);

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planText.trim()) return;
    const chosenPlugin = planPluginId ? pluginMap.get(planPluginId) : undefined;
    await addPlan(
      planText.trim(),
      chosenPlugin?.id,
      chosenPlugin?.cards[0]?.id,
      planMinutes,
    );
    setPlanText('');
  };

  const handleQuickAddSticky = () => {
    const nextAccent = STICKY_ACCENTS[stickies.length % STICKY_ACCENTS.length];
    void addSticky(t('sticky.newTitle'), '', nextAccent);
  };

  const handleSendStickyToAI = (sticky: { id: string; title: string; text: string }) => {
    const bodyDesc = sticky.text || sticky.title;
    setMobileTab('ai');
    void runOSCommand({
      stickyId: sticky.id,
      mode: 'auto',
      message: t('home.sendStickyPrompt', {
        title: sticky.title,
        body: bodyDesc,
        id: sticky.id,
      }),
    });
  };

  const handleJumpFirstDue = () => {
    const first = dueCards[0];
    if (first) {
      void openPlugin(first.pluginId, first.id);
    } else if (plugins[0]) {
      void openPlugin(plugins[0].id);
    }
  };

  const renderConnectPcCard = (compactMobile: boolean) =>
    showConnectPcCard ? (
      <form
        onSubmit={handleConnectPc}
        className="ink-box fill-sky shrink-0 p-3 sm:p-3.5 space-y-2.5 w-full min-w-0"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
          <div className="space-y-0.5 min-w-0 flex-1">
            <h2 className="text-base font-black tracking-tight flex items-center gap-1.5">
              <Globe className="w-4 h-4 shrink-0" />
              <span>{t('home.connectPc.title')}</span>
            </h2>
            <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
              {t('home.connectPc.desc')}
            </p>
          </div>
          {!compactMobile && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true, 'mobile')}
              className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs shrink-0"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{t('home.connectPc.openSettingsBtn')}</span>
            </button>
          )}
        </div>
        <div
          className={
            compactMobile
              ? 'flex flex-col gap-2 w-full min-w-0'
              : 'flex flex-wrap items-center gap-2'
          }
        >
          <input
            type="url"
            value={connectUrlDraft}
            onChange={(e) => {
              setConnectUrlDraft(e.target.value);
              if (connectError) setConnectError(null);
            }}
            placeholder={t('home.connectPc.urlPlaceholder')}
            className={
              compactMobile
                ? 'ink-input w-full min-w-0 px-3 py-2.5 text-sm'
                : 'ink-input flex-1 min-w-[220px] px-3 py-2 text-xs sm:text-sm'
            }
          />
          {compactMobile && (
            <p className="text-[11px] font-bold leading-relaxed text-[var(--ink-soft)] break-words">
              {t('home.connectPc.examplesHint')}
            </p>
          )}
          <div className={compactMobile ? 'flex items-center gap-2 w-full' : 'contents'}>
            <button
              type="submit"
              disabled={connectingPc || !connectUrlDraft.trim()}
              className={`ink-btn fill-mint text-xs sm:text-sm ${
                compactMobile ? 'flex-1 min-h-[42px] px-3 py-2' : 'px-3.5 py-2 shrink-0'
              }`}
            >
              {connectingPc ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('home.connectPc.connectingBtn')}</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('home.connectPc.connectBtn')}</span>
                </>
              )}
            </button>
            {compactMobile && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'mobile')}
                className="ink-btn bg-[var(--bg-surface)] min-h-[42px] px-3 py-2 text-xs shrink-0"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>{t('home.connectPc.openSettingsBtn')}</span>
              </button>
            )}
          </div>
        </div>
        {!compactMobile && (
          <p className="text-[11px] font-bold leading-relaxed text-[var(--ink-soft)] break-words">
            {t('home.connectPc.examplesHint')}
          </p>
        )}
        {connectError && (
          <p className="text-xs font-black text-[var(--em-red)]">{connectError}</p>
        )}
      </form>
    ) : null;

  return (
    <div className="h-full min-h-0 w-full min-w-0">
      {/* ==================== MOBILE / NARROW VIEWPORT (< lg): SPACIOUS 4-TAB PAGINATION ==================== */}
      <div className="flex lg:hidden flex-col h-full min-h-0 gap-2 w-full min-w-0">
        {mobileTab === 'ai' ? (
          <div className="flex-1 min-h-0 flex flex-col min-w-0">
            <OSHarnessBar mobileFullPage />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto ink-scroll flex flex-col gap-2.5 pb-1 min-w-0">
            {mobileTab === 'libraries' && (
              <>
                {renderConnectPcCard(true)}

                <div className="ink-box p-3 space-y-3 min-w-0 grow shrink-0 flex flex-col">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <h1 className="text-lg font-black tracking-tight truncate">
                        {t('home.shelfTitle')}
                      </h1>
                      {plugins.length > 0 && (
                        <span className="shrink-0 rounded-lg border-2 border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                          {t('home.shelfSummary', { plugins: plugins.length, cards: totalCards })}
                        </span>
                      )}
                    </div>
                    {!isUnconnectedApk && (
                      <button
                        type="button"
                        onClick={() => setForgeOpen(true)}
                        className="ink-btn fill-cream px-2.5 py-1.5 text-xs shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('common.add')}</span>
                      </button>
                    )}
                  </div>

                  {plugins.length === 0 ? (
                    isUnconnectedApk ? (
                      <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[var(--bg-muted)]/45 p-5 text-center gap-2.5">
                        <PluginIcon kind="book" className="w-12 h-12" />
                        <div className="space-y-1 max-w-xs">
                          <h3 className="text-base font-black tracking-tight">
                            {t('home.unconnectedApkTitle')}
                          </h3>
                          <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                            {t('home.unconnectedApkDesc')}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[var(--bg-muted)]/45 p-5 text-center gap-3">
                        <PluginIcon kind="spark" className="w-12 h-12" />
                        <div className="space-y-1">
                          <h3 className="text-base font-black tracking-tight">
                            {t('home.emptyShelfTitle')}
                          </h3>
                          <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                            {t('home.emptyShelfPrefix')}
                            <span className="hl-yellow">{t('home.emptyShelfHighlight')}</span>
                            {t('home.emptyShelfSuffix')}
                          </p>
                        </div>
                        <div className="flex flex-col w-full gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setForgeOpen(true)}
                            className="ink-btn fill-cream w-full min-h-[44px] px-4 py-2 text-xs"
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>{t('home.newLibraryCta')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={loadingDemo}
                            onClick={() => void handleLoadDemo()}
                            className="ink-btn bg-[var(--bg-surface)] w-full min-h-[42px] px-3 py-2 text-xs"
                          >
                            {loadingDemo ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>{t('home.loadingDemo')}</span>
                              </>
                            ) : (
                              <span>{t('home.loadDemo')}</span>
                            )}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {plugins.map((plugin) => {
                        const dueCount = dueCountByPlugin.get(plugin.id) ?? 0;
                        const hasSandbox = plugin.cards.some(
                          (c) => c.renderKind === 'interactive-html',
                        );
                        const hasVideo = plugin.cards.some(
                          (c) => c.renderKind === 'video-companion',
                        );
                        return (
                          <button
                            key={plugin.id}
                            type="button"
                            onClick={() => void openPlugin(plugin.id)}
                            className={`ink-card text-left p-3 flex flex-col justify-between gap-2 min-w-0 ${accentFillClass(
                              plugin.accent,
                            )}`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <PluginIcon kind={plugin.icon} className="w-11 h-11 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <h3 className="text-[15px] font-black leading-tight truncate">
                                  {plugin.name}
                                </h3>
                                <p className="mt-1 text-xs font-bold leading-snug text-[var(--ink-soft)] line-clamp-2">
                                  {plugin.tagline}
                                </p>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-black">
                                {t('home.cardCount', { count: plugin.cards.length })}
                              </span>
                              {dueCount > 0 && (
                                <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-coral px-1.5 py-0.5 text-[11px] font-black">
                                  {t('home.dueCount', { count: dueCount })}
                                </span>
                              )}
                              {hasSandbox && (
                                <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                                  {t('home.interactiveBadge')}
                                </span>
                              )}
                              {hasVideo && (
                                <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                                  {t('home.videoBadge')}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Compact Model Status Footer on Libraries Page */}
                  <div className="mt-auto pt-1 flex items-center justify-between gap-2 border-t border-dashed border-[var(--ink)]/35 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] shrink-0 ${
                          settings?.primary?.hasApiKey || settings?.primary?.provider === 'ollama'
                            ? 'bg-[#34D399]'
                            : 'bg-[#FBBF24]'
                        }`}
                      />
                      <span className="text-[11.5px] font-extrabold truncate">
                        {settings?.primary?.hasApiKey || settings?.primary?.provider === 'ollama'
                          ? t('home.modelReady', {
                              provider: settings?.primary?.provider ?? '',
                              model: settings?.primary?.model ?? '',
                            })
                          : t('home.offlineBanner')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true, 'api')}
                      className="ink-btn fill-cream px-2 py-1 text-[11px] shrink-0"
                    >
                      {t('home.apiSetupBtn')}
                    </button>
                  </div>
                </div>
              </>
            )}

            {mobileTab === 'plans' && (
              <div className="ink-box p-3 space-y-3 min-w-0 grow shrink-0 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h1 className="text-lg font-black tracking-tight">
                      {t('home.checklistTitle')}
                    </h1>
                    {plans.length > 0 && (
                      <span className="inline-flex items-center rounded-lg border-2 border-[var(--ink)] fill-cream px-2 py-0.5 text-xs font-black">
                        {t('home.plansDone', { done: completedPlans, total: plans.length })}
                      </span>
                    )}
                  </div>
                  {totalCards > 0 && (
                    <button
                      type="button"
                      onClick={handleJumpFirstDue}
                      className={`ink-btn px-2.5 py-1 text-xs ${
                        dueCards.length > 0 ? 'fill-coral' : 'fill-mint'
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>
                        {dueCards.length > 0
                          ? t('home.reviewDue', { count: dueCards.length })
                          : t('home.reviewClear')}
                      </span>
                    </button>
                  )}
                </div>

                {/* Clean 2-Row Mobile Plan Creator (zero squishing) */}
                <form onSubmit={handleAddPlan} className="space-y-2 w-full min-w-0">
                  <input
                    type="text"
                    value={planText}
                    onChange={(e) => setPlanText(e.target.value)}
                    placeholder={t('home.planPlaceholder')}
                    className="ink-input w-full min-w-0 px-3 py-2 text-sm"
                  />
                  <div className="flex items-center gap-2 w-full min-w-0">
                    <select
                      value={planPluginId}
                      onChange={(e) => setPlanPluginId(e.target.value)}
                      aria-label={t('home.planLibraryAria')}
                      className="ink-input flex-1 min-w-0 px-2 py-2 text-xs font-extrabold"
                    >
                      <option value="">{t('home.anyLibrary')}</option>
                      {plugins.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.shortName}
                        </option>
                      ))}
                    </select>
                    <select
                      value={planMinutes}
                      onChange={(e) => setPlanMinutes(Number(e.target.value))}
                      aria-label={t('home.planMinsAria')}
                      className="ink-input px-2 py-2 text-xs font-extrabold shrink-0"
                    >
                      <option value={5}>5m</option>
                      <option value={10}>10m</option>
                      <option value={15}>15m</option>
                      <option value={25}>25m</option>
                    </select>
                    <button
                      type="submit"
                      className="ink-btn fill-cream px-3.5 py-2 text-xs shrink-0 min-h-[38px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('common.add')}</span>
                    </button>
                  </div>
                </form>

                <div className="space-y-2 flex-1">
                  {plans.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink-muted)] py-10 px-4 text-center">
                      <p className="text-sm font-black">{t('home.emptyPlansTitle')}</p>
                      <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                        {t('home.emptyPlansHint')}
                      </p>
                    </div>
                  ) : (
                    plans.map((item) => (
                      <div
                        key={item.id}
                        className={`flex items-center gap-2.5 rounded-xl border-2 border-[var(--ink)] px-3 py-2.5 min-w-0 ${
                          item.done
                            ? 'bg-[var(--bg-muted)] opacity-75'
                            : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void togglePlan(item.id)}
                          aria-label={
                            item.done ? t('home.markIncomplete') : t('home.markComplete')
                          }
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 border-[var(--ink)] ${
                            item.done ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                          }`}
                        >
                          {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-sm font-extrabold leading-snug break-words ${
                              item.done ? 'line-through text-[var(--ink-muted)]' : ''
                            }`}
                          >
                            {item.text}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-extrabold">
                            {item.estimatedMinutes}m
                          </span>
                          {item.pluginId && (
                            <button
                              type="button"
                              onClick={() => void openPlugin(item.pluginId!, item.cardId)}
                              className="ink-btn fill-sky px-2 py-1 text-[11px]"
                            >
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void removePlan(item.id)}
                            title={t('home.deletePlan')}
                            className="p-1 text-[var(--ink-muted)] hover:text-[var(--em-red)]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {mobileTab === 'stickies' && (
              <div className="ink-box p-3 space-y-3 min-w-0 grow shrink-0 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <StickyIcon className="w-4 h-4 stroke-[2.5]" />
                    <h1 className="text-lg font-black tracking-tight">
                      {t('home.stickiesTitle')}
                    </h1>
                    <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-extrabold">
                      {stickies.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleQuickAddSticky}
                    className="ink-btn fill-cream px-3 py-1.5 text-xs min-h-[38px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('home.addStickyBtn')}</span>
                  </button>
                </div>

                {stickies.length === 0 ? (
                  <button
                    type="button"
                    onClick={handleQuickAddSticky}
                    className="flex-1 min-h-[200px] flex items-center justify-center gap-2 rounded-[13px] border-2 border-dashed border-[var(--ink)] bg-[var(--bg-surface)]/70 p-6 text-sm font-black hover:bg-[var(--fill-cream)]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{t('home.emptyStickiesCta')}</span>
                  </button>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    {allSortedStickies.map((sticky) => {
                      const linked = sticky.pluginId ? pluginMap.get(sticky.pluginId) : undefined;
                      return (
                        <StickyTile
                          key={sticky.id}
                          sticky={sticky}
                          plugins={plugins}
                          pluginShortName={linked?.shortName}
                          onUpdate={updateSticky}
                          onRemove={removeSticky}
                          onSendToAI={handleSendStickyToAI}
                          onJump={
                            sticky.pluginId
                              ? () => void openPlugin(sticky.pluginId!, sticky.cardId)
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Docked Mobile Bottom 4-Tab Bar */}
        <nav
          aria-label={t('home.mobileNavAria')}
          className="shrink-0 ink-box p-1 grid grid-cols-4 gap-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] min-w-0"
        >
          <button
            type="button"
            onClick={() => setMobileTab('libraries')}
            className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-[10px] border-[1.5px] px-1 py-1 text-[11px] font-black transition-colors ${
              mobileTab === 'libraries'
                ? 'border-[var(--ink)] fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                : 'border-transparent text-[var(--ink-soft)]'
            }`}
          >
            <BookOpen className="w-4 h-4 stroke-[2.4]" />
            <span className="leading-none truncate max-w-full">{t('home.mobileTab.libraries')}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('ai')}
            className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-[10px] border-[1.5px] px-1 py-1 text-[11px] font-black transition-colors ${
              mobileTab === 'ai'
                ? 'border-[var(--ink)] fill-sky shadow-[2px_2px_0_var(--shadow-ink)]'
                : 'border-transparent text-[var(--ink-soft)]'
            }`}
          >
            <Sparkles className="w-4 h-4 stroke-[2.4]" />
            <span className="leading-none truncate max-w-full">{t('home.mobileTab.ai')}</span>
            {osCommandRunning && (
              <span className="absolute top-1.5 right-3 h-2 w-2 rounded-full bg-[#C82829] animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('plans')}
            className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-[10px] border-[1.5px] px-1 py-1 text-[11px] font-black transition-colors ${
              mobileTab === 'plans'
                ? 'border-[var(--ink)] fill-mint shadow-[2px_2px_0_var(--shadow-ink)]'
                : 'border-transparent text-[var(--ink-soft)]'
            }`}
          >
            <CheckSquare className="w-4 h-4 stroke-[2.4]" />
            <span className="leading-none truncate max-w-full">{t('home.mobileTab.plans')}</span>
            {incompletePlans > 0 && (
              <span className="absolute top-1 right-2 rounded-full border border-[var(--ink)] fill-coral px-1 text-[9px] font-black leading-tight">
                {incompletePlans}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('stickies')}
            className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-[10px] border-[1.5px] px-1 py-1 text-[11px] font-black transition-colors ${
              mobileTab === 'stickies'
                ? 'border-[var(--ink)] fill-lilac shadow-[2px_2px_0_var(--shadow-ink)]'
                : 'border-transparent text-[var(--ink-soft)]'
            }`}
          >
            <StickyIcon className="w-4 h-4 stroke-[2.4]" />
            <span className="leading-none truncate max-w-full">{t('home.mobileTab.stickies')}</span>
            {stickies.length > 0 && (
              <span className="absolute top-1 right-2 rounded-full border border-[var(--ink)] fill-cream px-1 text-[9px] font-black leading-tight">
                {stickies.length}
              </span>
            )}
          </button>
        </nav>
      </div>

      {/* ==================== DESKTOP VIEWPORT (lg+): UNCHANGED 12-COL SKETCHBOOK ==================== */}
      <div className="hidden lg:flex flex-col gap-2.5 h-full min-h-0">
        {renderConnectPcCard(false)}

        {/* Level 0 Freeform OS Harness Command Bar (Ctrl+K) */}
        <OSHarnessBar />

      {/* Main 7/12 + 5/12 Sketchbook Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 flex-1 min-h-0">
        {/* LEFT 7/12: Today's Checklist + Spaced Review + Bottom 3-Column Hand-Drawn Stickies */}
        <section className="lg:col-span-7 flex flex-col gap-2.5 min-h-0">
          {/* Today's Study Checklist & Due Review Counter */}
          <div className="ink-box flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black tracking-tight">
                  {t('home.checklistTitle')}
                </h1>
                {plans.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg border-2 border-[var(--ink)] fill-cream px-2 py-0.5 text-xs font-black">
                    {t('home.plansDone', { done: completedPlans, total: plans.length })}
                  </span>
                )}
                {remainingMinutes > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-2 py-0.5 text-xs font-extrabold">
                    <Clock className="w-3.5 h-3.5" />
                    {t('home.minsLeft', { mins: remainingMinutes })}
                  </span>
                )}
              </div>

              {totalCards > 0 && (
                <button
                  type="button"
                  onClick={handleJumpFirstDue}
                  className={`ink-btn px-2.5 py-1 text-xs ${
                    dueCards.length > 0 ? 'fill-coral' : 'fill-mint'
                  }`}
                  title={t('home.reviewTooltip')}
                >
                  <Flame className="w-3.5 h-3.5" />
                  {dueCards.length > 0 ? (
                    <span>{t('home.reviewDue', { count: dueCards.length })}</span>
                  ) : (
                    <span>{t('home.reviewClear')}</span>
                  )}
                </button>
              )}
            </div>

            {/* Quick-Add Plan Row */}
            <form
              onSubmit={handleAddPlan}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2"
            >
              <input
                type="text"
                value={planText}
                onChange={(e) => setPlanText(e.target.value)}
                placeholder={t('home.planPlaceholder')}
                className="ink-input flex-1 min-w-[180px] px-2.5 py-1.5 text-sm"
              />
              <select
                value={planPluginId}
                onChange={(e) => setPlanPluginId(e.target.value)}
                aria-label={t('home.planLibraryAria')}
                className="ink-input px-2 py-1.5 text-xs font-extrabold max-w-[130px]"
              >
                <option value="">{t('home.anyLibrary')}</option>
                {plugins.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName}
                  </option>
                ))}
              </select>
              <select
                value={planMinutes}
                onChange={(e) => setPlanMinutes(Number(e.target.value))}
                aria-label={t('home.planMinsAria')}
                className="ink-input px-2 py-1.5 text-xs font-extrabold"
              >
                <option value={5}>5m</option>
                <option value={10}>10m</option>
                <option value={15}>15m</option>
                <option value={25}>25m</option>
              </select>
              <button type="submit" className="ink-btn fill-cream px-3 py-1.5 text-xs shrink-0">
                <Plus className="w-3.5 h-3.5" />
                <span>{t('common.add')}</span>
              </button>
            </form>

            {/* Checklist Items */}
            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll space-y-2 pt-1.5 pl-1 pr-2 pb-2">
              {plans.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink-muted)] py-8 text-center">
                  <p className="text-sm font-black">{t('home.emptyPlansTitle')}</p>
                  <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                    {t('home.emptyPlansHint')}
                  </p>
                </div>
              ) : (
                plans.map((item) => {
                  const linkedPlugin = item.pluginId ? pluginMap.get(item.pluginId) : undefined;
                  return (
                    <div
                      key={item.id}
                      className={`group flex items-center gap-2.5 rounded-xl border-2 border-[var(--ink)] px-2.5 py-2 transition-colors ${
                        item.done
                          ? 'bg-[var(--bg-muted)] opacity-75'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void togglePlan(item.id)}
                        aria-label={
                          item.done ? t('home.markIncomplete') : t('home.markComplete')
                        }
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-[var(--ink)] transition-colors ${
                          item.done ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-extrabold leading-snug break-words ${
                            item.done ? 'line-through text-[var(--ink-muted)]' : ''
                          }`}
                        >
                          {item.text}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {linkedPlugin && (
                          <span
                            className={`hidden sm:inline-flex items-center rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[11px] font-black ${accentFillClass(
                              linkedPlugin.accent,
                            )}`}
                          >
                            {linkedPlugin.shortName}
                          </span>
                        )}
                        <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-extrabold">
                          {item.estimatedMinutes}m
                        </span>
                        {item.pluginId && (
                          <button
                            type="button"
                            onClick={() => void openPlugin(item.pluginId!, item.cardId)}
                            className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
                          >
                            <span>{t('common.open')}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removePlan(item.id)}
                          title={t('home.deletePlan')}
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--em-red)] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Bottom 3-Column Hand-Drawn Sticky Notes Strip */}
          <div className="shrink-0 flex flex-col gap-2">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5">
                <StickyIcon className="w-4 h-4 stroke-[2.5]" />
                <h2 className="text-sm font-black tracking-tight">{t('home.stickiesTitle')}</h2>
                <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-extrabold">
                  {stickies.length}
                </span>
                <span className="hidden sm:inline text-xs font-semibold text-[var(--ink-muted)]">
                  {t('home.stickiesSubtitle')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleQuickAddSticky}
                className="ink-btn fill-cream px-2.5 py-1 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('home.addStickyBtn')}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 pl-2 pr-2 pb-2">
              {visibleStickies.map((sticky) => {
                const linked = sticky.pluginId ? pluginMap.get(sticky.pluginId) : undefined;
                return (
                  <StickyTile
                    key={sticky.id}
                    sticky={sticky}
                    plugins={plugins}
                    pluginShortName={linked?.shortName}
                    onUpdate={updateSticky}
                    onRemove={removeSticky}
                    onSendToAI={handleSendStickyToAI}
                    onJump={
                      sticky.pluginId
                        ? () => void openPlugin(sticky.pluginId!, sticky.cardId)
                        : undefined
                    }
                  />
                );
              })}
              {stickies.length === 0 && (
                <button
                  type="button"
                  onClick={handleQuickAddSticky}
                  className="sm:col-span-3 flex items-center justify-center gap-2 rounded-[13px] border-2 border-dashed border-[var(--ink)] bg-[var(--bg-surface)]/70 py-6 text-sm font-black hover:bg-[var(--fill-cream)] transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('home.emptyStickiesCta')}</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT 5/12: Plump Hand-Inked SVG Plugin Shelf + AI Forge Tile + LAN PWA Pill */}
        <aside className="lg:col-span-5 flex flex-col gap-2.5 min-h-0">
          <div className="ink-box flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black tracking-tight">
                  {t('home.shelfTitle')}
                </h2>
                {plugins.length > 0 && (
                  <span className="rounded-lg border-2 border-[var(--ink)] fill-sky px-2 py-0.5 text-xs font-black">
                    {t('home.shelfSummary', { plugins: plugins.length, cards: totalCards })}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'mobile')}
                className="ink-btn fill-mint px-2.5 py-1 text-xs"
                title={t('home.mobileSyncTitle')}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{t('home.mobileSync')}</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll pt-3 pl-2.5 pr-3 pb-3">
              {plugins.length === 0 ? (
                isUnconnectedApk ? (
                  <div className="h-full min-h-[220px] flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[var(--bg-muted)]/45 p-5 text-center gap-2.5">
                    <PluginIcon kind="book" className="w-14 h-14" />
                    <div className="space-y-1 max-w-sm">
                      <h3 className="text-base font-black tracking-tight">
                        {t('home.unconnectedApkTitle')}
                      </h3>
                      <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                        {t('home.unconnectedApkDesc')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="h-full min-h-[260px] flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[var(--bg-muted)]/45 p-5 text-center gap-3">
                    <PluginIcon kind="spark" className="w-14 h-14" />
                    <div className="space-y-1 max-w-sm">
                      <h3 className="text-base font-black tracking-tight">
                        {t('home.emptyShelfTitle')}
                      </h3>
                      <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                        {t('home.emptyShelfPrefix')}
                        <span className="hl-yellow">{t('home.emptyShelfHighlight')}</span>
                        {t('home.emptyShelfSuffix')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setForgeOpen(true)}
                        className="ink-btn fill-cream px-4 py-2 text-xs sm:text-sm"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>{t('home.newLibraryCta')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={loadingDemo}
                        onClick={() => void handleLoadDemo()}
                        className="ink-btn bg-[var(--bg-surface)] px-3 py-2 text-xs"
                      >
                        {loadingDemo ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{t('home.loadingDemo')}</span>
                          </>
                        ) : (
                          <span>{t('home.loadDemo')}</span>
                        )}
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-1">
                  {plugins.map((plugin) => {
                    const dueCount = dueCountByPlugin.get(plugin.id) ?? 0;
                    const hasSandbox = plugin.cards.some((c) => c.renderKind === 'interactive-html');
                    const hasVideo = plugin.cards.some((c) => c.renderKind === 'video-companion');
                    return (
                      <button
                        key={plugin.id}
                        type="button"
                        onClick={() => void openPlugin(plugin.id)}
                        className={`ink-card text-left p-2.5 flex flex-col justify-between gap-2 ${accentFillClass(
                          plugin.accent,
                        )}`}
                      >
                        <div className="flex items-start gap-2.5">
                          <PluginIcon kind={plugin.icon} className="w-12 h-12 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <h3 className="text-[15px] font-black leading-tight truncate">
                                {plugin.name}
                              </h3>
                            </div>
                            <p className="mt-1 text-[11.5px] font-bold leading-snug text-[var(--ink-soft)] line-clamp-2">
                              {plugin.tagline}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-black">
                            {t('home.cardCount', { count: plugin.cards.length })}
                          </span>
                          {dueCount > 0 && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-coral px-1.5 py-0.5 text-[11px] font-black">
                              {t('home.dueCount', { count: dueCount })}
                            </span>
                          )}
                          {hasSandbox && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                              {t('home.interactiveBadge')}
                            </span>
                          )}
                          {hasVideo && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                              {t('home.videoBadge')}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  {/* Dashed "+ New Library" Tile */}
                  <button
                    type="button"
                    onClick={() => setForgeOpen(true)}
                    className="group flex flex-col items-center justify-center gap-1.5 rounded-[13px] border-2 border-dashed border-[var(--ink)] bg-[var(--bg-surface)]/80 p-3 text-center transition-all hover:-translate-y-0.5 hover:bg-[var(--fill-cream)]"
                  >
                    <PluginIcon
                      kind="spark"
                      className="w-11 h-11 transition-transform group-hover:rotate-6"
                    />
                    <span className="text-sm font-black tracking-tight flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" />
                      {t('nav.newLibrary')}
                    </span>
                    <span className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {t('home.newLibraryTileSub')}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Compact Engine & Harness Status Footer Strip */}
          <div className="ink-box px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 fill-paper">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] shrink-0 ${
                  settings?.primary?.hasApiKey || settings?.primary?.provider === 'ollama'
                    ? 'bg-[#34D399]'
                    : 'bg-[#FBBF24]'
                }`}
              />
              <span className="text-xs font-extrabold truncate">
                {settings?.primary?.hasApiKey || settings?.primary?.provider === 'ollama'
                  ? t('home.modelReady', {
                      provider: settings?.primary?.provider ?? '',
                      model: settings?.primary?.model ?? '',
                    })
                  : t('home.offlineBanner')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'api')}
                className="ink-btn fill-cream px-2 py-0.5 text-[11px]"
              >
                {t('home.apiSetupBtn')}
              </button>
              <button
                type="button"
                onClick={() => setXrayOpen(true)}
                className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
              >
                {t('home.xrayBtn')}
              </button>
            </div>
          </div>
        </aside>
      </div>
      </div>
    </div>
  );
}

export default OSHome;
