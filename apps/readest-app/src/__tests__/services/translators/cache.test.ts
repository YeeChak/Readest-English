// @vitest-environment happy-dom
import { describe, test, expect, beforeEach, vi, afterEach } from 'vitest';

import {
  getCacheKey,
  getFromCache,
  storeInCache,
  clearCache,
  getCacheStats,
  loadCacheFromDB,
  initCache,
  pruneCache,
} from '@/services/translators/cache';

const row = (text: string, translation: string, age = 0, provider = 'local') => ({
  key: getCacheKey(text, 'en', 'zh', provider),
  originalText: text,
  translation,
  provider,
  sourceLang: 'en',
  targetLang: 'zh',
  timestamp: Date.now() - age,
});

// Keep requests and commit separate so a failed transaction can be observed.
function stubDatabase(entries: ReturnType<typeof row>[], abort = false) {
  const request = <T>(result: T) => {
    const req = { result, onsuccess: null as null | ((event: unknown) => void) };
    queueMicrotask(() => req.onsuccess?.({ target: req }));
    return req;
  };
  const store = {
    get: (key: string) => request(entries.find((e) => e.key === key)),
    getAll: vi.fn(() => request(entries)),
    transaction: { abort: vi.fn() },
    delete: vi.fn(),
    put: vi.fn(),
  };
  const transaction = vi.fn(() => {
    const tx = {
      objectStore: () => ({
        ...store,
        transaction: {
          abort: () => {
            store.transaction.abort();
            tx.aborted = true;
          },
        },
      }),
      aborted: abort,
      oncomplete: null as null | (() => void),
      onabort: null as null | (() => void),
    };
    queueMicrotask(() => queueMicrotask(() => (tx.aborted ? tx.onabort : tx.oncomplete)?.()));
    return tx;
  });
  const close = vi.fn();
  const open = vi.fn(() => request({ transaction, close }));
  vi.stubGlobal('indexedDB', { open });
  return { store, open, transaction, close };
}

