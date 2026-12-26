// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MobileFooterBar from '@/app/reader/components/footerbar/MobileFooterBar';
import { clearBookProgress, setBookProgress } from '@/store/readerProgressStore';
import { useSidebarStore } from '@/store/sidebarStore';
import type { BookProgress } from '@/types/book';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isAndroidApp: true, isMobileApp: true } }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    hoveredBookKey: 'book-1',
    getView: () => ({ history: { canGoBack: true, canGoForward: true } }),
    getViewState: () => ({}),
    getProgress: () => null,
    getViewSettings: () => null,
  }),
}));

const initialSidebar = useSidebarStore.getState();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearBookProgress('book-1');
  useSidebarStore.setState(initialSidebar, true);
});

const renderBar = (width: number, inset: number) => {
  vi.stubGlobal('innerWidth', width);
  const navigationHandlers = {
    onPrevPage: vi.fn(),
    onNextPage: vi.fn(),
    onPrevSection: vi.fn(),
    onNextSection: vi.fn(),
    onGoBack: vi.fn(),
    onGoForward: vi.fn(),
    onProgressChange: vi.fn(),
  };
  const onSetActionTab = vi.fn();
  setBookProgress('book-1', { pageinfo: { current: 4, total: 10 } } as BookProgress);
  const result = render(
    <MobileFooterBar
      bookKey='book-1'
      actionTab='progress'
      progressFraction={0.5}
      progressValid
      gridInsets={{ top: 0, bottom: inset, left: 0, right: 0 }}
      forceMobileLayout={width >= 640}
      navigationHandlers={navigationHandlers}
      onSetActionTab={onSetActionTab}
      onSpeakText={vi.fn()}
    />,
  );
  const bar = result.getByRole('button', { name: 'Speak' }).parentElement!;
  return { ...result, bar, navigationHandlers, onSetActionTab };
};

it('keeps all mobile actions reachable and anchors the panels above the Android gesture area', () => {
  const { bar, container, getByRole, navigationHandlers, onSetActionTab } = renderBar(320, 24);
  expect(bar.style.paddingBottom).toBe('calc(max(env(safe-area-inset-bottom, 0px), 24px) + 8px)');
  expect(bar.classList.contains('[&>button]:w-[48px]!')).toBe(true);
  for (const tab of ['progress', 'color', 'font']) {
    const panel = container.querySelector<HTMLElement>(`.footerbar-${tab}-mobile`)!;
    expect(panel.style.bottom).toBe('100%');
  }
  for (const button of within(bar).getAllByRole('button')) fireEvent.click(button);
  expect(onSetActionTab.mock.calls.flat()).toEqual(['toc', 'color', 'progress', 'font', 'tts']);

  const navigation = getByRole('button', { name: 'Next Page' }).parentElement!;
  expect(navigation.classList.contains('@min-[264px]:grid-cols-6')).toBe(true);
  expect(navigation.classList.contains('grid-cols-3')).toBe(true);
  for (const [label, handler] of [
    ['Previous Section', navigationHandlers.onPrevSection],
    ['Previous Page', navigationHandlers.onPrevPage],
    ['Go Back', navigationHandlers.onGoBack],
    ['Go Forward', navigationHandlers.onGoForward],
    ['Next Page', navigationHandlers.onNextPage],
    ['Next Section', navigationHandlers.onNextSection],
  ] as const) {
    fireEvent.click(within(navigation).getByRole('button', { name: label }));
    expect(handler).toHaveBeenCalledOnce();
  }
  const jump = getByRole('textbox', { name: 'Go to Page' });
  expect(jump.parentElement?.classList.contains('h-[44px]')).toBe(true);
  fireEvent.change(getByRole('slider', { name: 'Reading Progress' }), { target: { value: '80' } });
  expect(navigationHandlers.onProgressChange).toHaveBeenCalledWith(80);
});

it('keeps tablet portrait controls when a pinned table of contents already occupies the side', () => {
  useSidebarStore.setState({ isSideBarVisible: true, isSideBarPinned: true });
  const { bar, onSetActionTab } = renderBar(800, 0);
  expect(bar.classList.contains('sm:hidden')).toBe(false);
  for (const button of within(bar).getAllByRole('button')) fireEvent.click(button);
  expect(onSetActionTab.mock.calls.flat()).toEqual(['color', 'progress', 'font', 'tts']);
});
