import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import type { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { debounce } from '@/utils/debounce';
import { PageboundBookError, PageboundClient, type PageboundSession } from '@/services/pagebound';
import { recordFlow } from '@/services/sync/dataFlow/log';
import type { PageboundSettings } from '@/types/settings';
import type { PageboundBookLink } from '@/types/book';

// Every push adds a reading update to the user's Pagebound stats, so auto-sync
// sends at most one a minute.
const PAGEBOUND_SYNC_DEBOUNCE_MS = 60000;

const recordPush = (bookTitle: string, error?: string) =>
  recordFlow({ connector: 'pagebound', direction: 'push', kind: 'progress', bookTitle, error });

const savePagebound = async (envConfig: EnvConfigType, patch: Partial<PageboundSettings>) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const newSettings = { ...settings, pagebound: { ...settings.pagebound, ...patch } };
  setSettings(newSettings);
  await saveSettings(envConfig, newSettings);
};

export const usePageboundSync = (bookKey: string, location?: string) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const getConfig = useBookDataStore((s) => s.getConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const mode = useSettingsStore(({ settings: { pagebound } }) => {
    if (!pagebound?.enabled || !pagebound.refreshToken) return 'off';
    return pagebound.autoSync === true ? 'auto' : 'manual';
  });
  const autoLocation = mode === 'auto' ? location : undefined;
  const pendingPosition = useRef<{ token: string } | null>(null);
  // Each push can add the book to the shelf and always adds a reading update,
  // so a push requested while one is running is dropped, not doubled.
  const pushingRef = useRef(false);

  // Remember the auto-matched book so later pushes skip the search and the
  // book menu shows it; never overwrite a link the user picked meanwhile.
  const rememberLink = useCallback(
    async (link: PageboundBookLink, connected: () => boolean) => {
      const config = getConfig(bookKey);
      if (!config || config.pagebound) return;
      const { settings } = useSettingsStore.getState();
      await saveConfig(envConfig, bookKey, { ...config, pagebound: link }, settings);
      const latest = getConfig(bookKey);
      if (connected() && latest && !latest.pagebound) setConfig(bookKey, { pagebound: link });
    },
    [bookKey, envConfig, getConfig, saveConfig, setConfig],
  );

  const pushProgress = useCallback(
    async ({ silent }: { silent: boolean }) => {
      const config = getConfig(bookKey);
      const book = getBookData(bookKey)?.book;
      const { pagebound } = useSettingsStore.getState().settings;
      if (!config || !book || !pagebound?.enabled || !pagebound.refreshToken) return false;
      if (pushingRef.current) return false;
      pushingRef.current = true;

      // Track our own renewal without crediting a different account for a
      // response that arrived after disconnect or a new sign-in.
      let token = pagebound.refreshToken;
      const controller = new AbortController();
      const connected = () => {
        const current = useSettingsStore.getState().settings.pagebound;
        return (
          !controller.signal.aborted &&
          !!current?.enabled &&
          current.refreshToken === token &&
          (!silent || current.autoSync === true)
        );
      };
      const client = new PageboundClient(
        pagebound,
        async (session: PageboundSession) => {
          if (!connected()) return;
          const pending = pendingPosition.current;
          if (pending?.token === token) pending.token = session.refreshToken;
          token = session.refreshToken;
          await savePagebound(envConfig, session);
        },
        controller.signal,
      );
      // A close can intentionally flush an update. Watch the connection
      // until that push settles, independently of the reader's lifetime.
      const unsubscribe = useSettingsStore.subscribe(() => {
        if (!connected()) controller.abort();
      });
      let delivered = false;
      try {
        // Only an explicit push is shared with followers, like a manual
        // update in Pagebound; page-turn syncs stay out of their feeds.
        const link = await client.pushProgress(book, config, { broadcast: !silent });
        if (!connected()) return false;
        delivered = true;
        recordPush(book.title);
        await rememberLink(link, connected);
        if (!connected()) return false;
        await savePagebound(envConfig, { lastSyncedAt: Date.now() });
        if (!silent && connected()) {
          eventDispatcher.dispatch('toast', {
            message: _('Reading progress synced to Pagebound'),
            type: 'success',
          });
        }
      } catch (error) {
        if (!connected()) return false;
        console.error('Pagebound progress sync failed:', error);
        // One book it can't take says nothing about the connection.
        if (!(error instanceof PageboundBookError)) {
          recordPush(book.title, error instanceof Error ? error.message : String(error));
        }
        if (!silent) {
          eventDispatcher.dispatch('toast', {
            message: _('Pagebound progress sync failed: {{error}}', {
              error: error instanceof Error ? error.message : String(error),
            }),
            type: 'error',
          });
        }
      } finally {
        unsubscribe();
        pushingRef.current = false;
      }
      return delivered;
    },
    [_, bookKey, envConfig, getBookData, getConfig, rememberLink],
  );

  const debouncedAutoPush = useMemo(
    () =>
      debounce(() => {
        const pending = pendingPosition.current;
        pendingPosition.current = null;
        const { pagebound } = useSettingsStore.getState().settings;
        if (!pending || pagebound?.autoSync !== true || pending.token !== pagebound.refreshToken)
          return;
        void pushProgress({ silent: true });
      }, PAGEBOUND_SYNC_DEBOUNCE_MS),
    [pushProgress],
  );

  useEffect(() => {
    if (mode === 'off') return;
    const handlePush = async (event: CustomEvent) => {
      if (event.detail.bookKey !== bookKey) return;
      const position = pendingPosition.current;
      const sent = await pushProgress({ silent: false });
      // The manual update already counted this position. Keep a newer one
      // queued if the reader turned a page during the request.
      if (sent && position === pendingPosition.current) {
        pendingPosition.current = null;
        debouncedAutoPush.cancel();
      }
    };
    // Flush a pending auto-push when the book closes or the user taps Sync.
    const handleFlush = (event: CustomEvent) => {
      if (event.detail.bookKey !== bookKey) return;
      debouncedAutoPush.flush();
    };
    eventDispatcher.on('pagebound-push-progress', handlePush);
    if (mode === 'auto') eventDispatcher.on('sync-book-progress', handleFlush);
    return () => {
      eventDispatcher.off('pagebound-push-progress', handlePush);
      if (mode === 'auto') eventDispatcher.off('sync-book-progress', handleFlush);
      pendingPosition.current = null;
      debouncedAutoPush.cancel();
    };
  }, [bookKey, mode, pushProgress, debouncedAutoPush]);

  useEffect(() => {
    if (mode !== 'auto') return;
    const token = useSettingsStore.getState().settings.pagebound?.refreshToken;
    if (!token) return;
    pendingPosition.current = { token };
    debouncedAutoPush();
  }, [autoLocation, mode, debouncedAutoPush]);
};
