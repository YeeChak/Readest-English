// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { test, expect, vi } from 'vitest';
import {
  SyncConflictError,
  type FileSyncProvider,
  type PutOptions,
} from '@/services/sync/file/provider';
import { syncLocalFirstEntitiesWithStore } from '@/services/sync/file/entityBridge';
import { useAIUnifiedStore as ai } from '@/store/aiUnifiedStore';
import { useFileSyncStore as sync } from '@/store/fileSyncStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { EnvConfigType } from '@/services/environment';
vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: { getState: () => ({ applyRemoteDictionarySettings: vi.fn() }) },
}));
vi.mock('@/store/vocabularyStore', () => ({ useVocabularyStore: {} }));
vi.mock('@/store/settingsStore', async () => {
  const { create } = await import('zustand');
  return {
    useSettingsStore: create((set) => ({
      settings: { globalReadSettings: { translateTargetLang: 'zh' } },
      setSettings: (settings: unknown) => set({ settings }),
      saveSettings: vi.fn(),
    })),
  };
});
function backend() {
  const files = new Map<string, string>();
  const tags = new Map<string, string>();
  let revision = 0;
  const put = vi.fn(async (path: string, body: string | ArrayBuffer, options?: PutOptions) => {
    if (
      (options?.ifNoneMatch && files.has(path)) ||
      (options?.ifMatch && options.ifMatch !== tags.get(path))
    )
      throw new SyncConflictError(path, options.ifMatch ?? '*', tags.get(path));
    files.set(path, String(body));
    tags.set(path, String(++revision));
    return { etag: String(revision) };
  });
  const provider: FileSyncProvider = {
    rootPath: '/',
    head: vi.fn(async (path: string) => (files.has(path) ? { etag: tags.get(path) } : null)),
    readText: vi.fn(async (path: string) => files.get(path) ?? null),
    put,
    readBinary: vi.fn(),
    writeBinary: vi.fn(),
    writeText: vi.fn(),
    ensureDir: vi.fn(),
    list: vi.fn(),
    deleteDir: vi.fn(),
  };
  return { provider, files, put };
}

test('encrypted settings and AI round trip, skip and outbox retry', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const { provider, files, put } = backend();
  const env = {} as EnvConfigType;
  sync
    .getState()
    .setEntitySyncPrefs({ bookshelves: false, dictionaries: false, vocabulary: false });
  sync.getState().setEncryption(false);
  ai.getState().upsertProfile({
    id: 'a',
    name: 'A',
    kind: 'gemini',
    baseUrl: 'https://example.org',
    defaultModel: 'm',
    apiKey: 'secret',
    enabled: true,
    updatedAt: 1,
  });
  const state = useSettingsStore.getState();
  state.setSettings({
    ...state.settings,
    customTTSServices: [
      {
        id: 'speaker',
        name: 'Speaker',
        baseUrl: 'https://voice.example',
        model: 'model',
        apiKey: 'voice-secret',
        addedAt: 1,
        updatedAt: 1,
      },
    ],
    customTranslators: [
      {
        id: 'translate',
        type: 'openai-compatible',
        name: 'Translate',
        baseUrl: 'https://translate.example',
        apiKey: 'translation-secret',
        addedAt: 1,
        updatedAt: 1,
      },
    ],
  });
  const plain = backend();
  await syncLocalFirstEntitiesWithStore(plain.provider, env);
  expect(plain.files.get('/Readest/ai-config.json')).toContain('example.org');
  expect([...plain.files.values()].join('')).not.toContain('secret');
  sync.getState().setEncryption(true, 'pass');
  const run = () => syncLocalFirstEntitiesWithStore(provider, env);
  expect(Object.keys(await run())).toHaveLength(2);
  expect([...files.values()].join('')).not.toMatch(/secret|translateTargetLang/);
  put.mockClear();
  await run();
  expect(put).not.toHaveBeenCalled();
  ai.setState(ai.getInitialState(), true);
  localStorage.clear();
  useSettingsStore
    .getState()
    .setSettings({} as ReturnType<typeof useSettingsStore.getState>['settings']);
  sync.getState().setEncryption(true, 'wrong');
  await expect(run()).rejects.toThrow('Local-first sync failed');
  expect(sync.getState().outboxPendingCount).toBe(2);
  await syncLocalFirstEntitiesWithStore(provider, env, true, 'other');
  expect(sync.getState().outboxPendingCount).toBe(2);
  sync.getState().setEncryption(true, 'pass');
  await syncLocalFirstEntitiesWithStore(provider, env, true);
  expect(sync.getState().outboxPendingCount).toBe(0);
  expect(ai.getState().profiles[0]?.apiKey).toBe('secret');
  expect(useSettingsStore.getState().settings.globalReadSettings.translateTargetLang).toBe('zh');
  const { useCustomTTSStore } = await import('@/store/customTTSStore');
  const { useCustomTranslatorStore } = await import('@/store/customTranslatorStore');
  expect(useCustomTTSStore.getState().services[0]?.name).toBe('Speaker');
  expect(useCustomTTSStore.getState().services[0]?.apiKey).toBeUndefined();
  expect(useCustomTranslatorStore.getState().translators[0]?.name).toBe('Translate');
  expect(useCustomTranslatorStore.getState().translators[0]?.apiKey).toBeUndefined();
  vi.unstubAllGlobals();
});
test('preference edited during upload keeps its clock and survives the next sync', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const { provider, put } = backend();
    const env = {} as EnvConfigType;
    sync.getState().setEntitySyncPrefs({
      aiConfig: false,
      settings: true,
      vocabulary: false,
      dictionaries: false,
      bookshelves: false,
    });
    sync.getState().setEncryption(false);
    const setLang = (lang: string) => {
      const state = useSettingsStore.getState();
      state.setSettings({
        ...state.settings,
        globalReadSettings: { ...state.settings.globalReadSettings, translateTargetLang: lang },
      });
    };
    localStorage.clear();
    setLang('fr');
    put.mockImplementationOnce(async (path, data, options) => {
      setLang('de');
      return put(path, data, options);
    });
    await syncLocalFirstEntitiesWithStore(provider, env);
    const result = await syncLocalFirstEntitiesWithStore(provider, env);
    expect(result.settings?.values['globalReadSettings.translateTargetLang']).toBe('de');
  } finally {
    vi.unstubAllGlobals();
  }
});
test('send-only preserves local state when the remote has a newer preference', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const { provider, files } = backend();
    const env = {} as EnvConfigType;
    sync.getState().setEntitySyncPrefs({
      aiConfig: false,
      settings: true,
      vocabulary: false,
      dictionaries: false,
      bookshelves: false,
    });
    sync.getState().setEncryption(false);
    files.set(
      '/Readest/settings.json',
      JSON.stringify({
        values: { 'globalReadSettings.translateTargetLang': 'de' },
        fieldUpdatedAt: { 'globalReadSettings.translateTargetLang': Date.now() + 1000 },
      }),
    );
    const state = useSettingsStore.getState();
    state.setSettings({
      ...state.settings,
      globalReadSettings: { ...state.settings.globalReadSettings, translateTargetLang: 'zh' },
    });
    await syncLocalFirstEntitiesWithStore(provider, env, false, 'webdav', 'send');
    expect(useSettingsStore.getState().settings.globalReadSettings.translateTargetLang).toBe('zh');
  } finally {
    vi.unstubAllGlobals();
  }
});
