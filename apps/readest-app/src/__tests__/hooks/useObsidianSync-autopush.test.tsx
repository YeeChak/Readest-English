// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  syncBookToVault: vi.fn(async () => 1),
  settings: { obsidian: { enabled: true, folder: '/vault' } },
  envConfig: { getAppService: vi.fn(async () => ({})) },
}));

vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => false }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: h.envConfig }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/settingsStore', () => {
  const state = { settings: h.settings };
  const useSettingsStore = (select: (s: typeof state) => unknown) => select(state);
  return { useSettingsStore: Object.assign(useSettingsStore, { getState: () => state }) };
});
vi.mock('@/services/obsidian/vaultSync', () => ({
  syncBookToVault: h.syncBookToVault,
  toVaultHighlights: (_: string, notes: BookNote[]) => notes,
}));

import { useObsidianSync } from '@/app/reader/hooks/useObsidianSync';
import { useBookDataStore } from '@/store/bookDataStore';
import type { Book, BookConfig, BookNote } from '@/types/book';

const note = (id: string) => ({ id, type: 'annotation', cfi: 'c', text: id }) as BookNote;

const setBooknotes = (booknotes: BookNote[]) =>
  act(() =>
    useBookDataStore.setState((state) => ({
      booksData: {
        ...state.booksData,
        h1: { ...state.booksData['h1']!, config: { ...state.booksData['h1']!.config!, booknotes } },
      },
    })),
  );

beforeEach(() => {
  vi.useFakeTimers();
  h.settings.obsidian = { enabled: true, folder: '/vault' };
  h.syncBookToVault.mockClear();
  useBookDataStore.setState({
    booksData: {
      h1: {
        id: 'h1',
        book: { hash: 'h1', title: 'Book' } as Book,
        file: null,
        config: { booknotes: [note('a')] } as unknown as BookConfig,
        bookDoc: null,
        isFixedLayout: false,
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useObsidianSync auto-push', () => {
  test('stays idle while disconnected and cancels a scheduled update', () => {
    h.settings.obsidian.enabled = false;
    const { rerender } = renderHook(() => useObsidianSync('h1'));
    setBooknotes([note('b')]);
    expect(vi.getTimerCount()).toBe(0);
    h.settings.obsidian.enabled = true;
    rerender();
    expect(vi.getTimerCount()).toBe(1);
    h.settings.obsidian.folder = '';
    rerender();
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each([
    'disconnect',
    'change folder',
    'edit',
  ])('checks the latest notes and destination after waiting for the app on %s', async (change) => {
    h.envConfig.getAppService.mockImplementationOnce(async () => {
      if (change === 'disconnect') h.settings.obsidian.enabled = false;
      if (change === 'change folder') h.settings.obsidian.folder = '/elsewhere';
      if (change === 'edit') setBooknotes([note('new')]);
      return {};
    });
    renderHook(() => useObsidianSync('h1'));
    await act(() => vi.advanceTimersByTimeAsync(6000));
    if (change === 'edit') {
      expect(h.syncBookToVault).toHaveBeenCalledWith({}, '/vault', expect.anything(), undefined, [
        note('new'),
      ]);
    } else {
      expect(h.syncBookToVault).not.toHaveBeenCalled();
    }
  });

  test('pushes a highlight added after the book opened, with nothing else re-rendering', async () => {
    renderHook(() => useObsidianSync('h1'));
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(h.syncBookToVault).toHaveBeenCalledTimes(1);

    setBooknotes([note('a'), note('b')]);
    await act(() => vi.advanceTimersByTimeAsync(6000));

    expect(h.syncBookToVault).toHaveBeenCalledTimes(2);
  });
});
