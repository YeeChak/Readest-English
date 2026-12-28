// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => {
  const makeStore = <T,>(state: T) => {
    const fn = <R,>(selector?: (s: T) => R) => (selector ? selector(state) : state) as R | T;
    (fn as unknown as { getState: () => T }).getState = () => state;
    return fn as { (): T; <R>(selector: (s: T) => R): R; getState: () => T };
  };
  type Session = { refreshToken: string; apiToken: string };
  return {
    makeStore,
    envConfig: {},
    translate: (s: string) => s,
    saveConfig: vi.fn(async () => {}),
    store: {
      settings: {
        pagebound: {
          enabled: true,
          email: '',
          refreshToken: 'refresh',
          apiToken: 'api',
          lastSyncedAt: 0,
          autoSync: false,
        },
      },
      setSettings: vi.fn(),
      saveSettings: vi.fn(async () => {}),
    },
    config: { progress: [5, 100] as [number, number], pagebound: undefined as unknown },
    pushProgress: vi.fn(),
    signal: undefined as AbortSignal | undefined,
    subscribers: new Set<() => void>(),
    onSessionChange: null as ((session: Session) => Promise<void> | void) | null,
    listeners: new Map<string, Set<(e: CustomEvent) => void>>(),
  };
});

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: h.envConfig }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => h.translate }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(h.makeStore(h.store), {
    subscribe(listener: () => void) {
      h.subscribers.add(listener);
      return () => h.subscribers.delete(listener);
    },
  }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: h.makeStore({
    getConfig: () => h.config,
    getBookData: () => ({ book: { hash: 'h1' } }),
    setConfig: vi.fn(),
    saveConfig: h.saveConfig,
  }),
}));
vi.mock('@/services/pagebound', () => ({
  PageboundBookError: class extends Error {},
  PageboundClient: class {
    constructor(
      _session: unknown,
      onSessionChange: typeof h.onSessionChange,
      signal?: AbortSignal,
    ) {
      h.signal = signal;
      h.onSessionChange = onSessionChange;
    }
    pushProgress(_book: unknown, _config: unknown, options: { broadcast: boolean }) {
      return h.pushProgress(options.broadcast);
    }
  },
}));
vi.mock('@/utils/event', () => ({
  eventDispatcher: {
    on: (name: string, fn: (e: CustomEvent) => void) => {
      const set = h.listeners.get(name) ?? new Set();
      set.add(fn);
      h.listeners.set(name, set);
    },
    off: (name: string, fn: (e: CustomEvent) => void) => h.listeners.get(name)?.delete(fn),
    dispatch: () => {},
  },
}));

import { usePageboundSync } from '@/app/reader/hooks/usePageboundSync';

const pushManually = () =>
  h.listeners
    .get('pagebound-push-progress')
    ?.forEach((fn) => fn(new CustomEvent('pagebound-push-progress', { detail: { bookKey: 'b' } })));

const LINK = { bookId: 1, uuid: 'u', title: 'T' };

