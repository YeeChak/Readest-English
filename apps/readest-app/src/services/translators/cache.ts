const DB_NAME = 'TranslationCache';
const DB_VERSION = 1;
const STORE_NAME = 'translations';
const PRUNE_INTERVAL = 60 * 60 * 1000;
const DEFAULT_LIMITS = {
  maxAge: 90 * 24 * 60 * 60 * 1000,
  maxEntries: 100000,
  maxSizeInBytes: 10 * 1024 * 1024,
};

interface CacheEntry {
  key: string;
  translation: string;
  timestamp: number;
  provider: string;
  sourceLang: string;
  targetLang: string;
  originalText: string;
}

type MemoryEntry = Pick<CacheEntry, 'provider' | 'timestamp' | 'translation'>;
const memoryCache = new Map<string, MemoryEntry>();
let clearGeneration = 0;

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('Translation cache blocked'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('provider', 'provider', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
  });

let idlePrune: AbortController | undefined;
type Operation = (store: IDBObjectStore) => void;
let pending:
  | { mode: IDBTransactionMode; operations: Operation[]; done: Promise<boolean> }
  | undefined;

// Paragraphs arrive together. Share a transaction until the database opens,
// but never merge across a read/write boundary or a maintenance operation.
function withStore(mode: IDBTransactionMode, operation: Operation, batch = false) {
  // A background readwrite transaction would otherwise block the next lookup.
  if (batch) idlePrune?.abort();
  if (batch && pending?.mode === mode) {
    pending.operations.push(operation);
    return pending.done;
  }

  const operations = [operation];
  const done = runTransaction(mode, operations);
  pending = batch ? { mode, operations, done } : undefined;
  return done;
}

async function runTransaction(mode: IDBTransactionMode, operations: Operation[]) {
  let db: IDBDatabase | undefined;
  try {
    db = await openDatabase();
    if (pending?.operations === operations) pending = undefined;
    const tx = db.transaction(STORE_NAME, mode);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(STORE_NAME);
      for (const operation of operations) operation(store);
    });
    return true;
  } catch {
    // Private browsing or a failed write must not discard a translated answer.
    return false;
  } finally {
    if (pending?.operations === operations) pending = undefined;
    db?.close();
  }
}

// A large getAll() stalls the main thread while the browser clones every
// translation. Keep each request small and continue in the same transaction.
const PAGE_SIZE = 512;
function scanEntries(
  store: IDBObjectStore,
  visit: (entry: CacheEntry) => void,
  finish?: () => void,
  signal?: AbortSignal,
) {
  function read(range?: IDBKeyRange) {
    const request = store.getAll(range, PAGE_SIZE);
    request.onsuccess = () => {
      if (signal?.aborted) return store.transaction.abort();
      const page = request.result as CacheEntry[];
      page.forEach(visit);
      if (page.length === PAGE_SIZE) read(IDBKeyRange.lowerBound(page[PAGE_SIZE - 1]!.key, true));
      else finish?.();
    };
  }
  read();
}

interface PreloadOptions {
  maxAge?: number;
  maxEntries?: number;
  onlyLoadProviders?: string[];
  onlyLoadLanguages?: { source?: string[]; target?: string[] };
}

function remember({ key, timestamp, provider, translation }: CacheEntry) {
  const current = memoryCache.get(key);
  if (!current || current.timestamp < timestamp) {
    memoryCache.set(key, { provider, timestamp, translation });
  }
}

export const loadCacheFromDB = async (options: PreloadOptions = {}): Promise<void> => {
  const generation = clearGeneration;
  const requests: IDBRequest<CacheEntry[]>[] = [];
  const { onlyLoadProviders: providers, onlyLoadLanguages, maxEntries, maxAge } = options;
  const loaded = await withStore('readonly', (store) => {
    if (providers?.length) {
      const index = store.index('provider');
      for (const provider of new Set(providers)) requests.push(index.getAll(provider));
    } else {
      requests.push(store.getAll());
    }
  });
  if (!loaded || generation !== clearGeneration) return;

  const cutoff = maxAge ? Date.now() - maxAge : 0;
  const { source, target } = onlyLoadLanguages ?? {};
  let entries = requests
    .flatMap((request) => request.result)
    .filter(
      (entry) =>
        entry.timestamp >= cutoff &&
        (!source?.length || source.includes(entry.sourceLang)) &&
        (!target?.length || target.includes(entry.targetLang)),
    );
  if (maxEntries && entries.length > maxEntries) {
    entries.sort((a, b) => b.timestamp - a.timestamp);
    entries = entries.slice(0, maxEntries);
  }
  entries.forEach(remember);
};

