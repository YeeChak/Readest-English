import { Profiler } from 'react';
import { act, render, cleanup } from '@testing-library/react';
import { vi, test, expect, afterEach } from 'vitest';
import Reader from '@/app/reader/components/Reader';
import HeaderBar from '@/app/reader/components/HeaderBar';
import { useReaderStore as store } from '@/store/readerStore';

vi.mock('@/store/settingsStore', async () => {
  const { create } = await import('zustand');
  return {
    useSettingsStore: create(() => ({
      settings: {
        globalReadSettings: {
          highlightStyle: 'highlight',
          highlightStyles: { highlight: 'yellow' },
        },
      },
    })),
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
vi.mock('@/hooks/useLibrary', () => ({ useLibrary: () => ({ libraryLoaded: false }) }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({}) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: vi.fn() }));
vi.mock('@/app/reader/hooks/useScreenBrightness', () => ({ useScreenBrightness: vi.fn() }));
vi.mock('@/hooks/useTransferQueue', () => ({ useTransferManager: vi.fn() }));
vi.mock('@/utils/open', () => ({ interceptWindowOpen: vi.fn() }));
vi.mock('@/styles/fonts', () => ({ mountAdditionalFonts: vi.fn() }));
vi.mock('@/app/reader/components/ReaderContent', () => ({ default: () => null }));
vi.mock('@/app/reader/components/ViewMenu', () => ({ default: () => null }));
vi.mock('@/app/reader/components/SyncInfoDialog', () => ({ default: () => null }));
vi.mock('@/app/reader/components/BookmarkToggler', () => ({ default: () => null }));
vi.mock('@/app/reader/components/SidebarToggler', () => ({ default: () => null }));
vi.mock('@/app/reader/components/NotebookToggler', () => ({ default: () => null }));
vi.mock('@/app/reader/components/TranslationToggler', () => ({ default: () => null }));
vi.mock('@/app/reader/components/DuoBookModeToggler', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/QuickActionMenu', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/AnnotationTools', () => ({
  annotationToolQuickActions: [{ Icon: () => null }],
}));
afterEach(() => {
  cleanup();
  store.setState(store.getInitialState(), true);
  vi.unstubAllGlobals();
});
test('Reader and HeaderBar ignore ribbon changes but subscribe to hover', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const insets = { top: 0, bottom: 0, left: 0, right: 0 };
  const renders = vi.fn();
  render(
    <>
      <Profiler id='reader' onRender={renders}>
        <Reader />
      </Profiler>
      <Profiler id='header' onRender={renders}>
        <HeaderBar
          bookKey='book'
          bookTitle='Test'
          isTopLeft
          isHoveredAnim={false}
          gridInsets={insets}
          screenInsets={insets}
          onCloseBook={vi.fn()}
          onGoToLibrary={vi.fn()}
        />
      </Profiler>
    </>,
  );
  renders.mockClear();
  act(() =>
    store.setState({
      viewStates: {
        book: { ribbonVisible: true } as ReturnType<typeof store.getState>['viewStates'][string],
      },
    }),
  );
  expect(renders).not.toHaveBeenCalled();
  act(() => store.getState().setHoveredBookKey('book'));
  expect(new Set(renders.mock.calls.map(([id]) => id))).toEqual(new Set(['reader', 'header']));
});
