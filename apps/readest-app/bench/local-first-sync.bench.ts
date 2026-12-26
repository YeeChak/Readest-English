import assert from 'node:assert/strict';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { VocabularyMap } from '@/services/sync/file/entities';
import { measure, suite } from './run-edition-benchmarks.mjs';

export default await suite(
  import.meta.url,
  'local-first-sync',
  'Merge, encryption and incremental sync',
  async () => {
    const { mergeVocabularyMaps, mergeSettingsEnvelope, syncAllLocalFirstEntities } = await import(
      '@/services/sync/file/entities'
    );
    const { encryptPayload, decryptPayload } = await import('@/services/sync/file/crypto');
    const { SyncOutbox } = await import('@/services/sync/file/outbox');
    function vocab(device: number): VocabularyMap {
      return Object.fromEntries(
        Array.from({ length: 2000 }, (_, i) => {
          const key = 'word' + i,
            id = 'en:' + key;
          return [
            id,
            {
              key,
              id,
              lang: 'en',
              word: key,
              createdAt: 1,
              modifiedAt: device,
              state: 'learning' as const,
              occurrences: [{ sentence: 'Read ' + key, at: device }],
              fsrs: { reps: device, lastReview: device },
            },
          ];
        }),
      );
    }
    function settings(device: number) {
      const fields = Array.from({ length: 200 }, (_, i) => 'setting' + i);
      return {
        values: Object.fromEntries(fields.map((k) => [k, device])),
        fieldUpdatedAt: Object.fromEntries(fields.map((k, i) => [k, i % 2 ? device : 3 - device])),
      };
    }
    const a = vocab(1),
      b = vocab(2),
      x = settings(1),
      y = settings(2);
    const rows = [
      await measure('Merge words', 2000, () => {
        assert.equal(mergeVocabularyMaps(a, b)['en:word0']?.occurrences.length, 2);
      }),
      await measure('Merge fields', 200, () => {
        assert.equal(mergeSettingsEnvelope(x, y).values['setting1'], 2);
      }),
    ];
    for (const size of [10, 100, 500]) {
      const body = 'x'.repeat(size * 1024);
      let envelope = await encryptPayload(body, 'benchmark', '/vocabulary');
      rows.push(
        await measure('Encrypt ' + size + ' KiB', 1, async () => {
          envelope = await encryptPayload(body, 'benchmark', '/vocabulary');
        }),
        await measure('Decrypt ' + size + ' KiB', 1, async () => {
          assert.equal(await decryptPayload(envelope, 'benchmark', '/vocabulary'), body);
        }),
      );
    }
    let pending = 0;
    const outbox = await measure('Outbox edits (memory)', 500, async () => {
      const queue = new SyncOutbox('bench');
      for (let i = 0; i < 500; i++)
        await queue.enqueue({
          entityKind: 'settings',
          entityKey: String(i % 20),
          payloadHash: String(i),
        });
      const ready = await queue.peekReady();
      pending = ready.length;
      assert.equal(pending, 20);
      for (const item of ready) await queue.markDone(item.id);
    });
    const files = new Map<string, { text: string; etag: string }>();
    let puts = 0;
    const unexpected = async () => {
      throw new Error('Unexpected operation during settings sync');
    };
    const provider: FileSyncProvider = {
      readBinary: unexpected,
      list: unexpected,
      writeText: unexpected,
      writeBinary: unexpected,
      deleteDir: unexpected,
      rootPath: '/',
      ensureDir: async () => {},
      head: async (path: string) => files.get(path) ?? null,
      readText: async (path: string) => files.get(path)?.text ?? null,
      put: async (path: string, body: string | ArrayBuffer) => {
        const etag = String(++puts);
        files.set(path, { text: String(body), etag });
        return { etag };
      },
    };
    const ctx = { data: { settings: x } };
    await syncAllLocalFirstEntities(provider, ctx);
    assert(puts > 0);
    puts = 0;
    const clean = await measure('Clean settings sync', 1, async () => {
      const result = await syncAllLocalFirstEntities(provider, ctx);
      assert(result.settings);
      assert.equal(puts, 0);
    });
    return [
      ...rows,
      { ...outbox, details: { pending, writeSavingsPct: 100 * (1 - pending / 500) } },
      { ...clean, details: { puts } },
    ];
  },
);
