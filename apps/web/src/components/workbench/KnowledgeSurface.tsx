import { memo, useEffect, useRef, useState } from 'react';
import type {
  AppLocale,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  BookOpen,
  Check,
  Clock,
  StickyNote,
} from 'lucide-react';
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

function KnowledgeSurfaceImpl({
  plugin,
  card,
  isDropTarget = false,
  onOpenAgentMobile,
}: KnowledgeSurfaceProps) {
  const { locale, t } = useWorkbenchI18n();
  const [selectedText, setSelectedText] = useState('');
  const [stickySaved, setStickySaved] = useState(false);
  const [lastRated, setLastRated] = useState<1 | 2 | 3 | 4 | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const reviewTimerRef = useRef<number | null>(null);
  const stickyTimerRef = useRef<number | null>(null);

  const reviewCard = useOSStore((s) => s.reviewCard);
  const addSticky = useOSStore((s) => s.addSticky);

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
      {/* Compact Comic Sketchbook Card Header */}
      <div className="px-3 pt-2.5 pb-2 border-b-2 border-current shrink-0 min-w-0 space-y-2">
        {/* Top Meta Strip + Pin Sticky Button */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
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
                  className={`px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[11px] font-black transition-all cursor-pointer ${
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

      {/* Main Scrollable Card Body Resolved via Pluggable cardRendererRegistry */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 ink-scroll px-3 py-2.5 min-h-0 flex flex-col">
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
