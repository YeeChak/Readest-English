import { appendCustomSettings, mergeCustomSettings, syncTextureFiles } from '../customSettings';
import { useLearningUiStore } from '@/store/learningUiStore';
import type { EnvConfigType } from '@/services/environment';
import type { ImportedDictionary } from '@/services/dictionaries/types';
import type { BookshelfReplicaRow } from '@/types/bookshelf';
import type { SystemSettings } from '@/types/settings';
import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { useFileSyncStore, fileSyncOutbox } from '@/store/fileSyncStore';
import {
  canonicalJson,
  mergeAIConfig,
  type EntityData,
  type SettingsEnvelope,
  type SyncEntityKind,
  type Dictionaries,
  type Bookshelves,
} from './entities';
import type { FileSyncProvider } from './provider';
import type { SyncStrategy } from './engine';
import { buildDictionaryFilePath } from './layout';

// Explicit allowlist keeps connection credentials, filesystem paths and device state local.
const fields = {
  learning: [
    'tapToLookup',
    'tapZoneMarginPct',
    'altClickLookup',
    'autoDetectPhrases',
    'masteryUnderlineMode',
    'dailyReviewGoal',
  ],
  globalReadSettings: [
    'translationProvider',
    'translateTargetLang',
    'wordLensAutoDownload',
    'highlightStyle',
  ],
  globalViewSettings: [
    'defaultFontSize',
    'lineHeight',
    'defaultFont',
    'wordLensEnabled',
    'wordLensLevel',
    'wordLensHintLang',
    'wordLensGlossFontSize',
    'translationProvider',
    'translateTargetLang',
    'showTranslateSource',
    'translationFontSize',
  ],
  dictionarySettings: ['fontScale', 'autoPlayPronunciation', 'saveLookupsToVocabulary'],
};
const historyKey = 'readest-entity-field-clocks';
function readerSettings(settings: SystemSettings) {
  const last: SettingsEnvelope = JSON.parse(
    globalThis.localStorage?.getItem(historyKey) ?? 'null',
  ) ?? { values: {}, fieldUpdatedAt: {} };
  const values: SettingsEnvelope['values'] = {},
    fieldUpdatedAt: SettingsEnvelope['fieldUpdatedAt'] = {};
  for (const [group, keys] of Object.entries(fields)) {
    const source = (group === 'learning'
      ? useLearningUiStore.getState()
      : settings[group as keyof typeof fields & keyof SystemSettings]) as unknown as Record<
      string,
      unknown
    >;
    for (const key of keys) {
      const id = group + '.' + key;
      const value = source?.[key];
      if (value === undefined && last.fieldUpdatedAt[id] === undefined) continue;
      if (value !== undefined) values[id] = value;
      fieldUpdatedAt[id] =
        last.fieldUpdatedAt[id] === undefined
          ? 0
          : last.values[id] === value
            ? last.fieldUpdatedAt[id]
            : Date.now();
    }
  }
  const envelope = { values, fieldUpdatedAt };
  appendCustomSettings(settings, last, envelope);
  return envelope;
}

async function persist(env: EnvConfigType, patch: Partial<SystemSettings>) {
  const state = useSettingsStore.getState();
  state.setSettings({ ...state.settings, ...patch });
  await state.saveSettings(env, useSettingsStore.getState().settings);
}
async function applySettings(env: EnvConfigType, data: SettingsEnvelope, before: SettingsEnvelope) {
  const settings = useSettingsStore.getState().settings;
  const current = readerSettings(settings);
  const patch: Partial<SystemSettings> = {};
  const saved: SettingsEnvelope = { values: {}, fieldUpdatedAt: {} };
  for (const [group, keys] of Object.entries(fields)) {
    const name = group as keyof typeof fields & keyof SystemSettings;
    const next = {
      ...(group === 'learning' ? useLearningUiStore.getState() : settings[name]),
    } as Record<string, unknown>;
    for (const key of keys) {
      const id = group + '.' + key;
      const value = data.values[id];
      if (current.values[id] !== before.values[id]) {
        // Keep the previous baseline so the next pass dates this in-flight edit.
        saved.fieldUpdatedAt[id] = before.fieldUpdatedAt[id] ?? 0;
        if (before.values[id] !== undefined) saved.values[id] = before.values[id];
        continue;
      }
      if (data.fieldUpdatedAt[id] === undefined) continue;
      if (value === undefined) delete next[key];
      else if (['number', 'string', 'boolean'].includes(typeof value)) {
        next[key] = value;
        saved.values[id] = value;
      }
      saved.fieldUpdatedAt[id] = data.fieldUpdatedAt[id];
    }
    if (group === 'learning') {
      const learning = useLearningUiStore.getState();
      for (const key of Object.keys(learning)) {
        if (typeof next[key] !== typeof learning[key as keyof typeof learning])
          throw Error('Invalid learning preference');
      }
      if (canonicalJson(next) !== canonicalJson(learning)) useLearningUiStore.setState(next);
    } else Object.assign(patch, { [group]: next });
  }
  const custom = mergeCustomSettings(settings, before, data, saved);
  if (Object.keys(custom).length || canonicalJson(saved.values) !== canonicalJson(current.values)) {
    Object.assign(patch, custom);
    await persist(env, patch);
    if (custom.customTTSServices)
      await (await import('@/store/customTTSStore')).useCustomTTSStore
        .getState()
        .loadCustomTTSServices(env);
    if (custom.customTranslators || custom.translationPrompts)
      await (await import('@/store/customTranslatorStore')).useCustomTranslatorStore
        .getState()
        .loadCustomTranslators(env);
    if (custom.opdsCatalogs)
      await (await import('@/store/customOPDSStore')).useCustomOPDSStore
        .getState()
        .loadCustomOPDSCatalogs(env);
    if (custom.customTextures)
      await (await import('@/store/customTextureStore')).useCustomTextureStore
        .getState()
        .loadCustomTextures(env);
    if (patch.dictionarySettings)
      useCustomDictionaryStore.getState().applyRemoteDictionarySettings(patch.dictionarySettings);
  }
  globalThis.localStorage?.setItem(historyKey, JSON.stringify(saved));
}

