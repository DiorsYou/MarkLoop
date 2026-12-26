import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppLocale, CardRevision, KnowledgeCard } from '@learning-os/shared';
import { Check, History, Loader2, RotateCcw, X } from 'lucide-react';
import { listCardRevisions, rollbackCardRevision } from '../../lib/api';
import { useOSStore } from '../../store/useOSStore';
import { tWorkbench, useWorkbenchI18n } from './workbenchI18n';

interface CardRevisionPopoverProps {
  pluginId: string;
  cardId: string;
  /** Used as O(1) reference dependencies to silently refresh the revision count after edits/patches. */
  updatedAt?: string;
  content?: string;
  /** When true, renders nothing until at least one revision snapshot exists. */
  hideWhenEmpty?: boolean;
  /** Optional hook invoked right after a successful rollback. */
  onRolledBack?: (card: KnowledgeCard) => void;
  /** Slightly larger padding for KnowledgeSurface header alignment. */
  size?: 'xs' | 'sm';
}

function formatRevisionTime(iso: string, locale: AppLocale): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso || '';
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (sameDay) {
    return tWorkbench(locale, 'revision.todayTime', {
      time: `${hhmm}:${pad(date.getSeconds())}`,
    });
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hhmm}`;
}

function sortRevisionsDesc(list: CardRevision[]): CardRevision[] {
  return [...list].sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  );
}

export function CardRevisionPopover({
  pluginId,
  cardId,
  updatedAt,
  content,
  hideWhenEmpty = false,
  onRolledBack,
  size = 'xs',
}: CardRevisionPopoverProps) {
  const { locale, t } = useWorkbenchI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [revisions, setRevisions] = useState<CardRevision[]>([]);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rolledBackNotice, setRolledBackNotice] = useState(false);

  const loadRevisions = useCallback(
    async (showSpinner: boolean) => {
      if (!pluginId || !cardId) return;
      if (showSpinner) {
        setLoading(true);
      }
      setError(null);
      try {
        const list = await listCardRevisions(pluginId, cardId);
        setRevisions(sortRevisionsDesc(list));
      } catch (err) {
        if (showSpinner) {
          setError(
            err instanceof Error ? err.message : t('revision.loadFailed')
          );
        }
      } finally {
        if (showSpinner) {
          setLoading(false);
        }
      }
    },
    [pluginId, cardId, t]
  );

  // Reset popover state on card change
  useEffect(() => {
    setOpen(false);
    setError(null);
    setRolledBackNotice(false);
  }, [pluginId, cardId]);

  // Silently fetch revision list on mount & whenever content updates
  useEffect(() => {
    let cancelled = false;
    void listCardRevisions(pluginId, cardId)
      .then((list) => {
        if (!cancelled) {
          setRevisions(sortRevisionsDesc(list));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRevisions([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pluginId, cardId, updatedAt, content]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(340, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < 220 && rect.top > spaceBelow;
    const top = placeAbove ? Math.max(12, rect.top - 6) : Math.min(window.innerHeight - 12, rect.bottom + 6);
    setPopoverPos({ top, left, width, placeAbove });
  }, []);

  // Dismiss on outside click, iframe click, or Escape (captured before fullscreen Esc) + keep anchored on scroll/resize
  useEffect(() => {
    if (!open) return;

    updatePopoverPosition();

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleWindowBlur = () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
    };
  }, [open, updatePopoverPosition]);

  const handleToggle = () => {
    const nextOpen = !open;
    if (nextOpen) {
      updatePopoverPosition();
      void loadRevisions(true);
    }
    setOpen(nextOpen);
  };

  const handleRollback = async (revision: CardRevision) => {
    if (rollingBackId) return;
    setRollingBackId(revision.revisionId);
    setError(null);
    try {
      const restored = await rollbackCardRevision(
        pluginId,
        cardId,
        revision.revisionId
      );
      await useOSStore.getState().refreshVault();
      onRolledBack?.(restored);
      setOpen(false);
      setRolledBackNotice(true);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      noticeTimerRef.current = window.setTimeout(() => {
        setRolledBackNotice(false);
      }, 2200);
      void loadRevisions(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('revision.rollbackFailed')
      );
    } finally {
      setRollingBackId(null);
    }
  };

  if (hideWhenEmpty && !open && !rolledBackNotice && revisions.length === 0) {
    return null;
  }

  const buttonPadding = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-2 py-1 text-[11px]';
  const iconSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-3 h-3';

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        className={`ink-btn ${buttonPadding} font-black inline-flex items-center gap-1 cursor-pointer ${
          rolledBackNotice
            ? 'fill-mint'
            : open
              ? 'fill-cream'
              : 'fill-paper'
        }`}
        title={t('revision.buttonTitle')}
      >
        {rolledBackNotice ? (
          <>
            <Check className={iconSize} />
            {t('revision.restored')}
          </>
        ) : (
          <>
            <History className={iconSize} />
            {t('revision.button')}
            {revisions.length > 0 && (
              <span className="px-1 rounded border border-current/45 fill-cream text-[10px] leading-tight font-mono font-black">
                {revisions.length}
              </span>
            )}
          </>
        )}
      </button>

      {open &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={t('revision.dialogLabel')}
            style={{
              position: 'fixed',
              top: popoverPos.top,
              left: popoverPos.left,
              width: popoverPos.width,
              transform: popoverPos.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="z-[80] ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]"
          >
            <div className="px-2.5 py-1.5 border-b-2 border-current fill-cream flex items-center justify-between gap-2">
              <span className="text-[11px] font-black inline-flex items-center gap-1">
                <History className="w-3.5 h-3.5 shrink-0" />
                {t('revision.dialogTitle')}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('revision.close')}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-2 space-y-1.5 max-h-[264px] overflow-y-auto ink-scroll">
              {error && (
                <div className="rounded-lg border-[1.5px] border-current fill-coral px-2 py-1.5 text-[11px] font-black leading-snug">
                  {error}
                </div>
              )}

              {loading ? (
                <div className="py-5 flex items-center justify-center gap-1.5 text-[11px] font-bold opacity-75">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('revision.loading')}
                </div>
              ) : revisions.length === 0 ? (
                <div className="py-4 px-2 text-center text-[11px] font-bold opacity-75 leading-relaxed">
                  {t('revision.empty')}
                </div>
              ) : (
                revisions.map((rev, idx) => {
                  const isRolling = rollingBackId === rev.revisionId;
                  return (
                    <div
                      key={rev.revisionId}
                      className="rounded-xl border-[1.5px] border-current/70 bg-[var(--bg-muted)] p-2 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            {idx === 0 && (
                              <span className="px-1 py-[1px] rounded border border-current/60 fill-sky text-[9px] font-black shrink-0">
                                {t('revision.latest')}
                              </span>
                            )}
                            <span className="text-[11px] font-black truncate">
                              {rev.reason || t('revision.autoBackup')}
                            </span>
                          </div>
                          <div className="text-[10px] font-bold opacity-65 mt-0.5">
                            {formatRevisionTime(rev.createdAt, locale)}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={Boolean(rollingBackId)}
                          onClick={() => void handleRollback(rev)}
                          className="ink-btn fill-mint px-2 py-0.5 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 disabled:opacity-50 cursor-pointer"
                          title={t('revision.restoreTitle')}
                        >
                          {isRolling ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              {t('revision.restoring')}
                            </>
                          ) : (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              {t('revision.restore')}
                            </>
                          )}
                        </button>
                      </div>

                      {rev.title && (
                        <div className="text-[10.5px] font-bold opacity-80 truncate">
                          {rev.title}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default CardRevisionPopover;
