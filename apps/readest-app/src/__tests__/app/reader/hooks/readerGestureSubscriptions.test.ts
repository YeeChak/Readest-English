// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useAutoScroll } from '@/app/reader/hooks/useAutoScroll';
import { useBrightnessGesture } from '@/app/reader/hooks/useBrightnessGesture';
import { useCapturedTurn } from '@/app/reader/hooks/useCapturedTurn';
import { useMouseEvent, useTouchEvent } from '@/app/reader/hooks/useIframeEvents';
import { useMiddleClickAutoscroll } from '@/app/reader/hooks/useMiddleClickAutoscroll';
import { usePagination } from '@/app/reader/hooks/usePagination';
import { useUICSS } from '@/hooks/useUICSS';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { FoliateView } from '@/types/view';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

const book = 'book-1';
const viewRef = { current: null };
const containerRef = { current: null };
const initialState = useReaderStore.getState();
const initialSettings = useSettingsStore.getState();

afterEach(() => {
  cleanup();
  useReaderStore.setState(initialState, true);
  useSettingsStore.setState(initialSettings, true);
});

test('unrelated reader updates skip the combined FoliateViewer gesture hooks', () => {
  const fullStoreRender = vi.fn();
  const viewerRender = vi.fn();
  renderHook(() => {
    useReaderStore();
    fullStoreRender();
  });
  renderHook(() => {
    useReaderStore((s) => s.getViewState(book));
    useUICSS(book);
    useAutoScroll(book, viewRef);
    useBrightnessGesture(book, containerRef);
    const { handlePageFlip } = usePagination(book, viewRef, containerRef);
    useMouseEvent(book, handlePageFlip);
    useTouchEvent(book);
    useMiddleClickAutoscroll(book, viewRef, containerRef);
    useCapturedTurn(book, viewRef);
    viewerRender();
  });
  fullStoreRender.mockClear();
  viewerRender.mockClear();

  // Separate acts prevent React from batching the writes into a single commit.
  for (let i = 0; i < 25; i++) {
    act(() => initialState.setBottomBarTab(i % 2 ? 'font' : 'progress'));
    act(() => initialState.setView('other-book', {} as FoliateView));
  }
  expect(fullStoreRender).toHaveBeenCalledTimes(50);
  expect(viewerRender).not.toHaveBeenCalled();
  act(() => initialState.setHoveredBookKey(book));
  expect(viewerRender).toHaveBeenCalledTimes(1);
  act(() => initialState.setHoveredBookKey(null));
  expect(viewerRender).toHaveBeenCalledTimes(2);
});

test('UI CSS mounts once, prefers book CSS, restores global CSS and cleans up', () => {
  const rendered = vi.fn();
  const styles = () => document.head.querySelectorAll('style').length;
  const before = styles();
  const { unmount } = renderHook(() => {
    useUICSS(book);
    rendered();
  });
  expect(rendered).toHaveBeenCalledTimes(1);
  expect(styles()).toBe(before + 1);
  act(() =>
    useSettingsStore.setState(({ settings }) => ({
      settings: {
        ...settings,
        globalViewSettings: {
          ...settings.globalViewSettings,
          userUIStylesheet: 'foliate-view { color: red }',
        },
      },
    })),
  );
  expect(document.head.textContent).toContain('#foliate-view-book-1 { color: red }');
  act(() =>
    useReaderStore.setState(({ viewStates }) => ({
      viewStates: {
        [book]: {
          viewSettings: { userUIStylesheet: 'foliate-view { color: blue }' },
        } as (typeof viewStates)[string],
      },
    })),
  );
  expect(document.head.textContent).toContain('#foliate-view-book-1 { color: blue }');
  expect(styles()).toBe(before + 1);
  act(() => useReaderStore.setState({ viewStates: {} }));
  expect(document.head.textContent).toContain('#foliate-view-book-1 { color: red }');
  unmount();
  expect(styles()).toBe(before);
});

test('each hook reacts to its own view changes without the outer viewer subscription', () => {
  const hooks = {
    capture: () => useCapturedTurn(book, viewRef),
    pagination: () => usePagination(book, viewRef, containerRef),
    mouse: () => useMouseEvent(book, vi.fn()),
    touch: () => useTouchEvent(book),
    scroll: () => useAutoScroll(book, viewRef),
    brightness: () => useBrightnessGesture(book),
    middle: () => useMiddleClickAutoscroll(book, viewRef, containerRef),
    css: () => useUICSS(book),
  };
  const renders = vi.fn();
  for (const [name, useGesture] of Object.entries(hooks)) {
    renderHook(() => {
      useGesture();
      renders(name);
    });
  }
  renders.mockClear();
  const view = { renderer: document.createElement('div') } as unknown as FoliateView;
  act(() => initialState.setView(book, view));
  expect(renders).toHaveBeenCalledWith('capture');
  expect(renders).toHaveBeenCalledWith('brightness');
  renders.mockClear();
  act(() => initialState.setViewInited(book, true));
  expect(renders).toHaveBeenCalledWith('scroll');
  renders.mockClear();
  act(() =>
    useReaderStore.setState(({ viewStates }) => ({
      viewStates: {
        [book]: {
          ...viewStates[book]!,
          viewSettings: {
            scrolled: true,
            volumeKeysToFlip: true,
            userUIStylesheet: 'foliate-view { opacity: 0.96 }',
          },
        } as (typeof viewStates)[string],
      },
    })),
  );
  for (const name of ['scroll', 'brightness', 'middle', 'pagination', 'css']) {
    expect(renders).toHaveBeenCalledWith(name);
  }
  expect(document.head.textContent).toContain('#foliate-view-book-1 { opacity: 0.96 }');
  renders.mockClear();
  act(() => initialState.setHoveredBookKey(book));
  for (const name of ['mouse', 'touch', 'pagination']) {
    expect(renders).toHaveBeenCalledWith(name);
  }
});
