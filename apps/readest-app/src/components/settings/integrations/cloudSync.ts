import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import type {
  CloudSyncProviderKind,
  ForgettableConnection,
} from '@/services/sync/cloudSyncProvider';
import { settingsKeyForBackend, withConnectionForgotten } from '@/services/sync/cloudSyncProvider';
import { useSettingsStore } from '@/store/settingsStore';
import { broadcastGlobalSettings } from '@/utils/settingsSync';

export const withCloudProviderEnabled = (
  settings: SystemSettings,
  kind: CloudSyncProviderKind,
  enabled: boolean,
): SystemSettings => {
  const key = settingsKeyForBackend(kind);
  const slice = settings[key];
  const activating = enabled && !slice?.enabled;
  // Read before the write below re-stamps it: the stamp is what tells a
  // reconnect apart from a first-ever activation on this device.
  const firstActivation = activating && !slice?.providerSelectedAt;
  return {
    ...settings,
    [key]: {
      ...slice,
      enabled,
      ...(activating
        ? { ...(firstActivation ? { syncBooks: true } : {}), providerSelectedAt: Date.now() }
        : {}),
    },
  };
};

/**
 * Load the live settings, apply `apply`, then hydrate the store, persist, and
 * broadcast. Shared by the two writers below so a cloud-sync selection always
 * (a) persists, (b) hydrates the settings store even on routes where it was
 * never loaded (the OAuth callbacks), and (c) broadcasts to other windows — a
 * stale reader window would otherwise clobber the change on its next
 * whole-file save.
 */
const persistCloudSyncSelection = async (
  envConfig: EnvConfigType,
  apply: (settings: SystemSettings) => SystemSettings,
  forgottenConnection?: ForgettableConnection,
): Promise<SystemSettings> => {
  const store = useSettingsStore.getState();
  const appService = await envConfig.getAppService();
  const current = store.settings?.version ? store.settings : await appService.loadSettings();
  const next = apply(current);
  store.setSettings(next);
  await appService.saveSettings(next);
  void broadcastGlobalSettings(next, { includeCloudSyncProviders: true, forgottenConnection });
  return next;
};

/**
 * The single write path for switching a cloud sync provider on or off. Every
 * surface (the Cloud Sync checkboxes, each provider's connect/disconnect flow,
 * the Drive and OneDrive OAuth callbacks) routes through here.
 *
 * `mutate` runs BEFORE the toggle so connect flows can apply credentials or an
 * account label without pre-setting `enabled` (which would suppress the
 * activation side effects).
 */
export const persistCloudProviderEnabled = async (
  envConfig: EnvConfigType,
  kind: CloudSyncProviderKind,
  enabled: boolean,
  mutate: (settings: SystemSettings) => SystemSettings = (s) => s,
): Promise<SystemSettings> =>
  persistCloudSyncSelection(envConfig, (current) =>
    withCloudProviderEnabled(mutate(current), kind, enabled),
  );
export const forgetCloudProviderConnection = async (
  envConfig: EnvConfigType,
  kind: ForgettableConnection,
): Promise<SystemSettings> => {
  const next = await persistCloudSyncSelection(
    envConfig,
    (s) => withConnectionForgotten(s, kind),
    kind,
  );
  return next;
};
