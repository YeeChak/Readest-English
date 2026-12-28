/**
 * Registry that maps a backend kind to a concrete {@link FileSyncProvider}, so
 * the reader hook and the Sync-now form stay backend-agnostic: they ask which
 * backends are enabled and build each one by kind, never naming WebDAV or Drive
 * directly.
 *
 * The settings view here is intentionally narrow — just the `enabled` flags plus
 * the WebDAV transport config — so this PR can land the seam without depending on
 * the full Google Drive settings shape and Integrations UI (which arrive with the
 * settings-UI phase). Drive builds itself from the env-baked client id + the
 * keychain token, so it needs no settings to construct.
 */
import type { FileSyncProvider } from './provider';
import { withTransferLog } from './transferLog';
import { buildBasePath, SYNC_LIBRARY_FILE } from './layout';
import type { S3Settings, WebDAVSettings } from '@/types/settings';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import { checkConnection as checkWebDAVConnection } from '@/services/sync/providers/webdav/client';
import { buildGoogleDriveProvider } from '@/services/sync/providers/gdrive/buildGoogleDriveProvider';
import { buildOneDriveProvider } from '@/services/sync/providers/onedrive/buildOneDriveProvider';
import { buildICloudProvider } from '@/services/sync/providers/icloud/buildICloudProvider';
import { createS3Provider } from '@/services/sync/providers/s3/S3Provider';

export type FileSyncBackendKind = 'webdav' | 'gdrive' | 's3' | 'onedrive' | 'icloud';

/** Minimal settings the registry reads to pick + build backends. */
export interface FileSyncBackendsSettings {
  webdav?: WebDAVSettings;
  googleDrive?: { enabled?: boolean };
  s3?: S3Settings;
  onedrive?: { enabled?: boolean };
  icloud?: { enabled?: boolean };
}

/**
 * One provider is memoised PER BACKEND and shared by every surface (the reader's
 * per-book sync, the library auto-sync, Sync now / pull to refresh). What makes
 * reuse worth it is the provider's path->id cache (Drive): a cold provider
 * re-resolves /Readest, books/ and library.json by name query on every engine
 * build, so one engine per book open/close/sync turned each user action into a
 * burst of redundant remote requests.
 *
 * The cache is keyed by backend kind because several backends now sync in the
 * same pass (#5062) — a single shared slot would have them evict each other on
 * every alternation. Each slot matches the connection-relevant settings,
 * so a config edit rebuilds that backend only; stale cached ids self-heal through
 * the provider's 404 eviction. Drive / OneDrive connect and disconnect must call
 * {@link resetFileSyncProviderCache} — their token source changes identity
 * without any key input changing. Other windows call it when they adopt the
 * provider switch (`useSettingsSync`).
 */
interface ProviderEntry {
  provider: FileSyncProvider;
  logged: FileSyncProvider;
}

interface ProviderSlot {
  matches(settings: FileSyncBackendsSettings): boolean;
  ready: Promise<ProviderEntry | null>;
  entry?: ProviderEntry;
}

const providerCache = new Map<FileSyncBackendKind, ProviderSlot>();

// Snapshot the connection fields separately. Joining them with a delimiter can
// match different credentials and rebuilds a string on every peek.
const matchConnection = (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): ProviderSlot['matches'] => {
  if (kind === 'webdav') {
    const { enabled, serverUrl, username, password, rootPath } = { ...settings.webdav };
    return ({ webdav: w }) =>
      w?.enabled === enabled &&
      w?.serverUrl === serverUrl &&
      w?.username === username &&
      w?.password === password &&
      w?.rootPath === rootPath;
  }
  if (kind === 's3') {
    const { enabled, endpoint, region, bucket, accessKeyId, secretAccessKey } = { ...settings.s3 };
    return ({ s3: s }) =>
      s?.enabled === enabled &&
      s?.endpoint === endpoint &&
      s?.region === region &&
      s?.bucket === bucket &&
      s?.accessKeyId === accessKeyId &&
      s?.secretAccessKey === secretAccessKey;
  }
  return () => true;
};

export const resetFileSyncProviderCache = (): void => {
  providerCache.clear();
};

/** Read the current connection without opening the keychain or issuing requests. */
export const peekFileSyncProvider = (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
) => {
  const slot = providerCache.get(kind);
  return slot?.matches(settings) ? slot.entry?.logged : undefined;
};

/**
 * Build the provider for one backend, or `null` when it cannot run here (WebDAV
 * without config, Drive without a baked client id / secure storage). Async
 * because Drive probes the keychain to assemble its token store.
 */
export const createFileSyncProvider = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
  parentTransferId?: string,
): Promise<FileSyncProvider | null> => {
  const slot = getProviderSlot(kind, settings);
  const cached = await slot.ready;
  if (!cached || providerCache.get(kind) !== slot || !slot.matches(settings)) return null;
  return parentTransferId
    ? withTransferLog(cached.provider, kind, parentTransferId)
    : cached.logged;
};

/**
 * Read-only reachability probe. HEAD resolves null for a missing library index,
 * which still proves the backend answered with a valid login; it throws otherwise.
 */
export const checkFileSyncBackend = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<boolean> => {
  const slot = getProviderSlot(kind, settings);
  const isCurrent = () => providerCache.get(kind) === slot && slot.matches(settings);
  const cached = await slot.ready;
  if (!cached || !isCurrent()) return false;
  const { provider } = cached;
  const index = await provider.head(`${buildBasePath(provider.rootPath)}/${SYNC_LIBRARY_FILE}`);
  if (!isCurrent()) return false;
  // WebDAV answers 404 for a missing index and a missing root alike.
  if (!index && kind === 'webdav' && settings.webdav) {
    const { serverUrl, username, password, rootPath } = settings.webdav;
    const root = await checkWebDAVConnection({ serverUrl, username, password }, rootPath);
    if (!isCurrent()) return false;
    if (root.code === 'ROOT_NOT_FOUND') throw new Error('Root directory not found');
  }
  return true;
};

const buildProvider = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<FileSyncProvider | null> => {
  switch (kind) {
    case 'webdav':
      return settings.webdav ? createWebDAVProvider(settings.webdav) : null;
    case 's3':
      return settings.s3 ? createS3Provider(settings.s3) : null;
    case 'onedrive':
      return buildOneDriveProvider();
    case 'icloud':
      return buildICloudProvider();
    case 'gdrive':
      return buildGoogleDriveProvider();
  }
};

// Install a slot before the keychain answers. Concurrent callers share it;
// a reset detaches it without letting a late answer replace the new account.
const getProviderSlot = (kind: FileSyncBackendKind, settings: FileSyncBackendsSettings) => {
  const cached = providerCache.get(kind);
  if (cached?.matches(settings)) return cached;
  const slot: ProviderSlot = {
    matches: matchConnection(kind, settings),
    ready: buildProvider(kind, settings)
      .then((provider) => {
        if (!provider || providerCache.get(kind) !== slot) return null;
        slot.entry = { provider, logged: withTransferLog(provider, kind) };
        return slot.entry;
      })
      .finally(() => {
        if (!slot.entry && providerCache.get(kind) === slot) providerCache.delete(kind);
      }),
  };
  providerCache.set(kind, slot);
  return slot;
};
