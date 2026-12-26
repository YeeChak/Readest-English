import { SyncOutbox } from '@/services/sync/file/outbox';
import {
  defaultEntitySyncPrefs,
  syncAllLocalFirstEntities,
  type EntitySyncPrefs,
  type EntityData,
  type EntitySyncContext,
  type SyncEntityKind,
} from '@/services/sync/file/entities';
import type { SyncConflictRecord, FileSyncProvider } from '@/services/sync/file/provider';
import { create } from 'zustand';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';

/**
 * Shared in-flight state for the library-wide file-sync "Sync now" run,
 * generalised across backends (WebDAV, Google Drive, ...). Was `webdavSyncStore`.
 *
 * Lives outside React component state so the sync survives navigation inside the
 * Settings dialog (drilling out to the Integrations list, or closing the dialog
 * and reopening it) — a component `useState` would be destroyed on unmount,
 * leaving a re-enabled "Sync now" button while the original `syncLibrary`
 * promise was still running, with no progress affordance.
 *
 * Two responsibilities:
 *   - **Per-backend progress.** Each backend has its own progress entry under
 *     {@link byKind} so its Integrations row + form can render independently.
 *   - **A global library-sync mutex.** Every backend's `syncLibrary` mutates the
 *     SAME local library (adds downloaded books, reconciles metadata), so two
 *     backends must not run a manual Sync now at once. {@link beginSync} acquires
 *     the lock and returns `false` when another backend already holds it.
 *
 * Scope is deliberately narrow: only the manual library Sync now path uses this
 * (the per-book reader hook tracks its own refs and surfaces no button), and it
 * is process-local — never persisted, so an app killed mid-sync starts fresh.
 */
export interface ProviderSyncProgress {
  /** True while this backend's library-wide Sync now is running. */
  isSyncing: boolean;
  /** Localised status line (e.g. "Uploading 3 / 12"), or null when idle. */
  progressLabel: string | null;
  /** Secondary line — the current book's title — or null. */
  progressDetail: string | null;
  /** Wall-clock millis when this backend's run kicked off, or null. */
  startedAt: number | null;
}

/** Stable idle snapshot, so absent-backend selectors keep a constant identity. */
const IDLE: ProviderSyncProgress = Object.freeze({
  isSyncing: false,
  progressLabel: null,
  progressDetail: null,
  startedAt: null,
});

type EntityStatus = {
  lastSyncedAt?: number;
  status: 'idle' | 'syncing' | 'ok' | 'error';
  error?: string;
};
let sessionPassphrase: string | undefined;
export const fileSyncOutbox = new SyncOutbox('readest-sync-outbox', (outboxPendingCount) =>
  useFileSyncStore.setState({ outboxPendingCount }),
);
interface FileSyncState {
  entitySyncPrefs: EntitySyncPrefs;
  e2eeEnabled: boolean;
  outboxPendingCount: number;
  recentConflicts: SyncConflictRecord[];
  entityStatuses: Record<SyncEntityKind, EntityStatus>;
  setEntitySyncPrefs: (prefs: Partial<EntitySyncPrefs>) => void;
  setEncryption: (enabled: boolean, passphrase?: string) => void;
  recordConflict: (record: SyncConflictRecord) => void;
  /** Apply the merged snapshot durably before acknowledging queued edits. */
  flushEntities: (
    provider: FileSyncProvider,
    context: Omit<EntitySyncContext, 'prefs' | 'passphrase' | 'e2eeEnabled' | 'data'>,
    read: () => Promise<Partial<EntityData>>,
    apply: (merged: Partial<EntityData>) => Promise<void>,
  ) => Promise<void>;
  syncEntities: (
    provider: FileSyncProvider,
    context: Omit<EntitySyncContext, 'prefs' | 'passphrase' | 'e2eeEnabled'>,
  ) => Promise<Partial<EntityData>>;

  /** Per-backend progress; absent entries are idle (see {@link IDLE}). */
  byKind: Partial<Record<FileSyncBackendKind, ProviderSyncProgress>>;
  /** The backend currently holding the library-sync lock, or null when free. */
  activeKind: FileSyncBackendKind | null;
  /**
   * Last terminal sync error per backend, surviving `endSync` so health
   * surfaces (the SettingsMenu sync row, the chooser row status) can show
   * "Sync failed" after the run finished. Cleared (set to null) by the
   * next successful run. Process-local like the rest of this store — the
   * durable "last synced" timestamp lives in the provider settings slice.
   */
  lastErrorByKind: Partial<Record<FileSyncBackendKind, string | null>>;

  /**
   * Acquire the library-sync mutex for `kind` and mark it syncing. Returns
   * `true` on success; `false` (leaving state untouched) when another backend
   * already holds the lock. Callers MUST honour a `false` return and not sync.
   */
  beginSync: (kind: FileSyncBackendKind, initialLabel: string) => boolean;
  /**
   * Hand the library-sync lock from the current backend to the next one WITHOUT
   * releasing it. A multi-backend sync pass (#5062) must stay exclusive end to
   * end — releasing between backends would let the debounced auto-sync start a
   * second reconcile of the same local library. Marks the previous backend idle
   * and the new one syncing, so each provider row renders its own progress.
   *
   * Only valid while this caller holds the lock (i.e. after a `true` from
   * {@link beginSync}); it is a no-op when the lock is free.
   */
  switchSync: (kind: FileSyncBackendKind, label: string) => void;
  updateProgress: (kind: FileSyncBackendKind, label: string, detail?: string | null) => void;
  endSync: (kind: FileSyncBackendKind) => void;
  setLastError: (kind: FileSyncBackendKind, message: string | null) => void;
}

