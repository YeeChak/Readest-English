// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const createProviderMock = vi.fn();
vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: (...a: unknown[]) => createProviderMock(...a),
}));

import {
  getBookDataDestinations,
  hasBookDataDestination,
} from '@/services/sync/bookData/destinationsFor';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

const appService = {} as AppService;
const ids = async () => (await getBookDataDestinations(appService, 'h')).map((d) => d.id);

const setSettings = (patch: Partial<SystemSettings>) =>
  useSettingsStore.setState({ settings: { ...patch } as SystemSettings });

beforeEach(() => {
  createProviderMock
    .mockReset()
    .mockImplementation(async (kind: string) => ({ rootPath: '/', kind }));
  setSettings({});
});

describe('getBookDataDestinations', () => {
  test('returns every enabled file-sync backend', async () => {
    setSettings({
      webdav: { enabled: true },
      googleDrive: { enabled: true },
    } as Partial<SystemSettings>);
    expect(await ids()).toEqual(['webdav', 'gdrive']);
  });

  test('skips a backend whose provider cannot be built', async () => {
    setSettings({
      webdav: { enabled: true },
      googleDrive: { enabled: true },
    } as Partial<SystemSettings>);
    createProviderMock.mockImplementation(async (kind: string) =>
      kind === 'webdav' ? null : { rootPath: '/' },
    );
    expect(await ids()).toEqual(['gdrive']);
  });

  test('returns none when Book Data is off', async () => {
    setSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    setSettings({
      syncCategories: { book_data: false },
    } as Partial<SystemSettings>);
    expect(await ids()).toEqual([]);
    expect(createProviderMock).not.toHaveBeenCalled();
  });
});

describe('hasBookDataDestination', () => {
  test('counts an enabled backend without building its provider', () => {
    setSettings({ googleDrive: { enabled: true } } as Partial<SystemSettings>);
    expect(hasBookDataDestination('h')).toBe(true);
    setSettings({});
    expect(hasBookDataDestination('h')).toBe(false);
    expect(createProviderMock).not.toHaveBeenCalled();
  });

  test('counts none when Book Data is off', () => {
    setSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    setSettings({
      syncCategories: { book_data: false },
    } as Partial<SystemSettings>);
    expect(hasBookDataDestination('h')).toBe(false);
  });
});
