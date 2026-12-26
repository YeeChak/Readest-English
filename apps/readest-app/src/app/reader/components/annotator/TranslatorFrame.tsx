import type { ReactNode } from 'react';
import Popup from '@/components/Popup';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useTranslation } from '@/hooks/useTranslation';
import type { Insets } from '@/types/misc';
import { getPopupPosition, type Position } from '@/utils/sel';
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
  const { contentRef, cell, anchoredWidth, canAnchor, savedSize, box, gripProps, moveProps } =
    usePopupBox(padding, 'readest-translator-popup-size', insets);
  const left = padding + (insets?.left ?? 0);
  const top = padding + (insets?.top ?? 0);
  const right = cell.w - padding - (insets?.right ?? 0);
  const bottom = cell.h - padding - (insets?.bottom ?? 0);
  const size = box ?? savedSize;
  const width = box?.w ?? anchoredWidth(savedSize?.w ?? popupWidth, trianglePosition);
  // A size saved in a large window can cover the selected lines on a phone.
  // Keep a usable panel next to the text when it fits. A manual drag wins.
  let heightLimit = Math.max(1, bottom - top);
  if (!box && savedSize) {
    const { dir, point } = trianglePosition;
    const room = dir === 'up' ? point.y - top : dir === 'down' ? bottom - point.y - 6 : heightLimit;
    if (room >= popupHeight) heightLimit = Math.min(heightLimit, room);
  }
  const height = Math.min(size?.h ?? popupHeight, heightLimit);
  // Only the size is persistent. A fresh selection has its own anchor.
  const point =
    box ??
    (size
      ? getPopupPosition(
          trianglePosition,
          { left: 0, top: 0, right: cell.w, bottom: cell.h },
          width,
          height,
          padding,
        ).point
      : position.point);
  // During rotation or a split-view resize, the old selection anchor can
  // survive one frame longer than the cell bounds.
  const y = Math.max(top, Math.min(point.y, bottom - height));
  const arrow = !size && canAnchor(trianglePosition) ? trianglePosition : undefined;
  const above = arrow?.dir === 'up' && arrow.point.y >= top + height;
  const available = above ? trianglePosition.point.y - top : bottom - y;
  return (
    <Popup
      trianglePosition={arrow}
      width={width}
      minHeight={size ? undefined : height}
      safeAreaInsets={safeAreaInsets}
      maxHeight={size ? undefined : Math.min(720, available)}
      position={position}
      additionalStyle={{
        left: Math.max(left, Math.min(point.x, right - width)),
        ...(!above && { top: y }),
        ...(size && { height }),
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
