// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyFsrsCard, reviewCard } from '@/services/vocabulary/fsrs';
import { createBackupZip, restoreFromBackupZip } from '@/services/backupService';
import { VOCABULARY_FILENAME } from '@/services/vocabulary/persistence';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import type { AppService, BaseDir } from '@/types/system';
import { useVocabularyStore } from '@/store/vocabularyStore';

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

const entry = (key: string, patch: Partial<VocabularyEntry> = {}): VocabularyEntry => ({
  id: `en:${key}`,
  lang: 'en',
  key,
  word: key,
  state: 'none',
  occurrences: [],
  createdAt: 1,
  modifiedAt: 1,
  deletedAt: null,
  ...patch,
});

const makeAppService = (entries: VocabularyEntry[]) => {
  const files: Record<string, string> = {
    [VOCABULARY_FILENAME]: JSON.stringify({ version: 1, entries }),
  };
  const appService = {
    loadLibraryBooks: async () => [],
    saveLibraryBooks: async () => {},
    loadSettings: async () => ({}),
    saveSettings: async () => {},
    resolveFilePath: async () => '/data/Books',
    readDirectory: async () => [],
    exists: async (path: string) => path in files,
    readFile: async (path: string) => files[path]!,
    writeFile: async (path: string, _base: string, content: string) => {
      files[path] = content;
    },
  } as unknown as AppService;
  return { appService, files };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  useVocabularyStore.setState({ entries: {}, loaded: false, loadedCount: 0, version: 0 });
});

describe('vocabulary in backups', () => {
  it('includes a word saved moments ago that is still waiting for the delayed save', async () => {
    vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('no stats'));
    const source = makeAppService([]);
    await useVocabularyStore.getState().load(source.appService);
    useVocabularyStore.getState().ensureEntry('fresh', 'en');
    const zip = await createBackupZip(source.appService);

    useVocabularyStore.setState({ entries: {}, loaded: false, loadedCount: 0, version: 0 });
    const target = makeAppService([]);
    await restoreFromBackupZip(target.appService, new Blob([zip]));
    const restored: VocabularyEntry[] = JSON.parse(target.files[VOCABULARY_FILENAME]!).entries;
    expect(restored.map((e) => e.id)).toContain('en:fresh');
  });

  it('keeps restored words when an earlier save finishes during the restore', async () => {
    vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('no stats'));
    const source = makeAppService([entry('cryptic', { state: 'mastered', modifiedAt: 50 })]);
    const zip = await createBackupZip(source.appService);

    const target = makeAppService([]);
    const write = target.appService.writeFile.bind(target.appService);
    let release: (() => void) | null = null;
    target.appService.writeFile = ((path: string, base: BaseDir, content: string) => {
      if (release) return write(path, base, content);
      // The delayed save of a word looked up just before restoring stalls.
      return new Promise<void>((resolve) => {
        release = () => void write(path, base, content).then(resolve);
      });
    }) as AppService['writeFile'];
    await useVocabularyStore.getState().load(target.appService);
    useVocabularyStore.getState().ensureEntry('local', 'en');
    await wait(600);
    expect(release).not.toBeNull();

    // Release the stalled save only once the restore is waiting on it.
    const flush = vi.spyOn(useVocabularyStore.getState(), 'flush');
    const restoring = restoreFromBackupZip(target.appService, new Blob([zip]));
    try {
      await vi.waitFor(() => expect(flush).toHaveBeenCalled());
    } finally {
      // Never leave the shared write chain stalled for later tests.
      release!();
    }
    await restoring;
    await wait(10);
    const ids = JSON.parse(target.files[VOCABULARY_FILENAME]!).entries.map(
      (e: VocabularyEntry) => e.id,
    );
    expect(ids).toEqual(expect.arrayContaining(['en:cryptic', 'en:local']));
  });

  it('restores backed-up words merged with the ones already on the device', async () => {
    vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('no stats'));
    const source = makeAppService([
      entry('cryptic', { state: 'mastered', modifiedAt: 50 }),
      entry('run', { occurrences: [{ sentence: 'Run.', at: 5 }] }),
    ]);
    const zip = await createBackupZip(source.appService);

    const target = makeAppService([entry('run', { occurrences: [{ sentence: 'Ran.', at: 9 }] })]);
    await restoreFromBackupZip(target.appService, new Blob([zip]));

    const restored: VocabularyEntry[] = JSON.parse(target.files[VOCABULARY_FILENAME]!).entries;
    const byId = Object.fromEntries(restored.map((e) => [e.id, e]));
    expect(byId['en:cryptic']).toMatchObject({ state: 'mastered', dirty: true });
    expect(byId['en:run']!.occurrences.map((o) => o.sentence)).toEqual(['Ran.', 'Run.']);
    expect(byId['en:run']!.dirty).toBe(true);
  });
});

