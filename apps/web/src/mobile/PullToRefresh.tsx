import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, Check, Loader2 } from 'lucide-react';
import { useOsI18n } from '../lib/i18n';
import { resolveSwipeTargetElement } from './useSwipeTabs';

export type PullToRefreshOutcome = 'synced' | 'local' | 'error';

export interface PullToRefreshProps {
  enabled?: boolean;
  onRefresh: () => Promise<PullToRefreshOutcome>;
  children: React.ReactNode;
  /**
   * 'self': this component owns the single vertical scroll container (OSHome lists).
   * 'child': an inner component (e.g. BentoCardWall) owns vertical scrolling — avoids nested scrollboxes.
   */
  scrollMode?: 'self' | 'child';
  /** Optional ref forwarded to the content/scroll container element. */
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  /** Extra classes for the outer clipped wrapper. */
  className?: string;
  /** Extra classes for the inner translated content/scroll container. */
  scrollClassName?: string;
  testId?: string;
}

type PtrPhase = 'idle' | 'syncing' | 'synced' | 'local' | 'error';
type PtrAxis = 'idle' | 'undecided' | 'pulling' | 'cancelled';

const MAX_VISUAL_PULL_PX = 76;
const TRIGGER_THRESHOLD_PX = 56;
const SETTLE_HOLD_PX = 48;
const DEADZONE_PX = 6;
const DAMPING_SCALE_PX = 42;
const FEEDBACK_DURATION_MS = 900;
const SNAP_DURATION_MS = 220;
const SNAP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

const NO_PTR_SELECTOR = [
  '[data-no-swipe]:not([data-no-swipe="false"])',
  '[data-ink-drawing]:not([data-ink-drawing="false"])',
  '[data-resize-handle="true"]',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  'canvas[data-ink-canvas="true"]',
].join(', ');

interface PullGesture {
  axis: PtrAxis;
  startX: number;
  startY: number;
  lockY: number;
  currentPullPx: number;
  ready: boolean;
  scrollAncestors: HTMLElement[];
}

function createIdleGesture(): PullGesture {
  return {
    axis: 'idle',
    startX: 0,
    startY: 0,
    lockY: 0,
    currentPullPx: 0,
    ready: false,
    scrollAncestors: [],
  };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function computePullDistance(rawDy: number): number {
  if (rawDy <= 0) return 0;
  return MAX_VISUAL_PULL_PX * (1 - 1 / (1 + rawDy / DAMPING_SCALE_PX));
}

function isOptedOutPtrTarget(
  target: HTMLElement | null,
  boundary: HTMLElement,
): boolean {
  if (boundary.matches(NO_PTR_SELECTOR)) return true;
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.closest(NO_PTR_SELECTOR)) return true;
  return false;
}

function collectVerticalScrollAncestors(
  startEl: HTMLElement | null,
  boundary: HTMLElement,
): HTMLElement[] {
  const result: HTMLElement[] = [];
  if (typeof window === 'undefined' || !startEl) return result;
  let cursor: HTMLElement | null = startEl;
  while (cursor && cursor !== boundary) {
    if (cursor.scrollHeight > cursor.clientHeight + 2) {
      const style = window.getComputedStyle(cursor);
      const overflowY = style.overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        result.push(cursor);
      }
    }
    cursor = cursor.parentElement;
  }
  return result;
}

function areAllAtTop(
  contentEl: HTMLElement | null,
  scrollMode: 'self' | 'child',
  ancestors: HTMLElement[],
): boolean {
  if (scrollMode === 'self' && contentEl && contentEl.scrollTop > 1) {
    return false;
  }
  for (const el of ancestors) {
    if (el.scrollTop > 1) return false;
  }
  return true;
}

/**
 * High-FPS GPU-driven mobile Pull-to-Refresh wrapper.
 * - Direct rAF DOM transforms during touchmove (0 React re-renders per frame).
 * - Asymptotic rubber-band damping (~76px max pull, ~56px trigger threshold).
 * - Yields immediately to horizontal swipes (SwipeTabPager), scrolled lists,
 *   multi-touch, ink canvases, and form inputs.
 * - Cleans up `transform: none` after snapping back so text stays razor sharp.
 */
