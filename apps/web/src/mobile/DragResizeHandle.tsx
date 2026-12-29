import React, { useCallback, useRef, useState } from 'react';

export interface DragResizeHandleProps {
  direction: 'up' | 'down';
  currentHeight: number;
  minHeight: number;
  maxHeight: number;
  snapPoints?: number[];
  onResize: (nextHeight: number) => void;
  onCommit?: (finalHeight: number) => void;
  onDoubleTap?: () => void;
  ariaLabel: string;
  className?: string;
}

const SNAP_RADIUS_PX = 16;
const DOUBLE_TAP_WINDOW_MS = 320;
const DRAG_MOVE_SLOP_PX = 4;
const KEYBOARD_STEP_PX = 24;

interface DragSession {
  pointerId: number;
  startY: number;
  startHeight: number;
  lastHeight: number;
  moved: boolean;
}

function clampHeight(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, value)));
}

function findNearestSnap(
  value: number,
  snapPoints: number[] | undefined,
  minHeight: number,
  maxHeight: number,
): number {
  if (!snapPoints || snapPoints.length === 0) return value;
  let best = value;
  let bestDist = SNAP_RADIUS_PX + 1;
  for (const point of snapPoints) {
    const clampedPoint = clampHeight(point, minHeight, maxHeight);
    const dist = Math.abs(value - clampedPoint);
    if (dist <= SNAP_RADIUS_PX && dist < bestDist) {
      bestDist = dist;
      best = clampedPoint;
    }
  }
  return best;
}

/**
 * Touch-friendly horizontal drag handle with pointer capture, snap points,
 * keyboard accessibility, and double-tap reset support.
 */
export const DragResizeHandle: React.FC<DragResizeHandleProps> = ({
  direction,
  currentHeight,
  minHeight,
  maxHeight,
  snapPoints,
  onResize,
  onCommit,
  onDoubleTap,
  ariaLabel,
  className = '',
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const sessionRef = useRef<DragSession | null>(null);
  const lastTapAtRef = useRef(0);

  const onPointerDown: React.PointerEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors in synthetic test environments
      }

      const initialHeight = clampHeight(currentHeight, minHeight, maxHeight);
      sessionRef.current = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startHeight: initialHeight,
        lastHeight: initialHeight,
        moved: false,
      };
      setIsDragging(true);
    },
    [currentHeight, minHeight, maxHeight],
  );

  const onPointerMove: React.PointerEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      const deltaY = e.clientY - session.startY;
      if (!session.moved && Math.abs(deltaY) >= DRAG_MOVE_SLOP_PX) {
        session.moved = true;
      }
      if (!session.moved) return;

      const rawHeight =
        direction === 'up'
          ? session.startHeight - deltaY
          : session.startHeight + deltaY;
      const nextHeight = clampHeight(rawHeight, minHeight, maxHeight);

      if (nextHeight !== session.lastHeight) {
        session.lastHeight = nextHeight;
        onResize(nextHeight);
      }
    },
    [direction, minHeight, maxHeight, onResize],
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      sessionRef.current = null;
      setIsDragging(false);

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (!session.moved) {
        if (!cancelled && onDoubleTap) {
          const now = Date.now();
          if (now - lastTapAtRef.current <= DOUBLE_TAP_WINDOW_MS) {
            lastTapAtRef.current = 0;
            onDoubleTap();
          } else {
            lastTapAtRef.current = now;
          }
        }
        return;
      }

      lastTapAtRef.current = 0;
      const finalHeight = cancelled
        ? session.lastHeight
        : findNearestSnap(session.lastHeight, snapPoints, minHeight, maxHeight);

      if (finalHeight !== session.lastHeight) {
        onResize(finalHeight);
      }
      onCommit?.(finalHeight);
    },
    [maxHeight, minHeight, onCommit, onDoubleTap, onResize, snapPoints],
  );

  const onPointerUp: React.PointerEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      finishDrag(e, false);
    },
    [finishDrag],
  );

  const onPointerCancel: React.PointerEventHandler<HTMLDivElement> =
    useCallback(
      (e) => {
        finishDrag(e, true);
      },
      [finishDrag],
    );

  const onKeyDown: React.KeyboardEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      let next: number | null = null;
      if (e.key === 'ArrowUp') {
        next =
          direction === 'up'
            ? currentHeight + KEYBOARD_STEP_PX
            : currentHeight - KEYBOARD_STEP_PX;
      } else if (e.key === 'ArrowDown') {
        next =
          direction === 'up'
            ? currentHeight - KEYBOARD_STEP_PX
            : currentHeight + KEYBOARD_STEP_PX;
      } else if (e.key === 'Home') {
        next = minHeight;
      } else if (e.key === 'End') {
        next = maxHeight;
      } else if (e.key === 'Enter' && onDoubleTap) {
        e.preventDefault();
        onDoubleTap();
        return;
      }

      if (next !== null) {
        e.preventDefault();
        const clamped = clampHeight(next, minHeight, maxHeight);
        onResize(clamped);
        onCommit?.(clamped);
      }
    },
    [
      currentHeight,
      direction,
      maxHeight,
      minHeight,
      onCommit,
      onDoubleTap,
      onResize,
    ],
  );

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      aria-valuenow={Math.round(currentHeight)}
      aria-valuemin={minHeight}
      aria-valuemax={maxHeight}
      tabIndex={0}
      data-resize-handle="true"
      data-no-swipe="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      className={`min-h-[28px] w-full flex items-center justify-center touch-none select-none cursor-row-resize focus-visible:outline-2 focus-visible:outline-[var(--ink)] ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className={`w-10 h-1.5 rounded-full border border-[var(--ink)] transition-colors duration-150 ${
          isDragging
            ? 'bg-[var(--hl-yellow)] shadow-[1px_1px_0_var(--shadow-ink)]'
            : 'bg-[var(--ink-muted)]/60'
        }`}
      />
    </div>
  );
};