describe('vocabulary recovery after storage or sync interruptions', () => {
  it('preserves unreadable data, then merges pending words before exporting', async () => {
    const { appService, files } = makeAppService([entry('original')]);
    const read = appService.readFile;
    const unavailable = vi.fn().mockRejectedValue(new Error('temporarily offline'));
    appService.readFile = unavailable;
    await useVocabularyStore.getState().load(appService);
    useVocabularyStore.getState().ensureEntry('new', 'en');
    await expect(useVocabularyStore.getState().flush()).rejects.toThrow();
    expect(JSON.parse(files[VOCABULARY_FILENAME]!).entries).toEqual([entry('original')]);
    appService.readFile = read;
    const zip = await createBackupZip(appService);
    expect(JSON.parse(files[VOCABULARY_FILENAME]!).entries).toHaveLength(2);
    useVocabularyStore.setState({ loaded: false, entries: {} });
    const other = makeAppService([]);
    await restoreFromBackupZip(other.appService, new Blob([zip]));
    expect(
      JSON.parse(other.files[VOCABULARY_FILENAME]!)
        .entries.map((e: VocabularyEntry) => e.key)
        .sort(),
    ).toEqual(['new', 'original']);
  });
  it('reads a valid original on retry instead of backing it up as corrupt', async () => {
    const { appService } = makeAppService([entry('valid')]);
    vi.spyOn(appService, 'readFile').mockRejectedValueOnce(new Error('busy'));
    await useVocabularyStore.getState().load(appService);
    expect(useVocabularyStore.getState().entries['en:valid']).toBeDefined();
  });
  it('reports incomplete exports and restores', async () => {
    const { appService } = makeAppService([entry('term')]);
    const zip = await createBackupZip(appService);
    vi.spyOn(appService, 'readFile').mockRejectedValueOnce(new Error('offline'));
    const onSkipped = vi.fn();
    await createBackupZip(appService, { onSkipped });
    expect(onSkipped).toHaveBeenCalledWith('vocabulary');
    const dst = makeAppService([]);
    vi.spyOn(dst.appService, 'writeFile').mockRejectedValueOnce(new Error('no space'));
    expect((await restoreFromBackupZip(dst.appService, new Blob([zip]))).skipped).toContain(
      'vocabulary',
    );
  });
  it('keeps separately paired notes in memory and on disk across unsuffixed restores', async () => {
    const paired = (readFrogItemId: string, modifiedAt: number) =>
      entry('run', { readFrogItemId, modifiedAt, hint: readFrogItemId + modifiedAt });
    const first = await createBackupZip(makeAppService([paired('a', 10)]).appService);
    const next = await createBackupZip(makeAppService([paired('z', 30)]).appService);
    const dst = makeAppService([paired('z', 20)]);
    await useVocabularyStore.getState().load(dst.appService);
    for (const [zip, expected] of [
      [first, 'z20'],
      [next, 'z30'],
      [next, 'z30'],
    ] as const) {
      const result = await restoreFromBackupZip(dst.appService, new Blob([zip]));
      expect(result.skipped ?? []).not.toContain('vocabulary');
      await useVocabularyStore.getState().flush();
      const memory = useVocabularyStore.getState().entries;
      expect(memory['en:run']).toMatchObject({ readFrogItemId: 'a', hint: 'a10' });
      expect(memory['en:run:z']).toMatchObject({
        readFrogItemId: 'z',
        hint: expected,
        dirty: true,
      });
      expect(JSON.parse(dst.files[VOCABULARY_FILENAME]!).entries).toEqual(Object.values(memory));
    }
  });

  it('retains an edit made while the restored vocabulary is being written', async () => {
    const zip = await createBackupZip(makeAppService([entry('remote')]).appService);
    const dst = makeAppService([entry('local')]);
    await useVocabularyStore.getState().load(dst.appService);
    const write = dst.appService.writeFile.bind(dst.appService);
    let edited = false;
    dst.appService.writeFile = ((path: string, base: BaseDir, content: string) => {
      if (path === VOCABULARY_FILENAME && !edited && content.includes('en:remote')) {
        edited = true;
        useVocabularyStore.getState().setHint('en:local', 'during restore');
      }
      return write(path, base, content);
    }) as AppService['writeFile'];
    await restoreFromBackupZip(dst.appService, new Blob([zip]));
    await useVocabularyStore.getState().flush();
    const memory = useVocabularyStore.getState().entries;
    expect(memory['en:local']?.hint).toBe('during restore');
    expect(memory['en:remote']).toBeDefined();
    expect(JSON.parse(dst.files[VOCABULARY_FILENAME]!).entries).toEqual(Object.values(memory));
  });

  it('unions independent FSRS reviews once across repeated restores', async () => {
    const attempt = (id: string, at: number) => {
      const { card, log } = reviewCard(createEmptyFsrsCard(0), 3, at);
      return entry('shared', { fsrs: card, reviewHistory: [{ ...log, id }], modifiedAt: at });
    };
    const zip = await createBackupZip(makeAppService([attempt('B', 120000)]).appService);
    const dst = makeAppService([attempt('A', 60000)]);
    await useVocabularyStore.getState().load(dst.appService);
    for (let i = 0; i < 2; i++) {
      await restoreFromBackupZip(dst.appService, new Blob([zip]));
      await useVocabularyStore.getState().flush();
      const fresh = useVocabularyStore.getState().entries['en:shared']!;
      expect(fresh.reviewHistory?.map((log) => log.id)).toEqual(['A', 'B']);
      expect(fresh.fsrs?.reps).toBe(2);
    }
  });
});
