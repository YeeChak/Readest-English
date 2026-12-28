// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ReadwiseSettings } from '@/types/settings';
import { eventDispatcher } from '@/utils/event';
import { useReadwiseSync } from '@/app/reader/hooks/useReadwiseSync';

const h = await vi.hoisted(async () => {
  const { create } = await import('zustand');
  const flag = create(() => ({ enabled: true }));
  type Settings = { readwise: ReadwiseSettings };
  const prefs = create<{
    settings: Settings;
    setSettings: (settings: Settings) => void;
    saveSettings: () => void;
  }>((set) => ({
    settings: { readwise: {} as ReadwiseSettings },
    setSettings: (settings) => set({ settings }),
    saveSettings: vi.fn(),
  }));
  const config = { booknotes: [] as { id: string; updatedAt: number }[] };
  const books = create(() => ({
    config,
    getConfig: vi.fn((): typeof config => books.getState().config),
    getBookData: (key: string) => ({ book: { hash: key.split('-')[0], title: key } }),
  }));
  return {
    flag,
    prefs,
    books,
    cover: vi.fn(),
    push: vi.fn(),
    flow: vi.fn(),
    env: { envConfig: {}, appService: {} },
    t: (key: string) => key,
  };
});

vi.mock('@/services/features/registry', () => ({
  isFeatureEnabled: () => h.flag.getState().enabled,
  useFeatureEnabled: () => h.flag((s) => s.enabled),
}));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: h.prefs }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: h.books,
  useBookConfig: () => h.books((s) => s.getConfig()),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => h.env }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => h.t }));
vi.mock('@/services/sync/dataFlow/log', () => ({ recordFlow: h.flow }));
vi.mock('@/utils/cover', () => ({ getPublicCoverUrl: h.cover }));
vi.mock('@/services/readwise', () => ({
  ReadwiseClient: class {
    pushHighlights = h.push;
  },
}));

const settings = () => h.prefs.getState().settings.readwise;
const configure = (patch: Partial<ReadwiseSettings>) =>
  h.prefs.getState().setSettings({ readwise: { ...settings(), ...patch } });
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await vi.dynamicImportSettled();
  });
};
const toast = vi.fn();
const first = { id: 'first', updatedAt: 100 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.flag.setState({ enabled: true });
  h.prefs
    .getState()
    .setSettings({ readwise: { enabled: true, accessToken: 'fixture', lastSyncedAt: 50 } });
  h.books.setState({ config: { booknotes: [first] } });
  h.push.mockResolvedValue({ success: true, sent: 1 });
  eventDispatcher.on('toast', toast);
});

