import { useCallback, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useFeatureEnabled, isFeatureEnabled } from '@/services/features/registry';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { debounce } from '@/utils/debounce';
import { getPublicCoverUrl } from '@/utils/cover';
import { recordFlow } from '@/services/sync/dataFlow/log';
import type { BookNote } from '@/types/book';

const READWISE_SYNC_DEBOUNCE_MS = 5000;
// Split views of the same book share a cursor and must not post the same batch.
const uploads = new Map<string, Promise<void>>();

const editedAt = (note: BookNote) => Math.max(note.updatedAt ?? 0, note.deletedAt ?? 0);

export const useReadwiseSync = (bookKey: string) => {
  const enabled = useFeatureEnabled('readwise');
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const manual = useRef<(() => Promise<void>) | null>(null);
  const pushAllHighlights = useCallback(async () => {
    await manual.current?.();
  }, []);
  const connection = useSettingsStore(
    useShallow(({ settings: { readwise } }) =>
      enabled && readwise?.enabled && readwise.accessToken
        ? {
            accessToken: readwise.accessToken,
            baseUrl: readwise.baseUrl,
            cover: readwise.includeCoverImage ?? true,
          }
        : null,
    ),
  );

  useEffect(() => {
    if (!connection) return;
    let disposed = false;
    let uploading: AbortController | undefined;
    const current = () => {
      const { readwise } = useSettingsStore.getState().settings;
      return (
        !disposed &&
        isFeatureEnabled('readwise') &&
        readwise?.enabled &&
        readwise.accessToken === connection.accessToken &&
        readwise.baseUrl === connection.baseUrl &&
        (readwise.includeCoverImage ?? true) === connection.cover
      );
    };

    const push = async (all: boolean) => {
      if (!current()) return;
      const { getBookData, getConfig } = useBookDataStore.getState();
      const book = getBookData(bookKey)?.book;
      const notes = getConfig(bookKey)?.booknotes;
      if (!book || !notes) return;

      const { readwise } = useSettingsStore.getState().settings;
      const cursors = readwise.noteCursors;
      const baseline = cursors?.baseline ?? readwise.lastSyncedAt ?? 0;
      const cutoff = cursors?.byBook[book.hash] ?? baseline;
      const batch = all ? notes : notes.filter((note) => editedAt(note) > cutoff);
      if (!all && batch.length === 0) return;
      // An edit made during the import or POST belongs to the next batch.
      const through = batch.reduce((time, note) => Math.max(time, editedAt(note)), cutoff);
      const { ReadwiseClient } = await import('@/services/readwise');
      if (!current()) return;
      const cover = connection.cover ? await getPublicCoverUrl(book, appService) : undefined;
      if (!current()) return;
      // Tauri attaches abort handlers for the request and response. Retire
      // each signal with its own POST instead of accumulating them until close.
      uploading = new AbortController();
      const result = await new ReadwiseClient(readwise).pushHighlights(
        batch,
        book,
        cover,
        uploading.signal,
      );
      uploading = undefined;
      if (!current()) return;

      recordFlow({
        connector: 'readwise',
        direction: 'push',
        kind: 'notes',
        bookTitle: book.title,
        count: result.sent ?? 0,
        error: result.success ? undefined : result.message,
      });
      if (!result.success) {
        if (all) {
          const message = result.isNetworkError
            ? _('Readwise sync failed: no internet connection')
            : _('Readwise sync failed: {{error}}', { error: result.message });
          eventDispatcher.dispatch('toast', { message, type: 'error' });
        } else if (!result.isNetworkError) {
          console.error('Readwise sync failed:', result.message);
        }
        return;
      }

      const { settings, setSettings, saveSettings } = useSettingsStore.getState();
      const latest = settings.readwise.noteCursors;
      const next = {
        ...settings,
        readwise: {
          ...settings.readwise,
          lastSyncedAt: Date.now(),
          noteCursors: {
            baseline: latest?.baseline ?? baseline,
            byBook: {
              ...latest?.byBook,
              [book.hash]: Math.max(through, latest?.byBook[book.hash] ?? 0),
            },
          },
        },
      };
      setSettings(next);
      await saveSettings(envConfig, next);
      if (all && current()) {
        eventDispatcher.dispatch('toast', {
          message: _('Highlights synced to Readwise'),
          type: 'success',
        });
      }
    };

    // Read the live notes and cursor only after the previous upload settles.
    const bookId = bookKey.split('-')[0]!;
    const enqueue = (all: boolean) => {
      const task: Promise<void> = (uploads.get(bookId) ?? Promise.resolve())
        .then(() => push(all))
        .catch((error) => {
          uploading = undefined;
          if (!current()) return;
          const reason = error instanceof Error ? error.name : 'Error';
          if (all)
            eventDispatcher.dispatch('toast', {
              message: _('Readwise sync failed: {{error}}', { error: reason }),
              type: 'error',
            });
          else console.error('Readwise sync failed:', reason);
        })
        .finally(() => {
          if (uploads.get(bookId) === task) uploads.delete(bookId);
        });
      uploads.set(bookId, task);
      return task;
    };
    manual.current = () => enqueue(true);
    const handlePushAll = (e: CustomEvent) => {
      if (e.detail.bookKey !== bookKey) return;
      return enqueue(true);
    };
    eventDispatcher.on('readwise-push-all', handlePushAll);

    const schedule = debounce(() => enqueue(false), READWISE_SYNC_DEBOUNCE_MS);
    let previous: BookNote[] | undefined;
    const watchNotes = () => {
      const notes = useBookDataStore.getState().getConfig(bookKey)?.booknotes;
      if (notes === previous) return;
      previous = notes;
      if (notes?.length) schedule();
      else schedule.cancel();
    };
    watchNotes();
    const unsubscribe = useBookDataStore.subscribe(watchNotes);
    return () => {
      manual.current = null;
      unsubscribe();
      schedule.cancel();
      eventDispatcher.off('readwise-push-all', handlePushAll);
      disposed = true;
      uploading?.abort();
    };
  }, [connection, bookKey, appService, envConfig, _]);

  return { pushAllHighlights };
};
