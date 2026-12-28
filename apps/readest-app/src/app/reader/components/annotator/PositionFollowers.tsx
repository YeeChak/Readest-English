import { memo, useEffect } from 'react';
import { useReaderStore } from '@/store/readerStore';
import { useBookProgress } from '@/store/readerProgressStore';
import type { FoliateView } from '@/types/view';
import { usePageboundSync } from '../../hooks/usePageboundSync';
import { useXRayAutoUpdate } from '../../hooks/useXRayAutoUpdate';
import { useXRayNames } from '../../hooks/useXRayNames';
import { type AnnotationIndex, selectLocationAnnotations } from '../../utils/annotationIndex';
import { expandAllRenderedSections } from '../../utils/globalAnnotations';
import { restoreAnnotationOverlay } from '../../utils/annotatorUtil';

// Disabled books have no X-Ray subscriptions, even while paging.
function XRayFollowers({
  bookKey,
  view,
  location,
  contentEpoch,
}: {
  bookKey: string;
  view: FoliateView | null | undefined;
  location: string | undefined;
  contentEpoch: number;
}) {
  useXRayAutoUpdate(bookKey, location);
  useXRayNames(bookKey, view, location, contentEpoch);
  return null;
}

// A page turn writes the book's progress and location. Keep position updates separate from the popup state.
const PositionFollowers = memo(function PositionFollowers({
  bookKey,
  annotationIndex,
  contentEpoch,
  xrayEnabled,
}: {
  bookKey: string;
  annotationIndex: AnnotationIndex;
  contentEpoch: number;
  xrayEnabled: boolean;
}) {
  const getView = useReaderStore((s) => s.getView);
  const progress = useBookProgress(bookKey);
  usePageboundSync(bookKey, progress?.location);

  useEffect(() => {
    if (!progress) return;
    const { location } = progress;
    const view = getView(bookKey);
    if (!view) return;
    // Single pass over the *current chapter's* candidates: classify each
    // one into the in-page annotations / notes lists. Using the bucket
    // keeps this fast even when the user has thousands of highlights
    // elsewhere in the book.
    const { annotations, notes } = selectLocationAnnotations(annotationIndex, location);

    for (const annotation of annotations)
      void restoreAnnotationOverlay(view, annotation, 'highlight');
    for (const note of notes) void restoreAnnotationOverlay(view, note, 'note');
    try {
      // Fan-out for any annotation flagged `global`. Semantics is
      // book-wide, so we don't filter by `location` here: every note
      // with `global=true` gets expanded across every section that
      // happens to be rendered right now. Sections rendered later are
      // covered by `onCreateOverlay`. Using the pre-built `globals`
      // array avoids re-walking booknotes per page turn.
      expandAllRenderedSections(view, annotationIndex.globals);
    } catch (e) {
      console.warn(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress, annotationIndex, contentEpoch]);

  return xrayEnabled ? (
    <XRayFollowers
      bookKey={bookKey}
      view={getView(bookKey)}
      location={progress?.location}
      contentEpoch={contentEpoch}
    />
  ) : null;
});

export default PositionFollowers;
