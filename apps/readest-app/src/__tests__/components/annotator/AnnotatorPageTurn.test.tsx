// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { useFeatureFlagsStore } from '@/store/featureFlagsStore';
import { clearBookProgress, setBookProgress, useBookProgress } from '@/store/readerProgressStore';
import type { BookProgress } from '@/types/book';
import { NOTE_PREFIX } from '@/types/view';
import { eventDispatcher } from '@/utils/event';
import type { TextSelection } from '@/utils/sel';

// A page turn writes the book's progress. Annotator draws the new page's highlights and the sync
// hooks that push the reading position follow it, but Annotator itself, with its popups and
// toolbars, must not re-render on each turn.

const h = vi.hoisted(() => ({
  appService: {
    isAndroidApp: true,
    isMobile: true,
    getCoverImageBlobUrl: () => new Promise<string>((resolve) => (h.cover = resolve)),
  },
  config: {
    booknotes: [
      {
        id: 'a1',
        type: 'annotation',
        cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
        style: 'highlight',
        color: 'yellow',
        text: 'hello',
        note: '',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    viewSettings: {},
  },
  viewSettings: {
    annotationToolbarItems: ['copy'] as string[],
    noteExportConfig: {},
    copyToNotebook: false,
    rtl: false,
    vertical: false,
  },
  view: Object.assign(new EventTarget(), {
    addAnnotation: vi.fn(),
    deselect: () => {},
    getCFI: () => 'epubcfi(/6/4!/4/2,/1:0,/1:9)',
    renderer: {
      getContents: vi.fn((): { index: number; overlayer?: object }[] => []),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  }),
  renders: 0,
  followers: 0,
  // What the X-Ray names follow: the page and the text's rewrites (#8015).
  xrayNames: [] as { location?: string; contentEpoch: number }[],
  setSelection: null as null | ((selection: TextSelection) => void),
  buttons: [] as { tooltipText: string; onClick: () => void }[],
  cover: null as null | ((url: string) => void),
}));

const settings = {
  globalReadSettings: {
    highlightStyle: 'highlight',
    highlightStyles: { highlight: 'yellow', underline: 'green', squiggly: 'blue' },
  },
};

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: null, user: null }) }));

vi.mock('@/hooks/useShortcuts', () => ({ default: () => {} }));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: h.appService }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (value: number) => value,
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    () => ({
      settings,
      setSettingsDialogBookKey: vi.fn(),
      setSettingsDialogOpen: vi.fn(),
      setActiveSettingsItemId: vi.fn(),
    }),
    { getState: () => ({ settings }) },
  ),
}));

vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({
    isDarkMode: false,
    themeCode: { bg: '#fff', fg: '#000', primary: '#00f' },
  }),
}));

vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: () => h.config,
    setConfig: vi.fn(),
    saveConfig: vi.fn(),
    getBookData: () => ({
      book: { title: 'My Book', format: 'EPUB', primaryLanguage: 'en' },
      bookDoc: { metadata: { language: 'en' }, toc: [] },
      isFixedLayout: false,
    }),
    updateBooknotes: vi.fn(),
  };
  return {
    useBookDataStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => h.view,
    getViewsById: () => [],
    getViewSettings: () => h.viewSettings,
  };
  return {
    useReaderStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/store/notebookStore', () => ({
  useNotebookStore: () => ({
    setNotebookVisible: vi.fn(),
    setNotebookActiveTab: vi.fn(),
    setNotebookNewAnnotation: vi.fn(),
    setNotebookNewHighlightIds: vi.fn(),
  }),
}));

vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({ clearBooknotesNav: vi.fn(), isSideBarVisible: false }),
}));

vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: () => ({
    loadCustomDictionaries: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('@/store/deviceStore', () => ({
  useDeviceControlStore: () => ({ listenToNativeTouchEvents: vi.fn() }),
}));

vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: vi.fn() }),
}));

