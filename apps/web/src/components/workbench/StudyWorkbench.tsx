import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import type { KnowledgeCard } from '@learning-os/shared';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  LayoutGrid,
  Link2,
  MessageSquare,
  PanelRightOpen,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getPluginChatScopeId, useOSStore } from '../../store/useOSStore';
import { useIsDesktopViewport } from '../../lib/viewport';
import { SketchMarkdown } from '../common/SketchMarkdown';
import { PluginIcon } from '../icons/PluginIcons';
import { AgentPane } from './AgentPane';
import {
  getFootprint,
  reorderByTargetSlot,
  rotateBentoSpan,
} from './cardGrid';
import { BentoCardWall } from './BentoCardWall';
import { KnowledgeSurface } from './KnowledgeSurface';
import { useWorkbenchI18n } from './workbenchI18n';

const cardGridCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    return pointerCollisions;
  }
  return rectIntersection(args);
};

const SPLITS_STORAGE_KEY = 'learningos:workbench-splits-v1';

let lastConsumedBentoSeq = 0;

interface WorkbenchSplits {
  knowledgePct: number;
  agentPct: number;
  bentoPct: number;
  bentoCollapsed: boolean;
}

const DEFAULT_SPLITS: WorkbenchSplits = {
  knowledgePct: 38,
  agentPct: 30,
  bentoPct: 32,
  bentoCollapsed: false,
};

const MIN_KNOWLEDGE_PCT = 20;
const MIN_AGENT_PCT = 20;
const MIN_BENTO_PCT = 18;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizeSplits(input: Partial<WorkbenchSplits>): WorkbenchSplits {
  const kRaw = typeof input.knowledgePct === 'number' && Number.isFinite(input.knowledgePct)
    ? input.knowledgePct
    : DEFAULT_SPLITS.knowledgePct;
  const aRaw = typeof input.agentPct === 'number' && Number.isFinite(input.agentPct)
    ? input.agentPct
    : DEFAULT_SPLITS.agentPct;
  const bRaw = typeof input.bentoPct === 'number' && Number.isFinite(input.bentoPct)
    ? input.bentoPct
    : DEFAULT_SPLITS.bentoPct;

  const total = kRaw + aRaw + bRaw;
  if (total <= 0) return { ...DEFAULT_SPLITS };

  let k = (kRaw / total) * 100;
  let a = (aRaw / total) * 100;
  let b = (bRaw / total) * 100;

  k = clamp(k, MIN_KNOWLEDGE_PCT, 100 - MIN_AGENT_PCT - MIN_BENTO_PCT);
  b = clamp(b, MIN_BENTO_PCT, 100 - k - MIN_AGENT_PCT);
  a = Math.max(MIN_AGENT_PCT, 100 - k - b);

  // Re-normalize to exact 100
  const sum = k + a + b;
  return {
    knowledgePct: Number(((k / sum) * 100).toFixed(2)),
    agentPct: Number(((a / sum) * 100).toFixed(2)),
    bentoPct: Number(((b / sum) * 100).toFixed(2)),
    bentoCollapsed: Boolean(input.bentoCollapsed),
  };
}

function loadSavedSplits(): WorkbenchSplits {
  if (typeof window === 'undefined') return { ...DEFAULT_SPLITS };
  try {
    const raw = window.localStorage.getItem(SPLITS_STORAGE_KEY);
    if (!raw) {
      // On Tablet Landscape (e.g. iPad Air/Pro 1024px–1279px), default right Card Wall
      // collapsed so Left Reading/PDF/Ink + AI Chat get generous Apple Pencil room.
      if (window.innerWidth >= 1024 && window.innerWidth < 1280) {
        return normalizeSplits({
          knowledgePct: 44,
          agentPct: 28,
          bentoPct: 28,
          bentoCollapsed: true,
        });
      }
      return { ...DEFAULT_SPLITS };
    }
    const parsed = JSON.parse(raw) as Partial<WorkbenchSplits>;
    return normalizeSplits(parsed);
  } catch {
    return { ...DEFAULT_SPLITS };
  }
}

function saveSplits(splits: WorkbenchSplits): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SPLITS_STORAGE_KEY, JSON.stringify(splits));
  } catch {
    // Ignore storage quota errors
  }
}

