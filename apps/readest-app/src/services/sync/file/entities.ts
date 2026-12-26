import { decodePayload, encryptPayload, isEncryptedEnvelope } from './crypto';
import { putWithCasRetry, type CasOptions, type SyncStrategy } from './engine';
import { isPublicEndpoint } from '@/services/ai/unified/publicProfile';
import {
  ancestorsOf,
  buildVocabularyPath,
  buildAIConfigPath,
  buildSettingsPath,
  buildBookshelvesPath,
  buildDictionariesPath,
  buildDictionaryFilePath,
  buildSyncManifestPath,
} from './layout';
import type { FileSyncProvider } from './provider';
import { createEmptyFsrsCard, reviewCard, type FsrsReviewLog } from '../../vocabulary/fsrs';
import { masteryAfterReview, masteryToState } from '../../vocabulary/mastery';
import type { ReadFrogChange } from '../../vocabulary/readFrogBridge';

type Dict<T> = Record<string, T>;
export interface VocabularyEntry {
  id: string;
  lang: string;
  key: string;
  word: string;
  state: 'none' | 'learning' | 'mastered';
  hint?: string;
  createdAt: number;
  modifiedAt: number;
  deletedAt?: number | null;
  dirty?: boolean;
  occurrences: {
    sentence: string;
    bookHash?: string;
    bookTitle?: string;
    bookAuthor?: string;
    cfi?: string;
    at: number;
  }[];
  fsrs?: {
    reps: number;
    lastReview?: number | string | null;
    state?: string;
    due?: number;
    stability?: number;
    difficulty?: number;
    elapsedDays?: number;
    scheduledDays?: number;
    lapses?: number;
  };
  cefr?: string;
  tags?: string[];
  phonetic?: string;
  meaning?: string;
  contextTranslation?: string;
  masteryLevel?: number | string;
  lookupCount?: number;
  exposureCount?: number;
  reviewLogs?: unknown[];
  reviewHistory?: FsrsReviewLog[];
  readFrogEvents?: ReadFrogChange[];
  readFrogItemId?: string;
  readFrogHeadIds?: string[];
  kind?: string;
  context?: string;
  prompt?: string;
  collocations?: string;
  source?: string;
  suspended?: boolean;
}
export type VocabularyMap = Dict<VocabularyEntry>;
interface Revision {
  updatedAt: number;
  deletedAt?: number | null;
}
export interface AIConfig {
  profiles: Dict<Revision & Dict<unknown>>;
  prompts: Dict<Revision & Dict<unknown>>;
  routes: Dict<Revision & Dict<unknown>>;
}
export interface SettingsEnvelope {
  values: Dict<unknown>;
  fieldUpdatedAt: Dict<number>;
}
export interface Shelf extends Revision {
  id: string;
  name: string;
  books: Dict<{ addedAt: number; removedAt?: number }>;
}
export type Bookshelves = Dict<Shelf>;
export interface DictionaryMetadata extends Revision {
  contentId: string;
  name: string;
  files: { filename: string; size: number }[];
}
export type Dictionaries = Dict<DictionaryMetadata>;

