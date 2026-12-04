'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampDragHeight,
  computeSnapHeights,
  nextCycleSnap,
  resolveSnapAfterDrag,
  stepSnap,
  type SheetSnap,
  type SheetSnapHeights,
} from './bottomSheetPhysics';

export {
  clampDragHeight,
  computeSnapHeights,
  nextCycleSnap,
  resolveSnapAfterDrag,
  stepSnap,
  type SheetSnap,
  type SheetSnapHeights,
};

const DRAG_SLOP_PX = 6;

export interface BottomSheetProps {
  children: React.ReactNode;
  header?: React.ReactNode;
  open?: boolean;
  onClose?: () => void;
  /** 'docked' renders above the bottom nav (Discover/Live Trip); 'modal' overlays the full viewport */
  mode?: 'docked' | 'modal';
  /** Enables Google-Maps-style peek/half/full dragging when mode === 'docked' */
  draggable?: boolean;
  snap?: SheetSnap;
  defaultSnap?: SheetSnap;
  onSnapChange?: (snap: SheetSnap) => void;
  /** Available vertical track height in px used to size peek/half/full snaps */
  containerHeight?: number;
  /** Notifies parent of the live sheet height (for synchronized FAB/map padding) */
  onDragHeightChange?: (info: {
    height: number;
    heights: SheetSnapHeights;
    isDragging: boolean;
    snap: SheetSnap;
  }) => void;
  /** Changing this key resets internal list scroll position to top */
  scrollResetKey?: string | number | null;
  className?: string;
  ariaLabel?: string;
}

/**
 * Mobile bottom sheet matching docs/designs/tokens.css (.sheet).
 * Supports optional multi-snap dragging (peek / half / full) with fling velocity
 * and nested-scroll handoff for docked map sheets.
 */