afterEach(() => {
  cleanup();
  eventDispatcher.off('toast', toast);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test.each([
  'feature',
  'sync',
  'token',
])('no book reads, timer or listener without %s', (missing) => {
  if (missing === 'feature') h.flag.setState({ enabled: false });
  else configure(missing === 'sync' ? { enabled: false } : { accessToken: '' });
  const on = vi.spyOn(eventDispatcher, 'on');
  renderHook(() => useReadwiseSync('one'));
  act(() => h.books.setState({ config: { booknotes: [first] } }));
  expect(h.books.getState().getConfig).not.toHaveBeenCalled();
  expect(on).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  'disabled',
  'disconnected',
  'replaced',
  'unmounted',
])('discards pending cover after %s', async (action) => {
  const ready = Promise.withResolvers<void>();
  h.cover.mockReturnValueOnce(ready.promise);
  const { unmount } = renderHook(() => useReadwiseSync('one'));
  await tick();
  expect(h.cover).toHaveBeenCalledOnce();
  act(() => {
    if (action === 'disabled') h.flag.setState({ enabled: false });
    if (action === 'disconnected') configure({ enabled: false });
    if (action === 'replaced') configure({ baseUrl: 'https://second.invalid' });
    if (action === 'unmounted') unmount();
  });
  await act(async () => ready.resolve());
  expect(h.push).not.toHaveBeenCalled();
  expect(h.prefs.getState().saveSettings).not.toHaveBeenCalled();
});

test('aborts an active manual export and ignores late success even if the transport ignores cancellation', async () => {
  const ready = Promise.withResolvers<{ success: boolean }>();
  h.push.mockReturnValueOnce(ready.promise);
  const { result } = renderHook(() => useReadwiseSync('one'));
  const done = result.current.pushAllHighlights();
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(h.push).toHaveBeenCalledOnce();
  act(() => configure({ accessToken: 'changed' }));
  ready.resolve({ success: true });
  await done;
  expect(h.push.mock.calls[0]![3]?.aborted).toBe(true);
  expect(h.flow).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  expect(settings().lastSyncedAt).toBe(50);
});

test('serializes debounced edits and advances only through the batch that actually finished', async () => {
  const ready = Promise.withResolvers<{ success: boolean }>();
  h.push.mockReturnValueOnce(ready.promise);
  renderHook(() => useReadwiseSync('one'));
  await tick();
  const second = { id: 'second', updatedAt: 110 };
  act(() => h.books.setState({ config: { booknotes: [first, second] } }));
  await tick();
  expect(h.push).toHaveBeenCalledOnce();
  await act(async () => ready.resolve({ success: true }));
  expect(h.push.mock.calls.map(([notes]) => notes)).toEqual([[first], [second]]);
  expect(settings().lastSyncedAt).toBe(Date.now());
});

test('uses the legacy cutoff for untouched books and preserves manual push-all with cover off', async () => {
  configure({ includeCoverImage: false });
  const legacy = { id: 'old', updatedAt: 40 };
  h.books.setState({ config: { booknotes: [legacy, first] } });
  const { rerender } = renderHook((key) => useReadwiseSync(key), { initialProps: 'one' });
  await tick();
  rerender('two');
  await tick();
  rerender('one');
  await tick();
  await act(async () => {
    await eventDispatcher.dispatch('readwise-push-all', { bookKey: 'one' });
  });
  expect(h.push.mock.calls.map(([notes, book]) => [book.hash, notes])).toEqual([
    ['one', [first]],
    ['two', [first]],
    ['one', [legacy, first]],
  ]);
  expect(h.cover).not.toHaveBeenCalled();
  expect(toast.mock.calls[0]?.[0].detail.type).toBe('success');
});

test('resumes on reconnect, retries failed data and retains manual network feedback', async () => {
  configure({ enabled: false });
  const { result } = renderHook(() => useReadwiseSync('one'));
  act(() => configure({ enabled: true }));
  h.push.mockResolvedValueOnce({ success: false, isNetworkError: true });
  await result.current.pushAllHighlights();
  expect(toast.mock.calls[0]?.[0].detail.message).toMatch(/no internet/);
  expect(settings().lastSyncedAt).toBe(50);
  await tick();
  expect(h.push).toHaveBeenCalledTimes(2);
  expect(h.prefs.getState().saveSettings).toHaveBeenCalledOnce();
});

test('two open views export a book once without blocking an unrelated book', async () => {
  const ready = Promise.withResolvers<{ success: boolean }>();
  h.push.mockReturnValueOnce(ready.promise);
  renderHook(() => useReadwiseSync('one-a'));
  renderHook(() => useReadwiseSync('one-b'));
  renderHook(() => useReadwiseSync('two-a'));
  await tick();
  const concurrent = h.push.mock.calls.map(([, book]) => book.hash);
  await act(async () => ready.resolve({ success: true }));
  expect(concurrent).toEqual(['one', 'two']);
  expect(h.push).toHaveBeenCalledTimes(2);
  expect(settings().noteCursors?.byBook).toEqual({ one: 100, two: 100 });
});

test('does not keep cancellation listeners from completed Tauri requests alive', async () => {
  const { result, unmount } = renderHook(() => useReadwiseSync('one'));
  await tick();
  await result.current.pushAllHighlights();
  unmount();
  const [first, second] = h.push.mock.calls.map((args) => args[3]);
  expect(first).not.toBe(second);
  expect(first.aborted || second.aborted).toBe(false);
});
