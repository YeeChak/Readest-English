// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

// Real deviceStore + eventDispatcher; only the native bridge boundary is mocked
// so we can observe the interceptKeys({ volumeKeys }) calls the store makes.
const h = vi.hoisted(() => ({
  appService: { isMobileApp: true } as { isMobileApp: boolean },
  viewSettings: { volumeKeysToFlip: true } as Record<string, unknown> | null,
  viewState: { inited: true } as Record<string, unknown> | null,
  hoveredBookKey: null as string | null,
  settingsState: {
    settings: { hardwarePageTurner: undefined },
    isSettingsDialogOpen: false,
  },
}));

vi.mock('@/utils/bridge', () => ({
  interceptKeys: vi.fn(),
  getScreenBrightness: vi.fn(),
  setScreenBrightness: vi.fn(),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: h.appService }),
}));
vi.mock('@/store/readerStore', () => {
  const getState = () => ({
    getViewSettings: () => h.viewSettings,
    getViewState: () => h.viewState,
    hoveredBookKey: h.hoveredBookKey,
    setHoveredBookKey: vi.fn(),
  });
  return {
    useReaderStore: Object.assign(
      (selector: (state: ReturnType<typeof getState>) => unknown) => selector(getState()),
      { getState },
    ),
  };
});
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({ getBookData: () => ({}) })),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    (selector?: (s: typeof h.settingsState) => unknown) =>
      selector ? selector(h.settingsState) : h.settingsState,
    { getState: () => h.settingsState },
  ),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: Object.assign(() => ({}), { getState: () => ({ sideBarBookKey: 'book-1' }) }),
}));

import { interceptKeys } from '@/utils/bridge';
import { eventDispatcher } from '@/utils/event';
import { useDeviceControlStore } from '@/store/deviceStore';
import { usePagination } from '@/app/reader/hooks/usePagination';
import { hasReaderOverlay, subscribeReaderOverlays } from '@/app/reader/utils/readerOverlay';
import type { FoliateView } from '@/types/view';

const BOOK_KEY = 'book-1';

const setup = () => {
  const viewRef = { current: null };
  const containerRef = { current: null };
  return renderHook(() => usePagination(BOOK_KEY, viewRef, containerRef));
};

const makeView = () => ({
  renderer: { scrolled: false },
  book: { dir: 'ltr' as const },
  next: vi.fn(),
  prev: vi.fn(),
});

const setupWithView = (view: ReturnType<typeof makeView>) => {
  const viewRef = { current: view as unknown as FoliateView };
  const containerRef = { current: null };
  return renderHook(() => usePagination(BOOK_KEY, viewRef, containerRef));
};

const pressVolumeKey = async (keyName: 'VolumeUp' | 'VolumeDown') => {
  await act(async () => {
    await eventDispatcher.dispatch('native-key-down', { keyName });
  });
};

const emitPlayback = async (state: string, bookKey = BOOK_KEY) => {
  await act(async () => {
    await eventDispatcher.dispatch('tts-playback-state', { bookKey, state });
  });
};

beforeEach(() => {
  useDeviceControlStore.setState({
    volumeKeysIntercepted: false,
    volumeKeysInterceptionCount: 0,
    pageTurnerKeysIntercepted: false,
    pageTurnerKeysInterceptionCount: 0,
  });
  vi.clearAllMocks();
  h.appService = { isMobileApp: true };
  h.viewSettings = { volumeKeysToFlip: true };
  h.viewState = { inited: true };
  h.hoveredBookKey = null;
  h.settingsState.isSettingsDialogOpen = false;
});

afterEach(() => {
  cleanup();
});

