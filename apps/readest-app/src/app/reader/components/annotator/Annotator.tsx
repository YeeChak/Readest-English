import { installReadingGestures } from '../../utils/stylusSelection';
import { clearTapLookupHighlight, highlightTapLookupRange } from '../../utils/tapLookupHighlight';
import { isFeatureEnabled, useFeatureEnabled } from '@/services/features/registry';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { RiDeleteBinLine } from 'react-icons/ri';

import * as CFI from 'foliate-js/epubcfi.js';
import { useEnv } from '@/context/EnvContext';
import { BookNote, HighlightColor, HighlightStyle } from '@/types/book';
import type { FoliateView } from '@/types/view';
import { NativeTouchEventType } from '@/types/system';
import { getLocale, uniqueId } from '@/utils/misc';
import { useThemeStore } from '@/store/themeStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { getBookProgress } from '@/store/readerProgressStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useReaderStore } from '@/store/readerStore';
import { useNotebookStore } from '@/store/notebookStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useDictionaryDockStore } from '@/store/dictionaryDockStore';
import { saveSysSettings } from '@/helpers/settings';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { isSystemDictionaryEnabled } from '@/services/dictionaries/registry';
import { BUILTIN_PROVIDER_IDS } from '@/services/dictionaries/types';
import {
  invokeSystemDictionary,
  isSystemDictionarySupported,
} from '@/services/dictionaries/systemDictionary';
import { buildSelectionContext } from '@/services/dictionaries/contextDictionary';
import { isAIAvailable } from '@/services/dictionaries/providers/contextProvider';
import type { DictionarySelectionContext } from '@/services/dictionaries/types';
import { resolveTargetLang } from '@/services/translators/utils';
import { isXRayAvailable, setXRayLookup, useXRayStore } from '@/services/xray/xrayService';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useDeviceControlStore } from '@/store/deviceStore';
import { useFoliateEvents } from '../../hooks/useFoliateEvents';
import { useRendererInputListeners } from '../../hooks/useRendererInputListeners';
import { useReadwiseSync } from '../../hooks/useReadwiseSync';
import { useNotionSync } from '../../hooks/useNotionSync';
import { useObsidianSync } from '../../hooks/useObsidianSync';
import { useTextSelector } from '../../hooks/useTextSelector';
import { useSaveBooknoteNoteText } from '../../hooks/useSaveBooknoteNoteText';
import { placeToolbar, Point, Position, Rect, TextSelection } from '@/utils/sel';
import {
  getPopupPosition,
  getLookupSideAnchor,
  getPosition,
  getSelectionRects,
  hasRoomFor,
  getRangeRectInWebview,
  getRangeTextStyleInWebview,
  getTextFromRange,
  getRenderedTextFromRange,
} from '@/utils/sel';
import { getPopupBounds, offsetPosition } from '@/utils/insets';
import { getTTSMiniPlayerClearance } from '../../utils/ttsMiniPlayerPosition';
import { eventDispatcher } from '@/utils/event';
import { throttle } from '@/utils/throttle';
import {
  beginGesture,
  createDeferredActionState,
  flushDeferredAction,
  isLongPressHold,
  runOrDeferAction,
} from '../../utils/deferredAction';
import { Insets } from '@/types/misc';
import { isSingleLookupTerm } from '@/utils/word';
import { writeTextToClipboard } from '@/utils/clipboard';
import { formatCitation, getPublishedYear, getTocPathLabels } from '@/utils/citation';
import { AnnotationLinkType, buildAnnotationUrl } from '@/utils/deeplink';
import { DEFAULT_NOTE_EXPORT_CONFIG } from '@/services/constants';
import { canShareText, shareSelectedText } from '@/utils/share';
import {
  getToolbarToolTypes,
  readingToolbarItems,
  getToolbarGroupStarts,
  getToolbarGrid,
  shouldShowHighlightOptions,
} from '@/utils/annotationToolbar';
import { AnnotationToolType } from '@/types/annotator';
import { TransformContext } from '@/services/transformers/types';
import { transformContent } from '@/services/transformService';
import {
  buildTTSSentenceHighlight,
  drawAnnotationOverlay,
  mergeRestyledAnnotation,
  removeBookNoteOverlays,
  removeEmptyAnnotationPlaceholder,
  resolveAnnotationClick,
  restoreAnnotationOverlay,
} from '../../utils/annotatorUtil';
import { buildAnnotationIndex, createAnnotationSectionMatcher } from '../../utils/annotationIndex';
import PositionFollowers from './PositionFollowers';
import { findContentAtPoint } from '../../utils/crossDocSelection';
import { glossWordRange } from '../../utils/wordlensRuby';
import {
  expandAllRenderedSections,
  expandAfterOverlayAttached,
  removeGlobalAnnotationOverlays,
} from '../../utils/globalAnnotations';
import { annotationToolButtons } from './AnnotationTools';
import AnnotationRangeEditor from './AnnotationRangeEditor';
import PageTurnHint from './PageTurnHint';
import SelectionRangeEditor from './SelectionRangeEditor';
import AnnotationPopup from './AnnotationPopup';
import DictionaryPopup from './DictionaryPopup';
import type { UseDictionaryResultsArgs, VocabularyCapture } from './DictionaryResultsView';
import { vocabularyLang } from '@/services/vocabulary/entry';
import { sentenceAt } from '@/services/vocabulary/sentence';
import DictionarySheet from './DictionarySheet';
import NoteEditorSheet from './NoteEditorSheet';
import TranslatorPopup from './TranslatorPopup';
import useShortcuts from '@/hooks/useShortcuts';
import AnnotationFileActions from './AnnotationFileActions';
import { nextBooknoteStamp } from '@/utils/booknoteStamp';

// The toolbar and its lookup surfaces are mutually exclusive. Capture the
// dictionary layout on open so the keyboard cannot swap a sheet for a popup.
type SelectionPopup =
  | { kind: 'toolbar' }
  | { kind: 'dictionary'; mode: 'all' | 'context' | 'xray'; inSheet: boolean }
  | { kind: 'translator'; tab: 'translate' | 'syntax' };

const ZERO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

const isSameRange = (a: Range, b: Range) =>
  a.startContainer === b.startContainer &&
  a.startOffset === b.startOffset &&
  a.endContainer === b.endContainer &&
  a.endOffset === b.endOffset;

// Below `sm` (or short landscape) the note editor and the dictionary are bottom
// sheets rather than popups pinned to the selection: an anchored editor would
// sit under the on-screen keyboard, and the popup gets cramped. Matches the
// `isMobile` heuristic used by `Dialog`.
const isSheetViewport = () => window.innerWidth < 640 || window.innerHeight < 640;

