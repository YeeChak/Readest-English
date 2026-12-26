// @vitest-environment node
import { describe, expect, test, vi, beforeEach } from 'vitest';

vi.mock('@/utils/settingsSync', () => ({
  broadcastGlobalSettings: vi.fn(),
}));

import {
  forgetCloudProviderConnection,
  persistCloudProviderEnabled,
  withCloudProviderEnabled,
} from '@/components/settings/integrations/cloudSync';
import { useSettingsStore } from '@/store/settingsStore';
import { broadcastGlobalSettings } from '@/utils/settingsSync';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';

const mockBroadcastGlobalSettings = vi.mocked(broadcastGlobalSettings);

describe('withCloudProviderEnabled', () => {
  const both = {
    webdav: {
      enabled: true,
      serverUrl: 'https://dav',
      username: 'u',
      password: 'p',
      rootPath: '/',
    },
    googleDrive: { enabled: false, accountLabel: 'a@b.com' },
    s3: { enabled: false },
    onedrive: { enabled: false },
  } as unknown as SystemSettings;

  test('enabling one provider leaves the others alone', () => {
    const next = withCloudProviderEnabled(both, 'gdrive', true);
    expect(next.googleDrive.enabled).toBe(true);
    expect(next.webdav.enabled).toBe(true);
  });

  test('activation stamps syncBooks and providerSelectedAt on the off-to-on edge only', () => {
    const next = withCloudProviderEnabled(both, 'gdrive', true);
    expect(next.googleDrive.syncBooks).toBe(true);
    expect(next.googleDrive.providerSelectedAt).toBeTruthy();

    // An explicit opt-out survives a redundant re-activation.
    const optedOut = {
      ...next,
      googleDrive: { ...next.googleDrive, syncBooks: false },
    } as SystemSettings;
    const again = withCloudProviderEnabled(optedOut, 'gdrive', true);
    expect(again.googleDrive.syncBooks).toBe(false);
  });

  test('reconnecting a provider selected here before keeps its syncBooks opt-out', () => {
    // #6010: Disconnect only writes `enabled: false`, so `providerSelectedAt`
    // and the sub-toggles survive it. The reconnect's off -> on edge must not
    // resurrect the "mirror my library here" default over a deliberate opt-out
    // — buildWebDAVConnectSettings preserves syncBooks precisely so that a
    // reconnect is not a reset.
    const reconnecting = {
      ...both,
      googleDrive: {
        enabled: false,
        accountLabel: 'a@b.com',
        syncBooks: false,
        providerSelectedAt: 1_700_000_000_000,
      },
    } as unknown as SystemSettings;

    const next = withCloudProviderEnabled(reconnecting, 'gdrive', true);

    expect(next.googleDrive.enabled).toBe(true);
    expect(next.googleDrive.syncBooks).toBe(false);
    // The stamp still tracks the most recent selection on this device.
    expect(next.googleDrive.providerSelectedAt).toBeGreaterThan(1_700_000_000_000);
  });

  test('disabling a provider keeps its config so reconnecting is one click', () => {
    const next = withCloudProviderEnabled(both, 'webdav', false);
    expect(next.webdav.enabled).toBe(false);
    expect(next.webdav.serverUrl).toBe('https://dav');
    expect(next.webdav.password).toBe('p');
  });

  test('every provider can be off at once', () => {
    const next = withCloudProviderEnabled(both, 'webdav', false);
    expect(next.webdav.enabled).toBe(false);
  });
});

