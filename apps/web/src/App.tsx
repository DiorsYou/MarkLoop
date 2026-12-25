import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronRight,
  HelpCircle,
  Keyboard,
  Link2,
  Loader2,
  Lock,
  Moon,
  Pause,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type { AccentToken, KnowledgePluginWithCards, StickyNote } from '@learning-os/shared';
import {
  AUTH_REQUIRED_EVENT,
  reportDiagnosticError,
  setStoredRemoteToken,
  verifyRemoteToken,
} from './lib/api';
import { floatDesktopSticky, getFloatStickyLabel } from './lib/desktop';
import { useOSStore } from './store/useOSStore';
import { PluginIcon } from './components/icons/PluginIcons';
import { OSHome } from './components/home/OSHome';
import { StudyWorkbench } from './components/workbench/StudyWorkbench';
import { ForgePluginModal } from './components/modals/ForgePluginModal';
import { GlobalCommandPalette } from './components/modals/GlobalCommandPalette';
import { SettingsModal } from './components/modals/SettingsModal';
import { XRayDrawer } from './components/xray/XRayDrawer';

const SHORTCUT_ITEMS: Array<{ keys: string; desc: string }> = [
  { keys: 'Ctrl + K', desc: '打开全局搜索与 AI 指令面板（首页与工作台通用）' },
  { keys: 'Enter / Shift + Enter', desc: '发送提问（AI 生成中直接插话改向）/ 换行' },
  { keys: 'Esc', desc: '中断 AI 生成 / 关闭弹窗或退出专注大屏' },
  { keys: '/ 与 @', desc: '对话中呼出学习技能命令 / 引用卡片、资料与便签' },
  { keys: '卡片拖拽 + R', desc: '拖到左页精读、中栏对比、卡片间换位；拖拽时按 R 旋转横竖' },
  { keys: '双击分割线', desc: '恢复三栏默认宽度比例' },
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
  const [title, setTitle] = useState(sticky.title);
  const [text, setText] = useState(sticky.text);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [draftPluginId, setDraftPluginId] = useState(sticky.pluginId ?? '');
  const [draftCardId, setDraftCardId] = useState(sticky.cardId ?? '');
  const isPinned = Boolean(sticky.pinned);

  useEffect(() => {
    setTitle(sticky.title);
    setText(sticky.text);
  }, [sticky.id, sticky.title, sticky.text]);

  useEffect(() => {
    setDraftPluginId(sticky.pluginId ?? '');
    setDraftCardId(sticky.cardId ?? '');
  }, [sticky.pluginId, sticky.cardId, linkPickerOpen]);

  const selectedPlugin = useMemo(
    () => plugins.find((p) => p.id === draftPluginId) ?? null,
    [plugins, draftPluginId],
  );

  const commit = () => {
    if (title !== sticky.title || text !== sticky.text) {
      void onUpdate(sticky.id, {
        title: title.trim() || '便签',
        text,
      });
    }
  };

  const handleFloat = () => {
    commit();
    void floatDesktopSticky({
      id: sticky.id,
      title: title.trim() || sticky.title || '便签',
      text,
      accent: sticky.accent,
    });
  };

  return (
    <div
      className={`rounded-xl border-2 border-[var(--ink)] p-2.5 shadow-[2px_2px_0_var(--shadow-ink)] space-y-1.5 ${stickyFillClass(
        sticky.accent,
      )}`}
    >
      <div className="flex items-center gap-1">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          aria-label="便签标题"
          placeholder="便签标题..."
          className="w-full bg-transparent text-xs font-black tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)]"
        />
        <button
          type="button"
          onClick={() => void onUpdate(sticky.id, { pinned: !isPinned })}
          title={isPinned ? '已固定（防误删），点击取消固定' : '固定便签'}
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
          onClick={handleFloat}
          title="钉在桌面：弹出独立置顶悬浮小窗"
          aria-label="钉在桌面"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] text-[var(--ink)] hover:bg-[var(--fill-sky)] transition-colors"
        >
          <PictureInPicture2 className="w-3 h-3 stroke-[2.5]" />
        </button>
        {isPinned ? (
          <span
            title="已固定防误删"
            className="inline-flex items-center justify-center p-0.5 text-[var(--ink-soft)]"
          >
            <Lock className="w-3 h-3" />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void onRemove(sticky.id)}
            title="删除便签"
            className="p-0.5 text-[var(--ink-soft)] hover:text-[var(--em-red)] transition-colors"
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
            aria-label="选择要挂接的插件"
            className="ink-input w-full px-1.5 py-1 text-[11px] font-extrabold"
          >
            <option value="">-- 选择知识插件 --</option>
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
              aria-label="选择具体卡片（可选）"
              className="ink-input w-full px-1.5 py-1 text-[11px] font-extrabold"
            >
              <option value="">直达插件首页</option>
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
                解除入口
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
              保存入口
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
          aria-label="便签内容"
          placeholder="记一句提醒或公式..."
          className="w-full resize-none bg-transparent text-[11.5px] font-semibold leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] ink-scroll"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleFloat}
            className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-black hover:bg-[var(--fill-sky)] hover:-translate-y-0.5 transition-all"
            title="弹出独立置顶悬浮小窗（钉在屏幕最上层，切应用/切网页都可见）"
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span>{floatLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => setLinkPickerOpen((v) => !v)}
            className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-all ${
              linkPickerOpen ? 'fill-sky' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
            }`}
          >
            <Link2 className="w-3 h-3" />
            <span>{sticky.pluginId ? '改入口' : '挂接入口'}</span>
          </button>
        </div>

        {onJump && (
          <button
            type="button"
            onClick={onJump}
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-transform"
          >
            <span>{pluginShortName ?? '直达'}</span>
            <ArrowUpRight className="w-3 h-3" />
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

function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const FocusTimerPill = React.memo(function FocusTimerPill() {
  const focusTimer = useOSStore((s) => s.focusTimer);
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
      title={`${focusTimer.label}（${isDone ? '已完成' : focusTimer.running ? '计时中' : '已暂停'}）`}
    >
      {isDone ? (
        <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
      ) : (
        <Timer className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
      )}
      <span className="hidden lg:inline max-w-[84px] truncate">{focusTimer.label}</span>
      <span className="font-mono tabular-nums text-[11.5px]">
        {isDone ? '已完成' : formatTimerClock(focusTimer.remainingSec)}
      </span>
      <button
        type="button"
        onClick={toggleFocusTimerRunning}
        aria-label={isDone ? '重新开始专注计时' : focusTimer.running ? '暂停计时' : '继续计时'}
        title={isDone ? '重新开始' : focusTimer.running ? '暂停' : '继续'}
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
        aria-label="关闭专注计时"
        title="关闭计时"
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
  const bootstrap = useOSStore((s) => s.bootstrap);
  const loading = useOSStore((s) => s.loading);
  const error = useOSStore((s) => s.error);
  const clearError = useOSStore((s) => s.clearError);
  const level = useOSStore((s) => s.level);
  const theme = useOSStore((s) => s.theme);
  const plugins = useOSStore((s) => s.plugins);
  const stickies = useOSStore((s) => s.stickies);
  const activePluginId = useOSStore((s) => s.activePluginId);
  const activeCardId = useOSStore((s) => s.activeCardId);
  const settings = useOSStore((s) => s.settings);

  const goHome = useOSStore((s) => s.goHome);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const addSticky = useOSStore((s) => s.addSticky);
  const updateSticky = useOSStore((s) => s.updateSticky);
  const removeSticky = useOSStore((s) => s.removeSticky);
  const toggleTheme = useOSStore((s) => s.toggleTheme);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);

  const [stickyPopoverOpen, setStickyPopoverOpen] = useState(false);
  const [stickyFilter, setStickyFilter] = useState<'pinned' | 'all'>('pinned');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [authGateOpen, setAuthGateOpen] = useState(false);
  const [authGateMessage, setAuthGateMessage] = useState('请输入电脑端设置的访问密码以继续使用');
  const [authTokenInput, setAuthTokenInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const onAuthRequired = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      setAuthGateMessage(
        detail?.message || '当前从外部地址访问，请输入电脑端设置的访问密码',
      );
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
        setAuthError(res.error || '密码不正确，请检查后重试');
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

  const floatLabel = getFloatStickyLabel();
  const pluginMap = useMemo(
    () => new Map(plugins.map((p) => [p.id, p])),
    [plugins],
  );
  const activePlugin = plugins.find((p) => p.id === activePluginId) ?? null;
  const activeCard = activePlugin?.cards.find((c) => c.id === activeCardId) ?? null;
  const hasLiveApi = Boolean(
    settings?.primary.hasApiKey || settings?.primary.provider === 'ollama',
  );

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
      activeCard ? `${activeCard.title.slice(0, 12)} 速记` : '随身便签',
      '',
      nextAccent,
      activePluginId ?? undefined,
      activeCardId ?? undefined,
    );
    setStickyFilter('all');
  };

  return (
    <div className="sketch-paper min-h-dvh lg:h-dvh w-full flex flex-col p-2.5 sm:p-3 gap-2.5 lg:overflow-hidden">
      {/* Compact Full-Bleed Top Comic Ink Bar */}
      <header className="ink-box shrink-0 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 relative z-30">
        {/* Left: Home Logo + Breadcrumb */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={goHome}
            className="flex items-center gap-2 rounded-xl pr-2 py-0.5 hover:bg-[var(--fill-cream)] transition-colors shrink-0"
            title="回到手账桌面首页"
          >
            <PluginIcon kind="book" className="w-8 h-8 shrink-0" />
            <div className="text-left leading-none">
              <span className="block text-[15px] font-black tracking-tight">
                圈圈划划
              </span>
              <span className="hidden sm:block text-[10px] font-extrabold text-[var(--ink-muted)] mt-0.5 tracking-wide">
                MarkLoop
              </span>
            </div>
          </button>

          {level === 'plugin' && activePlugin && (
            <nav
              aria-label="当前路径"
              className="flex items-center gap-1 min-w-0 text-xs font-black"
            >
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
              <button
                type="button"
                onClick={goHome}
                className="hidden md:inline text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
              >
                书架
              </button>
              <ChevronRight className="hidden md:inline w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
              <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-cream px-2 py-0.5 truncate max-w-[140px] sm:max-w-[200px]">
                <PluginIcon kind={activePlugin.icon} className="w-4 h-4 shrink-0" />
                <span className="truncate">{activePlugin.name}</span>
              </span>
              {activeCard && (
                <>
                  <ChevronRight className="hidden sm:inline w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
                  <span className="hidden sm:inline truncate max-w-[190px] text-[var(--ink-soft)]">
                    {activeCard.title}
                  </span>
                </>
              )}
            </nav>
          )}
        </div>

        {/* Right: Quick OS Action Buttons */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShortcutsOpen(false);
              setCommandPaletteOpen(true);
            }}
            title="全局搜索学科、卡片、便签或直接给 AI 发指令 (Ctrl+K)"
            className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden md:inline">搜索 / 指令</span>
            <kbd className="hidden sm:inline-flex items-center rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1 py-0 text-[10px] font-black text-[var(--ink-soft)] leading-tight">
              Ctrl+K
            </kbd>
          </button>

          {level === 'plugin' && (
            <button
              type="button"
              onClick={() => setStickyPopoverOpen((v) => !v)}
              className={`ink-btn px-2.5 py-1 text-xs ${
                stickyPopoverOpen ? 'fill-coral' : pinnedStickies.length > 0 ? 'fill-cream' : ''
              }`}
              title="随身挂出已固定的手账便签（不遮挡学习）"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>固定便签 ({pinnedStickies.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setForgeOpen(true)}
            title="新建知识插件 · 导入参考资料，AI 自动拆卡片"
            className="ink-btn fill-cream px-2.5 py-1 text-xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>+ 新建知识库</span>
          </button>

          <FocusTimerPill />

          <XRayTopButton />

          <button
            type="button"
            onClick={() => void toggleTheme()}
            className="ink-btn px-2.5 py-1 text-xs"
            title={theme === 'sketch-light' ? '切换到黑板粉笔暗色模式' : '切换到暖纸手账浅色模式'}
          >
            {theme === 'sketch-light' ? (
              <>
                <Moon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">粉笔暗色</span>
              </>
            ) : (
              <>
                <Sun className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">暖纸浅色</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setCommandPaletteOpen(false);
              setShortcutsOpen((v) => !v);
            }}
            aria-label="快捷键与操作指引"
            title="快捷键与操作指引 (按 ? 切换)"
            className={`ink-btn px-2 py-1 text-xs ${shortcutsOpen ? 'fill-cream' : ''}`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'api')}
            className="ink-btn fill-mint px-2.5 py-1 text-xs"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">API & 手机扫码</span>
            <span className="sm:hidden">设置</span>
            <span
              className={`h-2 w-2 rounded-full border border-[var(--ink)] ${
                hasLiveApi ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>
      </header>

      {/* Non-blocking Shortcuts & Usage Guide Popover (?) */}
      <AnimatePresence>
        {shortcutsOpen && (
          <motion.aside
            key="shortcuts-guide-popover"
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="fixed top-[62px] right-3 z-40 w-[368px] max-w-[calc(100vw-24px)] ink-box overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2">
              <div className="flex items-center gap-1.5">
                <Keyboard className="w-4 h-4 stroke-[2.5]" />
                <span className="text-xs font-black">快捷键与操作指引</span>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="关闭操作指引"
                className="ink-btn p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-3 space-y-2 bg-[var(--bg-surface)]">
              {SHORTCUT_ITEMS.map((item) => (
                <div
                  key={item.keys}
                  className="flex items-start justify-between gap-2.5 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-paper)] px-2.5 py-1.5"
                >
                  <kbd className="shrink-0 rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[11px] font-black leading-tight whitespace-nowrap">
                    {item.keys}
                  </kbd>
                  <span className="text-[11.5px] font-bold leading-snug text-right text-[var(--ink)]">
                    {item.desc}
                  </span>
                </div>
              ))}
              <p className="pt-0.5 text-[10.5px] font-bold text-[var(--ink-muted)] text-center">
                在非输入状态下按 <kbd className="rounded border border-[var(--ink)] px-1">?</kbd> 可随时打开或收起本指引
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
                <span className="text-xs font-black">随身固定便签</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleQuickAddWorkbenchSticky}
                  className="ink-btn fill-cream px-2 py-0.5 text-[11px]"
                  title="新建一张关联当前卡片的便签"
                >
                  <Plus className="w-3 h-3" />
                  <span>新便签</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStickyPopoverOpen(false)}
                  aria-label="收起随身便签"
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
                已固定 ({pinnedStickies.length})
              </button>
              <button
                type="button"
                onClick={() => setStickyFilter('all')}
                className={`rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-colors ${
                  stickyFilter === 'all' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                }`}
              >
                全部便签 ({sortedStickies.length})
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll p-2.5 space-y-2">
              {displayedStickies.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-4 text-center space-y-1.5">
                  <p className="text-xs font-black">
                    {stickyFilter === 'pinned' ? '还没有已固定的便签' : '暂无便签'}
                  </p>
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                    {stickyFilter === 'pinned'
                      ? '切换到「全部便签」点图钉即可固定并防误删，随时伴读'
                      : '点击上方「新便签」随时记下当前卡片的灵感提醒'}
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
        <div className="ink-box fill-coral shrink-0 px-3 py-1.5 flex items-center justify-between gap-2 text-xs font-black">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void bootstrap()}
              className="ink-btn px-2 py-0.5 text-[11px]"
            >
              重试
            </button>
            <button
              type="button"
              onClick={clearError}
              aria-label="关闭提示"
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Two-Level Stage: Home Desktop <-> Study Workbench */}
      <main className="flex-1 min-h-0 relative">
        {loading && plugins.length === 0 ? (
          <div className="ink-box h-full min-h-[360px] flex flex-col items-center justify-center gap-3 p-6">
            <PluginIcon kind="book" className="w-16 h-16 animate-bounce" />
            <div className="flex items-center gap-2 text-sm font-black">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>正在展开你的本地漫画手账知识库...</span>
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
                className="h-full min-h-0"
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
                className="h-full min-h-0"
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

      {/* Remote Access Unlock Gate Modal (only shown on HTTP 401 authRequired from remote tunnel/LAN) */}
      <AnimatePresence>
        {authGateOpen && (
          <motion.div
            key="remote-auth-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-3"
            style={{ backgroundColor: 'var(--backdrop)' }}
          >
            <motion.div
              key="remote-auth-dialog"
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
                  <h2 className="text-base font-black tracking-tight">外出访问密码验证</h2>
                  <p className="text-xs font-bold text-[var(--ink-soft)]">{authGateMessage}</p>
                </div>
              </div>

              <form onSubmit={handleUnlockRemote} className="space-y-3">
                <input
                  type="password"
                  autoFocus
                  value={authTokenInput}
                  onChange={(e) => setAuthTokenInput(e.target.value)}
                  placeholder="输入访问密码..."
                  className="ink-input w-full px-3 py-2 text-sm"
                />

                {authError && (
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                    {authError}
                  </div>
                )}

                <p className="text-[11px] font-bold text-[var(--ink-muted)]">
                  密码保存在当前浏览器本地；如需查看或重置，请在电脑端打开「设置 → 手机与外出连接」。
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
                        <span>校验中...</span>
                      </>
                    ) : (
                      <span>验证并进入</span>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
