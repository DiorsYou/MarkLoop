import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Clock,
  Flame,
  Link2,
  Loader2,
  Lock,
  PictureInPicture2,
  Pin,
  Plus,
  QrCode,
  Sparkles,
  StickyNote as StickyIcon,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccentToken,
  KnowledgeCard,
  KnowledgePluginWithCards,
  StickyNote,
} from '@learning-os/shared';
import { floatDesktopSticky, getFloatStickyLabel } from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';
import { OSHarnessBar } from './OSHarnessBar';

const STICKY_ACCENTS: AccentToken[] = ['cream', 'mint', 'sky', 'coral', 'lilac'];

function accentFillClass(accent: AccentToken): string {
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

interface StickyTileProps {
  sticky: StickyNote;
  plugins: KnowledgePluginWithCards[];
  pluginShortName?: string;
  onUpdate: (id: string, patch: Partial<StickyNote>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSendToAI: (sticky: { id: string; title: string; text: string }) => void;
  onJump?: () => void;
}

function StickyTile({
  sticky,
  plugins,
  pluginShortName,
  onUpdate,
  onRemove,
  onSendToAI,
  onJump,
}: StickyTileProps) {
  const [title, setTitle] = useState(sticky.title);
  const [text, setText] = useState(sticky.text);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [draftPluginId, setDraftPluginId] = useState(sticky.pluginId ?? '');
  const [draftCardId, setDraftCardId] = useState(sticky.cardId ?? '');

  const floatLabel = getFloatStickyLabel();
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

  const cycleAccent = () => {
    const idx = STICKY_ACCENTS.indexOf(sticky.accent);
    const next = STICKY_ACCENTS[(idx + 1) % STICKY_ACCENTS.length];
    void onUpdate(sticky.id, { accent: next });
  };

  const togglePin = () => {
    void onUpdate(sticky.id, { pinned: !isPinned });
  };

  const handleFloatDesktop = () => {
    commit();
    void floatDesktopSticky({
      id: sticky.id,
      title: title.trim() || sticky.title || '便签',
      text,
      accent: sticky.accent,
    });
  };

  const handleSaveLink = () => {
    void onUpdate(sticky.id, {
      pluginId: draftPluginId,
      cardId: draftPluginId ? draftCardId : '',
    });
    setLinkPickerOpen(false);
  };

  const handleClearLink = () => {
    setDraftPluginId('');
    setDraftCardId('');
    void onUpdate(sticky.id, { pluginId: '', cardId: '' });
    setLinkPickerOpen(false);
  };

  return (
    <div
      className={`ink-card relative flex flex-col p-2.5 pt-3.5 min-h-[136px] ${accentFillClass(sticky.accent)}`}
    >
      {/* Hand-drawn top masking tape notch */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 h-3.5 w-11 rounded-sm border-2 border-[var(--ink)] opacity-95 ${
          isPinned ? 'bg-[var(--ink)]' : 'bg-[var(--bg-surface)]'
        }`}
      />

      {/* Top Row: Title + [Pin] [Float on Desktop] [Color] [Lock/Trash] */}
      <div className="flex items-center gap-1 mb-1">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          aria-label="便签标题"
          placeholder="便签标题..."
          className="w-full bg-transparent text-[13px] font-black tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)]"
        />
        <button
          type="button"
          onClick={togglePin}
          title={isPinned ? '已固定置顶（防误删），点击取消固定' : '固定置顶并防误删'}
          aria-label={isPinned ? '取消固定便签' : '固定便签'}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] transition-all ${
            isPinned
              ? 'bg-[var(--ink)] text-[var(--bg-surface)]'
              : 'bg-[var(--bg-surface)] text-[var(--ink)] hover:scale-105'
          }`}
        >
          <Pin className="w-3 h-3 stroke-[2.5]" />
        </button>
        <button
          type="button"
          onClick={handleFloatDesktop}
          title="钉在桌面：弹出独立置顶悬浮小窗（切应用/切网页都可见）"
          aria-label="钉在桌面"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] text-[var(--ink)] hover:bg-[var(--fill-sky)] hover:scale-105 transition-all"
        >
          <PictureInPicture2 className="w-3 h-3 stroke-[2.5]" />
        </button>
        <button
          type="button"
          onClick={cycleAccent}
          title="切换彩铅底色"
          className="h-4 w-4 shrink-0 rounded-full border-2 border-[var(--ink)] bg-[var(--bg-surface)] hover:scale-110 transition-transform"
        />
        {isPinned ? (
          <span
            title="已固定防误删，取消固定后可删除"
            className="inline-flex items-center justify-center p-0.5 text-[var(--ink-soft)]"
          >
            <Lock className="w-3 h-3" />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void onRemove(sticky.id)}
            title="撕掉便签"
            className="p-0.5 rounded text-[var(--ink-soft)] hover:text-[var(--em-red)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Inline Portal Linker Popover */}
      {linkPickerOpen ? (
        <div className="my-1 rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2 space-y-1.5 shadow-[2px_2px_0_var(--shadow-ink)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black flex items-center gap-1">
              <Link2 className="w-3 h-3" />
              <span>挂接直达入口</span>
            </span>
            <button
              type="button"
              onClick={() => setLinkPickerOpen(false)}
              aria-label="取消挂接"
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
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
              <option value="">直达插件首页（首张卡）</option>
              {selectedPlugin.cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center justify-between gap-1 pt-0.5">
            {sticky.pluginId ? (
              <button
                type="button"
                onClick={handleClearLink}
                className="text-[10.5px] font-black text-[var(--em-red)] hover:underline"
              >
                解除入口
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={handleSaveLink}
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
          rows={3}
          aria-label="便签内容"
          placeholder="记一句灵感、公式或想让 AI 帮你做成工具的想法..."
          className="w-full flex-1 resize-none bg-transparent text-xs font-semibold leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] ink-scroll"
        />
      )}

      {/* Bottom Action Strip: Always-visible 钉在桌面 + 挂接入口 + 交给 AI + 直达 ↗ */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleFloatDesktop}
            title="弹出独立置顶悬浮小窗（钉在屏幕最上层，切应用/切网页都可见）"
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-black hover:bg-[var(--fill-sky)] hover:-translate-y-0.5 transition-all"
          >
            <PictureInPicture2 className="w-2.5 h-2.5 stroke-[2.4]" />
            <span>{floatLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => setLinkPickerOpen((v) => !v)}
            title={sticky.pluginId ? '修改或解除此便签绑定的直达入口' : '手动把此便签绑定到任意插件或卡片'}
            className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black hover:-translate-y-0.5 transition-all ${
              linkPickerOpen ? 'fill-sky' : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
            }`}
          >
            <Link2 className="w-2.5 h-2.5 stroke-[2.4]" />
            <span>{sticky.pluginId ? '改入口' : '挂接入口'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              commit();
              onSendToAI({
                id: sticky.id,
                title: title.trim() || sticky.title || '新便签',
                text: text.trim(),
              });
            }}
            title="交给 AI 整理成卡片、互动小工具或知识库，并自动挂接直达入口"
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[10px] font-black hover:bg-[var(--fill-mint)] hover:-translate-y-0.5 transition-all"
          >
            <Sparkles className="w-2.5 h-2.5 stroke-[2.4]" />
            <span>交给 AI</span>
          </button>
        </div>

        {onJump && (
          <button
            type="button"
            onClick={onJump}
            className="inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black hover:-translate-y-0.5 transition-transform"
            title="直达已挂接的插件/卡片"
          >
            <span>{pluginShortName ?? '直达'}</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}

export function OSHome() {
  const plugins = useOSStore((s) => s.plugins);
  const plans = useOSStore((s) => s.plans);
  const stickies = useOSStore((s) => s.stickies);
  const settings = useOSStore((s) => s.settings);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const addPlan = useOSStore((s) => s.addPlan);
  const togglePlan = useOSStore((s) => s.togglePlan);
  const removePlan = useOSStore((s) => s.removePlan);
  const addSticky = useOSStore((s) => s.addSticky);
  const updateSticky = useOSStore((s) => s.updateSticky);
  const removeSticky = useOSStore((s) => s.removeSticky);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const loadDemoWorkspace = useOSStore((s) => s.loadDemoWorkspace);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  const [planText, setPlanText] = useState('');
  const [planPluginId, setPlanPluginId] = useState('');
  const [planMinutes, setPlanMinutes] = useState(10);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const handleLoadDemo = async () => {
    if (loadingDemo) return;
    setLoadingDemo(true);
    try {
      await loadDemoWorkspace();
    } finally {
      setLoadingDemo(false);
    }
  };

  const pluginMap = useMemo(
    () => new Map(plugins.map((p) => [p.id, p])),
    [plugins],
  );

  const visibleStickies = useMemo(() => {
    const sorted = [...stickies].sort((a, b) => {
      const ap = a.pinned ? 1 : 0;
      const bp = b.pinned ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return (
        Date.parse(b.updatedAt || b.createdAt || '') -
        Date.parse(a.updatedAt || a.createdAt || '')
      );
    });
    const pinnedCount = sorted.filter((s) => s.pinned).length;
    return sorted.slice(0, Math.max(6, pinnedCount));
  }, [stickies]);

  const { dueCards, totalCards, dueCountByPlugin } = useMemo(() => {
    const now = Date.now();
    const due: KnowledgeCard[] = [];
    const perPlugin = new Map<string, number>();
    let total = 0;

    for (const plugin of plugins) {
      let pluginDue = 0;
      for (const card of plugin.cards) {
        total += 1;
        const dueMs = Date.parse(card.fsrs?.due ?? '');
        if (!Number.isNaN(dueMs) && dueMs <= now) {
          due.push(card);
          pluginDue += 1;
        }
      }
      perPlugin.set(plugin.id, pluginDue);
    }

    due.sort((a, b) => Date.parse(a.fsrs.due) - Date.parse(b.fsrs.due));
    return { dueCards: due, totalCards: total, dueCountByPlugin: perPlugin };
  }, [plugins]);

  const completedPlans = plans.filter((p) => p.done).length;
  const remainingMinutes = plans
    .filter((p) => !p.done)
    .reduce((sum, item) => sum + (item.estimatedMinutes || 0), 0);

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planText.trim()) return;
    const chosenPlugin = planPluginId ? pluginMap.get(planPluginId) : undefined;
    await addPlan(
      planText.trim(),
      chosenPlugin?.id,
      chosenPlugin?.cards[0]?.id,
      planMinutes,
    );
    setPlanText('');
  };

  const handleQuickAddSticky = () => {
    const nextAccent = STICKY_ACCENTS[stickies.length % STICKY_ACCENTS.length];
    void addSticky('新便签', '', nextAccent);
  };

  const handleSendStickyToAI = (sticky: { id: string; title: string; text: string }) => {
    const bodyDesc = sticky.text || sticky.title;
    void runOSCommand({
      stickyId: sticky.id,
      mode: 'auto',
      message: `请把我的便签《${sticky.title}》落地整理：${bodyDesc}。你可以根据内容选择新建知识库、精读卡片、互动 HTML 小工具或学习计划，并调用 update_sticky_note 把这张便签（id: ${sticky.id}）挂接到新生成的入口上。`,
    });
  };

  const handleJumpFirstDue = () => {
    const first = dueCards[0];
    if (first) {
      void openPlugin(first.pluginId, first.id);
    } else if (plugins[0]) {
      void openPlugin(plugins[0].id);
    }
  };

  return (
    <div className="flex flex-col gap-2.5 h-full min-h-0">
      {/* Level 0 Freeform OS Harness Command Bar (Ctrl+K) */}
      <OSHarnessBar />

      {/* Main 7/12 + 5/12 Sketchbook Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 flex-1 min-h-0">
        {/* LEFT 7/12: Today's Checklist + Spaced Review + Bottom 3-Column Hand-Drawn Stickies */}
        <section className="lg:col-span-7 flex flex-col gap-2.5 min-h-0">
          {/* Today's Study Checklist & Due Review Counter */}
          <div className="ink-box flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black tracking-tight">
                  今日学习手账
                </h1>
                {plans.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg border-2 border-[var(--ink)] fill-cream px-2 py-0.5 text-xs font-black">
                    {completedPlans}/{plans.length} 完成
                  </span>
                )}
                {remainingMinutes > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-2 py-0.5 text-xs font-extrabold">
                    <Clock className="w-3.5 h-3.5" />
                    余 {remainingMinutes}m
                  </span>
                )}
              </div>

              {totalCards > 0 && (
                <button
                  type="button"
                  onClick={handleJumpFirstDue}
                  className={`ink-btn px-2.5 py-1 text-xs ${
                    dueCards.length > 0 ? 'fill-coral' : 'fill-mint'
                  }`}
                  title="基于 FSRS 遗忘曲线算法动态安排复习时间，点击直达最急需巩固的卡片"
                >
                  <Flame className="w-3.5 h-3.5" />
                  {dueCards.length > 0 ? (
                    <span>防遗忘复习 · 待刷 {dueCards.length} 张</span>
                  ) : (
                    <span>防遗忘复习 · 今日清零</span>
                  )}
                </button>
              )}
            </div>

            {/* Quick-Add Plan Row */}
            <form
              onSubmit={handleAddPlan}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2"
            >
              <input
                type="text"
                value={planText}
                onChange={(e) => setPlanText(e.target.value)}
                placeholder="+ 记一条今日碎片目标（例：10 分钟啃懂 DCF 估值）..."
                className="ink-input flex-1 min-w-[180px] px-2.5 py-1.5 text-sm"
              />
              <select
                value={planPluginId}
                onChange={(e) => setPlanPluginId(e.target.value)}
                aria-label="关联学科插件"
                className="ink-input px-2 py-1.5 text-xs font-extrabold max-w-[130px]"
              >
                <option value="">不限学科</option>
                {plugins.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName}
                  </option>
                ))}
              </select>
              <select
                value={planMinutes}
                onChange={(e) => setPlanMinutes(Number(e.target.value))}
                aria-label="预计用时"
                className="ink-input px-2 py-1.5 text-xs font-extrabold"
              >
                <option value={5}>5m</option>
                <option value={10}>10m</option>
                <option value={15}>15m</option>
                <option value={25}>25m</option>
              </select>
              <button type="submit" className="ink-btn fill-cream px-3 py-1.5 text-xs shrink-0">
                <Plus className="w-3.5 h-3.5" />
                <span>添加</span>
              </button>
            </form>

            {/* Checklist Items */}
            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll space-y-2 pt-1.5 pl-1 pr-2 pb-2">
              {plans.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink-muted)] py-8 text-center">
                  <p className="text-sm font-black">今日清单还是空白手账纸</p>
                  <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                    在上方记一条 10 分钟碎片目标，或直接点击右侧知识插件开读
                  </p>
                </div>
              ) : (
                plans.map((item) => {
                  const linkedPlugin = item.pluginId ? pluginMap.get(item.pluginId) : undefined;
                  return (
                    <div
                      key={item.id}
                      className={`group flex items-center gap-2.5 rounded-xl border-2 border-[var(--ink)] px-2.5 py-2 transition-colors ${
                        item.done
                          ? 'bg-[var(--bg-muted)] opacity-75'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void togglePlan(item.id)}
                        aria-label={item.done ? '标记未完成' : '标记已完成'}
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-[var(--ink)] transition-colors ${
                          item.done ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-extrabold leading-snug break-words ${
                            item.done ? 'line-through text-[var(--ink-muted)]' : ''
                          }`}
                        >
                          {item.text}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {linkedPlugin && (
                          <span
                            className={`hidden sm:inline-flex items-center rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[11px] font-black ${accentFillClass(
                              linkedPlugin.accent,
                            )}`}
                          >
                            {linkedPlugin.shortName}
                          </span>
                        )}
                        <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-extrabold">
                          {item.estimatedMinutes}m
                        </span>
                        {item.pluginId && (
                          <button
                            type="button"
                            onClick={() => void openPlugin(item.pluginId!, item.cardId)}
                            className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
                          >
                            <span>直达</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removePlan(item.id)}
                          title="删除计划"
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--em-red)] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Bottom 3-Column Hand-Drawn Sticky Notes Strip */}
          <div className="shrink-0 flex flex-col gap-2">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5">
                <StickyIcon className="w-4 h-4 stroke-[2.5]" />
                <h2 className="text-sm font-black tracking-tight">手账便签贴</h2>
                <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-extrabold">
                  {stickies.length}
                </span>
                <span className="hidden sm:inline text-xs font-semibold text-[var(--ink-muted)]">
                  可钉在桌面 · 可挂接直达入口 · 可交给 AI 整理生成
                </span>
              </div>
              <button
                type="button"
                onClick={handleQuickAddSticky}
                className="ink-btn fill-cream px-2.5 py-1 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>贴一张便签</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 pl-2 pr-2 pb-2">
              {visibleStickies.map((sticky) => {
                const linked = sticky.pluginId ? pluginMap.get(sticky.pluginId) : undefined;
                return (
                  <StickyTile
                    key={sticky.id}
                    sticky={sticky}
                    plugins={plugins}
                    pluginShortName={linked?.shortName}
                    onUpdate={updateSticky}
                    onRemove={removeSticky}
                    onSendToAI={handleSendStickyToAI}
                    onJump={
                      sticky.pluginId
                        ? () => void openPlugin(sticky.pluginId!, sticky.cardId)
                        : undefined
                    }
                  />
                );
              })}
              {stickies.length === 0 && (
                <button
                  type="button"
                  onClick={handleQuickAddSticky}
                  className="sm:col-span-3 flex items-center justify-center gap-2 rounded-[13px] border-2 border-dashed border-[var(--ink)] bg-[var(--bg-surface)]/70 py-6 text-sm font-black hover:bg-[var(--fill-cream)] transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>桌面还没有便签，点击贴第一张手写贴纸</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT 5/12: Plump Hand-Inked SVG Plugin Shelf + AI Forge Tile + LAN PWA Pill */}
        <aside className="lg:col-span-5 flex flex-col gap-2.5 min-h-0">
          <div className="ink-box flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black tracking-tight">知识插件书架</h2>
                {plugins.length > 0 && (
                  <span className="rounded-lg border-2 border-[var(--ink)] fill-sky px-2 py-0.5 text-xs font-black">
                    {plugins.length} 学科 · {totalCards} 卡
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'mobile')}
                className="ink-btn fill-mint px-2.5 py-1 text-xs"
                title="查看本机局域网二维码，手机扫码即用 PWA"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>手机扫码同步</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto ink-scroll pt-3 pl-2.5 pr-3 pb-3">
              {plugins.length === 0 ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[var(--bg-muted)]/45 p-5 text-center gap-3">
                  <PluginIcon kind="spark" className="w-14 h-14" />
                  <div className="space-y-1 max-w-sm">
                    <h3 className="text-base font-black tracking-tight">
                      你的手账书架还是崭新空白页
                    </h3>
                    <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
                      导入本地 PDF / EPUB / 笔记 / 网址，让 AI 自动整理成学习卡片；也可以直接在上方{' '}
                      <span className="hl-yellow">AI 指令台</span> 输入想学的内容。
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setForgeOpen(true)}
                      className="ink-btn fill-cream px-4 py-2 text-xs sm:text-sm"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>+ 新建知识库（导入资料 · AI 自动拆卡）</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingDemo}
                      onClick={() => void handleLoadDemo()}
                      className="ink-btn bg-[var(--bg-surface)] px-3 py-2 text-xs"
                    >
                      {loadingDemo ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>正在载入演示示例...</span>
                        </>
                      ) : (
                        <span>载入官方演示示例</span>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-1">
                  {plugins.map((plugin) => {
                    const dueCount = dueCountByPlugin.get(plugin.id) ?? 0;
                    const hasSandbox = plugin.cards.some((c) => c.renderKind === 'interactive-html');
                    const hasVideo = plugin.cards.some((c) => c.renderKind === 'video-companion');
                    return (
                      <button
                        key={plugin.id}
                        type="button"
                        onClick={() => void openPlugin(plugin.id)}
                        className={`ink-card text-left p-2.5 flex flex-col justify-between gap-2 ${accentFillClass(
                          plugin.accent,
                        )}`}
                      >
                        <div className="flex items-start gap-2.5">
                          <PluginIcon kind={plugin.icon} className="w-12 h-12 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <h3 className="text-[15px] font-black leading-tight truncate">
                                {plugin.name}
                              </h3>
                            </div>
                            <p className="mt-1 text-[11.5px] font-bold leading-snug text-[var(--ink-soft)] line-clamp-2">
                              {plugin.tagline}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-black">
                            {plugin.cards.length} 张卡
                          </span>
                          {dueCount > 0 && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-coral px-1.5 py-0.5 text-[11px] font-black">
                              待复习 {dueCount}
                            </span>
                          )}
                          {hasSandbox && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                              互动卡片
                            </span>
                          )}
                          {hasVideo && (
                            <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-extrabold">
                              伴看台
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  {/* Dashed "+ 新建知识库" Tile */}
                  <button
                    type="button"
                    onClick={() => setForgeOpen(true)}
                    className="group flex flex-col items-center justify-center gap-1.5 rounded-[13px] border-2 border-dashed border-[var(--ink)] bg-[var(--bg-surface)]/80 p-3 text-center transition-all hover:-translate-y-0.5 hover:bg-[var(--fill-cream)]"
                  >
                    <PluginIcon
                      kind="spark"
                      className="w-11 h-11 transition-transform group-hover:rotate-6"
                    />
                    <span className="text-sm font-black tracking-tight flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" />
                      + 新建知识库
                    </span>
                    <span className="text-[11px] font-bold text-[var(--ink-soft)]">
                      导入参考资料 · AI 自动拆卡片
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Compact Engine & Harness Status Footer Strip */}
          <div className="ink-box px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 fill-paper">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] shrink-0 ${
                  settings?.primary.hasApiKey || settings?.primary.provider === 'ollama'
                    ? 'bg-[#34D399]'
                    : 'bg-[#FBBF24]'
                }`}
              />
              <span className="text-xs font-extrabold truncate">
                {settings?.primary.hasApiKey || settings?.primary.provider === 'ollama'
                  ? `模型就绪：${settings.primary.provider} · ${settings.primary.model}`
                  : '当前为离线演示模式 · 点击配置 API 密钥以启用在线模型'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'api')}
                className="ink-btn fill-cream px-2 py-0.5 text-[11px]"
              >
                API 配置
              </button>
              <button
                type="button"
                onClick={() => setXrayOpen(true)}
                className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
              >
                X-Ray 透视
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default OSHome;
