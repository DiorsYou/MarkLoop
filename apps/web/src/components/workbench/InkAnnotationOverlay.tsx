import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { InkAnchorKind, InkStroke, InkToolKind } from '@learning-os/shared';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Eraser,
  Eye,
  EyeOff,
  GripHorizontal,
  GripVertical,
  Highlighter,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  PenTool,
  Pencil,
  Redo2,
  Shapes,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { fetchAnnotationDoc, saveAnnotationDoc } from '../../lib/api';
import {
  ERASER_RADIUS_PX,
  ERASER_SIZE_PRESETS,
  INK_COLORS,
  INK_WIDTHS,
  captureAnnotatedRegionDataUrl,
  eraseStrokesPrecision,
  eraseStrokesWhole,
  extractInkRegionContext,
  renderStrokeToSvg,
  type EraserMode,
  type EraserSizePreset,
} from '../../lib/inkEngine';
import { useIsDesktopViewport } from '../../lib/viewport';
import { BACK_PRIORITY, useBackHandler, useMobilePrefs } from '../../mobile';
import { useOSStore } from '../../store/useOSStore';
import { useWorkbenchI18n, type WorkbenchMessageKey } from './workbenchI18n';

export type InkDockSide = 'left' | 'right' | 'top' | 'bottom';
export type ActiveInkTool = InkToolKind | 'eraser';
export type ShapeToolKind = 'line' | 'arrow' | 'ellipse' | 'rect';
type OpenFlyout = 'shapes' | 'style' | 'eraser' | null;

const DOCK_STORAGE_KEY = 'markloop-ink-dock-side';
const MOBILE_DOCK_STORAGE_KEY = 'markloop-ink-dock-side-mobile-v1';
const ERASER_PREFS_STORAGE_KEY = 'markloop:ink-eraser-prefs-v1';
const SAVE_DEBOUNCE_MS = 600;
const MAX_HISTORY = 40;
const SHAPE_TOOLS: ReadonlySet<InkToolKind> = new Set([
  'line',
  'arrow',
  'ellipse',
  'rect',
]);

interface SharedEraserPrefs {
  mode: EraserMode;
  size: EraserSizePreset;
  highlighterOnly: boolean;
}

const ERASER_SIZE_LABEL_KEYS: Record<EraserSizePreset, WorkbenchMessageKey> = {
  sm: 'ink.eraser.sizeSm',
  md: 'ink.eraser.sizeMd',
  lg: 'ink.eraser.sizeLg',
};

const ERASER_DOT_PREVIEW_PX: Record<EraserSizePreset, number> = {
  sm: 8,
  md: 13,
  lg: 18,
};

function readStoredEraserPrefs(): SharedEraserPrefs {
  if (typeof window === 'undefined') {
    return { mode: 'precision', size: 'md', highlighterOnly: false };
  }
  try {
    const raw = window.localStorage.getItem(ERASER_PREFS_STORAGE_KEY);
    if (!raw) return { mode: 'precision', size: 'md', highlighterOnly: false };
    const parsed = JSON.parse(raw) as Partial<SharedEraserPrefs>;
    const mode: EraserMode = parsed.mode === 'stroke' ? 'stroke' : 'precision';
    const size: EraserSizePreset =
      parsed.size === 'sm' || parsed.size === 'lg' ? parsed.size : 'md';
    const highlighterOnly = Boolean(parsed.highlighterOnly);
    return { mode, size, highlighterOnly };
  } catch {
    return { mode: 'precision', size: 'md', highlighterOnly: false };
  }
}

let sharedEraserPrefsCache: SharedEraserPrefs = readStoredEraserPrefs();
const eraserPrefListeners = new Set<(prefs: SharedEraserPrefs) => void>();

function updateSharedEraserPrefs(patch: Partial<SharedEraserPrefs>): void {
  const next: SharedEraserPrefs = {
    ...sharedEraserPrefsCache,
    ...patch,
  };
  sharedEraserPrefsCache = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ERASER_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write failures
    }
  }
  for (const listener of eraserPrefListeners) {
    listener(next);
  }
}

const COLOR_LABEL_KEYS: Record<
  (typeof INK_COLORS)[number]['id'],
  WorkbenchMessageKey
> = {
  charcoal: 'ink.color.charcoal',
  crimson: 'ink.color.crimson',
  cobalt: 'ink.color.cobalt',
  forest: 'ink.color.forest',
  yellow: 'ink.color.yellow',
};

const WIDTH_LABEL_KEYS: Record<
  (typeof INK_WIDTHS)[number]['id'],
  WorkbenchMessageKey
> = {
  thin: 'ink.width.thin',
  medium: 'ink.width.medium',
  bold: 'ink.width.bold',
};

const SHAPE_OPTIONS: Array<{
  id: ShapeToolKind;
  labelKey: WorkbenchMessageKey;
  Icon: typeof Minus;
}> = [
  { id: 'line', labelKey: 'ink.tool.line', Icon: Minus },
  { id: 'arrow', labelKey: 'ink.tool.arrow', Icon: ArrowUpRight },
  { id: 'ellipse', labelKey: 'ink.tool.ellipse', Icon: Circle },
  { id: 'rect', labelKey: 'ink.tool.rect', Icon: Square },
];

function readStoredDockSide(isMobile: boolean): InkDockSide {
  const fallback: InkDockSide = isMobile ? 'bottom' : 'left';
  if (typeof window === 'undefined') return fallback;
  const key = isMobile ? MOBILE_DOCK_STORAGE_KEY : DOCK_STORAGE_KEY;
  try {
    const raw = window.localStorage.getItem(key);
    if (
      raw === 'left' ||
      raw === 'right' ||
      raw === 'top' ||
      raw === 'bottom'
    ) {
      return raw;
    }
  } catch {
    // Ignore storage read failures
  }
  return fallback;
}

