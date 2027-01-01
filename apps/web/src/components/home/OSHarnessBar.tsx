import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  History,
  Loader2,
  MessageSquarePlus,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { ChatSessionSummary, PendingToolProposal } from '@learning-os/shared';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
} from '../../lib/desktop';
import { useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { OS_HOME_CHAT_SCOPE, useOSStore } from '../../store/useOSStore';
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

const TOOL_LABEL_KEYS: Record<string, OsMessageKey> = {
  add_card_highlight: 'cmdBar.toolLabel.add_card_highlight',
  save_learning_skill: 'cmdBar.toolLabel.save_learning_skill',
  delete_learning_skill: 'cmdBar.toolLabel.delete_learning_skill',
  update_plugin: 'cmdBar.toolLabel.update_plugin',
  import_web_url: 'cmdBar.toolLabel.import_web_url',
  update_custom_tool: 'cmdBar.toolLabel.update_custom_tool',
  dispatch_widget_command: 'cmdBar.toolLabel.dispatch_widget_command',
  read_memory: 'cmdBar.toolLabel.read_memory',
  update_memory: 'cmdBar.toolLabel.update_memory',
  ask_user_choices: 'cmdBar.toolLabel.ask_user_choices',
  start_batch_card_extract: 'cmdBar.toolLabel.start_batch_card_extract',
};

function getPathLeaf(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function formatSessionTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const EMPTY_HOME_SESSIONS: ChatSessionSummary[] = [];

export interface OSHarnessBarProps {
  mobileFullPage?: boolean;
}

export function OSHarnessBar({ mobileFullPage = false }: OSHarnessBarProps = {}) {
  const { locale, t } = useOsI18n();
  const osCommandState = useOSStore((s) => s.osCommandState);
  const osChoicePrompt = useOSStore((s) => s.osChoicePrompt);
  const homeSessions =
    useOSStore((s) => s.chatSessionsByScope[OS_HOME_CHAT_SCOPE]) ?? EMPTY_HOME_SESSIONS;
  const settings = useOSStore((s) => s.settings);
  const defaultEffort = useOSStore((s) => s.preferences.defaultReasoningEffort);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const abortOSCommand = useOSStore((s) => s.abortOSCommand);
  const clearOSCommand = useOSStore((s) => s.clearOSCommand);
  const loadChatSessions = useOSStore((s) => s.loadChatSessions);
  const startNewSession = useOSStore((s) => s.startNewSession);
  const resumeSession = useOSStore((s) => s.resumeSession);
  const deleteSession = useOSStore((s) => s.deleteSession);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);
  const pendingToolProposals = useOSStore((s) => s.pendingToolProposals);
  const approveToolProposal = useOSStore((s) => s.approveToolProposal);
  const rejectToolProposal = useOSStore((s) => s.rejectToolProposal);

  const primaryModelName = settings?.primary?.model?.trim() || '';

  const [input, setInput] = useState('');
  const [approvingProposalId, setApprovingProposalId] = useState<string | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(defaultEffort);
  const [localPaths, setLocalPaths] = useState<string[]>([]);
  const [isComposing, setIsComposing] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [thinkingExpanded, setThinkingExpanded] = useState(true);
  const [userToggledThinking, setUserToggledThinking] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [targetsExpanded, setTargetsExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const historyBtnRef = useRef<HTMLButtonElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);

  const updateHistoryPopoverCoords = useCallback(() => {
    const btn = historyBtnRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const estHeight = 320;
    const top =
      spaceBelow < 220 && rect.top > estHeight
        ? Math.max(12, rect.top - estHeight - 6)
        : Math.min(window.innerHeight - 160, rect.bottom + 6);
    setPopoverCoords({ top, left, width });
  }, []);

  useEffect(() => {
    if (!historyOpen) return;
    updateHistoryPopoverCoords();
    void loadChatSessions(OS_HOME_CHAT_SCOPE);

    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopPropagation();
        setHistoryOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        historyPopoverRef.current?.contains(target) ||
        historyBtnRef.current?.contains(target)
      ) {
        return;
      }
      setHistoryOpen(false);
    };
    window.addEventListener('keydown', onCaptureKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', updateHistoryPopoverCoords);
    window.addEventListener('scroll', updateHistoryPopoverCoords, true);
    return () => {
      window.removeEventListener('keydown', onCaptureKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', updateHistoryPopoverCoords);
      window.removeEventListener('scroll', updateHistoryPopoverCoords, true);
    };
  }, [historyOpen, loadChatSessions, updateHistoryPopoverCoords]);

  const handleStartFreshSession = async () => {
    setHistoryOpen(false);
    await startNewSession(OS_HOME_CHAT_SCOPE);
    textareaRef.current?.focus();
  };

  const handleResumeHomeSession = async (sessionId: string) => {
    setHistoryOpen(false);
    await resumeSession(OS_HOME_CHAT_SCOPE, sessionId);
    textareaRef.current?.focus();
  };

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
  const historyNavIdxRef = useRef<number>(-1);
  const historyDraftRef = useRef<string>('');
  const reasoningScrollRef = useRef<HTMLDivElement | null>(null);
  const desktopMode = isDesktopApp();
  const isRunning = osCommandState.running;

  const sentHistory = useMemo(() => {
    const out: string[] = [];
    for (const msg of osCommandState.messages) {
      if (msg.role !== 'user') continue;
      const text = msg.content.trim();
      if (!text) continue;
      if (out[out.length - 1] !== text) {
        out.push(text);
      }
    }
    const activePrompt = osCommandState.prompt?.trim();
    if (activePrompt && out[out.length - 1] !== activePrompt) {
      out.push(activePrompt);
    }
    return out;
  }, [osCommandState.messages, osCommandState.prompt]);

  useEffect(() => {
    if (osCommandState.messages.length === 0 && !osCommandState.prompt) {
      historyNavIdxRef.current = -1;
      historyDraftRef.current = '';
    }
  }, [osCommandState.messages.length, osCommandState.prompt]);

  // Live 1s elapsed timer ONLY while running
  useEffect(() => {
    if (!isRunning || !osCommandState.startedAt) return;
    setNowTs(Date.now());
    const timer = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, osCommandState.startedAt]);

  // Reset thinking & tool/target expansion on each new command run
  useEffect(() => {
    if (osCommandState.startedAt) {
      setThinkingExpanded(true);
      setUserToggledThinking(false);
      setToolsExpanded(false);
      setTargetsExpanded(false);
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

  // Desktop context-menu "Quote & Ask AI" draft injection on Home level
  useEffect(() => {
    const onOsDraft = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      const draftText = typeof detail?.text === 'string' ? detail.text : '';
      if (!draftText.trim()) return;
      setInput(draftText);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    };
    window.addEventListener('markloop:os-draft', onOsDraft);
    return () => window.removeEventListener('markloop:os-draft', onOsDraft);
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
    historyNavIdxRef.current = -1;
    historyDraftRef.current = '';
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
    if (isComposing || e.nativeEvent.isComposing || e.keyCode === 229) return;

    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      if (e.key === 'ArrowUp' && sentHistory.length > 0) {
        const ta = e.currentTarget;
        const val = ta.value;
        const selStart = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? 0;
        const onFirstLine =
          selStart === selEnd && !val.slice(0, selStart).includes('\n');
        if (historyNavIdxRef.current !== -1 || val.length === 0 || onFirstLine) {
          e.preventDefault();
          let nextIdx: number;
          if (historyNavIdxRef.current === -1) {
            historyDraftRef.current = input;
            nextIdx = sentHistory.length - 1;
          } else {
            nextIdx = Math.max(
              0,
              Math.min(historyNavIdxRef.current - 1, sentHistory.length - 1),
            );
          }
          historyNavIdxRef.current = nextIdx;
          const recalled = sentHistory[nextIdx];
          setInput(recalled);
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.setSelectionRange(recalled.length, recalled.length);
            }
          });
          return;
        }
      }

      if (e.key === 'ArrowDown' && historyNavIdxRef.current !== -1) {
        const ta = e.currentTarget;
        const val = ta.value;
        const selStart = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? 0;
        const onLastLine =
          selStart === selEnd && !val.slice(selStart).includes('\n');
        if (onLastLine) {
          e.preventDefault();
          const nextIdx = historyNavIdxRef.current + 1;
          let nextVal: string;
          if (nextIdx >= sentHistory.length) {
            historyNavIdxRef.current = -1;
            nextVal = historyDraftRef.current;
          } else {
            historyNavIdxRef.current = nextIdx;
            nextVal = sentHistory[nextIdx];
          }
          setInput(nextVal);
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.setSelectionRange(nextVal.length, nextVal.length);
            }
          });
          return;
        }
      }
    }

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

  const formatToolActivityLabel = (name: string, summary: string): string => {
    const labelKey = TOOL_LABEL_KEYS[name];
    if (!labelKey) return summary;
    const friendly = t(labelKey);
    const trimmed = summary.trim();
    if (!trimmed || trimmed === name) return friendly;
    return trimmed;
  };

  const formatToolGroupName = (name: string): string => {
    const labelKey = TOOL_LABEL_KEYS[name];
    return labelKey ? t(labelKey) : name;
  };

  const formatToolActivityTitle = (name: string): string => {
    const labelKey = TOOL_LABEL_KEYS[name];
    return labelKey
      ? `${t(labelKey)} · ${t('cmdBar.toolDetailTitle')}`
      : t('cmdBar.toolDetailTitle');
  };

  const groupedToolData = useMemo(() => {
    const all = osCommandState.toolActivities;
    const urgent = all.filter((act) => act.status === 'running' || act.status === 'error');
    const completed = all.filter((act) => act.status === 'ok');
    const groups: Array<{
      name: string;
      count: number;
      first: (typeof completed)[number];
    }> = [];
    const byName = new Map<string, (typeof groups)[number]>();
    for (const act of completed) {
      const existing = byName.get(act.name);
      if (existing) {
        existing.count += 1;
      } else {
        const entry = { name: act.name, count: 1, first: act };
        byName.set(act.name, entry);
        groups.push(entry);
      }
    }
    return { total: all.length, urgent, groups };
  }, [osCommandState.toolActivities]);

  const renderToolActivitiesStrip = (interactive: boolean) => {
    if (osCommandState.toolActivities.length === 0) return null;
    const canCollapse = groupedToolData.total > 8;
    const collapsed = canCollapse && !toolsExpanded;
    const expandLabel =
      locale === 'en'
        ? `Show all (${groupedToolData.total})`
        : `展开全部 (${groupedToolData.total})`;
    const collapseLabel = locale === 'en' ? 'Group' : '折叠归类';

    const renderSinglePill = (act: (typeof osCommandState.toolActivities)[number]) => {
      const pillClass = `inline-flex max-w-full items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black ${
        interactive ? 'transition-transform hover:-translate-y-0.5 cursor-pointer' : ''
      } ${
        act.status === 'running'
          ? 'fill-cream'
          : act.status === 'ok'
            ? 'fill-mint'
            : 'fill-coral'
      }`;
      const inner = (
        <>
          {act.status === 'running' ? (
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          ) : act.status === 'ok' ? (
            <CheckCircle2 className="w-3 h-3 shrink-0" />
          ) : (
            <AlertCircle className="w-3 h-3 shrink-0" />
          )}
          <span className={interactive ? 'max-w-[260px] truncate' : 'max-w-[240px] truncate'}>
            {formatToolActivityLabel(act.name, act.summary)}
          </span>
        </>
      );
      return interactive ? (
        <button
          key={act.id}
          type="button"
          onClick={() => setXrayOpen(true)}
          title={formatToolActivityTitle(act.name)}
          className={pillClass}
        >
          {inner}
        </button>
      ) : (
        <span
          key={act.id}
          title={formatToolActivityTitle(act.name)}
          className={pillClass}
        >
          {inner}
        </span>
      );
    };

    return (
      <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-h-24 overflow-y-auto ink-scroll pr-0.5">
        {collapsed ? (
          <>
            {groupedToolData.urgent.map((act) => renderSinglePill(act))}
            {groupedToolData.groups.map((grp) =>
              grp.count === 1 ? (
                renderSinglePill(grp.first)
              ) : (
                <button
                  key={`grp-${grp.name}`}
                  type="button"
                  onClick={() => setToolsExpanded(true)}
                  title={formatToolActivityTitle(grp.name)}
                  className="inline-flex max-w-full items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2 py-0.5 text-[11px] font-black transition-colors hover:bg-[var(--fill-sky)] cursor-pointer"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span className="max-w-[220px] truncate">
                    {formatToolGroupName(grp.name)} ×{grp.count}
                  </span>
                </button>
              )
            )}
          </>
        ) : (
          osCommandState.toolActivities.map((act) => renderSinglePill(act))
        )}

        {canCollapse && (
          <button
            type="button"
            onClick={() => setToolsExpanded((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded-lg border-[1.5px] border-dashed border-[var(--ink)] bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)] px-2 py-0.5 text-[10.5px] font-black transition-colors cursor-pointer shrink-0"
          >
            <span>{collapsed ? expandLabel : collapseLabel}</span>
            {collapsed ? (
              <ChevronDown className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronUp className="w-3 h-3 shrink-0" />
            )}
          </button>
        )}
      </div>
    );
  };

  const renderCreatedTargetsStrip = (compact: boolean) => {
    const targets = osCommandState.createdTargets;
    if (targets.length === 0) return null;
    const canCollapse = targets.length > 6;
    const collapsed = canCollapse && !targetsExpanded;
    const visibleTargets = collapsed ? targets.slice(0, 5) : targets;
    const hiddenCount = targets.length - visibleTargets.length;

    return (
      <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-h-24 overflow-y-auto ink-scroll pr-0.5">
        {visibleTargets.map((target, idx) => (
          <button
            key={`${target.kind}-${target.pluginId ?? ''}-${target.cardId ?? ''}-${idx}`}
            type="button"
            onClick={() => {
              if (target.pluginId) {
                void openPlugin(target.pluginId, target.cardId);
              }
            }}
            className={`ink-btn fill-cream ${compact ? 'px-2.5 py-1 text-xs' : 'px-2.5 py-1.5 text-xs'} max-w-full`}
          >
            <span className="max-w-[220px] truncate">
              {t('cmdBar.openTarget', { label: target.label })}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        ))}
        {canCollapse && (
          <button
            type="button"
            onClick={() => setTargetsExpanded((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded-lg border-[1.5px] border-dashed border-[var(--ink)] bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)] px-2 py-1 text-[11px] font-black transition-colors cursor-pointer shrink-0"
          >
            <span>
              {collapsed
                ? locale === 'en'
                  ? `+${hiddenCount} more`
                  : `展开其余 ${hiddenCount} 项`
                : locale === 'en'
                  ? 'Show fewer'
                  : '收起'}
            </span>
            {collapsed ? (
              <ChevronDown className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronUp className="w-3 h-3 shrink-0" />
            )}
          </button>
        )}
      </div>
    );
  };

  const handleApproveProposal = async (proposal: PendingToolProposal) => {
    if (approvingProposalId) return;
    setApprovingProposalId(proposal.proposalId);
    try {
      await approveToolProposal(proposal.proposalId, { runSample: false });
    } finally {
      setApprovingProposalId(null);
    }
  };

  const renderPendingProposals = () => {
    if (pendingToolProposals.length === 0) return null;
    return (
      <div className="space-y-2 shrink-0 min-w-0">
        {pendingToolProposals.map((proposal) => {
          const isUpdate = Boolean(proposal.replacesToolId);
          const busy = approvingProposalId === proposal.proposalId;
          return (
            <div
              key={proposal.proposalId}
              className="rounded-xl border-2 border-[var(--ink)] fill-cream px-2.5 py-2 space-y-1.5 shadow-[2px_2px_0_var(--shadow-ink)] min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black shrink-0 ${
                      isUpdate ? 'fill-lilac' : 'fill-sky'
                    }`}
                  >
                    <Wrench className="w-3 h-3" />
                    <span>
                      {isUpdate
                        ? t('cmdBar.toolProposalUpdateBadge')
                        : t('cmdBar.toolProposalNewBadge')}
                    </span>
                  </span>
                  <span className="font-mono text-xs font-black truncate">
                    {proposal.name}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApproveProposal(proposal)}
                    className="ink-btn fill-mint px-2 py-0.5 text-[11px]"
                  >
                    {busy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <span>{t('cmdBar.toolProposalApprove')}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void rejectToolProposal(proposal.proposalId)}
                    className="ink-btn bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                  >
                    {t('cmdBar.toolProposalReject')}
                  </button>
                </div>
              </div>
              {proposal.description && (
                <p className="text-[11.5px] font-bold text-[var(--ink-soft)] break-words leading-snug">
                  {proposal.description}
                </p>
              )}
              {proposal.changeSummary && (
                <p className="rounded-lg border border-dashed border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-bold text-[var(--ink)] break-words">
                  {t('cmdBar.toolProposalChangeSummary', {
                    summary: proposal.changeSummary,
                  })}
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderChoicePrompt = () => {
    if (isRunning || !osChoicePrompt || osChoicePrompt.options.length === 0) {
      return null;
    }
    return (
      <div
        data-testid="os-choice-prompt"
        className="shrink-0 rounded-xl border-2 border-[var(--ink)] fill-sky px-3 py-2.5 space-y-2 shadow-[2px_2px_0_var(--shadow-ink)] min-w-0"
      >
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-black leading-snug break-words text-[var(--ink)]">
            {osChoicePrompt.question}
          </p>
          <p className="text-[10.5px] font-bold text-[var(--ink-soft)]">
            {t('choices.hint')}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 min-w-0">
          {osChoicePrompt.options.map((opt, idx) => (
            <button
              key={`${opt.label}-${idx}`}
              type="button"
              data-testid="os-choice-option"
              disabled={isRunning}
              onClick={() => void handleExecute(opt.value || opt.label)}
              className="ink-btn bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)] w-full sm:w-auto min-w-0 max-w-full px-2.5 py-1.5 text-left flex-col items-start gap-0.5 whitespace-normal"
            >
              <span className="text-xs font-black leading-snug break-words">
                {opt.label}
              </span>
              {opt.description && (
                <span className="text-[10.5px] font-semibold leading-snug text-[var(--ink-soft)] break-words">
                  {opt.description}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const historyPortal =
    historyOpen &&
    popoverCoords &&
    typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={historyPopoverRef}
            style={{
              position: 'fixed',
              top: popoverCoords.top,
              left: popoverCoords.left,
              width: popoverCoords.width,
            }}
            className="z-[80] ink-box overflow-hidden flex flex-col max-h-[340px]"
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2 shrink-0">
              <span className="text-xs font-black flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                <span>{t('cmdBar.historyPopoverTitle')}</span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleStartFreshSession()}
                  className="ink-btn fill-cream px-2 py-0.5 text-[10.5px]"
                >
                  <MessageSquarePlus className="w-3 h-3" />
                  <span>{t('cmdBar.newSessionBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label={t('common.close')}
                  className="ink-btn p-1"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll p-2 space-y-1.5 bg-[var(--bg-paper)]">
              {homeSessions.length === 0 ? (
                <p className="py-6 text-center text-xs font-bold text-[var(--ink-muted)]">
                  {t('cmdBar.historyEmpty')}
                </p>
              ) : (
                homeSessions.map((sess) => (
                  <div
                    key={sess.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleResumeHomeSession(sess.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleResumeHomeSession(sess.id);
                      }
                    }}
                    className={`rounded-xl border-[1.5px] border-[var(--ink)] px-2.5 py-2 transition-colors cursor-pointer ${
                      sess.active
                        ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-sky)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {sess.active && (
                          <span className="shrink-0 rounded border border-[var(--ink)] fill-mint px-1 py-0 text-[9.5px] font-black">
                            {t('cmdBar.historyActiveBadge')}
                          </span>
                        )}
                        <span className="text-xs font-black truncate">
                          {sess.title || t('cmdBar.historyUntitled')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteSession(OS_HOME_CHAT_SCOPE, sess.id);
                        }}
                        title={t('cmdBar.historyDeleteTitle')}
                        aria-label={t('cmdBar.historyDeleteTitle')}
                        className="p-0.5 rounded text-[var(--ink-soft)] hover:text-[var(--em-red)] shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {sess.preview && (
                      <p className="mt-0.5 text-[11px] font-semibold text-[var(--ink-soft)] truncate">
                        {sess.preview}
                      </p>
                    )}
                    <div className="mt-1 flex items-center justify-between text-[10px] font-bold text-[var(--ink-muted)]">
                      <span>{t('cmdBar.historyMsgCount', { count: sess.messageCount })}</span>
                      <span>{formatSessionTime(sess.updatedAt)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  if (mobileFullPage) {
    const hasConversation =
      osCommandState.messages.length > 0 ||
      isRunning ||
      Boolean(osCommandState.reply) ||
      Boolean(osCommandState.error) ||
      Boolean(osChoicePrompt) ||
      osCommandState.aborted;

    return (
      <section className="flex-1 min-h-0 flex flex-col ink-box fill-paper overflow-hidden min-w-0">
        {/* Clean Mobile AI Header */}
        <div className="shrink-0 border-b-2 border-[var(--ink)] fill-cream px-2.5 py-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <PluginIcon kind="spark" className="w-7 h-7 shrink-0" />
            <span className="text-sm font-black tracking-tight truncate">
              {t('cmdBar.title')}
            </span>
            {isRunning && (
              <span className="shrink-0 inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] fill-lilac px-1.5 py-0.5 text-[10.5px] font-black font-mono">
                <Loader2 className="w-3 h-3 animate-spin" />
                {osCommandState.reply
                  ? t('cmdBar.writingElapsed', { sec: elapsedSec })
                  : t('cmdBar.thinkingElapsed', { sec: elapsedSec })}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              ref={historyBtnRef}
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              title={t('cmdBar.historyTitle')}
              className={`ink-btn px-2 py-1 text-[11px] min-h-[34px] ${
                historyOpen ? 'fill-sky' : 'bg-[var(--bg-surface)]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>{t('cmdBar.historyBtn')}</span>
              {homeSessions.length > 0 && (
                <span className="rounded-full border border-[var(--ink)] fill-cream px-1 text-[9.5px] font-black leading-tight">
                  {homeSessions.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleStartFreshSession()}
              title={t('cmdBar.newSessionTitle')}
              className="ink-btn bg-[var(--bg-surface)] px-2 py-1 text-[11px] min-h-[34px]"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>{t('cmdBar.newSessionBtn')}</span>
            </button>

            <button
              type="button"
              onClick={cycleEffort}
              title={t('cmdBar.effortTitle', {
                model: primaryModelName || t('cmdBar.modelUnset'),
              })}
              className={`ink-btn px-2 py-1 text-[11px] min-h-[34px] ${EFFORT_FILL[reasoningEffort]}`}
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>{t(EFFORT_LABEL_KEYS[reasoningEffort])}</span>
            </button>
          </div>
        </div>

        {/* Spacious Full-Height Conversation Body */}
        <div className="flex-1 min-h-0 overflow-y-auto ink-scroll p-3 space-y-2.5 min-w-0">
          {!hasConversation ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center gap-3 px-2 py-4">
              <PluginIcon kind="spark" className="w-12 h-12" />
              <div className="space-y-1 max-w-xs">
                <h2 className="text-base font-black tracking-tight">
                  {t('cmdBar.mobileEmptyTitle')}
                </h2>
                <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                  {t('cmdBar.mobileEmptyHint')}
                </p>
              </div>
              <div className="w-full max-w-sm flex flex-col gap-2 pt-1">
                {STARTER_INTENT_KEYS.map((intent) => (
                  <button
                    key={intent.labelKey}
                    type="button"
                    onClick={() => {
                      setInput(t(intent.promptKey));
                      textareaRef.current?.focus();
                    }}
                    className="w-full min-h-[44px] rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] hover:bg-[var(--fill-sky)] px-3 py-2 text-left text-xs font-black shadow-[2px_2px_0_var(--shadow-ink)] transition-colors"
                  >
                    {t(intent.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Persisted Multi-Turn Messages */}
              {osCommandState.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`min-w-0 rounded-xl border-2 border-[var(--ink)] px-3 py-2 shadow-[2px_2px_0_var(--shadow-ink)] ${
                    msg.role === 'user' ? 'fill-cream ml-6' : 'bg-[var(--bg-surface)] mr-2'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-black text-[var(--ink-soft)]">
                    <span>
                      {msg.role === 'user' ? t('cmdBar.roleYou') : t('cmdBar.roleAi')}
                    </span>
                    <span>{formatSessionTime(msg.timestamp)}</span>
                  </div>
                  {msg.role === 'user' ? (
                    <p className="text-[13.5px] font-extrabold whitespace-pre-wrap break-words leading-relaxed">
                      {msg.content}
                    </p>
                  ) : (
                    <SketchMarkdown content={msg.content} compact />
                  )}
                </div>
              ))}

              {/* Active Prompt Bubble (when running or before persisted sync) */}
              {(isRunning ||
                (osCommandState.messages.length === 0 && Boolean(osCommandState.prompt))) && (
                <div className="rounded-xl border-2 border-[var(--ink)] fill-cream ml-6 px-3 py-2 shadow-[2px_2px_0_var(--shadow-ink)]">
                  <div className="mb-1 text-[10.5px] font-black text-[var(--ink-soft)]">
                    {t('cmdBar.roleYou')}
                  </div>
                  <p className="text-[13.5px] font-extrabold whitespace-pre-wrap break-words leading-relaxed">
                    {osCommandState.prompt}
                  </p>
                </div>
              )}

              {/* Live Tool Activity Pills */}
              {/* Live Tool Activity Pills (Grouped when > 8) */}
              {renderToolActivitiesStrip(false)}

              {renderPendingProposals()}

              {/* Created Targets Jump Buttons */}
              {renderCreatedTargetsStrip(false)}

              {/* Collapsible Live Thinking Stream */}
              {osCommandState.reasoning.trim().length > 0 && (
                <div className="rounded-xl border-[1.5px] border-dashed border-[var(--ink)] bg-[var(--bg-muted)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setUserToggledThinking(true);
                      setThinkingExpanded((prev) => !prev);
                    }}
                    aria-expanded={thinkingExpanded}
                    aria-label={t('cmdBar.thinkingToggleAria')}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-black text-[var(--ink)]"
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
                      className="max-h-32 overflow-y-auto ink-scroll border-t border-dashed border-[var(--ink)]/50 px-2.5 py-2 text-[11.5px] leading-relaxed font-semibold text-[var(--ink-soft)] whitespace-pre-wrap break-words"
                    >
                      {osCommandState.reasoning}
                    </div>
                  )}
                </div>
              )}

              {/* Live Streaming / Error / Stopped Reply */}
              {osCommandState.error ? (
                <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                  {osCommandState.error}
                </div>
              ) : isRunning || osCommandState.messages.length === 0 ? (
                <div className="min-w-0 rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] mr-2 px-3 py-2.5 shadow-[2px_2px_0_var(--shadow-ink)]">
                  {osCommandState.reply ? (
                    <SketchMarkdown content={osCommandState.reply} compact />
                  ) : isRunning ? (
                    <span className="text-xs font-bold text-[var(--ink-muted)]">
                      {osCommandState.reasoning
                        ? t('cmdBar.thinkingWaitReply', { sec: elapsedSec })
                        : t('cmdBar.processingElapsed', { sec: elapsedSec })}
                    </span>
                  ) : (
                    <span className="text-xs font-bold text-[var(--ink-soft)]">
                      {t('cmdBar.stoppedNoOutput')}
                    </span>
                  )}
                </div>
              ) : null}

              {renderChoicePrompt()}
            </>
          )}
        </div>

        {/* Comfortable Mobile Bottom Composer */}
        <div className="shrink-0 border-t-2 border-[var(--ink)] fill-cream p-2.5 space-y-2">
          <textarea
            ref={textareaRef}
            rows={2}
            value={input}
            onChange={(e) => {
              historyNavIdxRef.current = -1;
              setInput(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            placeholder={
              isRunning
                ? t('cmdBar.placeholderRunning')
                : t('cmdBar.placeholderIdle')
            }
            className="ink-input w-full min-w-0 resize-none px-3 py-2 text-[15px] leading-snug max-h-28 ink-scroll"
          />
          <div className="flex items-center justify-end gap-2">
            {isRunning && (
              <button
                type="button"
                onClick={handleStopCommand}
                className="ink-btn fill-coral px-3 py-2 text-xs min-h-[40px]"
                title={t('cmdBar.stopTitle')}
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t('cmdBar.stopBtn')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={!hasDraft}
              onClick={() => void handleExecute()}
              className={`ink-btn px-4 py-2 text-xs min-h-[40px] ${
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
          </div>
        </div>

        {historyPortal}
      </section>
    );
  }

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
              onChange={(e) => {
                historyNavIdxRef.current = -1;
                setInput(e.target.value);
              }}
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

          {/* Controls: History + New Session + Effort Pill + Desktop Attach + Execute / Stop / Steer */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              ref={historyBtnRef}
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              title={t('cmdBar.historyTitle')}
              className={`ink-btn px-2 py-1.5 text-[11px] ${
                historyOpen ? 'fill-sky' : 'bg-[var(--bg-surface)]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('cmdBar.historyBtn')}</span>
              {homeSessions.length > 0 && (
                <span className="rounded-full border border-[var(--ink)] fill-cream px-1 text-[9.5px] font-black leading-tight">
                  {homeSessions.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleStartFreshSession()}
              title={t('cmdBar.newSessionTitle')}
              className="ink-btn bg-[var(--bg-surface)] px-2 py-1.5 text-[11px]"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t('cmdBar.newSessionBtn')}</span>
            </button>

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
            className="ink-box bg-[var(--bg-surface)] p-3 gap-2 max-h-[min(44dvh,360px)] overflow-hidden flex flex-col"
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
                {!isRunning && osCommandState.messages.length > 2 && (
                  <span className="shrink-0 rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[10px] font-black">
                    {t('cmdBar.sessionTurnsCount', {
                      count: osCommandState.messages.length,
                    })}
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

            {/* Bounded Scrollable Body: Prevents bleed over OSHome panels & preserves AI reply readability */}
            <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto ink-scroll">
              {/* Live Tool Activity Pills (Grouped when > 8, active/error always visible) */}
              {renderToolActivitiesStrip(true)}

              {renderPendingProposals()}

              {/* 1-Click Jump Buttons for Newly Created Plugins / Cards / Bound Stickies */}
              {renderCreatedTargetsStrip(true)}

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
                      className="max-h-24 overflow-y-auto ink-scroll border-t border-dashed border-[var(--ink)]/50 px-2.5 py-2 text-[11.5px] leading-relaxed font-semibold text-[var(--ink-soft)] whitespace-pre-wrap break-words"
                    >
                      {osCommandState.reasoning}
                    </div>
                  )}
                </div>
              )}

              {/* Error or Streamed AI Reply (plus multi-turn history when resumed/continued) */}
              {osCommandState.error ? (
                <div className="shrink-0 rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-xs font-black">
                  {osCommandState.error}
                </div>
              ) : (
                <div className="flex-1 min-h-[96px] overflow-y-auto ink-scroll rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2.5 shadow-[2px_2px_0_var(--shadow-ink)] space-y-2.5">
                  {!isRunning && osCommandState.messages.length > 2 ? (
                    osCommandState.messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`rounded-lg border-[1.5px] border-[var(--ink)] px-2.5 py-1.5 ${
                          msg.role === 'user' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-black text-[var(--ink-soft)]">
                          <span>
                            {msg.role === 'user' ? t('cmdBar.roleYou') : t('cmdBar.roleAi')}
                          </span>
                          <span>{formatSessionTime(msg.timestamp)}</span>
                        </div>
                        {msg.role === 'user' ? (
                          <p className="text-xs font-extrabold whitespace-pre-wrap break-words">
                            {msg.content}
                          </p>
                        ) : (
                          <SketchMarkdown content={msg.content} compact />
                        )}
                      </div>
                    ))
                  ) : osCommandState.reply ? (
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

              {renderChoicePrompt()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Viewport-Clamped Multi-Session History Popover (Portal -> never clips edges) */}
      {historyPortal}
    </section>
  );
}

export default OSHarnessBar;