export const getCacheKey = (
  text: string,
  sourceLang: string,
  targetLang: string,
  provider: string,
): string => {
  return `${provider}:${sourceLang}:${targetLang}:${text}`;
};

let nextPrune = 0;
let managedCaches = 0;

// The default path stays completely idle until a translation uses the DB.
// Explicit initCache callers manage their own limits and interval instead.
function schedulePrune() {
  if (managedCaches || idlePrune || Date.now() < nextPrune) return;
  nextPrune = Date.now() + PRUNE_INTERVAL;
  const run = async () => {
    if (managedCaches || idlePrune) return;
    idlePrune = new AbortController();
    await pruneCache(DEFAULT_LIMITS, idlePrune.signal);
    // Retry on the next active batch after a cooldown, never on an idle timer.
    if (idlePrune.signal.aborted) nextPrune = Date.now() + 30_000;
    idlePrune = undefined;
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 1000);
}

export const getFromCache = async (
  text: string,
  sourceLang: string,
  targetLang: string,
  provider: string,
): Promise<string | null> => {
  if (!text?.trim()) return null;
  const key = getCacheKey(text, sourceLang, targetLang, provider);
  const cached = memoryCache.get(key);
  if (cached) {
    if (managedCaches || Date.now() - cached.timestamp <= DEFAULT_LIMITS.maxAge)
      return cached.translation;
    memoryCache.delete(key);
  }

  const generation = clearGeneration;
  let request: IDBRequest<CacheEntry | undefined>;
  const loaded = await withStore(
    'readonly',
    (store) => {
      request = store.get(key);
    },
    true,
  );
  if (loaded) {
    schedulePrune();
    const entry = request!.result;
    if (
      generation === clearGeneration &&
      entry &&
      (managedCaches || Date.now() - entry.timestamp <= DEFAULT_LIMITS.maxAge)
    ) {
      remember(entry);
    }
  }
  return memoryCache.get(key)?.translation ?? null;
};

export const storeInCache = async (
  text: string,
  translation: string,
  sourceLang: string,
  targetLang: string,
  provider: string,
): Promise<void> => {
  if (!text?.trim() || !translation) return;
  const key = getCacheKey(text, sourceLang, targetLang, provider);
  const value = { provider, timestamp: Date.now(), translation };
  memoryCache.set(key, value);
  const stored = await withStore(
    'readwrite',
    (store) => {
      store.put({ key, ...value, sourceLang, targetLang, originalText: text });
    },
    true,
  );
  if (stored) schedulePrune();
};

export interface CacheFilterOptions {
  provider?: string;
  maxAge?: number;
}

export const clearCache = async (filter?: CacheFilterOptions): Promise<number> => {
  const cutoff = filter?.maxAge ? Date.now() - filter.maxAge : undefined;
  const matches = (entry: MemoryEntry) =>
    (!filter?.provider || entry.provider === filter.provider) &&
    (cutoff === undefined || entry.timestamp <= cutoff);
  const removed = new Set<string>();
  clearGeneration++;
  for (const [key, value] of memoryCache) {
    if (matches(value)) {
      removed.add(key);
      memoryCache.delete(key);
    }
  }

  const deleted: string[] = [];
  const committed = await withStore('readwrite', (store) => {
    if (!filter) {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result) deleted.push(String(key));
      };
      store.clear();
    } else {
      scanEntries(store, (entry) => {
        if (matches(entry)) {
          deleted.push(entry.key);
          store.delete(entry.key);
        }
      });
    }
  });
  if (committed) for (const key of deleted) removed.add(key);
  return removed.size;
};

// Measure the UTF-8 payload. IndexedDB's internal page/index overhead varies by engine.
const encoder = new TextEncoder();
let scratch: Uint8Array | undefined;
function utf8Bytes(text: string) {
  // Reuse the buffer for ordinary paragraphs without truncating long ones.
  scratch ??= new Uint8Array(4096);
  const { read, written } = encoder.encodeInto(text, scratch);
  return read === text.length ? written : written + encoder.encode(text.slice(read)).length;
}
const entryBytes = (entry: CacheEntry) => utf8Bytes(JSON.stringify(entry));

