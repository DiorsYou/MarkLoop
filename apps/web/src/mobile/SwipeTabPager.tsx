import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  canAncestorScrollInDirection,
  collectHorizontalScrollAncestors,
  computeRubberBandOffset,
  isOptedOutSwipeTarget,
  resolveSwipeTargetElement,
} from './useSwipeTabs';

export interface SwipeTabRenderState {
  isActive: boolean;
  isMounted: boolean;
}

export interface SwipeTabPagerProps<T extends string> {
  tabs: readonly T[];
  activeTab: T;
  onChangeTab: (next: T) => void;
  renderTab: (tab: T, state: SwipeTabRenderState) => React.ReactNode;
  enabled?: boolean;
  edgeGuardPx?: number;
  /** Fraction of viewport width required to commit a slow drag (default 0.28). */
  distanceThresholdRatio?: number;
  /** Optional className applied to the outer viewport wrapper. */
  className?: string;
  /** Optional className applied to each individual slide pane. */
  slideClassName?: string;
  /** Optional test id on the outer viewport wrapper. */
  testId?: string;
}

/**
 * Native-like ease-out curve (close to critically-damped iOS/Android ViewPager spring):
 * fast initial carry matching finger momentum with a silky-smooth deceleration tail.
 */
export const SWIPE_PAGER_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

const DEFAULT_EDGE_GUARD_PX = 28;
const DEFAULT_DISTANCE_THRESHOLD_RATIO = 0.28;
const AXIS_LOCK_DEADZONE_PX = 10;
const HORIZONTAL_LOCK_RATIO = 1.25;
const FLICK_VELOCITY_PX_PER_MS = 0.28;
const FLICK_MIN_DISTANCE_PX = 16;
const MIN_SETTLE_DURATION_MS = 180;
const MAX_SETTLE_DURATION_MS = 340;
const TAB_TAP_DURATION_MS = 280;
const TAB_TAP_MULTI_STEP_DURATION_MS = 320;

type SwipeAxis = 'idle' | 'undecided' | 'horizontal' | 'vertical';

interface ActiveGesture {
  axis: SwipeAxis;
  startX: number;
  startY: number;
  lockX: number;
  currentClientX: number;
  baseTrackX: number;
  viewportWidth: number;
  velSampleX: number;
  velSampleTime: number;
  lastMoveTime: number;
  velocityPxPerMs: number;
  currentTrackX: number;
  scrollableAncestors: HTMLElement[];
}

function createIdleGesture(): ActiveGesture {
  return {
    axis: 'idle',
    startX: 0,
    startY: 0,
    lockX: 0,
    currentClientX: 0,
    baseTrackX: 0,
    viewportWidth: 0,
    velSampleX: 0,
    velSampleTime: 0,
    lastMoveTime: 0,
    velocityPxPerMs: 0,
    currentTrackX: 0,
    scrollableAncestors: [],
  };
}

function readCurrentTranslateX(el: HTMLElement, fallbackX: number): number {
  if (typeof window === 'undefined') return fallbackX;
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === 'none') return fallbackX;
  try {
    if (typeof DOMMatrixReadOnly !== 'undefined') {
      const m = new DOMMatrixReadOnly(transform);
      if (Number.isFinite(m.m41)) return m.m41;
    }
  } catch {
    // Fallback to regex parsing below
  }
  const match2d = transform.match(/^matrix\(([^)]+)\)$/);
  if (match2d) {
    const parts = match2d[1].split(',');
    const tx = Number.parseFloat(parts[4] ?? '');
    if (Number.isFinite(tx)) return tx;
  }
  const match3d = transform.match(/^matrix3d\(([^)]+)\)$/);
  if (match3d) {
    const parts = match3d[1].split(',');
    const tx = Number.parseFloat(parts[12] ?? '');
    if (Number.isFinite(tx)) return tx;
  }
  return fallbackX;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * High-FPS native-style horizontal ViewPager for mobile tab navigation.
 *
 * Key architecture differences vs. single-page drag:
 * 1. Continuous horizontal multi-pane track — adjacent tabs glide in smoothly alongside the finger.
 * 2. Zero React re-renders during drag — touchmove updates track transform via rAF directly on GPU layer.
 * 3. Smooth physics — zero jump past direction deadzone, iOS asymptotic rubber-band at edges,
 *    interruptible mid-flight animations, and velocity-adaptive cubic-bezier(0.22, 1, 0.36, 1) settling.
 * 4. Lazy pre-warming + keep-alive — pre-mounts adjacent tabs shortly after idle so first drag frame
 *    never stalls on React mount and scroll positions persist across swipes.
 */