function DroppableKnowledgePane({
  children,
  isDraggingAny,
  flexWeight,
}: {
  children: (isOver: boolean) => React.ReactNode;
  isDraggingAny: boolean;
  flexWeight: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'drop-knowledge' });
  return (
    <div
      ref={setNodeRef}
      style={{ flex: `${flexWeight} 1 0%`, minWidth: '250px' }}
      className={`min-w-0 flex flex-col overflow-hidden relative transition-shadow ${
        isDraggingAny && !isOver ? 'ring-1 ring-inset ring-dashed ring-current/35' : ''
      }`}
    >
      {children(isOver)}
    </div>
  );
}

function DroppableAgentPane({
  children,
  isDraggingAny,
  flexWeight,
}: {
  children: (isOver: boolean) => React.ReactNode;
  isDraggingAny: boolean;
  flexWeight: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'drop-agent' });
  return (
    <div
      ref={setNodeRef}
      style={{ flex: `${flexWeight} 1 0%`, minWidth: '250px' }}
      className={`min-w-0 flex flex-col overflow-hidden relative transition-shadow ${
        isDraggingAny && !isOver ? 'ring-1 ring-inset ring-dashed ring-current/35' : ''
      }`}
    >
      {children(isOver)}
    </div>
  );
}

function MobileStreamingDot({
  cardId,
  pluginId,
}: {
  cardId: string;
  pluginId: string;
}) {
  const pluginScopeId = getPluginChatScopeId(pluginId);
  const isStreaming = useOSStore(
    (s) =>
      s.streamingCardId === cardId ||
      s.streamingCardId === pluginScopeId ||
      (Boolean(s.pinnedChatScope?.scopeId) &&
        s.streamingCardId === s.pinnedChatScope?.scopeId)
  );
  if (!isStreaming) return null;
  return (
    <span
      className="w-2 h-2 rounded-full bg-[#C82829] border border-current animate-pulse shrink-0"
      aria-hidden="true"
    />
  );
}

