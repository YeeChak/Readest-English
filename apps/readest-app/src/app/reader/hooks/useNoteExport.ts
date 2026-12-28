import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useBookDataStore } from '@/store/bookDataStore';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';

const NOTE_EXPORT_DELAY_MS = 5000;

// Both exporters send the latest notes on open, after an edit, on explicit
// sync or on close. An obsolete destination returns no result or toast.
export const useNoteExport = (
  bookKey: string,
  service: 'notion' | 'obsidian',
  enabled: boolean,
  push: () => Promise<boolean | undefined>,
) => {
  const _ = useTranslation();
  const notes = useBookDataStore((s) => (enabled ? s.getConfig(bookKey)?.booknotes : undefined));
  const schedule = useMemo(() => debounce(() => void push(), NOTE_EXPORT_DELAY_MS), [push]);
  useEffect(() => {
    // An empty vault note can still contain progress. Notion only exports notes.
    if (!notes || (service === 'notion' && !notes.length)) return;
    schedule();
    return schedule.cancel;
  }, [notes, schedule, service]);

  const pushAllHighlights = useCallback(async () => {
    if (!enabled) return;
    schedule.cancel();
    const ok = await push();
    if (ok === undefined) return;
    const message =
      service === 'notion'
        ? ok
          ? _('Notes synced to Notion')
          : _('Notion sync failed')
        : ok
          ? _('Notes synced to Obsidian')
          : _('Obsidian sync failed');
    eventDispatcher.dispatch('toast', { message, type: ok ? 'success' : 'error' });
  }, [_, enabled, push, schedule, service]);

  useEffect(() => {
    if (!enabled) return;
    // ReaderContent waits for the last edit to be saved before teardown.
    const flush = async (event: CustomEvent) => {
      if (event.detail.bookKey !== bookKey) return;
      schedule.cancel();
      await push();
    };
    const manual = async (event: CustomEvent) => {
      if (event.detail.bookKey === bookKey) await pushAllHighlights();
    };
    eventDispatcher.on(`flush-${service}-sync`, flush);
    eventDispatcher.on(`${service}-push-all`, manual);
    return () => {
      eventDispatcher.off(`flush-${service}-sync`, flush);
      eventDispatcher.off(`${service}-push-all`, manual);
    };
  }, [bookKey, enabled, push, pushAllHighlights, schedule, service]);

  return { pushAllHighlights };
};