function writeStoredDockSide(side: InkDockSide, isMobile: boolean): void {
  if (typeof window === 'undefined') return;
  const key = isMobile ? MOBILE_DOCK_STORAGE_KEY : DOCK_STORAGE_KEY;
  try {
    window.localStorage.setItem(key, side);
  } catch {
    // Ignore storage write failures
  }
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(1, Math.max(0, val));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function findScrollAncestor(el: HTMLElement | null): HTMLElement | null {
  let curr = el?.parentElement ?? null;
  while (curr && curr !== document.body) {
    const style = window.getComputedStyle(curr);
    const overflowY = style.overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

function getDefaultOpacityForTool(tool: InkToolKind): number {
  if (tool === 'highlighter') return 0.34;
  if (tool === 'pencil') return 0.82;
  return 1;
}

export interface InkPageActionHandle {
  undo: () => void;
  redo: () => void;
  clear: () => void;
  canUndo: boolean;
  canRedo: boolean;
  strokeCount: number;
}

export interface InkToolSession {
  isDrawMode: boolean;
  setDrawMode: (next: boolean) => void;
  isDockOpen: boolean;
  setDockOpen: (next: boolean) => void;
  activeTool: ActiveInkTool;
  setActiveTool: (tool: ActiveInkTool) => void;
  lastShapeTool: ShapeToolKind;
  setLastShapeTool: (shape: ShapeToolKind) => void;
  activeColor: string;
  setActiveColor: (hex: string) => void;
  activeWidth: number;
  setActiveWidth: (width: number) => void;
  eraserMode: EraserMode;
  setEraserMode: (mode: EraserMode) => void;
  eraserSize: EraserSizePreset;
  setEraserSize: (size: EraserSizePreset) => void;
  eraserHighlighterOnly: boolean;
  setEraserHighlighterOnly: (only: boolean) => void;
  showInk: boolean;
  setShowInk: (show: boolean | ((v: boolean) => boolean)) => void;
  hasSeenStylus: boolean;
  markStylusSeen: () => void;
  dockRootRef: RefObject<HTMLDivElement | null>;
}

export function useInkToolSession(
  defaultDrawMode = false,
  controlledDrawMode?: boolean,
  onDrawModeChange?: (active: boolean) => void
): InkToolSession {
  const dockRootRef = useRef<HTMLDivElement | null>(null);
  const [internalDrawMode, setInternalDrawMode] = useState(defaultDrawMode);
  const [isDockOpen, setDockOpen] = useState(defaultDrawMode);
  const [activeTool, setActiveTool] = useState<ActiveInkTool>('pen');
  const [lastShapeTool, setLastShapeTool] = useState<ShapeToolKind>('arrow');
  const [activeColor, setActiveColor] = useState<string>(INK_COLORS[1].hex);
  const [activeWidth, setActiveWidth] = useState<number>(INK_WIDTHS[1].width);
  const [eraserPrefs, setEraserPrefs] = useState<SharedEraserPrefs>(
    () => sharedEraserPrefsCache
  );
  const [showInk, setShowInk] = useState(true);
  const [hasSeenStylus, setHasSeenStylus] = useState(false);

  useEffect(() => {
    setEraserPrefs(sharedEraserPrefsCache);
    const onUpdate = (next: SharedEraserPrefs) => setEraserPrefs(next);
    eraserPrefListeners.add(onUpdate);
    return () => {
      eraserPrefListeners.delete(onUpdate);
    };
  }, []);

  const setEraserMode = useCallback((mode: EraserMode) => {
    updateSharedEraserPrefs({ mode });
  }, []);

  const setEraserSize = useCallback((size: EraserSizePreset) => {
    updateSharedEraserPrefs({ size });
  }, []);

  const setEraserHighlighterOnly = useCallback((highlighterOnly: boolean) => {
    updateSharedEraserPrefs({ highlighterOnly });
  }, []);

  const isDrawMode =
    controlledDrawMode !== undefined ? controlledDrawMode : internalDrawMode;

  // Sync dock visibility when a parent explicitly toggles controlled drawMode
  const prevControlledRef = useRef<boolean | undefined>(controlledDrawMode);
  useEffect(() => {
    if (
      controlledDrawMode !== undefined &&
      controlledDrawMode !== prevControlledRef.current
    ) {
      setDockOpen(controlledDrawMode);
    }
    prevControlledRef.current = controlledDrawMode;
  }, [controlledDrawMode]);

  const setDrawMode = useCallback(
    (next: boolean) => {
      if (controlledDrawMode === undefined) {
        setInternalDrawMode(next);
      }
      onDrawModeChange?.(next);
    },
    [controlledDrawMode, onDrawModeChange]
  );

  const markStylusSeen = useCallback(() => {
    setHasSeenStylus(true);
  }, []);

  return useMemo(
    () => ({
      isDrawMode,
      setDrawMode,
      isDockOpen,
      setDockOpen,
      activeTool,
      setActiveTool,
      lastShapeTool,
      setLastShapeTool,
      activeColor,
      setActiveColor,
      activeWidth,
      setActiveWidth,
      eraserMode: eraserPrefs.mode,
      setEraserMode,
      eraserSize: eraserPrefs.size,
      setEraserSize,
      eraserHighlighterOnly: eraserPrefs.highlighterOnly,
      setEraserHighlighterOnly,
      showInk,
      setShowInk,
      hasSeenStylus,
      markStylusSeen,
      dockRootRef,
    }),
    [
      activeColor,
      activeTool,
      activeWidth,
      eraserPrefs.highlighterOnly,
      eraserPrefs.mode,
      eraserPrefs.size,
      hasSeenStylus,
      isDockOpen,
      isDrawMode,
      lastShapeTool,
      markStylusSeen,
      setDrawMode,
      setEraserHighlighterOnly,
      setEraserMode,
      setEraserSize,
      showInk,
    ]
  );
}

export interface InkDockControlProps {
  session: InkToolSession;
  viewportHeight: number;
  canUndo: boolean;
  canRedo: boolean;
  strokeCount: number;
  aiAwareCount?: number;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  hideCollapsedTab?: boolean;
  enableShortcuts?: boolean;
}

export function InkDockControl({
  session,
  viewportHeight,
  canUndo,
  canRedo,
  strokeCount,
  aiAwareCount,
  onUndo,
  onRedo,
  onClear,
  hideCollapsedTab = false,
  enableShortcuts = true,
}: InkDockControlProps) {
  const { t } = useWorkbenchI18n();
  const isNarrowMobile = !useIsDesktopViewport(768);
  const { inkDockCompact, setInkDockCompact } = useMobilePrefs();
  const dockViewportRef = useRef<HTMLDivElement | null>(null);
  const shapesTriggerRef = useRef<HTMLButtonElement | null>(null);
  const styleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const eraserTriggerRef = useRef<HTMLButtonElement | null>(null);
  const flyoutPopoverRef = useRef<HTMLDivElement | null>(null);
  const confirmClearTimerRef = useRef<number | null>(null);

  const [dockSide, setDockSide] = useState<InkDockSide>(() =>
    readStoredDockSide(isNarrowMobile)
  );
  const [openFlyout, setOpenFlyout] = useState<OpenFlyout>(null);
  const [flyoutPopoverPos, setFlyoutPopoverPos] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dockDrag, setDockDrag] = useState<{
    dx: number;
    dy: number;
    previewSide: InkDockSide;
  } | null>(null);

  // Switch between mobile and desktop stored dock side when crossing 768px breakpoint
  const prevNarrowMobileRef = useRef(isNarrowMobile);
  useEffect(() => {
    if (prevNarrowMobileRef.current !== isNarrowMobile) {
      prevNarrowMobileRef.current = isNarrowMobile;
      setDockSide(readStoredDockSide(isNarrowMobile));
      setOpenFlyout(null);
    }
  }, [isNarrowMobile]);

  const {
    isDrawMode,
    setDrawMode,
    isDockOpen,
    setDockOpen,
    activeTool,
    setActiveTool,
    lastShapeTool,
    setLastShapeTool,
    activeColor,
    setActiveColor,
    activeWidth,
    setActiveWidth,
    eraserMode,
    setEraserMode,
    eraserSize,
    setEraserSize,
    eraserHighlighterOnly,
    setEraserHighlighterOnly,
    showInk,
    setShowInk,
    dockRootRef,
  } = session;

  // Android / PWA Back-Button Arbitration: close flyouts first, then dock + draw mode
  useBackHandler(BACK_PRIORITY.POPOVER, openFlyout !== null, () => {
    setOpenFlyout(null);
  });

  useBackHandler(BACK_PRIORITY.SUBMODE, isDockOpen || isDrawMode, () => {
    setOpenFlyout(null);
    setDockOpen(false);
    setDrawMode(false);
  });

  const updateFlyoutPopoverPosition = useCallback(
    (flyout: Exclude<OpenFlyout, null>) => {
      if (typeof window === 'undefined') return;
      const trigger =
        flyout === 'eraser'
          ? eraserTriggerRef.current
          : flyout === 'shapes'
            ? shapesTriggerRef.current
            : styleTriggerRef.current;
      const targetWidth =
        flyout === 'eraser' ? 252 : flyout === 'shapes' ? 296 : 236;
      const estimatedHeight =
        flyout === 'eraser' ? 210 : flyout === 'shapes' ? 68 : 112;
      const width = Math.min(targetWidth, window.innerWidth - 24);

      if (trigger && trigger.getClientRects().length > 0) {
        const rect = trigger.getBoundingClientRect();
        if (dockSide === 'left') {
          const left = Math.max(
            12,
            Math.min(rect.right + 10, window.innerWidth - width - 12)
          );
          const top = Math.max(
            12,
            Math.min(rect.top - 16, window.innerHeight - estimatedHeight - 12)
          );
          setFlyoutPopoverPos({ top, left, width, placeAbove: false });
          return;
        }
        if (dockSide === 'right') {
          const left = Math.max(
            12,
            Math.min(rect.left - width - 10, window.innerWidth - width - 12)
          );
          const top = Math.max(
            12,
            Math.min(rect.top - 16, window.innerHeight - estimatedHeight - 12)
          );
          setFlyoutPopoverPos({ top, left, width, placeAbove: false });
          return;
        }
        const left = Math.max(
          12,
          Math.min(
            rect.left + rect.width / 2 - width / 2,
            window.innerWidth - width - 12
          )
        );
        const spaceAbove = rect.top - 12;
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const placeAbove =
          dockSide === 'bottom'
            ? spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow
            : spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
        const top = placeAbove
          ? Math.max(
              Math.min(window.innerHeight - 12, estimatedHeight + 12),
              Math.min(window.innerHeight - 12, rect.top - 10)
            )
          : Math.max(
              12,
              Math.min(
                window.innerHeight - estimatedHeight - 12,
                rect.bottom + 10
              )
            );
        setFlyoutPopoverPos({ top, left, width, placeAbove });
        return;
      }
      const left = Math.max(12, Math.round((window.innerWidth - width) / 2));
      setFlyoutPopoverPos({ top: 72, left, width, placeAbove: false });
    },
    [dockSide]
  );

  useEffect(() => {
    if (!openFlyout) {
      setFlyoutPopoverPos(null);
      return;
    }
    const refresh = () => updateFlyoutPopoverPosition(openFlyout);
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    return () => {
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
    };
  }, [openFlyout, updateFlyoutPopoverPosition]);

  useEffect(() => {
    return () => {
      if (confirmClearTimerRef.current !== null) {
        window.clearTimeout(confirmClearTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (strokeCount === 0) {
      setConfirmClear(false);
    }
  }, [strokeCount]);

  useEffect(() => {
    if (!isDockOpen) {
      setOpenFlyout(null);
      setConfirmClear(false);
    }
  }, [isDockOpen]);

  // Close flyout on outside click (respecting portaled flyout popovers)
  useEffect(() => {
    if (!openFlyout) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return;
      if (dockRootRef.current?.contains(e.target)) return;
      if (flyoutPopoverRef.current?.contains(e.target)) return;
      setOpenFlyout(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [dockRootRef, openFlyout]);

  // Single global keyboard listener per dock: D / Esc / Ctrl+Z / Ctrl+Shift+Z
  // Undo & Redo continue working even when the dock is collapsed while drawing!
  useEffect(() => {
    if (!enableShortcuts) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;

      if (e.key === 'Escape') {
        if (openFlyout) {
          e.preventDefault();
          e.stopPropagation();
          setOpenFlyout(null);
          return;
        }
        if (isDrawMode || isDockOpen) {
          e.preventDefault();
          e.stopPropagation();
          setDrawMode(false);
          setDockOpen(false);
        }
        return;
      }

      if (isEditableTarget(e.target)) return;

      if (
        (e.key === 'd' || e.key === 'D') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setOpenFlyout(null);
        if (isDrawMode) {
          setDrawMode(false);
        } else {
          setDrawMode(true);
          setDockOpen(true);
        }
        return;
      }

      if (isDrawMode && (e.ctrlKey || e.metaKey)) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          onUndo();
        } else if ((lower === 'z' && e.shiftKey) || lower === 'y') {
          e.preventDefault();
          onRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    enableShortcuts,
    isDockOpen,
    isDrawMode,
    onRedo,
    onUndo,
    openFlyout,
    setDockOpen,
    setDrawMode,
  ]);

  const computeNearestEdge = useCallback(
    (clientX: number, clientY: number): InkDockSide => {
      const vp = dockViewportRef.current;
      if (!vp) return dockSide;
      const rect = vp.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return dockSide;
      const rx = clamp01((clientX - rect.left) / rect.width);
      const ry = clamp01((clientY - rect.top) / rect.height);
      const distances: Array<{ side: InkDockSide; d: number }> = [
        { side: 'left', d: rx },
        { side: 'right', d: 1 - rx },
        { side: 'top', d: ry },
        { side: 'bottom', d: 1 - ry },
      ];
      distances.sort((a, b) => a.d - b.d);
      return distances[0].side;
    },
    [dockSide]
  );

  const startMagneticDrag = useCallback(
    (
      e: ReactPointerEvent<HTMLElement>,
      opts?: { onClickIfNotDragged?: () => void }
    ) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let latestSide: InkDockSide = dockSide;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) > 6) {
          dragging = true;
          setOpenFlyout(null);
        }
        if (dragging) {
          latestSide = computeNearestEdge(ev.clientX, ev.clientY);
          setDockDrag({ dx, dy, previewSide: latestSide });
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (dragging) {
          setDockDrag(null);
          setDockSide(latestSide);
          writeStoredDockSide(latestSide, isNarrowMobile);
        } else {
          opts?.onClickIfNotDragged?.();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [computeNearestEdge, dockSide, isNarrowMobile]
  );

  const handleSelectTool = (tool: ActiveInkTool) => {
    setActiveTool(tool);
    setDrawMode(true);
    if (tool === 'highlighter' && activeColor === INK_COLORS[0].hex) {
      setActiveColor(INK_COLORS[4].hex);
    }
    if (tool !== 'eraser' && SHAPE_TOOLS.has(tool)) {
      setLastShapeTool(tool as ShapeToolKind);
    }
    setOpenFlyout(null);
  };

  const handleClearClick = () => {
    if (strokeCount === 0) return;
    if (confirmClear) {
      if (confirmClearTimerRef.current !== null) {
        window.clearTimeout(confirmClearTimerRef.current);
        confirmClearTimerRef.current = null;
      }
      setConfirmClear(false);
      onClear();
      return;
    }
    setConfirmClear(true);
    if (confirmClearTimerRef.current !== null) {
      window.clearTimeout(confirmClearTimerRef.current);
    }
    confirmClearTimerRef.current = window.setTimeout(() => {
      setConfirmClear(false);
    }, 2600);
  };

  const isVerticalDock = dockSide === 'left' || dockSide === 'right';
  const isShapeActive =
    isDrawMode && activeTool !== 'eraser' && SHAPE_TOOLS.has(activeTool);
  const ActiveShapeIcon =
    SHAPE_OPTIONS.find((opt) => opt.id === lastShapeTool)?.Icon ?? Shapes;

  const CollapsedToolIcon = !isDrawMode
    ? Pencil
    : activeTool === 'pencil'
      ? Pencil
      : activeTool === 'pen'
        ? PenTool
        : activeTool === 'highlighter'
          ? Highlighter
          : activeTool === 'eraser'
            ? Eraser
            : ActiveShapeIcon;

  const CollapseChevronIcon =
    dockSide === 'left'
      ? ChevronLeft
      : dockSide === 'right'
        ? ChevronRight
        : dockSide === 'top'
          ? ChevronUp
          : ChevronDown;

  const badgeCount = aiAwareCount ?? strokeCount;

  const dockAnchorPositionClass =
    dockSide === 'left'
      ? 'left-1 top-1/2 -translate-y-1/2'
      : dockSide === 'right'
        ? 'right-1 top-1/2 -translate-y-1/2'
        : dockSide === 'top'
          ? 'top-1.5 left-1/2 -translate-x-1/2'
          : 'bottom-2 left-1/2 -translate-x-1/2';

  const collapsedTabPositionClass =
    dockSide === 'left'
      ? 'left-0 top-1/2 -translate-y-1/2 rounded-r-xl border-l-0'
      : dockSide === 'right'
        ? 'right-0 top-1/2 -translate-y-1/2 rounded-l-xl border-r-0'
        : dockSide === 'top'
          ? 'top-0 left-1/2 -translate-x-1/2 rounded-b-xl border-t-0'
          : isNarrowMobile
            ? 'bottom-1.5 right-2 rounded-full'
            : 'bottom-0 left-1/2 -translate-x-1/2 rounded-t-xl border-b-0';

  const toolBtnSizeClass = isNarrowMobile
    ? inkDockCompact
      ? 'p-1 min-h-[34px] min-w-[34px]'
      : 'p-2 min-h-[42px] min-w-[42px]'
    : 'p-1.5 [@media(pointer:coarse)]:min-h-[34px] [@media(pointer:coarse)]:min-w-[34px]';

  const toolIconSizeClass =
    isNarrowMobile && !inkDockCompact ? 'w-4 h-4' : 'w-3.5 h-3.5';

  const snapHintText =
    dockDrag?.previewSide === 'left'
      ? t('ink.snapHintLeft')
      : dockDrag?.previewSide === 'right'
        ? t('ink.snapHintRight')
        : dockDrag?.previewSide === 'top'
          ? t('ink.snapHintTop')
          : t('ink.snapHintBottom');

  return (
    <div
      data-ink-overlay="true"
      className="sticky top-0 left-0 right-0 h-0 z-30 pointer-events-none"
    >
      <div
        ref={dockViewportRef}
        style={{ height: viewportHeight }}
        className="relative w-full pointer-events-none"
      >
        {/* Magnetic Snap Preview Strip While Dragging */}
        {dockDrag && (
          <div
            className={`pointer-events-none absolute flex items-center justify-center border-2 border-dashed border-current rounded-xl transition-opacity ${
              dockDrag.previewSide === 'left'
                ? 'left-1 top-6 bottom-6 w-11'
                : dockDrag.previewSide === 'right'
                  ? 'right-1 top-6 bottom-6 w-11'
                  : dockDrag.previewSide === 'top'
                    ? 'top-1 left-8 right-8 h-10'
                    : 'bottom-1 left-8 right-8 h-10'
            }`}
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--fill-cream) 78%, transparent)',
            }}
          >
            <span
              className={`text-[10px] font-black whitespace-nowrap ${
                dockDrag.previewSide === 'left' ||
                dockDrag.previewSide === 'right'
                  ? '[writing-mode:vertical-rl]'
                  : ''
              }`}
            >
              {snapHintText}
            </span>
          </div>
        )}

        {/* Collapsed Magnetic Edge Tab (independent of active drawing tool!) */}
        {!isDockOpen && !hideCollapsedTab && (
          <div
            ref={dockRootRef}
            data-testid="ink-dock-collapsed"
            data-no-swipe="true"
            style={
              dockDrag
                ? {
                    transform: `translate3d(${dockDrag.dx}px, ${dockDrag.dy}px, 0)`,
                  }
                : undefined
            }
            className={`pointer-events-auto absolute ${collapsedTabPositionClass} border-2 border-current ${
              isDrawMode ? 'fill-cream' : 'fill-paper hover:bg-[var(--fill-cream)]'
            } shadow-[2px_2px_0_var(--shadow-ink)] ${
              isNarrowMobile && dockSide === 'bottom'
                ? 'px-2 py-1 min-h-[36px] min-w-[36px]'
                : 'p-1 [@media(pointer:coarse)]:min-h-[40px] [@media(pointer:coarse)]:min-w-[36px]'
            } flex ${
              isVerticalDock ? 'flex-col' : 'flex-row'
            } items-center justify-center gap-1 touch-none select-none transition-colors`}
          >
            <button
              type="button"
              onPointerDown={(e) =>
                startMagneticDrag(e, {
                  onClickIfNotDragged: () => {
                    if (!isDrawMode) setDrawMode(true);
                    setDockOpen(true);
                  },
                })
              }
              title={
                isDrawMode
                  ? t('ink.collapsedDrawingTitle')
                  : badgeCount > 0
                    ? `${t('ink.collapsedTitle')} · ${t('ink.aiAwareShort', { count: badgeCount })}`
                    : t('ink.collapsedTitle')
              }
              aria-label={t('ink.collapsedTitle')}
              className={`p-1 inline-flex ${
                isVerticalDock ? 'flex-col' : 'flex-row'
              } items-center justify-center gap-1 cursor-grab active:cursor-grabbing rounded-lg`}
            >
              <span className="relative inline-flex items-center justify-center">
                <CollapsedToolIcon className="w-3.5 h-3.5 shrink-0" />
                {isDrawMode && activeTool !== 'eraser' && (
                  <span
                    className="absolute -bottom-0.5 -right-1 w-2 h-2 rounded-full border border-current"
                    style={{ backgroundColor: activeColor }}
                  />
                )}
              </span>
              {badgeCount > 0 && (
                <span className="min-w-[16px] h-[16px] px-1 rounded-full border border-current fill-mint text-[9px] font-black leading-none inline-flex items-center justify-center">
                  {badgeCount}
                </span>
              )}
            </button>

            {isDrawMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawMode(false);
                }}
                title={t('ink.tool.cursor')}
                aria-label={t('ink.tool.cursor')}
                className="p-1 rounded-lg border border-current/60 fill-paper hover:bg-[var(--fill-sky)] inline-flex items-center justify-center cursor-pointer"
              >
                <MousePointer2 className="w-3 h-3 shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* Expanded 4-Edge Magnetic Ink Dock (Viewport-Bounded + Pinned Unclippable Close Slot) */}
        {isDockOpen && (
          <div
            ref={dockRootRef}
            data-testid="ink-dock-expanded"
            data-dock-side={dockSide}
            data-no-swipe="true"
            style={
              dockDrag
                ? {
                    transform: `translate3d(${dockDrag.dx}px, ${dockDrag.dy}px, 0)`,
                  }
                : undefined
            }
            className={`pointer-events-auto absolute ${dockAnchorPositionClass} rounded-2xl border-2 border-current fill-paper shadow-[3px_3px_0_var(--shadow-ink)] ${
              isNarrowMobile && inkDockCompact ? 'p-0.5' : 'p-1'
            } flex ${
              isVerticalDock
                ? 'flex-col max-h-[calc(100%-12px)]'
                : 'flex-row max-w-[calc(100%-12px)]'
            } items-center gap-1 select-none`}
          >
            {/* Region 1: Scrollable Tools Strip */}
            <div
              onScroll={() => {
                if (openFlyout) updateFlyoutPopoverPosition(openFlyout);
              }}
              className={`flex-auto min-w-0 min-h-0 flex ${
                isVerticalDock
                  ? 'flex-col overflow-y-auto overflow-x-hidden touch-pan-y'
                  : 'flex-row overflow-x-auto overflow-y-hidden touch-pan-x'
              } items-center ${
                isNarrowMobile && inkDockCompact ? 'gap-0.5' : 'gap-1'
              } no-scrollbar`}
            >
              {/* Drag Grip Handle */}
              <button
                type="button"
                onPointerDown={(e) => startMagneticDrag(e)}
                title={t('ink.dragDockTitle')}
                aria-label={t('ink.dragDockTitle')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-lg opacity-65 hover:opacity-100 hover:bg-[var(--bg-muted)] touch-none select-none cursor-grab active:cursor-grabbing shrink-0`}
              >
                {isVerticalDock ? (
                  <GripHorizontal className={toolIconSizeClass} />
                ) : (
                  <GripVertical className={toolIconSizeClass} />
                )}
              </button>

              {/* Cursor / Text Selection Mode */}
              <button
                type="button"
                onClick={() => {
                  setOpenFlyout(null);
                  setDrawMode(false);
                }}
                title={t('ink.tool.cursor')}
                aria-label={t('ink.tool.cursor')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  !isDrawMode
                    ? 'border-current fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <MousePointer2 className={toolIconSizeClass} />
              </button>

              {/* Pencil */}
              <button
                type="button"
                onClick={() => handleSelectTool('pencil')}
                title={t('ink.tool.pencil')}
                aria-label={t('ink.tool.pencil')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  isDrawMode && activeTool === 'pencil'
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <Pencil className={toolIconSizeClass} />
              </button>

              {/* Rollerball Gel Pen */}
              <button
                type="button"
                onClick={() => handleSelectTool('pen')}
                title={t('ink.tool.pen')}
                aria-label={t('ink.tool.pen')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  isDrawMode && activeTool === 'pen'
                    ? 'border-current fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <PenTool className={toolIconSizeClass} />
              </button>

              {/* Highlighter */}
              <button
                type="button"
                onClick={() => handleSelectTool('highlighter')}
                title={t('ink.tool.highlighter')}
                aria-label={t('ink.tool.highlighter')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  isDrawMode && activeTool === 'highlighter'
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <Highlighter className={toolIconSizeClass} />
              </button>

              {/* Shapes 1-Level Viewport-Clamped Flyout Trigger */}
              <button
                ref={shapesTriggerRef}
                type="button"
                onClick={() => {
                  if (openFlyout === 'shapes') {
                    setOpenFlyout(null);
                  } else {
                    updateFlyoutPopoverPosition('shapes');
                    setOpenFlyout('shapes');
                  }
                }}
                title={t('ink.tool.shapes')}
                aria-label={t('ink.tool.shapes')}
                aria-expanded={openFlyout === 'shapes'}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  isShapeActive || openFlyout === 'shapes'
                    ? 'border-current fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <ActiveShapeIcon className={toolIconSizeClass} />
              </button>

              {/* GoodNotes-Style Dual-Mode & 3-Size Eraser */}
              <button
                ref={eraserTriggerRef}
                type="button"
                data-testid="ink-tool-eraser"
                onClick={() => {
                  if (isDrawMode && activeTool === 'eraser') {
                    if (openFlyout === 'eraser') {
                      setOpenFlyout(null);
                    } else {
                      updateFlyoutPopoverPosition('eraser');
                      setOpenFlyout('eraser');
                    }
                  } else {
                    setActiveTool('eraser');
                    setDrawMode(true);
                    updateFlyoutPopoverPosition('eraser');
                    setOpenFlyout('eraser');
                  }
                }}
                title={t('ink.tool.eraser')}
                aria-label={t('ink.tool.eraser')}
                aria-expanded={openFlyout === 'eraser'}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                  isDrawMode && activeTool === 'eraser'
                    ? 'border-current fill-coral shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <Eraser className={toolIconSizeClass} />
              </button>

              {/* Color & Stroke Width 1-Level Viewport-Clamped Flyout Trigger */}
              <button
                ref={styleTriggerRef}
                type="button"
                onClick={() => {
                  if (openFlyout === 'style') {
                    setOpenFlyout(null);
                  } else {
                    updateFlyoutPopoverPosition('style');
                    setOpenFlyout('style');
                  }
                }}
                title={t('ink.colorWidthTitle')}
                aria-label={t('ink.colorWidthTitle')}
                aria-expanded={openFlyout === 'style'}
                className={`${toolBtnSizeClass} rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 inline-flex items-center justify-center ${
                  openFlyout === 'style'
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-transparent hover:border-current/40'
                }`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-full border-[1.5px] border-current block"
                  style={{ backgroundColor: activeColor }}
                />
              </button>

              {/* Hairline Divider */}
              <span
                aria-hidden="true"
                className={
                  isVerticalDock
                    ? 'w-5 h-[1.5px] bg-current/25 my-0.5 shrink-0'
                    : 'h-5 w-[1.5px] bg-current/25 mx-0.5 shrink-0'
                }
              />

              {/* Undo / Redo */}
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title={t('ink.undo')}
                aria-label={t('ink.undo')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border border-transparent hover:border-current/40 cursor-pointer disabled:opacity-35 shrink-0`}
              >
                <Undo2 className={toolIconSizeClass} />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title={t('ink.redo')}
                aria-label={t('ink.redo')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border border-transparent hover:border-current/40 cursor-pointer disabled:opacity-35 shrink-0`}
              >
                <Redo2 className={toolIconSizeClass} />
              </button>

              {/* Show / Hide Ink */}
              <button
                type="button"
                onClick={() => setShowInk((v) => !v)}
                title={showInk ? t('ink.hideInk') : t('ink.showInk')}
                aria-label={showInk ? t('ink.hideInk') : t('ink.showInk')}
                className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] cursor-pointer shrink-0 ${
                  showInk
                    ? 'border-transparent hover:border-current/40'
                    : 'border-current fill-cream'
                }`}
              >
                {showInk ? (
                  <Eye className={toolIconSizeClass} />
                ) : (
                  <EyeOff className={toolIconSizeClass} />
                )}
              </button>

              {/* 2-Click Clear */}
              <button
                type="button"
                disabled={strokeCount === 0}
                onClick={handleClearClick}
                title={
                  confirmClear ? t('ink.clearConfirmTitle') : t('ink.clear')
                }
                aria-label={t('ink.clear')}
                className={`${
                  confirmClear
                    ? 'min-h-[34px] min-w-[34px] px-1.5 py-1 bg-[#C82829] text-white border-[#1E1D1B] text-[9.5px] font-black'
                    : `${toolBtnSizeClass} border-transparent hover:border-current/40 hover:bg-[var(--fill-coral)]`
                } inline-flex items-center justify-center rounded-xl border-[1.5px] cursor-pointer disabled:opacity-35 shrink-0`}
              >
                {confirmClear ? (
                  <span>{t('ink.clearConfirm')}</span>
                ) : (
                  <Trash2 className={toolIconSizeClass} />
                )}
              </button>

              {/* Passive AI Awareness Indicator Dot */}
              {badgeCount > 0 && (
                <span
                  title={t('ink.aiAwareTitle', { count: badgeCount })}
                  className="px-1.5 py-0.5 rounded-full border border-current fill-mint text-[9px] font-black leading-none inline-flex items-center gap-0.5 shrink-0"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#15803D]" />
                  {badgeCount}
                </span>
              )}

              {/* Mobile Compact / Standard Dock Size Toggle */}
              {isNarrowMobile && (
                <button
                  type="button"
                  data-testid="ink-dock-compact-toggle"
                  onClick={() => setInkDockCompact(!inkDockCompact)}
                  title={t('mobile.ink.compactToggle')}
                  aria-label={t('mobile.ink.compactToggle')}
                  aria-pressed={inkDockCompact}
                  className={`${toolBtnSizeClass} inline-flex items-center justify-center rounded-xl border-[1.5px] transition-colors cursor-pointer shrink-0 ${
                    inkDockCompact
                      ? 'border-current/45 fill-paper hover:bg-[var(--bg-muted)]'
                      : 'border-current fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                  }`}
                >
                  {inkDockCompact ? (
                    <Maximize2 className={toolIconSizeClass} />
                  ) : (
                    <Minimize2 className={toolIconSizeClass} />
                  )}
                </button>
              )}
            </div>

            {/* Crisp Hairline Divider Separating Tools Strip from Pinned Close Slot */}
            <span
              aria-hidden="true"
              className={
                isVerticalDock
                  ? 'w-6 h-[1.5px] bg-current/30 shrink-0'
                  : 'h-6 w-[1.5px] bg-current/30 shrink-0'
              }
            />

            {/* Region 2: Pinned Non-Scrolling Close / Exit Slot (Always Reachable!) */}
            <div className="shrink-0 flex items-center justify-center">
              <button
                type="button"
                data-testid="ink-dock-close"
                onClick={() => {
                  setOpenFlyout(null);
                  setDockOpen(false);
                  if (isNarrowMobile) {
                    setDrawMode(false);
                  }
                }}
                title={
                  isNarrowMobile
                    ? t('mobile.ink.exitDraw')
                    : t('ink.collapseTitle')
                }
                aria-label={t('mobile.ink.closeDock')}
                className={`min-h-[38px] min-w-[38px] p-1.5 inline-flex items-center justify-center rounded-xl border-[1.5px] border-current cursor-pointer shrink-0 transition-opacity ${
                  isNarrowMobile
                    ? 'bg-[var(--ink)] text-[var(--bg-surface)] hover:opacity-90'
                    : 'fill-cream hover:bg-[var(--fill-sky)]'
                }`}
              >
                {isNarrowMobile ? (
                  <X className="w-4 h-4 stroke-[2.5]" />
                ) : (
                  <CollapseChevronIcon className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        )}

        {/* Viewport-Clamped Portaled Flyout: Shapes */}
        {isDockOpen &&
          openFlyout === 'shapes' &&
          flyoutPopoverPos &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={flyoutPopoverRef}
              data-testid="ink-shapes-options"
              data-ink-overlay="true"
              data-no-ai-context="true"
              data-no-swipe="true"
              style={{
                position: 'fixed',
                top: flyoutPopoverPos.top,
                left: flyoutPopoverPos.left,
                maxWidth: 'calc(100vw - 24px)',
                transform: flyoutPopoverPos.placeAbove
                  ? 'translateY(-100%)'
                  : undefined,
              }}
              className="z-[85] rounded-xl border-2 border-current fill-paper shadow-[4px_4px_0_var(--shadow-ink)] p-1.5 flex flex-wrap items-center gap-1 select-none"
            >
              {SHAPE_OPTIONS.map(({ id, labelKey, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTool(id)}
                  title={t(labelKey)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg border-[1.5px] text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                    activeTool === id
                      ? 'border-current fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border-transparent hover:border-current/40'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t(labelKey)}</span>
                </button>
              ))}
            </div>,
            document.body
          )}

        {/* Viewport-Clamped Portaled Flyout: 5 Colors + 3 Stroke Widths */}
        {isDockOpen &&
          openFlyout === 'style' &&
          flyoutPopoverPos &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={flyoutPopoverRef}
              data-testid="ink-style-options"
              data-ink-overlay="true"
              data-no-ai-context="true"
              data-no-swipe="true"
              style={{
                position: 'fixed',
                top: flyoutPopoverPos.top,
                left: flyoutPopoverPos.left,
                width: flyoutPopoverPos.width,
                transform: flyoutPopoverPos.placeAbove
                  ? 'translateY(-100%)'
                  : undefined,
              }}
              className="z-[85] rounded-xl border-2 border-current fill-paper shadow-[4px_4px_0_var(--shadow-ink)] p-2 flex flex-col gap-2 select-none max-w-[calc(100vw-24px)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                {INK_COLORS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setActiveColor(preset.hex);
                      if (activeTool === 'eraser') setActiveTool('pen');
                    }}
                    title={t(COLOR_LABEL_KEYS[preset.id])}
                    aria-label={t(COLOR_LABEL_KEYS[preset.id])}
                    className={`w-6 h-6 [@media(pointer:fine)]:w-5 [@media(pointer:fine)]:h-5 rounded-full border-[1.5px] border-current cursor-pointer transition-transform ${
                      activeColor === preset.hex
                        ? 'ring-2 ring-current ring-offset-1 scale-110'
                        : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1 pt-1 border-t border-dashed border-current/25">
                {INK_WIDTHS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setActiveWidth(preset.width);
                      setOpenFlyout(null);
                    }}
                    className={`flex-1 min-h-[34px] px-2 py-1 rounded-lg border-[1.5px] text-[10.5px] font-black inline-flex items-center justify-center gap-1 cursor-pointer ${
                      activeWidth === preset.width
                        ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'border-transparent hover:border-current/35'
                    }`}
                  >
                    <span
                      className="rounded-full bg-current inline-block shrink-0"
                      style={{
                        width: Math.max(4, preset.width + 2),
                        height: Math.max(4, preset.width + 2),
                      }}
                    />
                    <span>{t(WIDTH_LABEL_KEYS[preset.id])}</span>
                  </button>
                ))}
              </div>
            </div>,
            document.body
          )}

        {/* Viewport-Clamped GoodNotes Eraser Options Popover (Mode + 3 Sizes + Highlighter-Only) */}
        {isDockOpen &&
          openFlyout === 'eraser' &&
          flyoutPopoverPos &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={flyoutPopoverRef}
              data-testid="ink-eraser-options"
              data-ink-overlay="true"
              data-no-ai-context="true"
              data-no-swipe="true"
              style={{
                position: 'fixed',
                top: flyoutPopoverPos.top,
                left: flyoutPopoverPos.left,
                width: flyoutPopoverPos.width,
                transform: flyoutPopoverPos.placeAbove
                  ? 'translateY(-100%)'
                  : undefined,
              }}
              className="z-[85] rounded-xl border-2 border-current fill-paper shadow-[4px_4px_0_var(--shadow-ink)] p-2.5 space-y-2.5 select-none max-w-[calc(100vw-24px)] max-h-[calc(100dvh-24px)] overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black inline-flex items-center gap-1">
                  <Eraser className="w-3.5 h-3.5 shrink-0" />
                  {t('ink.eraser.optionsTitle')}
                </span>
                <span className="px-1.5 py-0.5 rounded border border-current/45 fill-cream text-[9.5px] font-mono font-black">
                  {ERASER_RADIUS_PX[eraserSize] * 2}px
                </span>
              </div>

              {/* Dual-Mode Toggle: Precision vs Entire Stroke */}
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg border-[1.5px] border-current bg-[var(--bg-muted)]">
                <button
                  type="button"
                  data-testid="eraser-mode-precision"
                  onClick={() => setEraserMode('precision')}
                  title={t('ink.eraser.modePrecisionHint')}
                  className={`px-2 py-1 rounded-md text-[11px] font-black transition-colors cursor-pointer truncate ${
                    eraserMode === 'precision'
                      ? 'border border-current fill-coral shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border border-transparent opacity-75 hover:opacity-100'
                  }`}
                >
                  {t('ink.eraser.modePrecision')}
                </button>
                <button
                  type="button"
                  data-testid="eraser-mode-stroke"
                  onClick={() => setEraserMode('stroke')}
                  title={t('ink.eraser.modeStrokeHint')}
                  className={`px-2 py-1 rounded-md text-[11px] font-black transition-colors cursor-pointer truncate ${
                    eraserMode === 'stroke'
                      ? 'border border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                      : 'border border-transparent opacity-75 hover:opacity-100'
                  }`}
                >
                  {t('ink.eraser.modeStroke')}
                </button>
              </div>

              {/* 3 Tactile Circular Size Dots (sm: 10px, md: 22px, lg: 40px) */}
              <div className="space-y-1">
                <div className="text-[10px] font-extrabold opacity-75">
                  {t('ink.eraser.sizeLabel')}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {ERASER_SIZE_PRESETS.map((preset) => {
                    const active = eraserSize === preset.id;
                    const dotPx = ERASER_DOT_PREVIEW_PX[preset.id];
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`eraser-size-${preset.id}`}
                        onClick={() => setEraserSize(preset.id)}
                        className={`min-h-[36px] px-1.5 py-1 rounded-lg border-[1.5px] inline-flex items-center justify-center gap-1.5 text-[11px] font-black transition-colors cursor-pointer ${
                          active
                            ? 'border-current fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                            : 'border-current/35 fill-paper hover:bg-[var(--bg-muted)]'
                        }`}
                      >
                        <span
                          className="rounded-full border-[1.5px] border-dashed border-current fill-coral inline-block shrink-0"
                          style={{ width: dotPx, height: dotPx }}
                        />
                        <span>{t(ERASER_SIZE_LABEL_KEYS[preset.id])}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Highlighter-Only Toggle Switch */}
              <button
                type="button"
                role="switch"
                aria-checked={eraserHighlighterOnly}
                data-testid="eraser-highlighter-only"
                onClick={() => setEraserHighlighterOnly(!eraserHighlighterOnly)}
                title={t('ink.eraser.highlighterOnlyHint')}
                className={`w-full px-2 py-1.5 rounded-lg border-[1.5px] flex items-center justify-between gap-2 text-[11px] font-black transition-colors cursor-pointer ${
                  eraserHighlighterOnly
                    ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'border-current/40 fill-paper hover:bg-[var(--bg-muted)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Highlighter className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {t('ink.eraser.highlighterOnly')}
                  </span>
                </span>
                <span
                  className={`w-7 h-4 rounded-full border-[1.5px] border-current p-[1px] inline-flex items-center transition-colors shrink-0 ${
                    eraserHighlighterOnly
                      ? 'bg-[#15803D] justify-end'
                      : 'bg-[var(--bg-muted)] justify-start'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-white border border-current block" />
                </span>
              </button>
            </div>,
            document.body
          )}
      </div>
    </div>
  );
}

export interface InkAnnotationOverlayProps {
  /** Persistent storage targetKey (e.g. `card:${card.id}` or `pdf:${card.id}:p1`). Omit for ephemeral strokes. */
  targetKey?: string;
  /** Card ID registered into automatic AI ink awareness (omit when parent handles multi-page awareness). */
  awarenessCardId?: string;
  /** Anchor kind attached to created strokes. */
  anchorKind?: InkAnchorKind;
  /** Optional anchor target identifier (e.g. `p-3` for PDF pages). */
  anchorTargetId?: string;
  /** Optional shared tool session for multi-page surfaces (e.g. PdfReaderSurface sharing ONE dock). */
  sharedSession?: InkToolSession;
  /** Omit rendering the magnetic dock (used when parent renders ONE shared InkDockControl). */
  hideDock?: boolean;
  /** Optional controlled draw mode (when not using sharedSession). */
  drawMode?: boolean;
  onDrawModeChange?: (active: boolean) => void;
  /** Initial expanded draw state when uncontrolled (default false = collapsed edge tab). */
  defaultDrawMode?: boolean;
  /** Optional callback invoked whenever strokes array updates. */
  onStrokesChange?: (strokes: InkStroke[]) => void;
  /** Detailed strokes update callback including whether the update came from a live user edit. */
  onStrokesUpdate?: (
    strokes: InkStroke[],
    dirtyForVision: boolean,
    containerEl: HTMLElement | null
  ) => void;
  /** Reports active page Undo/Redo/Clear handles to a shared parent dock. */
  onPageActive?: (handle: InkPageActionHandle) => void;
  /** Optional media element (<video>/<canvas>/<img>) for pixel-crisp silent vision snapshots. */
  mediaElRef?: RefObject<
    HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | null
  >;
  /** Title & excerpt fallback metadata for silent vision snapshots. */
  captureTitle?: string;
  captureExcerptText?: string;
  /** Hide the collapsed edge tab when drawMode is false. */
  hideCollapsedTab?: boolean;
  /** Enable keyboard shortcuts (D / Esc / Ctrl+Z / Ctrl+Shift+Z). Default true when !hideDock. */
  enableShortcuts?: boolean;
  /** Optional class on the flat root container. */
  className?: string;
  children: ReactNode;
}

export function InkAnnotationOverlay({
  targetKey,
  awarenessCardId,
  anchorKind = 'card',
  anchorTargetId,
  sharedSession,
  hideDock = false,
  drawMode: controlledDrawMode,
  onDrawModeChange,
  defaultDrawMode = false,
  onStrokesChange,
  onStrokesUpdate,
  onPageActive,
  mediaElRef,
  captureTitle,
  captureExcerptText,
  hideCollapsedTab = false,
  enableShortcuts = true,
  className = '',
  children,
}: InkAnnotationOverlayProps) {
  const setCardInkAwareness = useOSStore((s) => s.setCardInkAwareness);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const localSession = useInkToolSession(
    defaultDrawMode,
    controlledDrawMode,
    onDrawModeChange
  );
  const session = sharedSession ?? localSession;
  const {
    isDrawMode,
    setDrawMode,
    activeTool,
    activeColor,
    activeWidth,
    eraserMode,
    eraserSize,
    eraserHighlighterOnly,
    showInk,
    setShowInk,
    hasSeenStylus,
    markStylusSeen,
    dockRootRef,
  } = session;

  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<InkStroke | null>(null);
  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);
  const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number } | null>(
    null
  );
  const [surfaceSize, setSurfaceSize] = useState<{ w: number; h: number }>({
    w: 640,
    h: 480,
  });
  const [viewportHeight, setViewportHeight] = useState<number>(480);

  const strokesRef = useRef<InkStroke[]>(strokes);
  strokesRef.current = strokes;
  const draftStrokeRef = useRef<InkStroke | null>(null);
  const isDrawModeRef = useRef(isDrawMode);
  isDrawModeRef.current = isDrawMode;
  const hasMeasuredSizeRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const eraserSessionSnapshotRef = useRef<InkStroke[] | null>(null);
  const eraserDidEraseRef = useRef<boolean>(false);
  const lastEraserPtRef = useRef<[number, number] | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyTargetKeyRef = useRef<string | null>(null);
  const fetchSeqRef = useRef<number>(0);

  // Clear live eraser ring cursor when leaving eraser tool or draw mode
  useEffect(() => {
    if (!isDrawMode || activeTool !== 'eraser') {
      setEraserCursor(null);
    }
  }, [activeTool, isDrawMode]);

  // Sync SVG coordinate dimensions lazily whenever draw mode activates or ink strokes exist
  useEffect(() => {
    if (!isDrawMode && strokes.length === 0) return;
    const rootEl = rootRef.current;
    if (!rootEl) return;
    const w = Math.max(1, rootEl.clientWidth);
    const h = Math.max(1, rootEl.clientHeight);
    setSurfaceSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
  }, [isDrawMode, strokes.length]);

  // Keep SVG coordinate dimensions & viewport height synced via rAF-coalesced ResizeObserver
  // (no redundant window.resize; skips idle overlays with zero strokes during fast resize)
  useEffect(() => {
    const rootEl = rootRef.current;
    if (!rootEl) return;

    const scrollParent = hideDock ? null : findScrollAncestor(rootEl);
    let rafId: number | null = null;

    const measure = () => {
      const w = Math.max(1, rootEl.clientWidth);
      const h = Math.max(1, rootEl.clientHeight);
      const needsSurfaceSync =
        !hasMeasuredSizeRef.current ||
        isDrawModeRef.current ||
        strokesRef.current.length > 0 ||
        draftStrokeRef.current !== null;
      hasMeasuredSizeRef.current = true;
      if (needsSurfaceSync) {
        setSurfaceSize((prev) =>
          prev.w === w && prev.h === h ? prev : { w, h }
        );
      }
      if (!hideDock) {
        const visibleH = scrollParent
          ? Math.max(140, Math.min(h, scrollParent.clientHeight - 16))
          : Math.max(140, h);
        setViewportHeight((prev) => (prev === visibleH ? prev : visibleH));
      }
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    measure();
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(rootEl);
    if (scrollParent) {
      ro.observe(scrollParent);
    }
    return () => {
      ro.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [hideDock]);

  // Automatic single-card AI ink awareness
  const reportAwareness = useCallback(
    (nextStrokes: InkStroke[], dirtyForVision: boolean) => {
      onStrokesUpdate?.(nextStrokes, dirtyForVision, rootRef.current);
      if (!awarenessCardId) return;
      if (nextStrokes.length === 0) {
        setCardInkAwareness(awarenessCardId, null);
        return;
      }
      const context = extractInkRegionContext(rootRef.current, nextStrokes);
      if (!context) {
        setCardInkAwareness(awarenessCardId, null);
        return;
      }
      const snapshotStrokes = nextStrokes;
      setCardInkAwareness(awarenessCardId, {
        context,
        captureSnapshot: () =>
          captureAnnotatedRegionDataUrl({
            containerEl: mediaElRef?.current ? undefined : rootRef.current,
            mediaEl: mediaElRef?.current ?? undefined,
            strokes: snapshotStrokes,
            title: captureTitle,
            excerptText: captureExcerptText,
          }),
        dirtyForVision,
      });
    },
    [
      awarenessCardId,
      captureExcerptText,
      captureTitle,
      mediaElRef,
      onStrokesUpdate,
      setCardInkAwareness,
    ]
  );

  const schedulePersist = useCallback(
    (key: string | undefined, nextStrokes: InkStroke[]) => {
      if (!key) return;
      dirtyTargetKeyRef.current = key;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        dirtyTargetKeyRef.current = null;
        void saveAnnotationDoc(key, nextStrokes).catch(() => {});
      }, SAVE_DEBOUNCE_MS);
    },
    []
  );

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pendingKey = dirtyTargetKeyRef.current;
    if (pendingKey) {
      dirtyTargetKeyRef.current = null;
      void saveAnnotationDoc(pendingKey, strokesRef.current).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Load persisted annotations on targetKey change
  useEffect(() => {
    flushPendingSave();
    setUndoStack([]);
    setRedoStack([]);
    setDraftStroke(null);
    draftStrokeRef.current = null;

    if (!targetKey) {
      setStrokes([]);
      onStrokesChange?.([]);
      return;
    }

    const seq = ++fetchSeqRef.current;
    let cancelled = false;
    void fetchAnnotationDoc(targetKey)
      .then((doc) => {
        if (cancelled || seq !== fetchSeqRef.current) return;
        const loaded = Array.isArray(doc.strokes) ? doc.strokes : [];
        setStrokes(loaded);
        onStrokesChange?.(loaded);
        window.requestAnimationFrame(() => {
          if (!cancelled && seq === fetchSeqRef.current) {
            reportAwareness(loaded, false);
          }
        });
      })
      .catch(() => {
        if (cancelled || seq !== fetchSeqRef.current) return;
        setStrokes([]);
        onStrokesChange?.([]);
        if (awarenessCardId) {
          setCardInkAwareness(awarenessCardId, null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    targetKey,
    awarenessCardId,
    flushPendingSave,
    onStrokesChange,
    reportAwareness,
    setCardInkAwareness,
  ]);

  const commitStrokes = useCallback(
    (nextStrokes: InkStroke[], prevSnapshot: InkStroke[]) => {
      setUndoStack((stack) => [
        ...stack.slice(-(MAX_HISTORY - 1)),
        prevSnapshot,
      ]);
      setRedoStack([]);
      setStrokes(nextStrokes);
      onStrokesChange?.(nextStrokes);
      schedulePersist(targetKey, nextStrokes);
      reportAwareness(nextStrokes, true);
    },
    [onStrokesChange, reportAwareness, schedulePersist, targetKey]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    const current = strokesRef.current;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), current]);
    setStrokes(prev);
    onStrokesChange?.(prev);
    schedulePersist(targetKey, prev);
    reportAwareness(prev, true);
  }, [onStrokesChange, reportAwareness, schedulePersist, targetKey, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    const current = strokesRef.current;
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), current]);
    setStrokes(next);
    onStrokesChange?.(next);
    schedulePersist(targetKey, next);
    reportAwareness(next, true);
  }, [onStrokesChange, redoStack, reportAwareness, schedulePersist, targetKey]);

  const handleClear = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    commitStrokes([], strokesRef.current);
  }, [commitStrokes]);

  const pageActionHandle = useMemo<InkPageActionHandle>(
    () => ({
      undo: handleUndo,
      redo: handleRedo,
      clear: handleClear,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      strokeCount: strokes.length,
    }),
    [
      handleClear,
      handleRedo,
      handleUndo,
      redoStack.length,
      strokes.length,
      undoStack.length,
    ]
  );

  // Keep parent shared dock synced when this page has active history/interaction
  const interactedRef = useRef(false);
  useEffect(() => {
    if (interactedRef.current && onPageActive) {
      onPageActive(pageActionHandle);
    }
  }, [onPageActive, pageActionHandle]);

  const toNormalizedPoint = useCallback(
    (
      ev: PointerEvent | ReactPointerEvent
    ): [number, number, number] | null => {
      const el = rootRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const nx = clamp01((ev.clientX - rect.left) / rect.width);
      const ny = clamp01((ev.clientY - rect.top) / rect.height);
      const pressure =
        ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0.5;
      return [nx, ny, pressure];
    },
    []
  );

  const updateEraserCursorFromEvent = useCallback(
    (ev: PointerEvent | ReactPointerEvent) => {
      if (!isDrawMode || activeTool !== 'eraser') return;
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setEraserCursor({
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
      });
    },
    [activeTool, isDrawMode]
  );

  const applyEraseSegment = useCallback(
    (prevPt: readonly [number, number], currPt: readonly [number, number]) => {
      const current = strokesRef.current;
      if (current.length === 0) return;
      const w = rootRef.current?.clientWidth || surfaceSize.w;
      const h = rootRef.current?.clientHeight || surfaceSize.h;
      const radiusPx = ERASER_RADIUS_PX[eraserSize];
      const opts = { highlighterOnly: eraserHighlighterOnly };
      const res =
        eraserMode === 'precision'
          ? eraseStrokesPrecision(current, prevPt, currPt, radiusPx, w, h, opts)
          : eraseStrokesWhole(current, prevPt, currPt, radiusPx, w, h, opts);
      if (res.changed) {
        if (!eraserSessionSnapshotRef.current) {
          eraserSessionSnapshotRef.current = current;
        }
        eraserDidEraseRef.current = true;
        strokesRef.current = res.strokes;
        setStrokes(res.strokes);
      }
    },
    [eraserHighlighterOnly, eraserMode, eraserSize, surfaceSize.h, surfaceSize.w]
  );

  const beginStrokeFromPointer = useCallback(
    (e: ReactPointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const pt = toNormalizedPoint(e);
      if (!pt) return;

      interactedRef.current = true;
      onPageActive?.(pageActionHandle);
      setShowInk(true);
      activePointerIdRef.current = e.pointerId;
      try {
        svgRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }

      if (activeTool === 'eraser') {
        eraserSessionSnapshotRef.current = strokesRef.current;
        eraserDidEraseRef.current = false;
        const startPt: [number, number] = [pt[0], pt[1]];
        lastEraserPtRef.current = startPt;
        updateEraserCursorFromEvent(e);
        applyEraseSegment(startPt, startPt);
        return;
      }

      const refW = rootRef.current?.clientWidth || surfaceSize.w;
      const newStroke: InkStroke = {
        id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: activeTool,
        color: activeColor,
        width: activeWidth,
        opacity: getDefaultOpacityForTool(activeTool),
        anchor: {
          kind: anchorKind,
          ...(anchorTargetId ? { targetId: anchorTargetId } : {}),
          refWidth: refW,
        },
        points: SHAPE_TOOLS.has(activeTool) ? [pt, pt] : [pt],
        createdAt: new Date().toISOString(),
      };
      draftStrokeRef.current = newStroke;
      setDraftStroke(newStroke);
    },
    [
      activeColor,
      activeTool,
      activeWidth,
      anchorKind,
      anchorTargetId,
      applyEraseSegment,
      onPageActive,
      pageActionHandle,
      setShowInk,
      surfaceSize.w,
      toNormalizedPoint,
      updateEraserCursorFromEvent,
    ]
  );

  // Apple Pencil / Stylus immediate drawing even while in Read Mode
  const handleRootPointerDownCapture = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'pen') return;
      if (
        dockRootRef.current &&
        e.target instanceof Node &&
        dockRootRef.current.contains(e.target)
      ) {
        return;
      }
      if (!hasSeenStylus) {
        markStylusSeen();
      }
      if (!isDrawMode) {
        e.preventDefault();
        setDrawMode(true);
        beginStrokeFromPointer(e);
      }
    },
    [
      beginStrokeFromPointer,
      dockRootRef,
      hasSeenStylus,
      isDrawMode,
      markStylusSeen,
      setDrawMode,
    ]
  );

  const handleSvgPointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.pointerType === 'pen' && !hasSeenStylus) {
        markStylusSeen();
      }
      if (e.pointerType === 'touch' && hasSeenStylus) {
        return;
      }
      if (!isDrawMode && e.pointerType !== 'pen') {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      beginStrokeFromPointer(e);
    },
    [beginStrokeFromPointer, hasSeenStylus, isDrawMode, markStylusSeen]
  );

  const handleSvgPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (isDrawMode && activeTool === 'eraser') {
        updateEraserCursorFromEvent(e);
      }
      if (activePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();

      const native = e.nativeEvent;
      const samples: PointerEvent[] =
        typeof native.getCoalescedEvents === 'function'
          ? native.getCoalescedEvents()
          : [native];
      const events = samples.length > 0 ? samples : [native];

      if (activeTool === 'eraser') {
        for (const ev of events) {
          const pt = toNormalizedPoint(ev);
          if (!pt) continue;
          const nextPt: [number, number] = [pt[0], pt[1]];
          const prevPt = lastEraserPtRef.current ?? nextPt;
          applyEraseSegment(prevPt, nextPt);
          lastEraserPtRef.current = nextPt;
        }
        return;
      }

      const curr = draftStrokeRef.current;
      if (!curr) return;

      if (SHAPE_TOOLS.has(curr.tool)) {
        const lastEv = events[events.length - 1];
        const endPt = toNormalizedPoint(lastEv);
        if (!endPt) return;
        const updated: InkStroke = {
          ...curr,
          points: [curr.points[0], endPt],
        };
        draftStrokeRef.current = updated;
        setDraftStroke(updated);
        return;
      }

      const nextPoints = [...curr.points];
      for (const ev of events) {
        const pt = toNormalizedPoint(ev);
        if (!pt) continue;
        const prev = nextPoints[nextPoints.length - 1];
        if (
          !prev ||
          Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.0015
        ) {
          nextPoints.push(pt);
        }
      }
      if (nextPoints.length !== curr.points.length) {
        const updated: InkStroke = { ...curr, points: nextPoints };
        draftStrokeRef.current = updated;
        setDraftStroke(updated);
      }
    },
    [
      activeTool,
      applyEraseSegment,
      isDrawMode,
      toNormalizedPoint,
      updateEraserCursorFromEvent,
    ]
  );

  const finalizeActiveStroke = useCallback(
    (pointerId: number) => {
      if (activePointerIdRef.current !== pointerId) return;
      activePointerIdRef.current = null;
      lastEraserPtRef.current = null;
      try {
        if (svgRef.current?.hasPointerCapture(pointerId)) {
          svgRef.current.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (activeTool === 'eraser') {
        const snap = eraserSessionSnapshotRef.current;
        const didErase = eraserDidEraseRef.current;
        eraserSessionSnapshotRef.current = null;
        eraserDidEraseRef.current = false;
        if (didErase && snap) {
          commitStrokes(strokesRef.current, snap);
        }
        return;
      }

      const finished = draftStrokeRef.current;
      draftStrokeRef.current = null;
      setDraftStroke(null);
      if (finished && finished.points.length > 0) {
        commitStrokes([...strokesRef.current, finished], strokesRef.current);
      }
    },
    [activeTool, commitStrokes]
  );

  const renderedStrokes = useMemo(() => {
    if (!showInk) return [];
    const list = draftStroke ? [...strokes, draftStroke] : strokes;
    return list.map((stroke) => ({
      id: stroke.id,
      rendered: renderStrokeToSvg(stroke, surfaceSize.w, surfaceSize.h),
    }));
  }, [draftStroke, showInk, strokes, surfaceSize.h, surfaceSize.w]);

  const hasCustomMinHeight = /\bmin-h-/.test(className);

  return (
    <div
      ref={rootRef}
      data-ink-drawing={isDrawMode ? 'true' : undefined}
      onPointerDownCapture={handleRootPointerDownCapture}
      className={`relative w-full min-w-0 flex-1 ${
        hasCustomMinHeight ? '' : 'min-h-full'
      } ${className}`}
    >
      {/* Single 4-Edge Magnetic Ink Dock (skipped when parent renders ONE shared dock) */}
      {!hideDock && (
        <InkDockControl
          session={session}
          viewportHeight={viewportHeight}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          strokeCount={strokes.length}
          aiAwareCount={awarenessCardId ? strokes.length : undefined}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onClear={handleClear}
          hideCollapsedTab={hideCollapsedTab}
          enableShortcuts={enableShortcuts}
        />
      )}

      {/* Surface Content (Flat — Zero Extra Scroll Wrapper!) */}
      {children}

      {/* Full-Surface Vector SVG Ink Layer (1:1 Normalized Coordinate Alignment) */}
      <svg
        ref={svgRef}
        data-ink-overlay="true"
        data-ink-canvas="true"
        data-ink-drawing={isDrawMode ? 'true' : undefined}
        viewBox={`0 0 ${surfaceSize.w} ${surfaceSize.h}`}
        preserveAspectRatio="none"
        onPointerEnter={updateEraserCursorFromEvent}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={(e) => finalizeActiveStroke(e.pointerId)}
        onPointerLeave={() => {
          if (activePointerIdRef.current === null) {
            setEraserCursor(null);
          }
        }}
        onPointerCancel={(e) => {
          setEraserCursor(null);
          finalizeActiveStroke(e.pointerId);
        }}
        style={{
          touchAction: isDrawMode
            ? hasSeenStylus
              ? 'pan-y'
              : 'none'
            : 'pan-y',
        }}
        className={`absolute inset-0 w-full h-full z-20 select-none ${
          isDrawMode
            ? activeTool === 'eraser'
              ? eraserCursor
                ? 'pointer-events-auto cursor-none'
                : 'pointer-events-auto cursor-cell'
              : 'pointer-events-auto cursor-crosshair'
            : 'pointer-events-none'
        }`}
      >
        {renderedStrokes.map(({ id, rendered }) =>
          rendered.d ? (
            <path
              key={id}
              d={rendered.d}
              fill={rendered.fill ?? 'none'}
              stroke={rendered.stroke ?? 'none'}
              strokeWidth={rendered.strokeWidth}
              strokeLinecap={rendered.strokeLinecap}
              strokeLinejoin={rendered.strokeLinejoin}
              opacity={rendered.opacity}
            />
          ) : null
        )}
      </svg>

      {/* Live Translucent Circular Eraser Ring Cursor (Exact 2 * radiusPx Diameter) */}
      {isDrawMode && activeTool === 'eraser' && eraserCursor && (() => {
        const r = ERASER_RADIUS_PX[eraserSize];
        const diameter = r * 2;
        return (
          <div
            data-testid="ink-eraser-cursor"
            data-ink-overlay="true"
            aria-hidden="true"
            style={{
              width: diameter,
              height: diameter,
              transform: `translate3d(${eraserCursor.x - r}px, ${eraserCursor.y - r}px, 0)`,
              backgroundColor: eraserHighlighterOnly
                ? 'rgba(255, 231, 122, 0.28)'
                : eraserMode === 'stroke'
                  ? 'rgba(200, 40, 41, 0.16)'
                  : 'rgba(252, 223, 216, 0.3)',
            }}
            className="pointer-events-none absolute top-0 left-0 z-30 rounded-full border-2 border-dashed border-[#1E1D1B] flex items-center justify-center"
          >
            <span className="w-1 h-1 rounded-full bg-[#1E1D1B]/75" />
          </div>
        );
      })()}
    </div>
  );
}

export default InkAnnotationOverlay;