describe('usePagination volume keys with reader controls (#7246)', () => {
  test.each([
    'book-1',
    'other-book',
  ])('releases interception for visible toolbars (%s) and restores it when hidden', async (hoveredBookKey) => {
    const view = makeView();
    const { rerender } = setupWithView(view);
    h.hoveredBookKey = hoveredBookKey;
    rerender();

    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
    await pressVolumeKey('VolumeUp');
    await pressVolumeKey('VolumeDown');
    expect(view.prev).not.toHaveBeenCalled();
    expect(view.next).not.toHaveBeenCalled();

    h.hoveredBookKey = '';
    rerender();
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
    await pressVolumeKey('VolumeDown');
    expect(view.next).toHaveBeenCalledOnce();
  });

  test('does not page before the toolbar visibility rerender', async () => {
    const view = makeView();
    setupWithView(view);
    h.hoveredBookKey = BOOK_KEY;
    await pressVolumeKey('VolumeDown');
    expect(view.next).not.toHaveBeenCalled();
  });

  test('releases volume keys for Settings even after toolbars are hidden', async () => {
    const view = makeView();
    const { rerender } = setupWithView(view);
    h.settingsState.isSettingsDialogOpen = true;
    rerender();
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
    await pressVolumeKey('VolumeDown');
    expect(view.next).not.toHaveBeenCalled();

    h.settingsState.isSettingsDialogOpen = false;
    rerender();
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  test.each([
    '<dialog open></dialog>',
    '<dialog class="modal modal-open"></dialog>',
    '<div role="dialog" aria-modal="true"></div>',
    '<button aria-haspopup="menu" aria-expanded="true"></button>',
    '<div data-capture-blocking-overlay="true"></div>',
  ])('releases and restores volume keys around an overlay: %s', async (markup) => {
    const view = makeView();
    setupWithView(view);
    const host = document.createElement('div');
    try {
      await act(async () => {
        host.innerHTML = markup;
        document.body.append(host);
      });
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
      await pressVolumeKey('VolumeUp');
      await pressVolumeKey('VolumeDown');
      expect(view.prev).not.toHaveBeenCalled();
      expect(view.next).not.toHaveBeenCalled();

      await act(async () => host.remove());
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
      await pressVolumeKey('VolumeDown');
      expect(view.next).toHaveBeenCalledOnce();
    } finally {
      host.remove();
    }
  });

  test('ignores closed overlays and tracks menu state changes without remounting', async () => {
    const menu = document.createElement('button');
    menu.setAttribute('aria-haspopup', 'menu');
    menu.setAttribute('aria-expanded', 'false');
    document.body.append(menu);
    try {
      setup();
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
      await act(async () => menu.setAttribute('aria-expanded', 'true'));
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
      await act(async () => menu.setAttribute('aria-expanded', 'false'));
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
    } finally {
      menu.remove();
    }
  });

  test('shares overlay checks across presses and never misses a same-task edit', async () => {
    const host = document.createElement('div');
    host.innerHTML = '<dialog></dialog><section><div role="alert">Offline</div></section>';
    document.body.append(host);
    const dialog = host.querySelector('dialog')!;
    const container = host.querySelector('section')!;
    const changed = vi.fn();
    const stop = subscribeReaderOverlays(changed);
    const one = vi.spyOn(document, 'querySelector');
    const all = vi.spyOn(document, 'querySelectorAll');
    try {
      expect(hasReaderOverlay()).toBe(false);
      one.mockClear();
      all.mockClear();
      // Class changes deliberately do not trigger the shared observer.
      dialog.classList.add('modal-open');
      expect(hasReaderOverlay()).toBe(true);
      dialog.classList.remove('modal-open');
      expect(hasReaderOverlay()).toBe(false);
      container.className = 'fixed inset-0';
      expect(hasReaderOverlay()).toBe(true);
      container.className = '';
      expect(hasReaderOverlay()).toBe(false);
      expect(one).not.toHaveBeenCalled();
      expect(all).not.toHaveBeenCalled();

      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('data-state', 'open');
      host.append(menu);
      expect(hasReaderOverlay()).toBe(true);
      menu.setAttribute('data-state', 'closed');
      expect(hasReaderOverlay()).toBe(false);
      await Promise.resolve();
      expect(changed).toHaveBeenCalledOnce();
      menu.setAttribute('data-state', 'open');
      await Promise.resolve();
      expect(changed).toHaveBeenCalledTimes(2);
      expect(hasReaderOverlay()).toBe(true);
      menu.remove();
      expect(hasReaderOverlay()).toBe(false);
    } finally {
      stop();
      one.mockRestore();
      all.mockRestore();
      host.remove();
    }
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(2);
  });

  test('ignores page counters but notices a nested toast arriving and leaving', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const changed = vi.fn();
    const unsubscribe = subscribeReaderOverlays(changed);
    try {
      host.textContent = '1';
      await Promise.resolve();
      host.innerHTML = '<span>2 <b>/ 30</b></span>';
      await Promise.resolve();
      expect(changed).not.toHaveBeenCalled();
      host.innerHTML = '<div><span data-capture-invalidating-overlay="true">Saved</span></div>';
      await Promise.resolve();
      expect(changed).toHaveBeenCalledOnce();
      host.remove();
      await Promise.resolve();
      expect(changed).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      host.remove();
    }
  });

  test('updates the hardware keys as a mounted reading surface becomes a modal', async () => {
    const panel = document.createElement('div');
    panel.setAttribute('role', 'dialog');
    document.body.append(panel);
    try {
      setup();
      const intercepted = () => useDeviceControlStore.getState().volumeKeysIntercepted;
      expect(intercepted()).toBe(true);
      await act(async () => panel.setAttribute('aria-modal', 'true'));
      expect(intercepted()).toBe(false);
      await act(async () => panel.setAttribute('data-reading-surface', 'paragraph'));
      expect(intercepted()).toBe(true);
      await act(async () => panel.removeAttribute('data-reading-surface'));
      expect(intercepted()).toBe(false);
      await act(async () => panel.removeAttribute('aria-modal'));
      expect(intercepted()).toBe(true);
    } finally {
      panel.remove();
    }
  });

  test('does not intercept on mount or advance paragraphs with controls already open', async () => {
    h.hoveredBookKey = BOOK_KEY;
    h.viewSettings = { volumeKeysToFlip: true, paragraphMode: { enabled: true } };
    const next = vi.fn();
    eventDispatcher.on('paragraph-next', next);
    try {
      setup();
      expect(interceptKeys).not.toHaveBeenCalledWith({ volumeKeys: true });
      await pressVolumeKey('VolumeDown');
      expect(next).not.toHaveBeenCalled();
    } finally {
      eventDispatcher.off('paragraph-next', next);
    }
  });

  test('steps paragraphs while the Paragraph Mode overlay is open, not a menu over it (#7227)', async () => {
    h.viewSettings = { volumeKeysToFlip: true, paragraphMode: { enabled: true } };
    const next = vi.fn();
    eventDispatcher.on('paragraph-next', next);
    // The overlay's root as ParagraphOverlay renders it; paragraph-mode.test.tsx
    // checks the real component against the same overlay detection.
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('data-reading-surface', 'paragraph');
    const menu = document.createElement('button');
    menu.setAttribute('aria-haspopup', 'menu');
    menu.setAttribute('aria-expanded', 'false');
    overlay.append(menu);
    try {
      document.body.append(overlay);
      const view = makeView();
      setupWithView(view);
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
      await pressVolumeKey('VolumeDown');
      expect(next).toHaveBeenCalledOnce();
      expect(view.next).not.toHaveBeenCalled();

      await act(async () => menu.setAttribute('aria-expanded', 'true'));
      expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
      await pressVolumeKey('VolumeDown');
      expect(next).toHaveBeenCalledOnce();
    } finally {
      eventDispatcher.off('paragraph-next', next);
      overlay.remove();
    }
  });

  test('keeps volume keys released while either TTS or toolbars remain active', async () => {
    const { rerender } = setup();
    h.hoveredBookKey = BOOK_KEY;
    rerender();
    await emitPlayback('playing');
    h.hoveredBookKey = null;
    rerender();
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
    await emitPlayback('paused');
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);

    await emitPlayback('playing');
    h.hoveredBookKey = BOOK_KEY;
    rerender();
    await emitPlayback('paused');
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
  });

  test('releases all interception owners when toolbars show in parallel views', () => {
    const first = setup();
    const second = setup();
    expect(useDeviceControlStore.getState().volumeKeysInterceptionCount).toBe(2);
    h.hoveredBookKey = BOOK_KEY;
    first.rerender();
    second.rerender();
    expect(useDeviceControlStore.getState().volumeKeysInterceptionCount).toBe(0);
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
    first.unmount();
    second.unmount();
    expect(useDeviceControlStore.getState().volumeKeysInterceptionCount).toBe(0);
  });
});

