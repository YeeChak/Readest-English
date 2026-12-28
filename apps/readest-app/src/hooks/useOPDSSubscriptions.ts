import { useFeatureEnabled, isFeatureEnabled } from '@/services/features/registry';
import { useCallback, useEffect, useRef } from 'react';
import { shallow } from 'zustand/vanilla/shallow';
import type { Book } from '@/types/book';
import type { OPDSCatalog } from '@/types/opds';
import { useEnv } from '@/context/EnvContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { AUTO_CHECK_INTERVAL_MS, isSubscribedCatalog } from '@/services/opds/types';
import { eventDispatcher } from '@/utils/event';

// Reordering or renaming a catalog doesn't revoke its downloads.
const sameSubscription = (old: OPDSCatalog, next: OPDSCatalog) =>
  old.id === next.id &&
  isSubscribedCatalog(next) &&
  old.url === next.url &&
  old.reincarnation === next.reincarnation &&
  old.username === next.username &&
  old.password === next.password &&
  old.accessToken === next.accessToken &&
  shallow(old.customHeaders, next.customHeaders) &&
  old.allowSelfSignedCert === next.allowSelfSignedCert &&
  old.redownloadUpdated === next.redownloadUpdated;

export function useOPDSSubscriptions() {
  const enabled = useFeatureEnabled('opds');
  const _ = useTranslation();
  const { appService } = useEnv();
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);
  const trigger = useRef<((verbose: boolean) => Promise<void>) | null>(null);
  const checkOPDSSubscriptions = useCallback(async (verbose = false) => {
    await trigger.current?.(verbose);
  }, []);
  const subscribed = useSettingsStore(
    (s) =>
      enabled &&
      libraryLoaded &&
      !!appService &&
      s.settings.opdsCatalogs?.some(isSubscribedCatalog),
  );

  useEffect(() => {
    if (!enabled || !libraryLoaded || !appService) return;
    let stop: (() => void) | undefined;
    let recheck = false;

    const check = async (verbose: boolean): Promise<void> => {
      if (trigger.current !== check || !isFeatureEnabled('opds')) return;
      if (stop) {
        // A new subscription can be enabled before an old native transfer settles.
        // Coalesce explicit requests but never queue another periodic poll.
        recheck ||= verbose;
        return;
      }
      const catalogs = useSettingsStore
        .getState()
        .settings.opdsCatalogs?.filter(isSubscribedCatalog);
      if (!catalogs?.length) return;

      const jobs = new Map(catalogs.map((c) => [c, new AbortController()]));
      const current = () =>
        trigger.current === check &&
        isFeatureEnabled('opds') &&
        catalogs.some((c) => !jobs.get(c)!.signal.aborted);
      const unsubscribe = useSettingsStore.subscribe(({ settings }, previous) => {
        if (settings.opdsCatalogs === previous.settings.opdsCatalogs) return;
        const next = new Map(settings.opdsCatalogs?.map((c) => [c.id, c]));
        for (const [original, controller] of jobs) {
          const updated = next.get(original.id);
          if (!updated || !sameSubscription(original, updated)) controller.abort();
        }
        if (!current()) unsubscribe();
      });
      stop = () => {
        unsubscribe();
        jobs.forEach((controller) => controller.abort());
      };
      try {
        const { syncSubscribedCatalogs } = await import('@/services/opds');
        if (!current()) return;
        const librarySnapshot = [...useLibraryStore.getState().library];
        // importBook appends rows to the snapshot past this point.
        const snapshotSize = librarySnapshot.length;

        // Runs per catalog, BEFORE the service records the downloaded entries
        // in knownEntryIds — an entry in there is never downloaded again, so
        // the library rows must reach disk first or a kill between the two
        // writes loses the books for good (#5658).
        const persistImportedBooks = async (imported: Book[]) => {
          const currentLibrary = useLibraryStore.getState().library;
          const existingHashes = new Set(currentLibrary.map((b) => b.hash));
          // Two feed entries can resolve to the same file; importBook returns
          // the same row for both, so dedupe by hash before merging.
          const importedBooks = [...new Map(imported.map((b) => [b.hash, b])).values()];
          const uniqueNewBooks = importedBooks.filter((b) => !existingHashes.has(b.hash));
          // Save even when uniqueNewBooks is empty: a re-downloaded book that
          // was previously deleted is already in currentLibrary as a tombstoned
          // row that importBook resurrected in place (cleared its `deletedAt`).
          // Skipping the save would leave the book tombstoned on disk after a
          // restart and never downloaded again (#5658).
          // An update of a book already in the library (same metaHash, new
          // file) re-keys its row in place, and importBook appends a deletedAt
          // tombstone for the retired hash to the array it was given — the
          // snapshot, not the store (#6703). Carry it over, or the tombstone is
          // never saved or pushed: the cloud keeps the old hash live and the
          // next pull shelves it again as a duplicate next to the updated book.
          // If the store replaced that row meanwhile (a progress save while the
          // book is open), the copy still holds the retired hash: the tombstone
          // takes its place, so only the re-keyed row stays live.
          const retired = new Map(
            librarySnapshot
              .slice(snapshotSize)
              .filter((b) => b.deletedAt)
              .map((b) => [b.hash, b]),
          );
          const merged = [
            ...uniqueNewBooks,
            ...currentLibrary.map((b) => (!b.deletedAt && retired.get(b.hash)) || b),
            ...[...retired.values()].filter((b) => !existingHashes.has(b.hash)),
          ];
          useLibraryStore.getState().setLibrary(merged);
          await appService.saveLibraryBooks(merged);
        };

        const { totalNewBooks, errors } = await syncSubscribedCatalogs(
          catalogs,
          appService,
          librarySnapshot,
          persistImportedBooks,
          (catalog) => jobs.get(catalog)!.signal,
        );
        if (!current()) return;

        if (verbose && totalNewBooks > 0) {
          eventDispatcher.dispatch('toast', {
            type: 'info',
            message: _('{{count}} new item(s) downloaded from OPDS', { count: totalNewBooks }),
          });
        }
        if (verbose && errors.length > 0) {
          eventDispatcher.dispatch('toast', {
            type: 'error',
            timeout: 4000,
            message: _('Failed to sync {{count}} OPDS catalog(s)', { count: errors.length }),
          });
        }
      } catch (error) {
        if (current()) console.error('OPDS subscription sync error:', error);
      } finally {
        unsubscribe();
        stop = undefined;
        if (current()) eventDispatcher.dispatch('opds-sync-complete');
        if (recheck) {
          recheck = false;
          void check(true);
        }
      }
    };

    // CatalogManager owns the debounce when a subscription is enabled.
    // Run immediately only on library load and feature activation.
    trigger.current = check;
    void check(false);
    return () => {
      trigger.current = null;
      stop?.();
    };
  }, [enabled, libraryLoaded, appService, _]);

  useEffect(() => {
    if (!subscribed) return;
    const handler = () => checkOPDSSubscriptions(true);
    eventDispatcher.on('check-opds-subscriptions', handler);
    const intervalId = setInterval(() => {
      void checkOPDSSubscriptions();
    }, AUTO_CHECK_INTERVAL_MS);
    return () => {
      clearInterval(intervalId);
      eventDispatcher.off('check-opds-subscriptions', handler);
    };
  }, [subscribed, checkOPDSSubscriptions]);

  return { checkOPDSSubscriptions };
}
