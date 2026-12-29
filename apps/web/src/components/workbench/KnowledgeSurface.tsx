import { memo, useEffect, useRef, useState } from 'react';
import type {
  AppLocale,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  StickyNote,
} from 'lucide-react';
import { useIsDesktopViewport } from '../../lib/viewport';
import {
  DragResizeHandle,
  useMobilePrefs,
  type MobileFontScale,
} from '../../mobile';
import { useOSStore } from '../../store/useOSStore';
import { CardRevisionPopover } from './CardRevisionPopover';
import { getCardRenderer, getCardRendererMeta } from './renderers';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

interface KnowledgeSurfaceProps {
  plugin: KnowledgePluginWithCards;
  card: KnowledgeCard;
  isDropTarget?: boolean;
  onOpenAgentMobile?: () => void;
}

const FSRS_RATINGS: Array<{
  rating: 1 | 2 | 3 | 4;
  labelKey: WorkbenchMessageKey;
  fillClass: string;
}> = [
  { rating: 1, labelKey: 'knowledge.fsrs.1', fillClass: 'fill-coral' },
  { rating: 2, labelKey: 'knowledge.fsrs.2', fillClass: 'fill-cream' },
  { rating: 3, labelKey: 'knowledge.fsrs.3', fillClass: 'fill-mint' },
  { rating: 4, labelKey: 'knowledge.fsrs.4', fillClass: 'fill-sky' },
];

function formatNextReviewHint(card: KnowledgeCard, locale: AppLocale): string {
  const days = card.fsrs?.scheduledDays ?? 0;
  if (days >= 1) {
    return tWorkbench(locale, 'knowledge.nextReviewDays', {
      days: Math.round(days),
    });
  }
  return tWorkbench(locale, 'knowledge.reviewRecorded');
}

function getHighlightsKey(highlights?: KnowledgeCard['highlights']): string {
  if (!highlights || highlights.length === 0) return '';
  return highlights
    .map((h) => `${h.id}:${h.color}:${h.style ?? 'highlight'}:${h.note ?? ''}:${h.text}`)
    .join('\u001f');
}

function getVideoNotesKey(videoMeta?: KnowledgeCard['videoMeta']): string {
  if (!videoMeta) return '';
  const notesPart = (videoMeta.notes ?? [])
    .map((n) => `${n.id}:${n.timestampSec}:${n.title}`)
    .join('|');
  const transcriptCount = videoMeta.transcript?.length ?? 0;
  return `${videoMeta.sourceRefName ?? ''}#${videoMeta.sourceUrl ?? ''}#${videoMeta.durationSec ?? ''}#${transcriptCount}#${notesPart}`;
}

function areKnowledgePropsEqual(
  prev: KnowledgeSurfaceProps,
  next: KnowledgeSurfaceProps
): boolean {
  if (prev.isDropTarget !== next.isDropTarget) return false;
  if (prev.onOpenAgentMobile !== next.onOpenAgentMobile) return false;
  if (prev.plugin.id !== next.plugin.id) return false;

  const a = prev.card;
  const b = next.card;
  if (a === b) return true;

  return (
    a.id === b.id &&
    a.title === b.title &&
    a.tag === b.tag &&
    a.summary === b.summary &&
    a.accent === b.accent &&
    a.estimatedMinutes === b.estimatedMinutes &&
    a.renderKind === b.renderKind &&
    a.content === b.content &&
    a.updatedAt === b.updatedAt &&
    a.fsrs?.reps === b.fsrs?.reps &&
    a.fsrs?.scheduledDays === b.fsrs?.scheduledDays &&
    a.fsrs?.due === b.fsrs?.due &&
    getHighlightsKey(a.highlights) === getHighlightsKey(b.highlights) &&
    getVideoNotesKey(a.videoMeta) === getVideoNotesKey(b.videoMeta) &&
    a.pdfMeta?.sourceRefName === b.pdfMeta?.sourceRefName &&
    a.pdfMeta?.lastPage === b.pdfMeta?.lastPage &&
    a.pdfMeta?.totalPages === b.pdfMeta?.totalPages
  );
}

