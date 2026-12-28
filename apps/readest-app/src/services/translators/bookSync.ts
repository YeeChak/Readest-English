import { md5 } from 'js-md5';
import {
  pullBookData,
  pushBookData,
  type BookDataKind,
  createBookDataSession,
} from '@/services/sync/bookData/engine';
import type { BookDataDestination } from '@/services/sync/bookData/types';
import { SYNC_BOOK_TRANSLATIONS_DIR } from '@/services/sync/file/layout';
import type { AppService } from '@/types/system';

// A book's translations sync with Book Data in batches: `<md5>.json` under
// `<book>/translations/`, holding `[cache key, translation]` pairs. A batch
// is written once TRANSLATION_BATCH_SIZE new translations gather, and when the
// reader closes the book or the app goes to the background. The device keeps
// the batches it wrote or took in under Cache, and looks translations up there.
export const TRANSLATION_BATCH_SIZE = 200;
// How long a translation waits for the batches other devices synced, when the
// book opens, before it asks the translator.
export const TRANSLATION_SYNC_WAIT_MS = 5000;
// Checkpoint unbatched translations within this interval, even if more keep
// arriving. The next open can reuse them after a process was killed.
export const TRANSLATION_PENDING_SAVE_MS = 2000;
export const getBookTranslationsDir = (bookHash: string) => `book-translations/${bookHash}`;

const BATCH = /^[0-9a-f]{32}\.json$/;
// Not a batch: never listed or sent.
const PENDING_FILE = 'pending.json';

type Pair = [string, string];

const parseBatch = (body: ArrayBuffer | null): Pair[] | null => {
  if (!body) return null;
  try {
    const pairs: unknown = JSON.parse(new TextDecoder().decode(body));
    const valid =
      Array.isArray(pairs) &&
      pairs.every(
        (pair) => Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string',
      );
    return valid ? (pairs as Pair[]) : null;
  } catch {
    return null;
  }
};