export const useFileSyncStore = create<FileSyncState>((set, get) => ({
  entitySyncPrefs: defaultEntitySyncPrefs,
  e2eeEnabled: false,
  outboxPendingCount: 0,
  recentConflicts: [],
  entityStatuses: {
    vocabulary: { status: 'idle' },
    settings: { status: 'idle' },
    bookshelves: { status: 'idle' },
    aiConfig: { status: 'idle' },
    dictionaries: { status: 'idle' },
  },
  setEncryption: (enabled, passphrase) => {
    sessionPassphrase = enabled ? passphrase : undefined;
    set({ e2eeEnabled: enabled });
  },
  setEntitySyncPrefs: (prefs) =>
    set((s) => ({ entitySyncPrefs: { ...s.entitySyncPrefs, ...prefs } })),
  recordConflict: (record) =>
    set((s) => ({ recentConflicts: [...s.recentConflicts, record].slice(-50) })),
  flushEntities: async (provider, context, read, apply) => {
    const ready = (await fileSyncOutbox.peekReady()).filter(
      (item) => get().entitySyncPrefs[item.entityKind],
    );
    if (!ready.length) return;
    try {
      const snapshot = await read();
      const data = Object.fromEntries(
        ready.map(({ entityKind }) => {
          if (!snapshot[entityKind]) throw new Error('Missing pending sync data');
          return [entityKind, snapshot[entityKind]];
        }),
      );
      const merged = await get().syncEntities(provider, { ...context, data });
      await apply(merged);
      for (const item of ready) if (merged[item.entityKind]) await fileSyncOutbox.markDone(item.id);
    } catch (error) {
      for (const item of ready) await fileSyncOutbox.markFailed(item.id, 'Entity sync failed');
      throw error;
    }
  },
  syncEntities: async (provider, context) => {
    const { entitySyncPrefs, e2eeEnabled, recordConflict } = get();
    const active = new Set<SyncEntityKind>();
    const update = (kind: SyncEntityKind, status: EntityStatus['status']) => {
      if (status === 'syncing') active.add(kind);
      else active.delete(kind);
      set((s) => ({
        entityStatuses: {
          ...s.entityStatuses,
          [kind]: {
            status,
            lastSyncedAt: status === 'ok' ? Date.now() : s.entityStatuses[kind].lastSyncedAt,
            error: status === 'error' ? 'Sync failed' : undefined,
          },
        },
      }));
      if (status !== 'idle') context.onStatus?.(kind, status);
    };
    try {
      return await syncAllLocalFirstEntities(provider, {
        ...context,
        prefs: entitySyncPrefs,
        e2eeEnabled,
        passphrase: sessionPassphrase,
        onConflict: (r) => {
          recordConflict(r);
          context.onConflict?.(r);
        },
        onStatus: update,
      });
    } catch (error) {
      for (const kind of active) update(kind, 'error');
      throw error;
    }
  },
  byKind: {},
  activeKind: null,
  lastErrorByKind: {},

  beginSync: (kind, initialLabel) => {
    // Global mutex: only one backend's library sync at a time, since they all
    // mutate the same local library.
    if (get().activeKind !== null) return false;
    set((s) => ({
      activeKind: kind,
      byKind: {
        ...s.byKind,
        [kind]: {
          isSyncing: true,
          progressLabel: initialLabel,
          progressDetail: null,
          startedAt: Date.now(),
        },
      },
    }));
    return true;
  },

  switchSync: (kind, label) =>
    set((s) => {
      if (s.activeKind === null) return s;
      const previous = s.activeKind;
      return {
        activeKind: kind,
        byKind: {
          ...s.byKind,
          ...(previous !== kind ? { [previous]: IDLE } : {}),
          [kind]: {
            isSyncing: true,
            progressLabel: label,
            progressDetail: null,
            startedAt: Date.now(),
          },
        },
      };
    }),

  updateProgress: (kind, label, detail = null) =>
    set((s) => ({
      byKind: {
        ...s.byKind,
        [kind]: {
          ...(s.byKind[kind] ?? IDLE),
          isSyncing: true,
          progressLabel: label,
          progressDetail: detail,
        },
      },
    })),

  endSync: (kind) =>
    set((s) => ({
      activeKind: s.activeKind === kind ? null : s.activeKind,
      byKind: { ...s.byKind, [kind]: IDLE },
    })),

  setLastError: (kind, message) =>
    set((s) => ({ lastErrorByKind: { ...s.lastErrorByKind, [kind]: message } })),
}));

/** Per-backend progress, idle when the backend has never started a run. */
export const selectProviderSyncProgress =
  (kind: FileSyncBackendKind) =>
  (state: FileSyncState): ProviderSyncProgress =>
    state.byKind[kind] ?? IDLE;

if (typeof indexedDB !== 'undefined') {
  void fileSyncOutbox
    .getStats()
    .then(({ pending }) => useFileSyncStore.setState({ outboxPendingCount: pending }))
    .catch(() => {});
}
