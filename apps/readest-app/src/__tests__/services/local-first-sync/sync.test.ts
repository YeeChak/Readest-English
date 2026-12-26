// @vitest-environment node
import { test, expect, vi } from 'vitest';
import { SyncOutbox } from '@/services/sync/file/outbox';
import {
  SyncConflictError,
  type FileSyncProvider,
  type PutOptions,
} from '@/services/sync/file/provider';
import { encryptPayload, decryptPayload, verifyPassphrase } from '@/services/sync/file/crypto';
import { putWithCasRetry } from '@/services/sync/file/engine';
import {
  syncAllLocalFirstEntities,
  syncDictionariesViaFileSync,
} from '@/services/sync/file/entities';
function backend() {
  const files = new Map<string, string>();
  const tags = new Map<string, string>();
  let revision = 0;
  const put = vi.fn(async (path: string, body: string | ArrayBuffer, options?: PutOptions) => {
    if (
      (options?.ifNoneMatch && files.has(path)) ||
      (options?.ifMatch && options.ifMatch !== tags.get(path))
    )
      throw new SyncConflictError(path, options.ifMatch ?? '*', tags.get(path));
    files.set(path, String(body));
    tags.set(path, String(++revision));
    return { etag: String(revision) };
  });
  const provider: FileSyncProvider = {
    rootPath: '/',
    head: vi.fn(async (path: string) => (files.has(path) ? { etag: tags.get(path) } : null)),
    readText: vi.fn(async (path: string) => files.get(path) ?? null),
    put,
    readBinary: vi.fn(),
    writeBinary: vi.fn(),
    writeText: vi.fn(),
    ensureDir: vi.fn(),
    list: vi.fn(),
    deleteDir: vi.fn(),
  };
  return { provider, files, put };
}
test('412 retries preserve concurrent writes and record conflicts', async () => {
  const { provider, put } = backend();
  await put('/x', '{"a":1}');
  const onConflict = vi.fn();
  put.mockImplementationOnce(async (path, body, opts) => {
    await put(path, '{"a":1,"b":2}');
    return put(path, body, opts);
  });
  const result = await putWithCasRetry(
    provider,
    '/x',
    { c: 3 },
    (x, y) => ({ ...x, ...y }),
    JSON.stringify,
    JSON.parse,
    { onConflict },
  );
  expect(result.data).toEqual({ a: 1, b: 2, c: 3 });
  expect(onConflict).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/x', expectedEtag: '1', actualEtag: '2', attempt: 1 }),
  );
  expect(put.mock.calls.at(-1)?.[2]).toEqual({ ifMatch: '2' });
});
test('receive-only merges remote settings without creating files or uploading local edits', async () => {
  const { provider, files, put } = backend();
  const settings = { values: { lang: 'en' }, fieldUpdatedAt: { lang: 1 } };
  await syncAllLocalFirstEntities(provider, { data: { settings } });
  const snapshot = new Map(files);
  put.mockClear();
  vi.mocked(provider.ensureDir).mockClear();
  const result = await syncAllLocalFirstEntities(provider, {
    data: { settings: { values: { font: 22 }, fieldUpdatedAt: { font: 3 } }, vocabulary: {} },
    strategy: 'receive',
  });
  expect(result.settings?.values).toEqual({ lang: 'en', font: 22 });
  expect(put).not.toHaveBeenCalled();
  expect(provider.ensureDir).not.toHaveBeenCalled();
  expect(files).toEqual(snapshot);
});
test('plaintext AI sync excludes credentials on both sides and omits private URLs', async () => {
  const { provider, files, put } = backend();
  const profile = {
    updatedAt: 4,
    apiKey: 'secret',
    customHeaders: { token: 'secret' },
    oauth: { provider: 'openai-chatgpt', accessToken: 'secret', refreshToken: 'secret' },
  };
  const aiConfig = {
    profiles: {
      cloud: { ...profile, baseUrl: 'https://example.org/v1' },
      private: { ...profile, baseUrl: 'https://example.org/?access_token=secret' },
    },
    routes: {},
    prompts: {},
  };
  await put('/Readest/ai-config.json', JSON.stringify({ ...aiConfig, profiles: { old: profile } }));
  const result = await syncAllLocalFirstEntities(provider, { data: { aiConfig } });
  expect([...files.values()].join('')).not.toContain('secret');
  expect(result.aiConfig?.profiles).toEqual({
    cloud: { updatedAt: 4, baseUrl: 'https://example.org/v1' },
    old: { updatedAt: 4 },
  });
});
test('GCM authenticates the payload, passphrase and path', async () => {
  const envelope = await encryptPayload('秘密', 'pass', '/path');
  expect(await decryptPayload(envelope, 'pass', '/path')).toBe('秘密');
  expect(await verifyPassphrase(envelope, 'wrong', '/path')).toBe(false);
  await expect(decryptPayload(envelope, 'pass', '/other')).rejects.toThrow();
  const ciphertext =
    (envelope.ciphertext.startsWith('A') ? 'B' : 'A') + envelope.ciphertext.slice(1);
  await expect(decryptPayload({ ...envelope, ciphertext }, 'pass', '/path')).rejects.toThrow();
});
test('manifest avoids redundant transfers and plaintext migrates to encrypted', async () => {
  const { provider, files, put } = backend();
  const data = {
    aiConfig: {
      profiles: {
        a: { updatedAt: 1, key: 'secret', apiKey: 'secret', customHeaders: { token: 'secret' } },
      },
      routes: {},
      prompts: {},
    },
  };
  await syncAllLocalFirstEntities(provider, { data });
  const ctx = { data, e2eeEnabled: true, passphrase: 'pass' };
  await syncAllLocalFirstEntities(provider, ctx);
  expect(files.get('/Readest/ai-config.json')).not.toContain('secret');
  put.mockClear();
  vi.mocked(provider.readText).mockClear();
  expect(await syncAllLocalFirstEntities(provider, ctx)).toEqual(data);
  expect(put).not.toHaveBeenCalled();
  expect(provider.readText).toHaveBeenCalledTimes(1);
  expect(
    await syncAllLocalFirstEntities(provider, {
      ...ctx,
      data: { aiConfig: { profiles: {}, routes: {}, prompts: {} } },
    }),
  ).toEqual(data);
  expect(put).not.toHaveBeenCalled();
});
test('dictionary binaries require opt-in and a safe size', async () => {
  const { provider } = backend();
  const index = {
    d: { contentId: 'd', updatedAt: 1, name: 'dict', files: [{ filename: 'a', size: 2 ** 31 }] },
  };
  const readDictionary = vi.fn();
  await syncDictionariesViaFileSync(provider, index, { readDictionary });
  await syncDictionariesViaFileSync(provider, index, {
    readDictionary,
    uploadDictionaryFiles: true,
  });
  expect(readDictionary).not.toHaveBeenCalled();
  expect(provider.readBinary).not.toHaveBeenCalled();
});
test('coalescing, reopening, backoff and offline recovery', async () => {
  vi.useFakeTimers();
  try {
    const name = crypto.randomUUID();
    const q = new SyncOutbox(name);
    const edit = { entityKind: 'settings' as const, entityKey: 'a', payloadHash: '1' };
    await q.enqueue(edit);
    await q.enqueue({ ...edit, payloadHash: '2' });
    const reopened = new SyncOutbox(name);
    expect(await reopened.peekReady()).toMatchObject([{ payloadHash: '2' }]);
    for (const delay of [5000, 15000, 45000, 120000, 300000, 900000, 900000]) {
      await reopened.flush(async () => {
        throw new Error('offline');
      });
      expect(await q.peekReady(Date.now() + delay - 1)).toEqual([]);
      vi.advanceTimersByTime(delay);
      expect(await q.peekReady()).toHaveLength(1);
    }
    await reopened.flush(async () => {
      await q.enqueue(edit);
    });
    expect(await q.peekReady()).toHaveLength(1);
    await q.flush(async () => {});
    expect((await q.getStats()).pending).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('bounded conflict retries never fall back to unconditional writes', async () => {
  const { provider, put } = backend();
  put.mockRejectedValue(new SyncConflictError('/x', '*'));
  const onConflict = vi.fn();
  await expect(
    putWithCasRetry(provider, '/x', {}, () => ({}), JSON.stringify, JSON.parse, { onConflict }),
  ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  expect(onConflict).toHaveBeenCalledTimes(4);
  expect(provider.writeText).not.toHaveBeenCalled();
});
test('store acknowledges only durable snapshots and retains newer edits', async () => {
  const { fileSyncOutbox, useFileSyncStore } = await import('@/store/fileSyncStore');
  const edit = { entityKind: 'settings' as const, entityKey: 'a', payloadHash: 'before' };
  await fileSyncOutbox.enqueue(edit);
  const { provider } = backend();
  const read = async () => ({ settings: { values: { a: 1 }, fieldUpdatedAt: { a: 1 } } });
  await useFileSyncStore.getState().flushEntities(provider, {}, read, async () => {
    await fileSyncOutbox.enqueue({ ...edit, payloadHash: 'after' });
  });
  expect(useFileSyncStore.getState().outboxPendingCount).toBe(1);
  expect(useFileSyncStore.getState().entityStatuses.settings.status).toBe('ok');
  await useFileSyncStore.getState().flushEntities(provider, {}, read, async () => {});
  expect(useFileSyncStore.getState().outboxPendingCount).toBe(0);
});

test('a truncated local file cannot replace a healthy remote dictionary index', async () => {
  const { provider, files, put } = backend();
  const index = (size: number) => ({
    d: {
      contentId: 'd',
      name: 'Demo',
      updatedAt: 1,
      files: [{ filename: 'test.mdx', size }],
    },
  });
  await syncDictionariesViaFileSync(provider, index(1024));
  const before = new Map(files);
  const head = provider.head;
  provider.head = async (path) => (path.endsWith('test.mdx') ? { size: 1024 } : head(path));
  put.mockClear();
  // With matching timestamps the shorter file's size sorts later in JSON.
  await expect(
    syncDictionariesViaFileSync(provider, index(4), {
      strategy: 'send',
      uploadDictionaryFiles: true,
      dictionarySize: async () => 4,
    }),
  ).rejects.toThrow('mismatch');
  expect(put).not.toHaveBeenCalled();
  expect(files).toEqual(before);
});

test('uploads a missing dictionary once and checks its size again on a manifest hit', async () => {
  const { provider, put } = backend();
  const dictionaries = {
    d: {
      contentId: 'd',
      name: 'Demo',
      updatedAt: 1,
      files: [{ filename: 'test.mdx', size: 4 }],
    },
  };
  const ctx = {
    uploadDictionaryFiles: true,
    dictionarySize: vi.fn(async () => 4),
    readDictionary: vi.fn(async () => new ArrayBuffer(4)),
  };
  await syncDictionariesViaFileSync(provider, dictionaries, ctx);
  expect(put.mock.calls.filter(([path]) => path.endsWith('test.mdx'))).toHaveLength(1);
  expect(ctx.readDictionary).toHaveBeenCalledTimes(1);
  put.mockClear();
  ctx.dictionarySize.mockResolvedValue(2);
  await expect(syncDictionariesViaFileSync(provider, dictionaries, ctx)).rejects.toThrow(
    'mismatch',
  );
  expect(put).not.toHaveBeenCalled();
  expect(ctx.readDictionary).toHaveBeenCalledTimes(1);
});

test('a matching dictionary is checked by size without reading its binary', async () => {
  const { provider } = backend();
  const dictionaries = {
    d: {
      contentId: 'd',
      updatedAt: 1,
      name: 'Demo',
      files: [{ filename: 'test.mdx', size: 1024 }],
    },
  };
  const readDictionary = vi.fn();
  provider.head = vi.fn(async (p: string) => (p.endsWith('test.mdx') ? { size: 1024 } : null));
  await syncDictionariesViaFileSync(provider, dictionaries, {
    uploadDictionaryFiles: true,
    readDictionary,
    dictionarySize: async () => 1024,
  });
  expect(readDictionary).not.toHaveBeenCalled();
  expect(provider.readBinary).not.toHaveBeenCalled();
});
test.each([
  'send',
  'receive',
] as const)('reports truncated dictionary files on %s', async (strategy) => {
  const { provider } = backend();
  const dictionaries = {
    d: {
      contentId: 'd',
      updatedAt: 1,
      name: 'Demo',
      files: [{ filename: 'test.mdx', size: 1024 }],
    },
  };
  const onStatus = vi.fn();
  provider.head = vi.fn(async (p: string) =>
    p.endsWith('test.mdx') ? { size: strategy === 'send' ? 4 : 1024 } : null,
  );
  await expect(
    syncDictionariesViaFileSync(provider, dictionaries, {
      strategy,
      uploadDictionaryFiles: true,
      onStatus,
      dictionarySize: async () => (strategy === 'receive' ? 4 : 1024),
    }),
  ).rejects.toThrow('mismatch');
  expect(onStatus).toHaveBeenLastCalledWith('dictionaries', 'error');
});