export function SwipeTabPager<T extends string>({
  tabs,
  activeTab,
  onChangeTab,
  renderTab,
  enabled = true,
  edgeGuardPx = DEFAULT_EDGE_GUARD_PX,
  distanceThresholdRatio = DEFAULT_DISTANCE_THRESHOLD_RATIO,
  className = '',
  slideClassName = '',
  testId,
}: SwipeTabPagerProps<T>) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const activeIndex = Math.max(0, tabs.indexOf(activeTab));

  // Lazy mount active tab immediately, then pre-warm immediate neighbors shortly after idle
  // so dragging into an adjacent pane never stalls on first-frame mount.
  const [mountedTabs, setMountedTabs] = useState<Set<T>>(() => new Set([activeTab]));

  useEffect(() => {
    setMountedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });

    if (tabs.length <= 1) return;
    const neighbors: T[] = [];
    if (activeIndex > 0) neighbors.push(tabs[activeIndex - 1]);
    if (activeIndex < tabs.length - 1) neighbors.push(tabs[activeIndex + 1]);
    if (neighbors.length === 0) return;

    const timer = window.setTimeout(() => {
      setMountedTabs((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const nb of neighbors) {
          if (!next.has(nb)) {
            next.add(nb);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 60);

    return () => window.clearTimeout(timer);
  }, [activeTab, activeIndex, tabs]);

  const propsRef = useRef({
    tabs,
    activeTab,
    activeIndex,
    onChangeTab,
    enabled,
    edgeGuardPx,
    distanceThresholdRatio,
  });
  propsRef.current = {
    tabs,
    activeTab,
    activeIndex,
    onChangeTab,
    enabled,
    edgeGuardPx,
    distanceThresholdRatio,
  };

  const gestureRef = useRef<ActiveGesture>(createIdleGesture());
  const rafIdRef = useRef<number | null>(null);
  const pendingTrackXRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const hasMountedRef = useRef(false);
  const lastAppliedIndexRef = useRef(activeIndex);
  const gestureCommitTabRef = useRef<T | null>(null);

  const clearSettleTimer = () => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  };

  const cancelPendingRaf = () => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingTrackXRef.current = null;
  };

  const snapTrackToPercentage = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = 'none';
    track.style.transform = `translate3d(${-index * 100}%, 0, 0)`;
    track.style.willChange = '';
    lastAppliedIndexRef.current = index;
  };

  const animateTrackToIndex = (
    targetIndex: number,
    durationMs: number,
    fromPixelX?: number,
  ) => {
    const track = trackRef.current;
    const viewport = viewportRef.current;
    if (!track || !viewport) return;

    clearSettleTimer();
    cancelPendingRaf();

    const width = viewport.clientWidth;
    if (width <= 0 || durationMs <= 0 || prefersReducedMotion()) {
      snapTrackToPercentage(targetIndex);
      return;
    }

    const startX =
      fromPixelX !== undefined
        ? fromPixelX
        : readCurrentTranslateX(track, -lastAppliedIndexRef.current * width);
    const targetX = -targetIndex * width;

    if (Math.abs(targetX - startX) < 0.75) {
      snapTrackToPercentage(targetIndex);
      return;
    }

    // Anchor at exact current pixel position before applying CSS GPU transition
    track.style.willChange = 'transform';
    track.style.transition = 'none';
    track.style.transform = `translate3d(${startX}px, 0, 0)`;
    // Force single style flush so browser interpolates cleanly from startX -> targetX
    void track.offsetWidth;

    track.style.transition = `transform ${durationMs}ms ${SWIPE_PAGER_EASING}`;
    track.style.transform = `translate3d(${targetX}px, 0, 0)`;
    lastAppliedIndexRef.current = targetIndex;

    const finalize = () => {
      clearSettleTimer();
      track.removeEventListener('transitionend', onTransitionEnd);
      // Only skip finalizing if an active horizontal drag took over mid-flight
      if (gestureRef.current.axis !== 'horizontal') {
        snapTrackToPercentage(propsRef.current.activeIndex);
      }
    };

    const onTransitionEnd = (ev: TransitionEvent) => {
      if (ev.target !== track || ev.propertyName !== 'transform') return;
      finalize();
    };

    track.addEventListener('transitionend', onTransitionEnd);
    settleTimerRef.current = window.setTimeout(finalize, durationMs + 70);
  };

  // Sync track position on mount (instant) and on programmatic tab changes (smooth glide)
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      snapTrackToPercentage(activeIndex);
      return;
    }

    // If this activeTab change was already animated by a touch gesture commit, don't restart it
    if (gestureCommitTabRef.current === activeTab) {
      gestureCommitTabRef.current = null;
      return;
    }

    const prevIndex = lastAppliedIndexRef.current;
    if (prevIndex === activeIndex) return;

    const stepDelta = Math.abs(activeIndex - prevIndex);
    const duration =
      stepDelta > 1 ? TAB_TAP_MULTI_STEP_DURATION_MS : TAB_TAP_DURATION_MS;
    animateTrackToIndex(activeIndex, duration);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, activeIndex]);

  // Attach native touch listeners (passive: false on touchmove so horizontal lock prevents vertical wobble)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const flushTrackFrame = () => {
      rafIdRef.current = null;
      const track = trackRef.current;
      const nextX = pendingTrackXRef.current;
      if (!track || nextX === null) return;
      track.style.transform = `translate3d(${nextX}px, 0, 0)`;
    };

    const scheduleTrackX = (px: number) => {
      pendingTrackXRef.current = px;
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushTrackFrame);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      const cfg = propsRef.current;
      if (!cfg.enabled || cfg.tabs.length <= 1) {
        gestureRef.current = createIdleGesture();
        return;
      }

      if (e.touches.length !== 1) {
        gestureRef.current = createIdleGesture();
        return;
      }

      const touch = e.touches[0];
      if (!touch) return;

      // 1. OS edge gesture protection (leave left/right 28px to Android/iOS back swipe)
      const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (
        windowWidth > 0 &&
        (touch.clientX < cfg.edgeGuardPx ||
          touch.clientX > windowWidth - cfg.edgeGuardPx)
      ) {
        gestureRef.current = createIdleGesture();
        return;
      }

      // 2. Opt-out targets (ink drawing, resize handles, inputs, explicit data-no-swipe)
      const targetEl = resolveSwipeTargetElement(e.target);
      if (isOptedOutSwipeTarget(targetEl, viewport)) {
        gestureRef.current = createIdleGesture();
        return;
      }

      // 3. Collect inner horizontally scrollable ancestors (code blocks, KaTeX, tables)
      const scrollableAncestors = collectHorizontalScrollAncestors(
        targetEl,
        viewport,
      );

      const width = viewport.clientWidth || windowWidth || 390;
      const track = trackRef.current;
      const nominalX = -cfg.activeIndex * width;
      // Interruptible gesture: pick up seamlessly if track is still mid-transition
      const liveTrackX = track ? readCurrentTranslateX(track, nominalX) : nominalX;
      const isMidFlight = Math.abs(liveTrackX - nominalX) > 2;

      const now = performance.now();
      gestureRef.current = {
        axis: 'undecided',
        startX: touch.clientX,
        startY: touch.clientY,
        lockX: touch.clientX,
        currentClientX: touch.clientX,
        baseTrackX: isMidFlight ? liveTrackX : nominalX,
        viewportWidth: width,
        velSampleX: touch.clientX,
        velSampleTime: now,
        lastMoveTime: now,
        velocityPxPerMs: 0,
        currentTrackX: isMidFlight ? liveTrackX : nominalX,
        scrollableAncestors,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (g.axis === 'idle' || g.axis === 'vertical') return;

      if (e.touches.length !== 1) {
        const cfg = propsRef.current;
        gestureRef.current = createIdleGesture();
        animateTrackToIndex(cfg.activeIndex, 220, g.currentTrackX);
        return;
      }

      const touch = e.touches[0];
      if (!touch) return;

      const rawDx = touch.clientX - g.startX;
      const rawDy = touch.clientY - g.startY;
      const now = performance.now();

      if (g.axis === 'undecided') {
        if (
          Math.abs(rawDx) <= AXIS_LOCK_DEADZONE_PX &&
          Math.abs(rawDy) <= AXIS_LOCK_DEADZONE_PX
        ) {
          return;
        }

        if (Math.abs(rawDx) > Math.abs(rawDy) * HORIZONTAL_LOCK_RATIO) {
          if (canAncestorScrollInDirection(g.scrollableAncestors, rawDx)) {
            g.axis = 'vertical';
            return;
          }

          // Lock horizontal axis & reset lockX so movement starts seamlessly from 0px (zero jump)
          g.axis = 'horizontal';
          g.lockX = touch.clientX;
          g.currentClientX = touch.clientX;
          g.velSampleX = touch.clientX;
          g.velSampleTime = now;
          g.lastMoveTime = now;
          g.velocityPxPerMs = 0;

          const track = trackRef.current;
          if (track) {
            clearSettleTimer();
            track.style.willChange = 'transform';
            track.style.transition = 'none';
            track.style.transform = `translate3d(${g.baseTrackX}px, 0, 0)`;
          }
        } else {
          g.axis = 'vertical';
          return;
        }
      }

      if (g.axis !== 'horizontal') return;

      // Once locked horizontally, block vertical scroll/overscroll wobble
      if (e.cancelable) {
        e.preventDefault();
      }

      // Always track exact latest finger position (even on 240Hz touch panels)
      g.currentClientX = touch.clientX;
      g.lastMoveTime = now;

      // Exponential moving average (EMA) velocity tracking over >= 6ms windows
      const dt = now - g.velSampleTime;
      if (dt >= 6) {
        const instantV = (touch.clientX - g.velSampleX) / dt;
        g.velocityPxPerMs = g.velocityPxPerMs * 0.45 + instantV * 0.55;
        g.velSampleX = touch.clientX;
        g.velSampleTime = now;
      }

      const cfg = propsRef.current;
      const width = g.viewportWidth;
      const maxLeftX = 0;
      const minRightX = -(cfg.tabs.length - 1) * width;

      // Smooth 1:1 follow across adjacent tabs, clamped to at most 1 page per drag
      const effectiveDx = clampNumber(touch.clientX - g.lockX, -width, width);
      const rawTargetX = g.baseTrackX + effectiveDx;

      let displayX: number;
      if (rawTargetX > maxLeftX) {
        // Leftmost boundary: smooth iOS asymptotic rubber-band (single-direction feel)
        const overPull = rawTargetX - maxLeftX;
        displayX = maxLeftX + computeRubberBandOffset(overPull, width);
      } else if (rawTargetX < minRightX) {
        // Rightmost boundary: smooth iOS asymptotic rubber-band
        const overPull = minRightX - rawTargetX;
        displayX = minRightX - computeRubberBandOffset(overPull, width);
      } else {
        displayX = rawTargetX;
      }

      g.currentTrackX = displayX;
      scheduleTrackX(displayX);
    };

    const finishGesture = (cancelled: boolean) => {
      const g = gestureRef.current;
      if (g.axis !== 'horizontal') {
        gestureRef.current = createIdleGesture();
        return;
      }

      const cfg = propsRef.current;
      const width = g.viewportWidth || 390;
      const currentIdx = cfg.activeIndex;
      const effectiveDx = g.currentClientX - g.lockX;
      const absDx = Math.abs(effectiveDx);

      // Decay stale velocity if finger paused > 90ms before lifting
      const idleAfterMoveMs = performance.now() - g.lastMoveTime;
      const effectiveVelocity =
        idleAfterMoveMs > 90 ? 0 : g.velocityPxPerMs;
      const absVelocity = Math.abs(effectiveVelocity);

      let targetIndex = currentIdx;
      if (!cancelled) {
        const distanceThreshold = width * cfg.distanceThresholdRatio;
        const passedDistance = absDx >= distanceThreshold;
        const passedFlick =
          absDx >= FLICK_MIN_DISTANCE_PX &&
          absVelocity >= FLICK_VELOCITY_PX_PER_MS &&
          Math.sign(effectiveVelocity) === Math.sign(effectiveDx);

        if (passedDistance || passedFlick) {
          if (effectiveDx < 0 && currentIdx < cfg.tabs.length - 1) {
            targetIndex = currentIdx + 1;
          } else if (effectiveDx > 0 && currentIdx > 0) {
            targetIndex = currentIdx - 1;
          }
        }
      }

      const currentTrackX = g.currentTrackX;
      const targetTrackX = -targetIndex * width;
      const remainingRatio = Math.min(1, Math.abs(targetTrackX - currentTrackX) / width);

      // Velocity-adaptive settle duration: snappy on fast flicks, smooth on gentle drags
      const durationMs = Math.round(
        clampNumber(
          225 + remainingRatio * 105 - Math.min(absVelocity, 1.3) * 85,
          MIN_SETTLE_DURATION_MS,
          MAX_SETTLE_DURATION_MS,
        ),
      );

      gestureRef.current = createIdleGesture();
      animateTrackToIndex(targetIndex, durationMs, currentTrackX);

      if (targetIndex !== currentIdx) {
        const nextTab = cfg.tabs[targetIndex];
        if (nextTab !== undefined) {
          gestureCommitTabRef.current = nextTab;
          cfg.onChangeTab(nextTab);
        }
      }
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);
    const onViewportResize = () => {
      if (gestureRef.current.axis !== 'horizontal') {
        snapTrackToPercentage(propsRef.current.activeIndex);
      }
    };

    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', onTouchCancel, { passive: true });
    window.addEventListener('resize', onViewportResize);

    return () => {
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchCancel);
      window.removeEventListener('resize', onViewportResize);
      clearSettleTimer();
      cancelPendingRaf();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={viewportRef}
      data-testid={testId}
      className={`relative flex-1 min-h-0 min-w-0 max-w-full overflow-hidden ${className}`}
    >
      <div
        ref={trackRef}
        className="flex h-full w-full min-h-0 min-w-0"
        style={{ backfaceVisibility: 'hidden' }}
      >
        {tabs.map((tab) => {
          const isActive = tab === activeTab;
          const isMounted = isActive || mountedTabs.has(tab);
          return (
            <div
              key={tab}
              data-swipe-pane={tab}
              aria-hidden={!isActive}
              className={`w-full h-full min-w-full basis-full shrink-0 flex flex-col min-h-0 overflow-hidden ${
                isActive ? '' : 'pointer-events-none'
              } ${slideClassName}`}
            >
              {isMounted ? renderTab(tab, { isActive, isMounted }) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