vi.mock('@/app/reader/hooks/useNotesSync', () => ({ useNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useReadwiseSync', () => ({ useReadwiseSync: () => {} }));
vi.mock('@/app/reader/hooks/usePageboundSync', () => ({
  usePageboundSync: (key: string) => {
    h.followers++;
    useBookProgress(key);
  },
}));
vi.mock('@/app/reader/hooks/useNotionSync', () => ({ useNotionSync: () => {} }));
vi.mock('@/app/reader/hooks/useXRayNames', () => ({
  useXRayNames: (_key: string, _view: unknown, location?: string, contentEpoch = 0) => {
    h.xrayNames.push({ location, contentEpoch });
  },
}));
vi.mock('@/app/reader/hooks/useRendererInputListeners', () => ({
  useRendererInputListeners: () => {},
}));

vi.mock('@/app/reader/hooks/useTextSelector', () => ({
  useTextSelector: (_key: string, _insets: unknown, setSelection: (s: TextSelection) => void) => {
    h.renders++;
    h.setSelection = setSelection;
    return {
      isTextSelected: { current: false },
      isInstantAnnotating: { current: false },
      handleScroll: vi.fn(),
      handleTouchStart: vi.fn(),
      handleTouchMove: vi.fn(),
      handleTouchEnd: vi.fn(),
      handleMouseDown: vi.fn(),
      handlePointerDown: vi.fn(),
      handlePointerMove: vi.fn(),
      handleNativeTouchMove: vi.fn(),
      handlePointerCancel: vi.fn(),
      handlePointerUp: vi.fn(),
      handleDoubleClick: vi.fn(),
      handleSelectionchange: vi.fn(),
      handleShowPopup: vi.fn(),
      handleUpToPopup: vi.fn(),
      handleContextmenu: vi.fn(),
      dragSelectionTo: vi.fn(),
      suppressNativeSelectionHandles: vi.fn(),
      noteAutoTurnPoint: { current: null },
      cancelAutoTurn: vi.fn(),
      onAutoTurn: vi.fn(),
    };
  },
}));

// happy-dom lays nothing out, so the real popup positioning bails on a zero rect
// and the toolbar never renders. Feed it fixed anchor points instead.
vi.mock('@/utils/sel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/sel')>();
  return {
    ...actual,
    getPosition: () => ({ point: { x: 120, y: 200 }, dir: 'up' as const }),
    getPopupPosition: () => ({ point: { x: 120, y: 140 }, dir: 'up' as const }),
  };
});

vi.mock('@/services/transformService', () => ({
  transformContent: ({ content }: { content: string }) => Promise.resolve(content),
}));

vi.mock('@/utils/clipboard', () => ({
  writeTextToClipboard: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/app/reader/components/annotator/AnnotationRangeEditor', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/SelectionRangeEditor', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/AnnotationPopup', () => ({
  default: ({ buttons }: { buttons: typeof h.buttons }) => {
    h.buttons = buttons;
    return null;
  },
}));
vi.mock('@/app/reader/components/annotator/DictionaryPopup', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/DictionarySheet', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/TranslatorPopup', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/ExportMarkdownDialog', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/ImportAnnotationsDialog', () => ({
  default: () => null,
}));

import Annotator from '@/app/reader/components/annotator/Annotator';

const renderAnnotator = () =>
  render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);

const turnTo = (location: string, page: number, sectionLabel = 'Chapter 2') =>
  act(() =>
    setBookProgress('book-1', {
      location,
      page,
      sectionHref: 'ch2.xhtml',
      sectionLabel,
    } as BookProgress),
  );

