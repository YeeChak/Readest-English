import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Position } from '@/utils/sel';
import type { Insets } from '@/types/misc';

type Box = { x: number; y: number; w: number; h: number };
type PopupSize = Pick<Box, 'w' | 'h'>;

const MIN_POPUP_WIDTH = 280;
const MIN_POPUP_HEIGHT = 220;

const validDimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 200;

function readSavedSize(sizeKey: string): PopupSize | null {
  try {
    const saved = localStorage.getItem(sizeKey);
    if (!saved) return null;
    const { w, h } = JSON.parse(saved);
    return validDimension(w) && validDimension(h) ? { w, h } : null;
  } catch {
    return null;
  }
}

function writeSavedSize(sizeKey: string, { w, h }: PopupSize) {
  if (!validDimension(w) || !validDimension(h)) return;
  try {
    localStorage.setItem(sizeKey, JSON.stringify({ w, h }));
  } catch {
    // Resizing still works for this lookup when storage is unavailable.
  }
}

function clearSavedSize(sizeKey: string) {
  try {
    localStorage.removeItem(sizeKey);
  } catch {
    // Reset the current popup even if storage is unavailable.
  }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

// Corner-grip resizing (#7344) and title-row moving (#7713), like the full
// Read Aloud player's grip. A drag detaches the popup from the word. Only the
// size survives a lookup, so the next popup points to the new word.
export const usePopupBox = (padding: number, sizeKey: string, insets?: Insets) => {
  const left = padding + (insets?.left ?? 0);
  const top = padding + (insets?.top ?? 0);
  const right = padding + (insets?.right ?? 0);
  const bottom = padding + (insets?.bottom ?? 0);
  const [savedSize, setSavedSize] = useState(() => readSavedSize(sizeKey));
  const [popupKey, setPopupKey] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const measure = useCallback((parent: Element) => {
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w && h) setCell((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    return { cellW: w, cellH: h };
  }, []);
  useLayoutEffect(() => {
    // The book can resize without a window event (docking a panel, split view).
    const parent = contentRef.current?.closest<HTMLElement>('.popup-container')?.offsetParent;
    if (!parent) return;
    measure(parent);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure(parent));
    observer.observe(parent);
    return () => observer.disconnect();
  }, [popupKey, measure]);
  const openedRef = useRef<Box | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    move: boolean;
    x: number;
    y: number;
    start: Box;
    resized?: PopupSize;
    rtl: boolean;
    cellW: number;
    cellH: number;
  } | null>(null);

  const startDrag = (e: React.PointerEvent<HTMLDivElement>, move: boolean) => {
    const el = e.currentTarget.closest<HTMLElement>('.popup-container');
    const cell = el?.offsetParent;
    if (dragRef.current || e.button !== 0 || !el || !cell) return;
    e.stopPropagation();
    const start = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    openedRef.current ??= start;
    dragRef.current = {
      pointerId: e.pointerId,
      move,
      x: e.clientX,
      y: e.clientY,
      start,
      rtl: getComputedStyle(el).direction === 'rtl',
      ...measure(cell),
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const opened = openedRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !opened) return;
    const { start, rtl, cellW, cellH } = drag;
    if (drag.move) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      // A tap, or a click's jitter, on the title row keeps the popup on its word.
      if (!box && Math.hypot(dx, dy) < 4) return;
      setBox({
        x: clamp(start.x + dx, left, cellW - right - start.w),
        y: clamp(start.y + dy, top, cellH - bottom - start.h),
        w: start.w,
        h: start.h,
      });
      return;
    }
    const dx = (e.clientX - drag.x) * (rtl ? -1 : 1);
    const minW = Math.min(opened.w, MIN_POPUP_WIDTH);
    const minH = Math.min(opened.h, MIN_POPUP_HEIGHT);
    const w = clamp(start.w + dx, minW, cellW - left - right);
    const h = clamp(start.h + e.clientY - drag.y, minH, cellH - top - bottom);
    const changed = w !== start.w || h !== start.h;
    if (!changed && !drag.resized) return;
    drag.resized = changed ? { w, h } : undefined;
    // The corner opposite the grip stays put until the cell's edge pushes it in.
    const x = rtl ? start.x + start.w - w : start.x;
    setBox({
      x: clamp(x, left, cellW - right - w),
      y: clamp(start.y, top, cellH - bottom - h),
      w,
      h,
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    const drag = dragRef.current;
    if (drag && !drag.move && drag.resized) writeSavedSize(sizeKey, drag.resized);
    dragRef.current = null;
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
  };

  const dragProps = {
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture: onPointerCancel,
  };
  // A drag is relative to the original cell. Keep its dimensions intact so
  // restoring the pane also restores the user's position and preferred size.
  const maxWidth = Math.max(1, cell.w - left - right);
  const maxHeight = Math.max(1, cell.h - top - bottom);
  const fitToCell = (raw: Box): Box => {
    const w = Math.min(maxWidth, raw.w);
    const h = Math.min(maxHeight, raw.h);
    return {
      w,
      h,
      x: clamp(raw.x, left, cell.w - right - w),
      y: clamp(raw.y, top, cell.h - bottom - h),
    };
  };
  // Reflow can leave the old word outside the pane. Do not let Popup use
  // a stale arrow to override the fitted position or collapse its height.
  const canAnchor = ({ dir, point }: Position) => {
    if (point.x < left || point.x > cell.w - right || point.y < top || point.y > cell.h - bottom)
      return false;
    const minHeight = Math.min(MIN_POPUP_HEIGHT, maxHeight);
    if (dir === 'up') return point.y - top >= minHeight;
    if (dir === 'down') return cell.h - bottom - point.y - 6 >= minHeight;
    return true;
  };
  const anchoredWidth = (requested: number, anchor: Position) => {
    // A wide saved panel should not spill back over the other column.
    const room =
      anchor.dir === 'left'
        ? anchor.point.x - left
        : anchor.dir === 'right'
          ? cell.w - right - anchor.point.x - 6
          : maxWidth;
    return Math.min(requested, maxWidth, room >= MIN_POPUP_WIDTH ? room : maxWidth);
  };

  return {
    contentRef,
    cell,
    fitToCell,
    anchoredWidth,
    canAnchor,
    maxHeight,
    popupKey,
    savedSize,
    box: box && fitToCell(box),
    gripProps: {
      ...dragProps,
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => startDrag(e, false),
      onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        clearSavedSize(sizeKey);
        openedRef.current = null;
        setSavedSize(null);
        setBox(null);
        // Popup caches its measured height for positioning above the word.
        setPopupKey((key) => key + 1);
      },
    },
    moveProps: {
      ...dragProps,
      // The title row's back, speak and gear buttons keep their clicks.
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!(e.target as Element).closest('button')) startDrag(e, true);
      },
    },
  };
};

// The grip extends 12px beyond each edge so the icon has a 44px touch target.
export function PopupResizeGrip(props: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      aria-hidden
      className='text-base-content/55 hover:text-base-content/80 absolute -bottom-3 -end-3 z-20 h-11 w-11 cursor-nwse-resize touch-none rtl:cursor-nesw-resize'
    >
      <svg viewBox='0 0 16 16' className='absolute bottom-4 end-4 h-4 w-4 rtl:-scale-x-100'>
        <path
          d='M15 6 6 15M15 11l-4 4'
          stroke='currentColor'
          strokeWidth='1.5'
          strokeLinecap='round'
        />
      </svg>
    </div>
  );
}
