import React from 'react';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useThemeStore } from '@/store/themeStore';
import { getHorizontalInsetStyle } from '@/utils/insets';
import { FooterBarChildProps } from './types';
import { NavigationPanel } from './NavigationPanel';
import { FontLayoutPanel } from './FontLayoutPanel';
import { ColorPanel } from './ColorPanel';
import { NavigationBar } from './NavigationBar';

const MobileFooterBar: React.FC<FooterBarChildProps> = ({
  bookKey,
  gridInsets,
  actionTab,
  progressValid,
  progressFraction,
  navigationHandlers,
  forceMobileLayout,
  onSetActionTab,
}) => {
  const marginIconSize = useResponsiveSize(20);
  const isIPhoneDuo = useThemeStore((s) => s.isIPhoneDuo);
  // The navigation row alone sets the mobile footer's height. Anchor every
  // panel to its top, including the row's safe area and the e-ink border.
  const bottomOffset = '100%';
  const panelInsetStyle = getHorizontalInsetStyle(gridInsets, isIPhoneDuo, 16);
  const barInsetStyle = getHorizontalInsetStyle(gridInsets, isIPhoneDuo, 24);

  return (
    <>
      <ColorPanel
        actionTab={actionTab}
        bottomOffset={bottomOffset}
        forceMobileLayout={forceMobileLayout}
        insetStyle={panelInsetStyle}
      />
      <NavigationPanel
        bookKey={bookKey}
        actionTab={actionTab}
        progressFraction={progressFraction}
        progressValid={progressValid}
        navigationHandlers={navigationHandlers}
        bottomOffset={bottomOffset}
        sliderHeight={48}
        forceMobileLayout={forceMobileLayout}
        insetStyle={panelInsetStyle}
      />
      <FontLayoutPanel
        bookKey={bookKey}
        actionTab={actionTab}
        bottomOffset={bottomOffset}
        marginIconSize={marginIconSize}
        forceMobileLayout={forceMobileLayout}
        insetStyle={panelInsetStyle}
      />
      <NavigationBar
        bookKey={bookKey}
        actionTab={actionTab}
        gridInsets={gridInsets}
        forceMobileLayout={forceMobileLayout}
        insetStyle={barInsetStyle}
        onSetActionTab={onSetActionTab!}
      />
    </>
  );
};

// Memoized so a footer that keeps its props (hidden, between page turns) skips
// its panels and buttons.
export default React.memo(MobileFooterBar);