// The single write path for provider selection (#5062) — every side effect
// below must survive a future refactor of this 5-line orchestrator.
describe('persistCloudProviderEnabled', () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: {} as SystemSettings });
    mockBroadcastGlobalSettings.mockClear();
  });

  const makeEnvConfig = (
    saveSettings: (settings: SystemSettings) => Promise<void>,
    loadSettings?: () => Promise<SystemSettings>,
  ): EnvConfigType =>
    ({
      getAppService: vi.fn().mockResolvedValue({ saveSettings, loadSettings }),
    }) as unknown as EnvConfigType;

  test('hydrates the store, persists, and broadcasts with the provider flags included', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = makeEnvConfig(saveSettings);
    useSettingsStore.setState({
      settings: { version: 1, webdav: { enabled: false } } as unknown as SystemSettings,
    });

    const next = await persistCloudProviderEnabled(envConfig, 'gdrive', true);

    expect(useSettingsStore.getState().settings.googleDrive.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
    });
  });

  test('loads settings from the app service when the store was never hydrated (OAuth callback route)', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const loadSettings = vi
      .fn()
      .mockResolvedValue({ version: 1, webdav: { enabled: false } } as unknown as SystemSettings);
    const envConfig = makeEnvConfig(saveSettings, loadSettings);
    // Store starts unhydrated, as on a route that never loaded settings.
    useSettingsStore.setState({ settings: {} as SystemSettings });

    const next = await persistCloudProviderEnabled(envConfig, 'webdav', true);

    expect(loadSettings).toHaveBeenCalled();
    expect(useSettingsStore.getState().settings.webdav.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
    });
  });

  test('mutate runs before the toggle, so a connect flow supplying credentials still activates syncBooks', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = makeEnvConfig(saveSettings);
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: { enabled: false, syncBooks: false },
      } as unknown as SystemSettings,
    });

    // mutate sets syncBooks: false on a disabled provider. If the toggle runs
    // first (wrong order), it would set syncBooks: true, then mutate would
    // override it to false, and this assertion would fail. Correct order
    // (mutate then toggle) ensures the off-to-on edge fires after mutate,
    // so the toggle's syncBooks: true wins.
    const next = await persistCloudProviderEnabled(envConfig, 'webdav', true, (settings) => ({
      ...settings,
      webdav: {
        ...settings.webdav,
        serverUrl: 'https://dav.example.com',
        username: 'alice',
        password: 'hunter2',
        rootPath: '/Readest',
        syncBooks: false,
      },
    }));

    // The credentials from `mutate` made it through...
    expect(next.webdav.serverUrl).toBe('https://dav.example.com');
    expect(next.webdav.password).toBe('hunter2');
    // ...and because `mutate` didn't pre-set `enabled`, the toggle still saw
    // an off -> on edge and ran the activation side effects, overwriting
    // mutate's syncBooks: false with syncBooks: true.
    expect(next.webdav.enabled).toBe(true);
    expect(next.webdav.syncBooks).toBe(true);
    expect(next.webdav.providerSelectedAt).toBeTruthy();
  });
});

describe('forgetCloudProviderConnection (#7799)', () => {
  test.each([
    {
      kind: 'webdav' as const,
      saved: { serverUrl: 'https://dav', username: 'u', password: 'p', rootPath: '/Books' },
      forgotten: { serverUrl: '', username: '', password: '', rootPath: '/' },
    },
    {
      kind: 's3' as const,
      saved: {
        endpoint: 'https://s3',
        region: 'eu-west-1',
        bucket: 'b',
        accessKeyId: 'k',
        secretAccessKey: 's',
      },
      forgotten: { endpoint: '', region: 'auto', bucket: '', accessKeyId: '', secretAccessKey: '' },
    },
  ])('resets the $kind connection, uploads the reset, and tells other windows', async ({
    kind,
    saved,
    forgotten,
  }) => {
    const perDevice = { enabled: false, deviceId: 'dev-1', syncBooks: false, lastSyncedAt: 42 };
    useSettingsStore.setState({
      settings: { version: 1, [kind]: { ...perDevice, ...saved } } as unknown as SystemSettings,
    });
    mockBroadcastGlobalSettings.mockClear();
    // The publish reads the cleared connection back from the store.
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = {
      getAppService: vi.fn().mockResolvedValue({ saveSettings }),
    } as unknown as EnvConfigType;

    const next = await forgetCloudProviderConnection(envConfig, kind);
    expect(next[kind]).toEqual({ ...perDevice, ...forgotten });
    expect(useSettingsStore.getState().settings).toBe(next);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
      forgottenConnection: kind,
    });
  });
});
