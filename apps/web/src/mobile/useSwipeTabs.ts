import { useCallback, useRef, useState } from 'react';
import type React from 'react';

export interface UseSwipeTabsOptions<T extends string> {
  tabs: readonly T[];
  activeTab: T;
  onChangeTab: (next: T) => void;
  enabled?: boolean;
  edgeGuardPx?: number;
  thresholdPx?: number;
}

export interface UseSwipeTabsResult {
  containerProps: {
    onTouchStart: React.TouchEventHandler<HTMLElement>;
    onTouchMove: React.TouchEventHandler<HTMLElement>;
    onTouchEnd: React.TouchEventHandler<HTMLElement>;
    onTouchCancel: React.TouchEventHandler<HTMLElement>;
  };
  dragOffsetPx: number;
  isSwiping: boolean;
}

type SwipeAxis = 'idle' | 'undecided' | 'horizontal' | 'vertical';

interface SwipeGestureState {
  axis: SwipeAxis;
  startX: number;
  startY: number;
  startTime: number;
  prevX: number;
  prevTime: number;
  lastX: number;
  lastTime: number;
  scrollableAncestors: HTMLElement[];
}

const DEFAULT_EDGE_GUARD_PX = 28;
const DEFAULT_THRESHOLD_PX = 56;
const DIRECTION_LOCK_DEADZONE_PX = 10;
const HORIZONTAL_LOCK_RATIO = 1.25;
const FLICK_VELOCITY_THRESHOLD_PX_PER_MS = 0.32;
const FLICK_MIN_DISTANCE_PX = 22;
const ACTIVE_DRAG_MAX_OFFSET_PX = 160;

/**
 * iOS UIScrollView-style asymptotic rubber-band curve:
 * smooth non-linear resistance at edges instead of a hard linear clamp wall.
 */
export function computeRubberBandOffset(
  overPullPx: number,
  dimensionPx: number,
  coefficient = 0.55,
  maxPullCapPx = 76,
): number {
  const abs = Math.abs(overPullPx);
  if (abs <= 0) return 0;
  const dim = Math.max(dimensionPx, 200);
  const maxPull = Math.min(maxPullCapPx, dim * 0.22);
  const damped = (1 - 1 / (1 + (abs * coefficient) / dim)) * maxPull;
  return Math.sign(overPullPx) * damped;
}

const NO_SWIPE_SELECTOR = [
  '[data-no-swipe="true"]',
  '[data-ink-drawing="true"]',
  '[data-resize-handle="true"]',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  'canvas[data-ink-canvas="true"]',
].join(', ');

export function resolveSwipeTargetElement(
  target: EventTarget | null,
): HTMLElement | null {
  if (!target) return null;
  if (target instanceof HTMLElement) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

export function isOptedOutSwipeTarget(
  target: HTMLElement | null,
  boundary: HTMLElement,
): boolean {
  if (boundary.matches(NO_SWIPE_SELECTOR)) return true;
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.closest(NO_SWIPE_SELECTOR)) return true;
  return false;
}

export function collectHorizontalScrollAncestors(
  startEl: HTMLElement | null,
  boundary: HTMLElement,
): HTMLElement[] {
  const result: HTMLElement[] = [];
  if (typeof window === 'undefined' || !startEl) return result;

  let cursor: HTMLElement | null = startEl;
  while (cursor && cursor !== boundary) {
    if (cursor.scrollWidth > cursor.clientWidth + 4) {
      const style = window.getComputedStyle(cursor);
      const overflowX = style.overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        result.push(cursor);
      }
    }
    cursor = cursor.parentElement;
  }
  return result;
}

export function canAncestorScrollInDirection(
  ancestors: HTMLElement[],
  dx: number,
): boolean {
  if (ancestors.length === 0 || dx === 0) return false;
  for (const el of ancestors) {
    if (dx < 0) {
      // Finger dragging left -> content scrolls right
      if (el.scrollLeft + el.clientWidth < el.scrollWidth - 2) {
        return true;
      }
    } else if (dx > 0) {
      // Finger dragging right -> content scrolls left
      if (el.scrollLeft > 2) {
        return true;
      }
    }
  }
  return false;
}

