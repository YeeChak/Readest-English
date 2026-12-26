import type { SyncEntityKind } from './entities';
export interface DirtyMutation {
  entityKind: SyncEntityKind;
  entityKey: string;
  payloadHash: string;
}
export interface OutboxItem extends DirtyMutation {
  id: string;
  enqueuedAt: number;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
}
const memory = new Map<string, Map<string, OutboxItem>>();
const delays = [5000, 15000, 45000, 120000, 300000, 900000];
const keyOf = (item: DirtyMutation) => JSON.stringify([item.entityKind, item.entityKey]);
function open(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('pending');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export class SyncOutbox {
  private db?: Promise<IDBDatabase>;
  private flushing?: Promise<void>;
  constructor(
    private readonly name = 'readest-sync-outbox',
    private readonly onCount?: (count: number) => void,
  ) {}
  // Read and acknowledge in one transaction. An edit during upload gets a fresh id.
  private async transact(change?: (items: Map<string, OutboxItem>) => void) {
    if (typeof indexedDB === 'undefined') {
      const items = memory.get(this.name) ?? new Map<string, OutboxItem>();
      memory.set(this.name, items);
      change?.(items);
      return Array.from(items.values(), (item) => ({ ...item }));
    }
    const db = await (this.db ??= open(this.name));
    return new Promise<OutboxItem[]>((resolve, reject) => {
      const tx = db.transaction('pending', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('pending');
      const request = store.getAll();
      let result: OutboxItem[] = [];
      request.onsuccess = () => {
        const items = new Map<string, OutboxItem>(
          request.result.map((item) => [keyOf(item), item]),
        );
        if (change) {
          const before = new Map(items);
          change(items);
          for (const key of before.keys()) if (!items.has(key)) store.delete(key);
          for (const [key, value] of items) if (before.get(key) !== value) store.put(value, key);
        }
        result = [...items.values()];
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  }
  async enqueue(input: DirtyMutation, now = Date.now()) {
    const item: OutboxItem = {
      ...input,
      id: crypto.randomUUID(),
      enqueuedAt: now,
      attempts: 0,
      nextRetryAt: now,
    };
    const items = await this.transact((map) => map.set(keyOf(item), item));
    this.onCount?.(items.length);
    return item;
  }
  async peekReady(now = Date.now()) {
    return (await this.transact())
      .filter((item) => item.nextRetryAt <= now)
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  }
  async markDone(id: string) {
    const items = await this.transact((map) => {
      for (const [key, item] of map) if (item.id === id) map.delete(key);
    });
    this.onCount?.(items.length);
  }
  async markFailed(id: string, error: unknown, now = Date.now()) {
    await this.transact((map) => {
      for (const [key, item] of map)
        if (item.id === id)
          map.set(key, {
            ...item,
            attempts: item.attempts + 1,
            lastError: error instanceof Error ? error.message : String(error),
            nextRetryAt: now + (delays[item.attempts] ?? 900000),
          });
    });
  }
  async getStats(now = Date.now()) {
    const items = await this.transact();
    return {
      pending: items.length,
      ready: items.filter((i) => i.nextRetryAt <= now).length,
      failed: items.filter((i) => i.attempts > 0).length,
    };
  }
  flush(handler: (item: OutboxItem) => Promise<void>) {
    return (this.flushing ??= this.drain(handler).finally(() => {
      this.flushing = undefined;
    }));
  }
  private async drain(handler: (item: OutboxItem) => Promise<void>) {
    for (const item of await this.peekReady()) {
      try {
        await handler(item);
      } catch (error) {
        await this.markFailed(item.id, error);
        continue;
      }
      await this.markDone(item.id);
    }
  }
}
