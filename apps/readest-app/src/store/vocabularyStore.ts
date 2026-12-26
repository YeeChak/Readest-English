import { create } from 'zustand';
import type { AppService } from '@/types/system';
import type {
  VocabularyEntry,
  VocabularyImport,
  VocabularyOccurrence,
  VocabularyState,
} from '@/services/vocabulary/types';
import {
  addOccurrence,
  entryId,
  mergeEntries,
  normalizeWordKey,
} from '@/services/vocabulary/entry';
import {
  VOCABULARY_FILENAME,
  parseVocabularyFile,
  readVocabularyFile,
  writeVocabularyFile,
} from '@/services/vocabulary/persistence';

import {
  migrateFsrsCard,
  createEmptyFsrsCard,
  reviewCard,
  getDueQueue,
  type FsrsRating,
  type DueLimits,
} from '@/services/vocabulary/fsrs';
import type { MasteryLevel } from '@/services/vocabulary/types';
import {
  getMasteryLevel,
  learningStats,
  masteryAfterReview,
  readingEvent,
  stateToMastery,
  withMastery,
} from '@/services/vocabulary/mastery';
const PERSIST_DELAY_MS = 500;

interface VocabularyStore {
  recordReview(
    id: string,
    rating: FsrsRating,
    now?: number,
    answer?: string,
    feedback?: string,
  ): void;
  saveStudyItem(
    input: Pick<
      VocabularyEntry,
      | 'word'
      | 'lang'
      | 'kind'
      | 'context'
      | 'meaning'
      | 'source'
      | 'collocations'
      | 'prompt'
      | 'tags'
      | 'suspended'
    >,
    occurrence?: VocabularyOccurrence,
  ): void;
  replaceStudyEntries(entries: Record<string, VocabularyEntry>): void;
  setMasteryLevel(id: string, level: MasteryLevel): void;
  incrementLookup(id: string): void;
  recordExposure(id: string): void;
  getDueForReview(now?: number, limits?: DueLimits): VocabularyEntry[];
  getLearningStats(now?: number): ReturnType<typeof learningStats>;
  entries: Record<string, VocabularyEntry>;
  loaded: boolean;
  loadFailed?: boolean;
  /**
   * Words the data file held at load (0 when missing or unreadable). Sync
   * ignores its saved cursor then, so the server can rebuild the list.
   */
  loadedCount: number;
  /** Bumped on every change, so Word Lens can re-render on it. */
  version: number;
  load(appService: AppService): Promise<void>;
  /** Save a dictionary lookup. Never moves modifiedAt of a live entry. */
  recordLookup(input: { word: string; lang: string; occurrence?: VocabularyOccurrence }): void;
  /** Whether the word is marked Learning or Mastered. */
  isMarked(word: string, lang: string): boolean;
  /** The entry id for a word, creating an empty live entry if needed; '' for no letters. */
  ensureEntry(word: string, lang: string): string;
  setState(id: string, state: VocabularyState): void;
  setHint(id: string, hint: string): void;
  remove(id: string): void;
  /** Create or update many words in one change, as edits (they sync). */
  importWords(items: VocabularyImport[]): void;
  /** Merge entries pulled from the server; the result isn't pushed back. */
  applyRemote(entries: VocabularyEntry[]): void;
  /** Write the list to the data file now instead of after the save delay. */
  flush(): Promise<void>;
  /** Clear `dirty` on entries unchanged since this snapshot was pushed. */
  markPushed(pushed: VocabularyEntry[]): void;
  getLearningAndMastered(lang: string): {
    learning: Map<string, string | undefined>;
    mastered: Set<string>;
  };
}

const STATE_RANK: Record<VocabularyState, number> = { none: 0, learning: 1, mastered: 2 };

let appServiceRef: AppService | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

// Writes run one at a time, each saving the list as it is when it starts, so
// a slow earlier write can never land over a newer one. Nothing is written
// until the file has been loaded: the list in memory would be partial.
let writeChain: Promise<void> = Promise.resolve();
const saveNow = (): Promise<void> => {
  const run = writeChain.then(() => {
    if (!appServiceRef || !useVocabularyStore.getState().loaded) return;
    return writeVocabularyFile(appServiceRef, Object.values(useVocabularyStore.getState().entries));
  });
  writeChain = run.catch(() => {});
  return run;
};

