import clsx from 'clsx';
import { Position, isPointInRect } from '@/utils/sel';
import { Insets } from '@/types/misc';
import { useEffect, useRef, useState } from 'react';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';

const getTriangleStyles = (
  trianglePosition: Position | undefined,
  size: number,
  offset: number,
): React.CSSProperties => {
  if (!trianglePosition) {
    return { left: '-999px', top: '-999px' };
  }

  const { dir, point } = trianglePosition;

  let topOffset = 0;
  let leftOffset = 0;
  switch (dir) {
    case 'up':
      topOffset = offset;
      break;
    case 'down':
      topOffset = -offset;
      break;
    case 'left':
      leftOffset = offset;
      break;
    case 'right':
      leftOffset = -offset;
      break;
  }

  return {
    left: `${point.x + leftOffset}px`,
    top: `${point.y + topOffset}px`,
    borderLeft:
      dir === 'right' ? 'none' : dir === 'left' ? `${size}px solid` : `${size}px solid transparent`,
    borderRight:
      dir === 'left' ? 'none' : dir === 'right' ? `${size}px solid` : `${size}px solid transparent`,
    borderTop:
      dir === 'down' ? 'none' : dir === 'up' ? `${size}px solid` : `${size}px solid transparent`,
    borderBottom:
      dir === 'up' ? 'none' : dir === 'down' ? `${size}px solid` : `${size}px solid transparent`,
    transform: dir === 'left' || dir === 'right' ? 'translateY(-50%)' : 'translateX(-50%)',
  };
};

const Popup = ({
  width,
  height,
  minHeight,
  maxHeight,
  position,
  trianglePosition,
  children,
  className = '',
  additionalStyle = {},
  isOpen = true,
  safeAreaInsets,
  onDismiss,
}: {
  isOpen?: boolean;
  width: number;
  height?: number;
  minHeight?: number;
  maxHeight?: number;
  position?: Position;
  trianglePosition?: Position;
  children: React.ReactNode;
  className?: string;
  additionalStyle?: React.CSSProperties;
  safeAreaInsets?: Insets;
  onDismiss?: () => void;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [childrenHeight, setChildrenHeight] = useState(minHeight || 0);

  useKeyDownActions({ onCancel: onDismiss, elementRef: containerRef, enabled: isOpen });

  const popupPadding = useResponsiveSize(10);
  const topInset = safeAreaInsets?.top ?? 0;
  const bottomInset = safeAreaInsets?.bottom ?? 0;
  const minTop = topInset + popupPadding;
  let availableHeight = window.innerHeight - topInset - bottomInset - 2 * popupPadding;
  if (trianglePosition?.dir === 'up') {
    availableHeight = trianglePosition.point.y - minTop;
  } else if (trianglePosition?.dir === 'down') {
    availableHeight = window.innerHeight - bottomInset - trianglePosition.point.y - popupPadding;
  }
  availableHeight = Math.max(0, availableHeight);
  maxHeight = Math.min(maxHeight || availableHeight, availableHeight);

  const trackHeight = isOpen && !!trianglePosition && !!position && !height;
  useEffect(() => {
    if (!trackHeight || !containerRef.current) return;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        // Measure the border box: contentRect is the content box, which
        // under-reports by 2px when e-ink mode adds the 1px container border.
        // The height positions the popup against the triangle attachment
        // point, so a short measurement drops the popup onto the triangle and
        // flips triangleHidden, hiding the white inner triangle behind the
        // black outer one (solid black triangle on e-ink).
        const newHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        setChildrenHeight(newHeight);
      }
    });

    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
    };
  }, [trackHeight]);

  // Apply each anchor or size update in the same render, including streaming text.
  const popupHeight = height
    ? Math.max(minHeight ?? 0, Math.min(height, maxHeight || height))
    : childrenHeight;
  const left = position?.point.x ?? -999;
  const top =
    position?.dir === 'up' && trianglePosition
      ? Math.max(minTop, trianglePosition.point.y - popupHeight)
      : (position?.point.y ?? -999);

  const triangleSize = 7;
  const outerTriangleStyles = getTriangleStyles(trianglePosition, triangleSize, 0);
  const innerTriangleStyles = getTriangleStyles(trianglePosition, triangleSize, -1);

  const triangleHidden = !!(
    position &&
    trianglePosition &&
    isPointInRect(trianglePosition.point, {
      left,
      top,
      right: left + width,
      bottom: top + popupHeight,
    })
  );

  return (
    // No `filter` (drop-shadow) on this wrapper: it would become the containing
    // block and stacking context for the absolutely positioned popup below,
    // re-anchoring it off the viewport and demoting its z-50 under later reader
    // chrome. The triangle shadow lives on the triangle itself.
    <div>
      {/* Never mount the triangles without a position, and never combine
          `invisible` with the drop-shadow: FootnotePopup keeps a closed Popup
          mounted in every book cell, and an always-mounted filtered element at
          the cell origin makes WebKitGTK stop presenting an ~80x124 device-px
          rect there — the Linux stale/black corner square (#5609, bisected to
          #5351's triangle filter). */}
      {trianglePosition && (
        <div
          className={clsx(
            'popup-triangle-outer text-base-content/20 absolute z-50',
            triangleHidden ? 'invisible' : 'not-eink:drop-shadow-xl visible',
          )}
          style={outerTriangleStyles}
        />
      )}
      <div
        id='popup-container'
        ref={containerRef}
        aria-hidden={!isOpen}
        data-capture-blocking-overlay={isOpen ? 'true' : undefined}
        // `[data-eink] .popup-container` in globals.css already forces the 1px
        // base-content border and base-100 background, so no eink-bordered here.
        className={clsx(
          'popup-container text-base-content absolute z-50 rounded-lg border font-sans',
          'not-eink:border-base-content/20 not-eink:shadow-2xl',
          'bg-base-300 theme-dark:bg-base-100',
          className,
        )}
        style={{
          width: `${width}px`,
          height: height ? `${height}px` : 'auto',
          // CSS rejects min-height: none, leaving the previous minimum in
          // force when a drag pins a growing popup to a smaller size.
          minHeight,
          maxHeight: maxHeight ? `${maxHeight}px` : 'none',
          left,
          top,
          ...additionalStyle,
        }}
      >
        {children}
      </div>
      {trianglePosition && (
        <div
          className={clsx(
            'popup-triangle-inner text-base-300 theme-dark:text-base-100 absolute z-50',
            triangleHidden ? 'invisible' : 'visible',
          )}
          data-direction={trianglePosition.dir}
          style={innerTriangleStyles}
        />
      )}
    </div>
  );
};

export default Popup;