const HEADER_PREF_STORAGE_KEY = 'markloop:knowledge-header-v1';
const HEADER_COLLAPSED_HEIGHT_PX = 40;
const HEADER_MIN_PX = 56;
const HEADER_MAX_PX = 340;
const HEADER_COLLAPSE_SNAP_PX = 68;
const HEADER_EXPAND_SNAP_PX = 80;
const MOBILE_HEADER_SNAP_POINTS = [40, 140, 220, 320];

const MOBILE_FONT_CYCLE: readonly MobileFontScale[] = [
  'compact',
  'normal',
  'large',
];

const MOBILE_FONT_PILL_LABEL: Record<MobileFontScale, string> = {
  compact: 'A-',
  normal: 'A',
  large: 'A+',
};

const MOBILE_FONT_LABEL_KEY: Record<MobileFontScale, WorkbenchMessageKey> = {
  compact: 'mobile.font.compact',
  normal: 'mobile.font.normal',
  large: 'mobile.font.large',
};

interface KnowledgeHeaderPref {
  collapsed: boolean;
  customHeightPx: number | null;
}

function readSavedHeaderPref(): KnowledgeHeaderPref | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(HEADER_PREF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<KnowledgeHeaderPref>;
    const collapsed = Boolean(parsed.collapsed);
    const customHeightPx =
      !collapsed &&
      typeof parsed.customHeightPx === 'number' &&
      Number.isFinite(parsed.customHeightPx)
        ? Math.round(
            Math.min(HEADER_MAX_PX, Math.max(HEADER_MIN_PX, parsed.customHeightPx))
          )
        : null;
    return { collapsed, customHeightPx };
  } catch {
    return null;
  }
}

function loadHeaderPref(defaultCollapsed = false): KnowledgeHeaderPref {
  return (
    readSavedHeaderPref() ?? {
      collapsed: defaultCollapsed,
      customHeightPx: null,
    }
  );
}