describe('usePagination volume-key interception with TTS (#4691)', () => {
  test('intercepts volume keys on mount when the setting is on and TTS is idle', () => {
    setup();
    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: true });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  test('hands volume keys back to the OS while TTS is playing', async () => {
    setup();
    vi.mocked(interceptKeys).mockClear();

    await emitPlayback('playing');

    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: false });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
  });

  test('restores interception when TTS is paused', async () => {
    setup();
    await emitPlayback('playing');
    vi.mocked(interceptKeys).mockClear();

    await emitPlayback('paused');

    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: true });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  test('restores interception when TTS is stopped', async () => {
    setup();
    await emitPlayback('playing');
    vi.mocked(interceptKeys).mockClear();

    await emitPlayback('stopped');

    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: true });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  test('ignores TTS playback state from a different book', async () => {
    setup();
    vi.mocked(interceptKeys).mockClear();

    await emitPlayback('playing', 'other-book');

    expect(interceptKeys).not.toHaveBeenCalledWith({ volumeKeys: false });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  test('does not intercept volume keys when the setting is off', () => {
    h.viewSettings = { volumeKeysToFlip: false };
    setup();
    expect(interceptKeys).not.toHaveBeenCalledWith({ volumeKeys: true });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
  });

  test('hands volume keys back to the OS when the setting is turned off (#7119)', () => {
    const { rerender } = setup();
    vi.mocked(interceptKeys).mockClear();

    h.viewSettings = { volumeKeysToFlip: false };
    rerender();

    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: false });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(false);
  });

  test('intercepts volume keys when the setting is turned on while reading', () => {
    h.viewSettings = { volumeKeysToFlip: false };
    const { rerender } = setup();

    h.viewSettings = { volumeKeysToFlip: true };
    rerender();

    expect(interceptKeys).toHaveBeenCalledWith({ volumeKeys: true });
    expect(useDeviceControlStore.getState().volumeKeysIntercepted).toBe(true);
  });

  // The native side still forwards volume keys to the web layer while TTS plays
  // (iOS via a lingering KVO, Android calls onNativeKeyDown unconditionally), so
  // handlePageFlip must itself refuse to page-flip while TTS is playing — the
  // key should fall through to controlling the volume instead.
  test('does not page-flip on volume keys while TTS is playing', async () => {
    const view = makeView();
    setupWithView(view);
    await emitPlayback('playing');

    await pressVolumeKey('VolumeUp');
    await pressVolumeKey('VolumeDown');

    expect(view.prev).not.toHaveBeenCalled();
    expect(view.next).not.toHaveBeenCalled();
  });

  test.each([
    { rtl: false, vertical: false },
    { rtl: true, vertical: false },
    { rtl: false, vertical: true },
    { rtl: true, vertical: true },
  ])('navigates paragraphs instead of pages with volume keys (%j)', async (layout) => {
    h.viewSettings = {
      volumeKeysToFlip: true,
      paragraphMode: { enabled: true },
      readingRulerEnabled: true,
      ...layout,
    };
    const next = vi.fn();
    const prev = vi.fn();
    const ruler = vi.fn(() => true);
    eventDispatcher.on('paragraph-next', next);
    eventDispatcher.on('paragraph-prev', prev);
    eventDispatcher.onSync('reading-ruler-move', ruler);
    try {
      const view = makeView();
      const { rerender } = setupWithView(view);

      await pressVolumeKey('VolumeDown');
      expect(next).toHaveBeenCalledOnce();
      expect(next.mock.calls[0]![0].detail).toEqual({ bookKey: BOOK_KEY });
      expect(prev).not.toHaveBeenCalled();
      await pressVolumeKey('VolumeUp');
      expect(prev).toHaveBeenCalledOnce();
      expect(prev.mock.calls[0]![0].detail).toEqual({ bookKey: BOOK_KEY });
      expect(ruler).not.toHaveBeenCalled();
      expect(view.next).not.toHaveBeenCalled();
      expect(view.prev).not.toHaveBeenCalled();

      next.mockClear();
      prev.mockClear();
      await emitPlayback('playing');
      await pressVolumeKey('VolumeDown');
      await pressVolumeKey('VolumeUp');
      expect(next).not.toHaveBeenCalled();
      expect(prev).not.toHaveBeenCalled();

      await emitPlayback('paused');
      await pressVolumeKey('VolumeDown');
      expect(next).toHaveBeenCalledOnce();

      h.viewSettings = { ...h.viewSettings, volumeKeysToFlip: false };
      rerender();
      await pressVolumeKey('VolumeDown');
      await pressVolumeKey('VolumeUp');
      expect(next).toHaveBeenCalledOnce();
      expect(prev).not.toHaveBeenCalled();

      h.viewSettings = {
        volumeKeysToFlip: true,
        paragraphMode: { enabled: false },
        ...layout,
      };
      rerender();
      await pressVolumeKey('VolumeDown');
      await pressVolumeKey('VolumeUp');
      expect(view.next).toHaveBeenCalledOnce();
      expect(view.prev).toHaveBeenCalledOnce();
      expect(next).toHaveBeenCalledOnce();
      expect(prev).not.toHaveBeenCalled();
    } finally {
      eventDispatcher.off('paragraph-next', next);
      eventDispatcher.off('paragraph-prev', prev);
      eventDispatcher.offSync('reading-ruler-move', ruler);
    }
  });

  test('page-flips on volume keys when TTS is paused', async () => {
    const view = makeView();
    setupWithView(view);
    await emitPlayback('playing');
    await emitPlayback('paused');

    await pressVolumeKey('VolumeDown');

    expect(view.next).toHaveBeenCalled();
  });

  test('page-flips on volume keys when TTS is idle', async () => {
    const view = makeView();
    setupWithView(view);

    await pressVolumeKey('VolumeUp');

    expect(view.prev).toHaveBeenCalled();
  });

  test('drops held volume-key repeat events while a turn is still in flight', async () => {
    let resolveTurn!: () => void;
    const view = makeView();
    view.next.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveTurn = resolve;
        }),
    );
    setupWithView(view);

    await pressVolumeKey('VolumeDown');
    await pressVolumeKey('VolumeDown');
    await pressVolumeKey('VolumeDown');
    expect(view.next).toHaveBeenCalledOnce();

    await act(async () => {
      resolveTurn();
    });

    await pressVolumeKey('VolumeDown');
    expect(view.next).toHaveBeenCalledTimes(2);
  });
});
