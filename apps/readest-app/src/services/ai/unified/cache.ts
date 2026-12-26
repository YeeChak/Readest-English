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
  version: number;
}
const version = 1;
const table = 'responses';
export class UnifiedCache {
  private memory = new Map<string, Entry>();
  private database?: Promise<IDBDatabase | undefined>;
  private hits = 0;
  private misses = 0;
  constructor(
    private capacity = 500,
    private ttlMs = 30 * 86400000,
  ) {}
  private async access<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>,
  ) {
    try {
      if (!globalThis.indexedDB) return;
      this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('readest-ai-unified-cache', 1);
        req.onupgradeneeded = () => req.result.createObjectStore(table);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('Cache blocked'));
      }).catch(() => undefined);
      const db = await this.database;
      if (!db) return;
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(table, mode);
        const request = action(tx.objectStore(table));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } catch {
      return undefined;
    }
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
    if (entry && entry.expires > Date.now() && entry.version === version) {
      this.hits++;
      this.promote(key, entry);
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
    const entry = { value, expires: Date.now() + ttl, version };
    this.promote(key, entry);
    await this.access('readwrite', (s) => s.put(entry, key));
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
