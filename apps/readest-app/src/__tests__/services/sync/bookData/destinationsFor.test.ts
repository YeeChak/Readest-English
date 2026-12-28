// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const connections = new Map<string, unknown>();
const createProviderMock = vi.fn();
vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: async (kind: string, settings: unknown) => {
    const provider = await createProviderMock(kind, settings);
    connections.set(kind, provider);
    return provider;
  },
  peekFileSyncProvider: (kind: string) => connections.get(kind),
}));

import {
  getBookDataDestinations,
  hasBookDataDestination,
} from '@/services/sync/bookData/destinationsFor';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import { FakeFileSyncProvider } from './fakeFileSyncProvider';

const appService = {} as AppService;
const ids = async () => (await getBookDataDestinations(appService, 'h')).map((d) => d.id);

const setSettings = (patch: Partial<SystemSettings>) =>
  useSettingsStore.setState({ settings: { ...patch } as SystemSettings });

beforeEach(() => {
  connections.clear();
  createProviderMock
    .mockReset()
    .mockImplementation(async (kind: string) => ({ rootPath: '/', kind }));
  setSettings({});
});

describe('getBookDataDestinations', () => {
  const connect = async (provider: FakeFileSyncProvider) => {
    setSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    createProviderMock.mockResolvedValue(provider);
    const [dest] = await getBookDataDestinations(appService, 'h');
    return dest!;
  };

  test('stops opening providers if book data was disabled while the first opened', async () => {
    setSettings({
      webdav: { enabled: true },
      googleDrive: { enabled: true },
    } as Partial<SystemSettings>);
    createProviderMock.mockImplementationOnce(async () => {
      setSettings({ syncCategories: { book_data: false } } as Partial<SystemSettings>);
      return new FakeFileSyncProvider();
    });
    expect(await ids()).toEqual([]);
    expect(createProviderMock).toHaveBeenCalledTimes(1);
  });

  test('a root change during directory creation cannot send the body to the previous folder', async () => {
    const provider = new FakeFileSyncProvider();
    const dest = await connect(provider);
    provider.ensureDir = async () => {
      connections.set('webdav', new FakeFileSyncProvider());
    };
    await expect(
      dest.write('h', 'tts', 'pack', new ArrayBuffer(1), 'audio/mpeg'),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(provider.files.size).toBe(0);
  });

  test('drops an in-flight read and stops listing, reading and writing after disabling the backend', async () => {
    const provider = new FakeFileSyncProvider();
    const dest = await connect(provider);
    const list = vi.spyOn(provider, 'list');
    const read = vi.spyOn(provider, 'readBinary').mockImplementation(async () => {
      setSettings({});
      return new ArrayBuffer(1);
    });
    expect(await dest.read('h', 'tts', 'pack')).toBeNull();
    expect(await dest.list('h', 'tts')).toBeNull();
    expect(await dest.read('h', 'tts', 'pack')).toBeNull();
    await expect(
      dest.write('h', 'tts', 'pack', new ArrayBuffer(1), 'audio/mpeg'),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(list).not.toHaveBeenCalled();
    expect(provider.ops).toEqual([]);
  });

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