const schedulePersist = () => {
  if (!appServiceRef) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    saveNow().catch((err) => console.warn('[vocabulary] failed to save', err));
  }, PERSIST_DELAY_MS);
};

// modifiedAt 0: an entry made by a lookup carries no edit, so it must never
// outrank a Learning / Mastered mark or hint set on another device. Explicit
// edits stamp the current time.
// A failed read is not an empty file. Only reset after retaining the actual
// malformed payload, and never discard a valid file returned by a retry.
async function recoverVocabulary(app: AppService): Promise<VocabularyEntry[]> {
  const raw = await app.readFile(VOCABULARY_FILENAME, 'Data', 'text');
  if (typeof raw !== 'string') throw new Error('Vocabulary unavailable');
  try {
    return parseVocabularyFile(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const backup = `${VOCABULARY_FILENAME}.bak`;
    const name = (await app.exists(backup, 'Data')) ? `${backup}.${Date.now()}` : backup;
    await app.writeFile(name, 'Data', raw);
    return [];
  }
}

function revive(
  entry: VocabularyEntry | undefined,
  word: string,
  lang: string,
  key: string,
  now: number,
) {
  if (!entry || (entry.deletedAt && !entry.readFrogItemId)) return freshEntry(word, lang, key, now);
  return entry.deletedAt ? { ...entry, deletedAt: null, modifiedAt: now } : entry;
}
const freshEntry = (word: string, lang: string, key: string, now: number): VocabularyEntry => ({
  id: entryId(lang, key),
  lang,
  key,
  word: word.trim(),
  state: 'none',
  occurrences: [],
  createdAt: now,
  modifiedAt: 0,
  deletedAt: null,
});

function normalizeLearning(entry: VocabularyEntry): VocabularyEntry {
  const reviewLogs = entry.reviewLogs;
  if (entry.fsrs && entry.fsrs.shortTermStability === undefined)
    entry = { ...entry, fsrs: migrateFsrsCard(entry.fsrs, entry.reviewHistory ?? reviewLogs) };
  if (entry.masteryLevel && (!reviewLogs || reviewLogs.length <= 30)) return entry;
  return {
    ...entry,
    masteryLevel: getMasteryLevel(entry),
    ...(reviewLogs ? { reviewLogs: reviewLogs.slice(-30) } : {}),
  };
}

// Zustand notifies synchronously. Expose the rows touched by this write to
// subscribers without adding bookkeeping to the store or retaining old decks.
type Entries = VocabularyStore['entries'];
const writes = new WeakMap<Entries, { previous: Entries; rows: readonly VocabularyEntry[] }>();
// Serialize a restore with delayed saves. Re-merge only if an actual edit
// arrived during the write. Reloading and merging the entire stale store
// by key would collapse independently paired notes back onto one another.
export function persistVocabularyRestore(
  app: AppService,
  merge: (local: Entries, pending?: Entries) => Entries,
) {
  const run = writeChain.then(async () => {
    const disk = await readVocabularyFile(app);
    const byId = Object.fromEntries(disk.map((e) => [e.id, e]));
    const build = (state: VocabularyStore) => {
      const merged = state.loaded ? merge(state.entries) : merge(byId, state.entries);
      for (const [id, entry] of Object.entries(merged)) merged[id] = normalizeLearning(entry);
      return merged;
    };
    const before = useVocabularyStore.getState();
    const snapshot = build(before);
    await writeVocabularyFile(app, Object.values(snapshot));
    const current = useVocabularyStore.getState();
    const edited = current.entries !== before.entries;
    const entries = edited ? build(current) : snapshot;
    appServiceRef = app;
    useVocabularyStore.setState({
      entries,
      loaded: true,
      loadFailed: false,
      loadedCount: Object.keys(entries).length,
      version: current.version + 1,
    });
    if (edited) await writeVocabularyFile(app, Object.values(entries));
  });
  writeChain = run.catch(() => {});
  return run;
}

export function getVocabularyEdits(previous: Entries, current: Entries) {
  const write = writes.get(current);
  return write?.previous === previous ? write.rows : undefined;
}

export const useVocabularyStore = create<VocabularyStore>((set, get) => {
  const put = (next: VocabularyEntry[]) => {
    const { entries: previous, version } = get();
    const entries = { ...previous };
    for (const e of next) entries[e.id] = normalizeLearning(e);
    writes.set(entries, { previous, rows: next });
    try {
      set({ entries, version: version + 1 });
    } finally {
      writes.delete(entries);
    }
    schedulePersist();
  };
  const update = (id: string, patch: (e: VocabularyEntry) => VocabularyEntry) => {
    const current = get().entries[id];
    if (current && !current.deletedAt)
      put([{ ...patch(current), modifiedAt: Date.now(), dirty: true }]);
  };

  return {
    entries: {},
    loaded: false,
    loadedCount: 0,
    version: 0,

    load: async (appService) => {
      appServiceRef = appService;
      if (get().loaded) return;
      let list: VocabularyEntry[] = [];
      try {
        list = await readVocabularyFile(appService);
      } catch (err) {
        try {
          list = await recoverVocabulary(appService);
        } catch {
          console.warn('[vocabulary] original preserved, will retry loading', err);
          if (!get().loaded) set({ loadFailed: true });
          return;
        }
      }
      if (get().loaded) return;
      // Saves made before the file loaded were skipped; save the merged list.
      const unsaved = Object.keys(get().entries).length > 0;
      set((s) => {
        const entries = { ...s.entries };
        // Lookups recorded before the file finished loading win the merge, and
        // a change still waiting to be pushed on either side stays pending.
        for (const e of list) {
          const cur = entries[e.id];
          if (!cur) entries[e.id] = e;
          else if (e.dirty || cur.dirty) entries[e.id] = { ...mergeEntries(e, cur), dirty: true };
          else entries[e.id] = mergeEntries(e, cur);
          entries[e.id] = normalizeLearning(entries[e.id]!);
        }
        return {
          entries,
          loaded: true,
          loadFailed: false,
          loadedCount: list.length,
          version: s.version + 1,
        };
      });
      if (unsaved) schedulePersist();
    },

    recordLookup: ({ word, lang, occurrence }) => {
      const key = normalizeWordKey(word);
      if (!key) return;
      const now = Date.now();
      const current = get().entries[entryId(lang, key)];
      const base = revive(current, word, lang, key, now);
      put([
        {
          ...(occurrence ? addOccurrence(base, occurrence) : base),
          lookupCount: (base.lookupCount ?? 0) + 1,
          dirty: true,
        },
      ]);
    },

    isMarked: (word, lang) => {
      const e = get().entries[entryId(lang, normalizeWordKey(word))];
      return !!e && !e.deletedAt && e.state !== 'none';
    },

    ensureEntry: (word, lang) => {
      const key = normalizeWordKey(word);
      if (!key) return '';
      const id = entryId(lang, key);
      const current = get().entries[id];
      if (!current || current.deletedAt) {
        put([{ ...revive(current, word, lang, key, Date.now()), dirty: true }]);
      }
      return id;
    },

    setState: (id, state) => update(id, (e) => withMastery(e, stateToMastery(state))),
    setMasteryLevel: (id, level) => update(id, (e) => withMastery(e, level)),
    replaceStudyEntries: (entries) => {
      set((s) => ({ entries, version: s.version + 1 }));
      schedulePersist();
    },
    saveStudyItem: (input, occurrence) => {
      const id = get().ensureEntry(input.word, input.lang);
      update(id, (e) => ({
        ...(occurrence ? addOccurrence(e, occurrence) : e),
        ...input,
        ...(input.meaning !== undefined ? { hint: input.meaning } : {}),
      }));
    },
    recordReview: (id, rating, now = Date.now(), answer = '', feedback = '') =>
      update(id, (e) => {
        const { card, log } = reviewCard(e.fsrs ?? createEmptyFsrsCard(now), rating, now);
        const reviewHistory = [
          ...(e.reviewHistory ?? e.reviewLogs ?? []),
          { ...log, id: crypto.randomUUID(), answer, feedback },
        ];
        return withMastery(
          { ...e, fsrs: card, reviewHistory, reviewLogs: reviewHistory.slice(-30) },
          masteryAfterReview(getMasteryLevel(e), card, rating),
        );
      }),
    incrementLookup: (id) => update(id, (e) => readingEvent(e, 'lookup')),
    recordExposure: (id) => update(id, (e) => readingEvent(e, 'exposure')),
    getDueForReview: (now, limits) => getDueQueue(Object.values(get().entries), now, limits),
    getLearningStats: (now) => learningStats(Object.values(get().entries), now),

    setHint: (id, hint) =>
      update(id, (e) => {
        const trimmed = hint.trim();
        const { hint: _old, ...rest } = e;
        if (e.readFrogItemId || e.meaning !== undefined) rest.meaning = trimmed;
        return trimmed ? { ...rest, hint: trimmed } : rest;
      }),

    remove: (id) =>
      update(id, (e) => {
        return {
          ...(e.readFrogItemId ? e : freshEntry(e.word, e.lang, e.key, e.createdAt)),
          id: e.id,
          deletedAt: Date.now(),
        };
      }),

    importWords: (items) => {
      const now = Date.now();
      const next: VocabularyEntry[] = [];
      for (const { word, lang, state, hint } of items) {
        const key = normalizeWordKey(word);
        if (!key) continue;
        const current = get().entries[entryId(lang, key)];
        const base = revive(current, word, lang, key, now);
        // Imports only move a word up: a plan made before the word moved up
        // (Sync and an import running together) must not undo it.
        const raise = state && STATE_RANK[state] > STATE_RANK[base.state];
        next.push({
          ...base,
          ...(raise ? { state, masteryLevel: stateToMastery(state) } : {}),
          ...(hint ? { hint } : {}),
          ...(hint && (base.readFrogItemId || base.meaning !== undefined) ? { meaning: hint } : {}),
          modifiedAt: now,
          dirty: true,
        });
      }
      if (next.length) put(next);
    },

    applyRemote: (remote) => {
      const { entries } = get();
      const linked = new Map(
        Object.values(entries)
          .filter((e) => e.readFrogItemId)
          .map((e) => [e.readFrogItemId, e]),
      );
      put(
        remote.map((r) => {
          let local = entries[r.id];
          if (
            r.readFrogItemId &&
            (!local || (local.readFrogItemId && local.readFrogItemId !== r.readFrogItemId))
          ) {
            const prior = linked.get(r.readFrogItemId);
            local = prior ? { ...prior, id: r.id } : undefined;
          }
          if (!local) return r;
          // Legacy replicas don't carry scheduling data. Preserve local progress
          // when a newer state or hint arrives, except across deletion.
          // A merged file can include additional offline attempts without
          // changing the edit timestamp, state, hint or display word.
          const merged = mergeEntries(r, local);
          if (!local.deletedAt && !r.deletedAt) {
            merged.fsrs ??= local.fsrs;
            merged.reviewHistory ??= local.reviewHistory;
            merged.readFrogEvents ??= local.readFrogEvents;
            merged.readFrogHeadIds ??= local.readFrogHeadIds;
            merged.readFrogItemId ??= local.readFrogItemId;
            if (local.readFrogItemId && !r.readFrogItemId) {
              for (const k of [
                'kind',
                'source',
                'prompt',
                'collocations',
                'context',
                'suspended',
                'tags',
                'meaning',
              ] as const) {
                if (merged[k] === undefined && local[k] !== undefined)
                  Object.assign(merged, { [k]: local[k] });
              }
            }
            merged.reviewLogs ??= local.reviewLogs;
            merged.lookupCount ??= local.lookupCount;
            merged.exposureCount ??= local.exposureCount;
            if (!merged.masteryLevel && merged.state === local.state)
              merged.masteryLevel = local.masteryLevel;
          }
          // Local changes the server hasn't seen yet still need a push.
          return local.dirty ? { ...merged, dirty: true } : merged;
        }),
      );
    },

    flush: async () => {
      if (get().loadFailed && appServiceRef) {
        await get().load(appServiceRef);
        if (!get().loaded) throw new Error('Vocabulary unavailable');
      }
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = null;
      return saveNow();
    },

    markPushed: (pushed) => {
      const { entries } = get();
      const clean = pushed
        .filter((p) => entries[p.id] === p)
        .map(({ dirty: _dirty, ...rest }) => rest);
      if (clean.length) put(clean);
    },

    getLearningAndMastered: (lang) => {
      const learning = new Map<string, string | undefined>();
      const mastered = new Set<string>();
      for (const e of Object.values(get().entries)) {
        if (e.lang !== lang || e.deletedAt) continue;
        if (e.state === 'learning') learning.set(e.key, e.hint);
        else if (e.state === 'mastered') mastered.add(e.key);
      }
      return { learning, mastered };
    },
  };
});