// Wire order also breaks ties without depending on locale or insertion order.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
function winner<T>(a: T, b: T, delta: number) {
  return delta > 0 || (delta === 0 && canonicalJson(a) >= canonicalJson(b)) ? a : b;
}
function union<T>(a: Dict<T>, b: Dict<T>, merge: (x: T, y: T) => T): Dict<T> {
  return Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .sort()
      .map((k) => [
        k,
        !Object.hasOwn(a, k) ? b[k]! : !Object.hasOwn(b, k) ? a[k]! : merge(a[k]!, b[k]!),
      ]),
  );
}
function tombstone<T extends { deletedAt?: number | null }>(value: T, a: T, b: T, clock: number) {
  const deleted = Math.max(a.deletedAt ?? -Infinity, b.deletedAt ?? -Infinity);
  if (deleted >= clock) return { ...value, deletedAt: deleted };
  if (deleted !== -Infinity) {
    const result = { ...value };
    delete result.deletedAt;
    return result;
  }
  return value;
}
function mergeRevision<T extends Revision>(a: T, b: T) {
  const { deletedAt: _a, ...x } = a,
    { deletedAt: _b, ...y } = b;
  const result = winner(x, y, a.updatedAt - b.updatedAt) as T;
  return tombstone(result, a, b, result.updatedAt);
}
function reviewTime(time?: string | number | null) {
  return typeof time === 'string' ? Date.parse(time) || 0 : (time ?? 0);
}
function mergeHistory(result: VocabularyEntry, a: VocabularyEntry, b: VocabularyEntry) {
  if (a.readFrogItemId && b.readFrogItemId && a.readFrogItemId !== b.readFrogItemId) return;
  if (!result.readFrogItemId && (a.readFrogItemId || b.readFrogItemId)) {
    const linked = a.readFrogItemId ? a : b;
    result.readFrogItemId = linked.readFrogItemId;
    result.readFrogEvents = linked.readFrogEvents;
    result.readFrogHeadIds = linked.readFrogHeadIds;
    result.meaning = result.meaning ?? result.hint ?? linked.meaning;
    for (const key of [
      'kind',
      'context',
      'source',
      'tags',
      'prompt',
      'collocations',
      'suspended',
    ] as const)
      if (result[key] === undefined && linked[key] !== undefined)
        Object.assign(result, { [key]: linked[key] });
  } else if (a.readFrogEvents && b.readFrogEvents) {
    const events = new Map<string, ReadFrogChange>();
    for (const event of [...a.readFrogEvents, ...b.readFrogEvents]) {
      const prior = events.get(event.id);
      if (prior && canonicalJson(prior) !== canonicalJson(event))
        throw Error('Conflicting Read Frog event ID');
      events.set(event.id, event);
    }
    result.readFrogEvents = [...events.values()].sort((x, y) => {
      if (x.type !== y.type) return x.type === 'edit' ? -1 : 1;
      const order = x.at - y.at || (x.id < y.id ? -1 : 1);
      return x.type === 'edit' ? -order : order;
    });
  }
  if (!a.reviewHistory || !b.reviewHistory) return;
  // Log fields derived from the schedule (e.g. stability) can differ between
  // branches. Only the learner's immutable attempt identifies a conflict.
  const logs = new Map<string, FsrsReviewLog>();
  const input = (l: FsrsReviewLog) => [l.review, l.rating, l.answer ?? '', l.feedback ?? ''];
  for (const log of [...a.reviewHistory, ...b.reviewHistory]) {
    const key = log.id ?? canonicalJson(input(log));
    const prior = logs.get(key);
    if (prior && canonicalJson(input(prior)) !== canonicalJson(input(log)))
      throw Error('Conflicting review ID');
    logs.set(
      key,
      prior ? winner(prior, log, a.reviewHistory.length - b.reviewHistory.length) : log,
    );
  }
  const ordered = [...logs.entries()].sort(
    ([x, l], [y, r]) => l.review - r.review || (x < y ? -1 : 1),
  );
  let history = ordered.map(([, log]) => log);
  // Only replay complete histories. A legacy replica may hold just a suffix.
  if (
    history.length > (result.fsrs?.reps ?? 0) &&
    (a.fsrs?.reps ?? 0) === a.reviewHistory.length &&
    (b.fsrs?.reps ?? 0) === b.reviewHistory.length
  ) {
    let card = createEmptyFsrsCard(0);
    history = history.map((log) => {
      const next = reviewCard(card, log.rating, log.review);
      card = next.card;
      return { ...log, ...next.log };
    });
    result.fsrs = card;
    const mastery = masteryAfterReview('new', card, history.at(-1)!.rating);
    result.masteryLevel = mastery;
    result.state = masteryToState(mastery);
  }
  result.reviewHistory = history;
  result.reviewLogs = history.slice(-30);
}
function mergeWord(a: VocabularyEntry, b: VocabularyEntry) {
  const base = ({
    occurrences,
    reviewLogs,
    lookupCount,
    exposureCount,
    fsrs,
    deletedAt,
    dirty,
    ...rest
  }: VocabularyEntry) => rest;
  const latest = winner(
    base(a),
    base(b),
    a.modifiedAt - b.modifiedAt || (a.reviewHistory?.length ?? 0) - (b.reviewHistory?.length ?? 0),
  );
  const occurrences = new Map<string, VocabularyEntry['occurrences'][number]>();
  for (const item of [...a.occurrences, ...b.occurrences]) {
    const key = canonicalJson([item.bookHash, item.cfi, item.at]);
    occurrences.set(key, winner(occurrences.get(key) ?? item, item, 0));
  }
  const result: VocabularyEntry = {
    ...latest,
    occurrences: [...occurrences.values()]
      .sort((x, y) => y.at - x.at || (canonicalJson(x) < canonicalJson(y) ? -1 : 1))
      .slice(0, 20),
  };
  for (const key of ['lookupCount', 'exposureCount'] as const)
    if (a[key] != null || b[key] != null) result[key] = Math.max(a[key] ?? 0, b[key] ?? 0);
  const x = a.fsrs,
    y = b.fsrs;
  if (x || y)
    result.fsrs =
      x && y
        ? winner(x, y, x.reps - y.reps || reviewTime(x.lastReview) - reviewTime(y.lastReview))
        : (x ?? y);
  if (a.reviewHistory || b.reviewHistory) {
    const source = a.reviewHistory && b.reviewHistory ? latest : a.reviewHistory ? a : b;
    result.reviewHistory = source.reviewHistory;
    result.reviewLogs = source.reviewHistory?.slice(-30);
  } else if (a.reviewLogs || b.reviewLogs)
    result.reviewLogs = [
      ...new Set([...(a.reviewLogs ?? []), ...(b.reviewLogs ?? [])].map(canonicalJson)),
    ]
      .sort()
      .map((s) => JSON.parse(s));
  if (a.readFrogEvents || b.readFrogEvents || a.reviewHistory || b.reviewHistory)
    mergeHistory(result, a, b);
  return tombstone(result, a, b, result.modifiedAt);
}
export function mergeVocabularyMaps(a: VocabularyMap, b: VocabularyMap) {
  // Independently paired devices can assign the same normalized word to
  // different notes. Keep one at the lookup key and use the bridge's suffix
  // for the other, including when a device returns with its old unsuffixed key.
  const separate = (local: VocabularyMap, other: VocabularyMap) => {
    let result = local;
    for (const [key, entry] of Object.entries(local)) {
      const item = entry.readFrogItemId;
      const peer = other[key]?.readFrogItemId;
      if (!item || !peer || item === peer) continue;
      if (result === local) result = { ...local };
      if (item < peer) {
        result[key] = mergeWord(entry, entry);
        continue;
      }
      const id = key + ':' + item;
      const moved = { ...entry, id };
      result[id] = mergeWord(result[id] ?? moved, moved);
      delete result[key];
    }
    return result;
  };
  return union(separate(a, b), separate(b, a), mergeWord);
}
// On first enabling encryption the server can hold the same revision without
// credentials. A JSON tie-break alone would sometimes prefer the redacted copy.
function mergeProfile(a: AIConfig['profiles'][string], b: AIConfig['profiles'][string]) {
  const hasCredentials = (p: typeof a) =>
    'apiKey' in p || 'customHeaders' in p || 'oauth' in p || 'key' in p;
  if (
    a.updatedAt === b.updatedAt &&
    a.deletedAt == null &&
    b.deletedAt == null &&
    hasCredentials(a) !== hasCredentials(b)
  )
    return hasCredentials(a) ? a : b;
  return mergeRevision(a, b);
}
export const mergeAIConfig = (a: AIConfig, b: AIConfig): AIConfig => ({
  profiles: union(a.profiles, b.profiles, mergeProfile),
  prompts: union(a.prompts, b.prompts, mergeRevision),
  routes: union(a.routes, b.routes, mergeRevision),
});
function publicAIConfig(data: AIConfig): AIConfig {
  return {
    ...data,
    profiles: Object.fromEntries(
      Object.entries(data.profiles)
        .filter(([, p]) => isPublicEndpoint(p['baseUrl']))
        .map(([id, { apiKey, customHeaders, oauth, key, ...profile }]) => [id, profile]),
    ),
  };
}
export function mergeSettingsEnvelope(a: SettingsEnvelope, b: SettingsEnvelope): SettingsEnvelope {
  const fieldUpdatedAt = union(a.fieldUpdatedAt, b.fieldUpdatedAt, Math.max);
  const values = Object.fromEntries(
    Object.keys(fieldUpdatedAt)
      .map((k) => {
        const x = Object.hasOwn(a.fieldUpdatedAt, k) ? a.fieldUpdatedAt[k]! : -Infinity,
          y = Object.hasOwn(b.fieldUpdatedAt, k) ? b.fieldUpdatedAt[k]! : -Infinity;
        const left = Object.hasOwn(a.values, k),
          right = Object.hasOwn(b.values, k);
        if (x === y && (!left || !right)) return [k, undefined];
        return [
          k,
          x === y
            ? winner(a.values[k], b.values[k], 0)
            : x > y && left
              ? a.values[k]
              : y > x && right
                ? b.values[k]
                : undefined,
        ];
      })
      .filter(([, v]) => v !== undefined),
  );
  return { values, fieldUpdatedAt };
}
export function mergeBookshelves(a: Bookshelves, b: Bookshelves) {
  return union(a, b, ({ books: left, ...x }, { books: right, ...y }) => ({
    ...mergeRevision(x, y),
    books: union(left, right, (m, n) => {
      const addedAt = Math.max(m.addedAt, n.addedAt),
        removedAt = Math.max(m.removedAt ?? -Infinity, n.removedAt ?? -Infinity);
      return removedAt >= addedAt ? { addedAt, removedAt } : { addedAt };
    }),
  }));
}
export const mergeDictionaries = (a: Dictionaries, b: Dictionaries) => union(a, b, mergeRevision);

