import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  CloudRain,
  Coffee,
  EyeOff,
  Flame,
  Monitor,
  Pencil,
  RotateCcw,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AccentToken } from '@learning-os/shared';
import type { AmbientSoundMode } from '../../lib/ambientAudio';
import { isDesktopApp } from '../../lib/desktop';
import {
  BUILTIN_MASCOTS,
  getMascotQuote,
  processCustomMascotFile,
  resolveActiveMascot,
} from '../../lib/mascots';
import { getStudyStampDef, STUDY_STAMP_DEFS } from '../../lib/studyStamps';
import { useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';

function accentFill(accent: AccentToken): string {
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

const AMBIENT_OPTIONS: Array<{
  mode: AmbientSoundMode;
  labelKey: OsMessageKey;
  fill: string;
}> = [
  { mode: 'off', labelKey: 'fun.ambient.off', fill: 'bg-[var(--bg-muted)]' },
  { mode: 'rain', labelKey: 'fun.ambient.rain', fill: 'fill-sky' },
  { mode: 'cafe', labelKey: 'fun.ambient.cafe', fill: 'fill-cream' },
  { mode: 'pencil', labelKey: 'fun.ambient.pencil', fill: 'fill-mint' },
];

export function StudyMascotDock() {
  const { locale, t } = useOsI18n();
  const mascotEnabled = useOSStore((s) => s.mascotEnabled);
  const mascotId = useOSStore((s) => s.mascotId);
  const customMascot = useOSStore((s) => s.customMascot);
  const desktopPetOpen = useOSStore((s) => s.desktopPetOpen);
  const ambientMode = useOSStore((s) => s.ambientMode);
  const ambientVolume = useOSStore((s) => s.ambientVolume);
  const studyStampStats = useOSStore((s) => s.studyStampStats);
  const mascotMood = useOSStore((s) => s.mascotMood);
  const recentUnlockedStampId = useOSStore((s) => s.recentUnlockedStampId);

  const setMascotEnabled = useOSStore((s) => s.setMascotEnabled);
  const setMascotId = useOSStore((s) => s.setMascotId);
  const setCustomMascot = useOSStore((s) => s.setCustomMascot);
  const launchDesktopPet = useOSStore((s) => s.launchDesktopPet);
  const setAmbientMode = useOSStore((s) => s.setAmbientMode);
  const setAmbientVolume = useOSStore((s) => s.setAmbientVolume);
  const setStampsOpen = useOSStore((s) => s.setStampsOpen);
  const clearRecentUnlockedStamp = useOSStore((s) => s.clearRecentUnlockedStamp);

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [customNameDraft, setCustomNameDraft] = useState(customMascot?.name ?? '');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const dockRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const lastMoodSeqRef = useRef(0);

  const activeMascot = useMemo(
    () => resolveActiveMascot(mascotId, customMascot, locale),
    [mascotId, customMascot, locale],
  );

  useEffect(() => {
    setCustomNameDraft(customMascot?.name ?? '');
  }, [customMascot?.name]);

  const showBubble = (text: string, durationMs = 4500) => {
    setBubbleText(text);
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = null;
      setBubbleText(null);
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
    };
  }, []);

  // Show speech bubble when mascot mood updates
  useEffect(() => {
    if (!mascotEnabled) return;
    if (mascotMood.seq === 0 || mascotMood.seq === lastMoodSeqRef.current) return;
    lastMoodSeqRef.current = mascotMood.seq;
    const text =
      mascotMood.customQuote || getMascotQuote(mascotId, mascotMood.mood, locale);
    showBubble(text, mascotMood.mood === 'thinking' ? 3500 : 4800);
  }, [mascotEnabled, mascotMood, mascotId, locale]);

  // Celebrate newly unlocked stamp inside speech bubble
  useEffect(() => {
    if (!mascotEnabled || !recentUnlockedStampId) return;
    const def = getStudyStampDef(recentUnlockedStampId);
    if (def) {
      showBubble(
        t('fun.mascot.stampUnlockedBubble', { title: def.title[locale] }),
        5500,
      );
    }
  }, [mascotEnabled, recentUnlockedStampId, locale, t]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        dockRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPopoverOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [popoverOpen]);

  // Zero duplicate mascots: when floating native Windows Desktop Pet is open, hide in-window dock
  const desktopMode = isDesktopApp();
  if (!mascotEnabled || (desktopMode && desktopPetOpen)) return null;

  const unlockedCount = studyStampStats.unlockedStamps.length;
  const totalStamps = STUDY_STAMP_DEFS.length;

  const handleToggleDock = () => {
    if (!popoverOpen) {
      setBubbleText(null);
      setUploadError(null);
    }
    setPopoverOpen((v) => !v);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      const dataUrl = await processCustomMascotFile(file);
      const nextName =
        customNameDraft.trim() ||
        file.name.replace(/\.[^.]+$/, '').slice(0, 18) ||
        t('fun.mascot.customBadge');
      setCustomMascot({ name: nextName, imageSrc: dataUrl });
      setCustomNameDraft(nextName);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INVALID_IMAGE_TYPE') {
        setUploadError(t('fun.mascot.customInvalidType'));
      } else if (code === 'IMAGE_TOO_LARGE') {
        setUploadError(t('fun.mascot.customTooLarge'));
      } else {
        setUploadError(t('fun.mascot.customFailed'));
      }
    } finally {
      setUploading(false);
    }
  };

  const handleCommitCustomName = () => {
    if (!customMascot) return;
    const cleaned = customNameDraft.trim();
    if (!cleaned || cleaned === customMascot.name) return;
    setCustomMascot({ name: cleaned.slice(0, 24), imageSrc: customMascot.imageSrc });
  };

  const renderAmbientIcon = (mode: AmbientSoundMode) => {
    switch (mode) {
      case 'rain':
        return <CloudRain className="w-3.5 h-3.5 shrink-0" />;
      case 'cafe':
        return <Coffee className="w-3.5 h-3.5 shrink-0" />;
      case 'pencil':
        return <Pencil className="w-3.5 h-3.5 shrink-0" />;
      case 'off':
      default:
        return <VolumeX className="w-3.5 h-3.5 shrink-0" />;
    }
  };

  return (
    <>
      {/* Bottom-Right Floating Mascot Trigger + Dismissible Comic Speech Bubble */}
      <div
        ref={dockRef}
        data-no-ai-context="true"
        className="fixed bottom-[70px] right-3 md:bottom-4 md:right-4 z-30 flex flex-col items-end gap-1.5 pointer-events-none"
      >
        <AnimatePresence>
          {bubbleText && !popoverOpen && (
            <motion.button
              key="mascot-speech-bubble"
              type="button"
              initial={{ opacity: 0, y: 8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.94 }}
              transition={{ type: 'spring', stiffness: 440, damping: 30 }}
              onClick={() => {
                setBubbleText(null);
                if (recentUnlockedStampId) {
                  clearRecentUnlockedStamp();
                }
              }}
              className="pointer-events-auto max-w-[220px] sm:max-w-[260px] rounded-2xl rounded-br-sm border-2 border-[var(--ink)] bg-[var(--bg-surface)] px-3 py-1.5 text-left text-[11.5px] font-extrabold leading-snug text-[var(--ink)] shadow-[3px_3px_0_var(--shadow-ink)] break-words"
            >
              <span className="mr-1 text-[10.5px] font-black text-[var(--ink-muted)]">
                {activeMascot.name}:
              </span>
              <span>{bubbleText}</span>
            </motion.button>
          )}
        </AnimatePresence>

        <button
          type="button"
          data-testid="mascot-dock-trigger"
          data-no-ai-context="true"
          onClick={handleToggleDock}
          aria-label={t('fun.mascot.dockAria')}
          title={activeMascot.name}
          className={`pointer-events-auto relative h-11 w-11 md:h-12 md:w-12 rounded-2xl border-2 border-[var(--ink)] p-0.5 shadow-[3px_3px_0_var(--shadow-ink)] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 overflow-visible ${accentFill(
            activeMascot.accent,
          )}`}
        >
          <img
            src={activeMascot.imageSrc}
            alt={activeMascot.name}
            className="h-full w-full rounded-[12px] object-contain select-none pointer-events-none"
            draggable={false}
          />
          {ambientMode !== 'off' && (
            <span
              title={t('fun.ambient.playingIndicator')}
              className="absolute -top-1.5 -left-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] fill-sky shadow-[1px_1px_0_var(--shadow-ink)]"
            >
              <Volume2 className="w-2.5 h-2.5" />
            </span>
          )}
          {recentUnlockedStampId && (
            <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full border-[1.5px] border-[var(--ink)] bg-[#C82829] animate-pulse" />
          )}
        </button>
      </div>

      {/* Viewport-Clamped Companion Popover */}
      <AnimatePresence>
        {popoverOpen && (
          <motion.aside
            ref={popoverRef}
            key="mascot-popover"
            data-testid="mascot-popover"
            data-no-ai-context="true"
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 430, damping: 32 }}
            className="fixed bottom-[122px] right-3 md:bottom-[72px] md:right-4 z-40 w-[332px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-146px)] overflow-y-auto ink-scroll ink-box flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] fill-cream px-3 py-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src={activeMascot.imageSrc}
                  alt={activeMascot.name}
                  className="h-8 w-8 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] object-contain p-0.5 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-black leading-tight truncate">
                    {activeMascot.name}
                  </p>
                  <p className="text-[10.5px] font-bold text-[var(--ink-soft)] truncate">
                    {activeMascot.tagline}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPopoverOpen(false);
                    setMascotEnabled(false);
                  }}
                  title={t('fun.mascot.hideTitle')}
                  className="ink-btn bg-[var(--bg-surface)] px-2 py-1 text-[10.5px]"
                >
                  <EyeOff className="w-3 h-3" />
                  <span>{t('fun.mascot.hideBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPopoverOpen(false)}
                  aria-label={t('common.close')}
                  className="ink-btn p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="p-3 space-y-3 bg-[var(--bg-surface)] min-w-0">
              {desktopMode && !desktopPetOpen && (
                <button
                  type="button"
                  data-testid="float-desktop-pet-btn"
                  title={t('fun.mascot.floatDesktopTitle')}
                  onClick={() => {
                    setPopoverOpen(false);
                    void launchDesktopPet();
                  }}
                  className="ink-btn fill-sky w-full px-3 py-1.5 text-xs"
                >
                  <Monitor className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('fun.mascot.floatDesktopBtn')}</span>
                </button>
              )}

              {/* Sleek 2-Slot Chooser: Built-in Quanquan + Custom Transparent PNG/WebP */}
              <div className="space-y-1.5 min-w-0">
                <p className="text-[11px] font-black text-[var(--ink-soft)]">
                  {t('fun.mascot.chooseTitle')}
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/webp,image/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />

                <div className="grid grid-cols-2 gap-2">
                  {/* Slot 1: Iconic Original Built-in Quanquan */}
                  {BUILTIN_MASCOTS.map((m) => {
                    const selected = !customMascot && mascotId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMascotId(m.id)}
                        title={m.tagline[locale]}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border-2 p-2 transition-all min-w-0 ${
                          selected
                            ? `border-[var(--ink)] ${accentFill(m.accent)} shadow-[2px_2px_0_var(--shadow-ink)]`
                            : 'border-[var(--ink)]/35 bg-[var(--bg-paper)] hover:border-[var(--ink)]'
                        }`}
                      >
                        <img
                          src={m.imageSrc}
                          alt={m.name[locale]}
                          className="h-16 w-16 rounded-xl object-contain p-0.5 bg-[var(--bg-surface)]/80 border border-[var(--ink)]/25"
                        />
                        <div className="w-full text-center min-w-0">
                          <span className="block truncate text-xs font-black leading-tight">
                            {m.name[locale]}
                          </span>
                          <span className="block truncate text-[10px] font-bold text-[var(--ink-soft)] mt-0.5">
                            {t('fun.mascot.builtinTag')}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  {/* Slot 2: Custom Transparent PNG/WebP Upload */}
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 p-2 transition-all min-w-0 ${
                      customMascot
                        ? 'border-[var(--ink)] fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                        : 'border-dashed border-[var(--ink)]/60 bg-[var(--bg-paper)] hover:border-[var(--ink)] hover:bg-[var(--fill-cream)]'
                    }`}
                  >
                    {customMascot ? (
                      <img
                        src={customMascot.imageSrc}
                        alt={customMascot.name}
                        className="h-16 w-16 rounded-xl object-contain p-0.5 bg-[var(--bg-surface)]/80 border border-[var(--ink)]/25"
                      />
                    ) : (
                      <span className="inline-flex h-16 w-16 items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink)]/45 bg-[var(--bg-surface)]/75">
                        <Upload className="w-5 h-5 text-[var(--ink-soft)]" />
                      </span>
                    )}
                    <div className="w-full text-center min-w-0">
                      <span className="block truncate text-xs font-black leading-tight">
                        {customMascot
                          ? customMascot.name
                          : t('fun.mascot.customUploadBtn')}
                      </span>
                      <span className="block truncate text-[10px] font-bold text-[var(--ink-soft)] mt-0.5">
                        {customMascot
                          ? t('fun.mascot.customReplaceBtn')
                          : t('fun.mascot.customUploadHint')}
                      </span>
                    </div>
                  </button>
                </div>

                {/* Custom Name & Reset Row (shown when a custom avatar is uploaded) */}
                {customMascot && (
                  <div className="pt-1 flex items-center gap-1.5 min-w-0">
                    <input
                      type="text"
                      value={customNameDraft}
                      onChange={(e) => setCustomNameDraft(e.target.value)}
                      onBlur={handleCommitCustomName}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      maxLength={24}
                      placeholder={t('fun.mascot.customNamePlaceholder')}
                      className="ink-input flex-1 min-w-0 px-2.5 py-1 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomMascot(null);
                        setUploadError(null);
                      }}
                      className="ink-btn fill-coral px-2 py-1 text-[11px] shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t('fun.mascot.customClearBtn')}</span>
                    </button>
                  </div>
                )}

                {uploadError && (
                  <p className="text-[11px] font-black text-[var(--em-red)] break-words">
                    {uploadError}
                  </p>
                )}
              </div>

              {/* Offline Ambience Audio Controls */}
              <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-2.5 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black flex items-center gap-1">
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{t('fun.ambient.title')}</span>
                  </span>
                  <span className="font-mono text-[10.5px] font-extrabold text-[var(--ink-muted)]">
                    {Math.round(ambientVolume * 100)}%
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {AMBIENT_OPTIONS.map((opt) => {
                    const active = ambientMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        onClick={() => setAmbientMode(opt.mode)}
                        className={`rounded-lg border-[1.5px] border-[var(--ink)] px-1.5 py-1.5 text-[10.5px] font-black flex flex-col items-center justify-center gap-0.5 transition-all min-w-0 ${
                          active
                            ? `${opt.fill} shadow-[2px_2px_0_var(--shadow-ink)]`
                            : 'bg-[var(--bg-paper)] hover:bg-[var(--fill-cream)]'
                        }`}
                      >
                        {renderAmbientIcon(opt.mode)}
                        <span className="truncate max-w-full leading-none">
                          {t(opt.labelKey)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(ambientVolume * 100)}
                  onChange={(e) => setAmbientVolume(Number(e.target.value) / 100)}
                  aria-label={t('fun.ambient.volumeAria')}
                  className="w-full accent-[#1E1D1B] cursor-pointer"
                />
              </div>

              {/* Vintage Study Stamps Strip */}
              <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2 py-0.5 text-[11px] font-black">
                    <Flame className="w-3 h-3" />
                    <span>
                      {t('fun.stamps.streakBadge', {
                        days: studyStampStats.streakDays,
                      })}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="open-stamps-btn"
                  onClick={() => {
                    setPopoverOpen(false);
                    setStampsOpen(true);
                  }}
                  className="ink-btn fill-mint px-2.5 py-1 text-xs"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>
                    {t('fun.stamps.openBtn', {
                      unlocked: unlockedCount,
                      total: totalStamps,
                    })}
                  </span>
                </button>
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}

export default StudyMascotDock;
