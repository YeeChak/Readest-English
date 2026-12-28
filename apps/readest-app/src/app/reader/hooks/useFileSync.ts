import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { useBookProgress } from '@/store/readerProgressStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { getStyles } from '@/utils/style';
import { pickNewerUserStylesheets } from '@/utils/userStylesheets';
import type { BookNote } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { recordFlow } from '@/services/sync/dataFlow/log';
import type { FileSyncEngine } from '@/services/sync/file/engine';
import { configChanged, mergeBookConfig } from '@/services/sync/file/merge';
import type { RemoteBookConfig } from '@/services/sync/file/wire';
import { FileSyncError } from '@/services/sync/file/provider';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';
import {
  createFileSyncProvider,
  type FileSyncBackendKind,
} from '@/services/sync/file/providerRegistry';
import { canBackendRun } from '@/services/sync/file/runLibrarySync';
import {
  getActiveFileSyncBackends,
  settingsKeyForBackend,
} from '@/services/sync/cloudSyncProvider';
import { removeBookNoteOverlays } from '../utils/annotatorUtil';
import { useWindowActiveChanged } from './useWindowActiveChanged';

/**
 * Per-book file-sync hook — drives EVERY enabled third-party backend at once.
 *
 * Third-party backends are independently selectable (#5062). A book's
 * progress and annotations can be mirrored to several of them.
 *
 * The hook runs once per book. Isolate failures per backend, then merge
 * remote configs in backend order against the latest local config.
 * Switching connections invalidates outstanding reads and queued writes.
 * Closing the book keeps the final progress write for the same connection.
 *
 * Energy budget — these constants are deliberately tuned for mobile:
 *   - Push debounce: 5 s. Long enough to collapse a swipe burst into one PUT,
 *     short enough that an ordinary page-turn cadence (well over 5 s per page)
 *     still publishes each position instead of resetting the timer forever.
 *   - Pull cooldown: 60 s. Window focus shouldn't trigger a fresh fetch on every
 *     alt-tab; once a minute is plenty for cross-device drift.
 *   - Open-pull skip: 30 s. Quickly closing/reopening a book shouldn't re-fetch
 *     the same config that's already current in memory.
 *
 * Strategy, evaluated per backend:
 *   - 'silent' (default): always push and always pull, latest writer wins
 *   - 'send':   push only, never pull (this device feeds others)
 *   - 'receive': pull only, never push (this device follows others)
 *   - 'prompt': not implemented — falls back to 'silent'
 */

/**
 * Debounce window for auto-push triggered by progress / booknote churn.
 *
 * Trailing-only: every page turn restarts the timer, so the window is the
 * longest a position can sit unpublished during a reading pause. At 15 s a
 * steady reader kept resetting it and their position reached the other device
 * minutes late, or not until the book was closed (#5883).
 */
const PUSH_DEBOUNCE_MS = 5_000;
/** Minimum gap between automatic pulls (e.g. window-focus, open-book). */
const PULL_COOLDOWN_MS = 60_000;
/**
 * If this hook ran a successful pull less than this long ago for the current
 * book, skip the open-book pull entirely. `lastPulledAtRef` is instance state,
 * so close-then-reopen resets it; the skip only fires on re-runs within one hook
 * lifetime (navigating between books, or progress arriving in two ticks).
 */
const OPEN_PULL_SKIP_MS = 30_000;

/**
 * Whether a pull actually landed a remote reading position: the merged
 * location exists and differs from what this device already had. Drives the
 * same top-right "Reading Progress Synced" hint the native cloud sync shows,
 * so WebDAV / Google Drive give equal feedback.
 */
export const remoteProgressApplied = (
  localLocation: string | null | undefined,
  mergedLocation: string | null | undefined,
): boolean => !!mergedLocation && mergedLocation !== localLocation;

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A book's config file carries its progress and notes together, so one sync
// is one entry, shown as progress unless this backend syncs notes alone.
const flowOf = (connector: FileSyncBackendKind, wantProgress: boolean) =>
  ({ connector, kind: wantProgress ? 'progress' : 'notes' }) as const;

