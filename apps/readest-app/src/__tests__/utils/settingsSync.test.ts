// @vitest-environment happy-dom
import { describe, expect, test, vi, beforeEach } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import type { FileSystem } from '@/types/system';

vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({ label: 'main' })),
}));

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: vi.fn(() => true),
}));

import { emit } from '@tauri-apps/api/event';
import { getDefaultViewSettings } from '@/services/settingsService';
import {
  DEFAULT_SYSTEM_SETTINGS,
  DEFAULT_READSETTINGS,
  DEFAULT_WEBDAV_SETTINGS,
} from '@/services/constants';
import {
  broadcastGlobalSettings,
  mergeSyncedGlobalSettings,
  type SettingsSyncPayload,
} from '@/utils/settingsSync';

const local = {
  ...DEFAULT_SYSTEM_SETTINGS,
  webdav: { ...DEFAULT_WEBDAV_SETTINGS, enabled: false, password: 'secret' },
  globalViewSettings: {},
  globalReadSettings: {},
} as unknown as SystemSettings;

test('keeps Readwise progress across windows only for the same connection', () => {
  const readwise = { ...local.readwise, accessToken: 'fixture', lastSyncedAt: 100 };
  const current = {
    ...local,
    readwise: { ...readwise, noteCursors: { baseline: 20, byBook: { one: 80, two: 95 } } },
  };
  const other = {
    ...local,
    readwise: {
      ...readwise,
      noteCursors: { baseline: 20, byBook: { one: 90, two: 83, three: 99 } },
    },
  };
  expect(mergeSyncedGlobalSettings(current, other, {}).readwise.noteCursors?.byBook).toEqual({
    one: 90,
    two: 95,
    three: 99,
  });
  const changed = {
    ...other,
    readwise: { ...readwise, baseUrl: 'https://other.invalid', lastSyncedAt: 0 },
  };
  expect(
    mergeSyncedGlobalSettings(current, changed, {}).readwise.noteCursors?.byBook,
  ).not.toHaveProperty('one');
});

test('ignores an obsolete provider in a broadcast from an older window', () => {
  const cloudSyncProviders = {
    webdav: { enabled: true },
    googleDrive: { enabled: false },
    readestCloud: { enabled: true },
  };
  const merged = mergeSyncedGlobalSettings(local, local, { cloudSyncProviders });
  expect(merged.webdav?.enabled).toBe(true);
  expect(merged).not.toHaveProperty('readestCloud');
});

describe('mergeSyncedGlobalSettings: icloud', () => {
  test('applies broadcast icloud provider flags', () => {
    const merged = mergeSyncedGlobalSettings(local, local, {
      cloudSyncProviders: {
        webdav: { enabled: false },
        googleDrive: { enabled: false },
        icloud: { enabled: true, providerSelectedAt: 123 },
      },
    });
    expect(merged.icloud?.enabled).toBe(true);
    expect(merged.icloud?.providerSelectedAt).toBe(123);
  });

  test('a payload without icloud leaves the local value untouched', () => {
    const withICloud = { ...local, icloud: { enabled: true } } as SystemSettings;
    const merged = mergeSyncedGlobalSettings(withICloud, withICloud, {
      cloudSyncProviders: {
        webdav: { enabled: false },
        googleDrive: { enabled: false },
      },
    });
    expect(merged.icloud?.enabled).toBe(true);
  });
});

// Real SystemSettings fixture built from the app's own default-settings
// factories (the same ones `loadSettings` uses), so this exercises the real
// `broadcastGlobalSettings` end to end instead of mocking the whole module.
const defaultGlobalViewSettings = getDefaultViewSettings({
  fs: {} as FileSystem,
  isMobile: false,
  isEink: false,
  isAppDataSandbox: false,
});

function makeFullSettings(overrides: Partial<SystemSettings> = {}): SystemSettings {
  return {
    ...DEFAULT_SYSTEM_SETTINGS,
    version: 1,
    localBooksDir: '/books',
    customFonts: [],
    customTextures: [],
    opdsCatalogs: [],
    savedBookCoverForLockScreen: '',
    savedBookCoverForLockScreenPath: '',
    globalReadSettings: DEFAULT_READSETTINGS,
    globalViewSettings: defaultGlobalViewSettings,
    ...overrides,
  } as SystemSettings;
}

describe('broadcastGlobalSettings: provider flags in the emitted payload', () => {
  beforeEach(() => {
    vi.mocked(emit).mockClear();
  });

  const capturePayload = (): SettingsSyncPayload => {
    const call = vi.mocked(emit).mock.calls[0];
    return call![1] as SettingsSyncPayload;
  };

  test('never carries credentials or lastSyncedAt', async () => {
    const settings = makeFullSettings({
      webdav: {
        ...DEFAULT_WEBDAV_SETTINGS,
        enabled: true,
        password: 'hunter2',
        lastSyncedAt: 999,
      },
    });

    await broadcastGlobalSettings(settings, { includeCloudSyncProviders: true });

    const payload = capturePayload();
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('lastSyncedAt');
  });
});

describe('a forgotten WebDAV / S3 connection reaches other windows (#7799)', () => {
  test('the receiving window resets the forgotten connection and keeps per-device fields', () => {
    const receiver = {
      ...local,
      webdav: {
        ...DEFAULT_WEBDAV_SETTINGS,
        serverUrl: 'https://dav.example.com',
        username: 'alice',
        password: 'hunter2',
        rootPath: '/Books',
        deviceId: 'dev-1',
        lastSyncedAt: 42,
      },
    } as SystemSettings;

    const merged = mergeSyncedGlobalSettings(receiver, receiver, {
      forgottenConnection: 'webdav',
    });

    expect(merged.webdav).toMatchObject({
      serverUrl: '',
      username: '',
      password: '',
      rootPath: '/',
      deviceId: 'dev-1',
      lastSyncedAt: 42,
    });
  });

  test('the broadcast names the forgotten connection', async () => {
    vi.mocked(emit).mockClear();

    await broadcastGlobalSettings(makeFullSettings(), { forgottenConnection: 's3' });

    const payload = vi.mocked(emit).mock.calls[0]![1] as SettingsSyncPayload;
    expect(payload.forgottenConnection).toBe('s3');
  });
});
