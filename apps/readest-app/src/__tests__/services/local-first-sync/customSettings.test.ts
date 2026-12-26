// @vitest-environment node
import { expect, test, vi } from 'vitest';
import type { EnvConfigType } from '@/services/environment';
import type { SystemSettings } from '@/types/settings';
import {
  appendCustomSettings,
  mergeCustomSettings,
  syncTextureFiles,
} from '@/services/sync/customSettings';
import { mergeSettingsEnvelope, type SettingsEnvelope } from '@/services/sync/file/entities';
import type { FileSyncProvider } from '@/services/sync/file/provider';

const empty = (): SettingsEnvelope => ({ values: {}, fieldUpdatedAt: {} });
const snapshot = (values: Partial<SystemSettings>, last = empty()) => {
  const data = empty();
  appendCustomSettings(values as SystemSettings, last, data);
  return data;
};
const service = {
  id: 'voice',
  name: 'Studio',
  addedAt: 1,
  updatedAt: 2,
  baseUrl: 'https://voice.example/v1',
  model: 'sample',
  apiKey: 'secret',
  headers: { Authorization: 'secret' },
};

test('settings sync keeps credentials, private endpoints and local speech engines off the wire', () => {
  const local = snapshot({
    customTTSServices: [
      service,
      { ...service, id: 'private', localOnly: true },
      { ...service, id: 'query', baseUrl: 'https://voice.example/?key=secret' },
    ],
    customTranslators: [{ ...service, type: 'openai-compatible' }],
    translationPrompts: [
      { id: 'p', name: 'Prompt', addedAt: 1, updatedAt: 2, systemPrompt: 'Translate' },
    ],
    opdsCatalogs: [
      {
        id: 'catalog',
        name: 'Library',
        url: 'https://books.example',
        username: 'secret',
        password: 'secret',
        accessToken: 'secret',
        customHeaders: { cookie: 'secret' },
      },
    ],
  });
  expect(JSON.stringify(local)).not.toMatch(
    /secret|private|Authorization|cookie|accessToken|apiKey/,
  );
  const patch = mergeCustomSettings({} as SystemSettings, empty(), local, empty());
  expect(patch.customTTSServices).toHaveLength(1);
  expect(patch.customTranslators?.[0]?.type).toBe('openai-compatible');
  expect(patch.translationPrompts?.[0]?.systemPrompt).toBe('Translate');
  expect(patch.opdsCatalogs?.[0]?.url).toBe('https://books.example');
});
test('Azure regions work without a base URL and endpoint changes drop credentials', () => {
  const azure = { ...service, protocol: 'azure' as const, baseUrl: '', region: 'eastus' };
  const settings = { customTTSServices: [azure] } as unknown as SystemSettings;
  const current = snapshot(settings);
  expect(Object.values(current.values).join('')).toContain('eastus');
  const withRegion = (region: string) =>
    snapshot({ customTTSServices: [{ ...azure, name: 'Updated', region }] });
  expect(withRegion('https://voice.example/?token=secret')).toEqual(empty());
  expect(
    snapshot({
      customTTSServices: [
        { ...azure, baseUrl: service.baseUrl, region: 'https://voice.example/?token=secret' },
      ],
    }),
  ).toEqual(empty());
  const apply = (region: string) =>
    mergeCustomSettings(settings, current, withRegion(region), empty()).customTTSServices?.[0];
  expect(apply('eastus')?.apiKey).toBe('secret');
  expect(apply('https://voice.example')?.apiKey).toBeUndefined();
  expect(apply('westus')?.headers).toBeUndefined();
});
test('local-only and unavailable items do not become remote deletions', () => {
  const texture = {
    id: 'sky',
    name: 'Sky',
    path: 'device/sky.jpg',
    contentId: 'a'.repeat(32),
    byteSize: 3,
  };
  const last = snapshot({ customTextures: [texture], customTTSServices: [service] });
  const settings = {
    customTextures: [{ ...texture, unavailable: true }],
    customTTSServices: [{ ...service, localOnly: true }],
  } as unknown as SystemSettings;
  const current = snapshot(settings, last);
  expect(current).toEqual(empty());
  const restored = mergeCustomSettings(settings, current, last, empty());
  expect(restored.customTextures?.[0]?.path).toBe('sync-' + texture.contentId + '/sky.jpg');
  expect(restored.customTTSServices).toBeUndefined();
});
test('different services merge, concurrent edits survive, and deleting a saved service leaves a tombstone', () => {
  const settings = { customTTSServices: [service] } as unknown as SystemSettings;
  const original = snapshot(settings);
  const other = snapshot({ customTTSServices: [{ ...service, id: 'second' }] });
  const saved = empty();
  const patch = mergeCustomSettings(
    settings,
    original,
    mergeSettingsEnvelope(original, other),
    saved,
  );
  expect(patch.customTTSServices?.map((s) => s.id)).toEqual(['voice', 'second']);
  const deleted = snapshot({}, saved);
  expect(deleted.values).toEqual({});
  expect(mergeCustomSettings(settings, original, deleted, empty()).customTTSServices).toEqual([]);
  const changed = { ...settings, customTTSServices: [{ ...service, model: 'new' }] };
  expect(mergeCustomSettings(changed, original, deleted, empty())).toEqual({});
});
test('a remote endpoint change cannot inherit the local API key or headers', () => {
  const settings = { customTTSServices: [service] } as unknown as SystemSettings;
  const original = snapshot(settings);
  const apply = (baseUrl: string) =>
    mergeCustomSettings(
      settings,
      original,
      snapshot({
        customTTSServices: [{ ...service, model: 'changed', baseUrl }],
      }),
      empty(),
    ).customTTSServices?.[0];
  expect(apply(service.baseUrl)?.apiKey).toBe('secret');
  expect(apply('https://another.example')?.apiKey).toBeUndefined();
  expect(apply('https://another.example')?.headers).toBeUndefined();
});
test('textures use the configured backend and never trust a remote local path or partial download', async () => {
  const contentId = 'a'.repeat(32);
  const local = {
    customTextures: [{ id: 'one', name: 'Sky', path: 'device/sky.jpg', contentId, byteSize: 3 }],
  } as SystemSettings;
  const data = snapshot(local);
  expect(JSON.stringify(data)).not.toContain('device/');
  const bytes = new ArrayBuffer(3);
  const app = { readFile: vi.fn(async () => bytes), writeFile: vi.fn(), createDir: vi.fn() };
  const env = { getAppService: async () => app } as unknown as EnvConfigType;
  const writeBinary = vi.fn();
  const readBinary = vi.fn(async () => bytes);
  const provider = {
    rootPath: '/reader',
    head: vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ size: 3 }),
    ensureDir: vi.fn(),
    readBinary,
    writeBinary,
  } as unknown as FileSyncProvider;
  await syncTextureFiles(provider, env, local, data, 'push');
  expect(writeBinary).toHaveBeenCalledWith(
    expect.stringContaining('/textures/' + contentId + '/sky.jpg'),
    bytes,
  );
  readBinary.mockResolvedValueOnce(new ArrayBuffer(1));
  await expect(syncTextureFiles(provider, env, {} as SystemSettings, data, 'pull')).rejects.toThrow(
    'Incomplete',
  );
  expect(app.writeFile).not.toHaveBeenCalled();
  await syncTextureFiles(provider, env, {} as SystemSettings, data, 'pull');
  expect(app.writeFile).toHaveBeenCalledWith('sync-' + contentId + '/sky.jpg', 'Images', bytes);
  const key = 'custom/customTextures/one';
  data.values[key] = String(data.values[key]).replace('sky.jpg', '../sky.jpg');
  await expect(
    syncTextureFiles(provider, env, {} as SystemSettings, data, 'pull'),
  ).rejects.toThrow();
  expect(app.writeFile).toHaveBeenCalledTimes(1);
});
