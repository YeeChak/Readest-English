'use client';

import React from 'react';

import Dialog from '@/components/Dialog';
import { useThemeStore } from '@/store/themeStore';
import {
  useDictionaryResults,
  DictionaryResultsHeader,
  DictionaryResultsBody,
  lookupToPin,
  type UseDictionaryResultsArgs,
  type VocabularyCapture,
} from './DictionaryResultsView';
import type { DictionarySelectionContext } from '@/services/dictionaries/types';

interface DictionarySheetProps {
  word: string;
  lang?: string;
  selection?: DictionarySelectionContext;
  /** Save this lookup to the vocabulary builder and show the Learning / Mastered chips. */
  capture?: VocabularyCapture;
  /** Ask the AI context dictionary alone (the Context Dictionary tool, #7497). */
  contextOnly?: boolean;
  /** Ask the X-Ray alone (the X-Ray tool). */
  xrayOnly?: boolean;
  onDismiss: () => void;
  onManage?: () => void;
  /** Move the lookup into the Notebook's Dictionary tab; omit to hide the pin. */
  onPin?: (lookup: UseDictionaryResultsArgs) => void;
}

const DictionarySheet: React.FC<DictionarySheetProps> = ({
  word,
  lang,
  selection,
  capture,
  contextOnly,
  xrayOnly,
  onDismiss,
  onManage,
  onPin,
}) => {
  const state = useDictionaryResults({ word, lang, selection, capture, contextOnly, xrayOnly });
  const bottomInset = useThemeStore((s) => s.safeAreaInsets?.bottom ?? 0);
  const handlePin = () =>
    onPin?.(lookupToPin({ word, lang, selection, capture, contextOnly, xrayOnly }, state));
  return (
    <Dialog
      isOpen
      snapHeight={0.75}
      boxClassName='motion-safe:transition-[height,transform] motion-safe:duration-[160ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none!'
      dismissible
      header={
        <DictionaryResultsHeader
          // The -mt-4 compensates for Dialog's drag handle, which is `sm:hidden`
          // (shown only below sm). Mirror that breakpoint so on sm+ (no handle)
          // the header isn't pulled up into the top edge.
          // Leave space for definitions in a short landscape sheet even when
          // the mastery buttons wrap and the learning hint is open.
          key={state.currentWord}
          headerClassName='-mt-4 max-h-[40dvh] min-w-0 overflow-y-auto overscroll-contain sm:mt-0'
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
      }
      // The sheet renders inside the `select-none` reader page; let its
      // definitions be selected and copied, as in DictionaryPopup (#7731).
      contentClassName='min-h-0 px-0! mt-0! select-text [overflow-wrap:anywhere] motion-safe:starting:opacity-0 motion-safe:transition-[height,opacity] motion-safe:duration-[160ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
      onClose={onDismiss}
    >
      <div className='h-full min-h-0' style={{ paddingBottom: bottomInset }}>
        <DictionaryResultsBody {...state} />
      </div>
    </Dialog>
  );
};

export default DictionarySheet;