// The key excludes sync timestamps and device IDs. It is local to the hook and
// contains connection credentials, so never log it or use it as a DOM key.
function connectionKey(settings: SystemSettings) {
  const activeKinds = getActiveFileSyncBackends(settings);
  const w = settings.webdav;
  const c = settings.s3;
  return JSON.stringify(
    activeKinds.map((kind) => {
      const slice = settings[settingsKeyForBackend(kind)];
      const identity =
        kind === 'webdav'
          ? [w?.serverUrl, w?.username, w?.password, w?.rootPath]
          : kind === 's3'
            ? [c?.endpoint, c?.region, c?.bucket, c?.accessKeyId, c?.secretAccessKey]
            : kind === 'gdrive'
              ? settings.googleDrive?.accountLabel
              : kind === 'onedrive'
                ? settings.onedrive?.accountLabel
                : undefined;
      return [
        kind,
        identity,
        slice?.strategy,
        slice?.syncProgress,
        slice?.syncNotes,
        slice?.syncBooks,
      ];
    }),
  );
}

type Backend = { kind: FileSyncBackendKind; engine: FileSyncEngine };
type Connection = {
  engines: Backend[];
  confirmed?: ReadonlySet<FileSyncBackendKind>;
  closed: boolean;
  reading?: Promise<boolean>;
  writing?: Promise<void>;
  nextWrite?: () => Promise<void>;
};

// A slow PUT must not land after a newer position. A queued snapshot includes
// the book and its config, so it can still be written after the book closes.
function queueWrite(connection: Connection, write: () => Promise<void>) {
  connection.nextWrite = write;
  if (!connection.writing) {
    connection.writing = (async () => {
      try {
        while (connection.nextWrite) {
          const next = connection.nextWrite;
          connection.nextWrite = undefined;
          try {
            await next();
          } catch {
            // A failed timestamp save must not discard the waiting position.
            console.warn('Could not finish saving file sync status');
          }
        }
      } finally {
        connection.writing = undefined;
      }
    })();
  }
  return connection.writing;
}