function StudyWorkbenchImpl() {
  const { t } = useWorkbenchI18n();
  const plugins = useOSStore((s) => s.plugins);
  const activePluginId = useOSStore((s) => s.activePluginId);
  const activeCardId = useOSStore((s) => s.activeCardId);
  const compareCardId = useOSStore((s) => s.compareCardId);
  const goHome = useOSStore((s) => s.goHome);
  const selectCard = useOSStore((s) => s.selectCard);
  const setCompareCard = useOSStore((s) => s.setCompareCard);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const updateCard = useOSStore((s) => s.updateCard);
  const reorderCards = useOSStore((s) => s.reorderCards);
  const trashCard = useOSStore((s) => s.trashCard);
  const restoreCard = useOSStore((s) => s.restoreCard);
  const lastTrashedCard = useOSStore((s) => s.lastTrashedCard);
  const clearLastTrashedCard = useOSStore((s) => s.clearLastTrashedCard);
  const uiBentoCollapsed = useOSStore((s) => s.uiBentoCollapsed);

  const [draggingCard, setDraggingCard] = useState<KnowledgeCard | null>(null);
  const [mobileView, setMobileView] = useState<'study' | 'agent' | 'wall'>('study');
  const isDesktopViewport = useIsDesktopViewport(1024);

  const openMobileAgent = useCallback(() => {
    setMobileView('agent');
  }, []);

  // Resizable 3-column desktop split state
  const desktopRowRef = useRef<HTMLDivElement | null>(null);
  const splitterCleanupRef = useRef<(() => void) | null>(null);
  const [splits, setSplits] = useState<WorkbenchSplits>(() => loadSavedSplits());
  const [activeSplitter, setActiveSplitter] = useState<'spine' | 'gutter' | null>(null);

  const splitsRef = useRef(splits);
  splitsRef.current = splits;

  // Persist splits only when not actively dragging (on pointerup, toggle, reset, or AI command)
  useEffect(() => {
    if (activeSplitter === null) {
      saveSplits(splits);
    }
  }, [splits, activeSplitter]);

  // Auto-dismiss Apple-style Trash Undo toast after 6s
  useEffect(() => {
    if (!lastTrashedCard) return;
    const timer = window.setTimeout(() => {
      clearLastTrashedCard();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [lastTrashedCard, clearLastTrashedCard]);

  // Cancel active splitter drag if viewport transitions below desktop breakpoint
  useEffect(() => {
    if (!isDesktopViewport) {
      splitterCleanupRef.current?.();
    }
  }, [isDesktopViewport]);

  // React to AI control_workspace_ui bento collapse/expand signal
  useEffect(() => {
    if (!uiBentoCollapsed) return;
    if (uiBentoCollapsed.seq <= lastConsumedBentoSeq) return;
    lastConsumedBentoSeq = uiBentoCollapsed.seq;
    setSplits((prev) =>
      prev.bentoCollapsed === uiBentoCollapsed.value
        ? prev
        : { ...prev, bentoCollapsed: uiBentoCollapsed.value }
    );
  }, [uiBentoCollapsed]);

  useEffect(() => {
    return () => {
      splitterCleanupRef.current?.();
    };
  }, []);

  const resetSplits = useCallback(() => {
    setSplits({ ...DEFAULT_SPLITS });
  }, []);

  const toggleBentoCollapsed = useCallback(() => {
    setSplits((prev) => ({ ...prev, bentoCollapsed: !prev.bentoCollapsed }));
  }, []);

  const startSplitterDrag = useCallback(
    (which: 'spine' | 'gutter', e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const rowWidth = Math.max(
        desktopRowRef.current?.getBoundingClientRect().width ?? window.innerWidth,
        640
      );
      const startX = e.clientX;
      const snapshot = splitsRef.current;

      setActiveSplitter(which);

      let rafId: number | null = null;
      let pendingClientX: number | null = null;

      const applySplitAtClientX = (clientX: number) => {
        const deltaPct = ((clientX - startX) / rowWidth) * 100;

        if (which === 'spine') {
          const totalKA = snapshot.knowledgePct + snapshot.agentPct;
          if (snapshot.bentoCollapsed) {
            const scaledDelta = deltaPct * (totalKA / 100);
            const minPane = totalKA * 0.22;
            const nextK = clamp(
              snapshot.knowledgePct + scaledDelta,
              minPane,
              totalKA - minPane
            );
            const nextA = totalKA - nextK;
            const kRounded = Number(nextK.toFixed(2));
            const aRounded = Number(nextA.toFixed(2));
            setSplits((prev) =>
              prev.knowledgePct === kRounded && prev.agentPct === aRounded
                ? prev
                : { ...prev, knowledgePct: kRounded, agentPct: aRounded }
            );
          } else {
            const nextK = clamp(
              snapshot.knowledgePct + deltaPct,
              MIN_KNOWLEDGE_PCT,
              totalKA - MIN_AGENT_PCT
            );
            const nextA = totalKA - nextK;
            const kRounded = Number(nextK.toFixed(2));
            const aRounded = Number(nextA.toFixed(2));
            setSplits((prev) =>
              prev.knowledgePct === kRounded && prev.agentPct === aRounded
                ? prev
                : { ...prev, knowledgePct: kRounded, agentPct: aRounded }
            );
          }
        } else {
          // Gutter between Agent Pane and Bento Card Wall
          const totalAB = snapshot.agentPct + snapshot.bentoPct;
          const nextA = clamp(
            snapshot.agentPct + deltaPct,
            MIN_AGENT_PCT,
            totalAB - MIN_BENTO_PCT
          );
          const nextB = totalAB - nextA;
          const aRounded = Number(nextA.toFixed(2));
          const bRounded = Number(nextB.toFixed(2));
          setSplits((prev) =>
            prev.agentPct === aRounded && prev.bentoPct === bRounded
              ? prev
              : { ...prev, agentPct: aRounded, bentoPct: bRounded }
          );
        }
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        pendingClientX = moveEvent.clientX;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (pendingClientX !== null) {
            const nextX = pendingClientX;
            pendingClientX = null;
            applySplitAtClientX(nextX);
          }
        });
      };

      const cleanup = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (pendingClientX !== null) {
          const finalX = pendingClientX;
          pendingClientX = null;
          applySplitAtClientX(finalX);
        }
        setActiveSplitter(null);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
        if (splitterCleanupRef.current === cleanup) {
          splitterCleanupRef.current = null;
        }
      };

      splitterCleanupRef.current?.();
      splitterCleanupRef.current = cleanup;

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', cleanup);
      window.addEventListener('pointercancel', cleanup);
    },
    []
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } })
  );

  const activePlugin = useMemo(() => {
    if (!plugins.length) return null;
    return plugins.find((p) => p.id === activePluginId) ?? plugins[0];
  }, [plugins, activePluginId]);

  const activeCard = useMemo(() => {
    if (!activePlugin || activePlugin.cards.length === 0) return null;
    return activePlugin.cards.find((c) => c.id === activeCardId) ?? activePlugin.cards[0];
  }, [activePlugin, activeCardId]);

  const compareCard = useMemo(() => {
    if (!activePlugin || !compareCardId) return null;
    return activePlugin.cards.find((c) => c.id === compareCardId) ?? null;
  }, [activePlugin, compareCardId]);

  // Card grid shortcut: press 'R' while dragging a card to cycle all 4 sizes (1×1 -> 2×1 -> 1×2 -> 2×2)
  useEffect(() => {
    if (!draggingCard || !activePlugin) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key !== 'r' && e.key !== 'R') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      const nextSpan = rotateBentoSpan(draggingCard.bentoSpan);
      setDraggingCard((prev) => (prev ? { ...prev, bentoSpan: nextSpan } : prev));
      void updateCard(activePlugin.id, draggingCard.id, { bentoSpan: nextSpan });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [draggingCard, activePlugin, updateCard]);

  const triggerCompareWithAgent = (targetCard: KnowledgeCard) => {
    if (!activeCard) return;
    if (targetCard.id === activeCard.id) {
      void sendAgentMessage({
        message: t('workbench.promptSameCard', { title: targetCard.title }),
        mode: 'explain',
      });
      return;
    }
    setCompareCard(targetCard.id);
    void sendAgentMessage({
      message: t('workbench.promptCompareCards', {
        targetTitle: targetCard.title,
        activeTitle: activeCard.title,
      }),
      mode: 'explain',
      compareCardId: targetCard.id,
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    const card = (event.active.data.current as { card?: KnowledgeCard } | undefined)?.card;
    if (card) {
      setDraggingCard(card);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const dragged = (event.active.data.current as { card?: KnowledgeCard } | undefined)?.card;
    const overId = event.over?.id;
    setDraggingCard(null);

    if (!dragged || !overId) return;

    if (overId === 'drop-knowledge') {
      // Distinct from click (open card): dragging onto the reading pane activates split-compare reading
      if (activeCard && dragged.id !== activeCard.id) {
        setCompareCard(dragged.id);
      }
    } else if (overId === 'card-trash-dropzone' && activePlugin) {
      if (!dragged.pinned) {
        void trashCard(activePlugin.id, dragged.id);
      }
    } else if (overId === 'drop-agent') {
      triggerCompareWithAgent(dragged);
    } else if (
      typeof overId === 'string' &&
      overId.startsWith('slot:') &&
      activePlugin
    ) {
      const targetCardId = overId.slice(5);
      if (targetCardId && targetCardId !== dragged.id) {
        const nextOrderedIds = reorderByTargetSlot(
          activePlugin.cards,
          dragged.id,
          targetCardId
        );
        if (nextOrderedIds) {
          void reorderCards(activePlugin.id, nextOrderedIds);
        }
      }
    }
  };

  const handleDragCancel = () => {
    setDraggingCard(null);
  };

  if (!activePlugin) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="ink-box fill-paper p-6 max-w-sm w-full text-center space-y-3">
          <div className="text-base font-black">{t('workbench.noPluginTitle')}</div>
          <p className="text-xs font-bold opacity-75">{t('workbench.noPluginDesc')}</p>
          <button
            type="button"
            onClick={goHome}
            className="ink-btn fill-cream px-4 py-2 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('workbench.backDesktop')}
          </button>
        </div>
      </div>
    );
  }

  const leftGroupWeight = splits.knowledgePct + splits.agentPct;
  const readoutKnowledge = splits.bentoCollapsed
    ? Math.round((splits.knowledgePct / Math.max(leftGroupWeight, 1)) * 100)
    : Math.round(splits.knowledgePct);
  const readoutAgent = splits.bentoCollapsed
    ? 100 - readoutKnowledge
    : Math.round(splits.agentPct);
  const readoutBento = splits.bentoCollapsed
    ? 0
    : Math.max(0, 100 - readoutKnowledge - readoutAgent);

  return (
    <div className="flex-1 flex flex-col min-h-0 h-full">
      {/* Full-Screen Drag Shield so dragging across iframes never loses pointer events */}
      {activeSplitter !== null && (
        <>
          <div
            className="fixed inset-0 z-[60] cursor-col-resize select-none"
            aria-hidden="true"
          />
          <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-[65] ink-box fill-cream px-3 py-1 text-xs font-black tracking-tight shadow-[3px_3px_0_var(--shadow-ink)]">
            {splits.bentoCollapsed
              ? t('workbench.readoutCollapsed', {
                  knowledge: readoutKnowledge,
                  agent: readoutAgent,
                })
              : t('workbench.readoutFull', {
                  knowledge: readoutKnowledge,
                  agent: readoutAgent,
                  bento: readoutBento,
                })}
          </div>
        </>
      )}

      {/* Single Conditional Viewport Mount: Prevents 2× RAM / PDF workers / iframes / Ink overlays */}
      {isDesktopViewport ? (
        /* ================================================================
           PC / TABLET LANDSCAPE (>= 1024px) — Resizable 3-Column Sketchbook
           [ Knowledge ] <-- Draggable Comic Spine --> [ Agent ] <-- Gutter --> [ Bento Wall ]
           ================================================================ */
        <DndContext
          sensors={sensors}
          collisionDetection={cardGridCollisionDetection}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div
            ref={desktopRowRef}
            className="flex flex-1 min-h-0 h-full w-full items-stretch"
          >
          {/* Left Open Sketchbook: Knowledge Surface + Draggable Comic Spine + Agent Pane */}
          <section
            style={{
              flex: splits.bentoCollapsed ? '1 1 0%' : `${leftGroupWeight} 1 0%`,
              minWidth: '520px',
            }}
            className="ink-box fill-paper flex min-h-0 min-w-0 overflow-hidden"
          >
            {activeCard ? (
              <>
                {/* Pane 1: Knowledge Surface (drop-knowledge -> split-compare reading) */}
                <DroppableKnowledgePane
                  isDraggingAny={Boolean(draggingCard)}
                  flexWeight={splits.knowledgePct}
                >
                  {(isOver) => (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                        <KnowledgeSurface
                          plugin={activePlugin}
                          card={activeCard}
                          isDropTarget={isOver && Boolean(draggingCard)}
                        />
                      </div>

                      {/* Split-Compare Companion Strip when a second card is dragged into reading pane */}
                      {compareCard && compareCard.id !== activeCard.id && (
                        <div
                          data-testid="split-compare-panel"
                          className="shrink-0 max-h-[36%] flex flex-col overflow-hidden border-t-2 border-current bg-[var(--bg-surface)]"
                        >
                          <div className="px-2.5 py-1 border-b border-current/25 fill-lilac flex items-center justify-between gap-1.5 shrink-0 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-current fill-paper text-[9.5px] font-black shrink-0">
                                <Link2 className="w-2.5 h-2.5 shrink-0" />
                                {t('workbench.compareBarLabel')}
                              </span>
                              <span className="text-xs font-black truncate">
                                {compareCard.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const targetId = compareCard.id;
                                  setCompareCard(null);
                                  void selectCard(targetId);
                                }}
                                className="px-1.5 py-0.5 rounded border border-current fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black cursor-pointer"
                              >
                                {t('workbench.compareMakePrimary')}
                              </button>
                              <button
                                type="button"
                                onClick={() => triggerCompareWithAgent(compareCard)}
                                className="px-1.5 py-0.5 rounded border border-current fill-cream hover:bg-[var(--fill-mint)] text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                {t('workbench.compareAskAi')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setCompareCard(null)}
                                aria-label={t('workbench.compareCloseAria')}
                                className="p-0.5 rounded border border-current/55 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div className="flex-1 min-h-0 overflow-y-auto ink-scroll px-3 py-2 space-y-1.5 text-xs">
                            {compareCard.summary && (
                              <p className="m-0 text-[11.5px] font-bold opacity-80 leading-snug">
                                {compareCard.summary}
                              </p>
                            )}
                            {compareCard.renderKind === 'markdown' &&
                              compareCard.content.trim().length > 0 && (
                                <SketchMarkdown
                                  content={compareCard.content}
                                  compact
                                />
                              )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </DroppableKnowledgePane>

                {/* Splitter #1: Draggable Double Vertical Comic Book Spine */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t('workbench.spineAria')}
                  title={t('workbench.spineTitle')}
                  onPointerDown={(e) => startSplitterDrag('spine', e)}
                  onDoubleClick={resetSplits}
                  className={`comic-spine shrink-0 cursor-col-resize touch-none select-none group flex items-center justify-center transition-colors ${
                    activeSplitter === 'spine'
                      ? 'ring-2 ring-current brightness-95'
                      : 'hover:brightness-95'
                  }`}
                >
                  <div
                    className={`w-[8px] h-12 rounded-full border-[1.5px] border-current flex flex-col items-center justify-center gap-1 transition-[transform,opacity,background-color] ${
                      activeSplitter === 'spine'
                        ? 'fill-cream scale-110 shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper opacity-75 group-hover:opacity-100 group-hover:bg-[var(--fill-cream)]'
                    }`}
                  >
                    <span className="w-1 h-1 rounded-full bg-current" />
                    <span className="w-1 h-1 rounded-full bg-current" />
                    <span className="w-1 h-1 rounded-full bg-current" />
                  </div>
                </div>

                {/* Pane 2: Agent Tutor Pane (drop-agent) */}
                <DroppableAgentPane
                  isDraggingAny={Boolean(draggingCard)}
                  flexWeight={splits.agentPct}
                >
                  {(isOver) => (
                    <AgentPane
                      plugin={activePlugin}
                      activeCard={activeCard}
                      compareCard={compareCard}
                      isDropTarget={isOver && Boolean(draggingCard)}
                    />
                  )}
                </DroppableAgentPane>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
                <BookOpen className="w-8 h-8 opacity-60" />
                <div className="text-sm font-black">{t('workbench.emptyCardsTitle')}</div>
                <p className="text-xs font-bold opacity-70">
                  {t('workbench.emptyCardsDesc')}
                </p>
              </div>
            )}
          </section>

          {/* Splitter #2: Draggable Gutter + 1-Click Collapse/Expand Bento Wall */}
          {!splits.bentoCollapsed ? (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t('workbench.gutterAria')}
                title={t('workbench.gutterTitle')}
                onPointerDown={(e) => startSplitterDrag('gutter', e)}
                onDoubleClick={resetSplits}
                className="w-[18px] shrink-0 cursor-col-resize touch-none select-none group flex flex-col items-center justify-center gap-2 relative"
              >
                {/* 1-Click Collapse Right Bento Wall Button */}
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={toggleBentoCollapsed}
                  title={t('workbench.collapseWallTitle')}
                  aria-label={t('workbench.collapseWallAria')}
                  className="w-[18px] h-7 rounded-lg border-[1.5px] border-current fill-paper hover:bg-[var(--fill-cream)] flex items-center justify-center shadow-[1.5px_1.5px_0_var(--shadow-ink)] transition-transform hover:-translate-y-[1px] cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>

                {/* Tactile Manga Drag Pill */}
                <div
                  className={`w-[8px] h-14 rounded-full border-[1.5px] border-current flex flex-col items-center justify-center gap-1 transition-[transform,opacity,background-color] ${
                    activeSplitter === 'gutter'
                      ? 'fill-sky scale-110 shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'fill-paper opacity-65 group-hover:opacity-100 group-hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  <span className="w-1 h-1 rounded-full bg-current" />
                  <span className="w-1 h-1 rounded-full bg-current" />
                  <span className="w-1 h-1 rounded-full bg-current" />
                </div>
              </div>

              {/* Pane 3: Asymmetric Comic-Panel Bento Card Wall */}
              <aside
                style={{ flex: `${splits.bentoPct} 1 0%`, minWidth: '240px' }}
                className="flex flex-col min-h-0 min-w-0 pr-1 pb-1"
              >
                <BentoCardWall
                  plugin={activePlugin}
                  activeCardId={activeCard?.id ?? null}
                  compareCardId={compareCardId}
                  draggingCardId={draggingCard?.id ?? null}
                  draggingCardPinned={Boolean(draggingCard?.pinned)}
                  onSelectCard={(cardId) => void selectCard(cardId)}
                  onCompareCard={(cardId) => {
                    const target = activePlugin.cards.find((c) => c.id === cardId);
                    if (target) triggerCompareWithAgent(target);
                  }}
                />
              </aside>
            </>
          ) : (
            /* Collapsed Bento Wall Expand Rail */
            <button
              type="button"
              onClick={toggleBentoCollapsed}
              title={t('workbench.expandWallTitle')}
              className="ml-2 w-[36px] [@media(pointer:coarse)]:w-[44px] shrink-0 ink-box fill-cream hover:bg-[var(--fill-mint)] flex flex-col items-center justify-center gap-2 py-3 transition-colors cursor-pointer touch-manipulation"
            >
              <PanelRightOpen className="w-4 h-4 shrink-0" />
              <span className="text-[11px] font-black tracking-widest [writing-mode:vertical-rl]">
                {t('workbench.expandWallLabel')}
              </span>
              <span className="px-1 py-0.5 rounded border border-current fill-paper text-[10px] font-black leading-none">
                {activePlugin.cards.length}
              </span>
            </button>
          )}
        </div>

        {/* Tilted Inked Mini-Card DragOverlay (shows live grid footprint + R-to-rotate hint) */}
        <DragOverlay dropAnimation={{ duration: 180, easing: 'ease-out' }}>
          {draggingCard ? (
            <div
              className={`ink-card fill-${draggingCard.accent} p-2.5 -rotate-2 scale-105 shadow-[6px_6px_0_var(--shadow-ink)] pointer-events-none transition-transform ${
                draggingCard.bentoSpan === 'tall'
                  ? 'w-[148px] min-h-[168px]'
                  : draggingCard.bentoSpan === 'feature'
                    ? 'w-[228px] min-h-[156px]'
                    : draggingCard.bentoSpan === 'wide'
                      ? 'w-[236px]'
                      : 'w-[186px]'
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="px-1.5 py-0.5 rounded border border-current fill-paper font-mono text-[10px] font-black">
                  {getFootprint(draggingCard.bentoSpan).label}
                </span>
                <span className="text-[10px] font-black opacity-75">
                  #{draggingCard.tag || t('workbench.defaultCardTag')} · {draggingCard.estimatedMinutes}m
                </span>
              </div>
              <div className="text-xs font-black leading-snug line-clamp-2">
                {draggingCard.title}
              </div>
              <div className="mt-1.5 pt-1 border-t border-dashed border-current/45 text-[10px] font-extrabold opacity-80">
                {t('workbench.dragHint')}
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      ) : (
      /* ================================================================
         MOBILE / PORTRAIT TABLET (< 1024px) — Clean 3-Tab Bottom-Bar Paginated Layout
         ================================================================ */
      <div className="flex flex-col flex-1 min-h-0 min-w-0 max-w-full overflow-hidden gap-2">
        {/* Compact Top Sub-Bar (Back + Plugin + Optional Active Compare Badge) */}
        <div className="ink-box fill-paper px-2 py-1.5 flex items-center justify-between gap-2 shrink-0 min-w-0 max-w-full overflow-hidden">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={goHome}
              aria-label={t('workbench.backDesktopAria')}
              className="ink-btn fill-paper min-h-[40px] min-w-[40px] inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <PluginIcon kind={activePlugin.icon} className="w-6 h-6 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-black truncate">
                {activePlugin.name}
              </div>
              {activeCard && (
                <div className="text-[10.5px] font-bold opacity-70 truncate">
                  {activeCard.title}
                </div>
              )}
            </div>
          </div>

          {compareCard && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-current fill-lilac text-[10px] font-black max-w-[125px] shrink-0">
              <Link2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{compareCard.title}</span>
            </span>
          )}
        </div>

        {/* Full-Height Active Tab Content (Zero Floating Pill Obstruction) */}
        <div className="flex-1 min-h-0 min-w-0 max-w-full flex flex-col overflow-hidden">
          {mobileView === 'study' && (
            <div className="ink-box fill-paper flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              {activeCard ? (
                <KnowledgeSurface
                  plugin={activePlugin}
                  card={activeCard}
                  onOpenAgentMobile={openMobileAgent}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
                  <div className="text-sm font-black">{t('workbench.mobileEmptyStudy')}</div>
                  <button
                    type="button"
                    onClick={() => setMobileView('wall')}
                    className="ink-btn fill-cream min-h-[44px] px-4 py-2 text-xs font-black cursor-pointer touch-manipulation"
                  >
                    {t('workbench.mobileGoWall')}
                  </button>
                </div>
              )}
            </div>
          )}

          {mobileView === 'agent' && (
            <div className="ink-box fill-paper flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              {activeCard ? (
                <AgentPane
                  plugin={activePlugin}
                  activeCard={activeCard}
                  compareCard={compareCard}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
                  <div className="text-sm font-black">{t('workbench.mobileEmptyStudy')}</div>
                  <button
                    type="button"
                    onClick={() => setMobileView('wall')}
                    className="ink-btn fill-cream min-h-[44px] px-4 py-2 text-xs font-black cursor-pointer touch-manipulation"
                  >
                    {t('workbench.mobileGoWall')}
                  </button>
                </div>
              )}
            </div>
          )}

          {mobileView === 'wall' && (
            <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              <BentoCardWall
                plugin={activePlugin}
                activeCardId={activeCard?.id ?? null}
                compareCardId={compareCardId}
                mobileLayout
                onSelectCard={(cardId) => {
                  void selectCard(cardId);
                  setMobileView('study');
                }}
                onCompareCard={(cardId) => {
                  const target = activePlugin.cards.find((c) => c.id === cardId);
                  if (target) {
                    triggerCompareWithAgent(target);
                    setMobileView('agent');
                  }
                }}
                onOpenAgentMobile={openMobileAgent}
              />
            </div>
          )}
        </div>

        {/* Docked Bottom 3-Tab Navigation Bar (48px Touch Targets + Safe Area Inset) */}
        <nav
          aria-label={activePlugin.name}
          className="shrink-0 pb-[env(safe-area-inset-bottom)] min-w-0 max-w-full"
        >
          <div className="grid grid-cols-3 gap-1.5 ink-box fill-paper p-1.5 w-full min-w-0">
            <button
              type="button"
              onClick={() => setMobileView('study')}
              className={`min-h-[48px] px-2 py-1.5 rounded-xl border-[1.5px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-black transition-colors cursor-pointer touch-manipulation ${
                mobileView === 'study'
                  ? 'border-current fill-sky shadow-[2px_2px_0_var(--shadow-ink)]'
                  : 'border-transparent fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">
                {t('workbench.mobileStudyShort')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileView('agent')}
              className={`min-h-[48px] px-2 py-1.5 rounded-xl border-[1.5px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-black transition-colors cursor-pointer touch-manipulation ${
                mobileView === 'agent'
                  ? 'border-current fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                  : 'border-transparent fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="w-4 h-4 shrink-0" />
                {activeCard && (
                  <MobileStreamingDot
                    cardId={activeCard.id}
                    pluginId={activePlugin.id}
                  />
                )}
              </span>
              <span className="truncate leading-none">
                {t('workbench.mobileAgent')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileView('wall')}
              className={`min-h-[48px] px-2 py-1.5 rounded-xl border-[1.5px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-black transition-colors cursor-pointer touch-manipulation ${
                mobileView === 'wall'
                  ? 'border-current fill-mint shadow-[2px_2px_0_var(--shadow-ink)]'
                  : 'border-transparent fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <LayoutGrid className="w-4 h-4 shrink-0" />
                <span className="px-1 rounded border border-current/45 fill-paper text-[9px] font-mono leading-tight">
                  {activePlugin.cards.length}
                </span>
              </span>
              <span className="truncate leading-none">
                {t('workbench.mobileWall')}
              </span>
            </button>
          </div>
        </nav>
      </div>
      )}

      {/* Apple-Style Trash Undo Toast (6s auto-dismiss, works across Desktop & Mobile) */}
      {lastTrashedCard && (
        <div
          role="status"
          data-testid="trash-undo-toast"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] ink-box fill-cream px-3 py-1.5 flex items-center gap-2 shadow-[3px_3px_0_var(--shadow-ink)] max-w-[calc(100vw-24px)]"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span className="text-xs font-black truncate max-w-[240px]">
            {t('wall.trash.undoToastText', {
              title: lastTrashedCard.card.title,
            })}
          </span>
          <button
            type="button"
            data-testid="trash-undo-btn"
            onClick={() => {
              const target = lastTrashedCard;
              clearLastTrashedCard();
              void restoreCard(target.pluginId, target.card.id);
            }}
            className="ink-btn fill-mint px-2 py-0.5 text-[11px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            {t('wall.trash.undoBtn')}
          </button>
          <button
            type="button"
            onClick={clearLastTrashedCard}
            aria-label={t('wall.trash.dismissAria')}
            className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export const StudyWorkbench = memo(StudyWorkbenchImpl);

export default StudyWorkbench;
