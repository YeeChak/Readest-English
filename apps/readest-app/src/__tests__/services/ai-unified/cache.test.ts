import { afterEach, expect, it, vi } from 'vitest';
import { UnifiedCache } from '@/services/ai/unified/cache';

// Run IndexedDB requests in enqueue order, including those added by success
// callbacks. Idle work runs only when explicitly drained by the test.
function storage(quota = Infinity) {
  type Row = { expires: number; lastUsed?: number; value: string; version: number };
  const rows = new Map<string, Row>();
  const idle: Array<() => Promise<void>> = [];
  const writes = vi.fn((value: Row, key: string) => {
    if (rows.size >= quota && !rows.has(key)) throw new DOMException('full', 'QuotaExceededError');
    rows.set(key, { ...value });
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('requestIdleCallback', (callback: () => Promise<void>) => idle.push(callback));
  vi.stubGlobal('IDBKeyRange', { upperBound: (upper: number) => ({ upper }) });
  const db = {
    transaction() {
      const queue: { onsuccess?: () => void }[] = [];
      function request<T>(result: T) {
        const req = { result, onsuccess: undefined };
        queue.push(req);
        return req;
      }
      const tx = {
        oncomplete: () => {},
        objectStore: () => ({
          count: () => request(rows.size),
          get: (key: string) => request(rows.get(key) && { ...rows.get(key) }),
          put: (value: Row, key: string) => request(writes(value, key)),
          delete: (key: string) => request(rows.delete(key)),
          index: (field: 'expires' | 'lastUsed') => {
            const entries = Array.from(rows).filter(([, row]) => row[field] !== undefined);
            return {
              count: () => request(entries.length),
              getAllKeys: (range: { upper: number } | null, limit: number) =>
                request(
                  entries
                    .filter(([, row]) => !range || row[field]! <= range.upper)
                    .sort((a, b) => a[1][field]! - b[1][field]!)
                    .slice(0, limit)
                    .map(([key]) => key),
                ),
            };
          },
        }),
      };
      queueMicrotask(() => {
        for (const req of queue) req.onsuccess?.();
        tx.oncomplete();
      });
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', {
    open() {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
  return {
    rows,
    writes,
    async drain() {
      while (idle.length) await idle.shift()!();
    },
    async step() {
      await idle.shift()!();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('sweeps unvisited expired rows from an earlier session in bounded idle batches', async () => {
  const { rows, step, drain } = storage();
  const old = new UnifiedCache();
  for (let i = 0; i < 1000; i++) await old.set('old' + i, 'expired');
  await drain();
  vi.setSystemTime(Date.now() + 31 * 86400000);
  const cache = new UnifiedCache();
  await cache.set('fresh', 'new');
  expect(rows.size).toBe(1001);
  await step();
  expect(rows.size).toBe(1001 - 64);
  await drain();
  expect(Array.from(rows.keys())).toEqual(['fresh']);
});

it('respects recent reads across restarts without renewing the original lifetime', async () => {
  const { rows, drain } = storage();
  const cache = new UnifiedCache(1, 100, 2);
  await cache.set('first', 'a');
  vi.setSystemTime(Date.now() + 5);
  await cache.set('second', 'b');
  vi.setSystemTime(Date.now() + 5);
  expect(await new UnifiedCache().get('first')).toBe('a');
  vi.setSystemTime(Date.now() + 5);
  await cache.set('third', 'c');
  await drain();
  expect(Array.from(rows.keys())).toEqual(['first', 'third']);
  vi.setSystemTime(Date.now() + 85);
  expect(await cache.get('first')).toBeUndefined();
});

it('reclaims the oldest entry and retries a quota failure only once', async () => {
  const { rows, writes } = storage(2);
  const cache = new UnifiedCache();
  await cache.set('old', 'a');
  vi.setSystemTime(Date.now() + 10);
  await cache.set('new', 'b');
  await cache.set('latest', 'c');
  expect(Array.from(rows.keys())).toEqual(['new', 'latest']);
  expect(writes).toHaveBeenCalledTimes(4);
});

it('keeps the memory result even if a quota retry also fails', async () => {
  const { writes } = storage(0);
  const cache = new UnifiedCache();
  await cache.set('key', 'a');
  expect(await cache.get('key')).toBe('a');
  expect(writes).toHaveBeenCalledTimes(2);
});