export const useFileSync = (bookKey: string) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const getViewsById = useReaderStore((s) => s.getViewsById);
  const getView = useReaderStore((s) => s.getView);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  const setViewSettings = useReaderStore((s) => s.setViewSettings);
  const stylesheetsUpdatedAt = useReaderStore(
    (s) => s.getViewSettings(bookKey)?.userStylesheetsUpdatedAt,
  );
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  // Reactive: triggers the auto-push effect on page turns.
  const progress = useBookProgress(bookKey);

  /** Flips true on the first local change after a push, false right before each push. */
  const dirtyRef = useRef(false);
  /** Last successful pull timestamp; gates window-focus and open-book pulls. */
  const lastPulledAtRef = useRef(0);
  const hasPulledOnce = useRef(false);
  /** Backends whose book binary this instance already pushed. */
  const fileSyncedRef = useRef(new Set<FileSyncBackendKind>());
  /** Backends whose cover this instance already pushed. */
  const coverSyncedRef = useRef(new Set<FileSyncBackendKind>());
  /**
   * One-shot guard PER BACKEND so an expired session toasts once, not on
   * every page-turn — a `Set` rather than a single boolean, because one
   * backend can be healthy while a sibling's session is expired, and each
   * must be notified (and re-armed) independently.
   */
  const authNotifiedRef = useRef(new Set<FileSyncBackendKind>());

  // Per-backend settings slice + strategy helpers, replacing the old single
  // `providerSettings` / `allowPush` / `allowPull`.
  const sliceFor = useCallback(
    (kind: FileSyncBackendKind) => settings[settingsKeyForBackend(kind)],
    [settings],
  );
  const allowsPush = useCallback(
    (kind: FileSyncBackendKind) => (sliceFor(kind)?.strategy ?? 'silent') !== 'receive',
    [sliceFor],
  );
  const allowsPull = useCallback(
    (kind: FileSyncBackendKind) => (sliceFor(kind)?.strategy ?? 'silent') !== 'send',
    [sliceFor],
  );

  // Read latest settings from the store (not the closure) when patching a
  // backend's slice: pull → push can fire back-to-back when a book opens, and
  // a closure-based merge could clobber a sibling write.
  const ensureDeviceId = useCallback(
    (kind: FileSyncBackendKind): string => {
      const latest = useSettingsStore.getState().settings;
      const key = settingsKeyForBackend(kind);
      let id = latest[key]?.deviceId;
      if (!id) {
        id = uuidv4();
        const next = { ...latest, [key]: { ...latest[key], deviceId: id } };
        setSettings(next);
        saveSettings(envConfig, next);
      }
      return id;
    },
    [envConfig, setSettings, saveSettings],
  );

  /**
   * Stamp `lastSyncedAt` for every kind in `kinds` in ONE settings write —
   * looping backends through the single-kind version would persist the whole
   * settings file once per backend, and with 4 enabled backends that is 4
   * full writes per push cycle (every `PUSH_DEBOUNCE_MS` while reading) where
   * the single-backend original did 1. Reads the latest settings from the
   * store (not a closure) because pull and push can fire back-to-back on
   * book open, and a closure-based merge would clobber a sibling write.
   */
  const updateLastSyncedAt = useCallback(
    async (kinds: FileSyncBackendKind[], ts: number) => {
      if (kinds.length === 0) return;
      let next = useSettingsStore.getState().settings;
      for (const kind of kinds) {
        // A switch (rather than a generically-keyed write) keeps each
        // branch's settings slice type intact; `next[key] = { ...slice, ts }`
        // does not typecheck when `key` is a union of literal keys.
        switch (kind) {
          case 'webdav':
            next = { ...next, webdav: { ...next.webdav, lastSyncedAt: ts } };
            break;
          case 'gdrive':
            next = { ...next, googleDrive: { ...next.googleDrive, lastSyncedAt: ts } };
            break;
          case 's3':
            next = { ...next, s3: { ...next.s3, lastSyncedAt: ts } };
            break;
          case 'onedrive':
            next = { ...next, onedrive: { ...next.onedrive, lastSyncedAt: ts } };
            break;
          case 'icloud':
            next = { ...next, icloud: { ...next.icloud, lastSyncedAt: ts } };
            break;
        }
      }
      setSettings(next);
      await saveSettings(envConfig, next);
    },
    [envConfig, setSettings, saveSettings],
  );

  // The engine list is built asynchronously: Google Drive probes the OS
  // keychain to assemble its token store. Keyed on the connection-relevant
  // settings (not the whole settings object) so a `lastSyncedAt` write doesn't
  // rebuild it — which for Drive would re-probe the keychain on every push.
  const engineKey = useMemo(() => connectionKey(settings), [settings]);

  const [engines, setEngines] = useState<Backend[]>([]);
  const connectionRef = useRef<Connection | null>(null);
  useEffect(() => {
    // Replacing an endpoint of the same kind needs a fresh pull and its own
    // upload locks, just like enabling a different provider.
    connectionRef.current = null;
    hasPulledOnce.current = false;
    fileSyncedRef.current.clear();
    coverSyncedRef.current.clear();
    lastPulledAtRef.current = 0;
    dirtyRef.current = false;
    authNotifiedRef.current.clear();
    setEngines((previous) => (previous.length ? [] : previous));
    const activeKinds = getActiveFileSyncBackends(useSettingsStore.getState().settings);
    if (!appService || activeKinds.length === 0) return;
    const connection: Connection = { engines: [], closed: false };
    connectionRef.current = connection;
    (async () => {
      const { FileSyncEngine } = await import('@/services/sync/file/engine');
      if (connection.closed) return;
      const current = useSettingsStore.getState().settings;
      for (const kind of activeKinds) {
        try {
          // Same transport gate the library pass uses — an expired web Drive token
          // would otherwise abort every push and pull with a terminal AUTH_FAILED.
          if (!canBackendRun(kind)) continue;
          const provider = await createFileSyncProvider(kind, current);
          if (connection.closed) return;
          if (!provider) continue;
          const store = createAppLocalStore({ appService, settings: current, envConfig });
          const { syncProgress, syncNotes } = current[settingsKeyForBackend(kind)] ?? {};
          connection.engines.push({
            kind,
            engine: new FileSyncEngine(provider, store, { syncProgress, syncNotes }),
          });
        } catch {
          if (connection.closed) return;
          console.warn('Failed to initialize file sync provider', kind);
        }
      }
      if (connection.engines.length) setEngines(connection.engines);
    })().catch(() => {
      if (!connection.closed) console.warn('Failed to initialize file sync');
    });
    return () => {
      connection.closed = true;
    };
    // `engineKey` captures the connection-relevant settings; the rest is read
    // fresh inside the effect so unrelated settings writes don't rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineKey, appService, envConfig, bookKey]);

  const isReady = engines.length > 0;
  const pushProgress = engines.some(
    ({ kind }) => allowsPush(kind) && sliceFor(kind)?.syncProgress !== false,
  );
  const pushNotes = engines.some(
    ({ kind }) => allowsPush(kind) && sliceFor(kind)?.syncNotes !== false,
  );
  const pushConfig = pushProgress || pushNotes;
  const isOpen = useCallback(() => {
    const current = connectionRef.current;
    return current?.engines === engines && !current.closed;
  }, [engines]);

  /**
   * Notify (once) that a backend's session expired so the user knows to
   * reconnect — a single top-right reader `hint` (same affordance as the
   * native "Reading Progress Synced" hint), NOT a per-failure error toast.
   * Reset on a successful sync / backend-set change.
   */
  const notifyAuthExpiredOnce = useCallback(
    (kind: FileSyncBackendKind) => {
      if (authNotifiedRef.current.has(kind)) return;
      authNotifiedRef.current.add(kind);
      eventDispatcher.dispatch('hint', {
        bookKey,
        timeout: 5000,
        message:
          kind === 'gdrive' ? _('Google Drive session expired') : _('Cloud sync session expired'),
      });
    },
    [bookKey, _],
  );

  /** Map a sync error: surface an expired session once, log everything. */
  const handleSyncError = useCallback(
    (kind: FileSyncBackendKind, label: string, e: unknown) => {
      if (e instanceof FileSyncError && e.code === 'AUTH_FAILED') notifyAuthExpiredOnce(kind);
      console.warn(label, kind, e);
    },
    [notifyAuthExpiredOnce],
  );

  /**
   * Push the latest config (progress + booknotes) to every backend that
   * allows it. One backend failing must not stop the others.
   */
  const pushNow = useCallback(
    async (mode: 'pending' | 'close' | 'force' = 'force') => {
      const connection = connectionRef.current;
      // A final debounced write on close is intentional. A replaced or disabled
      // connection, on the other hand, must not receive any more work.
      if (!pushConfig || connection?.engines !== engines || (connection.closed && mode !== 'close'))
        return;
      // Sync now, the five-second timer and a window blur can all coincide
      // with a slow GET. Capture the config only after the merge has landed.
      if (connection.reading && mode !== 'close') {
        await connection.reading;
        if (!isOpen()) return;
      }
      if (mode !== 'force' && !dirtyRef.current) return;
      if (useReaderStore.getState().getViewState(bookKey)?.previewMode) return;
      const config = getConfig(bookKey);
      const book = getBookData(bookKey)?.book;
      if (!config || !book) return;

      // Bind the read result to this snapshot. A later pull can finish
      // while this write waits behind another provider.
      const confirmed = connection.confirmed;
      const wasDirty = dirtyRef.current;
      dirtyRef.current = false;
      // A slow closing write may outlive this hook's settings subscription.
      const stillConnected = () =>
        connectionRef.current === connection &&
        (!connection.closed || connectionKey(useSettingsStore.getState().settings) === engineKey);
      return queueWrite(connection, async () => {
        if (!stillConnected()) return;
        const pushedKinds: FileSyncBackendKind[] = [];
        for (const { kind, engine } of engines) {
          if (!allowsPush(kind)) continue;
          const ps = sliceFor(kind);
          const wantProgress = ps?.syncProgress ?? true;
          const wantNotes = ps?.syncNotes ?? true;
          if (!wantProgress && !wantNotes) continue;
          try {
            // A failed pull, or closing during one, gives us no proof that
            // this snapshot includes the other device's notes.
            const id = ensureDeviceId(kind);
            const pull = allowsPull(kind);
            if (!pull || confirmed !== connection.confirmed || !confirmed?.has(kind))
              await engine.pushBookConfig(book, config, id, { mergeBeforeWrite: pull });
            else await engine.pushBookConfig(book, config, id);
            if (!stillConnected()) return;
            recordFlow({ ...flowOf(kind, wantProgress), direction: 'push', bookTitle: book.title });
            // This backend's session is proven live — clear its own expired-auth
            // notice without touching a sibling's (still-expired) one.
            authNotifiedRef.current.delete(kind);
            pushedKinds.push(kind);
          } catch (e) {
            if (!stillConnected()) return;
            recordFlow({
              ...flowOf(kind, wantProgress),
              direction: 'push',
              bookTitle: book.title,
              error: describeError(e),
            });
            handleSyncError(kind, 'file sync push failed', e);
          }
        }
        if (pushedKinds.length > 0) {
          await updateLastSyncedAt(pushedKinds, Date.now());
        } else if (wasDirty && !connection.nextWrite) dirtyRef.current = true;
      });
    },
    [
      bookKey,
      engines,
      engineKey,
      pushConfig,
      isOpen,
      getConfig,
      getBookData,
      allowsPush,
      allowsPull,
      sliceFor,
      ensureDeviceId,
      updateLastSyncedAt,
      handleSyncError,
    ],
  );

  /**
   * Upload the book binary to every backend with syncBooks on. Cheap on the
   * steady state (a single HEAD per book per backend per session); re-runs
   * within the same instance no-op via `fileSyncedRef`.
   */
  const pushBookFileNow = useCallback(async () => {
    if (!isOpen()) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;
    const uploadedKinds: FileSyncBackendKind[] = [];
    for (const { kind, engine } of engines) {
      if (!allowsPush(kind)) continue;
      if (!(sliceFor(kind)?.syncBooks ?? false)) continue;
      if (fileSyncedRef.current.has(kind)) continue;
      fileSyncedRef.current.add(kind);
      try {
        const result = await engine.pushBookFile(book);
        if (!isOpen()) return;
        if (result.uploaded) uploadedKinds.push(kind);
        recordFlow({
          connector: kind,
          direction: 'push',
          kind: 'books',
          bookTitle: book.title,
          count: result.uploaded ? 1 : 0,
        });
      } catch (e) {
        if (!isOpen()) return;
        // Reset this backend's lock so a later trigger retries it.
        fileSyncedRef.current.delete(kind);
        recordFlow({
          connector: kind,
          direction: 'push',
          kind: 'books',
          bookTitle: book.title,
          error: describeError(e),
        });
        handleSyncError(kind, 'file sync book push failed', e);
      }
    }
    if (uploadedKinds.length > 0) await updateLastSyncedAt(uploadedKinds, Date.now());
  }, [
    isOpen,
    engines,
    bookKey,
    getBookData,
    allowsPush,
    sliceFor,
    updateLastSyncedAt,
    handleSyncError,
  ]);

  /**
   * Push the local cover image to every backend, independent of `syncBooks` —
   * covers are part of the book's metadata and the receiving device can't
   * regenerate them without the book bytes. Best-effort: a missing local
   * cover silently no-ops.
   */
  const pushBookCoverNow = useCallback(async () => {
    if (!isOpen()) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;
    for (const { kind, engine } of engines) {
      if (!allowsPush(kind)) continue;
      if (coverSyncedRef.current.has(kind)) continue;
      coverSyncedRef.current.add(kind);
      try {
        await engine.pushBookCover(book);
        if (!isOpen()) return;
      } catch (e) {
        if (!isOpen()) return;
        coverSyncedRef.current.delete(kind);
        handleSyncError(kind, 'file sync cover push failed', e);
      }
    }
  }, [isOpen, engines, bookKey, getBookData, allowsPush, handleSyncError]);

  /**
   * Download every enabled backend's config, then merge against the current
   * store. Reading progress, annotations and settings can change while any
   * of the providers or the sync timestamp save is in flight.
   */
  const readAndMerge = useCallback(async (): Promise<boolean> => {
    const connection = connectionRef.current;
    if (!connection || !isOpen()) return false;
    connection.confirmed = undefined;
    const confirmed = new Set<FileSyncBackendKind>();
    const book = getBookData(bookKey)?.book;
    if (!book || !getConfig(bookKey)) return false;

    const reportPullError = (kind: FileSyncBackendKind, wantProgress: boolean, error: unknown) => {
      recordFlow({
        ...flowOf(kind, wantProgress),
        direction: 'pull',
        bookTitle: book.title,
        error: describeError(error),
      });
      handleSyncError(kind, 'file sync pull failed', error);
    };
    const pulled: {
      kind: FileSyncBackendKind;
      wantProgress: boolean;
      wantNotes: boolean;
      remote: RemoteBookConfig | null;
    }[] = [];
    for (const { kind, engine } of engines) {
      if (!allowsPull(kind)) continue;
      const ps = sliceFor(kind);
      const wantProgress = ps?.syncProgress ?? true;
      const wantNotes = ps?.syncNotes ?? true;
      if (!wantProgress && !wantNotes) continue;
      try {
        const remote = await engine.readBookConfig(book);
        if (!isOpen()) return false;
        lastPulledAtRef.current = Date.now();
        authNotifiedRef.current.delete(kind);
        pulled.push({ kind, wantProgress, wantNotes, remote });
      } catch (error) {
        if (!isOpen()) return false;
        reportPullError(kind, wantProgress, error);
      }
    }

    if (pulled.length)
      await updateLastSyncedAt(
        pulled.map(({ kind }) => kind),
        Date.now(),
      );
    if (!isOpen()) return false;
    const config = getConfig(bookKey);
    if (!config) return false;

    let working = config;
    let mergedProgress = false;
    let mergedNotes: BookNote[] | undefined;
    for (const { kind, wantProgress, wantNotes, remote } of pulled) {
      const before = working;
      try {
        if (remote) {
          const { config: merged, notes } = mergeBookConfig(before, remote, {
            syncProgress: wantProgress,
            syncNotes: wantNotes,
          });
          if (wantNotes) mergedNotes = notes;
          working = merged;
          mergedProgress ||= wantProgress;
        }
        confirmed.add(kind);
        recordFlow({
          ...flowOf(kind, wantProgress),
          direction: 'pull',
          bookTitle: book.title,
          count: remote && configChanged(before, working) ? 1 : 0,
        });
      } catch (error) {
        reportPullError(kind, wantProgress, error);
      }
    }
    if (!mergedProgress && !mergedNotes) {
      connection.confirmed = confirmed;
      return false;
    }

    // Surface merged notes through the live view so highlights re-appear /
    // disappear without waiting for the next render pass. `mergedNotes` is
    // only ever set from a backend that wanted notes, so this already
    // reflects the notes that actually landed in `working`.
    if (mergedNotes) {
      const view = getView(bookKey);
      const previousById = new Map((config.booknotes ?? []).map((n) => [n.id, n]));
      for (const note of mergedNotes) {
        const prev = previousById.get(note.id);
        if (note.type === 'annotation' && note.deletedAt && (!prev || !prev.deletedAt)) {
          getViewsById(bookKey.split('-')[0]!).forEach((v) => removeBookNoteOverlays(v, note));
        } else if (note.type === 'annotation' && !note.deletedAt && note.cfi && view) {
          try {
            view.addAnnotation(note);
          } catch {
            // The annotation may not belong to the current spine index.
          }
        }
      }
    }

    // The open book reads its view settings from the reader store, not from
    // the stored config: a pulled book CSS (#8245) goes there too, or it stays
    // off screen and the next settings change writes the old one back. This
    // runs before setConfig: setViewSettings also writes the stored config,
    // and only `working` holds everything the pull merged (the page count too).
    const liveViewSettings = getViewSettings(bookKey);
    const stylesheets =
      liveViewSettings &&
      pickNewerUserStylesheets(liveViewSettings, working.viewSettings, liveViewSettings);
    if (liveViewSettings && stylesheets) {
      const viewSettings = { ...liveViewSettings, ...stylesheets };
      setViewSettings(bookKey, viewSettings);
      getView(bookKey)?.renderer.setStyles?.(getStyles(viewSettings));
    }
    // Omit the unchanged array so setConfig doesn't re-filter every local
    // annotation on a progress-only pull. Each merge returns a fresh config.
    if (!mergedNotes) delete working.booknotes;
    setConfig(bookKey, working);
    connection.confirmed = confirmed;
    // Parity with the native cloud sync (and KOSync): a merged remote position
    // has to move the LIVE view, not just the stored config. Writing the config
    // alone left the reader on the old page until the book was closed and
    // reopened, while the hint below already claimed the progress had been
    // applied (#5883). `working` is masked per backend, so this is skipped when
    // every pulling backend opted out of progress.
    if (remoteProgressApplied(config.location, working.location)) {
      const view = getView(bookKey);
      // Don't yank the view while previewing a deep-link target — the user came
      // here to look at a specific annotation. The merged config is already
      // stored, so the next open resolves to the synced position normally.
      const previewing = useReaderStore.getState().getViewState(bookKey)?.previewMode;
      if (view && !previewing) {
        // `view.goTo` swallows its own resolution failures, so an unresolvable
        // remote CFI leaves the reader where it is instead of throwing here.
        await view.goTo(working.location!);
        if (!isOpen()) return false;
        // Announce only once the position is actually on screen, so the hint
        // never lies about what the user is looking at.
        eventDispatcher.dispatch('hint', {
          bookKey,
          message: _('Reading Progress Synced'),
        });
      }
    }
    const latest = getConfig(bookKey);
    if (latest) {
      if (mergedProgress) await saveConfig(envConfig, bookKey, latest, settings);
      else await saveConfig(envConfig, bookKey, latest, settings, 'sync-notes');
    }
    return true;
  }, [
    isOpen,
    bookKey,
    engines,
    getConfig,
    getBookData,
    getView,
    getViewsById,
    getViewSettings,
    setViewSettings,
    setConfig,
    saveConfig,
    allowsPull,
    sliceFor,
    updateLastSyncedAt,
    envConfig,
    settings,
    handleSyncError,
    _,
  ]);

  const pullNow = useCallback(() => {
    const connection = connectionRef.current;
    if (!connection || !isOpen()) return Promise.resolve(false);
    connection.reading ??= readAndMerge().finally(() => {
      connection.reading = undefined;
    });
    return connection.reading;
  }, [isOpen, readAndMerge]);

  // Stash the latest callbacks in a ref so the event-bridge effect doesn't
  // re-bind on every render (pattern from useKOSync).
  const syncRefs = useRef({ pushNow, pullNow, pushBookFileNow, pushBookCoverNow });
  useEffect(() => {
    syncRefs.current = { pushNow, pullNow, pushBookFileNow, pushBookCoverNow };
  }, [pushNow, pullNow, pushBookFileNow, pushBookCoverNow]);

  const debouncedPush = useMemo(
    () => debounce(() => syncRefs.current.pushNow('pending'), PUSH_DEBOUNCE_MS),
    [],
  );

  const markDirtyAndSchedule = useCallback(() => {
    dirtyRef.current = true;
    debouncedPush();
  }, [debouncedPush]);

  // Pull once on book open (waiting for a known location), then push if the
  // remote was empty so the per-book directory is created on first use. The
  // book-file/cover uploads ride along on the same trigger.
  useEffect(() => {
    if (!isOpen()) return;
    if (!progress?.location) return;
    if (hasPulledOnce.current) return;
    hasPulledOnce.current = true;
    if (Date.now() - lastPulledAtRef.current < OPEN_PULL_SKIP_MS) return;
    (async () => {
      const merged = await syncRefs.current.pullNow();
      if (!isOpen()) return;
      if (!merged && pushConfig) {
        dirtyRef.current = true;
        await syncRefs.current.pushNow();
        if (!isOpen()) return;
      }
      await Promise.all([syncRefs.current.pushBookCoverNow(), syncRefs.current.pushBookFileNow()]);
    })();
  }, [isOpen, progress?.location, pushConfig]);

  // Auto-push on progress changes (debounced; the dirty check short-circuits).
  useEffect(() => {
    if (!pushProgress || !progress?.location) return;
    markDirtyAndSchedule();
  }, [pushProgress, progress?.location, markDirtyAndSchedule]);

  // Applying the book's own CSS turns no page, so it schedules its own push
  // (#8245).
  useEffect(() => {
    if (!pushConfig || !stylesheetsUpdatedAt) return;
    markDirtyAndSchedule();
  }, [pushConfig, stylesheetsUpdatedAt, markDirtyAndSchedule]);

  // Booknote mutations: hash on length + max(updatedAt, deletedAt) so a pure
  // re-render with a fresh array reference doesn't fire a push.
  const config = pushNotes ? getConfig(bookKey) : undefined;
  const booknoteFingerprint = useMemo(() => {
    const notes = config?.booknotes ?? [];
    let max = 0;
    for (const n of notes) {
      const t = Math.max(n.updatedAt ?? 0, n.deletedAt ?? 0);
      if (t > max) max = t;
    }
    return `${notes.length}:${max}`;
  }, [config?.booknotes]);
  useEffect(() => {
    if (!pushNotes) return;
    // The first render after a pull populates booknotes; don't treat as an edit.
    if (Date.now() - lastPulledAtRef.current < 1_000) return;
    markDirtyAndSchedule();
  }, [pushNotes, booknoteFingerprint, markDirtyAndSchedule]);

  // Manual triggers: settings UI / reader-close can dispatch these.
  useEffect(() => {
    if (!isReady) {
      debouncedPush.cancel();
      return;
    }
    const handlePush = (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      dirtyRef.current = pushConfig;
      fileSyncedRef.current.clear();
      coverSyncedRef.current.clear();
      debouncedPush.cancel();
      syncRefs.current.pushNow('pending');
      syncRefs.current.pushBookFileNow();
      syncRefs.current.pushBookCoverNow();
    };
    const handlePull = async (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      lastPulledAtRef.current = 0;
      hasPulledOnce.current = false;
      await syncRefs.current.pullNow();
    };
    eventDispatcher.on('push-file-sync', handlePush);
    eventDispatcher.on('pull-file-sync', handlePull);
    eventDispatcher.on('flush-file-sync', handlePush);
    return () => {
      eventDispatcher.off('push-file-sync', handlePush);
      eventDispatcher.off('pull-file-sync', handlePull);
      eventDispatcher.off('flush-file-sync', handlePush);
    };
  }, [bookKey, debouncedPush, isReady, pushConfig]);

  // Window blur ⇒ push pending changes. Window focus ⇒ pull (cooldown-gated).
  useWindowActiveChanged((isActive) => {
    if (!isReady) return;
    if (isActive) {
      if (Date.now() - lastPulledAtRef.current < PULL_COOLDOWN_MS) return;
      syncRefs.current.pullNow();
    } else if (dirtyRef.current) {
      debouncedPush.flush();
    }
  }, isReady);

  // A pending write may already be waiting for a read with no timer left.
  useEffect(() => {
    return () => {
      debouncedPush.cancel();
      if (dirtyRef.current) syncRefs.current.pushNow('close');
    };
  }, [debouncedPush]);

  return { pushNow, pullNow };
};

export default useFileSync;
