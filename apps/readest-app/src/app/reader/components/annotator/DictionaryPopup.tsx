'use client';

import React from 'react';
import type { Insets } from '@/types/misc';
import { PopupResizeGrip, usePopupBox } from './PopupBox';

import Popup from '@/components/Popup';
import { eventDispatcher } from '@/utils/event';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { getPopupPosition, type Position } from '@/utils/sel';
import {
  useDictionaryResults,
  DictionaryResultsHeader,
  DictionaryResultsBody,
  lookupToPin,
  type UseDictionaryResultsArgs,
  type VocabularyCapture,
} from './DictionaryResultsView';
import type { DictionarySelectionContext } from '@/services/dictionaries/types';

interface DictionaryPopupProps {
  word: string;
  lang?: string;
  selection?: DictionarySelectionContext;
  /** Save this lookup to the vocabulary builder and show the Learning / Mastered chips. */
  capture?: VocabularyCapture;
  /** Ask the AI context dictionary alone (the Context Dictionary tool, #7497). */
  contextOnly?: boolean;
  /** Ask the X-Ray alone (the X-Ray tool). */
  xrayOnly?: boolean;
  position: Position;
  trianglePosition: Position;
  popupWidth: number;
  popupHeight: number;
  cellInsets?: Insets;
  onDismiss?: () => void;
  /**
   * Invoked when the user clicks the header gear. The host (Annotator)
   * decides how to navigate — typically by opening the SettingsDialog and
   * deep-linking to the dictionaries sub-page.
   */
  onManage?: () => void;
  /** Move the lookup on screen into the Notebook's Dictionary tab (#7730). */
  onPin?: (lookup: UseDictionaryResultsArgs) => void;
}

const DictionaryPopup: React.FC<DictionaryPopupProps> = ({
  word,
  lang,
  selection,
  capture,
  contextOnly,
  xrayOnly,
  position,
  trianglePosition,
  popupWidth,
  popupHeight,
  cellInsets,
  onDismiss,
  onManage,
  onPin,
}) => {
  const state = useDictionaryResults({
    word,
    lang,
    selection,
    capture,
    contextOnly,
    xrayOnly,
  });
  const handlePin = () =>
    onPin?.(lookupToPin({ word, lang, selection, capture, contextOnly, xrayOnly }, state));
  const padding = useResponsiveSize(10);
  const {
    popupKey,
    contentRef,
    cell,
    fitToCell,
    anchoredWidth,
    canAnchor,
    maxHeight,
    savedSize,
    box,
    gripProps,
    moveProps,
  } = usePopupBox(padding, 'readest-dictionary-popup-size', cellInsets);
  const width = anchoredWidth(savedSize?.w ?? popupWidth, trianglePosition);
  const height = Math.min(savedSize?.h ?? popupHeight, maxHeight);
  const anchor = savedSize
    ? getPopupPosition(
        trianglePosition,
        { left: 0, top: 0, right: cell.w, bottom: cell.h },
        width,
        height,
        padding,
      )
    : position;
  const frame = box ?? fitToCell({ ...anchor.point, w: width, h: height });
  React.useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        state.zoomedImageSrc ||
        (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')
      )
        return false;
      const actions: Record<string, (() => void) | undefined> = {
        escape: onDismiss,
        s: state.cycleMastery,
        a: state.speakWord,
        p: onPin && handlePin,
      };
      const action = actions[e.key.toLowerCase()];
      if (!action) return false;
      e.preventDefault();
      e.stopPropagation();
      action();
      return true;
    };
    const iframeShortcut = ({ detail }: CustomEvent) =>
      detail.bookKey === selection?.bookKey && shortcut(detail.event);
    eventDispatcher.onSync('iframe-shortcut-keydown', iframeShortcut);
    window.addEventListener('keydown', shortcut, true);
    return () => {
      eventDispatcher.offSync('iframe-shortcut-keydown', iframeShortcut);
      window.removeEventListener('keydown', shortcut, true);
    };
  });
  return (
    <Popup
      key={popupKey}
      width={frame.w}
      height={frame.h}
      position={{ dir: anchor.dir, point: { x: frame.x, y: frame.y } }}
      safeAreaInsets={cellInsets}
      trianglePosition={!box && canAnchor(trianglePosition) ? trianglePosition : undefined}
      className='dictionary-popup select-text'
      onDismiss={onDismiss}
    >
      {/* `overflow-hidden rounded-[inherit]` clips the body's section backgrounds /
          borders to the Popup's rounded shape. */}
      <div
        ref={contentRef}
        className='flex h-full min-h-0 flex-col overflow-hidden rounded-[inherit] pt-1 motion-safe:starting:opacity-0 motion-safe:transition-opacity motion-safe:duration-[160ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'
      >
        <DictionaryResultsHeader
          headerClassName='max-h-[55%] shrink-0 overflow-y-auto'
          dragHandleProps={moveProps}
          currentWord={state.currentWord}
          canGoBack={state.canGoBack}
          goBack={state.goBack}
          onManage={onManage}
          onPin={onPin && handlePin}
          onSpeak={state.speakWord}
          speaking={state.isSpeaking}
          vocabularyLang={state.vocabularyLang}
          manualVocabularyOccurrence={state.manualVocabularyOccurrence}
        />
        {/* pb-8 ends the body's scrollbar above the resize grip and its hit
            area, which would otherwise cover its down arrow. */}
        <div className='min-h-0 flex-1 pb-8'>
          <DictionaryResultsBody {...state} />
        </div>
      </div>
      <PopupResizeGrip {...gripProps} data-dictionary-popup-resize />
    </Popup>
  );
};

export default DictionaryPopup;