function createIdleGesture(): SwipeGestureState {
  return {
    axis: 'idle',
    startX: 0,
    startY: 0,
    startTime: 0,
    prevX: 0,
    prevTime: 0,
    lastX: 0,
    lastTime: 0,
    scrollableAncestors: [],
  };
}

/**
 * Conflict-safe horizontal swipe-to-switch-tabs hook for mobile viewports.
 * Protects OS edge back gestures, opted-out/interactive targets, horizontal
 * scrollable content (code/KaTeX/tables), vertical scrolling, and applies
 * single-direction rubber-band damping at leftmost/rightmost tabs.
 */
export function useSwipeTabs<T extends string>(
  options: UseSwipeTabsOptions<T>,
): UseSwipeTabsResult {
  const {
    tabs,
    activeTab,
    onChangeTab,
    enabled = true,
    edgeGuardPx = DEFAULT_EDGE_GUARD_PX,
    thresholdPx = DEFAULT_THRESHOLD_PX,
  } = options;

  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);

  const optionsRef = useRef({
    tabs,
    activeTab,
    onChangeTab,
    enabled,
    edgeGuardPx,
    thresholdPx,
  });
  optionsRef.current = {
    tabs,
    activeTab,
    onChangeTab,
    enabled,
    edgeGuardPx,
    thresholdPx,
  };

  const gestureRef = useRef<SwipeGestureState>(createIdleGesture());

  const resetSwipe = useCallback(() => {
    gestureRef.current = createIdleGesture();
    setDragOffsetPx(0);
    setIsSwiping(false);
  }, []);

  const onTouchStart: React.TouchEventHandler<HTMLElement> = useCallback((e) => {
    const cfg = optionsRef.current;
    if (!cfg.enabled || cfg.tabs.length <= 1) {
      gestureRef.current = createIdleGesture();
      return;
    }

    // Rule 2: Ignore multi-touch
    if (e.touches.length !== 1) {
      gestureRef.current = createIdleGesture();
      return;
    }

    const touch = e.touches[0];
    if (!touch) return;

    // Rule 1: System edge protection (leave left/right edges for Android/iOS back gesture)
    const viewportWidth =
      typeof window !== 'undefined' ? window.innerWidth : 0;
    if (
      viewportWidth > 0 &&
      (touch.clientX < cfg.edgeGuardPx ||
        touch.clientX > viewportWidth - cfg.edgeGuardPx)
    ) {
      gestureRef.current = createIdleGesture();
      return;
    }

    // Rule 2: External opt-out targets
    const targetEl = resolveSwipeTargetElement(e.target);
    if (isOptedOutSwipeTarget(targetEl, e.currentTarget)) {
      gestureRef.current = createIdleGesture();
      return;
    }

    // Rule 3: Pre-collect horizontally scrollable ancestors inside the container
    const scrollableAncestors = collectHorizontalScrollAncestors(
      targetEl,
      e.currentTarget,
    );

    const now = performance.now();
    gestureRef.current = {
      axis: 'undecided',
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: now,
      prevX: touch.clientX,
      prevTime: now,
      lastX: touch.clientX,
      lastTime: now,
      scrollableAncestors,
    };
  }, []);

  const onTouchMove: React.TouchEventHandler<HTMLElement> = useCallback(
    (e) => {
      const g = gestureRef.current;
      if (g.axis === 'idle' || g.axis === 'vertical') return;

      // Cancel immediately if user places a second finger (e.g. pinch-zoom)
      if (e.touches.length !== 1) {
        resetSwipe();
        return;
      }

      const touch = e.touches[0];
      if (!touch) return;

      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;
      const now = performance.now();

      if (g.axis === 'undecided') {
        // Rule 4: Wait until movement > 12px before locking axis
        if (
          Math.abs(dx) <= DIRECTION_LOCK_DEADZONE_PX &&
          Math.abs(dy) <= DIRECTION_LOCK_DEADZONE_PX
        ) {
          return;
        }

        if (Math.abs(dx) > Math.abs(dy) * HORIZONTAL_LOCK_RATIO) {
          // Rule 3: Yield if an inner horizontal scroller can still scroll in this direction
          if (canAncestorScrollInDirection(g.scrollableAncestors, dx)) {
            g.axis = 'vertical';
            return;
          }
          g.axis = 'horizontal';
          g.prevX = touch.clientX;
          g.prevTime = now;
          g.lastX = touch.clientX;
          g.lastTime = now;
          setIsSwiping(true);
        } else {
          g.axis = 'vertical';
          return;
        }
      }

      if (g.axis !== 'horizontal') return;

      if (now - g.lastTime >= 8) {
        g.prevX = g.lastX;
        g.prevTime = g.lastTime;
      }
      g.lastX = touch.clientX;
      g.lastTime = now;

      const cfg = optionsRef.current;
      const currentIndex = cfg.tabs.indexOf(cfg.activeTab);
      const isAtLeftEdge = currentIndex <= 0;
      const isAtRightEdge = currentIndex >= cfg.tabs.length - 1;

      // Rule 5: Single-direction asymptotic rubber-band damping
      const dim = typeof window !== 'undefined' ? window.innerWidth : 390;
      let offset: number;
      if (dx > 0 && isAtLeftEdge) {
        offset = computeRubberBandOffset(dx, dim);
      } else if (dx < 0 && isAtRightEdge) {
        offset = -computeRubberBandOffset(Math.abs(dx), dim);
      } else {
        offset = Math.max(
          -ACTIVE_DRAG_MAX_OFFSET_PX,
          Math.min(ACTIVE_DRAG_MAX_OFFSET_PX, dx),
        );
      }

      setDragOffsetPx(Math.round(offset * 10) / 10);
    },
    [resetSwipe],
  );

  const onTouchEnd: React.TouchEventHandler<HTMLElement> = useCallback(() => {
    const g = gestureRef.current;
    if (g.axis === 'horizontal') {
      const cfg = optionsRef.current;
      const currentIndex = cfg.tabs.indexOf(cfg.activeTab);
      const isAtLeftEdge = currentIndex <= 0;
      const isAtRightEdge = currentIndex >= cfg.tabs.length - 1;

      const totalDx = g.lastX - g.startX;
      const absDx = Math.abs(totalDx);
      const totalElapsed = Math.max(1, performance.now() - g.startTime);
      const overallVelocity = absDx / totalElapsed;

      const segDt = g.lastTime - g.prevTime;
      const segDx = g.lastX - g.prevX;
      const sameDirection =
        (segDx > 0 && totalDx > 0) || (segDx < 0 && totalDx < 0);
      const recentVelocity =
        segDt >= 8 && sameDirection ? Math.abs(segDx) / segDt : 0;

      const velocity = Math.max(overallVelocity, recentVelocity);
      const meetsDistance = absDx >= cfg.thresholdPx;
      const meetsFlick =
        absDx >= FLICK_MIN_DISTANCE_PX &&
        velocity > FLICK_VELOCITY_THRESHOLD_PX_PER_MS;

      if (meetsDistance || meetsFlick) {
        if (totalDx < 0 && !isAtRightEdge) {
          const nextTab = cfg.tabs[currentIndex + 1];
          if (nextTab !== undefined) {
            cfg.onChangeTab(nextTab);
          }
        } else if (totalDx > 0 && !isAtLeftEdge) {
          const prevTab = cfg.tabs[currentIndex - 1];
          if (prevTab !== undefined) {
            cfg.onChangeTab(prevTab);
          }
        }
      }
    }

    resetSwipe();
  }, [resetSwipe]);

  const onTouchCancel: React.TouchEventHandler<HTMLElement> = useCallback(() => {
    resetSwipe();
  }, [resetSwipe]);

  return {
    containerProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
    dragOffsetPx,
    isSwiping,
  };
}