export function BottomSheet({
  children,
  header,
  open = true,
  onClose,
  mode = 'docked',
  draggable = false,
  snap: controlledSnap,
  defaultSnap = 'half',
  onSnapChange,
  containerHeight = 0,
  onDragHeightChange,
  scrollResetKey,
  className = '',
  ariaLabel,
}: BottomSheetProps) {
  const isDraggable = draggable && mode === 'docked';
  const [uncontrolledSnap, setUncontrolledSnap] = useState<SheetSnap>(defaultSnap);
  const currentSnap = controlledSnap ?? uncontrolledSnap;

  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(84);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  const headerZoneRef = useRef<HTMLDivElement | null>(null);
  const handleButtonRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const suppressHandleClickRef = useRef(false);

  const heights = useMemo(
    () => computeSnapHeights(containerHeight, measuredHeaderHeight),
    [containerHeight, measuredHeaderHeight],
  );

  const setSnap = useCallback(
    (next: SheetSnap) => {
      if (controlledSnap === undefined) {
        setUncontrolledSnap(next);
      }
      onSnapChange?.(next);
    },
    [controlledSnap, onSnapChange],
  );

  // Keep peek height aligned with actual handle + header height
  useEffect(() => {
    if (!isDraggable) return;
    const el = headerZoneRef.current;
    if (!el) return;

    const measure = () => {
      if (el.offsetHeight > 0) {
        setMeasuredHeaderHeight(el.offsetHeight + 10);
      }
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isDraggable, header]);

  // Reset scroll to top when highlighted place changes
  useEffect(() => {
    if (!isDraggable || scrollResetKey === undefined || scrollResetKey === null) return;
    const el = scrollRef.current;
    if (el && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [isDraggable, scrollResetKey]);

  const activeHeight = dragHeight ?? heights[currentSnap];
  const isDragging = dragHeight !== null;

  useEffect(() => {
    if (!isDraggable || !onDragHeightChange) return;
    onDragHeightChange({
      height: activeHeight,
      heights,
      isDragging,
      snap: currentSnap,
    });
  }, [isDraggable, onDragHeightChange, activeHeight, heights, isDragging, currentSnap]);

  const dragSessionRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
  } | null>(null);

  const endPointerDrag = useCallback(
    (clientY: number, timeStamp: number, pointerId: number) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== pointerId) return;
      dragSessionRef.current = null;

      if (!session.moved) {
        setDragHeight(null);
        return;
      }

      suppressHandleClickRef.current = true;
      const dt = Math.max(1, timeStamp - session.lastTime);
      const finalVel =
        dt < 80 ? (clientY - session.lastY) / dt : session.velocity * 0.5;
      const blendedVelocity = session.velocity * 0.65 + finalVel * 0.35;
      const finalHeight = clampDragHeight(
        session.startHeight - (clientY - session.startY),
        heights,
      );

      const targetSnap = resolveSnapAfterDrag({
        currentHeight: finalHeight,
        velocityPxPerMs: blendedVelocity,
        heights,
        startSnap: currentSnap,
      });

      setDragHeight(null);
      setSnap(targetSnap);
    },
    [currentSnap, heights, setSnap],
  );

  // Pointer-based drag anywhere on the handle or sheet header
  useEffect(() => {
    if (!isDraggable) return;

    const onWindowPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId || !Number.isFinite(e.clientY)) return;

      const deltaFromStart = e.clientY - session.startY;
      if (!session.moved && Math.abs(deltaFromStart) < DRAG_SLOP_PX) {
        return;
      }

      session.moved = true;
      const dt = Math.max(1, e.timeStamp - session.lastTime);
      const instantVelocity = (e.clientY - session.lastY) / dt;
      session.velocity = session.velocity * 0.55 + instantVelocity * 0.45;
      session.lastY = e.clientY;
      session.lastTime = e.timeStamp;

      setDragHeight(clampDragHeight(session.startHeight - deltaFromStart, heights));
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const clientY = Number.isFinite(e.clientY) ? e.clientY : (dragSessionRef.current?.lastY ?? 0);
      endPointerDrag(clientY, e.timeStamp, e.pointerId);
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, [isDraggable, heights, endPointerDrag]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggable) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    const interactive = target?.closest('button, a, input, select, textarea, [role="tab"]');
    if (interactive && interactive !== handleButtonRef.current) {
      return;
    }

    suppressHandleClickRef.current = false;
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: activeHeight,
      lastY: e.clientY,
      lastTime: e.timeStamp,
      velocity: 0,
      moved: false,
    };
  };

  // Nested-scroll handoff for mobile touch inside the scrollable list body:
  // - Pulling up when peek/half promotes to sheet drag first (like Google Maps Android)
  // - Pulling down at scrollTop <= 0 collapses the sheet smoothly
  const touchStateRef = useRef({
    heights,
    currentSnap,
    activeHeight,
    setSnap,
  });
  touchStateRef.current = { heights, currentSnap, activeHeight, setSnap };

  useEffect(() => {
    if (!isDraggable) return;
    const el = scrollRef.current;
    if (!el) return;

    let session: {
      startY: number;
      startHeight: number;
      lastY: number;
      lastTime: number;
      velocity: number;
      mode: 'pending' | 'drag' | 'scroll';
    } | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const { activeHeight: curHeight } = touchStateRef.current;
      session = {
        startY: touch.clientY,
        startHeight: curHeight,
        lastY: touch.clientY,
        lastTime: e.timeStamp,
        velocity: 0,
        mode: 'pending',
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!session || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dyFromStart = touch.clientY - session.startY;
      const state = touchStateRef.current;

      if (session.mode === 'pending') {
        if (Math.abs(dyFromStart) < DRAG_SLOP_PX) return;

        const atScrollTop = el.scrollTop <= 1;
        const shouldDragSheet =
          state.currentSnap !== 'full'
            ? dyFromStart < 0 || atScrollTop
            : dyFromStart > 0 && atScrollTop;

        session.mode = shouldDragSheet ? 'drag' : 'scroll';
        if (shouldDragSheet) {
          session.startY = touch.clientY;
          session.lastY = touch.clientY;
          session.lastTime = e.timeStamp;
        }
      }

      if (session.mode !== 'drag') return;

      if (e.cancelable) {
        e.preventDefault();
      }

      const dragDelta = touch.clientY - session.startY;
      const dt = Math.max(1, e.timeStamp - session.lastTime);
      const instantVelocity = (touch.clientY - session.lastY) / dt;
      session.velocity = session.velocity * 0.55 + instantVelocity * 0.45;
      session.lastY = touch.clientY;
      session.lastTime = e.timeStamp;

      setDragHeight(clampDragHeight(session.startHeight - dragDelta, state.heights));
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!session) return;
      const activeSession = session;
      session = null;
      if (activeSession.mode !== 'drag') return;

      const state = touchStateRef.current;
      const changed = e.changedTouches[0];
      const endY = changed ? changed.clientY : activeSession.lastY;
      const dragDelta = endY - activeSession.startY;
      const dt = Math.max(1, e.timeStamp - activeSession.lastTime);
      const tailVel =
        dt < 80 ? (endY - activeSession.lastY) / dt : activeSession.velocity * 0.5;
      const blendedVelocity = activeSession.velocity * 0.65 + tailVel * 0.35;
      const finalHeight = clampDragHeight(
        activeSession.startHeight - dragDelta,
        state.heights,
      );

      const target = resolveSnapAfterDrag({
        currentHeight: finalHeight,
        velocityPxPerMs: blendedVelocity,
        heights: state.heights,
        startSnap: state.currentSnap,
      });

      setDragHeight(null);
      state.setSnap(target);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isDraggable]);

  if (!open) return null;

  const sheetBody = (
    <div
      role={mode === 'modal' ? 'dialog' : undefined}
      aria-modal={mode === 'modal' ? true : undefined}
      aria-label={ariaLabel}
      data-sheet-snap={isDraggable ? currentSnap : undefined}
      data-sheet-dragging={isDraggable && isDragging ? 'true' : undefined}
      style={
        isDraggable
          ? {
              height: `${Math.round(activeHeight)}px`,
            }
          : undefined
      }
      className={`w-full min-w-0 overflow-hidden bg-[var(--surf)] border-t border-[var(--line)] rounded-t-[24px] shadow-[0_-8px_24px_#0f1c2e1f] pt-2.5 flex flex-col ${
        mode === 'modal'
          ? 'max-w-[430px] max-h-[85dvh] pb-5'
          : 'relative z-[6] mx-0'
      } ${
        isDraggable && !isDragging
          ? 'transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
          : ''
      } ${className}`.trim()}
    >
      <div
        ref={headerZoneRef}
        onPointerDown={handleHeaderPointerDown}
        style={isDraggable ? { touchAction: 'none' } : undefined}
        className={isDraggable ? 'cursor-grab active:cursor-grabbing select-none flex-none' : 'flex-none'}
      >
        {isDraggable ? (
          <button
            ref={handleButtonRef}
            type="button"
            aria-label="Drag places sheet"
            aria-expanded={currentSnap !== 'peek'}
            onClick={() => {
              if (suppressHandleClickRef.current) {
                suppressHandleClickRef.current = false;
                return;
              }
              setSnap(nextCycleSnap(currentSnap));
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSnap(stepSnap(currentSnap, 'up'));
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSnap(stepSnap(currentSnap, 'down'));
              }
            }}
            className="w-full flex justify-center pt-0.5 pb-2.5 -mt-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pri)] rounded-t-[24px]"
          >
            <span className="w-[36px] h-[4px] rounded-full bg-[var(--line)] block" />
          </button>
        ) : (
          <div className="w-[36px] h-[4px] rounded-full bg-[var(--line)] mx-auto mb-3" />
        )}
        {header ? <div className="px-4 pb-2">{header}</div> : null}
      </div>

      <div
        ref={scrollRef}
        className={`px-4 flex-1 min-h-0 no-scrollbar ${
          isDraggable && currentSnap === 'peek' && !isDragging
            ? 'overflow-y-hidden pointer-events-none opacity-0'
            : 'overflow-y-auto overscroll-contain'
        } ${isDraggable ? 'transition-opacity duration-150' : ''}`.trim()}
      >
        {children}
      </div>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-[#0b1420a6]"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        {sheetBody}
      </div>
    );
  }

  return sheetBody;
}