export interface EntityData {
  vocabulary: VocabularyMap;
  aiConfig: AIConfig;
  settings: SettingsEnvelope;
  bookshelves: Bookshelves;
  dictionaries: Dictionaries;
}
export type SyncEntityKind = keyof EntityData;
export const defaultEntitySyncPrefs = {
  vocabulary: true,
  aiConfig: true,
  settings: true,
  dictionaries: true,
  dictionaryBinaries: false,
  maxDictionaryBinaryMB: 100,
  bookshelves: true,
};
export type EntitySyncPrefs = typeof defaultEntitySyncPrefs;
interface ManifestEntry {
  sha256: string;
  etag: string;
  updatedAt: number;
  schemaVersion: number;
  encrypted?: boolean;
}
export type SyncManifest = Partial<Record<SyncEntityKind, ManifestEntry>>;
export interface EntitySyncContext extends CasOptions {
  strategy?: SyncStrategy;
  data: Partial<EntityData>;
  prefs?: Partial<EntitySyncPrefs>;
  e2eeEnabled?: boolean;
  passphrase?: string;
  encryptSettings?: boolean;
  uploadDictionaryFiles?: boolean;
  maxDictionaryFileSizeMB?: number;
  dictionarySize?: (id: string, file: string) => Promise<number | null>;
  readDictionary?: (id: string, file: string) => Promise<ArrayBuffer | null>;
  saveDictionary?: (id: string, file: string, bytes: ArrayBuffer) => Promise<void>;
  onStatus?: (kind: SyncEntityKind, status: 'syncing' | 'ok' | 'error') => void;
}
export async function sha256(text: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('');
}
async function planDictionaryTransfers(
  provider: FileSyncProvider,
  index: Dictionaries,
  ctx: EntitySyncContext,
) {
  const transfers: Array<() => Promise<void>> = [];
  if (!(ctx.uploadDictionaryFiles ?? ctx.prefs?.dictionaryBinaries)) return transfers;
  const limit =
    (ctx.maxDictionaryFileSizeMB ?? ctx.prefs?.maxDictionaryBinaryMB ?? 100) * 1024 * 1024;
  for (const { contentId, files, deletedAt } of Object.values(index)) {
    if (deletedAt != null) continue;
    for (const { filename, size } of files) {
      if (!Number.isSafeInteger(size) || size < 0 || !(size <= limit)) continue;
      const path = buildDictionaryFilePath(provider.rootPath, contentId, filename);
      const head = await provider.head(path);
      // Avoid reading large MDX/MDD files on every no-op sync. Never overwrite
      // an existing mismatched copy without knowing which side is intact.
      const localSize = ctx.dictionarySize
        ? await ctx.dictionarySize(contentId, filename)
        : ((await ctx.readDictionary?.(contentId, filename))?.byteLength ?? null);
      if ((head?.size != null && head.size !== size) || (localSize != null && localSize !== size))
        throw new Error('Dictionary file size mismatch');
      if (ctx.strategy !== 'receive' && localSize != null && !head) {
        transfers.push(async () => {
          const local = await ctx.readDictionary?.(contentId, filename);
          if (!local || local.byteLength !== size)
            throw new Error('Dictionary changed during sync');
          await provider.ensureDir(ancestorsOf(path));
          if (provider.put) await provider.put(path, local, { ifNoneMatch: '*' });
          else await provider.writeBinary(path, local);
        });
      } else if (
        ctx.strategy !== 'send' &&
        localSize == null &&
        ctx.saveDictionary &&
        head?.size === size
      ) {
        const save = ctx.saveDictionary;
        transfers.push(async () => {
          const download = await provider.readBinary(path);
          if (!download || download.byteLength !== size)
            throw new Error('Incomplete dictionary download');
          await save(contentId, filename, download);
        });
      }
    }
  }
  return transfers;
}
function parseManifest(raw: string): SyncManifest {
  const manifest = JSON.parse(raw);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Invalid sync manifest');
  return manifest;
}
const normalize = (tag?: string) => tag?.replace(/^"|"$/g, '');
export async function syncAllLocalFirstEntities(
  provider: FileSyncProvider,
  ctx: EntitySyncContext,
) {
  const root = provider.rootPath,
    path = buildSyncManifestPath(root);
  const raw = await provider.readText(path);
  const manifest = raw === null ? {} : parseManifest(raw);
  const changes: SyncManifest = {};
  const result: Partial<EntityData> = {};
  async function run<K extends SyncEntityKind>(
    kind: K,
    file: string,
    merge: (a: EntityData[K], b: EntityData[K]) => EntityData[K],
  ) {
    const input = ctx.data[kind];
    if (!input || ctx.prefs?.[kind] === false) return;
    ctx.onStatus?.(kind, 'syncing');
    try {
      const encrypted =
        !!ctx.e2eeEnabled &&
        (kind === 'aiConfig' ||
          kind === 'vocabulary' ||
          (kind === 'settings' && !!ctx.encryptSettings));
      if (encrypted && !ctx.passphrase) throw new Error('Unlock sync encryption first');
      const local = merge(input, input);
      const entry = manifest[kind];
      if (entry && entry.schemaVersion !== 1) throw new Error('Unsupported sync schema');
      let data = local;
      let transfers: Array<() => Promise<void>> | undefined;
      const hash = await sha256(canonicalJson(local));
      if (
        !(
          entry?.etag &&
          entry.sha256 === hash &&
          !!entry.encrypted === encrypted &&
          normalize((await provider.head(file))?.etag) === normalize(entry.etag)
        )
      ) {
        let original: string | undefined, plaintext: string | undefined;
        const read = async (body: string): Promise<EntityData[K]> => {
          original = undefined;
          if (isEncryptedEnvelope(JSON.parse(body))) {
            if (!encrypted) throw new Error('Enable encryption before syncing encrypted data');
            original = body;
          } else if (!encrypted) original = body;
          const remote = JSON.parse(await decodePayload(body, ctx.passphrase, file));
          plaintext = canonicalJson(remote);
          if (!remote || typeof remote !== 'object' || Array.isArray(remote))
            throw new Error('Invalid sync data');
          return remote;
        };
        if (ctx.strategy === 'receive') {
          const body = await provider.readText(file);
          data = body === null ? local : merge(local, await read(body));
        } else {
          await provider.ensureDir(ancestorsOf(file));
          const synced = await putWithCasRetry<EntityData[K]>(
            provider,
            file,
            local,
            merge,
            async (value) => {
              // Validate each merged index before publishing it. Only run the
              // transfer plan from the successful CAS attempt.
              if (kind === 'dictionaries')
                transfers = await planDictionaryTransfers(provider, value as Dictionaries, ctx);
              const json = canonicalJson(value);
              if (original && plaintext === json) return original;
              if (!encrypted) return json;
              return canonicalJson(await encryptPayload(json, ctx.passphrase ?? '', file));
            },
            read,
            ctx,
          );
          data = synced.data;
          const sha = await sha256(canonicalJson(data));
          const etag = synced.etag ?? '';
          if (
            !entry ||
            entry.sha256 !== sha ||
            etag !== entry.etag ||
            !!entry.encrypted !== encrypted
          )
            changes[kind] = {
              etag,
              sha256: sha,
              updatedAt: Date.now(),
              schemaVersion: 1,
              ...(encrypted ? { encrypted: true } : {}),
            };
        }
      }
      result[kind] = data;
      if (kind === 'dictionaries') {
        // Receive-only sync and manifest hits bypass the CAS serializer.
        transfers ??= await planDictionaryTransfers(provider, data as Dictionaries, ctx);
        for (const transfer of transfers) await transfer();
      }
    } catch (error) {
      ctx.onStatus?.(kind, 'error');
      throw error;
    }
  }
  await run('vocabulary', buildVocabularyPath(root), mergeVocabularyMaps);
  await run(
    'aiConfig',
    buildAIConfigPath(root),
    ctx.e2eeEnabled ? mergeAIConfig : (a, b) => mergeAIConfig(publicAIConfig(a), publicAIConfig(b)),
  );
  await run('settings', buildSettingsPath(root), mergeSettingsEnvelope);
  await run('bookshelves', buildBookshelvesPath(root), mergeBookshelves);
  await run('dictionaries', buildDictionariesPath(root), mergeDictionaries);
  if (Object.keys(changes).length) {
    await putWithCasRetry<SyncManifest>(
      provider,
      path,
      changes,
      (_, remote) => ({ ...remote, ...changes }),
      canonicalJson,
      parseManifest,
      ctx,
    );
  }
  for (const kind of Object.keys(result) as SyncEntityKind[]) ctx.onStatus?.(kind, 'ok');
  return result;
}
function runner<K extends SyncEntityKind>(kind: K) {
  return async (
    provider: FileSyncProvider,
    data: EntityData[K],
    options: Omit<EntitySyncContext, 'data'> = {},
  ) => (await syncAllLocalFirstEntities(provider, { ...options, data: { [kind]: data } }))[kind];
}
export const syncDictionariesViaFileSync = runner('dictionaries');
export const syncVocabularyViaFileSync = runner('vocabulary');
export const syncAIConfigViaFileSync = runner('aiConfig');
export const syncSettingsViaFileSync = runner('settings');
export const syncBookshelvesViaFileSync = runner('bookshelves');
