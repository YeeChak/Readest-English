import { useCallback } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useEnv } from '@/context/EnvContext';
import { findTocItemBS } from '@/services/nav';
import { NotionClient, NotionSyncStore } from '@/services/notion';
import { recordFlow } from '@/services/sync/dataFlow/log';
import { createSerialRunner } from '@/utils/concurrency';
import { useNoteExport } from './useNoteExport';

const NOTION_SYNC_LOCK = 'readest-notion-sync';
const serialize = createSerialRunner();

const enqueueSync = (signal: AbortSignal, task: () => Promise<boolean>) =>
  serialize(async () => {
    if (signal.aborted) return false;
    if (!globalThis.navigator?.locks) return task();
    return globalThis.navigator.locks.request(NOTION_SYNC_LOCK, { signal }, task);
  }).catch((error) => {
    if (!signal.aborted) console.error('Notion sync failed:', error);
    return false;
  });

export const useNotionSync = (bookKey: string) => {
  const { envConfig } = useEnv();
  const getConfig = useBookDataStore((s) => s.getConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const connection = useSettingsStore((s) =>
    s.settings.notion?.enabled ? s.settings.notion : undefined,
  );
  const { accessToken, databaseId } = connection ?? {};
  const enabled = !!(accessToken && databaseId);

  const pushNotes = useCallback(async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const current = () => {
      const { notion } = useSettingsStore.getState().settings;
      return (
        !signal.aborted &&
        enabled &&
        notion?.enabled &&
        notion.accessToken === accessToken &&
        notion.databaseId === databaseId
      );
    };
    if (!current()) return;
    // Watch the destination only for the duration of a push. Closing the
    // reader must still be able to flush notes after the hook unmounts.
    const unsubscribe = useSettingsStore.subscribe(() => {
      if (!current()) controller.abort();
    });
    const ok = await enqueueSync(signal, async () => {
      if (!current()) return false;
      const pending = getConfig(bookKey)?.booknotes;
      if (!pending?.length) return !!pending;
      const appService = await envConfig.getAppService();
      if (!current()) return false;
      // Read after both waits. A later edit should be sent with this push,
      // but it must not be redirected into a different database.
      const bookData = getBookData(bookKey);
      const notes = getConfig(bookKey)?.booknotes;
      if (!bookData?.book || !notes) return false;
      if (!notes.length) return true;
      const { book, bookDoc } = bookData;
      const toc = bookDoc?.toc ?? [];
      const syncStore = new NotionSyncStore(appService);
      try {
        const client = new NotionClient(
          useSettingsStore.getState().settings.notion,
          syncStore,
          signal,
        );
        const result = await client.syncBookNotes(
          book.hash,
          book.title,
          notes,
          (note) => findTocItemBS(toc, note.cfi)?.label ?? null,
        );
        if (!current()) return false;
        recordFlow({
          connector: 'notion',
          direction: 'push',
          kind: 'notes',
          bookTitle: book.title,
          count: result.success ? result.inserted + result.updated + result.deleted : 0,
          error: result.success ? undefined : result.message,
        });
        if (!result.success) {
          if (!result.isNetworkError) console.error('Notion sync failed:', result.message);
          return false;
        }
        const { settings, setSettings, saveSettings } = useSettingsStore.getState();
        const next = { ...settings, notion: { ...settings.notion, lastSyncedAt: Date.now() } };
        setSettings(next);
        await saveSettings(envConfig, next);
        return true;
      } finally {
        await syncStore.close();
      }
    }).finally(unsubscribe);
    return current() ? ok : undefined;
  }, [accessToken, bookKey, databaseId, enabled, envConfig, getBookData, getConfig]);

  return useNoteExport(bookKey, 'notion', enabled, pushNotes);
};