function shelves() {
  const data: Bookshelves = {};
  for (const row of Object.values(useSettingsStore.getState().settings.bookshelves?.rows ?? {})) {
    const entry = {
      id: row.replica_id,
      name: row.replica_id,
      books: {},
      row,
      updatedAt: parseInt(row.updated_at_ts.split('-')[0]!, 16),
    };
    data[entry.id] = entry;
  }
  return data;
}
type Bundle = Omit<ImportedDictionary, 'bundleDir' | 'unavailable' | 'id'>;
type Metadata = Dictionaries[string] & { bundle?: Bundle };
const safe = (part: string) => {
  if (!part || part === '.' || part === '..' || /[\\/:*?"<>|%#]/.test(part))
    throw Error('Invalid dictionary path');
  return part;
};
function directory(id: string) {
  return safe(
    useCustomDictionaryStore.getState().findByContentId(id)?.bundleDir ?? 'sync-' + safe(id),
  );
}
const filePath = (id: string, file: string) => directory(id) + '/' + safe(file);
async function dictionaryData(env: EnvConfigType) {
  const app = await env.getAppService();
  if (!useCustomDictionaryStore.getState().dictionaries.length)
    await useCustomDictionaryStore.getState().loadCustomDictionaries(env);
  const data: Record<string, Metadata> = {};
  for (const { id, bundleDir, unavailable, ...bundle } of useCustomDictionaryStore.getState()
    .dictionaries) {
    const { contentId, name, addedAt, deletedAt } = bundle;
    if (!contentId || unavailable) continue;
    const files = [];
    for (const filename of Object.values(bundle.files).flat()) {
      if (!filename) continue;
      buildDictionaryFilePath('/', contentId, filename);
      const size = deletedAt
        ? 0
        : (await app.stats(filePath(contentId, filename), 'Dictionaries')).size;
      files.push({ filename, size });
    }
    data[contentId] = { name, contentId, files, updatedAt: addedAt, deletedAt, bundle };
  }
  return data;
}
async function applyDictionaries(env: EnvConfigType, data: Record<string, Metadata>) {
  const app = await env.getAppService();
  const store = useCustomDictionaryStore.getState();
  for (const { bundle, contentId, deletedAt, files } of Object.values(data)) {
    if (deletedAt) {
      store.softDeleteByContentId(contentId);
      continue;
    }
    if (!bundle || bundle.contentId !== contentId) continue;
    const bundleDir = directory(contentId);
    const local = store.findByContentId(contentId);
    let unavailable = false;
    for (const filename of Object.values(bundle.files).flat()) {
      if (!filename) continue;
      const path = filePath(contentId, filename);
      const meta = files.find((f) => f.filename === filename);
      if (
        !meta ||
        !(await app.exists(path, 'Dictionaries')) ||
        (await app.stats(path, 'Dictionaries')).size !== meta.size
      )
        unavailable = true;
    }
    store.applyRemoteDictionary({
      ...bundle,
      id: local?.id ?? crypto.randomUUID(),
      bundleDir,
      unavailable,
    });
  }
  await store.saveCustomDictionaries(env);
}

// Run categories separately so a locked payload or failed upload cannot starve siblings.
// Acknowledge only the outbox IDs captured before reading the corresponding snapshot.
export async function syncLocalFirstEntitiesWithStore(
  provider: FileSyncProvider,
  env: EnvConfigType,
  pendingOnly = false,
  backend = 'default',
  strategy: SyncStrategy = 'silent',
) {
  const scope = 'readest-entities:' + JSON.stringify([backend, provider.rootPath]);
  const pending = await fileSyncOutbox.peekReady(Infinity);
  const result: Partial<EntityData> = {};
  let failed = false;
  const kinds: SyncEntityKind[] = [
    'aiConfig',
    'settings',
    'bookshelves',
    'vocabulary',
    'dictionaries',
  ];
  for (const kind of kinds) {
    const state = useFileSyncStore.getState();
    const items = pending.filter(
      (i) =>
        i.entityKind === kind &&
        (i.entityKey === scope || !i.entityKey.startsWith('readest-entities:')),
    );
    if (!state.entitySyncPrefs[kind] || (pendingOnly && !items.length)) continue;
    try {
      const data: Partial<EntityData> = {};
      const ai = () => useAIUnifiedStore.getState().exportConfigSnapshot(state.e2eeEnabled);
      if (kind === 'aiConfig') data.aiConfig = ai();
      if (kind === 'settings') {
        const settings = useSettingsStore.getState().settings;
        data.settings = readerSettings(settings);
        if (strategy !== 'receive')
          await syncTextureFiles(provider, env, settings, data.settings, 'push');
      }
      if (kind === 'bookshelves') data.bookshelves = shelves();
      if (kind === 'vocabulary') {
        await useVocabularyStore.getState().load(await env.getAppService());
        if (useVocabularyStore.getState().loadFailed) throw Error('Vocabulary unavailable');
        data.vocabulary = useVocabularyStore.getState().entries;
      }
      if (kind === 'dictionaries') data.dictionaries = await dictionaryData(env);
      const merged = await state.syncEntities(provider, {
        strategy,
        data,
        encryptSettings: true,
        dictionarySize: async (id, file) => {
          const app = await env.getAppService();
          const path = filePath(id, file);
          if (!(await app.exists(path, 'Dictionaries'))) return null;
          return (await app.stats(path, 'Dictionaries')).size;
        },
        readDictionary: async (id, file) => {
          const app = await env.getAppService();
          const path = filePath(id, file);
          if (!(await app.exists(path, 'Dictionaries'))) return null;
          if (
            (await app.stats(path, 'Dictionaries')).size >
            state.entitySyncPrefs.maxDictionaryBinaryMB * 1048576
          )
            throw Error('File exceeds limit');
          return (await app.readFile(path, 'Dictionaries', 'binary')) as ArrayBuffer;
        },
        saveDictionary: async (id, file, bytes) => {
          const app = await env.getAppService();
          const path = filePath(id, file);
          await app.createDir(directory(id), 'Dictionaries', true);
          if (!(await app.exists(path, 'Dictionaries')))
            await app.writeFile(path, 'Dictionaries', bytes);
        },
      });
      if (!merged[kind]) continue;
      if (strategy === 'send') {
        if (data.settings)
          globalThis.localStorage?.setItem(historyKey, JSON.stringify(data.settings));
        Object.assign(result, merged);
        for (const item of items) await fileSyncOutbox.markDone(item.id);
        continue;
      }
      if (merged.aiConfig) {
        const latest = ai();
        const config = mergeAIConfig(latest, merged.aiConfig);
        if (canonicalJson(config) !== canonicalJson(latest))
          useAIUnifiedStore.getState().importConfigSnapshot(config, state.e2eeEnabled);
      }
      if (merged.settings && data.settings) {
        await syncTextureFiles(
          provider,
          env,
          useSettingsStore.getState().settings,
          merged.settings,
          'pull',
        );
        await applySettings(env, merged.settings, data.settings);
      }
      if (
        merged.bookshelves &&
        canonicalJson(merged.bookshelves) !== canonicalJson(data.bookshelves)
      ) {
        const rows: Record<string, BookshelfReplicaRow> = {};
        for (const shelf of Object.values(merged.bookshelves)) {
          const row = (shelf as typeof shelf & { row?: BookshelfReplicaRow }).row;
          if (row && row.replica_id === shelf.id) rows[shelf.id] = row;
        }
        await persist(env, { bookshelves: { rows } });
      }
      if (merged.vocabulary) {
        const v = useVocabularyStore.getState();
        if (canonicalJson(merged.vocabulary) !== canonicalJson(v.entries))
          v.applyRemote(Object.values(merged.vocabulary) as (typeof v.entries)[string][]);
        await v.flush();
      }
      if (
        merged.dictionaries &&
        (state.entitySyncPrefs.dictionaryBinaries ||
          canonicalJson(merged.dictionaries) !== canonicalJson(data.dictionaries))
      )
        await applyDictionaries(env, merged.dictionaries);
      Object.assign(result, merged);
      for (const item of items) await fileSyncOutbox.markDone(item.id);
    } catch {
      failed = true;
      useFileSyncStore.setState((s) => ({
        entityStatuses: {
          ...s.entityStatuses,
          [kind]: {
            status: 'error',
            lastSyncedAt: state.entityStatuses[kind].lastSyncedAt,
            error: 'Sync failed',
          },
        },
      }));
      if (items.length) {
        for (const item of items) await fileSyncOutbox.markFailed(item.id, 'Sync failed');
      } else
        await fileSyncOutbox.enqueue({
          entityKind: kind,
          entityKey: scope,
          payloadHash: '',
        });
    }
  }
  if (failed) throw Error('Local-first sync failed.');
  return result;
}