describe('translation cache', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('requestIdleCallback', vi.fn());
    await clearCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('importing the cache does not open storage or start periodic work', async () => {
    vi.resetModules();
    const { open } = stubDatabase([]);
    const timers = vi.spyOn(window, 'setInterval');
    const listeners = vi.spyOn(window, 'addEventListener');
    await import('@/services/translators/cache');
    expect(open).not.toHaveBeenCalled();
    expect(timers).not.toHaveBeenCalled();
    expect(listeners.mock.calls.some(([event]) => String(event) === 'beforeunload')).toBe(false);
  });

  test('parallel cold reads share one transaction and schedule only one idle sweep', async () => {
    vi.resetModules();
    const { getFromCache } = await import('@/services/translators/cache');
    const idle = vi.fn();
    vi.stubGlobal('requestIdleCallback', idle);
    const entries = [row('a', '甲'), row('b', '乙')];
    const { open, store, transaction, close } = stubDatabase(entries);
    const get = (text: string) => getFromCache(text, 'en', 'zh', 'local');
    expect(await Promise.all([get('a'), get('c'), get('b')])).toEqual(['甲', null, '乙']);
    expect(await get('b')).toBe('乙');
    expect(open).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(store.getAll).not.toHaveBeenCalled();
    expect(idle).toHaveBeenCalledTimes(1);
  });

  test('an interactive lookup interrupts automatic pruning and retries after the cooldown', async () => {
    vi.resetModules();
    const api = await import('@/services/translators/cache');
    const idle = vi.fn();
    vi.stubGlobal('requestIdleCallback', idle);
    const { store } = stubDatabase([
      row('a', '甲'),
      row('b', '乙'),
      row('old', '旧', 100 * 86400_000),
    ]);
    const get = (text: string) => api.getFromCache(text, 'en', 'zh', 'local');
    await get('a');
    const sweep = idle.mock.calls[0]![0]();
    expect(await get('b')).toBe('乙');
    await sweep;
    expect(store.transaction.abort).toHaveBeenCalledTimes(1);
    expect(store.delete).not.toHaveBeenCalled();
    expect(idle).toHaveBeenCalledTimes(1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
    await get('c');
    expect(idle).toHaveBeenCalledTimes(2);
    await idle.mock.calls[1]![0]();
    expect(store.delete.mock.calls).toEqual([['local:en:zh:old']]);
  });

  test('preload waits for entries and never replaces a newer in-memory translation', async () => {
    await storeInCache('a', 'new', 'en', 'zh', 'local');
    stubDatabase([row('a', 'old', 1000), row('b', '乙')]);
    await loadCacheFromDB();
    expect((await getCacheStats()).memoryCacheEntries).toBe(2);
    expect(await getFromCache('a', 'en', 'zh', 'local')).toBe('new');
  });

  test('explicit initialisation still supports limited preload and disposable pruning', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store } = stubDatabase([row('a', '甲', 500), row('b', '乙')]);
    const stop = await initCache({ preloadOptions: { maxEntries: 1 }, pruneInterval: 5000 });
    try {
      expect((await getCacheStats()).memoryCacheEntries).toBe(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(store.getAll).toHaveBeenCalledTimes(3);
    } finally {
      stop();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  test('clearing a custom provider uses its complete identifier and the same age on disk', async () => {
    const provider = 'custom:llm#key';
    const old = row('a', '甲', 60_000, provider);
    const recent = row('b', '乙', 0, provider);
    const { store } = stubDatabase([old, recent, row('c', '丙', 60_000)]);
    await loadCacheFromDB();
    expect(await clearCache({ provider, maxAge: 30_000 })).toBe(1);
    expect(store.delete.mock.calls).toEqual([[old.key]]);
    expect((await getCacheStats()).memoryCacheEntries).toBe(2);
  });

  test('clearing by age keeps fresh disk entries without a preload', async () => {
    const old = row('a', '甲', 60_000);
    const { store } = stubDatabase([old, row('b', '乙')]);
    const count = await clearCache({ maxAge: 30_000 });
    expect(store.delete.mock.calls).toEqual([[old.key]]);
    expect(count).toBe(1);
  });

  test('age and count removals are deducted before applying the byte limit', async () => {
    const entries = [
      row('a', 'x'.repeat(3000), 60_000),
      row('b', 'y'.repeat(3000), 1000),
      row('c', '丙'),
    ];
    const { store } = stubDatabase(entries);
    const limits = { maxAge: 30_000, maxEntries: 1, maxSizeInBytes: 1024 };
    await loadCacheFromDB();
    expect(await pruneCache({ ...limits, dryRun: true })).toBe(2);
    expect(store.delete).not.toHaveBeenCalled();
    expect((await getCacheStats()).memoryCacheEntries).toBe(3);
    expect(await pruneCache(limits)).toBe(2);
    expect(store.delete.mock.calls).toEqual(entries.slice(0, 2).map((e) => [e.key]));
    expect((await getCacheStats()).memoryCacheEntries).toBe(1);
  });

  test('statistics and eviction use the same UTF-8 bytes including multilingual text', async () => {
    const entries = [
      row('a', 'x'.repeat(500), 200),
      row('b', 'y'.repeat(500), 100),
      row('c', '中文😀'.repeat(100)),
    ];
    const { store } = stubDatabase(entries);
    const bytes = entries.map((entry) => new TextEncoder().encode(JSON.stringify(entry)).length);
    expect((await getCacheStats(true)).dbCacheSizeInBytes).toBe(bytes.reduce((a, b) => a + b));
    expect(await pruneCache({ maxSizeInBytes: bytes[2] })).toBe(2);
    expect(store.delete.mock.calls).toEqual(entries.slice(0, 2).map((e) => [e.key]));
  });

  test('an ASCII batch exceeding twice the byte budget drops enough old entries', async () => {
    const entries = Array.from({ length: 8 }, (_, i) => row(String(i), 'x'.repeat(200), 1000 - i));
    stubDatabase(entries);
    expect(await pruneCache({ maxSizeInBytes: JSON.stringify(entries[0]).length * 2 })).toBe(6);
  });

  test('one failed batch keeps every translation available without pinning the connection', async () => {
    const { store, open, close } = stubDatabase([], true);
    await Promise.all(
      ['first', 'second'].map((s) => storeInCache(s, s.toUpperCase(), 'en', 'zh', 'local')),
    );
    expect(store.put).toHaveBeenCalledTimes(2);
    expect(await getFromCache('first', 'en', 'zh', 'local')).toBe('FIRST');
    expect(await getFromCache('second', 'en', 'zh', 'local')).toBe('SECOND');
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(await getFromCache('missing', 'en', 'zh', 'local')).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });

  test('a read started before clear cannot restore the old value', async () => {
    stubDatabase([row('a', '甲')]);
    const read = getFromCache('a', 'en', 'zh', 'local');
    const clearing = clearCache({ provider: 'local' });
    expect(await read).toBeNull();
    expect(await clearing).toBe(1);
    expect((await getCacheStats()).memoryCacheEntries).toBe(0);
  });

  test('expired translations are not returned while waiting for maintenance', async () => {
    const expired = row('a', '甲', 91 * 86400_000);
    stubDatabase([expired]);
    await loadCacheFromDB();
    expect(await getFromCache('a', 'en', 'zh', 'local')).toBeNull();
    expect((await getCacheStats()).memoryCacheEntries).toBe(0);
  });

  test('does not truncate the byte count at a long multibyte paragraph', async () => {
    const entry = row('a', '😀中文'.repeat(900));
    stubDatabase([entry]);
    const bytes = new TextEncoder().encode(JSON.stringify(entry)).length;
    expect((await getCacheStats(true)).dbCacheSizeInBytes).toBe(bytes);
    expect(await pruneCache({ maxSizeInBytes: bytes })).toBe(0);
    expect(await pruneCache({ maxSizeInBytes: bytes - 1 })).toBe(1);
  });

  test('a rolled-back prune keeps memory intact and reports no deletions', async () => {
    await storeInCache('a', '甲', 'en', 'zh', 'local');
    const { close } = stubDatabase([row('a', '甲', 5000)], true);
    expect(await pruneCache({ maxAge: 1000 })).toBe(0);
    expect((await getCacheStats()).memoryCacheEntries).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  describe('getCacheKey', () => {
    test('returns correct format provider:sourceLang:targetLang:text', () => {
      const key = getCacheKey('hello', 'en', 'fr', 'google');
      expect(key).toBe('google:en:fr:hello');
    });

    test('preserves special characters in text', () => {
      const key = getCacheKey('foo:bar:baz', 'en', 'de', 'deepl');
      expect(key).toBe('deepl:en:de:foo:bar:baz');
    });

    test('handles empty strings', () => {
      const key = getCacheKey('', '', '', '');
      expect(key).toBe(':::');
    });
  });

  describe('storeInCache / getFromCache (memory path)', () => {
    test('stores and retrieves a translation from memory cache', async () => {
      await storeInCache('hello', 'bonjour', 'en', 'fr', 'google');

      const result = await getFromCache('hello', 'en', 'fr', 'google');
      expect(result).toBe('bonjour');
    });

    test('returns null for cache miss', async () => {
      const result = await getFromCache('missing', 'en', 'fr', 'google');
      expect(result).toBeNull();
    });

    test('returns null for empty text', async () => {
      const result = await getFromCache('', 'en', 'fr', 'google');
      expect(result).toBeNull();
    });

    test('returns null for whitespace-only text', async () => {
      const result = await getFromCache('   ', 'en', 'fr', 'google');
      expect(result).toBeNull();
    });

    test('does not store empty text', async () => {
      await storeInCache('', 'bonjour', 'en', 'fr', 'google');
      const stats = await getCacheStats(false);
      expect(stats.memoryCacheEntries).toBe(0);
    });

    test('does not store empty translation', async () => {
      await storeInCache('hello', '', 'en', 'fr', 'google');
      const stats = await getCacheStats(false);
      expect(stats.memoryCacheEntries).toBe(0);
    });

    test('different providers produce different cache entries', async () => {
      await storeInCache('hello', 'bonjour-google', 'en', 'fr', 'google');
      await storeInCache('hello', 'bonjour-deepl', 'en', 'fr', 'deepl');

      const fromGoogle = await getFromCache('hello', 'en', 'fr', 'google');
      const fromDeepl = await getFromCache('hello', 'en', 'fr', 'deepl');

      expect(fromGoogle).toBe('bonjour-google');
      expect(fromDeepl).toBe('bonjour-deepl');
    });

    test('different language pairs produce different cache entries', async () => {
      await storeInCache('hello', 'bonjour', 'en', 'fr', 'google');
      await storeInCache('hello', 'hallo', 'en', 'de', 'google');

      const fr = await getFromCache('hello', 'en', 'fr', 'google');
      const de = await getFromCache('hello', 'en', 'de', 'google');

      expect(fr).toBe('bonjour');
      expect(de).toBe('hallo');
    });

    test('overwrites existing entry for same key', async () => {
      await storeInCache('hello', 'bonjour', 'en', 'fr', 'google');
      await storeInCache('hello', 'salut', 'en', 'fr', 'google');

      const result = await getFromCache('hello', 'en', 'fr', 'google');
      expect(result).toBe('salut');
    });
  });

  describe('clearCache', () => {
    test('no filter clears all entries', async () => {
      await storeInCache('a', '1', 'en', 'fr', 'google');
      await storeInCache('b', '2', 'en', 'de', 'deepl');

      const deleted = await clearCache();
      expect(deleted).toBe(2);

      const stats = await getCacheStats(false);
      expect(stats.memoryCacheEntries).toBe(0);
    });

    test('provider filter clears only matching provider', async () => {
      await storeInCache('a', '1', 'en', 'fr', 'google');
      await storeInCache('b', '2', 'en', 'fr', 'deepl');
      await storeInCache('c', '3', 'en', 'de', 'google');

      const deleted = await clearCache({ provider: 'google' });
      expect(deleted).toBe(2);

      const result = await getFromCache('b', 'en', 'fr', 'deepl');
      expect(result).toBe('2');

      const resultA = await getFromCache('a', 'en', 'fr', 'google');
      expect(resultA).toBeNull();
    });

    test('maxAge filter clears only old entries', async () => {
      vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() - 100_000);
      await storeInCache('old', 'alt', 'en', 'de', 'google');
      await storeInCache('new', 'neu', 'en', 'de', 'google');

      const deleted = await clearCache({ maxAge: 50_000 });
      expect(deleted).toBe(1);

      const oldResult = await getFromCache('old', 'en', 'de', 'google');
      expect(oldResult).toBeNull();

      const newResult = await getFromCache('new', 'en', 'de', 'google');
      expect(newResult).toBe('neu');
    });

    test('combined provider + maxAge filter', async () => {
      const pastTime = Date.now() - 200_000;
      vi.spyOn(Date, 'now').mockReturnValueOnce(pastTime).mockReturnValueOnce(pastTime);
      await storeInCache('old-g', 'x', 'en', 'fr', 'google');
      await storeInCache('old-d', 'y', 'en', 'fr', 'deepl');
      await storeInCache('new-g', 'z', 'en', 'fr', 'google');

      const deleted = await clearCache({ provider: 'google', maxAge: 100_000 });
      expect(deleted).toBe(1); // only old-g

      const resultOldG = await getFromCache('old-g', 'en', 'fr', 'google');
      expect(resultOldG).toBeNull();

      const resultNewG = await getFromCache('new-g', 'en', 'fr', 'google');
      expect(resultNewG).toBe('z');

      const resultOldD = await getFromCache('old-d', 'en', 'fr', 'deepl');
      expect(resultOldD).toBe('y');
    });
  });

  describe('getCacheStats', () => {
    test('returns zero entries when cache is empty', async () => {
      const stats = await getCacheStats(false);
      expect(stats.memoryCacheEntries).toBe(0);
      expect(stats.memoryCacheSizeInBytes).toBe(0);
    });

    test('returns correct entry count', async () => {
      await storeInCache('a', '1', 'en', 'fr', 'google');
      await storeInCache('b', '2', 'en', 'de', 'deepl');

      const stats = await getCacheStats(false);
      expect(stats.memoryCacheEntries).toBe(2);
      expect(stats.memoryCacheSizeInBytes).toBeGreaterThan(0);
    });

    test('size accounts for key and value lengths', async () => {
      await storeInCache('hi', 'salut', 'en', 'fr', 'p');
      const stats = await getCacheStats(false);

      const expectedKey = 'p:en:fr:hi';
      const expectedValue = 'salut';
      expect(stats.memoryCacheSizeInBytes).toBe(expectedKey.length + expectedValue.length);
    });
  });
});