function saveHeaderPref(pref: KnowledgeHeaderPref): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HEADER_PREF_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function KnowledgeSurfaceImpl({
  plugin,
  card,
  isDropTarget = false,
  onOpenAgentMobile,
}: KnowledgeSurfaceProps) {
  const { locale, t } = useWorkbenchI18n();
  const isDesktopViewport = useIsDesktopViewport();
  const { fontScale, setFontScale } = useMobilePrefs();
  const [selectedText, setSelectedText] = useState('');
  const [stickySaved, setStickySaved] = useState(false);
  const [lastRated, setLastRated] = useState<1 | 2 | 3 | 4 | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const hasUserHeaderPrefRef = useRef<boolean>(readSavedHeaderPref() !== null);
  const [headerPref, setHeaderPref] = useState<KnowledgeHeaderPref>(() =>
    loadHeaderPref(!isDesktopViewport)
  );
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState<number>(168);
  const [isResizingHeader, setIsResizingHeader] = useState(false);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    startCollapsed: boolean;
  } | null>(null);
  const reviewTimerRef = useRef<number | null>(null);
  const stickyTimerRef = useRef<number | null>(null);

  const reviewCard = useOSStore((s) => s.reviewCard);
  const addSticky = useOSStore((s) => s.addSticky);

  // If user has never customized header collapse state, keep default synced with viewport breakpoint
  useEffect(() => {
    if (hasUserHeaderPrefRef.current) return;
    const defaultCollapsed = !isDesktopViewport;
    setHeaderPref((prev) =>
      prev.collapsed === defaultCollapsed && prev.customHeightPx === null
        ? prev
        : { collapsed: defaultCollapsed, customHeightPx: null }
    );
  }, [isDesktopViewport]);

  // Keep measured header height fresh for smooth mobile drag start from auto-height
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const h = Math.round(el.getBoundingClientRect().height);
    if (h > 0) {
      setMeasuredHeaderHeight(h);
    }
  }, [card.id, headerPref.collapsed, headerPref.customHeightPx, isDesktopViewport]);

  const commitHeaderPref = (next: KnowledgeHeaderPref) => {
    hasUserHeaderPrefRef.current = true;
    setHeaderPref(next);
    saveHeaderPref(next);
  };

  const cycleMobileFontScale = () => {
    const idx = MOBILE_FONT_CYCLE.indexOf(fontScale);
    const next = MOBILE_FONT_CYCLE[(idx + 1) % MOBILE_FONT_CYCLE.length];
    setFontScale(next);
  };

  useEffect(() => {
    setSelectedText('');
    setLastRated(null);
    setStickySaved(false);
  }, [card.id]);

  useEffect(() => {
    return () => {
      if (reviewTimerRef.current !== null) window.clearTimeout(reviewTimerRef.current);
      if (stickyTimerRef.current !== null) window.clearTimeout(stickyTimerRef.current);
    };
  }, []);

  const kindMeta = getCardRendererMeta(card.renderKind, locale);
  const KindIcon = kindMeta.icon;
  const CardRenderer = getCardRenderer(card.renderKind);

  const toggleHeaderCollapsed = () => {
    const next: KnowledgeHeaderPref = {
      collapsed: !headerPref.collapsed,
      customHeightPx: null,
    };
    commitHeaderPref(next);
  };

  const applyMobileHeaderHeight = (nextHeight: number, persist: boolean) => {
    let next: KnowledgeHeaderPref;
    if (headerPref.collapsed) {
      if (nextHeight >= HEADER_EXPAND_SNAP_PX) {
        const clamped = Math.round(
          Math.min(HEADER_MAX_PX, Math.max(HEADER_EXPAND_SNAP_PX, nextHeight))
        );
        next = { collapsed: false, customHeightPx: clamped };
      } else {
        next = { collapsed: true, customHeightPx: null };
      }
    } else if (nextHeight < HEADER_COLLAPSE_SNAP_PX) {
      next = { collapsed: true, customHeightPx: null };
    } else {
      const clamped = Math.round(
        Math.min(HEADER_MAX_PX, Math.max(HEADER_MIN_PX, nextHeight))
      );
      next = { collapsed: false, customHeightPx: clamped };
    }
    if (persist) {
      commitHeaderPref(next);
    } else {
      hasUserHeaderPrefRef.current = true;
      setHeaderPref(next);
    }
  };

  const handleSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const measuredHeight =
      headerRef.current?.getBoundingClientRect().height ??
      (headerPref.collapsed ? 40 : 180);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: measuredHeight,
      startCollapsed: headerPref.collapsed,
    };
    setIsResizingHeader(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
  };

  const handleSplitterPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawHeight = drag.startHeight + (e.clientY - drag.startY);
    if (drag.startCollapsed) {
      if (rawHeight >= HEADER_EXPAND_SNAP_PX) {
        const clamped = Math.round(
          Math.min(HEADER_MAX_PX, Math.max(HEADER_EXPAND_SNAP_PX, rawHeight))
        );
        commitHeaderPref({ collapsed: false, customHeightPx: clamped });
      } else {
        commitHeaderPref({ collapsed: true, customHeightPx: null });
      }
      return;
    }

    if (rawHeight < HEADER_COLLAPSE_SNAP_PX) {
      commitHeaderPref({ collapsed: true, customHeightPx: null });
    } else {
      const clamped = Math.round(
        Math.min(HEADER_MAX_PX, Math.max(HEADER_MIN_PX, rawHeight))
      );
      commitHeaderPref({ collapsed: false, customHeightPx: clamped });
    }
  };

  const finishSplitterDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsResizingHeader(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
  };

  const handleReview = async (rating: 1 | 2 | 3 | 4) => {
    if (reviewing) return;
    setReviewing(true);
    try {
      await reviewCard(plugin.id, card.id, rating);
      setLastRated(rating);
      if (reviewTimerRef.current !== null) window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = window.setTimeout(() => {
        setLastRated((curr) => (curr === rating ? null : curr));
      }, 2400);
    } finally {
      setReviewing(false);
    }
  };

  const handlePinSticky = async () => {
    const body = selectedText.trim() || card.summary || card.title;
    await addSticky(card.title, body, card.accent, plugin.id, card.id);
    setStickySaved(true);
    if (stickyTimerRef.current !== null) window.clearTimeout(stickyTimerRef.current);
    stickyTimerRef.current = window.setTimeout(() => setStickySaved(false), 1800);
  };

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 relative fill-paper">
      {/* Full-Screen Drag Shield so vertical resize across iframes never loses pointer events */}
      {isResizingHeader && (
        <div
          className="fixed inset-0 z-[60] cursor-row-resize select-none"
          aria-hidden="true"
        />
      )}

      {/* Compact 1-Row or Full Resizable Comic Sketchbook Card Header */}
      {headerPref.collapsed ? (
        <div
          ref={headerRef}
          data-testid="knowledge-header"
          data-collapsed="true"
          className="px-3 py-1.5 min-h-[40px] shrink-0 min-w-0 flex items-center justify-between gap-2 fill-paper"
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              className={`inline-flex items-center justify-center w-5 h-5 rounded-md border-[1.5px] border-current shrink-0 ${kindMeta.badgeFill}`}
              title={kindMeta.label}
            >
              <KindIcon className="w-3 h-3" />
            </span>
            <h1 className="text-sm font-black tracking-[-0.02em] leading-tight truncate min-w-0">
              {card.title}
            </h1>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!isDesktopViewport && (
              <button
                type="button"
                data-testid="mobile-font-scale-btn"
                data-font-scale={fontScale}
                onClick={cycleMobileFontScale}
                title={`${t('mobile.font.label')}: ${t(MOBILE_FONT_LABEL_KEY[fontScale])}`}
                aria-label={`${t('mobile.font.label')}: ${t(MOBILE_FONT_LABEL_KEY[fontScale])}`}
                className={`ink-btn px-2 py-0.5 min-h-[28px] min-w-[32px] text-[11px] font-black inline-flex items-center justify-center cursor-pointer shrink-0 ${
                  fontScale === 'normal' ? 'fill-paper' : 'fill-sky'
                }`}
              >
                {MOBILE_FONT_PILL_LABEL[fontScale]}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handlePinSticky()}
              className={`ink-btn px-2 py-0.5 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                stickySaved ? 'fill-mint' : 'fill-cream'
              }`}
              title={
                selectedText
                  ? t('knowledge.pinSelectedTitle')
                  : t('knowledge.pinSummaryTitle')
              }
              aria-label={t('knowledge.pinSticky')}
            >
              {stickySaved ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : (
                <StickyNote className="w-3 h-3 shrink-0" />
              )}
              <span className="hidden sm:inline">
                {stickySaved ? t('knowledge.pinned') : t('knowledge.pinSticky')}
              </span>
            </button>
            <button
              type="button"
              data-testid="knowledge-header-toggle"
              onClick={toggleHeaderCollapsed}
              title={t('knowledge.headerExpandTitle')}
              aria-label={t('knowledge.headerExpand')}
              className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>{t('knowledge.headerExpand')}</span>
              <ChevronDown className="w-3 h-3 shrink-0" />
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={headerRef}
          data-testid="knowledge-header"
          data-collapsed="false"
          style={
            headerPref.customHeightPx !== null
              ? { height: `${headerPref.customHeightPx}px` }
              : undefined
          }
          className={`px-3 pt-2.5 pb-2 shrink-0 min-w-0 space-y-2 ${
            headerPref.customHeightPx !== null ? 'max-h-[65%]' : 'max-h-[38%]'
          } overflow-y-auto overflow-x-hidden ink-scroll`}
        >
          {/* Top Meta Strip + Pin Sticky + Collapse Button */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current text-[11px] font-black fill-${card.accent}`}
              >
                #{card.tag || t('knowledge.defaultTag')}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current text-[11px] font-black ${kindMeta.badgeFill}`}
              >
                <KindIcon className="w-3 h-3" />
                {kindMeta.label}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-current/50 fill-paper text-[11px] font-extrabold">
                <Clock className="w-3 h-3" />
                {card.estimatedMinutes} min
              </span>
              {card.fsrs && (
                <span className="text-[11px] font-bold opacity-70">
                  {card.fsrs.reps > 0
                    ? t('knowledge.reviewedCount', { count: card.fsrs.reps })
                    : t('knowledge.newCard')}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!isDesktopViewport && (
                <button
                  type="button"
                  data-testid="mobile-font-scale-btn"
                  data-font-scale={fontScale}
                  onClick={cycleMobileFontScale}
                  title={`${t('mobile.font.label')}: ${t(MOBILE_FONT_LABEL_KEY[fontScale])}`}
                  aria-label={`${t('mobile.font.label')}: ${t(MOBILE_FONT_LABEL_KEY[fontScale])}`}
                  className={`ink-btn px-2 py-1 min-h-[28px] min-w-[32px] text-[11px] font-black inline-flex items-center justify-center cursor-pointer shrink-0 ${
                    fontScale === 'normal' ? 'fill-paper' : 'fill-sky'
                  }`}
                >
                  {MOBILE_FONT_PILL_LABEL[fontScale]}
                </button>
              )}
              {card.renderKind !== 'interactive-html' && (
                <CardRevisionPopover
                  pluginId={plugin.id}
                  cardId={card.id}
                  updatedAt={card.updatedAt}
                  content={card.content}
                  hideWhenEmpty
                  size="sm"
                />
              )}
              <button
                type="button"
                onClick={() => void handlePinSticky()}
                className={`ink-btn px-2.5 py-1 text-xs font-black inline-flex items-center gap-1 cursor-pointer ${
                  stickySaved ? 'fill-mint' : 'fill-cream'
                }`}
                title={
                  selectedText
                    ? t('knowledge.pinSelectedTitle')
                    : t('knowledge.pinSummaryTitle')
                }
              >
                {stickySaved ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {t('knowledge.pinned')}
                  </>
                ) : (
                  <>
                    <StickyNote className="w-3.5 h-3.5" />
                    {t('knowledge.pinSticky')}
                  </>
                )}
              </button>
              <button
                type="button"
                data-testid="knowledge-header-toggle"
                onClick={toggleHeaderCollapsed}
                title={t('knowledge.headerCollapseTitle')}
                aria-label={t('knowledge.headerCollapse')}
                className="ink-btn fill-paper px-2 py-1 text-xs font-black inline-flex items-center gap-0.5 cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          </div>

          {/* Heavy Bold Card Title + Summary */}
          <div>
            <h1 className="text-lg sm:text-[22px] font-black tracking-[-0.02em] leading-tight">
              {card.title}
            </h1>
            {card.summary && (
              <p className="text-xs font-bold opacity-75 mt-0.5 leading-snug">
                {card.summary}
              </p>
            )}
          </div>

          {/* Memory Consolidation (FSRS) 4-Button Quick Review Strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-1">
              <span
                title={t('knowledge.fsrsTooltip')}
                className="text-[11px] font-black opacity-80 mr-0.5 cursor-help underline decoration-dotted underline-offset-2"
              >
                {t('knowledge.fsrsLabel')}
              </span>
              {FSRS_RATINGS.map((item) => {
                const active = lastRated === item.rating;
                return (
                  <button
                    key={item.rating}
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleReview(item.rating)}
                    className={`px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[11px] font-black transition-[transform,opacity,box-shadow] cursor-pointer ${
                      item.fillClass
                    } ${
                      active
                        ? 'shadow-[2px_2px_0_var(--shadow-ink)] -translate-y-[1px]'
                        : 'opacity-90 hover:opacity-100 hover:-translate-y-[1px]'
                    }`}
                  >
                    {t(item.labelKey)}({item.rating})
                  </button>
                );
              })}
            </div>
            {lastRated !== null && (
              <span className="text-[11px] font-black em-green">
                ✓ {formatNextReviewHint(card, locale)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Tactile Horizontal Drag Splitter (Resize Header Vertically / Double-Tap Collapse) */}
      {isDesktopViewport ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('knowledge.headerSplitterAria')}
          title={t('knowledge.headerSplitterTitle')}
          data-testid="knowledge-header-splitter"
          onPointerDown={handleSplitterPointerDown}
          onPointerMove={handleSplitterPointerMove}
          onPointerUp={finishSplitterDrag}
          onPointerCancel={finishSplitterDrag}
          onDoubleClick={toggleHeaderCollapsed}
          className={`h-3 shrink-0 cursor-row-resize select-none touch-none flex items-center justify-center border-t border-current/20 border-b-2 border-b-current transition-colors group ${
            isResizingHeader
              ? 'fill-cream'
              : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
          }`}
        >
          <span
            className={`w-10 h-1 rounded-full transition-colors ${
              isResizingHeader
                ? 'bg-current'
                : 'bg-current/35 group-hover:bg-current/80'
            }`}
          />
        </div>
      ) : (
        <div
          data-testid="knowledge-header-splitter"
          className="shrink-0 border-t border-current/20 border-b-2 border-b-current bg-[var(--bg-muted)]"
        >
          <DragResizeHandle
            direction="down"
            currentHeight={
              headerPref.collapsed
                ? HEADER_COLLAPSED_HEIGHT_PX
                : (headerPref.customHeightPx ?? measuredHeaderHeight)
            }
            minHeight={HEADER_COLLAPSED_HEIGHT_PX}
            maxHeight={HEADER_MAX_PX}
            snapPoints={MOBILE_HEADER_SNAP_POINTS}
            onResize={(nextHeight) => applyMobileHeaderHeight(nextHeight, false)}
            onCommit={(finalHeight) => applyMobileHeaderHeight(finalHeight, true)}
            onDoubleTap={toggleHeaderCollapsed}
            ariaLabel={t('knowledge.headerSplitterAria')}
            className="min-h-[26px]"
          />
        </div>
      )}

      {/* Main Scrollable Card Body Resolved via Pluggable cardRendererRegistry */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 ink-scroll px-3 py-2.5 min-h-0 flex flex-col mobile-readable-prose">
        <CardRenderer
          plugin={plugin}
          card={card}
          onOpenAgentMobile={onOpenAgentMobile}
          onSelectionChange={setSelectedText}
        />
      </div>

      {/* Drop Target Dashed Ink Halo Overlay */}
      {isDropTarget && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--fill-sky) 86%, transparent)',
          }}
          className="pointer-events-none absolute inset-1.5 z-20 rounded-xl border-[2.5px] border-dashed border-current backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center"
        >
          <div className="ink-card fill-paper px-4 py-2.5 flex flex-col items-center gap-1">
            <BookOpen className="w-6 h-6" />
            <span className="text-sm font-black">{t('knowledge.dropTitle')}</span>
            <span className="text-xs font-bold opacity-80">
              {t('knowledge.dropHint')}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export const KnowledgeSurface = memo(KnowledgeSurfaceImpl, areKnowledgePropsEqual);

export default KnowledgeSurface;
