import { md5 } from 'js-md5';
import type { AIRequest } from './types';

export function cacheKey(
  request: AIRequest,
  prompt: { system: string; user: string },
  profileId: string,
  model: string,
  options?: unknown,
) {
  const { task, text, surroundingContext, sourceLang, targetLang } = request;
  const normalized = text.replace(/\s+/g, ' ').trim().normalize();
  // The rendered template also contains the selection. Preserve all other prompt formatting.
  const selection = text.trim();
  const canonical = (s: string) =>
    selection === normalized ? s : s.replaceAll(selection, () => normalized);
  return md5(
    JSON.stringify([
      task,
      normalized,
      md5(surroundingContext ?? ''),
      sourceLang,
      targetLang,
      md5(JSON.stringify([canonical(prompt.system), canonical(prompt.user)])),
      profileId,
      model,
      options,
    ]),
  );
}
interface Entry {
  value: string;
  expires: number;
  lastUsed?: number;
  version: number;
}
const version = 1;
const table = 'responses';
const batchSize = 64;
export class UnifiedCache {
  private memory = new Map<string, Entry>();
  private database?: Promise<IDBDatabase | undefined>;
  private hits = 0;
  private misses = 0;
  private cleanupScheduled = false;
  private nextSweep = 0;
  constructor(
    private capacity = 500,
    private ttlMs = 30 * 86400000,
    private persistentCapacity = 5000,
  ) {}
  private async access<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>,
    reportQuota = false,
  ) {
    try {
      if (!globalThis.indexedDB) return;
      this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('readest-ai-unified-cache', 2);
        req.onupgradeneeded = () => {
          const store = req.result.objectStoreNames.contains(table)
            ? req.transaction!.objectStore(table)
            : req.result.createObjectStore(table);
          store.createIndex('expires', 'expires');
          store.createIndex('lastUsed', 'lastUsed');
        };
        req.onsuccess = () => {
          req.result.onversionchange = () => req.result.close();
          resolve(req.result);
        };
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('Cache blocked'));
      }).catch(() => undefined);
      const db = await this.database;
      if (!db) return;
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(table, mode);
        const request = action(tx.objectStore(table));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error ?? request.error);
      });
    } catch (err) {
      if (reportQuota && (err as DOMException | null)?.name === 'QuotaExceededError') throw err;
      return undefined;
    }
  }
  // Indexed, key-only batches keep expired translations off the UI path. Use
  // expiry order for untouched v1 rows until they have access timestamps.
  private async prune(forQuota = false) {
    let removed: IDBValidKey[] = [];
    const size = await this.access('readwrite', (store) => {
      const count = store.count();
      const expiry = store.index('expires');
      const usage = store.index('lastUsed');
      const expired = expiry.getAllKeys(IDBKeyRange.upperBound(Date.now()), batchSize);
      const tracked = usage.count();
      const remove = (keys: IDBValidKey[]) => {
        removed = keys;
        for (const key of keys) store.delete(key);
      };
      tracked.onsuccess = () => {
        if (expired.result.length) return remove(expired.result);
        const excess = count.result - this.persistentCapacity;
        const limit = Math.min(
          batchSize,
          Math.max(excess, forQuota ? Math.ceil(count.result / 20) : 0),
        );
        if (limit < 1) return;
        const oldest = (tracked.result < count.result ? expiry : usage).getAllKeys(null, limit);
        oldest.onsuccess = () => remove(oldest.result);
      };
      return count;
    });
    if (size === undefined) return false;
    for (const key of removed) this.memory.delete(String(key));
    return (
      removed.length > 0 &&
      (removed.length === batchSize || size - removed.length > this.persistentCapacity)
    );
  }
  private scheduleCleanup() {
    if (this.cleanupScheduled || !this.database) return;
    this.cleanupScheduled = true;
    const run = async () => {
      this.cleanupScheduled = false;
      this.nextSweep = Date.now() + 3600000;
      if (await this.prune()) this.scheduleCleanup();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 50);
  }
  private promote(key: string, entry: Entry) {
    this.memory.delete(key);
    this.memory.set(key, entry);
    if (this.memory.size > this.capacity)
      this.memory.delete(this.memory.keys().next().value as string);
  }
  async get(key: string): Promise<string | undefined> {
    const entry: Entry | undefined =
      this.memory.get(key) ?? (await this.access('readonly', (s) => s.get(key)));
    const now = Date.now();
    if (now >= this.nextSweep) this.scheduleCleanup();
    if (entry && entry.expires > now && entry.version === version) {
      this.hits++;
      this.promote(key, entry);
      if (this.database && entry.lastUsed !== now) {
        entry.lastUsed = now;
        // Don't extend TTL or resurrect an entry removed by another window.
        void this.access('readwrite', (store) => {
          const read = store.get(key);
          read.onsuccess = () => {
            const current: Entry | undefined = read.result;
            if (current && current.expires === entry.expires && (current.lastUsed ?? 0) < now)
              store.put({ ...current, lastUsed: now }, key);
          };
          return read;
        });
      }
      return entry.value;
    }
    this.misses++;
    if (entry) {
      this.memory.delete(key);
      await this.access('readwrite', (s) => s.delete(key));
    }
    return undefined;
  }
  async set(key: string, value: string, ttl = this.ttlMs) {
    const lastUsed = Date.now();
    const entry = { value, expires: lastUsed + ttl, lastUsed, version };
    this.promote(key, entry);
    const put = (s: IDBObjectStore) => s.put(entry, key);
    try {
      await this.access('readwrite', put, true);
    } catch {
      // Free one batch on quota pressure, then retry once. L1 still works
      // when persistent storage is unavailable or the response is too large.
      await this.prune(true);
      await this.access('readwrite', put);
    }
    this.scheduleCleanup();
  }
  async clear() {
    this.memory.clear();
    this.hits = this.misses = 0;
    await this.access('readwrite', (s) => s.clear());
  }
  async stats() {
    return {
      hits: this.hits,
      misses: this.misses,
      entries: (await this.access('readonly', (s) => s.count())) ?? this.memory.size,
    };
  }
}
