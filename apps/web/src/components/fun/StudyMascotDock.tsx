import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  CloudRain,
  Coffee,
  EyeOff,
  Flame,
  Loader2,
  Monitor,
  Pencil,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AccentToken } from '@learning-os/shared';
import * as api from '../../lib/api';
import type { AmbientSoundMode } from '../../lib/ambientAudio';
import { isDesktopApp } from '../../lib/desktop';
import {
  getMascotQuote,
  processCustomMascotFile,
  resolveActiveMascot,
} from '../../lib/mascots';
import { getStudyStampDef, STUDY_STAMP_DEFS } from '../../lib/studyStamps';
import { useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';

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
  // Desktop mascot / pet surfaces are strictly Electron desktop-app only.
  // Never mount store subscriptions, mood/stamp timers, or floating UI in web browsers or Capacitor APK.
  if (!isDesktopApp()) return null;
  return <DesktopStudyMascotDock />;
}

function DesktopStudyMascotDock() {
  const desktopMode = isDesktopApp();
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
  const settings = useOSStore((s) => s.settings);

  const setMascotEnabled = useOSStore((s) => s.setMascotEnabled);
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
  const [petChatInput, setPetChatInput] = useState('');
  const [petChatHistory, setPetChatHistory] = useState<
    Array<{ role: 'user' | 'assistant'; content: string }>
  >([]);
  const [petChatSending, setPetChatSending] = useState(false);
  const [petChatError, setPetChatError] = useState<string | null>(null);

  const petAiEnabled = Boolean(settings?.petAi?.enabled);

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
    if (!desktopMode) return;
    setCustomNameDraft(customMascot?.name ?? '');
  }, [desktopMode, customMascot?.name]);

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
    if (!desktopMode || !mascotEnabled) return;
    if (mascotMood.seq === 0 || mascotMood.seq === lastMoodSeqRef.current) return;
    lastMoodSeqRef.current = mascotMood.seq;
    const text =
      mascotMood.customQuote || getMascotQuote(mascotId, mascotMood.mood, locale);
    showBubble(text, mascotMood.mood === 'thinking' ? 3500 : 4800);
  }, [desktopMode, mascotEnabled, mascotMood, mascotId, locale]);

  // Celebrate newly unlocked stamp inside speech bubble
  useEffect(() => {
    if (!desktopMode || !mascotEnabled || !recentUnlockedStampId) return;
    const def = getStudyStampDef(recentUnlockedStampId);
    if (def) {
      showBubble(
        t('fun.mascot.stampUnlockedBubble', { title: def.title[locale] }),
        5500,
      );
    }
  }, [desktopMode, mascotEnabled, recentUnlockedStampId, locale, t]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!desktopMode || !popoverOpen) return;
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
  }, [desktopMode, popoverOpen]);

  // Strictly Electron desktop-app only; zero duplicate mascots when native floating Desktop Pet is open.
  if (!desktopMode || !mascotEnabled || desktopPetOpen) return null;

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

  const handleSendPetChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = petChatInput.trim();
    if (!message || petChatSending || !petAiEnabled) return;

    setPetChatInput('');
    setPetChatError(null);
    setPetChatSending(true);
    const prevHistory = petChatHistory.slice(-6);
    setPetChatHistory((prev) => [...prev.slice(-5), { role: 'user', content: message }]);

    try {
      const state = useOSStore.getState();
      const activePlugin = state.plugins.find((p) => p.id === state.activePluginId);
      const activeCard = activePlugin?.cards.find((c) => c.id === state.activeCardId);
      const cardSnippet = activeCard
        ? (activeCard.summary || activeCard.content || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 180)
        : undefined;

      const res = await api.petChat({
        message,
        trigger: 'chat',
        locale,
        context:
          activePlugin || activeCard
            ? {
                pluginName: activePlugin?.name,
                cardTitle: activeCard?.title,
                cardSnippet,
              }
            : undefined,
        history: prevHistory,
      });

      if (res.reply) {
        setPetChatHistory((prev) => [
          ...prev.slice(-5),
          { role: 'assistant', content: res.reply },
        ]);
      }
      if (!res.ok && res.error) {
        setPetChatError(res.error);
      }
    } catch (err) {
      setPetChatError(
        err instanceof Error && err.message ? err.message : t('fun.petAi.miniChatError'),
      );
    } finally {
      setPetChatSending(false);
    }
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
        className="fixed bottom-[70px] right-3 md:bottom-[64px] md:right-3 z-30 flex flex-col items-end gap-1.5 pointer-events-none"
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
          className={`pointer-events-auto relative h-10 w-10 md:h-11 md:w-11 rounded-2xl border-2 border-[var(--ink)] p-0.5 shadow-[3px_3px_0_var(--shadow-ink)] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 overflow-visible ${accentFill(
            activeMascot.accent,
          )}`}
        >
          {activeMascot.imageSrc ? (
            <img
              src={activeMascot.imageSrc}
              alt={activeMascot.name}
              className="h-full w-full rounded-[12px] object-contain select-none pointer-events-none"
              draggable={false}
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center rounded-[12px]">
              <PluginIcon kind="spark" className="h-8 w-8" />
            </span>
          )}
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
            className="fixed bottom-[118px] right-3 md:bottom-[116px] md:right-3 z-40 w-[332px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-134px)] overflow-y-auto ink-scroll ink-box flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] fill-cream px-3 py-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {activeMascot.imageSrc ? (
                  <img
                    src={activeMascot.imageSrc}
                    alt={activeMascot.name}
                    className="h-8 w-8 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] object-contain p-0.5 shrink-0"
                  />
                ) : (
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] shrink-0">
                    <PluginIcon kind="spark" className="h-6 w-6" />
                  </span>
                )}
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

              {/* Custom Local Transparent Mascot Slot (Clean Empty Default) */}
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

                {customMascot ? (
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-2.5 space-y-2 shadow-[2px_2px_0_var(--shadow-ink)] min-w-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={customMascot.imageSrc}
                        alt={customMascot.name}
                        className="h-14 w-14 rounded-xl object-contain p-0.5 bg-[var(--bg-surface)]/85 border-[1.5px] border-[var(--ink)] shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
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
                          className="ink-input w-full min-w-0 px-2 py-1 text-xs"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={uploading}
                            onClick={() => fileInputRef.current?.click()}
                            className="ink-btn bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px]"
                          >
                            <Upload className="w-3 h-3" />
                            <span>{t('fun.mascot.customReplaceBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomMascot(null);
                              setUploadError(null);
                            }}
                            className="ink-btn fill-coral px-2 py-0.5 text-[10.5px]"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{t('fun.mascot.customClearBtn')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="mascot-empty-upload-slot"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-xl border-2 border-dashed border-[var(--ink)]/65 bg-[var(--bg-paper)] hover:border-[var(--ink)] hover:bg-[var(--fill-cream)] p-3 flex flex-col items-center justify-center gap-1.5 text-center transition-colors min-w-0"
                  >
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink)]/50 bg-[var(--bg-surface)]">
                      <Upload className="w-4 h-4 text-[var(--ink-soft)]" />
                    </span>
                    <span className="text-xs font-black leading-tight">
                      {t('fun.mascot.emptySlotTitle')}
                    </span>
                    <span className="text-[10.5px] font-bold leading-snug text-[var(--ink-soft)]">
                      {t('fun.mascot.emptySlotDesc')}
                    </span>
                  </button>
                )}

                {uploadError && (
                  <p className="text-[11px] font-black text-[var(--em-red)] break-words">
                    {uploadError}
                  </p>
                )}
              </div>

              {/* Opt-in AI Pet Mini Chat (only rendered when AI Pet is explicitly enabled) */}
              {petAiEnabled && (
                <div
                  data-testid="mascot-mini-chat"
                  className="border-t-2 border-dashed border-[var(--ink-muted)] pt-2.5 space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fun.petAi.miniChatTitle')}</span>
                    </span>
                    {petChatHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPetChatHistory([]);
                          setPetChatError(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--ink-muted)] bg-[var(--bg-paper)] px-1.5 py-0.5 text-[10px] font-black text-[var(--ink-soft)] hover:border-[var(--ink)]"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                        <span>{t('fun.petAi.miniChatClear')}</span>
                      </button>
                    )}
                  </div>

                  {petChatHistory.length === 0 ? (
                    <p className="rounded-lg border-[1.5px] border-dashed border-[var(--ink-muted)] bg-[var(--bg-paper)] px-2.5 py-1.5 text-[10.5px] font-bold leading-snug text-[var(--ink-soft)] break-words">
                      {t('fun.petAi.miniChatEmpty')}
                    </p>
                  ) : (
                    <div className="max-h-32 overflow-y-auto ink-scroll space-y-1.5 pr-0.5">
                      {petChatHistory.map((item, idx) => (
                        <div
                          key={`${item.role}-${idx}`}
                          className={`rounded-xl border-[1.5px] border-[var(--ink)] px-2.5 py-1.5 text-[11px] font-bold leading-snug break-words ${
                            item.role === 'user'
                              ? 'fill-cream ml-5'
                              : 'bg-[var(--bg-paper)] mr-3'
                          }`}
                        >
                          {item.content}
                        </div>
                      ))}
                      {petChatSending && (
                        <div className="inline-flex items-center gap-1.5 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-paper)] px-2.5 py-1 text-[10.5px] font-bold text-[var(--ink-soft)]">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>...</span>
                        </div>
                      )}
                    </div>
                  )}

                  {petChatError && (
                    <p className="text-[10.5px] font-black text-[var(--em-red)] break-words">
                      {petChatError}
                    </p>
                  )}

                  <form
                    onSubmit={(e) => void handleSendPetChat(e)}
                    className="flex items-center gap-1.5 min-w-0"
                  >
                    <input
                      type="text"
                      value={petChatInput}
                      onChange={(e) => setPetChatInput(e.target.value)}
                      disabled={petChatSending}
                      maxLength={300}
                      placeholder={t('fun.petAi.miniChatPlaceholder')}
                      className="ink-input flex-1 min-w-0 px-2.5 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={petChatSending || !petChatInput.trim()}
                      aria-label={t('fun.petAi.miniChatSendAria')}
                      className="ink-btn fill-mint p-1.5 shrink-0"
                    >
                      {petChatSending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </form>
                </div>
              )}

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
                        className={`rounded-lg border-[1.5px] border-[var(--ink)] px-1.5 py-1.5 text-[10.5px] font-black flex flex-col items-center justify-center gap-0.5 transition-colors min-w-0 ${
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
