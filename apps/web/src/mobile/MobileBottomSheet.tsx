import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOsI18n } from '../lib/i18n';
import { BACK_PRIORITY, useBackHandler } from './navigationStack';

export interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  headerExtra?: React.ReactNode;
  initialSnap?: 'half' | 'tall';
  children: React.ReactNode;
  testId?: string;
}

const SNAP_HALF_DVH = 52;
const SNAP_TALL_DVH = 88;
const DISMISS_BELOW_DVH = 28;
const DRAG_MIN_DVH = 18;
const DRAG_MAX_DVH = 92;
const FAST_DISMISS_VELOCITY_PX_PER_MS = 0.65;
const FAST_DISMISS_MIN_DY_PX = 48;
const DOUBLE_TAP_WINDOW_MS = 320;

interface SheetDragSession {
  pointerId: number;
  startY: number;
  startDvh: number;
  currentDvh: number;
  prevY: number;
  prevTime: number;
  lastY: number;
  lastTime: number;
  moved: boolean;
}

function clampDvh(value: number): number {
  return Math.max(DRAG_MIN_DVH, Math.min(DRAG_MAX_DVH, value));
}

/**
 * Reusable comic-ink styled bottom sheet for mobile viewports (< 1024px).
 * Integrates automatically with `useBackHandler(BACK_PRIORITY.MODAL)`,
 * supports smooth pointer drag resizing between 52dvh and 88dvh, swipe-down
 * dismissal (< 28dvh or fast flick), and safe-area bottom inset padding.
 */
export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  open,
  onClose,
  title,
  headerExtra,
  initialSnap = 'half',
  children,
  testId,
}) => {
  const { t } = useOsI18n();
  const [sheetDvh, setSheetDvh] = useState<number>(
    initialSnap === 'tall' ? SNAP_TALL_DVH : SNAP_HALF_DVH,
  );
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<SheetDragSession | null>(null);
  const lastTapAtRef = useRef(0);

  // Sync snap height whenever the sheet opens
  useEffect(() => {
    if (open) {
      setSheetDvh(initialSnap === 'tall' ? SNAP_TALL_DVH : SNAP_HALF_DVH);
      setIsDragging(false);
      dragRef.current = null;
    }
  }, [open, initialSnap]);

  // Unified LIFO hardware/gesture back integration
  useBackHandler(BACK_PRIORITY.MODAL, open, onClose);

  // Escape key dismissal
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const onHandlePointerDown: React.PointerEventHandler<HTMLDivElement> =
    useCallback(
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors in synthetic test environments
        }

        const now = performance.now();
        dragRef.current = {
          pointerId: e.pointerId,
          startY: e.clientY,
          startDvh: sheetDvh,
          currentDvh: sheetDvh,
          prevY: e.clientY,
          prevTime: now,
          lastY: e.clientY,
          lastTime: now,
          moved: false,
        };
        setIsDragging(true);
      },
      [sheetDvh],
    );

  const onHandlePointerMove: React.PointerEventHandler<HTMLDivElement> =
    useCallback((e) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      const dy = e.clientY - session.startY;
      if (!session.moved && Math.abs(dy) >= 4) {
        session.moved = true;
      }
      if (!session.moved) return;

      const now = performance.now();
      if (now - session.lastTime >= 8) {
        session.prevY = session.lastY;
        session.prevTime = session.lastTime;
      }
      session.lastY = e.clientY;
      session.lastTime = now;

      const viewportH =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerHeight
          : 800;
      const deltaDvh = (-dy / viewportH) * 100;
      const nextDvh = clampDvh(session.startDvh + deltaDvh);
      session.currentDvh = nextDvh;
      setSheetDvh(Math.round(nextDvh * 10) / 10);
    }, []);

  const finishHandleDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      dragRef.current = null;
      setIsDragging(false);

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }

      if (!session.moved) {
        if (!cancelled) {
          const now = Date.now();
          if (now - lastTapAtRef.current <= DOUBLE_TAP_WINDOW_MS) {
            lastTapAtRef.current = 0;
            setSheetDvh((prev) =>
              prev >= 70 ? SNAP_HALF_DVH : SNAP_TALL_DVH,
            );
          } else {
            lastTapAtRef.current = now;
          }
        }
        return;
      }

      lastTapAtRef.current = 0;

      if (!cancelled) {
        const totalDy = session.lastY - session.startY;
        const segDt = Math.max(1, session.lastTime - session.prevTime);
        const velocityDown = (session.lastY - session.prevY) / segDt;
        const fastDownSwipe =
          totalDy >= FAST_DISMISS_MIN_DY_PX &&
          velocityDown >= FAST_DISMISS_VELOCITY_PX_PER_MS;

        if (fastDownSwipe || session.currentDvh < DISMISS_BELOW_DVH) {
          onClose();
          return;
        }
      }

      const midpoint = (SNAP_HALF_DVH + SNAP_TALL_DVH) / 2;
      setSheetDvh(
        session.currentDvh >= midpoint ? SNAP_TALL_DVH : SNAP_HALF_DVH,
      );
    },
    [onClose],
  );

  const onHandlePointerUp: React.PointerEventHandler<HTMLDivElement> =
    useCallback(
      (e) => {
        finishHandleDrag(e, false);
      },
      [finishHandleDrag],
    );

  const onHandlePointerCancel: React.PointerEventHandler<HTMLDivElement> =
    useCallback(
      (e) => {
        finishHandleDrag(e, true);
      },
      [finishHandleDrag],
    );

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const sheetNode = (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)]"
      role="presentation"
      data-no-swipe="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid={testId}
        data-no-swipe="true"
        style={{ height: `${sheetDvh}dvh` }}
        className={`relative w-full max-w-2xl flex flex-col overflow-hidden rounded-t-[20px] border-t-2 border-x-2 border-[var(--ink)] bg-[var(--bg-surface)] text-[var(--ink)] shadow-[0_-4px_0_var(--shadow-ink)] pb-[env(safe-area-inset-bottom)] ${
          isDragging ? 'transition-none' : 'transition-[height] duration-200 ease-out'
        }`}
      >
        {/* Top comic drag pill handle */}
        <div
          role="slider"
          aria-orientation="vertical"
          aria-label={t('mobile.sheet.resizeAria')}
          aria-valuemin={SNAP_HALF_DVH}
          aria-valuemax={SNAP_TALL_DVH}
          aria-valuenow={Math.round(sheetDvh)}
          tabIndex={0}
          data-resize-handle="true"
          data-no-swipe="true"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={onHandlePointerCancel}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSheetDvh(SNAP_TALL_DVH);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSheetDvh((prev) => {
                if (prev <= SNAP_HALF_DVH) {
                  onClose();
                  return prev;
                }
                return SNAP_HALF_DVH;
              });
            }
          }}
          className="shrink-0 min-h-[28px] w-full flex items-center justify-center pt-1.5 pb-1 touch-none select-none cursor-ns-resize"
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

        {/* Sheet Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 pb-2.5 border-b-2 border-dashed border-[var(--ink)]/25">
          <div className="min-w-0 flex-1 text-base font-black tracking-tight text-[var(--ink)] truncate">
            {title}
          </div>
          {headerExtra ? (
            <div className="shrink-0 flex items-center gap-1.5">
              {headerExtra}
            </div>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('mobile.sheet.close')}
            className="ink-btn shrink-0 min-w-[44px] min-h-[44px] p-0 rounded-xl"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain ink-scroll px-4 py-3">
          {children}
        </div>
      </div>
    </div>
  );

  return createPortal(sheetNode, document.body);
};
