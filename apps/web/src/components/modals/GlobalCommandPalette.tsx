import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  BookOpen,
  CornerDownLeft,
  Home,
  Search,
  Settings,
  Sparkles,
  StickyNote as StickyIcon,
  SunMoon,
  X,
} from 'lucide-react';
import type { AccentToken, PluginIconKind } from '@learning-os/shared';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';

interface GlobalCommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

type PaletteGroup = 'ai' | 'plugin' | 'card' | 'sticky' | 'action';

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  title: string;
  subtitle?: string;
  badge?: string;
  accent?: AccentToken;
  pluginIcon?: PluginIconKind;
  onSelect: () => void;
}

const GROUP_LABELS: Record<PaletteGroup, string> = {
  ai: 'AI 指令',
  plugin: '学科知识库',
  card: '知识卡片',
  sticky: '手账便签',
  action: '快捷操作',
};

function accentFill(accent?: AccentToken): string {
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
    default:
      return 'fill-paper';
  }
}

export function GlobalCommandPalette({ open, onClose }: GlobalCommandPaletteProps) {
  const plugins = useOSStore((s) => s.plugins);
  const stickies = useOSStore((s) => s.stickies);
  const level = useOSStore((s) => s.level);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const goHome = useOSStore((s) => s.goHome);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const toggleTheme = useOSStore((s) => s.toggleTheme);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [isComposing, setIsComposing] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  const pluginMap = useMemo(
    () => new Map(plugins.map((p) => [p.id, p])),
    [plugins],
  );

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteItem[] = [];

    // 1. Direct AI command execution when user typed a query
    if (query.trim().length > 0) {
      const cmdText = query.trim();
      out.push({
        id: 'ai-run-command',
        group: 'ai',
        title: `让 AI 执行：「${cmdText}」`,
        subtitle: '回到首页并通过 AI 指令台跨库整理、建卡或排计划',
        badge: 'Enter 执行',
        accent: 'cream',
        onSelect: () => {
          onClose();
          goHome();
          void runOSCommand({ message: cmdText, mode: 'auto' });
        },
      });
    }

    // 2. Knowledge Plugins
    const matchedPlugins = plugins.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.shortName.toLowerCase().includes(q) ||
        p.tagline.toLowerCase().includes(q)
      );
    });
    for (const p of matchedPlugins.slice(0, q ? 8 : 5)) {
      out.push({
        id: `plugin-${p.id}`,
        group: 'plugin',
        title: p.name,
        subtitle: p.tagline,
        badge: `${p.cards.length} 张卡`,
        accent: p.accent,
        pluginIcon: p.icon,
        onSelect: () => {
          onClose();
          void openPlugin(p.id);
        },
      });
    }

    // 3. Knowledge Cards across all plugins
    const matchedCards: Array<{
      pluginId: string;
      pluginShortName: string;
      pluginAccent: AccentToken;
      cardId: string;
      title: string;
      tag: string;
      summary: string;
      minutes: number;
    }> = [];
    for (const p of plugins) {
      for (const c of p.cards) {
        if (
          !q ||
          c.title.toLowerCase().includes(q) ||
          c.tag.toLowerCase().includes(q) ||
          c.summary.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q)
        ) {
          matchedCards.push({
            pluginId: p.id,
            pluginShortName: p.shortName,
            pluginAccent: p.accent,
            cardId: c.id,
            title: c.title,
            tag: c.tag,
            summary: c.summary,
            minutes: c.estimatedMinutes,
          });
        }
      }
    }
    for (const c of matchedCards.slice(0, q ? 12 : 6)) {
      out.push({
        id: `card-${c.pluginId}-${c.cardId}`,
        group: 'card',
        title: c.title,
        subtitle: c.tag ? `${c.tag}${c.summary ? ` · ${c.summary}` : ''}` : c.summary,
        badge: c.pluginShortName,
        accent: c.pluginAccent,
        onSelect: () => {
          onClose();
          void openPlugin(c.pluginId, c.cardId);
        },
      });
    }

    // 4. Sticky Notes
    const matchedStickies = stickies.filter((st) => {
      if (!q) return true;
      return (
        st.title.toLowerCase().includes(q) ||
        st.text.toLowerCase().includes(q)
      );
    });
    for (const st of matchedStickies.slice(0, q ? 6 : 3)) {
      const linked = st.pluginId ? pluginMap.get(st.pluginId) : undefined;
      out.push({
        id: `sticky-${st.id}`,
        group: 'sticky',
        title: st.title || '未命名便签',
        subtitle: st.text.trim() || '空白便签',
        badge: linked ? `直达 · ${linked.shortName}` : '首页便签',
        accent: st.accent,
        onSelect: () => {
          onClose();
          if (st.pluginId) {
            void openPlugin(st.pluginId, st.cardId);
          } else {
            goHome();
          }
        },
      });
    }

    // 5. Quick Actions
    const quickActions: PaletteItem[] = [
      {
        id: 'action-forge',
        group: 'action',
        title: '新建知识库（导入资料 / 网址）',
        subtitle: '挂载本地文件、文件夹或导入在线网址并自动生成卡片',
        badge: '新建',
        accent: 'cream',
        onSelect: () => {
          onClose();
          setForgeOpen(true);
        },
      },
      ...(level === 'plugin'
        ? [
            {
              id: 'action-home',
              group: 'action' as const,
              title: '返回桌面首页',
              subtitle: '查看今日手账清单、便签与全部知识库',
              badge: '首页',
              accent: 'sky' as const,
              onSelect: () => {
                onClose();
                goHome();
              },
            },
          ]
        : []),
      {
        id: 'action-settings',
        group: 'action',
        title: '打开设置与手机连接',
        subtitle: '配置模型 API、语音转写、手机扫码与外出访问密码',
        badge: '设置',
        accent: 'mint',
        onSelect: () => {
          onClose();
          setSettingsOpen(true, 'api');
        },
      },
      {
        id: 'action-theme',
        group: 'action',
        title: '切换浅色纸张 / 粉笔暗色主题',
        subtitle: '立即切换全局界面配色',
        badge: '主题',
        accent: 'lilac',
        onSelect: () => {
          onClose();
          void toggleTheme();
        },
      },
    ];

    for (const act of quickActions) {
      if (
        !q ||
        act.title.toLowerCase().includes(q) ||
        (act.subtitle && act.subtitle.toLowerCase().includes(q))
      ) {
        out.push(act);
      }
    }

    return out;
  }, [
    query,
    plugins,
    stickies,
    level,
    pluginMap,
    onClose,
    goHome,
    openPlugin,
    runOSCommand,
    setForgeOpen,
    setSettingsOpen,
    toggleTheme,
  ]);

  // Clamp activeIndex whenever filtered list shrinks
  useEffect(() => {
    setActiveIndex((prev) => {
      if (items.length === 0) return 0;
      return Math.min(prev, items.length - 1);
    });
  }, [items.length]);

  // Keep active row scrolled into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposing || e.nativeEvent.isComposing || e.keyCode === 229) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev + 1) % items.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) {
        target.onSelect();
      }
    }
  };

  // Pre-compute group headers
  const renderedRows = useMemo(() => {
    const rows: Array<
      | { type: 'header'; group: PaletteGroup }
      | { type: 'item'; item: PaletteItem; flatIndex: number }
    > = [];
    let lastGroup: PaletteGroup | null = null;
    items.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        rows.push({ type: 'header', group: item.group });
        lastGroup = item.group;
      }
      rows.push({ type: 'item', item, flatIndex: idx });
    });
    return rows;
  }, [items]);

  const renderItemIcon = (item: PaletteItem) => {
    if (item.pluginIcon) {
      return <PluginIcon kind={item.pluginIcon} className="w-7 h-7 shrink-0" />;
    }
    if (item.group === 'ai') {
      return (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] fill-cream">
          <Sparkles className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.group === 'card') {
      return (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)]">
          <BookOpen className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.group === 'sticky') {
      return (
        <span
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] ${accentFill(
            item.accent,
          )}`}
        >
          <StickyIcon className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.id === 'action-home') {
      return (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] fill-sky">
          <Home className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.id === 'action-settings') {
      return (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] fill-mint">
          <Settings className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.id === 'action-theme') {
      return (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] fill-lilac">
          <SunMoon className="w-3.5 h-3.5" />
        </span>
      );
    }
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-[var(--ink)] fill-cream">
        <Sparkles className="w-3.5 h-3.5" />
      </span>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cmd-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[65] flex items-start justify-center pt-[10vh] px-3 pb-6"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="cmd-palette-box"
            initial={{ opacity: 0, scale: 0.95, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box w-full max-w-xl overflow-hidden flex flex-col max-h-[72dvh]"
          >
            {/* Top Search / Command Input */}
            <div className="flex items-center gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-surface)] px-3.5 py-2.5">
              <Search className="w-4 h-4 shrink-0 stroke-[2.6] text-[var(--ink)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                onCompositionStart={() => setIsComposing(true)}
                onCompositionEnd={() => setIsComposing(false)}
                placeholder="搜索学科、卡片、便签，或直接给 AI 发指令..."
                aria-label="全局搜索与 AI 指令输入"
                className="flex-1 bg-transparent text-sm font-extrabold text-[var(--ink)] outline-none placeholder:font-semibold placeholder:text-[var(--ink-muted)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                  aria-label="清空输入"
                  className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <kbd className="hidden sm:inline-flex items-center rounded border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px] font-black text-[var(--ink-soft)]">
                Esc
              </kbd>
            </div>

            {/* Filtered Results List */}
            <div
              ref={listRef}
              className="flex-1 min-h-0 overflow-y-auto ink-scroll p-2 space-y-1 bg-[var(--bg-paper)]"
            >
              {renderedRows.length === 0 ? (
                <div className="py-8 text-center text-xs font-bold text-[var(--ink-muted)]">
                  没有匹配项，直接输入内容并按 Enter 交给 AI 处理
                </div>
              ) : (
                renderedRows.map((row) => {
                  if (row.type === 'header') {
                    return (
                      <div
                        key={`hdr-${row.group}`}
                        className="px-2 pt-2 pb-0.5 first:pt-0.5 text-[10.5px] font-black tracking-wide text-[var(--ink-muted)]"
                      >
                        {GROUP_LABELS[row.group]}
                      </div>
                    );
                  }

                  const { item, flatIndex } = row;
                  const isSelected = flatIndex === activeIndex;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-palette-idx={flatIndex}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={item.onSelect}
                      className={`w-full text-left flex items-center gap-2.5 rounded-xl border-2 px-2.5 py-2 transition-all ${
                        isSelected
                          ? 'border-[var(--ink)] fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                          : 'border-transparent hover:border-[var(--ink)]/40 bg-[var(--bg-surface)]/80'
                      }`}
                    >
                      {renderItemIcon(item)}
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-black leading-snug truncate text-[var(--ink)]">
                          {item.title}
                        </p>
                        {item.subtitle && (
                          <p className="text-[11px] font-semibold leading-snug truncate text-[var(--ink-soft)]">
                            {item.subtitle}
                          </p>
                        )}
                      </div>
                      {item.badge && (
                        <span
                          className={`shrink-0 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-black ${
                            item.group === 'ai' ? 'fill-mint' : accentFill(item.accent)
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                      {isSelected && (
                        <ArrowRight className="w-3.5 h-3.5 shrink-0 stroke-[2.6]" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Keyboard Hints */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3.5 py-1.5 text-[11px] font-bold text-[var(--ink-soft)]">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-[var(--ink)] bg-[var(--bg-surface)] px-1 text-[10px] font-black">
                    ↑↓
                  </kbd>
                  选择
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="inline-flex items-center rounded border border-[var(--ink)] bg-[var(--bg-surface)] px-1 text-[10px] font-black">
                    <CornerDownLeft className="w-2.5 h-2.5" />
                  </kbd>
                  跳转 / 执行
                </span>
              </div>
              <span>在任意页面按 Ctrl+K 随时呼出</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default GlobalCommandPalette;
