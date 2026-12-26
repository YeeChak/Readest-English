import { useMemo } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useTranslation } from '@/hooks/useTranslation';
import { formatSyncTimeFromNow } from '@/utils/time';
import {
  cloudProviderDisplayName,
  settingsKeyForBackend,
  type CloudSyncProviderKind,
} from '@/services/sync/cloudSyncProvider';
import { getReadyFileSyncBackends } from '@/services/sync/file/runLibrarySync';

/** One enabled provider's health, for a per-provider breakdown. */
export interface CloudSyncProviderStatus {
  kind: CloudSyncProviderKind;
  /** Product name — deliberately untranslated. */
  name: string;
  /** Newest successful sync for this provider, or 0 when it never synced. */
  lastSyncedAt: number;
  syncing: boolean;
  failed: boolean;
}

export interface CloudSyncStatus {
  providers: CloudSyncProviderStatus[];
  /** True while any provider is mid-run. */
  syncing: boolean;
  /** True when a provider's last run ended in a terminal error. */
  failed: boolean;
  /** Newest successful sync across every enabled provider, or 0. */
  lastSyncedAt: number;
  /** Ready-to-render status line for a menu row. */
  label: string;
}

/**
 * Sync health across every provider the user actually selected (#5062), shared
 * by the library Settings menu and the reader's View menu.
 */
export const useCloudSyncStatus = (): CloudSyncStatus => {
  const _ = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const fileSyncByKind = useFileSyncStore((state) => state.byKind);
  const fileSyncLastError = useFileSyncStore((state) => state.lastErrorByKind);

  return useMemo(() => {
    // Only backends that can actually run. A web Google Drive whose token
    // expired is still `enabled` but silently skipped, so counting it would
    // both inflate the provider list and lend its stale lastSyncedAt to
    // "Synced X ago".
    const backends = getReadyFileSyncBackends(settings);

    const providers: CloudSyncProviderStatus[] = [
      ...backends.map((kind) => ({
        kind,
        name: cloudProviderDisplayName(kind),
        lastSyncedAt: settings[settingsKeyForBackend(kind)]?.lastSyncedAt ?? 0,
        syncing: !!fileSyncByKind[kind]?.isSyncing,
        failed: !!fileSyncLastError[kind],
      })),
    ];

    const syncing = providers.some((p) => p.syncing);
    const failed = providers.some((p) => p.failed);
    const lastSyncedAt = Math.max(0, ...providers.map((p) => p.lastSyncedAt));

    const label = syncing
      ? _('Syncing…')
      : failed
        ? _('Sync failed')
        : lastSyncedAt
          ? _('Synced {{time}}', { time: formatSyncTimeFromNow(lastSyncedAt) })
          : _('Never synced');

    return { providers, syncing, failed, lastSyncedAt, label };
  }, [_, settings, fileSyncByKind, fileSyncLastError]);
};

export default useCloudSyncStatus;
