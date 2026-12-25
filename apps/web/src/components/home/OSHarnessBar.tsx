import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  FilePlus2,
  FolderPlus,
  Gauge,
  HardDrive,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
} from '../../lib/desktop';
import { useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';
import { SketchMarkdown } from '../common/SketchMarkdown';
import { PluginIcon } from '../icons/PluginIcons';

const STARTER_INTENT_KEYS: Array<{ labelKey: OsMessageKey; promptKey: OsMessageKey }> = [
  { labelKey: 'cmdBar.starter1.label', promptKey: 'cmdBar.starter1.prompt' },
  { labelKey: 'cmdBar.starter2.label', promptKey: 'cmdBar.starter2.prompt' },
  { labelKey: 'cmdBar.starter3.label', promptKey: 'cmdBar.starter3.prompt' },
];

type ReasoningEffort = 'low' | 'medium' | 'high';

const EFFORT_CYCLE: ReasoningEffort[] = ['low', 'medium', 'high'];
const EFFORT_LABEL_KEYS: Record<ReasoningEffort, OsMessageKey> = {
  low: 'cmdBar.effortLow',
  medium: 'cmdBar.effortMed',
  high: 'cmdBar.effortHigh',
};
const EFFORT_FILL: Record<ReasoningEffort, string> = {
  low: 'bg-[var(--bg-surface)]',
  medium: 'fill-sky',
  high: 'fill-lilac',
};

function getPathLeaf(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export function OSHarnessBar() {
  const { t } = useOsI18n();
  const osCommandState = useOSStore((s) => s.osCommandState);
  const settings = useOSStore((s) => s.settings);
  const defaultEffort = useOSStore((s) => s.preferences.defaultReasoningEffort);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const abortOSCommand = useOSStore((s) => s.abortOSCommand);
  const clearOSCommand = useOSStore((s) => s.clearOSCommand);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  const primaryModelName = settings?.primary.model?.trim() || '';

  const [input, setInput] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(defaultEffort);
  const [localPaths, setLocalPaths] = useState<string[]>([]);
  const [isComposing, setIsComposing] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [thinkingExpanded, setThinkingExpanded] = useState(true);
  const [userToggledThinking, setUserToggledThinking] = useState(false);

  useEffect(() => {
    setReasoningEffort(defaultEffort);
  }, [defaultEffort]);

  const cycleEffort = () => {
    setReasoningEffort((prev) => {
      const idx = EFFORT_CYCLE.indexOf(prev);
      return EFFORT_CYCLE[(idx + 1) % EFFORT_CYCLE.length];
    });
  };

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const reasoningScrollRef = useRef<HTMLDivElement | null>(null);
  const desktopMode = isDesktopApp();
  const isRunning = osCommandState.running;

  // Live 1s elapsed timer ONLY while running
  useEffect(() => {
    if (!isRunning || !osCommandState.startedAt) return;
    setNowTs(Date.now());
    const timer = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, osCommandState.startedAt]);

  // Reset thinking panel expansion on each new command run
  useEffect(() => {
    if (osCommandState.startedAt) {
      setThinkingExpanded(true);
      setUserToggledThinking(false);
    }
  }, [osCommandState.startedAt]);

  // Auto-collapse thinking stream once final reply text begins streaming
  useEffect(() => {
    if (osCommandState.reply.length > 0 && !userToggledThinking) {
      setThinkingExpanded(false);
    }
  }, [osCommandState.reply.length, userToggledThinking]);

  // Auto-scroll live thinking stream to bottom while expanded
  useEffect(() => {
    if (!thinkingExpanded || !reasoningScrollRef.current) return;
    reasoningScrollRef.current.scrollTop = reasoningScrollRef.current.scrollHeight;
  }, [osCommandState.reasoning, thinkingExpanded]);

  const elapsedSec =
    isRunning && osCommandState.startedAt
      ? Math.max(0, Math.floor((nowTs - osCommandState.startedAt) / 1000))
      : 0;

  const handleStopCommand = () => {
    const { restoredPrompt } = abortOSCommand('stop');
    if (restoredPrompt) {
      setInput((prev) => (prev.trim() ? prev : restoredPrompt));
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    }
  };

  // Global Esc shortcut to abort running OS command (respects capture-phase modals like Ctrl+K palette)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && useOSStore.getState().osCommandState.running) {
        e.preventDefault();
        const { restoredPrompt } = useOSStore.getState().abortOSCommand('stop');
        if (restoredPrompt) {
          setInput((prev) => (prev.trim() ? prev : restoredPrompt));
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.focus();
              const len = el.value.length;
              el.setSelectionRange(len, len);
            }
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const appendLocalPaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setLocalPaths((prev) => {
      const existing = new Set(prev.map((p) => p.toLowerCase()));
      const fresh = paths.filter((p) => p.trim() && !existing.has(p.trim().toLowerCase()));
      return [...prev, ...fresh.map((p) => p.trim())];
    });
  };

  const handlePickFiles = async () => {
    const picked = await pickDesktopFiles();
    appendLocalPaths(picked);
  };

  const handlePickFolder = async () => {
    const picked = await pickDesktopFolder();
    if (picked) appendLocalPaths([picked]);
  };

  const handleExecute = async (overrideMessage?: string) => {
    const text = (overrideMessage ?? input).trim();
    if (!text) return;
    const attached = localPaths.length > 0 ? [...localPaths] : undefined;
    if (!overrideMessage) {
      setInput('');
      setLocalPaths([]);
    }
    await runOSCommand({
      message: text,
      mode: 'auto',
      reasoningEffort,
      localPaths: attached,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposing || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (input.trim()) {
        void handleExecute();
      }
    } else if (e.key === 'Escape') {
      if (isRunning) {
        e.preventDefault();
        handleStopCommand();
      } else if (osCommandState.open) {
        e.preventDefault();
        clearOSCommand();
      }
    }
  };

  const hasDraft = input.trim().length > 0;

  return (
    <section className="shrink-0 flex flex-col gap-2">
      {/* Main Freeform OS Harness Command Strip */}
      <div className="ink-box fill-cream p-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <div className="flex items-center gap-1.5 shrink-0">
            <PluginIcon kind="spark" className="w-8 h-8 shrink-0" />
            <div className="leading-none">
              <span className="block text-xs font-black tracking-tight">
                {t('cmdBar.title')}
              </span>
              <span className="hidden md:block text-[10px] font-extrabold text-[var(--ink-soft)] mt-0.5">
                {t('cmdBar.subtitle')}
              </span>
            </div>
          </div>

          {/* Never-disabled Command Input */}
          <div className="relative flex-1 min-w-[200px]">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={() => setIsComposing(false)}
              placeholder={
                isRunning
                  ? t('cmdBar.placeholderRunning')
                  : t('cmdBar.placeholderIdle')
              }
              className="ink-input w-full resize-none px-3 py-1.5 text-sm leading-snug max-h-24 ink-scroll"
            />
          </div>

          {/* Controls: Effort Pill + Desktop Attach + Execute / Stop / Steer */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={cycleEffort}
              title={t('cmdBar.effortTitle', {
                model: primaryModelName || t('cmdBar.modelUnset'),
              })}
              className={`ink-btn px-2 py-1.5 text-[11px] ${EFFORT_FILL[reasoningEffort]}`}
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>{t(EFFORT_LABEL_KEYS[reasoningEffort])}</span>
            </button>

            {desktopMode && (
              <>
                <button
                  type="button"
                  onClick={() => void handlePickFiles()}
                  title={t('cmdBar.pickFilesTitle')}
                  className="ink-btn bg-[var(--bg-surface)] p-1.5"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handlePickFolder()}
                  title={t('cmdBar.pickFolderTitle')}
                  className="ink-btn bg-[var(--bg-surface)] p-1.5"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {isRunning && (
              <button
                type="button"
                onClick={handleStopCommand}
                className="ink-btn fill-coral px-2.5 py-1.5 text-xs"
                title={t('cmdBar.stopTitle')}
              >
                <Square className="w-3 h-3 fill-current" />
                <span>{t('cmdBar.stopBtn')}</span>
              </button>
            )}

            {(!isRunning || hasDraft) && (
              <button
                type="button"
                disabled={!hasDraft}
                onClick={() => void handleExecute()}
                className={`ink-btn px-3 py-1.5 text-xs ${
                  isRunning ? 'fill-coral' : 'fill-sky'
                }`}
              >
                {isRunning ? (
                  <>
                    <CornerDownLeft className="w-3.5 h-3.5" />
                    <span>{t('cmdBar.steerBtn')}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('cmdBar.runBtn')}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Starter Intent Chips + Attached Local Path Chips */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {STARTER_INTENT_KEYS.map((intent) => (
              <button
                key={intent.labelKey}
                type="button"
                onClick={() => {
                  setInput(t(intent.promptKey));
                  textareaRef.current?.focus();
                }}
                className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-extrabold hover:bg-[var(--fill-sky)] transition-colors"
              >
                {t(intent.labelKey)}
              </button>
            ))}
          </div>

          {localPaths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {localPaths.map((p) => (
                <span
                  key={p}
                  title={p}
                  className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black"
                >
                  <HardDrive className="w-3 h-3" />
                  <span className="max-w-[140px] truncate">{getPathLeaf(p)}</span>
                  <button
                    type="button"
                    onClick={() => setLocalPaths((prev) => prev.filter((x) => x !== p))}
                    aria-label={t('cmdBar.removePathAria', { path: p })}
                    className="hover:text-[var(--em-red)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live Expandable Harness Execution Panel */}
      <AnimatePresence>
        {osCommandState.open && (
          <motion.div
            key="os-harness-panel"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="ink-box bg-[var(--bg-surface)] p-3 space-y-2 max-h-[340px] flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="text-xs font-black truncate">
                  {isRunning ? t('cmdBar.runningPrefix') : t('cmdBar.resultPrefix')}
                  <span className="font-bold text-[var(--ink-soft)] ml-1">
                    {osCommandState.prompt}
                  </span>
                </span>
                {isRunning && (
                  <span className="shrink-0 inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] fill-lilac px-1.5 py-0.5 text-[10.5px] font-black font-mono">
                    {osCommandState.reply
                      ? t('cmdBar.writingElapsed', { sec: elapsedSec })
                      : t('cmdBar.thinkingElapsed', { sec: elapsedSec })}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setXrayOpen(true)}
                  className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
                >
                  <Activity className="w-3 h-3" />
                  <span>{t('cmdBar.xrayTraceBtn')}</span>
                </button>
                {!isRunning && (
                  <button
                    type="button"
                    onClick={clearOSCommand}
                    aria-label={t('cmdBar.closeResultAria')}
                    className="ink-btn p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Live Tool Activity Pills */}
            {osCommandState.toolActivities.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {osCommandState.toolActivities.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => setXrayOpen(true)}
                    title={t('cmdBar.toolDetailTitle')}
                    className={`inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-transform hover:-translate-y-0.5 ${
                      act.status === 'running'
                        ? 'fill-cream'
                        : act.status === 'ok'
                          ? 'fill-mint'
                          : 'fill-coral'
                    }`}
                  >
                    {act.status === 'running' ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : act.status === 'ok' ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3 h-3 shrink-0" />
                    )}
                    <span className="max-w-[260px] truncate">{act.summary}</span>
                  </button>
                ))}
              </div>
            )}

            {/* 1-Click Jump Buttons for Newly Created Plugins / Cards / Bound Stickies */}
            {osCommandState.createdTargets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {osCommandState.createdTargets.map((target, idx) => (
                  <button
                    key={`${target.kind}-${target.pluginId ?? ''}-${target.cardId ?? ''}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (target.pluginId) {
                        void openPlugin(target.pluginId, target.cardId);
                      }
                    }}
                    className="ink-btn fill-cream px-2.5 py-1 text-xs"
                  >
                    <span>{t('cmdBar.openTarget', { label: target.label })}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            )}

            {/* Collapsible Live Thinking Stream */}
            {osCommandState.reasoning.trim().length > 0 && (
              <div className="shrink-0 rounded-xl border-[1.5px] border-dashed border-[var(--ink)] bg-[var(--bg-muted)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setUserToggledThinking(true);
                    setThinkingExpanded((prev) => !prev);
                  }}
                  aria-expanded={thinkingExpanded}
                  aria-label={t('cmdBar.thinkingToggleAria')}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-black text-[var(--ink)] hover:bg-[var(--fill-lilac)] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Brain className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {isRunning && !osCommandState.reply
                        ? t('cmdBar.thinkingElapsed', { sec: elapsedSec })
                        : t('cmdBar.thinkingStreamLabel')}
                    </span>
                  </span>
                  {thinkingExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
                {thinkingExpanded && (
                  <div
                    ref={reasoningScrollRef}
                    className="max-h-28 overflow-y-auto ink-scroll border-t border-dashed border-[var(--ink)]/50 px-2.5 py-2 text-[11.5px] leading-relaxed font-semibold text-[var(--ink-soft)] whitespace-pre-wrap break-words"
                  >
                    {osCommandState.reasoning}
                  </div>
                )}
              </div>
            )}

            {/* Error or Streamed AI Reply */}
            {osCommandState.error ? (
              <div className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-xs font-black">
                {osCommandState.error}
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto ink-scroll rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2.5 shadow-[2px_2px_0_var(--shadow-ink)]">
                {osCommandState.reply ? (
                  <SketchMarkdown content={osCommandState.reply} compact />
                ) : isRunning ? (
                  <span className="text-xs font-bold text-[var(--ink-muted)]">
                    {osCommandState.reasoning
                      ? t('cmdBar.thinkingWaitReply', { sec: elapsedSec })
                      : t('cmdBar.processingElapsed', { sec: elapsedSec })}
                  </span>
                ) : osCommandState.aborted || osCommandState.toolActivities.length === 0 ? (
                  <span className="text-xs font-bold text-[var(--ink-soft)]">
                    {t('cmdBar.stoppedNoOutput')}
                  </span>
                ) : (
                  <span className="text-xs font-bold text-[var(--ink-soft)]">
                    {t('cmdBar.emptyReplyNotice')}
                  </span>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export default OSHarnessBar;
