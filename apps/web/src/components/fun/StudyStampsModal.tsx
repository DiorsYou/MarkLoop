import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Award, Flame, X } from 'lucide-react';
import type { AccentToken } from '@learning-os/shared';
import { getStampProgress, STUDY_STAMP_DEFS, type StudyStampId } from '../../lib/studyStamps';
import { useOsI18n } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';

function stampAccentFill(accent: AccentToken): string {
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

function StampGlyph({ id, unlocked }: { id: StudyStampId; unlocked: boolean }) {
  const stroke = unlocked ? 'currentColor' : 'var(--ink-muted)';
  switch (id) {
    case 'first_step':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r="26"
            fill="none"
            stroke={stroke}
            strokeWidth="2.8"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <circle cx="32" cy="32" r="20" fill="none" stroke={stroke} strokeWidth="1.5" />
          <path
            d="M22 41 L38 21 L44 26 L28 46 L20 47 Z"
            fill={unlocked ? '#FFE77A' : 'none'}
            stroke={stroke}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path d="M35 24 L41 29" stroke={stroke} strokeWidth="2.2" />
        </svg>
      );
    case 'streak_3':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <rect
            x="7"
            y="10"
            width="50"
            height="44"
            rx="10"
            fill="none"
            stroke={stroke}
            strokeWidth="2.8"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path
            d="M32 18 C37 25 43 29 41 38 C39 44 25 44 23 38 C21 31 27 26 32 18 Z"
            fill={unlocked ? '#9EF0C7' : 'none'}
            stroke={stroke}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <text
            x="32"
            y="38"
            textAnchor="middle"
            fontSize="12"
            fontWeight="900"
            fill={stroke}
          >
            3
          </text>
        </svg>
      );
    case 'streak_7':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <polygon
            points="32,6 39,18 53,19 44,30 48,44 32,38 16,44 20,30 11,19 25,18"
            fill={unlocked ? '#FFC1B3' : 'none'}
            stroke={stroke}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <text
            x="32"
            y="35"
            textAnchor="middle"
            fontSize="14"
            fontWeight="900"
            fill={stroke}
          >
            7d
          </text>
        </svg>
      );
    case 'plan_hunter':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <rect
            x="10"
            y="10"
            width="44"
            height="44"
            rx="11"
            fill={unlocked ? '#AEDDFE' : 'none'}
            stroke={stroke}
            strokeWidth="2.6"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path
            d="M21 33 L29 41 L44 23"
            fill="none"
            stroke={stroke}
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'review_master':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r="25"
            fill={unlocked ? '#E8DDFD' : 'none'}
            stroke={stroke}
            strokeWidth="2.6"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path
            d="M44 26 A14 14 0 1 0 44 38"
            fill="none"
            stroke={stroke}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <polygon points="44,18 47,28 37,26" fill={stroke} />
        </svg>
      );
    case 'focus_iron':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <circle
            cx="32"
            cy="35"
            r="20"
            fill={unlocked ? '#FDF0C4' : 'none'}
            stroke={stroke}
            strokeWidth="2.6"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path d="M26 11 H38 M32 11 V15" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
          <path d="M32 35 V24 M32 35 L40 39" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'mascot_pal':
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <circle
            cx="32"
            cy="34"
            r="20"
            fill={unlocked ? '#D4F3E4' : 'none'}
            stroke={stroke}
            strokeWidth="2.6"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path d="M18 22 L15 11 L26 16" fill={unlocked ? '#D4F3E4' : 'none'} stroke={stroke} strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M46 22 L49 11 L38 16" fill={unlocked ? '#D4F3E4' : 'none'} stroke={stroke} strokeWidth="2.4" strokeLinejoin="round" />
          <circle cx="25" cy="33" r="2.2" fill={stroke} />
          <circle cx="39" cy="33" r="2.2" fill={stroke} />
          <path d="M27 40 Q32 45 37 40" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'harness_explorer':
    default:
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r="25"
            fill={unlocked ? '#D4ECFD' : 'none'}
            stroke={stroke}
            strokeWidth="2.6"
            strokeDasharray={unlocked ? undefined : '4 4'}
          />
          <path
            d="M32 14 L36 28 L50 32 L36 36 L32 50 L28 36 L14 32 L28 28 Z"
            fill={unlocked ? '#FFE77A' : 'none'}
            stroke={stroke}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export function StudyStampsModal() {
  const { locale, t } = useOsI18n();
  const stampsOpen = useOSStore((s) => s.stampsOpen);
  const setStampsOpen = useOSStore((s) => s.setStampsOpen);
  const stats = useOSStore((s) => s.studyStampStats);

  useEffect(() => {
    if (!stampsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setStampsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [stampsOpen, setStampsOpen]);

  const unlockedSet = new Set(stats.unlockedStamps);

  return (
    <AnimatePresence>
      {stampsOpen && (
        <motion.div
          key="stamps-backdrop"
          data-no-ai-context="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={() => setStampsOpen(false)}
          className="fixed inset-0 z-[65] flex items-center justify-center p-3"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="stamps-dialog"
            data-testid="study-stamps-modal"
            data-no-ai-context="true"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box w-full max-w-xl max-h-[88dvh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2 border-b-2 border-[var(--ink)] fill-cream px-4 py-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-black tracking-tight flex items-center gap-1.5">
                  <Award className="w-4 h-4 stroke-[2.5] shrink-0" />
                  <span>{t('fun.stamps.modalTitle')}</span>
                </h2>
                <p className="text-[11.5px] font-bold text-[var(--ink-soft)] mt-0.5">
                  {t('fun.stamps.modalSubtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStampsOpen(false)}
                aria-label={t('common.close')}
                className="ink-btn p-1 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div
              className="flex-1 min-h-0 overflow-y-auto ink-scroll ink-scroll-stable p-3.5 space-y-3 bg-[var(--bg-paper)]"
              style={{ scrollbarGutter: 'stable' }}
            >
              {/* Compact Local Stats Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-2.5 py-2 text-center shadow-[2px_2px_0_var(--shadow-ink)]">
                  <div className="text-lg font-black leading-none flex items-center justify-center gap-1">
                    <Flame className="w-4 h-4" />
                    <span>{stats.streakDays}</span>
                  </div>
                  <p className="mt-1 text-[10.5px] font-extrabold">
                    {t('fun.stamps.statStreak')}
                  </p>
                </div>
                <div className="rounded-xl border-2 border-[var(--ink)] fill-lilac px-2.5 py-2 text-center shadow-[2px_2px_0_var(--shadow-ink)]">
                  <div className="text-lg font-black leading-none">
                    {stats.reviewsCompleted}
                  </div>
                  <p className="mt-1 text-[10.5px] font-extrabold">
                    {t('fun.stamps.statReviews')}
                  </p>
                </div>
                <div className="rounded-xl border-2 border-[var(--ink)] fill-sky px-2.5 py-2 text-center shadow-[2px_2px_0_var(--shadow-ink)]">
                  <div className="text-lg font-black leading-none">
                    {stats.plansCompleted}
                  </div>
                  <p className="mt-1 text-[10.5px] font-extrabold">
                    {t('fun.stamps.statPlans')}
                  </p>
                </div>
                <div className="rounded-xl border-2 border-[var(--ink)] fill-mint px-2.5 py-2 text-center shadow-[2px_2px_0_var(--shadow-ink)]">
                  <div className="text-lg font-black leading-none">
                    {stats.focusCompleted}
                  </div>
                  <p className="mt-1 text-[10.5px] font-extrabold">
                    {t('fun.stamps.statFocus')}
                  </p>
                </div>
              </div>

              {/* 8 Vintage Hand-Drawn Rubber Stamps */}
              <div className="flex items-center justify-between text-xs font-black px-0.5">
                <span>{t('fun.stamps.stripTitle')}</span>
                <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]">
                  {t('fun.stamps.progress', {
                    unlocked: unlockedSet.size,
                    total: STUDY_STAMP_DEFS.length,
                  })}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {STUDY_STAMP_DEFS.map((stamp) => {
                  const unlocked = unlockedSet.has(stamp.id);
                  const progress = getStampProgress(stamp.id, stats);
                  return (
                    <div
                      key={stamp.id}
                      className={`rounded-2xl border-2 p-2.5 flex flex-col items-center text-center gap-1.5 min-w-0 transition-all ${
                        unlocked
                          ? `border-[var(--ink)] ${stampAccentFill(stamp.accent)} shadow-[3px_3px_0_var(--shadow-ink)]`
                          : 'border-dashed border-[var(--ink-muted)] bg-[var(--bg-surface)]/75 opacity-80'
                      }`}
                    >
                      <div
                        style={{
                          transform: unlocked ? `rotate(${stamp.tiltDeg}deg)` : undefined,
                        }}
                        className="py-0.5"
                      >
                        <StampGlyph id={stamp.id} unlocked={unlocked} />
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        <span
                          className={`rounded-md border px-1.5 py-0 text-[9.5px] font-black tracking-wide ${
                            unlocked
                              ? 'border-[var(--ink)] bg-[var(--bg-surface)]'
                              : 'border-[var(--ink-muted)] text-[var(--ink-muted)]'
                          }`}
                        >
                          {unlocked ? t('fun.stamps.unlockedTag') : t('fun.stamps.lockedTag')}
                        </span>
                        {!unlocked && (
                          <span
                            data-testid={`stamp-progress-${stamp.id}`}
                            className="rounded-md border border-[var(--ink-muted)] bg-[var(--bg-muted)] px-1.5 py-0 font-mono text-[9.5px] font-black text-[var(--ink-soft)]"
                          >
                            {progress.current} / {progress.target}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-black leading-tight break-words">
                        {stamp.title[locale]}
                      </p>
                      <p className="text-[10.5px] font-semibold leading-snug text-[var(--ink-soft)] break-words">
                        {stamp.criteria[locale]}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default StudyStampsModal;
