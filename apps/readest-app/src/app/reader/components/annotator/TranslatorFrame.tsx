import type { ReactNode } from 'react';
import Popup from '@/components/Popup';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useTranslation } from '@/hooks/useTranslation';
import type { Insets } from '@/types/misc';
import type { Position } from '@/utils/sel';
import { PopupResizeGrip, usePopupBox } from './PopupBox';

export interface TranslatorFrameProps {
  position: Position;
  trianglePosition: Position;
  popupWidth: number;
  popupHeight: number;
  safeAreaInsets?: Insets;
  cellInsets?: Insets;
  onDismiss?: () => void;
}

// Keep pointer updates local: moving this frame must not rerender or restart
// the streaming analysis, change its model, or disturb either scroll position.
export function TranslatorFrame({
  position,
  trianglePosition,
  popupWidth,
  popupHeight,
  safeAreaInsets,
  cellInsets,
  onDismiss,
  tabs,
  children,
}: TranslatorFrameProps & { tabs: ReactNode; children: ReactNode }) {
  const _ = useTranslation();
  const padding = useResponsiveSize(10);
  const insets = cellInsets ?? safeAreaInsets;
  const { contentRef, cell, place, fixedSize, gripProps, moveProps } = usePopupBox(
    padding,
    'readest-translator-popup-size',
    insets,
  );
  const { frame, arrow } = place(position, trianglePosition, popupWidth, popupHeight);
  const top = padding + (insets?.top ?? 0);
  const bottom = cell.h - padding - (insets?.bottom ?? 0);
  // A short translation starts beside the word. Grow towards the larger
  // gap so a result near the bottom can expand without losing its anchor.
  const beside = arrow?.dir === 'left' || arrow?.dir === 'right';
  const growUp =
    !fixedSize && (arrow?.dir === 'up' || (beside && frame.y - top > bottom - frame.y - frame.h));
  const lowerEdge = arrow?.dir === 'up' ? arrow.point.y : frame.y + frame.h;
  const available = growUp ? lowerEdge - top : bottom - frame.y;
  // Pin the growing edge with CSS. Measuring the translation after paint used
  // to cover the selection for a frame on opening and after streaming updates.
  return (
    <Popup
      trianglePosition={fixedSize ? undefined : arrow}
      width={frame.w}
      height={fixedSize ? frame.h : undefined}
      minHeight={fixedSize ? undefined : frame.h}
      safeAreaInsets={safeAreaInsets}
      maxHeight={fixedSize ? undefined : Math.min(720, available)}
      additionalStyle={{
        left: frame.x,
        ...(growUp ? { top: 'auto', bottom: cell.h - lowerEdge } : { top: frame.y }),
      }}
      className='flex min-w-0 select-text flex-col [overflow-wrap:anywhere]'
      onDismiss={onDismiss}
    >
      <div
        ref={contentRef}
        {...moveProps}
        data-translator-popup-move
        className='relative flex shrink-0 cursor-grab touch-none select-none items-center justify-center gap-1 py-2 active:cursor-grabbing'
      >
        <span aria-hidden className='bg-base-content/25 absolute start-4 h-1 w-5 rounded-full' />
        {tabs}
      </div>
      {children}
      <PopupResizeGrip
        {...gripProps}
        data-translator-popup-resize
        title={_('Drag to resize, double-click to reset')}
      />
    </Popup>
  );
}
