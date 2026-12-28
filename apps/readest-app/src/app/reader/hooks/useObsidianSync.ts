import { useCallback } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { findTocItemBS } from '@/services/nav';
import { syncBookToVault, toVaultHighlights } from '@/services/obsidian/vaultSync';
import { recordFlow } from '@/services/sync/dataFlow/log';
import { useNoteExport } from './useNoteExport';

// Two windows can have the same book open: serialize writes to its note.
const withBookLock = async <T>(bookHash: string, task: () => Promise<T>): Promise<T> => {
  if (!globalThis.navigator?.locks) return task();
  return globalThis.navigator.locks.request(`readest-obsidian-sync-${bookHash}`, task);
};

/** Keeps the open book's note in the Obsidian vault folder in step with its highlights. */
export const useObsidianSync = (bookKey: string) => {
  const { envConfig } = useEnv();
  const getConfig = useBookDataStore((s) => s.getConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const folder = useSettingsStore(({ settings: { obsidian } }) =>
    obsidian?.enabled ? obsidian.folder : undefined,
  );

  const pushNotes = useCallback(async () => {
    const current = () => {
      const { obsidian } = useSettingsStore.getState().settings;
      return obsidian?.enabled && obsidian.folder === folder;
    };
    if (!folder || !current()) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return false;
    const flow = {
      connector: 'obsidian',
      direction: 'push',
      kind: 'notes',
      bookTitle: book.title,
    } as const;
    try {
      const appService = await envConfig.getAppService();
      if (!current()) return;
      const count = await withBookLock(book.hash, async () => {
        if (!current()) return;
        const config = getConfig(bookKey);
        const notes = config?.booknotes;
        if (!notes) return;
        const toc = getBookData(bookKey)?.bookDoc?.toc ?? [];
        const highlights = toVaultHighlights(
          book.hash,
          notes,
          (note) => findTocItemBS(toc, note.cfi)?.label ?? null,
        );
        return syncBookToVault(appService, folder, book, config.progress, highlights);
      });
      if (count === undefined || !current()) return;
      recordFlow({ ...flow, count });
      return true;
    } catch (error) {
      if (!current()) return;
      console.error('Obsidian sync failed:', error);
      recordFlow({ ...flow, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }, [bookKey, envConfig, folder, getBookData, getConfig]);

  useNoteExport(bookKey, 'obsidian', !!folder, pushNotes);
};