export function PullToRefresh({
  enabled = true,
  onRefresh,
  children,
  scrollMode = 'self',
  scrollRef,
  className = '',
  scrollClassName = '',
  testId,
}: PullToRefreshProps) {
  const { t } = useOsI18n();
  const [phase, setPhase] = useState<PtrPhase>('idle');

  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const arrowRef = useRef<HTMLSpanElement | null>(null);
  const pullLabelRef = useRef<HTMLSpanElement | null>(null);

  const phaseRef = useRef<PtrPhase>('idle');
  const gestureRef = useRef<PullGesture>(createIdleGesture());
  const rafIdRef = useRef<number | null>(null);
  const pendingPullPxRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  const labelsRef = useRef({
    pull: t('mobile.ptr.pull'),
    release: t('mobile.ptr.release'),
  });
  labelsRef.current = {
    pull: t('mobile.ptr.pull'),
    release: t('mobile.ptr.release'),
  };

  const propsRef = useRef({
    enabled,
    onRefresh,
    scrollMode,
  });
  propsRef.current = {
    enabled,
    onRefresh,
    scrollMode,
  };

  const setMergedContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;
      if (scrollRef) {
        scrollRef.current = node;
      }
    },
    [scrollRef],
  );

  const clearSettleTimer = () => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  };

  const clearFeedbackTimer = () => {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  };

  const cancelPendingRaf = () => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingPullPxRef.current = null;
  };

  const applyIdleDomState = () => {
    const content = contentRef.current;
    const pill = pillRef.current;
    const arrow = arrowRef.current;
    if (content) {
      content.style.transition = '';
      content.style.transform = 'none';
      content.style.willChange = '';
    }
    if (pill) {
      pill.style.transition = '';
      pill.style.transform = 'translate3d(0, -18px, 0)';
      pill.style.opacity = '0';
      pill.dataset.ptrReady = 'false';
      pill.classList.remove('fill-cream');
      pill.classList.add('fill-paper');
    }
    if (arrow) {
      arrow.style.transform = 'rotate(0deg)';
    }
  };

  const applyPullDomState = (pullPx: number, ready: boolean) => {
    const content = contentRef.current;
    const pill = pillRef.current;
    const arrow = arrowRef.current;
    const label = pullLabelRef.current;
    const clamped = Math.max(0, Math.min(MAX_VISUAL_PULL_PX, pullPx));
    const progress = Math.min(1, clamped / TRIGGER_THRESHOLD_PX);

    if (content) {
      content.style.transform = `translate3d(0, ${clamped.toFixed(2)}px, 0)`;
    }
    if (pill) {
      const pillY = Math.min(10, -20 + clamped * 0.52);
      pill.style.transition = 'none';
      pill.style.transform = `translate3d(0, ${pillY.toFixed(2)}px, 0)`;
      pill.style.opacity = Math.min(1, Math.max(0, (clamped - 4) / 26)).toFixed(3);
      pill.dataset.ptrReady = ready ? 'true' : 'false';
      if (ready) {
        pill.classList.remove('fill-paper');
        pill.classList.add('fill-cream');
      } else {
        pill.classList.remove('fill-cream');
        pill.classList.add('fill-paper');
      }
    }
    if (arrow) {
      const deg = ready ? 180 : Math.round(progress * 150);
      arrow.style.transform = `rotate(${deg}deg)`;
    }
    if (label) {
      const nextText = ready ? labelsRef.current.release : labelsRef.current.pull;
      if (label.textContent !== nextText) {
        label.textContent = nextText;
      }
    }
  };

  const animateContentTo = (targetY: number, onSettled?: () => void) => {
    const content = contentRef.current;
    const pill = pillRef.current;
    clearSettleTimer();
    cancelPendingRaf();

    if (!content || prefersReducedMotion()) {
      if (content) {
        content.style.transition = '';
        content.style.transform = targetY > 0 ? `translate3d(0, ${targetY}px, 0)` : 'none';
        content.style.willChange = targetY > 0 ? 'transform' : '';
      }
      if (pill) {
        pill.style.transition = '';
        if (targetY > 0) {
          pill.style.transform = 'translate3d(0, 6px, 0)';
          pill.style.opacity = '1';
        } else {
          pill.style.transform = 'translate3d(0, -18px, 0)';
          pill.style.opacity = '0';
        }
      }
      onSettled?.();
      return;
    }

    content.style.willChange = 'transform';
    content.style.transition = `transform ${SNAP_DURATION_MS}ms ${SNAP_EASING}`;
    content.style.transform = `translate3d(0, ${targetY}px, 0)`;

    if (pill) {
      pill.style.transition = `transform ${SNAP_DURATION_MS}ms ${SNAP_EASING}, opacity ${SNAP_DURATION_MS}ms ease`;
      if (targetY > 0) {
        pill.style.transform = 'translate3d(0, 6px, 0)';
        pill.style.opacity = '1';
      } else {
        pill.style.transform = 'translate3d(0, -18px, 0)';
        pill.style.opacity = '0';
      }
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearSettleTimer();
      content.removeEventListener('transitionend', onEnd);
      if (targetY === 0) {
        applyIdleDomState();
      } else {
        content.style.transition = '';
      }
      onSettled?.();
    };

    const onEnd = (ev: TransitionEvent) => {
      if (ev.target !== content || ev.propertyName !== 'transform') return;
      finish();
    };

    content.addEventListener('transitionend', onEnd);
    settleTimerRef.current = window.setTimeout(finish, SNAP_DURATION_MS + 60);
  };

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearSettleTimer();
      clearFeedbackTimer();
      cancelPendingRaf();
    };
  }, []);

  useEffect(() => {
    if (enabled) return;
    gestureRef.current = createIdleGesture();
    clearSettleTimer();
    clearFeedbackTimer();
    cancelPendingRaf();
    applyIdleDomState();
    if (phaseRef.current !== 'idle') {
      phaseRef.current = 'idle';
      setPhase('idle');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const flushPullFrame = () => {
      rafIdRef.current = null;
      const pullPx = pendingPullPxRef.current;
      if (pullPx === null) return;
      const ready = pullPx >= TRIGGER_THRESHOLD_PX;
      gestureRef.current.ready = ready;
      applyPullDomState(pullPx, ready);
    };

    const schedulePullPx = (pullPx: number) => {
      pendingPullPxRef.current = pullPx;
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushPullFrame);
      }
    };

    const triggerRefresh = () => {
      phaseRef.current = 'syncing';
      setPhase('syncing');
      animateContentTo(SETTLE_HOLD_PX);

      void Promise.resolve()
        .then(() => propsRef.current.onRefresh())
        .catch((): PullToRefreshOutcome => 'error')
        .then((outcome) => {
          if (unmountedRef.current) return;
          const nextPhase: PtrPhase =
            outcome === 'synced' || outcome === 'local' ? outcome : 'error';
          phaseRef.current = nextPhase;
          setPhase(nextPhase);

          clearFeedbackTimer();
          feedbackTimerRef.current = window.setTimeout(() => {
            if (unmountedRef.current) return;
            animateContentTo(0, () => {
              if (unmountedRef.current) return;
              phaseRef.current = 'idle';
              setPhase('idle');
            });
          }, FEEDBACK_DURATION_MS);
        });
    };

    const onTouchStart = (e: TouchEvent) => {
      const cfg = propsRef.current;
      if (!cfg.enabled || phaseRef.current !== 'idle') {
        gestureRef.current = createIdleGesture();
        return;
      }

      if (e.touches.length !== 1) {
        gestureRef.current = createIdleGesture();
        return;
      }

      const touch = e.touches[0];
      if (!touch) return;

      const targetEl = resolveSwipeTargetElement(e.target);
      if (isOptedOutPtrTarget(targetEl, root)) {
        gestureRef.current = createIdleGesture();
        return;
      }

      const scrollAncestors = collectVerticalScrollAncestors(targetEl, root);
      if (!areAllAtTop(contentRef.current, cfg.scrollMode, scrollAncestors)) {
        gestureRef.current = createIdleGesture();
        return;
      }

      gestureRef.current = {
        axis: 'undecided',
        startX: touch.clientX,
        startY: touch.clientY,
        lockY: touch.clientY,
        currentPullPx: 0,
        ready: false,
        scrollAncestors,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (g.axis === 'idle' || g.axis === 'cancelled') return;

      // Multi-touch cancels pull immediately
      if (e.touches.length !== 1) {
        const wasPulling = g.axis === 'pulling';
        gestureRef.current = createIdleGesture();
        if (wasPulling) {
          animateContentTo(0);
        }
        return;
      }

      const touch = e.touches[0];
      if (!touch) return;

      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;

      if (g.axis === 'undecided') {
        if (Math.abs(dx) <= DEADZONE_PX && Math.abs(dy) <= DEADZONE_PX) {
          return;
        }

        // Horizontal wins -> yield immediately to SwipeTabPager
        if (Math.abs(dx) > Math.abs(dy)) {
          g.axis = 'cancelled';
          return;
        }

        // Upward drag -> normal vertical scroll
        if (dy <= 0) {
          g.axis = 'cancelled';
          return;
        }

        // Defensive top-of-scroll re-check before locking pull
        if (
          !areAllAtTop(
            contentRef.current,
            propsRef.current.scrollMode,
            g.scrollAncestors,
          )
        ) {
          g.axis = 'cancelled';
          return;
        }

        g.axis = 'pulling';
        g.lockY = touch.clientY;
        const content = contentRef.current;
        if (content) {
          clearSettleTimer();
          content.style.willChange = 'transform';
          content.style.transition = 'none';
        }
      }

      if (g.axis !== 'pulling') return;

      if (e.cancelable) {
        e.preventDefault();
      }

      const rawDy = Math.max(0, touch.clientY - g.lockY);
      const pullPx = computePullDistance(rawDy);
      g.currentPullPx = pullPx;
      schedulePullPx(pullPx);
    };

    const finishGesture = (cancelled: boolean) => {
      const g = gestureRef.current;
      const wasPulling = g.axis === 'pulling';
      const pulledEnough = g.currentPullPx >= TRIGGER_THRESHOLD_PX;
      gestureRef.current = createIdleGesture();

      if (!wasPulling) return;

      if (!cancelled && pulledEnough && phaseRef.current === 'idle') {
        triggerRefresh();
      } else {
        animateContentTo(0);
      }
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);

    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd, { passive: true });
    root.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('touchend', onTouchEnd);
      root.removeEventListener('touchcancel', onTouchCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activePillClasses =
    phase === 'syncing'
      ? 'fill-sky'
      : phase === 'synced'
        ? 'fill-mint'
        : phase === 'local'
          ? 'fill-cream'
          : phase === 'error'
            ? 'fill-coral'
            : 'fill-paper';

  const statusText =
    phase === 'syncing'
      ? t('mobile.ptr.syncing')
      : phase === 'synced'
        ? t('mobile.ptr.done')
        : phase === 'local'
          ? t('mobile.ptr.localDone')
          : phase === 'error'
            ? t('mobile.ptr.failed')
            : t('mobile.ptr.pull');

  return (
    <div
      ref={rootRef}
      data-testid={testId}
      data-ptr-phase={phase}
      className={`relative flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden ${className}`}
    >
      {/* Sketchbook Pull-to-Refresh Indicator Pill (revealed cleanly above content) */}
      <div
        aria-live="polite"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-[48px] items-center justify-center px-3"
      >
        <div
          ref={pillRef}
          data-ptr-ready="false"
          style={
            phase === 'idle'
              ? { opacity: 0, transform: 'translate3d(0, -18px, 0)' }
              : { opacity: 1, transform: 'translate3d(0, 6px, 0)' }
          }
          className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--ink)] px-3 py-1 text-[11px] font-black shadow-[2px_2px_0_var(--shadow-ink)] ${activePillClasses}`}
        >
          {phase === 'idle' && (
            <span
              ref={arrowRef}
              className="inline-flex items-center justify-center transition-transform duration-150"
              aria-hidden="true"
            >
              <ArrowDown className="h-3.5 w-3.5 stroke-[2.6]" />
            </span>
          )}
          {phase === 'syncing' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[2.6]" aria-hidden="true" />
          )}
          {(phase === 'synced' || phase === 'local') && (
            <Check className="h-3.5 w-3.5 stroke-[2.8]" aria-hidden="true" />
          )}
          {phase === 'error' && (
            <AlertCircle className="h-3.5 w-3.5 stroke-[2.6]" aria-hidden="true" />
          )}
          <span ref={phase === 'idle' ? pullLabelRef : undefined} className="leading-none whitespace-nowrap">
            {statusText}
          </span>
        </div>
      </div>

      {/* Translated Scroll / Content Layer (resets strictly to transform: none when idle) */}
      <div
        ref={setMergedContentRef}
        style={
          scrollMode === 'self' && enabled
            ? { overscrollBehaviorY: 'contain' }
            : undefined
        }
        className={
          scrollMode === 'self'
            ? scrollClassName ||
              'flex-1 min-h-0 overflow-y-auto ink-scroll flex flex-col gap-2.5 pb-1 min-w-0'
            : `flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden ${scrollClassName}`
        }
      >
        {children}
      </div>
    </div>
  );
}