beforeEach(() => {
  h.signal = undefined;
  h.subscribers.clear();
  h.pushProgress.mockReset().mockResolvedValue(LINK);
  h.saveConfig.mockClear();
  h.store.saveSettings.mockClear();
  h.store.settings.pagebound = {
    ...h.store.settings.pagebound,
    enabled: true,
    autoSync: false,
    refreshToken: 'refresh',
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('leaves disconnected readers idle, supports manual sync and cancels a disabled timer', async () => {
  vi.useFakeTimers();
  const settings = h.store.settings.pagebound;
  settings.enabled = false;
  settings.autoSync = true;
  const render = (location: string) => usePageboundSync('b', location);
  const { rerender } = renderHook(render, { initialProps: 'p1' });
  rerender('p2');
  expect(vi.getTimerCount()).toBe(0);
  expect(h.listeners.get('pagebound-push-progress')?.size ?? 0).toBe(0);
  settings.enabled = true;
  rerender('p3');
  expect(vi.getTimerCount()).toBe(1);
  settings.autoSync = false;
  rerender('p3');
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => pushManually());
  expect(h.pushProgress.mock.calls).toEqual([[true]]);
});

test('manual success consumes a pending automatic update only for the same position', async () => {
  vi.useFakeTimers();
  h.store.settings.pagebound.autoSync = true;
  const { rerender } = renderHook((location: string) => usePageboundSync('b', location), {
    initialProps: 'p1',
  });
  await act(async () => pushManually());
  await vi.advanceTimersByTimeAsync(60000);
  expect(h.pushProgress.mock.calls).toEqual([[true]]);
  let finish!: (link: typeof LINK) => void;
  h.pushProgress.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  rerender('p2');
  pushManually();
  rerender('p3');
  // The manual push renewed its session while a newer position was waiting.
  h.store.setSettings.mockImplementationOnce((settings) => {
    h.store.settings = settings;
    h.subscribers.forEach((listener) => listener());
  });
  await h.onSessionChange!({ refreshToken: 'rotated', apiToken: 'updated' });
  await act(async () => finish(LINK));
  await vi.advanceTimersByTimeAsync(60000);
  expect(h.pushProgress.mock.calls).toEqual([[true], [true], [false]]);
});

test.each([
  'disconnect',
  'switch',
  'stop auto',
  'keep manual',
])('rechecks an in-flight update on %s and releases its subscription', async (change) => {
  vi.useFakeTimers();
  h.store.settings.pagebound.autoSync = true;
  let finish!: (link: typeof LINK) => void;
  h.pushProgress.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const { unmount } = renderHook(() => usePageboundSync('b', 'p1'));
  if (change === 'stop auto') await vi.advanceTimersByTimeAsync(60000);
  else pushManually();
  // Closing the reader must not cancel a push that was flushed on close.
  unmount();
  expect(h.signal?.aborted).toBe(false);
  const settings = h.store.settings.pagebound;
  if (change === 'disconnect') settings.enabled = false;
  else if (change === 'switch') settings.refreshToken = 'another';
  else settings.autoSync = false;
  h.subscribers.forEach((listener) => listener());
  expect(h.signal?.aborted).toBe(change !== 'keep manual');
  await act(async () => finish(LINK));
  expect(h.subscribers.size).toBe(0);
  expect(h.store.saveSettings).toHaveBeenCalledTimes(change === 'keep manual' ? 1 : 0);
});

test('an automatic update queued for one account never goes to a replacement account', async () => {
  vi.useFakeTimers();
  h.store.settings.pagebound.autoSync = true;
  const { rerender } = renderHook((location: string) => usePageboundSync('b', location), {
    initialProps: 'p1',
  });
  h.store.settings.pagebound.refreshToken = 'replacement';
  rerender('p1');
  await vi.advanceTimersByTimeAsync(60000);
  expect(h.pushProgress).not.toHaveBeenCalled();
  rerender('p2');
  await vi.advanceTimersByTimeAsync(60000);
  expect(h.pushProgress.mock.calls).toEqual([[false]]);
});

test('does not mark another account synced when an old push finishes', async () => {
  let finish!: (link: typeof LINK) => void;
  h.pushProgress.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  renderHook(() => usePageboundSync('b'));
  pushManually();
  h.store.settings.pagebound = { ...h.store.settings.pagebound, refreshToken: 'other' };
  await act(async () => finish(LINK));
  expect(h.saveConfig).not.toHaveBeenCalled();
  expect(h.store.saveSettings).not.toHaveBeenCalled();
});

test('a push can record success after its own session renewal', async () => {
  h.store.setSettings.mockImplementationOnce((settings) => {
    h.store.settings = settings;
    h.subscribers.forEach((listener) => listener());
  });
  h.pushProgress.mockImplementationOnce(async () => {
    await h.onSessionChange!({ refreshToken: 'new', apiToken: 'renewed' });
    return LINK;
  });
  renderHook(() => usePageboundSync('b'));
  await act(async () => pushManually());
  expect(h.saveConfig).toHaveBeenCalledOnce();
  expect(h.store.saveSettings).toHaveBeenLastCalledWith(
    h.envConfig,
    expect.objectContaining({
      pagebound: expect.objectContaining({ refreshToken: 'new', lastSyncedAt: expect.any(Number) }),
    }),
  );
});

test('a push requested while one is in flight does not reach Pagebound again', async () => {
  let finish!: (link: typeof LINK) => void;
  h.pushProgress.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  renderHook(() => usePageboundSync('b'));

  pushManually();
  pushManually();
  await act(async () => finish(LINK));
  expect(h.pushProgress).toHaveBeenCalledTimes(1);

  h.pushProgress.mockResolvedValue(LINK);
  await act(async () => pushManually());
  expect(h.pushProgress).toHaveBeenCalledTimes(2);
});

test('a session renewed after the account changed is not saved over it', async () => {
  h.pushProgress.mockResolvedValue(LINK);
  renderHook(() => usePageboundSync('b'));
  await act(async () => pushManually());

  // The user disconnected (or signed in again) while the renewal was running.
  h.store.settings.pagebound = { ...h.store.settings.pagebound, enabled: false, refreshToken: '' };
  h.store.saveSettings.mockClear();
  await act(async () => h.onSessionChange!({ refreshToken: 'stale', apiToken: 'stale' }));

  expect(h.store.saveSettings).not.toHaveBeenCalled();
});