const Annotator: React.FC<{ bookKey: string; contentInsets: Insets; gridInsets?: Insets }> = ({
  bookKey,
  contentInsets,
  gridInsets = ZERO_INSETS,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings, setSettingsDialogBookKey, setSettingsDialogOpen, setActiveSettingsItemId } =
    useSettingsStore();
  const { isDarkMode } = useThemeStore();
  // Per-field selectors — see store/readerProgressStore.ts header for the
  // "destructure-subscribes-the-whole-store" rationale.
  const getConfig = useBookDataStore((s) => s.getConfig);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const updateBooknotes = useBookDataStore((s) => s.updateBooknotes);
  const getView = useReaderStore((s) => s.getView);
  const getViewsById = useReaderStore((s) => s.getViewsById);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  const { setNotebookVisible, setNotebookActiveTab } = useNotebookStore();
  const { isSideBarVisible } = useSidebarStore();
  const { listenToNativeTouchEvents } = useDeviceControlStore();
  const { loadCustomDictionaries, settings: dictionarySettings } = useCustomDictionaryStore();

  const saveBooknoteNoteText = useSaveBooknoteNoteText(bookKey);

  useReadwiseSync(bookKey);
  useNotionSync(bookKey);
  useObsidianSync(bookKey);

  useEffect(() => {
    void loadCustomDictionaries(envConfig).catch((error) => {
      console.warn('Failed to load custom dictionaries:', error);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The annotation index follows edits even when all exporters are disabled.
  const savedNotes = useBookDataStore((s) => s.getConfig(bookKey)?.booknotes);
  const bookData = getBookData(bookKey)!;
  const view = getView(bookKey);
  const viewSettings = getViewSettings(bookKey)!;
  const ttsEnabled = useReaderStore((s) => !!s.viewStates?.[bookKey]?.ttsEnabled);
  // While Read Aloud runs, the popups stay above the band the minimal player
  // keeps clear, as the page text does: drawn over the player, they took the
  // taps meant for its Pause button (#8829).
  // Read on every render: the settings writer changes viewSettings in place.
  const miniPlayerClearance = ttsEnabled
    ? getTTSMiniPlayerClearance(viewSettings, gridInsets.bottom * 0.33)
    : 0;
  const popupInsets = useMemo(
    () =>
      miniPlayerClearance > gridInsets.bottom
        ? { ...gridInsets, bottom: miniPlayerClearance }
        : gridInsets,
    [gridInsets, miniPlayerClearance],
  );
  const primaryLang = bookData.book?.primaryLanguage || 'en';

  const containerRef = React.useRef<HTMLDivElement>(null);

  const [selection, setSelectionState] = useState<TextSelection | null>(null);
  // Counts the selections and tapped highlights shown, so a popup dismiss that
  // its throttle held back can tell a popup opened after it was asked for.
  const selectionShownRef = useRef(0);
  const setSelection = useCallback<React.Dispatch<React.SetStateAction<TextSelection | null>>>(
    (value) => {
      if (value && typeof value !== 'function') selectionShownRef.current++;
      setSelectionState(value);
    },
    [],
  );
  const [contentEpoch, setContentEpoch] = useState(0);
  const [popup, setPopup] = useState<SelectionPopup | null>(null);
  const showAnnotPopup = popup?.kind === 'toolbar';
  const showDictionaryPopup = popup?.kind === 'dictionary';
  const showTranslatorPopup = popup?.kind === 'translator';
  const closeToolbar = () => setPopup((current) => (current?.kind === 'toolbar' ? null : current));
  const xrayEnabled = useFeatureEnabled('xray');
  const [trianglePosition, setTrianglePosition] = useState<Position>();
  const [lookupAnchor, setLookupAnchor] = useState<Position>();
  const [annotPopupPosition, setAnnotPopupPosition] = useState<Position>();
  // The side of the tapped word the footnote popup took, when one is open: a
  // tap on a highlighted link opens both it and this toolbar (#6390).
  const [footnotePopupDir, setFootnotePopupDir] = useState<Position['dir'] | null>(null);
  const [dictPopupPosition, setDictPopupPosition] = useState<Position>();
  const [translatorPopupPosition, setTranslatorPopupPosition] = useState<Position>();
  const [highlightOptionsVisible, setHighlightOptionsVisible] = useState(false);
  const [showAnnotationNotes, setShowAnnotationNotes] = useState(false);
  // The note the Annotate action is currently collecting, plus the highlights
  // it created on the way (#4791: those only live as long as this editor).
  // `inSheet` is decided when the editor opens: the keyboard its textarea
  // raises shortens the window, and re-deciding then swapped the popup for the
  // sheet, which dropped the keyboard and swapped back, over and over (#7570).
  const [noteEditorTarget, setNoteEditorTarget] = useState<{
    annotationId: string;
    placeholderIds: string[];
    inSheet: boolean;
  } | null>(null);
  const [annotationNotes, setAnnotationNotes] = useState<BookNote[]>([]);
  const [editingAnnotation, setEditingAnnotation] = useState<BookNote | null>(null);
  const [externalDragPoint, setExternalDragPoint] = useState<Point | null>(null);
  const [selectedStyle, setSelectedStyle] = useState<HighlightStyle>(
    settings.globalReadSettings.highlightStyle,
  );
  const [selectedColor, setSelectedColor] = useState<HighlightColor>(
    settings.globalReadSettings.highlightStyles[selectedStyle],
  );
  const androidTouchEndRef = useRef(false);
  // Whether a finger is down, from the iOS native touch observer.
  const iosTouchActiveRef = useRef(false);
  // Holds a quick action that fired while the user is still touching the screen
  // (Android long-press selects text via selectionchange before touchend). The
  // pending action runs on touchend so popups don't open under an active touch.
  const deferredQuickActionRef = useRef(createDeferredActionState());
  // Timestamp of the latest touch pointerdown (0 for mouse). Used to require a
  // long-press hold before the instant quick action fires, so a tap-to-deselect
  // can't re-open the dictionary off a racy lingering selectionchange (iOS).
  const pointerDownTimeRef = useRef(0);
  // Set while an instant-quick-action dictionary lookup is up, because that
  // path consumes the selection as it opens (see handleQuickAction). Dismissing
  // the lookup hands the selection back (#6213).
  const instantLookupDeselectedRef = useRef(false);
  // Set when a Word Lens gloss tap synthesizes a selection so the
  // selection-change effect opens the dictionary popup instead of the
  // annotation toolbar. Cleared as soon as it's consumed.
  const pendingWordLensDictRef = useRef(false);
  // Set by a tap on a name the X-Ray underlines (#8015).
  const pendingXRayNameRef = useRef(false);

  // The lookup surfaces read the selection they were opened on, but it can be
  // cleared without the dismiss that closes them: the instant highlight quick
  // action clears it on a tap (#6419). Close them in the same render, before
  // they can render without text.
  if (!selection && (showDictionaryPopup || showTranslatorPopup)) {
    setPopup(null);
  }

  const showingPopup = popup !== null;

  const popupPadding = useResponsiveSize(10);
  const lowerHandleGap = useResponsiveSize(16);
  const trianglePadding = popupPadding * 2 + 6;
  const maxWidth = window.innerWidth - 2 * popupPadding;
  // While the Read Aloud band is kept clear, a popup gets only the room above
  // it in the book cell: sized to the window, a tall one was pushed past the
  // cell's top edge (a phone in landscape, the lower of two stacked books).
  const bandCell =
    miniPlayerClearance > gridInsets.bottom
      ? document.querySelector(`#gridcell-${bookKey}`)?.getBoundingClientRect()
      : undefined;
  const maxHeight =
    (bandCell ? bandCell.height - gridInsets.top - miniPlayerClearance : window.innerHeight) -
    2 * popupPadding;
  const dictPopupWidth = Math.min(480, maxWidth);
  // Tall enough to fit a header + 2-3 expanded cards comfortably. The popup
  // shows all enabled providers stacked (no tabs) so it needs more vertical
  // room than the legacy single-tab layout.
  const dictPopupHeight = Math.min(window.innerWidth >= 768 ? 460 : 360, maxHeight);
  const transPopupWidth = Math.min(480, maxWidth);
  const transPopupHeight = Math.min(265, maxHeight);
  // The translator popup grows with their content from where
  // they are placed, down to the room Popup measures from the triangle to the
  // window's bottom, so they kept growing over the player (#8844). End that
  // room at the band; the points are in cell coordinates, so the inset also
  // takes away the window outside the cell.
  const growingPopupInsets = bandCell
    ? {
        top: 0,
        right: 0,
        bottom: window.innerHeight - bandCell.height + miniPlayerClearance,
        left: 0,
      }
    : undefined;
  const canShare = canShareText(appService);
  // For the ✓ (global) toggle in HighlightOptions: figure out whether
  // the booknote anchored at the current selection is currently global,
  // and whether the toggle should be shown at all (only meaningful for
  // re-flowable formats with a non-empty selection text).
  const currentAnnotation = selection?.cfi
    ? savedNotes?.find(
        (a) => a.type === 'annotation' && a.style && !a.deletedAt && a.cfi === selection.cfi,
      )
    : undefined;
  const globalToggleAvailable =
    !bookData.isFixedLayout &&
    !!selection?.annotated &&
    !!currentAnnotation &&
    !!selection?.text &&
    selection.text.trim().length > 0;
  const globalToggleActive = !!currentAnnotation?.global;
  const annotPopupMaxWidth = Math.min(useResponsiveSize(300), maxWidth);
  const annotPopupToolSize = useResponsiveSize(44);
  const annotPopupSeparatorSize = useResponsiveSize(12);
  const toolbarItems = readingToolbarItems(
    viewSettings.annotationToolbarItems,
    selection?.text?.trim() ?? '',
    !!selection?.text &&
      !!dictionarySettings?.providerEnabled?.[BUILTIN_PROVIDER_IDS.context] &&
      isAIAvailable(),
  );
  const toolbarToolTypes = getToolbarToolTypes(
    toolbarItems,
    canShare,
    isSystemDictionarySupported(),
  );
  const toolbarGroupStarts = getToolbarGroupStarts(
    toolbarItems,
    canShare,
    isSystemDictionarySupported(),
  );
  const highlightOptionsGap = toolbarToolTypes.length <= 4 ? 4 : 8;
  // Three 30px styles, a four- or five-color pill (100px or 122px), and three gaps;
  // the global toggle adds a 30px button and a gap. Keep in sync with HighlightOptions.
  const colorStripMinWidth = toolbarToolTypes.length <= 4 ? 100 : 122;
  const highlightOptionsMinWidth = useResponsiveSize(
    90 +
      colorStripMinWidth +
      3 * highlightOptionsGap +
      (globalToggleAvailable ? 30 + highlightOptionsGap : 0),
  );
  const highlightOptionsAvailable = shouldShowHighlightOptions(toolbarToolTypes, selection ?? null);
  const showsNotes = annotationNotes.length > 0 || !!noteEditorTarget;
  // The tools that don't fit wrap onto more rows (#8013).
  const toolbarGrid = showsNotes
    ? { rows: 1, columns: 0 }
    : getToolbarGrid(toolbarToolTypes.length, annotPopupMaxWidth);
  // One row gives each separator a slot of its own; wrapped rows draw it on
  // the grid line between two tools.
  const toolbarSeparatorsWidth =
    toolbarGrid.rows > 1 ? 0 : toolbarGroupStarts.size * annotPopupSeparatorSize;
  const annotPopupWidth = showsNotes
    ? annotPopupMaxWidth
    : Math.min(
        Math.max(
          Math.max(toolbarGrid.columns, 1) * annotPopupToolSize + toolbarSeparatorsWidth,
          highlightOptionsAvailable ? highlightOptionsMinWidth : 0,
        ),
        annotPopupMaxWidth,
      );
  const annotPopupHeight = useResponsiveSize(44) * toolbarGrid.rows;
  // The style/color strip that rides on the toolbar's far side, with its gap.
  const highlightOptionsBlock = useResponsiveSize(28 + 16);
  // Set while the toolbar shares its side with the footnote popup because the
  // other side has no room for it; the popup then opens beyond it (#6390).
  const [toolbarBlock, setToolbarBlock] = useState<{ dir: Position['dir']; size: number } | null>(
    null,
  );

  // Keep the next line readable when the full toolbar (including colors)
  // fits above the passage. Larger lookups still get the roomier side.
  const getAnchors = (sel: TextSelection, lines: Rect[], rect: Rect, visibleOnly: boolean) => {
    const size = annotPopupHeight + (highlightOptionsAvailable ? highlightOptionsBlock : 0);
    const place = (avoid: Position['dir'] | null) =>
      getPosition(lines, rect, trianglePadding, viewSettings.vertical, avoid, visibleOnly);
    const { position, shared } = placeToolbar(
      place,
      sel.popup ? null : footnotePopupDir,
      rect,
      size,
      popupPadding,
    );
    setToolbarBlock(shared ? { dir: position.dir, size } : null);
    if (footnotePopupDir || showsNotes || sel.rect || viewSettings.vertical || !position.point.x) {
      return { toolbar: position, lookup: position };
    }
    const above = position.dir === 'up' ? position : place('down');
    // Leave the grabber accessible without pushing the far edge past the safe area.
    let toolbar = position;
    if (above.dir === 'up' && hasRoomFor(above, rect, size + 8, popupPadding)) {
      toolbar = { ...above, point: { ...above.point, y: above.point.y - 8 } };
    } else if (
      position.dir === 'down' &&
      (appService?.isAndroidApp || sel.handlesSuppressed) &&
      hasRoomFor(position, rect, size + lowerHandleGap + 6, popupPadding)
    ) {
      // Both Android grabbers hang below a word. Keep them clear of the
      // first row of actions when a selection starts near the page top.
      toolbar = { ...position, point: { ...position.point, y: position.point.y + lowerHandleGap } };
    }
    return { toolbar, lookup: position };
  };

  // The keyboard a popup's text field raises can shorten the window, and the
  // popup stays a popup (#7570): place it again against the new size. A pinned
  // panel resizes the book cell without resizing the window.
  const [resizes, setResizes] = useState(0);
  const measuredCell = useRef<DOMRect | null>(null);
  useEffect(() => {
    if (!showingPopup) return;
    const onResize = () => setResizes((count) => count + 1);
    window.addEventListener('resize', onResize);
    const cell = document.querySelector(`#gridcell-${bookKey}`);
    let frame = 0;
    // A frame later, once a footnote popup holding the selection has moved to
    // fit the cell too.
    const observer =
      cell && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(([entry]) => {
            cancelAnimationFrame(frame);
            // The first observer delivery and a window resize often describe
            // the exact box just used to place this popup.
            const size = entry?.borderBoxSize?.[0];
            const previous = measuredCell.current;
            if (
              size &&
              previous &&
              size.inlineSize === previous.width &&
              size.blockSize === previous.height
            )
              return;
            frame = requestAnimationFrame(onResize);
          })
        : null;
    if (cell) observer?.observe(cell);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [bookKey, showingPopup]);

  const placeLookups = (
    sel: TextSelection,
    lines: Rect[],
    rect: Rect,
    origin: Point,
    fallback: Position,
  ) => {
    const width = Math.max(dictPopupWidth, transPopupWidth);
    const columns = view?.renderer?.columnCount ?? 1;
    const side =
      !footnotePopupDir &&
      !sel.rect &&
      !sel.segments?.length &&
      !viewSettings.vertical &&
      getLookupSideAnchor(lines, rect, width, popupPadding, columns, fallback);
    const anchor = side || fallback;
    const place = (w: number, h: number) =>
      offsetPosition(getPopupPosition(anchor, rect, w, h, popupPadding), origin);
    setLookupAnchor(offsetPosition(anchor, origin));
    setDictPopupPosition(place(dictPopupWidth, dictPopupHeight));
    setTranslatorPopupPosition(place(transPopupWidth, transPopupHeight));
  };

  // Reposition popups on scroll without dismissing them
  const repositionPopups = useCallback(
    (looseToolbar: boolean) => {
      if (!selection || !selection.text) return;
      const gridFrame = document.querySelector(`#gridcell-${bookKey}`);
      if (!gridFrame) return;
      // Clamp to the safe region, not the physical cell (the Dynamic Island, a
      // cutout or iPhone Duo's status strip can otherwise sit under a popup,
      // #6307, #7389). The points come back relative to that region; they are
      // shifted to cell coordinates below.
      const bounds = gridFrame.getBoundingClientRect();
      measuredCell.current = bounds;
      const { rect, origin } = getPopupBounds(bounds, popupInsets);
      // Hide only the loose selection toolbar. Keep the range so it can show
      // again when rotating back, and leave editors and lookups mounted.
      const visibleOnly =
        looseToolbar &&
        !noteEditorTarget &&
        !editingAnnotation &&
        !footnotePopupDir &&
        !viewSettings.scrolled &&
        !bookData.isFixedLayout &&
        !selection.rect;
      const lines = getSelectionRects(selection);
      const { toolbar: triangPos, lookup } = getAnchors(selection, lines, rect, visibleOnly);
      if (triangPos.point.x === 0 || triangPos.point.y === 0) {
        if (visibleOnly) setAnnotPopupPosition(undefined);
        return;
      }
      // Include the strip below the tools when clamping away from the TTS player.
      const block =
        annotPopupHeight +
        (highlightOptionsAvailable && triangPos.dir === 'down' ? highlightOptionsBlock : 0);
      const annotPopupPos = getPopupPosition(
        triangPos,
        rect,
        viewSettings.vertical ? annotPopupHeight : annotPopupWidth,
        viewSettings.vertical ? annotPopupWidth : block,
        popupPadding,
      );
      setAnnotPopupPosition(offsetPosition(annotPopupPos, origin));
      placeLookups(selection, lines, rect, origin, lookup);
      setTrianglePosition(offsetPosition(triangPos, origin));
      return true;
      // Re-clamp when the cell's insets change.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [
      selection,
      bookKey,
      popupInsets,
      viewSettings.vertical,
      annotPopupWidth,
      annotPopupHeight,
      footnotePopupDir,
      showsNotes,
      highlightOptionsAvailable,
      highlightOptionsBlock,
      popupPadding,
      lowerHandleGap,
      appService?.isAndroidApp,
      dictPopupWidth,
      dictPopupHeight,
      transPopupWidth,
      transPopupHeight,
      noteEditorTarget,
      editingAnnotation,
      viewSettings.scrolled,
      bookData.isFixedLayout,
      resizes,
    ],
  );

  useEffect(() => {
    const onFootnotePopupAnchor = (event: CustomEvent) => {
      const { key, dir } = event.detail as { key: string; dir: Position['dir'] | null };
      if (key === bookKey) setFootnotePopupDir(dir);
    };
    eventDispatcher.on('footnote-popup-anchor', onFootnotePopupAnchor);
    return () => eventDispatcher.off('footnote-popup-anchor', onFootnotePopupAnchor);
  }, [bookKey]);

  useEffect(() => {
    eventDispatcher.dispatch('annotation-toolbar-block', {
      key: bookKey,
      block: showAnnotPopup ? toolbarBlock : null,
    });
  }, [bookKey, showAnnotPopup, toolbarBlock]);

  useEffect(() => {
    const highlightStyle = settings.globalReadSettings.highlightStyle;
    setSelectedStyle(highlightStyle);
    setSelectedColor(settings.globalReadSettings.highlightStyles[highlightStyle]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.globalReadSettings.highlightStyle]);

  const transformCtx: TransformContext = useMemo(
    () => ({
      bookKey,
      viewSettings: getViewSettings(bookKey)!,
      userLocale: getLocale(),
      content: '',
      isFixedLayout: bookData.isFixedLayout,
      transformers: ['punctuation'],
      reversePunctuationTransform: true,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // The passage around the looked-up text, for the AI context dictionary (#5544).
  const getDictionarySelection = (): DictionarySelectionContext | undefined =>
    selection?.range
      ? {
          ...buildSelectionContext(selection.range),
          bookKey,
          bookTitle: bookData.book?.title,
          bookAuthor: bookData.book?.author,
          targetLang: resolveTargetLang(viewSettings.translateTargetLang, bookData.book),
        }
      : undefined;
  const dictionarySelection = useMemo(
    () => (showDictionaryPopup ? getDictionarySelection() : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showDictionaryPopup, selection],
  );
  // The lookup as the vocabulary builder saves it (#789), filed under the
  // same language Word Lens reads its marks from.
  const getDictionaryCapture = (): VocabularyCapture | undefined =>
    selection?.text
      ? {
          lang: vocabularyLang(bookData.book?.primaryLanguage),
          occurrence: {
            sentence: (selection.range && sentenceAt(selection.range)) || selection.text,
            bookHash: bookData.book?.hash,
            bookTitle: bookData.book?.title,
            bookAuthor: bookData.book?.author,
            cfi: selection.cfi,
            at: Date.now(),
          },
        }
      : undefined;
  const dictionaryCapture = useMemo(
    () => (showDictionaryPopup ? getDictionaryCapture() : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showDictionaryPopup, selection],
  );

  const preserveBlockBreaks = appService?.isAndroidApp && !bookData.isFixedLayout;
  const getAnnotationText = useCallback(
    async (range: Range) => {
      // An EPUB heading and its following paragraph may have no intervening
      // whitespace in the source. Keep their visual break in a drag selection.
      transformCtx['content'] =
        preserveBlockBreaks && range.startContainer !== range.endContainer
          ? getRenderedTextFromRange(range).trim()
          : getTextFromRange(range, ['rt', 'rp', 'rtc']);
      return await transformContent(transformCtx);
    },
    [primaryLang, transformCtx, preserveBlockBreaks],
  );

  const dismissForNewPress = useCallback(() => {
    instantLookupDeselectedRef.current = false;
    setSelection(null);
    setPopup(null);
    setShowAnnotationNotes(false);
    setAnnotationNotes([]);
    setEditingAnnotation(null);
    setNoteEditorTarget(null);
  }, []);

  // Scroll events are throttled, unlike a new press. A delayed dismiss
  // must only close the surface it was requested for.
  const dismissPopup = useMemo(
    () =>
      throttle((selectionShown: number) => {
        if (selectionShown === selectionShownRef.current) dismissForNewPress();
      }, 500),
    [dismissForNewPress],
  );
  const handleDismissPopup = useCallback(() => {
    clearTapLookupHighlight(bookKey);
    dismissPopup(selectionShownRef.current);
  }, [bookKey, dismissPopup]);

  useEffect(() => {
    const unsubscribe = useDictionaryDockStore.subscribe((state, previous) => {
      if (previous.isDocked && !state.isDocked) clearTapLookupHighlight(bookKey);
    });
    return () => {
      unsubscribe();
      clearTapLookupHighlight(bookKey);
    };
  }, [bookKey]);

  const {
    isTextSelected,
    isInstantAnnotating,
    handleScroll,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleTouchCancel,
    handleMouseDown,
    handlePointerDown,
    handlePointerMove,
    handleNativeTouchMove,
    setNativeTouchPoint,
    handlePointerCancel,
    handlePointerUp,
    handleDoubleClick,
    handleSelectionchange,
    handleSelectionHandleDrag,
    handleRendererRelocate,
    handleShowPopup,
    handleUpToPopup,
    handleContextmenu,
    dragSelectionTo,
    suppressNativeSelectionHandles,
    restoreSelectionRange,
    noteAutoTurnPoint,
    cancelAutoTurn,
    onAutoTurn,
    turnHint,
  } = useTextSelector(
    bookKey,
    contentInsets,
    setSelection,
    setEditingAnnotation,
    setExternalDragPoint,
    getAnnotationText,
    handleDismissPopup,
    dismissForNewPress,
  );

  const deselect = () => {
    view?.deselect();
    // A popup-window selection lives in its own document (the footnote popup
    // view's iframe or the host document), which view.deselect() can't reach.
    if (selection?.popup) {
      selection.range.startContainer.ownerDocument?.getSelection()?.removeAllRanges();
    }
    isTextSelected.current = false;
  };

  const handleDismissPopupAndSelection = () => {
    handleDismissPopup();
    deselect();
  };

  // Whether the currently shown selection came from the footnote popup, for
  // event handlers that only know the incoming event, not the selection state.
  // The note editor spends that selection (dropSelectionForOverlay), so the
  // cleared report it echoes back must not dismiss the editor (#6395).
  const selectionIsPopupRef = useRef(false);
  useEffect(() => {
    selectionIsPopupRef.current = !!selection?.popup && !noteEditorTarget;
  }, [selection, noteEditorTarget]);

  // Selections made outside the book's section documents arrive via this
  // event: the footnote popup renders its own foliate view (or a host-document
  // element for data-attribute footnotes), and paragraph mode renders a clone
  // of the focused paragraph in the host document (ParagraphOverlay, #6200), so
  // the per-section listeners attached in onLoad below never see them. A
  // detail without a range means the selection was cleared or the surface
  // closed.
  const footnoteSelectionEpochRef = useRef(0);
  const popupRestoredRangeRef = useRef<Range | null>(null);
  useEffect(() => {
    const onFootnoteSelection = async (event: CustomEvent) => {
      const detail = event.detail as {
        key: string;
        range?: Range;
        index?: number;
        cfi?: string;
        href?: string;
        annotated?: boolean;
        isNote?: boolean;
        rect?: TextSelection['rect'];
        getPopupCfi?: TextSelection['getPopupCfi'];
        quickAction?: boolean;
        /** A tap on a Word Lens hint in the popup: look the word up (#7691). */
        wordLens?: boolean;
        /** A tap on a name the X-Ray underlines in the popup: open its X-Ray (#8227). */
        xray?: boolean;
        /** The footnote popup itself closed, not just its selection (#7727). */
        closed?: boolean;
      };
      if (detail.key !== bookKey) return;
      // Every event for this book advances the epoch so a handler still
      // awaiting getAnnotationText below can detect it was superseded — a
      // cleared or newer selection must not be overwritten by stale state.
      const epoch = ++footnoteSelectionEpochRef.current;
      if (!detail.range) {
        // The instant dictionary clears the popup selection as it opens; that
        // report must not close the lookup. The popup closing does (#7727).
        if (selectionIsPopupRef.current && (detail.closed || !instantLookupDeselectedRef.current)) {
          handleDismissPopup();
        }
        return;
      }
      // The range the lookup dismiss handed back (keepSelectionAfterLookup) is
      // already the selection; reporting it again would rerun the lookup.
      const restored = popupRestoredRangeRef.current;
      popupRestoredRangeRef.current = null;
      if (restored && isSameRange(restored, detail.range)) return;
      // Nothing can select new text while the instant dictionary is up, so a
      // popup selection now is iOS re-confirming the one the lookup dropped;
      // drop it again so its handles don't sit on the lookup.
      if (instantLookupDeselectedRef.current) {
        detail.range.startContainer.ownerDocument?.getSelection()?.removeAllRanges();
        return;
      }
      if (detail.wordLens) highlightTapLookupRange(detail.range, bookKey);
      else clearTapLookupHighlight(bookKey);
      // A click on an overlay drawn in the popup: a highlight opens the
      // toolbar in its annotated state (Delete Highlight + style options) with
      // its range handles (#6390), a note bubble opens the note view — like
      // the same clicks in the main view.
      if (detail.annotated && detail.cfi) {
        const { booknotes = [] } = getConfig(bookKey)!;
        const annotation = booknotes.find(
          (b) =>
            b.type === 'annotation' &&
            !b.deletedAt &&
            b.cfi === detail.cfi &&
            (detail.isNote ? b.note : b.style),
        );
        if (annotation) {
          const text = annotation.text || (await getAnnotationText(detail.range));
          if (epoch !== footnoteSelectionEpochRef.current) return;
          if (detail.isNote) {
            setShowAnnotationNotes(true);
            setHighlightOptionsVisible(false);
          } else {
            if (annotation.style && annotation.color) {
              setSelectedStyle(annotation.style);
              setSelectedColor(annotation.color);
            }
            setShowAnnotationNotes(false);
            setAnnotationNotes([]);
          }
          setEditingAnnotation(!detail.isNote && annotation.style ? annotation : null);
          setSelection({
            key: bookKey,
            text,
            range: detail.range,
            index: detail.index ?? -1,
            cfi: detail.cfi,
            href: detail.href,
            rect: detail.isNote ? detail.rect : undefined,
            page: annotation.page ?? getBookProgress(bookKey)?.page ?? 0,
            annotated: true,
            popup: true,
            getPopupCfi: detail.getPopupCfi,
          });
          return;
        }
      }
      const text = await getAnnotationText(detail.range);
      if (epoch !== footnoteSelectionEpochRef.current) return;
      // A settled footnote-popup selection runs the quick action like one made
      // in the book (#6804). Read-aloud is off for popup selections, so it
      // keeps the toolbar.
      const quickAction = getViewSettings(bookKey)?.annotationQuickAction;
      if (detail.quickAction && quickAction !== 'tts') {
        isTextSelected.current = true;
      }
      if (detail.wordLens) pendingWordLensDictRef.current = true;
      if (detail.xray) pendingXRayNameRef.current = true;
      setSelection({
        key: bookKey,
        text,
        range: detail.range,
        index: detail.index ?? -1,
        cfi: detail.cfi,
        href: detail.href,
        page: getBookProgress(bookKey)?.page ?? 0,
        popup: true,
        getPopupCfi: detail.getPopupCfi,
      });
    };
    // A gesture in the popup re-arms the quick action like a pointerdown in
    // the book (see onLoad); Android re-arms from the native touchstart.
    const onFootnotePointerdown = (event: CustomEvent) => {
      const detail = event.detail as { key: string; pointerType?: string };
      if (detail.key !== bookKey) return;
      clearTapLookupHighlight(bookKey);
      if (appService?.isAndroidApp) return;
      // A new press is the reader's next gesture, not iOS re-confirming the
      // selection the instant dictionary dropped: on desktop the rest of the
      // popup stays clickable under the lookup, and a word selected or a click
      // on empty space there must look it up or close the lookup (#6869).
      instantLookupDeselectedRef.current = false;
      beginGesture(deferredQuickActionRef.current);
      pointerDownTimeRef.current = detail.pointerType === 'mouse' ? 0 : Date.now();
    };
    eventDispatcher.on('footnote-selection', onFootnoteSelection);
    eventDispatcher.on('footnote-pointerdown', onFootnotePointerdown);
    return () => {
      eventDispatcher.off('footnote-selection', onFootnoteSelection);
      eventDispatcher.off('footnote-pointerdown', onFootnotePointerdown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey]);

  const onLoad = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    const { doc, index } = detail;

    if (doc) installReadingGestures(doc, () => clearTapLookupHighlight(bookKey));
    const handleTouchmove = (ev: TouchEvent) => {
      // Available on iOS, on Android not fired
      // To make the popup not follow the selection while dragging
      closeToolbar();
      if (!isInstantAnnotating.current) {
        setEditingAnnotation(null);
      }
      handleTouchMove(ev);
    };

    // Attach generic selection listeners for all formats, including PDF.
    // For PDF we only guarantee Copy & Translate; highlight/annotate may be limited by CFI support.
    //
    // The renderer `scroll` listener and the Android `native-touch` bridge are
    // NOT attached here: onLoad fires for every (pre)loaded section, but those
    // listeners live on the renderer / global dispatcher, which outlive sections.
    // Attaching them per load leaked one set per chapter and degraded paragraph
    // mode over a long session. They are registered once per view via
    // useRendererInputListeners below. Popup repositioning on scroll is already
    // handled by the dedicated effect further down.
    //
    // Every listener below is a function of its own for this page. On Android
    // and Windows each page iframe runs its own Sentry, which caches its
    // listener wrapper on the function: a function shared by two pages would
    // run through the first page's wrapper, which goes dead once that page
    // unloads.
    const opts = { passive: false };
    detail.doc?.addEventListener('touchstart', () => handleTouchStart(), opts);
    detail.doc?.addEventListener('touchmove', handleTouchmove, opts);
    // A selectionchange deferred during the drag is processed (and the popup
    // shown once) when the gesture ends.
    detail.doc?.addEventListener('touchend', (ev: TouchEvent) => handleTouchEnd(ev), opts);
    if (!appService?.isIOSApp && !appService?.isAndroidApp) {
      detail.doc?.addEventListener('touchcancel', () => handleTouchCancel());
    }
    // Re-arm the instant quick action at the start of each gesture. Android does
    // this via the native-touch touchstart above; iOS/desktop have no such path,
    // and a single iOS long-press emits multiple selectionchange events for the
    // same word — without re-arming, the system-dictionary sheet stacked twice
    // (the action fired once per event instead of once per gesture).
    if (!appService?.isAndroidApp) {
      detail.doc?.addEventListener(
        'pointerdown',
        (ev: Event) => {
          beginGesture(deferredQuickActionRef.current);
          // Remember when the gesture started so the instant quick action can
          // require a long-press hold (touch only — mouse selections fire on
          // pointerup and shouldn't be time-gated).
          pointerDownTimeRef.current =
            (ev as PointerEvent).pointerType === 'mouse' ? 0 : Date.now();
        },
        opts,
      );
    }
    detail.doc?.addEventListener('mousedown', (ev: MouseEvent) => handleMouseDown(ev));
    detail.doc?.addEventListener('pointerdown', handlePointerDown.bind(null, doc, index), opts);
    detail.doc?.addEventListener('pointermove', handlePointerMove.bind(null, doc, index), opts);
    detail.doc?.addEventListener('pointercancel', handlePointerCancel.bind(null, doc, index));
    detail.doc?.addEventListener('pointerup', handlePointerUp.bind(null, doc, index));
    // A selection moving under a finger puts the toolbar away until the release
    // publishes it (#8220).
    detail.doc?.addEventListener('selectionchange', () => {
      if (handleSelectionchange(doc, index)) closeToolbar();
    });

    // Fixed-layout books used to wire their own `contextmenu` listener here that
    // forced the translator popup open, from back when PDFs had no annotation
    // toolbar of their own. The toolbar is shared with EPUB now, and the shortcut
    // had become actively harmful: Android dispatches `contextmenu` for the long
    // press that selects a word, so every PDF selection buried the word — and the
    // dictionary the reader had asked for — under an unrequested translation
    // (#5821). PDF selections now take the same path as every other format.

    // Disable the default context menu on mobile devices (selection handles suffice)
    detail.doc?.addEventListener('contextmenu', (ev: Event) => handleContextmenu(ev));
  };

  const restoreSection = useCallback(
    (index: number) => {
      if (!view || getView(bookKey) !== view) return;
      const booknotes = getConfig(bookKey)?.booknotes;
      if (!booknotes?.length) return;

      const inSection = createAnnotationSectionMatcher(index);
      let hasGlobals = false;
      for (const note of booknotes) {
        if (note.type !== 'annotation' || note.deletedAt) continue;
        if (note.global) hasGlobals = true;
        if (!inSection(note)) continue;
        if (note.style) void restoreAnnotationOverlay(view, note, 'highlight');
        if (note.note?.trim()) void restoreAnnotationOverlay(view, note, 'note');
      }

      // Adjacent preloads can finish without a relocate. A sync or edit
      // may replace the notes before Foliate finishes attaching the layer.
      if (hasGlobals) {
        expandAfterOverlayAttached(view, () => {
          if (getView(bookKey) !== view) return;
          return getConfig(bookKey)?.booknotes?.filter(
            (note) => note.type === 'annotation' && note.global && !note.deletedAt,
          );
        });
      }
    },
    [bookKey, getConfig, getView, view],
  );

  const onDrawAnnotation = (event: Event) => {
    const viewSettings = getViewSettings(bookKey)!;
    drawAnnotationOverlay((event as CustomEvent).detail, {
      settings,
      viewSettings,
      isDarkMode,
      isMobile: !!appService?.isMobile,
    });
  };

  const onShowAnnotation = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    const { value, index, range } = detail;
    const { booknotes = [] } = getConfig(bookKey)!;
    const resolved = resolveAnnotationClick(value, booknotes);
    if (!resolved) return;
    const { annotation, cfi, isNote, isCopy } = resolved;

    const { style, color, text, note } = annotation;
    const selection = {
      key: bookKey,
      annotated: true,
      text: text ?? '',
      note: note ?? '',
      rect: isNote ? detail.rect : undefined,
      cfi,
      index,
      range,
      // This listener is registered once per view, so the `progress` it closes
      // over is null until the first relocate: read the live progress instead.
      page: annotation.page || getBookProgress(bookKey)?.page || 0,
    };
    if (isNote) {
      setShowAnnotationNotes(true);
      setHighlightOptionsVisible(false);
      setEditingAnnotation(null);
    } else {
      closeToolbar();
      setEditingAnnotation(null);
      setShowAnnotationNotes(false);
      setAnnotationNotes([]);
      if (style && color) {
        setSelectedStyle(style);
        setSelectedColor(color);
      }
      // No range handles on a copy of a global annotation: dragging them would
      // move the annotation itself to the copy's text.
      if (style && range && !isCopy) {
        setEditingAnnotation(annotation);
      }
    }
    setSelection(selection);
    handleUpToPopup();
  };

  // On mobile the sidebar is a bottom sheet that would otherwise be covered
  // by the in-reader popups (popup z-50 vs sheet z-45); on any platform an
  // opening sidebar means the user has left the annotation context, so close
  // whatever popup is showing instead of letting it float above the sheet.
  useEffect(() => {
    if (isSideBarVisible) {
      handleDismissPopup();
    }
  }, [isSideBarVisible, handleDismissPopup]);

  const lastRelocateStartRef = useRef<string | null>(null);
  const onRelocate = (event: Event) => {
    // A page turn or scroll moves the anchor out from under any open popup
    // (including the note popup), so dismiss instead of leaving it floating
    // over unrelated text. Same-position settle relocates (e.g. fractional
    // DPR snap adjustments after a tap) must not close a just-opened popup,
    // so only a real location change dismisses. Skip while a selection drag
    // is in flight so cross page auto turns keep their popup flow intact.
    // The page is compared by where it starts: when the text reflows after
    // the page is shown, the re-anchor that keeps the page moves only the
    // end of its range (#8060).
    const detail = (event as CustomEvent).detail;
    const cfi: string | null = detail?.cfi ?? null;
    const start = cfi ? CFI.collapse(cfi) : null;
    const moved = lastRelocateStartRef.current !== null && start !== lastRelocateStartRef.current;
    lastRelocateStartRef.current = start;
    if (!moved) return;
    clearTapLookupHighlight(bookKey);
    if (isTextSelected.current || isInstantAnnotating.current) return;
    handleDismissPopup();
  };

  useFoliateEvents(view, {
    onLoad,
    onCreateOverlay: (event) => restoreSection((event as CustomEvent).detail.index),
    onDrawAnnotation,
    onShowAnnotation,
    onRelocate,
    onRendererRelocate: handleRendererRelocate,
  });

  // A fast initial load can finish before the listeners bind. Catch up
  // once per already attached section, including multi-chunk chapters.
  // Subsequent layers are restored by create-overlay, never a load timer.
  useEffect(() => {
    if (!view || !getConfig(bookKey)?.booknotes?.length) return;
    const attached = new Set<number>();
    for (const { index, overlayer } of view.renderer?.getContents?.() ?? []) {
      if (overlayer && typeof index === 'number') attached.add(index);
    }
    attached.forEach(restoreSection);
  }, [bookKey, getConfig, restoreSection, view]);

  // Mobile native-touch handler (Android MainActivity / iOS touch observer).
  // Registered once per view by useRendererInputListeners; it
  // resolves the CURRENT primary section's doc/index at fire time rather than
  // capturing them at load time, because foliate also fires `load` for preloaded
  // neighbour sections, whose doc/index would be off-screen.
  const handleNativeTouch = (ev: NativeTouchEventType) => {
    // Release/cancel must clear a pending dwell even if a page turn unloaded
    // the section the gesture began in.
    if (ev.type === 'touchcancel') {
      iosTouchActiveRef.current = false;
      handleTouchCancel();
      return;
    }
    const renderer = view?.renderer;
    let content: { doc: Document; index?: number } | undefined | null =
      renderer?.getPrimaryContent?.();
    if (!content) {
      const contents = renderer?.getContents?.() ?? [];
      const index = renderer?.primaryIndex;
      content = contents.find((c) => c.index === index) ?? contents[0];
    }
    const doc = content?.doc;
    const index = content?.index;
    if (appService?.isIOSApp) {
      if (ev.type === 'touchstart') {
        iosTouchActiveRef.current = true;
        handleTouchStart();
      } else if (ev.type === 'touchmove' && doc) {
        // Native events also cover popup controls: hide only for a drag
        // that has actually changed the book selection.
        if (handleNativeTouchMove(ev.x, ev.y, doc)) closeToolbar();
      } else if (ev.type === 'touchend') {
        iosTouchActiveRef.current = false;
        handleTouchEnd();
        flushDeferredAction(deferredQuickActionRef.current);
      }
      return;
    }
    if (!doc || index === undefined) return;
    if (ev.type === 'touchstart') {
      androidTouchEndRef.current = false;
      beginGesture(deferredQuickActionRef.current);
      handleTouchStart();
    } else if (ev.type === 'touchmove') {
      handleNativeTouchMove(ev.x, ev.y, doc);
    } else if (ev.type === 'touchend') {
      androidTouchEndRef.current = true;
      if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) setNativeTouchPoint(ev.x, ev.y);
      handleTouchEnd();
      handlePointerUp(doc, index);
      flushDeferredAction(deferredQuickActionRef.current);
    }
  };

  // Register the renderer `scroll` listener and mobile `native-touch`
  // bridge once per view, with cleanup — see the hook for why attaching these in
  // onLoad leaked listeners and degraded paragraph mode over a long session.
  useRendererInputListeners(view, {
    onRendererScroll: handleScroll,
    onNativeTouch: handleNativeTouch,
    enableNativeTouch: !!(appService?.isAndroidApp || appService?.isIOSApp),
    listenToNativeTouchEvents,
  });

  // Android: a drag of the WebView's own selection handles, which no touch
  // event reports (#8220).
  const handleSelectionHandleDragRef = useRef(handleSelectionHandleDrag);
  handleSelectionHandleDragRef.current = handleSelectionHandleDrag;
  useEffect(() => {
    if (!appService?.isAndroidApp) return;
    const onHandleDrag = (event: CustomEvent) =>
      handleSelectionHandleDragRef.current(!!event.detail?.dragging);
    eventDispatcher.on('native-selection-handle-drag', onHandleDrag);
    return () => eventDispatcher.off('native-selection-handle-drag', onHandleDrag);
  }, [appService?.isAndroidApp]);

  // A double-click / touch double-tap on a word selects that word and raises the
  // quick action (if one is configured) or the annotation toolbar — like a
  // long-press selection. The iframe posts `iframe-double-click` (gated by the
  // user's double-click setting) with coordinates in the originating section's
  // viewport and in the window; resolve the section under the window point —
  // in scroll mode that need not be the primary one (#6583) — then select the
  // word under the point.
  useEffect(() => {
    const handleDoubleClickMessage = (msg: MessageEvent) => {
      const data = msg.data;
      if (!data || data.bookKey !== bookKey || data.type !== 'iframe-double-click') return;
      const contents = view?.renderer?.getContents?.() ?? [];
      const content = findContentAtPoint(contents, { x: data.windowX, y: data.windowY });
      if (!content) return;
      const { doc, index } = content;
      // A double-click is a deliberate act-on-word gesture, so let the quick
      // action fire without the touch long-press hold gate (matching a mouse
      // selection, which sets this to 0 on pointerdown).
      pointerDownTimeRef.current = 0;
      void handleDoubleClick(doc, index, data.clientX, data.clientY);
    };
    window.addEventListener('message', handleDoubleClickMessage);
    return () => window.removeEventListener('message', handleDoubleClickMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, view]);

  // Word Lens: open the dictionary popup for a tapped glossed word. The tap is
  // detected in the iframe click handler (iframeEventHandlers.ts), which sends
  // the gloss <ruby> element here. We synthesize a selection over the base word
  // (excluding the <rt> hint) so the existing dictionary popup positions itself.
  useEffect(() => {
    const handleWordLensDictionary = (event: CustomEvent) => {
      const { element, word } = event.detail as { element: Element | null; word: string };
      if (event.detail?.bookKey !== bookKey || !element || !word) return;
      // Read the view fresh: this handler is registered once (deps [bookKey]) and
      // the closed-over `view` may still be null from when the effect first ran.
      const view = getView(bookKey);
      const doc = element.ownerDocument;
      const content = view?.renderer?.getContents().find((c) => c.doc === doc);
      if (!content || content.index == null) return;
      const index = content.index;
      const range = glossWordRange(element);
      if (!range) return;
      highlightTapLookupRange(range, bookKey);
      const text = range.toString().trim() || word;
      pendingWordLensDictRef.current = true;
      setSelection({
        key: bookKey,
        text,
        range,
        index,
        cfi: view?.getCFI(index, range),
        page: index + 1,
      });
    };
    eventDispatcher.on('wordlens-dictionary', handleWordLensDictionary);
    // X-Ray: a tap on a name it underlines opens what it knows (#8015), over
    // a selection of the name as a gloss tap makes one. A tap on a highlight
    // or note opens that instead (#8241): foliate showed it for the same tap,
    // from the overlay drawn there.
    const handleXRayName = (event: CustomEvent) => {
      const tap = event.detail as { bookKey: string; range: Range; x: number; y: number };
      const { range } = tap;
      if (tap.bookKey !== bookKey) return;
      const view = getView(bookKey);
      const doc = range.startContainer.ownerDocument;
      const content = view?.renderer?.getContents().find((c) => c.doc === doc);
      const index = content?.index;
      if (index == null) return;
      const overlayer = content?.overlayer as
        | { hitTest: (point: { x: number; y: number }) => [value?: string] }
        | undefined;
      const [overlay] = overlayer?.hitTest(tap) ?? [];
      const { booknotes = [] } = getConfig(bookKey) ?? {};
      if (overlay && resolveAnnotationClick(overlay, booknotes)) return;
      pendingXRayNameRef.current = true;
      setSelection({
        key: bookKey,
        text: range.toString(),
        range,
        index,
        cfi: view?.getCFI(index, range),
        page: index + 1,
      });
    };
    if (xrayEnabled) eventDispatcher.on('xray-name', handleXRayName);
    return () => {
      eventDispatcher.off('wordlens-dictionary', handleWordLensDictionary);
      if (xrayEnabled) eventDispatcher.off('xray-name', handleXRayName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, xrayEnabled]);

  useEffect(() => {
    handleShowPopup(showingPopup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showingPopup]);

  // When popups are visible, update their positions on scroll events
  useEffect(() => {
    const view = getView(bookKey);
    if (!view?.renderer || !showingPopup) return;
    const onScroll = () => {
      repositionPopups(showAnnotPopup);
    };
    view.renderer.addEventListener('scroll', onScroll);
    return () => {
      view.renderer.removeEventListener('scroll', onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, showingPopup, showAnnotPopup, repositionPopups]);

  useEffect(() => {
    eventDispatcher.on('create-tts-highlight', handleCreateTTSHighlight);
    return () => {
      eventDispatcher.off('create-tts-highlight', handleCreateTTSHighlight);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Lazily back-fill `page` on every annotation that doesn't have one
    // yet. Each call to view.getCFIProgress(cfi) synchronously
    // decompresses the matching section's XHTML out of the EPUB zip and
    // walks its text nodes (foliate-js progress.js #getCache), costing
    // ~100-300ms per cold section on a release Android build. For users
    // with many annotations spread across many chapters that's seconds
    // of zip-IPC + main-thread work and the back-fill must NOT steal
    // the open-book hot window. The `page` field only feeds the
    // secondary "p NN ·" label in the sidebar BooknoteItem — strictly a
    // nice-to-have.
    //
    // First attempt used requestIdleCallback. On Android Tauri the
    // WebView's rIC fires aggressively while the main thread is still
    // doing layout/style work for the freshly-opened book, so each tick
    // ended up running a 100-300ms getCFIProgress in what was
    // effectively the hot window — Bottom-Up profile showed 1.5s+ of
    // sendIpcMessage -> readData -> loadDocument -> getCFIProgress under
    // "Fire Idle Callback" still inside the open-book TBT window.
    //
    // Strategy now:
    //  - Hard gate on the FIRST 'stabilized' renderer event (i.e. wait
    //    until the open-book paint is fully settled).
    //  - Then a 5s grace timer so the user's first page-turns and the
    //    paginator's adjacent-section preload can finish.
    //  - Then process annotations one-at-a-time with a 250ms gap
    //    between each. Each getCFIProgress shows up as its own short
    //    task with input-handling slots in between, instead of a chain
    //    of back-to-back idle callbacks.
    //  - Batch the saveConfig write at the end (one IPC instead of N).
    //  - Skip entirely if there are no annotations missing a page.
    const config = getConfig(bookKey);
    const allAnnotations = config?.booknotes ?? [];
    const pending = allAnnotations.filter((a) => !a.deletedAt && a.cfi && !a.page);
    if (pending.length === 0) return;
    pending.sort((a, b) => CFI.compare(a.cfi, b.cfi));

    const GRACE_MS = 5000;
    const TICK_GAP_MS = 250;

    let cancelled = false;
    let scheduledHandle: ReturnType<typeof setTimeout> | null = null;
    let pendingStabilizedView: FoliateView | null = null;
    let pendingStabilizedHandler: (() => void) | null = null;

    const detachStabilized = () => {
      if (pendingStabilizedView && pendingStabilizedHandler) {
        try {
          pendingStabilizedView.renderer?.removeEventListener(
            'stabilized',
            pendingStabilizedHandler,
          );
        } catch {
          // ignore — renderer may be torn down already.
        }
      }
      pendingStabilizedView = null;
      pendingStabilizedHandler = null;
    };

    let touched = false;
    let i = 0;
    const tick = async () => {
      if (cancelled) return;
      scheduledHandle = null;
      const view = getView(bookKey);
      if (!view) {
        // View not ready yet — back off and try again.
        scheduledHandle = setTimeout(tick, TICK_GAP_MS);
        return;
      }
      const annotation = pending[i++];
      if (annotation && !annotation.page) {
        try {
          const progress = await view.getCFIProgress(annotation.cfi);
          if (!cancelled && progress) {
            annotation.page = progress.location.current + 1;
            touched = true;
          }
        } catch (err) {
          console.warn('Failed to back-fill annotation page', err);
        }
      }
      if (cancelled) return;
      if (i < pending.length) {
        scheduledHandle = setTimeout(tick, TICK_GAP_MS);
      } else if (touched) {
        const updatedConfig = updateBooknotes(bookKey, allAnnotations);
        if (updatedConfig) {
          saveConfig(envConfig, bookKey, updatedConfig, settings);
        }
      }
    };

    const startGrace = () => {
      if (cancelled) return;
      scheduledHandle = setTimeout(tick, GRACE_MS);
    };

    // Wait for the renderer to fire its first 'stabilized' event before
    // arming the grace timer. If the renderer is missing (e.g. fixed-
    // layout PDF teardown path) or never stabilizes within 10s, fall
    // back to a plain time-based start so the page back-fill still
    // eventually runs.
    const view = getView(bookKey);
    const renderer = view?.renderer;
    const FALLBACK_START_MS = 10000;
    if (renderer && typeof renderer.addEventListener === 'function') {
      const onStabilized = () => {
        if (cancelled) return;
        detachStabilized();
        startGrace();
      };
      pendingStabilizedView = view!;
      pendingStabilizedHandler = onStabilized;
      renderer.addEventListener('stabilized', onStabilized, {
        once: true,
      } as AddEventListenerOptions);
      // Safety net: if 'stabilized' never arrives (corner cases like
      // an empty renderer) start the grace timer anyway after 10s.
      scheduledHandle = setTimeout(() => {
        if (cancelled) return;
        detachStabilized();
        startGrace();
      }, FALLBACK_START_MS);
    } else {
      scheduledHandle = setTimeout(tick, GRACE_MS);
    }

    return () => {
      cancelled = true;
      detachStabilized();
      if (scheduledHandle != null) {
        clearTimeout(scheduledHandle);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A real touch selection only appears after the OS long-press (~500ms); a
  // quick tap that re-reports a lingering selection fires far sooner.
  const quickActionMinHoldMs = 300;

  const handleQuickAction = () => {
    // iOS/desktop immediate path: only fire from a long-press hold. Without this
    // a tap-to-deselect after dismissing the system dictionary occasionally
    // re-opened it off a racy lingering selectionchange. Android defers to
    // touchend (a deliberate lift) and is left as-is.
    if (
      !appService?.isAndroidApp &&
      !isLongPressHold(pointerDownTimeRef.current, Date.now(), quickActionMinHoldMs)
    ) {
      return;
    }
    const action = viewSettings.annotationQuickAction;
    const runAction = () => {
      switch (action) {
        case 'copy':
          handleCopy(false);
          handleDismissPopupAndSelection();
          break;
        case 'highlight':
          // In the book, instant annotating already applied the highlight. The
          // footnote popup has no instant annotating, so highlight its
          // selection here, as the toolbar's highlight button does.
          if (selection?.popup) handleHighlight();
          handleDismissPopupAndSelection();
          break;
        case 'search':
          handleSearch();
          break;
        case 'dictionary':
          // A dictionary lookup only makes sense for a single word (or a short
          // CJK term); on a longer selection fall back to the annotation
          // toolbar so highlighting and copying stay reachable (#5213).
          if (selection && isSingleLookupTerm(selection.text)) {
            if (handleDictionary()) {
              // Shown in the Notebook, nothing covers the word: hand it back
              // now, as closing the popup would (#6213, #6454). The flag stops
              // a republish of it (a highlight) from looking it up again.
              if (viewSettings.keepSelectionAfterLookup) {
                setSelection({ ...selection, quickActionHandled: true });
              } else {
                handleDismissPopupAndSelection();
              }
              break;
            }
            // Drop the selection for as long as the lookup is up, so iOS's
            // native handles and blue highlight — painted above web content —
            // don't sit on top of the popup (#5585). With
            // keepSelectionAfterLookup it is handed back on dismiss (#6213):
            // re-selecting the word with a quick action armed only opens the
            // dictionary again, so that is the only way to highlight or copy it.
            // Clear the flag before deselecting: the selectionchange this fires
            // would otherwise dismiss the popup we just opened.
            isTextSelected.current = false;
            instantLookupDeselectedRef.current = true;
            view?.deselect();
            // A popup selection lives in the popup's own document, out of
            // view.deselect()'s reach; its cleared report is ignored while the
            // lookup is up (onFootnoteSelection).
            if (selection.popup) {
              selection.range.startContainer.ownerDocument?.getSelection()?.removeAllRanges();
            }
          } else {
            handleShowAnnotPopup();
          }
          break;
        // The OS takes the word while the in-app dictionaries, which System
        // Dictionary on in the list would lock, stay on (#8016). A platform
        // without one, which the setting can sync to, keeps the toolbar. An
        // Android with no dictionary app stays silent, as that row does.
        case 'systemdictionary':
          if (selection && isSingleLookupTerm(selection.text) && isSystemDictionarySupported()) {
            handleSystemDictionary();
          } else {
            handleShowAnnotPopup();
          }
          break;
        case 'translate':
          handleTranslation();
          break;
        case 'syntax':
          handleSyntaxAnalysis();
          break;
        case 'tts':
          handleSpeakText(true);
          break;
        case 'share':
          handleShare();
          break;
      }
    };
    // On Android, a long-press fires selectionchange (and this handler) while
    // the finger is still down. Defer until touchend so popups aren't dismissed
    // by the in-progress touch (closes #3935). An iOS footnote-popup selection
    // also settles with the finger down, and iOS re-confirms it (handles and
    // all) on release, so it waits for the release too; a book selection on
    // iOS is already published at touchend.
    runOrDeferAction(
      deferredQuickActionRef.current,
      (!!appService?.isAndroidApp && !androidTouchEndRef.current) ||
        (!!appService?.isIOSApp && !!selection?.popup && iosTouchActiveRef.current),
      runAction,
    );
  };

  const handledSelection = useRef<TextSelection | null>(null);
  useEffect(() => {
    // A resize or a footnote moving can reposition the same selection but
    // must never replay its quick action, e.g. another translation request.
    const placed = repositionPopups(showAnnotPopup);
    if (handledSelection.current === selection) return;
    handledSelection.current = selection;
    // One-tap highlighting (#5983): with the highlight tool on the toolbar the
    // style/color strip opens with the popup, so a color pick highlights the
    // fresh selection directly (HighlightOptions calls handleHighlight, which
    // creates the record when none exists at the CFI yet).
    setHighlightOptionsVisible(highlightOptionsAvailable);
    if (selection && selection.text.trim().length > 0) {
      // Read-and-reset the Word Lens dictionary flag up front so it can never
      // stick to a later selection if an early return below fires (e.g. a gloss
      // tap whose synthesized range yields an off-frame/zero position).
      const wantWordLensDict = pendingWordLensDictRef.current;
      pendingWordLensDictRef.current = false;
      if (!wantWordLensDict && !selection.handlesSuppressed) clearTapLookupHighlight(bookKey);
      const wantXRayName = pendingXRayNameRef.current;
      pendingXRayNameRef.current = false;
      if (!placed) return;

      // A lookup surface republishes the very selection it is anchored to:
      // `suppressNativeSelectionHandles` empties the selection for a frame to
      // shed the platform's grabbers, re-adds the range, and marks it
      // `handlesSuppressed`. That lands here as a brand-new selection, and
      // answering it with the toolbar (or, worse, re-running the quick action)
      // closed the surface on the frame it opened (#6018). Nothing can select
      // new text while one of these is up — they all sit over the page.
      if (showDictionaryPopup || showTranslatorPopup) return;

      const { enableAnnotationQuickActions, annotationQuickAction } = viewSettings;
      if (wantWordLensDict) {
        // Route through handleDictionary so a Word Lens gloss tap honours the
        // dictionary settings (system dictionary vs the in-app popup) — same
        // as the selection-toolbar and instant-quick-action dictionary paths.
        // The Notebook needs no popup or native selection, but its word stays marked.
        if (handleDictionary()) {
          dismissPopup(selectionShownRef.current);
          deselect();
        }
      } else if (wantXRayName) {
        if (handleXRay()) handleDismissPopupAndSelection();
      } else if (
        enableAnnotationQuickActions &&
        annotationQuickAction &&
        isTextSelected.current &&
        !selection.quickActionHandled
      ) {
        handleQuickAction();
      } else {
        handleShowAnnotPopup();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, bookKey, repositionPopups]);

  // Index live annotations by the CFI spine prefix (the chapter id) so
  // each page turn only scans the bucket for the current chapter rather
  // than the whole booknotes array. With heavy users (>1k highlights) a
  // naive `booknotes.filter(...)` per page turn was the dominant
  // contributor to `c` (epubcfi parse) in the Bottom-Up profile —
  // ~1.4 s self time over a 28 s session. The bucketed read replaces
  // O(N) walks with O(K) where K is the number of annotations in the
  // currently-visible chapter (typically a handful).
  //
  // `globals` (book-wide highlights) are split into their own pre-filtered
  // array so we don't re-walk N items each turn just to find the same few
  // global ones. The index is recomputed only when `booknotes` itself
  // changes (add/remove/edit) — not on every page turn.
  const annotationIndex = useMemo(() => buildAnnotationIndex(savedNotes ?? []), [savedNotes]);

  // Translations are appended long after a section's annotations were drawn, so
  // a highlight anchored inside translated text has nothing to attach to at
  // draw time. Word Lens hints drawn or removed move the text under the
  // highlights already drawn. Bumping this re-runs the draw effect above once
  // the changes settle; they arrive in bursts, hence the debounce.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleContentChanged = (event: CustomEvent) => {
      const detail = event.detail as { bookKey: string } | undefined;
      if (!detail || detail.bookKey !== bookKey) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setContentEpoch((epoch) => epoch + 1);
      }, 150);
    };
    eventDispatcher.on('translation-inserted', handleContentChanged);
    eventDispatcher.on('wordlens-glosses-changed', handleContentChanged);
    return () => {
      if (timer) clearTimeout(timer);
      eventDispatcher.off('translation-inserted', handleContentChanged);
      eventDispatcher.off('wordlens-glosses-changed', handleContentChanged);
    };
  }, [bookKey]);

  useEffect(() => {
    if (!savedNotes || !selection?.cfi || !showAnnotationNotes) return;
    const annotations = savedNotes.filter(
      (booknote) =>
        booknote.type === 'annotation' && !booknote.deletedAt && booknote.cfi === selection.cfi,
    );
    const notes = annotations.filter((item) => item.note && item.note.trim().length > 0);
    setAnnotationNotes(notes);
  }, [selection?.cfi, showAnnotationNotes, savedNotes]);

  const handleShowAnnotPopup = () => {
    // Not while the note editor is open: the highlight Annotate creates
    // re-publishes the selection, and focusing the container here would take
    // the caret from the editor's textarea, so typing ran the reader's
    // shortcuts instead (#7511).
    if (!appService?.isMobile && !noteEditorTarget) {
      containerRef.current?.focus();
    }
    setPopup({ kind: 'toolbar' });
  };

  // The book, chapter and printed page of the passage, for Copy with Citation.
  // TOC CFIs exist only in reflowable EPUBs, so the chapter comes from the
  // range. A footnote popup's range is not in the section document: it is
  // cited by the chapter being read, without a page.
  const getSelectionCitation = (sel: TextSelection) => {
    const { book, bookDoc, isFixedLayout } = bookData;
    const { tocItem, pageItem } = sel.popup
      ? {}
      : (view?.getProgressOf(sel.index, sel.range) ?? {});
    const href = sel.popup ? getBookProgress(bookKey)?.sectionHref : tocItem?.href;
    const page = sel.popup ? undefined : isFixedLayout ? String(sel.page) : pageItem?.label;
    return formatCitation({
      author: book?.author ?? '',
      title: book?.title ?? '',
      year: getPublishedYear(book?.metadata?.published),
      chapters: href ? getTocPathLabels(bookDoc?.toc ?? [], href) : [],
      page: page ? _('p. {{page}}', { page }) : undefined,
    });
  };

  const handleCopy = (dismissPopup = true) => {
    if (!selection || !selection.text) return;
    const textToCopy = viewSettings?.copyWithCitation
      ? `${selection.text}\n\n${getSelectionCitation(selection)}`
      : selection.text;
    setTimeout(() => {
      // Delay to ensure it won't be overridden by system clipboard actions
      void writeTextToClipboard(textToCopy);
    }, 100);
    if (dismissPopup) {
      handleDismissPopupAndSelection();
    }

    if (!viewSettings?.copyToNotebook) return;

    // A popup-window range is not in a main view document; use the CFI the
    // popup mapped into the pristine section (absent for data-attribute
    // footnotes, which have no real text node to anchor to). Resolve it
    // before the toast so an unanchorable excerpt isn't reported as saved.
    const cfi = selection.popup ? selection.cfi : view?.getCFI(selection.index, selection.range);
    if (!cfi) return;

    const annotations = savedNotes ?? [];
    const existingIndex = annotations.findIndex(
      (annotation) =>
        annotation.cfi === cfi && annotation.type === 'excerpt' && !annotation.deletedAt,
    );
    const existing = existingIndex === -1 ? null : annotations[existingIndex]!;
    const now = Date.now();
    const annotation: BookNote = {
      id: existing?.id ?? uniqueId(),
      type: 'excerpt',
      cfi,
      note: existing?.note ?? '',
      text: selection.text,
      page: selection.page,
      createdAt: existing?.createdAt ?? now,
      updatedAt: existing ? nextBooknoteStamp(existing, now) : now,
    };

    if (existingIndex !== -1) {
      annotations[existingIndex] = annotation;
    } else {
      annotations.push(annotation);
    }
    const updatedConfig = updateBooknotes(bookKey, annotations);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Copied to Notebook'),
      className: 'whitespace-nowrap',
      timeout: 2000,
    });
    if (!appService?.isMobile) {
      setNotebookActiveTab('notes');
      setNotebookVisible(true);
    }
  };

  // Copy a permanent link to what is under the selection, so a highlight can be
  // sent somewhere the moment it is made instead of hunting for it in the
  // sidebar notebook (#5452). When no note is anchored here yet the link still
  // points at the position — resolution keys off the cfi, the note id is only
  // required to be present.
  // A link to the selected passage, or null for a selection without a CFI
  // (synthesized footnote text).
  const getSelectionLink = (linkType: AnnotationLinkType): string | null => {
    if (!selection) return null;
    const cfi =
      selection.cfi || (selection.popup ? null : view?.getCFI(selection.index, selection.range));
    if (!cfi) return null;
    const noteId = savedNotes?.find((note) => note.cfi === cfi && !note.deletedAt)?.id;
    return buildAnnotationUrl(
      { bookHash: bookKey.split('-')[0]!, noteId: noteId ?? uniqueId(), cfi },
      linkType,
    );
  };

  const handleCopyLink = () => {
    const url = getSelectionLink(
      viewSettings.noteExportConfig?.linkType ?? DEFAULT_NOTE_EXPORT_CONFIG.linkType,
    );
    if (!url) return;
    void writeTextToClipboard(url);
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Copied to clipboard'),
      className: 'whitespace-nowrap',
      timeout: 2000,
    });
    handleDismissPopupAndSelection();
  };

  const handleShare = () => {
    if (!selection?.text) return;
    const position = trianglePosition
      ? {
          x: trianglePosition.point.x,
          y: trianglePosition.point.y,
          preferredEdge: 'bottom' as const,
        }
      : undefined;
    void shareSelectedText(selection.text, position, appService);
    handleDismissPopupAndSelection();
  };

  // Whether a selection's own `cfi` names what it is on, rather than one
  // recomputed from its range. A popup-window selection carries the CFI mapped
  // into the pristine section. An annotated one keeps the CFI of the record it
  // opened: on a copy of a global highlight the range is the copy's.
  const keepsSelectionCfi = (sel: TextSelection) =>
    sel.popup || (sel.annotated && (sel.segments ?? [sel]).length === 1);

  // Returns the brand-new highlight records (one per page of a cross-page
  // selection): only those are placeholders the note-cancel flow may remove;
  // restyling/toggling an existing one must never tear down the user's record.
  const handleHighlight = (
    update = false,
    highlightStyle?: HighlightStyle,
    keepExisting = false,
  ): BookNote[] => {
    if (!selection || !selection.text) return [];
    setHighlightOptionsVisible(true);
    const annotations = savedNotes ?? [];
    const style = highlightStyle || settings.globalReadSettings.highlightStyle;
    const color = settings.globalReadSettings.highlightStyles[style];
    setSelectedStyle(style);
    setSelectedColor(color);
    const views = getViewsById(bookKey.split('-')[0]!);
    const created: BookNote[] = [];
    let deleted = false;
    let firstCfi: string | undefined;
    // A selection across pages (#5809) is highlighted one page at a time: one
    // record per part, the selection itself staying anchored on the first.
    // Popup-window selections carry the CFI mapped into the pristine section;
    // recomputing from the popup range would yield an unresolvable path.
    const parts = selection.segments ?? [selection];
    const keepCfi = keepsSelectionCfi(selection);
    const cfis = parts.map((part) =>
      keepCfi ? selection.cfi : view?.getCFI(part.index, part.range),
    );
    const findExisting = (cfi: string) =>
      annotations.findIndex(
        (annotation) =>
          annotation.cfi === cfi &&
          annotation.type === 'annotation' &&
          annotation.style &&
          !annotation.deletedAt,
      );
    // Toggling off only once every part is highlighted; otherwise the missing
    // parts are added and the already highlighted ones left alone.
    const allExist = cfis.every((cfi) => cfi && findExisting(cfi) !== -1);
    for (const [i, part] of parts.entries()) {
      const cfi = cfis[i];
      if (!cfi) continue;
      firstCfi ??= cfi;
      const annotation: BookNote = {
        id: uniqueId(),
        type: 'annotation',
        cfi,
        style,
        color,
        text: part.text,
        note: '',
        page: getBookProgress(bookKey)?.page,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const existingIndex = findExisting(cfi);
      if (existingIndex !== -1) {
        if (keepExisting || (!update && !allExist)) continue;
        const existing = annotations[existingIndex]!;
        if (update) {
          // Tear down the original highlight and its global fan-outs before
          // redrawing the new style/color. Keep the note bubble at its anchor.
          views.forEach((view) => view?.addAnnotation(existing, true));
          if (existing.global) {
            views.forEach((view) => removeGlobalAnnotationOverlays(view, existing));
          }
          // Preserve the note/text/createdAt and the `global` flag of the existing
          // record so a restyle (color/style change) of a unified annotation
          // doesn't wipe its note or silently demote a global highlight. The note
          // bubble overlay (NOTE_PREFIX) isn't torn down above, so it persists; we
          // only redraw the highlight overlay (value = cfi).
          const merged = {
            ...mergeRestyledAnnotation(existing, annotation),
            updatedAt: nextBooknoteStamp(existing),
          };
          annotations[existingIndex] = merged;
          views.forEach((view) => view?.addAnnotation(merged));
          if (merged.global) {
            views.forEach((view) => {
              if (view) expandAllRenderedSections(view, merged);
            });
          }
        } else {
          views.forEach((view) => removeBookNoteOverlays(view, existing));
          existing.deletedAt = nextBooknoteStamp(existing);
          deleted = true;
        }
      } else {
        annotations.push(annotation);
        views.forEach((view) => view?.addAnnotation(annotation));
        created.push(annotation);
      }
    }
    if (!firstCfi) return [];
    if (deleted) handleDismissPopup();
    if (created.length > 0) setSelection({ ...selection, cfi: firstCfi, annotated: true });

    const updatedConfig = updateBooknotes(bookKey, annotations);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
    return created;
  };

  const handleCreateTTSHighlight = (event: CustomEvent) => {
    const detail = event.detail as { bookKey: string; cfi: string; text: string } | undefined;
    if (!detail || detail.bookKey !== bookKey) return;
    const { settings } = useSettingsStore.getState();
    const style = settings.globalReadSettings.highlightStyle;
    const color = settings.globalReadSettings.highlightStyles[style];
    const { booknotes: annotations = [] } = getConfig(bookKey)!;
    const page = getBookProgress(bookKey)?.page;
    const annotation = buildTTSSentenceHighlight(
      annotations,
      { cfi: detail.cfi, text: detail.text, style, color, page },
      Date.now(),
    );
    if (!annotation) return;
    annotations.push(annotation);
    const updatedConfig = updateBooknotes(bookKey, annotations);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
    const views = getViewsById(bookKey.split('-')[0]!);
    views.forEach((view) => view?.addAnnotation(annotation));
  };

  /**
   * Toggle the `global` flag on the annotation currently anchored at
   * `selection.cfi`. When enabling, fan out overlays for every other
   * occurrence of `selection.text` in the same section; when disabling,
   * tear them down. The original anchor highlight at `cfi` is left
   * untouched in either direction.
   *
   * Hidden for fixed-layout formats (PDF) because they don't expose
   * a per-section text DOM we can scan.
   */
  const handleToggleGlobal = () => {
    if (!selection || !selection.cfi || !selection.text) return;
    if (bookData.isFixedLayout) return;
    const annotations = savedNotes ?? [];
    const idx = annotations.findIndex(
      (a) => a.type === 'annotation' && a.style && !a.deletedAt && a.cfi === selection.cfi,
    );
    if (idx === -1) return;
    const existing = annotations[idx]!;
    const nextGlobal = !existing.global;
    annotations[idx] = { ...existing, global: nextGlobal, updatedAt: nextBooknoteStamp(existing) };
    const updatedConfig = updateBooknotes(bookKey, annotations);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }

    const views = getViewsById(bookKey.split('-')[0]!);
    if (nextGlobal) {
      const updated = annotations[idx]!;
      views.forEach((v) => {
        if (v) expandAllRenderedSections(v, updated);
      });
    } else {
      views.forEach((v) => removeGlobalAnnotationOverlays(v, existing));
    }
  };

  // The note editor replaces the selection with the annotation it just created,
  // so the selection has no job left — and both the app-drawn range handles and
  // (on iOS) the native selection highlight paint above web content, which is
  // how they ended up sitting on top of the editor sheet. Drop it. The flag is
  // cleared first: the selectionchange that deselect() fires would otherwise
  // dismiss the very surface we are opening (#5585).
  //
  // The lookup popups are deliberately NOT here. A dictionary or translation
  // lookup leaves the selection alive so dismissing it lands back on
  // the selection toolbar (#5213, e2e-covered); they call
  // `suppressNativeSelectionHandles` instead, which sheds the platform's
  // grabbers without spending the selection, and `overlaySurfaceOpen` hides the
  // app's own handles for the duration.
  const dropSelectionForOverlay = () => {
    isTextSelected.current = false;
    view?.deselect();
    // A popup-window selection lives in its own document (the footnote popup
    // view's iframe or the host document), out of view.deselect()'s reach.
    if (selection?.popup) {
      selection.range.startContainer.ownerDocument?.getSelection()?.removeAllRanges();
    }
  };

  const handleAnnotate = () => {
    if (!selection || !selection.text) return;
    // A popup selection without a CFI has nothing to anchor a note to (the
    // toolbar button is disabled, this guards the keyboard shortcut).
    if (selection.popup && !selection.cfi) return;
    // A popup selection already carries the footnote target's href; the
    // current reading position would file the note under the wrong section.
    if (!selection.popup) {
      selection.href = getBookProgress(bookKey)?.sectionHref;
    }
    // A note goes onto an existing highlight as it is, without restyling it to
    // the last used style and color; only unhighlighted parts get a highlight.
    const created = handleHighlight(false, undefined, true);
    const cfi = keepsSelectionCfi(selection)
      ? selection.cfi
      : view?.getCFI(selection.index, selection.range);
    const target =
      created[0] ??
      getConfig(bookKey)?.booknotes?.find(
        (annotation) =>
          annotation.type === 'annotation' && annotation.cfi === cfi && !annotation.deletedAt,
      );
    if (!target) return;
    // Open the editor on the selection itself. Routing the note through the
    // annotations sidebar instead used to strand it: that list is in reading
    // order and virtualized, so a note made further down the page mounted its
    // editor off screen (#5987, #5957).
    dropSelectionForOverlay();
    setNoteEditorTarget({
      annotationId: target.id,
      placeholderIds: created.map((annotation) => annotation.id),
      inSheet: isSheetViewport(),
    });
  };

  // The pencil on a note bubble edits that note in the same editor the Annotate
  // action opens, so a note reads and edits the same way wherever it is opened
  // from. No placeholder to take back: the annotation already existed.
  const handleEditNote = (note: BookNote) => {
    dropSelectionForOverlay();
    setNoteEditorTarget({
      annotationId: note.id,
      placeholderIds: [],
      inSheet: isSheetViewport(),
    });
  };

  // Takes back the highlight Annotate created for the note to hang on, but
  // never one the user had already made themselves (#4791).
  const removeNotePlaceholders = (placeholderIds: string[]) => {
    if (placeholderIds.length === 0) return;
    const { booknotes = [] } = getConfig(bookKey) ?? {};
    const removed = placeholderIds
      .map((id) => removeEmptyAnnotationPlaceholder(booknotes, id, Date.now()))
      .filter((placeholder): placeholder is BookNote => placeholder !== null);
    if (removed.length === 0) return;
    const views = getViewsById(bookKey.split('-')[0]!);
    removed.forEach((placeholder) => {
      views.forEach((view) => removeBookNoteOverlays(view, placeholder));
    });
    const updatedConfig = updateBooknotes(bookKey, booknotes);
    if (updatedConfig) saveConfig(envConfig, bookKey, updatedConfig, settings);
  };

  // That placeholder lives only as long as its editor is presented, and Cancel
  // is not the only way it stops being presented: opening the sidebar and a
  // page relocate both dismiss the popup from effects, and the relocate guard
  // no longer holds now that opening the editor clears isTextSelected. So the
  // cleanup hangs off the target going away rather than off any one dismiss
  // path (the pre-#5928 Notebook did the same).
  const pendingNotePlaceholdersRef = useRef<string[]>([]);
  useEffect(() => {
    if (noteEditorTarget) {
      pendingNotePlaceholdersRef.current = noteEditorTarget.placeholderIds;
      return;
    }
    const placeholderIds = pendingNotePlaceholdersRef.current;
    pendingNotePlaceholdersRef.current = [];
    removeNotePlaceholders(placeholderIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteEditorTarget]);

  const handleSaveNote = async (note: string) => {
    if (!noteEditorTarget) return;
    if (!(await saveBooknoteNoteText(noteEditorTarget.annotationId, note))) return;
    // The placeholder carries a note now — a real annotation, not a leftover.
    pendingNotePlaceholdersRef.current = [];
    setNoteEditorTarget(null);
    handleDismissPopupAndSelection();
  };

  const handleCancelNote = () => {
    if (!noteEditorTarget) return;
    setNoteEditorTarget(null);
    handleDismissPopupAndSelection();
  };

  const handleSearch = async () => {
    if (!selection || !selection.text) return;
    handleDismissPopupAndSelection();

    // A single-line search input strips line breaks, fusing adjacent words.
    let term = selection.text.replace(/[\r\n]+/g, ' ');
    const convertChineseVariant = viewSettings.convertChineseVariant;
    if (
      isFeatureEnabled('advancedTypography') &&
      convertChineseVariant &&
      convertChineseVariant !== 'none'
    ) {
      const { initSimpleCC, runSimpleCC } = await import('@/utils/simplecc');
      await initSimpleCC();
      term = runSimpleCC(term, convertChineseVariant, true);
    }
    eventDispatcher.dispatch('search-term', { term, bookKey });
  };

  /** Whether the lookup was shown in the Notebook's Dictionary tab. */
  const handleDictionary = () => {
    if (!selection || !selection.text) return false;
    // System-dictionary path: when the user has opted in via Settings →
    // Languages → Dictionaries, hand the selection to the OS instead of
    // opening the in-app popup. Exclusivity is enforced at the store
    // level (enabling system disables everything else and vice versa),
    // so a single check on the system flag is sufficient.
    if (isSystemDictionaryEnabled(useCustomDictionaryStore.getState().settings)) {
      handleSystemDictionary();
      return false;
    }
    return lookUpInApp(false);
  };

  // The System Dictionary tool hands the word to the OS whether or not System
  // Dictionary is on in the list, so Dictionary can keep the in-app ones (#6728).
  const handleSystemDictionary = () => {
    if (!selection || !selection.text) return;
    const dictSettings = useCustomDictionaryStore.getState().settings;
    // Build the macOS HUD anchor: the selection rect (so the HUD
    // appears at the original word) and the underlying paragraph's
    // text style (so AppKit re-draws the small label at the same
    // font size / colour as the original, matching the system
    // right-click → Look Up presentation).
    const rect = selection.range ? getRangeRectInWebview(selection.range) : null;
    const style = selection.range ? getRangeTextStyleInWebview(selection.range) : null;
    const word = selection.text;
    const lookup = invokeSystemDictionary(
      word,
      rect ? { rect, style: style ?? undefined } : undefined,
    );
    const capture = getDictionaryCapture();
    if (capture?.occurrence) {
      const { lang, occurrence } = capture;
      const saveLookups = dictSettings.saveLookupsToVocabulary !== false;
      void lookup.then((launched) => {
        // A marked word keeps its sentences with saving off (#7691); read
        // the mark once launched, after any change made in the meantime.
        const vocabulary = useVocabularyStore.getState();
        if (launched && (saveLookups || vocabulary.isMarked(word, lang))) {
          vocabulary.recordLookup({ word, lang, occurrence });
        }
      });
    }
    handleDismissPopupAndSelection();
  };

  // Saves the word without the dictionary popup, whether or not lookups are
  // saved: adding it is the point of the tool.
  const handleAddToVocabulary = () => {
    const capture = getDictionaryCapture();
    if (!selection?.text || !capture) return;
    useVocabularyStore.getState().recordLookup({ word: selection.text, ...capture });
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Added to vocabulary'),
      className: 'whitespace-nowrap',
      timeout: 2000,
    });
    handleDismissPopupAndSelection();
  };

  // Asks the AI context dictionary alone, so it can stay off in the dictionary
  // list and spend no tokens on everyday lookups (#7497).
  const handleContextDictionary = () => {
    if (!selection || !selection.text) return;
    lookUpInApp(true);
  };

  const openDictionaryPopup = (mode: 'all' | 'context' | 'xray') => {
    void suppressNativeSelectionHandles();
    setPopup({ kind: 'dictionary', mode, inSheet: isSheetViewport() });
  };

  // Every in-app lookup is kept for the Notebook's Dictionary tab (#7730). While
  // that tab is on screen it shows the lookup there, opens no popup over the
  // word, and returns true; the word stays selected for the toolbar.
  const lookUpInApp = (contextOnly: boolean) => {
    if (!selection?.text) return false;
    const { isDocked, setLookup } = useDictionaryDockStore.getState();
    setLookup({
      word: selection.text,
      lang: bookData.bookDoc?.metadata.language as string,
      selection: getDictionarySelection(),
      capture: getDictionaryCapture(),
      contextOnly,
    });
    if (isDocked) return true;
    openDictionaryPopup(contextOnly ? 'context' : 'all');
    return false;
  };

  // Looks the name up in the X-Ray alone: in its Notebook tab while that is on
  // screen, and then returns true, else in the dictionary popup. The tab gets
  // a popup's lookup only on Pin, so it opens later on its full list (#8228).
  const handleXRay = () => {
    if (!xrayEnabled) return false;
    if (!selection?.text) return false;
    if (useXRayStore.getState().isDocked) {
      setXRayLookup(selection.text);
      return true;
    }
    openDictionaryPopup('xray');
    return false;
  };

  // Pin to Notebook in the popup: the lookup moves into the Dictionary tab of a
  // pinned Notebook, and the word is handed back as closing the popup would.
  // From the instant dictionary that is the toolbar only with
  // keepSelectionAfterLookup, as for its later lookups into the tab (#6454).
  const handlePinDictionary = (lookup: UseDictionaryResultsArgs) => {
    const tab = lookup.xrayOnly ? 'xray' : 'dictionary';
    if (lookup.xrayOnly) setXRayLookup(lookup.word);
    else useDictionaryDockStore.getState().setLookup(lookup);
    // The Notebook shows the book the sidebar is on.
    useSidebarStore.getState().setSideBarBookKey(bookKey);
    const { setNotebookActiveTab, setNotebookPin, setNotebookVisible } =
      useNotebookStore.getState();
    setNotebookActiveTab(tab);
    setNotebookPin(true);
    setNotebookVisible(true);
    void saveSysSettings(envConfig, 'globalReadSettings', {
      ...settings.globalReadSettings,
      isNotebookPinned: true,
      notebookActiveTab: tab,
    });
    handleDismissPopupShowToolbar();
  };

  const openTranslatorPopup = (tab: 'translate' | 'syntax') => {
    if (!selection || !selection.text) return;
    void suppressNativeSelectionHandles();
    setPopup({ kind: 'translator', tab });
  };
  const handleTranslation = () => openTranslatorPopup('translate');
  const handleSyntaxAnalysis = () => openTranslatorPopup('syntax');

  // `oneTime` is required rather than defaulted: it decides whether this reads
  // the selection and stops or starts an open-ended session from it, and every
  // entry point here means the former. Defaulting it silently turned Ctrl/Cmd+R
  // into "start the book from this paragraph" (#5011).
  const handleSpeakText = async (oneTime: boolean) => {
    if (!selection || !selection.text) return;
    // TTS walks the main view's documents; a popup-window range can't seed it
    // (the toolbar button is disabled, this guards the keyboard shortcut).
    if (selection.popup) return;
    closeToolbar();
    setEditingAnnotation(null);
    eventDispatcher.dispatch('tts-speak', {
      bookKey,
      oneTime,
      // Clone so clearing the live selection below can't disturb the range
      // TTS uses to choose where to start.
      range: selection.range.cloneRange(),
      index: selection.index,
    });
    // The word was only selected to pick where to start reading; drop the
    // selection so its highlight isn't left behind once TTS begins.
    view?.deselect();
  };

  const handleStartEditAnnotation = useCallback(() => {
    closeToolbar();
  }, []);

  // Keyboard shortcuts: trigger actions only if there's an active selection and popup hidden
  useShortcuts(
    {
      onHighlightSelection: () => {
        if (!selection?.text || (selection.popup && !selection.cfi)) return false;
        handleHighlight(false, 'highlight');
        return true;
      },
      onUnderlineSelection: () => {
        if (!selection?.text || (selection.popup && !selection.cfi)) return false;
        handleHighlight(false, 'underline');
        return true;
      },
      onAnnotateSelection: () => {
        if (!selection?.text || (selection.popup && !selection.cfi)) return false;
        handleAnnotate();
        return true;
      },
      onSearchSelection: () => {
        if (!selection?.text) return false;
        handleSearch();
        return true;
      },
      onCopySelection: () => {
        if (!selection?.text) return false;
        handleCopy(false);
        return true;
      },
      onTranslateSelection: () => {
        if (!selection?.text) return false;
        handleTranslation();
        return true;
      },
      onDictionarySelection: () => {
        if (!selection?.text) return false;
        handleDictionary();
        return true;
      },
      onReadAloudSelection: () => {
        if (!selection?.text || selection.popup) return false;
        handleSpeakText(true);
        return true;
      },
    },
    [selection?.text, selection?.cfi, selection?.popup],
  );

  const selectionAnnotated = selection?.annotated;
  // A popup-window selection without a CFI (data-attribute footnotes render
  // synthesized text with no real text node in the book) can't anchor
  // anything; and TTS always needs a range in a main view document.
  const popupSelectionNoCfi = !!selection?.popup && !selection?.cfi;
  const buildToolButton = (type: AnnotationToolType) => {
    const def = annotationToolButtons.find((button) => button.type === type);
    if (!def) return null;
    const { label, Icon } = def;
    switch (type) {
      case 'copy':
        return { tooltipText: _(label), Icon, onClick: handleCopy };
      case 'copylink':
        return {
          tooltipText: _(label),
          Icon,
          onClick: handleCopyLink,
          disabled: popupSelectionNoCfi,
        };
      case 'highlight':
        return {
          tooltipText: selectionAnnotated ? _('Delete Highlight') : _(label),
          Icon: selectionAnnotated ? RiDeleteBinLine : Icon,
          onClick: handleHighlight,
          disabled: popupSelectionNoCfi,
        };
      case 'annotate':
        return {
          tooltipText: _(label),
          Icon,
          onClick: handleAnnotate,
          disabled: popupSelectionNoCfi,
        };
      case 'search':
        return { tooltipText: _(label), Icon, onClick: handleSearch };
      case 'dictionary':
        return { tooltipText: _(label), Icon, onClick: handleDictionary };
      case 'systemdictionary':
        return { tooltipText: _(label), Icon, onClick: handleSystemDictionary };
      case 'vocabulary':
        return { tooltipText: _(label), Icon, onClick: handleAddToVocabulary };
      case 'contextdictionary':
        return {
          tooltipText: _(label),
          Icon,
          onClick: handleContextDictionary,
          // Like the Context Dictionary switch in Manage Dictionaries.
          disabled: !isAIAvailable(),
        };
      case 'xray':
        if (!xrayEnabled) return null;
        return {
          tooltipText: _(label),
          Icon,
          onClick: handleXRay,
          disabled: !isXRayAvailable(),
        };
      case 'translate':
        return { tooltipText: _(label), Icon, onClick: handleTranslation };
      case 'syntax':
        return { tooltipText: _(label), Icon, onClick: handleSyntaxAnalysis };
      case 'tts':
        return {
          tooltipText: _(label),
          Icon,
          onClick: () => handleSpeakText(true),
          disabled: !!selection?.popup,
        };
      case 'share':
        return { tooltipText: _(label), Icon, onClick: handleShare };
      default:
        return null;
    }
  };

  const toolButtons = toolbarToolTypes
    .map((type) => {
      const button = buildToolButton(type);
      return button && { ...button, separatorBefore: toolbarGroupStarts.has(type) };
    })
    .filter((button): button is NonNullable<typeof button> => button !== null);

  // The lookup popups never deselect (handleDictionary and
  // handleTranslation only flip popup flags), so a genuine selection is still
  // live when one closes — return to its toolbar instead of discarding it
  // (#5213). The instant dictionary is the one exception, and the block below
  // puts its selection back so it lands on the same footing. Word Lens gloss taps and taps on an existing highlight
  // synthesize their selection with isTextSelected left false, and an empty
  // toolbar has nothing to return to: those keep the full dismiss. The
  // consuming actions are a different class by design — copy, share, search,
  // and TTS spend the selection (TTS deselects deliberately), and highlight /
  // annotate replace it with the created annotation — so they are not here.
  const handleDismissPopupShowToolbar = () => {
    clearTapLookupHighlight(bookKey);
    // The instant dictionary is the one lookup that deselects as it opens, so
    // its dismiss has to put the range back before the check below — otherwise
    // the word it just defined can never be highlighted or copied (#6213).
    // That is opt-in: by default the dismiss returns straight to reading (#6454).
    if (instantLookupDeselectedRef.current) {
      instantLookupDeselectedRef.current = false;
      if (
        viewSettings.keepSelectionAfterLookup &&
        selection &&
        restoreSelectionRange(selection.range)
      ) {
        if (selection.popup) popupRestoredRangeRef.current = selection.range.cloneRange();
        isTextSelected.current = true;
        // `quickActionHandled` rides along with the selection from here on, so a
        // later republish of it (handleHighlight stamps `annotated`) can't be
        // read as a fresh selection and re-open the lookup we just closed.
        setSelection({ ...selection, quickActionHandled: true });
      } else {
        handleDismissPopupAndSelection();
        return;
      }
    }
    if (isTextSelected.current && toolButtons.length > 0) {
      handleShowAnnotPopup();
    } else {
      handleDismissPopupAndSelection();
    }
  };

  // The range editors are fixed full-screen overlays rendered after the popups
  // and sheets, so their handles would float on top of the dictionary, the
  // translator or the note editor (#5815). They belong to the
  // toolbar: hide them while any of those is open, and let them come back with
  // the toolbar (or go with the dismiss).
  const overlaySurfaceOpen = showDictionaryPopup || showTranslatorPopup || !!noteEditorTarget;

  const noteEditorInSheet = !!noteEditorTarget?.inSheet;
  const noteEditorInPopup = !!noteEditorTarget && !noteEditorInSheet;
  const editedNoteText =
    savedNotes?.find((annotation) => annotation.id === noteEditorTarget?.annotationId)?.note || '';

  return (
    <div ref={containerRef} role='toolbar' tabIndex={-1}>
      <PageTurnHint bookKey={bookKey} contentInsets={contentInsets} hint={turnHint} />
      <PositionFollowers
        xrayEnabled={xrayEnabled}
        bookKey={bookKey}
        annotationIndex={annotationIndex}
        contentEpoch={contentEpoch}
      />
      {showDictionaryPopup &&
        selection &&
        (() => {
          const onManage = () => {
            // Dismiss so the user returns to the reader cleanly when they
            // close settings; the dictionaries sub-page in SettingsDialog
            // is enough surface for managing providers.
            handleDismissPopupAndSelection();
            setSettingsDialogBookKey(bookKey);
            setActiveSettingsItemId('settings.language.dictionaries.manage');
            setSettingsDialogOpen(true);
          };
          const shared = {
            word: selection.text,
            lang: bookData.bookDoc?.metadata.language as string,
            selection: dictionarySelection,
            capture: dictionaryCapture,
            contextOnly: popup.mode === 'context',
            xrayOnly: popup.mode === 'xray',
            onDismiss: handleDismissPopupShowToolbar,
            onManage,
          };
          if (popup.inSheet) {
            // The Notebook can pin beside the page on a short landscape screen.
            return (
              <DictionarySheet
                {...shared}
                onPin={window.innerWidth >= 640 ? handlePinDictionary : undefined}
              />
            );
          }
          if (!lookupAnchor || !dictPopupPosition) return null;
          return (
            <DictionaryPopup
              {...shared}
              position={dictPopupPosition}
              trianglePosition={lookupAnchor}
              popupWidth={dictPopupWidth}
              popupHeight={dictPopupHeight}
              cellInsets={popupInsets}
              onPin={handlePinDictionary}
            />
          );
        })()}
      {showTranslatorPopup && selection && lookupAnchor && translatorPopupPosition && (
        <TranslatorPopup
          initialTab={popup.tab}
          cfi={selection?.cfi}
          selectionRange={selection?.range}
          bookKey={bookKey}
          text={selection.text}
          position={translatorPopupPosition}
          trianglePosition={lookupAnchor}
          popupWidth={transPopupWidth}
          popupHeight={transPopupHeight}
          safeAreaInsets={growingPopupInsets}
          cellInsets={popupInsets}
          onDismiss={handleDismissPopupShowToolbar}
        />
      )}
      {noteEditorInSheet && (
        <NoteEditorSheet
          value={editedNoteText}
          onSave={handleSaveNote}
          onCancel={handleCancelNote}
        />
      )}
      {showAnnotPopup &&
        !noteEditorInSheet &&
        trianglePosition &&
        annotPopupPosition &&
        // With an empty toolbar, suppress the popup on a plain selection rather
        // than showing an empty bar. Still allow it for editing an existing
        // highlight (options), viewing its notes, or writing a new one.
        (toolButtons.length > 0 ||
          highlightOptionsVisible ||
          annotationNotes.length > 0 ||
          noteEditorInPopup) && (
          <AnnotationPopup
            bookKey={bookKey}
            isVertical={viewSettings.vertical}
            buttons={toolButtons}
            notes={annotationNotes}
            onEditNote={handleEditNote}
            noteEditor={
              noteEditorInPopup
                ? { value: editedNoteText, onSave: handleSaveNote, onCancel: handleCancelNote }
                : null
            }
            position={annotPopupPosition}
            trianglePosition={trianglePosition}
            highlightOptionsVisible={highlightOptionsVisible}
            selectedStyle={selectedStyle}
            selectedColor={selectedColor}
            popupWidth={annotPopupWidth}
            popupHeight={annotPopupHeight}
            toolbarColumns={toolbarGrid.rows > 1 ? toolbarGrid.columns : undefined}
            globalToggleAvailable={globalToggleAvailable}
            globalToggleActive={globalToggleActive}
            onToggleGlobal={handleToggleGlobal}
            onHighlight={handleHighlight}
            onDismiss={noteEditorTarget ? handleCancelNote : handleDismissPopupAndSelection}
          />
        )}
      {!editingAnnotation &&
        !overlaySurfaceOpen &&
        selection?.handlesSuppressed &&
        selection.range && (
          <SelectionRangeEditor
            bookKey={bookKey}
            isVertical={viewSettings.vertical}
            selection={selection}
            handleColor={selectedColor}
            onDragTo={dragSelectionTo}
            onStartDrag={handleStartEditAnnotation}
            noteAutoTurnPoint={noteAutoTurnPoint}
            cancelAutoTurn={cancelAutoTurn}
            onAutoTurn={onAutoTurn}
          />
        )}
      {editingAnnotation && editingAnnotation.color && selection && !overlaySurfaceOpen && (
        <AnnotationRangeEditor
          // The editor latches its annotation on mount; going straight from
          // one highlight to another must not reuse it.
          key={editingAnnotation.id}
          bookKey={bookKey}
          isVertical={viewSettings.vertical}
          annotation={editingAnnotation}
          selection={selection}
          handleColor={selectedColor}
          externalDragPoint={externalDragPoint}
          getAnnotationText={getAnnotationText}
          setSelection={setSelection}
          onStartEdit={handleStartEditAnnotation}
          noteAutoTurnPoint={noteAutoTurnPoint}
          cancelAutoTurn={cancelAutoTurn}
          onAutoTurn={onAutoTurn}
        />
      )}
      <AnnotationFileActions bookKey={bookKey} />
    </div>
  );
};

export default Annotator;