export const getCacheStats = async (
  includeDB: boolean = false,
): Promise<{
  memoryCacheEntries: number;
  memoryCacheSizeInBytes: number;
  dbCacheEntries?: number;
  dbCacheSizeInBytes?: number;
  totalEntries?: number;
  totalSizeInBytes?: number;
}> => {
  let memoryCacheSizeInBytes = 0;
  for (const [key, value] of memoryCache) {
    memoryCacheSizeInBytes += utf8Bytes(key) + utf8Bytes(value.translation);
  }
  const memory = { memoryCacheEntries: memoryCache.size, memoryCacheSizeInBytes };
  if (!includeDB) return memory;

  const keys = new Set(memoryCache.keys());
  let dbCacheEntries = 0;
  let dbCacheSizeInBytes = 0;
  const loaded = await withStore('readonly', (store) => {
    scanEntries(store, (entry) => {
      dbCacheEntries++;
      dbCacheSizeInBytes += entryBytes(entry);
      keys.add(entry.key);
    });
  });
  if (!loaded) return memory;
  return {
    ...memory,
    dbCacheEntries,
    dbCacheSizeInBytes,
    totalEntries: keys.size,
    totalSizeInBytes: memoryCacheSizeInBytes + dbCacheSizeInBytes,
  };
};

interface PruneLimits {
  maxAge?: number;
  maxEntries?: number;
  maxSizeInBytes?: number;
}

type Eviction = Pick<CacheEntry, 'key' | 'timestamp'>;

// Queue the next page from a request callback so a large eviction yields to
// input without losing the transaction's snapshot.
function deleteEntries(store: IDBObjectStore, entries: Eviction[], signal?: AbortSignal) {
  let index = 0;
  function removePage() {
    if (signal?.aborted) return store.transaction.abort();
    const end = Math.min(index + PAGE_SIZE, entries.length);
    while (index < end) {
      const request = store.delete(entries[index++]!.key);
      if (index === end && index < entries.length) request.onsuccess = removePage;
    }
  }
  removePage();
}

export const pruneCache = async (
  options: PruneLimits & { dryRun?: boolean } = {},
  signal?: AbortSignal,
): Promise<number> => {
  const { maxAge, maxEntries, maxSizeInBytes, dryRun = false } = options;
  if (signal?.aborted || (!maxAge && !maxEntries && !maxSizeInBytes)) return 0;

  const cutoff = maxAge ? Date.now() - maxAge : 0;
  const removed: Eviction[] = [];
  const remaining: (Eviction & { bytes: number })[] = [];
  let total = 0;
  const inspect = (entry: CacheEntry) => {
    const { key, timestamp } = entry;
    if (timestamp < cutoff) {
      removed.push({ key, timestamp });
    } else if (maxEntries || maxSizeInBytes) {
      const bytes = maxSizeInBytes ? entryBytes(entry) : 0;
      total += bytes;
      remaining.push({ key, timestamp, bytes });
    }
  };

  const overLimit = (count: number) =>
    count > (maxEntries || Infinity) || total > (maxSizeInBytes || Infinity);
  const committed = await withStore(dryRun ? 'readonly' : 'readwrite', (store) => {
    scanEntries(
      store,
      inspect,
      () => {
        if (overLimit(remaining.length)) {
          remaining.sort((a, b) => a.timestamp - b.timestamp);
          for (const [index, item] of remaining.entries()) {
            if (!overLimit(remaining.length - index)) break;
            removed.push(item);
            total -= item.bytes;
          }
        }
        if (!dryRun) deleteEntries(store, removed, signal);
      },
      signal,
    );
  });
  if (!committed) return 0;
  if (!dryRun) {
    for (const entry of removed) {
      const cached = memoryCache.get(entry.key);
      if (cached && cached.timestamp <= entry.timestamp) memoryCache.delete(entry.key);
    }
  }
  return removed.length;
};

export const initCache = async (
  options: {
    preload?: boolean;
    preloadOptions?: PreloadOptions;
    autoPrune?: boolean;
    pruneInterval?: number;
    pruneOptions?: PruneLimits;
  } = {},
): Promise<() => void> => {
  const {
    preload = true,
    preloadOptions = {
      maxAge: 30 * 24 * 60 * 60 * 1000,
      maxEntries: 10000,
    },
    autoPrune = true,
    pruneInterval = PRUNE_INTERVAL,
    pruneOptions = DEFAULT_LIMITS,
  } = options;

  idlePrune?.abort();
  managedCaches++;
  if (preload) await loadCacheFromDB(preloadOptions);

  let intervalId: number | undefined;
  if (autoPrune) {
    await pruneCache(pruneOptions);
    intervalId = window.setInterval(() => void pruneCache(pruneOptions), pruneInterval);
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    managedCaches--;
    if (intervalId !== undefined) window.clearInterval(intervalId);
  };
};