export const createBookTranslations = (
  appService: AppService,
  bookHash: string,
  getDestinations: () => Promise<BookDataDestination[]>,
) => {
  const dir = getBookTranslationsDir(bookHash);
  const synced = new Map<string, string>();
  // Translations in no batch yet, this session's and what an earlier one left.
  // They are saved on the device too, and leave only once a batch holds them.
  const unsent = new Map<string, string>();
  let fresh = 0;
  // A file becomes eligible for upload only after its name and contents agree.
  const batches = new Set<string>();
  const take = (unit: string, pairs: Pair[]) => {
    batches.add(unit);
    for (const [key, translation] of pairs) if (!synced.has(key)) synced.set(key, translation);
  };

  const readFile = async (file: string) =>
    (await appService.readFile(`${dir}/${file}`, 'Cache', 'binary')) as ArrayBuffer;
  const matches = (unit: string, body: ArrayBuffer) => unit === `${md5(new Uint8Array(body))}.json`;
  const kind = {
    id: SYNC_BOOK_TRANSLATIONS_DIR,
    listLocal: async () => [...batches],
    filesOf: (unit) => [unit],
    contentTypeOf: () => 'application/json',
    async readLocal(unit) {
      const body = await readFile(unit);
      return matches(unit, body) ? body : null;
    },
    unitOf: (file) => (BATCH.test(file) ? file : null),
    hasLocal: async (unit) => batches.has(unit),
    async importUnit(unit, read) {
      const body = await read(unit);
      if (!body || !matches(unit, body)) return false;
      const pairs = parseBatch(body);
      if (!pairs) return false;
      await appService.createDir(dir, 'Cache', true);
      await appService.writeFile(`${dir}/${unit}`, 'Cache', body);
      take(unit, pairs);
      return true;
    },
  } satisfies BookDataKind;

  // Rounds with the destinations run one after another, so two never upload
  // the same batch at once.
  const { listings, select } = createBookDataSession();
  let round = Promise.resolve();
  const run = (task: () => Promise<unknown>) =>
    (round = round.then(task).then(
      () => {},
      (err) => console.warn('Book translation sync failed', err),
    ));

  let hasPending = false;
  const loaded = (async () => {
    const files = await appService.readDirectory(dir, 'Cache').catch(() => []);
    for (const { path } of files) {
      if (!BATCH.test(path)) continue;
      const pairs = parseBatch(await kind.readLocal(path).catch(() => null));
      if (pairs) take(path, pairs);
    }
    const saved = parseBatch(await readFile(PENDING_FILE).catch(() => null)) ?? [];
    hasPending = saved.length > 0;
    for (const [key, translation] of saved) {
      if (!unsent.has(key)) unsent.set(key, translation);
    }
  })();
  let enabled: boolean | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelSave = () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  };
  const opening = getDestinations()
    .catch(() => [])
    .then((destinations) => {
      enabled ??= destinations.length > 0;
      if (!enabled) cancelSave();
      return destinations;
    });
  const pulled = run(async () => {
    await loaded;
    await pullBookData(kind, bookHash, select(await opening), listings);
  });
  // Batches an earlier upload left behind go out now.
  run(async () => pushBookData(kind, bookHash, select(await opening), listings));
  const ready = loaded.then(async () => {
    if (enabled === false) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, TRANSLATION_SYNC_WAIT_MS);
    });
    await Promise.race([pulled, timeout]);
    clearTimeout(timer);
  });

  // A slow checkpoint must not land after the flush that superseded it.
  let saving = Promise.resolve();
  const savePending = () => {
    cancelSave();
    saving = saving
      .then(async () => {
        await loaded;
        if (enabled === undefined) await opening;
        if (!enabled || (!hasPending && !unsent.size)) return;
        await appService.createDir(dir, 'Cache', true);
        if (!enabled) return;
        const pairs = [...unsent];
        await appService.writeFile(`${dir}/${PENDING_FILE}`, 'Cache', JSON.stringify(pairs));
        hasPending = pairs.length > 0;
      })
      .catch(() => {});
    return saving;
  };

  const flushOnce = async () => {
    // Compared with what this device and the open-time sync already hold.
    await ready;
    const pairs = [...unsent].filter(([key]) => !synced.has(key));
    try {
      const destinations = await getDestinations();
      enabled = destinations.length > 0;
      if (!enabled) {
        cancelSave();
        unsent.clear();
        return;
      }
      if (pairs.length) {
        const body = JSON.stringify(pairs);
        await appService.createDir(dir, 'Cache', true);
        const unit = `${md5(body)}.json`;
        await appService.writeFile(`${dir}/${unit}`, 'Cache', body);
        take(unit, pairs);
      }
      for (const key of [...unsent.keys()]) if (synced.has(key)) unsent.delete(key);
      await savePending();
      // Also sends a batch whose upload failed earlier in this session.
      await run(async () => pushBookData(kind, bookHash, select(destinations), listings));
    } catch (err) {
      console.warn('Book translation sync failed', err);
    }
  };
  // One at a time, so two never write the same translations.
  let flushing = Promise.resolve();
  const flush = () => (flushing = flushing.then(flushOnce));

  return {
    /** Prefer a synced translation, falling back to an unbatched local answer. */
    async get(key: string): Promise<string | undefined> {
      await ready;
      return synced.get(key) ?? unsent.get(key);
    },
    /** A translation shown in the book; batched for sync. */
    add(key: string, translation: string) {
      if (!translation || synced.has(key) || unsent.has(key)) return;
      unsent.set(key, translation);
      if (enabled !== false && saveTimer === undefined) {
        saveTimer = setTimeout(savePending, TRANSLATION_PENDING_SAVE_MS);
      }
      if (++fresh < TRANSLATION_BATCH_SIZE) return;
      fresh = 0;
      void flush();
    },
    flush,
  };
};

export type BookTranslations = ReturnType<typeof createBookTranslations>;

// One session per open book, shared by every view that translates in it (the
// page and the table of contents). It lives while any of them holds it.
const sessions = new Map<string, BookTranslations>();
const holders = new Map<string, number>();

export const holdBookTranslations = (bookHash: string) => {
  holders.set(bookHash, (holders.get(bookHash) ?? 0) + 1);
};

export const releaseBookTranslations = (bookHash: string) => {
  const left = (holders.get(bookHash) ?? 1) - 1;
  if (left > 0) {
    holders.set(bookHash, left);
    return;
  }
  holders.delete(bookHash);
  const session = sessions.get(bookHash);
  sessions.delete(bookHash);
  return session?.flush();
};

/** The book's session, or undefined once no view holds it. */
export const openBookTranslations = (appService: AppService, bookHash: string) => {
  if (!holders.has(bookHash)) return undefined;
  let session = sessions.get(bookHash);
  if (!session) {
    session = createBookTranslations(appService, bookHash, async () => {
      // Lazy: the sync modules stay out of the translator's module graph.
      const { getBookDataDestinations } = await import('@/services/sync/bookData/destinationsFor');
      return getBookDataDestinations(appService, bookHash);
    });
    sessions.set(bookHash, session);
  }
  return session;
};

export const flushBookTranslations = (bookHash: string) => sessions.get(bookHash)?.flush();