describe('Annotator on a page turn', () => {
  afterEach(() => {
    cleanup();
    useFeatureFlagsStore.setState({ flags: {} });
    h.xrayNames.length = 0;
    clearBookProgress('book-1');
    vi.clearAllMocks();
  });

  test('restores live highlights and note bubbles on preload, even without a relocate', () => {
    const original = h.config.booknotes;
    const note = { ...original[0]!, id: 'n2', style: '', note: 'margin note' };
    const createOverlay = (index: number) =>
      h.view.dispatchEvent(new CustomEvent('create-overlay', { detail: { index } }));
    try {
      renderAnnotator();
      // The listener is bound once. A sync can replace the array between two loads.
      h.config.booknotes = [note];
      createOverlay(0);
      expect(h.view.addAnnotation).not.toHaveBeenCalled();
      createOverlay(1);
      expect(h.view.addAnnotation.mock.calls).toEqual([
        [{ ...note, value: NOTE_PREFIX + note.cfi }],
      ]);

      h.config.booknotes = original;
      createOverlay(1);
      expect(h.view.addAnnotation).toHaveBeenLastCalledWith(original[0]);
      expect(h.view.addAnnotation).toHaveBeenCalledTimes(2);
    } finally {
      h.config.booknotes = original;
    }
  });

  test('catches up once if multiple chunks already have overlays before the listener binds', () => {
    h.view.renderer.getContents.mockReturnValueOnce([
      { index: 1, overlayer: {} },
      { index: 1, overlayer: {} },
    ]);
    renderAnnotator();
    expect(h.view.addAnnotation.mock.calls).toEqual([[h.config.booknotes[0]]]);
  });

  test('isolates a rejected highlight anchor without losing the note bubble', async () => {
    const original = h.config.booknotes;
    const error = new Error('stale range');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const note = { ...original[0]!, note: 'also has a note' };
      h.config.booknotes = [note];
      h.view.addAnnotation.mockRejectedValueOnce(error);
      renderAnnotator();
      h.view.dispatchEvent(new CustomEvent('create-overlay', { detail: { index: 1 } }));
      await Promise.resolve();
      expect(warn).toHaveBeenCalledWith('Failed to restore annotation', error);
      expect(h.view.addAnnotation).toHaveBeenLastCalledWith({
        ...note,
        value: NOTE_PREFIX + note.cfi,
      });
    } finally {
      warn.mockRestore();
      h.config.booknotes = original;
    }
  });

  test("draws the page's highlights without re-rendering itself", () => {
    turnTo('epubcfi(/6/2!/4,/2/1:0,/8/1:9)', 1);
    renderAnnotator();
    const { renders, followers } = h;
    h.view.addAnnotation.mockClear();

    turnTo('epubcfi(/6/4!/4,/2/1:0,/8/1:9)', 2);

    expect(h.view.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    expect(h.followers).toBeGreaterThan(followers);
    expect(h.renders).toBe(renders);
  });

  // Marking a word Mastered removes its hint and the lines below move up, but the
  // section keeps its size, so foliate never redraws the highlights drawn there.
  test("redraws the page's highlights when its Word Lens hints change", async () => {
    vi.useFakeTimers();
    try {
      turnTo('epubcfi(/6/4!/4,/2/1:0,/8/1:9)', 2);
      renderAnnotator();
      h.view.addAnnotation.mockClear();

      await act(async () => {
        await eventDispatcher.dispatch('wordlens-glosses-changed', { bookKey: 'book-1' });
        vi.advanceTimersByTime(150);
      });

      expect(h.view.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    } finally {
      vi.useRealTimers();
    }
  });

  test('follows page locations only while the X-Ray module is enabled', () => {
    turnTo('epubcfi(/6/4!/4,/2/1:0,/8/1:9)', 2);
    renderAnnotator();
    expect(h.xrayNames).toHaveLength(0);
    act(() => useFeatureFlagsStore.getState().setFlag('xray', true));
    expect(h.xrayNames.at(-1)?.location).toBe('epubcfi(/6/4!/4,/2/1:0,/8/1:9)');
    act(() => useFeatureFlagsStore.getState().setFlag('xray', false));
    const calls = h.xrayNames.length;
    turnTo('epubcfi(/6/4!/4,/10/1:0,/16/1:9)', 3);
    expect(h.xrayNames).toHaveLength(calls);
  });

  // #8015: the names the X-Ray knows stop at the page, and Word Lens rewrites
  // the text they are underlined in.
  test('hands the X-Ray names the page, and a Word Lens rewrite', async () => {
    useFeatureFlagsStore.getState().setFlag('xray', true);
    vi.useFakeTimers();
    try {
      turnTo('epubcfi(/6/4!/4,/2/1:0,/8/1:9)', 2);
      renderAnnotator();
      turnTo('epubcfi(/6/4!/4,/10/1:0,/16/1:9)', 3);
      expect(h.xrayNames.at(-1)).toEqual({
        location: 'epubcfi(/6/4!/4,/10/1:0,/16/1:9)',
        contentEpoch: 0,
      });

      await act(async () => {
        await eventDispatcher.dispatch('wordlens-glosses-changed', { bookKey: 'book-1' });
        vi.advanceTimersByTime(150);
      });
      expect(h.xrayNames.at(-1)?.contentEpoch).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
