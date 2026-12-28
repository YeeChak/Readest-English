// @vitest-environment happy-dom
import { describe, expect, test, vi } from 'vitest';

import type { Book, BookConfig } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import {
  FileSyncError,
  type FileSyncProvider,
  SyncConflictError,
} from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import {
  buildRemotePayload,
  type RemoteBookConfig,
  type RemoteLibraryIndex,
} from '@/services/sync/file/wire';

/**
 * Coverage for the engine paths the behavior-preservation gate
 * (engine-metadata-sync) does not execute: streaming upload + HEAD
 * short-circuit, remote-only discovery -> metadata-only shelf addition,
 * explicit streaming download, and the receive (pull-only) strategy. These
 * carry the OOM-avoidance and idempotency value of the original WebDAV sync.
 */

const makeBook = (hash: string, overrides: Partial<Book> = {}): Book => ({
  hash,
  format: 'EPUB',
  title: `Book ${hash}`,
  sourceTitle: `Book ${hash}`,
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

type Captured = { writes: { path: string; body: string }[] };

const fakeProvider = (
  opts: Partial<FileSyncProvider> & { captured?: Captured } = {},
): FileSyncProvider => ({
  rootPath: '/',
  readText: opts.readText ?? (async () => null),
  readBinary: opts.readBinary ?? (async () => new ArrayBuffer(8)),
  head: opts.head ?? (async () => null),
  list: opts.list ?? (async () => []),
  writeText:
    opts.writeText ??
    (async (path: string, body: string) => {
      opts.captured?.writes.push({ path, body });
    }),
  writeBinary: opts.writeBinary ?? (async () => {}),
  ensureDir: opts.ensureDir ?? (async () => {}),
  deleteDir: opts.deleteDir ?? (async () => {}),
  uploadStream: opts.uploadStream,
  downloadStream: opts.downloadStream,
});

const fakeStore = (opts: Partial<LocalStore> = {}): LocalStore => ({
  loadConfig: opts.loadConfig ?? (async () => null),
  saveBookConfig: opts.saveBookConfig ?? (async () => {}),
  loadBookFile: opts.loadBookFile ?? (async () => null),
  resolveLocalBookPath: opts.resolveLocalBookPath ?? (async () => null),
  saveBookFile: opts.saveBookFile ?? (async () => {}),
  prepareLocalBookPath: opts.prepareLocalBookPath ?? (async () => '/local/dst'),
  loadBookCover: opts.loadBookCover ?? (async () => null),
  saveBookCover: opts.saveBookCover ?? (async () => {}),
  addBookToLibrary: opts.addBookToLibrary ?? (async () => {}),
  updateBookMetadata: opts.updateBookMetadata ?? (async () => {}),
  deleteBookLocally: opts.deleteBookLocally ?? (async () => {}),
  markBooksUploaded: opts.markBooksUploaded ?? (async () => {}),
});

describe('per-backend reading data', () => {
  const book = makeBook('a', { progress: [21, 90] });
  const local: BookConfig = {
    updatedAt: 100,
    progress: [21, 90],
    location: 'local-position',
    xpointer: 'local-pointer',
    booknotes: [
      {
        id: 'mine',
        type: 'annotation',
        cfi: 'my-cfi',
        note: 'private',
        updatedAt: 10,
        createdAt: 5,
      },
    ],
  };
  const peer = buildRemotePayload(
    book,
    {
      updatedAt: 20,
      location: 'peer-position',
      progress: [2, 90],
      booknotes: [{ ...local.booknotes![0]!, id: 'peer', note: 'peer', deletedAt: 30 }],
    },
    'peer',
  );

  test.each([
    true,
    false,
  ])('a fresh remote only receives enabled fields (conditional writes %s)', async (cas) => {
    const writes: RemoteBookConfig[] = [];
    const provider = fakeProvider({
      writeText: async (_, body) => {
        writes.push(JSON.parse(body));
      },
    });
    if (cas)
      provider.put = async (_, body) => {
        writes.push(JSON.parse(String(body)));
        return { size: 1 };
      };
    await new FileSyncEngine(provider, fakeStore(), { syncProgress: false }).pushBookConfig(
      book,
      local,
      'd',
    );
    await new FileSyncEngine(provider, fakeStore(), { syncNotes: false }).pushBookConfig(
      book,
      local,
      'd',
    );
    expect(writes.map(({ config, booknotes }) => ({ config, booknotes }))).toEqual([
      { config: { updatedAt: 0 }, booknotes: local.booknotes },
      { config: buildRemotePayload(book, local, 'd').config, booknotes: [] },
    ]);
  });

  test.each([
    true,
    false,
  ])('send-only publishes local progress and respects the notes switch with conditional writes (notes %s)', async (syncNotes) => {
    const sent: RemoteBookConfig[] = [];
    const newer = { ...peer, config: { ...peer.config, updatedAt: 300 } };
    const provider = fakeProvider({
      head: async () => ({ etag: 'live' }),
      readText: async (path) =>
        path.endsWith('library.json') ? JSON.stringify(makeIndex([book])) : JSON.stringify(newer),
    });
    provider.put = async (_, body, options) => {
      expect(options?.ifMatch).toBe('live');
      sent.push(JSON.parse(String(body)));
      return { etag: 'saved' };
    };
    const saveBookConfig = vi.fn();
    const engine = new FileSyncEngine(
      provider,
      fakeStore({ loadConfig: async () => local, saveBookConfig }),
      { syncNotes },
    );
    const result = await engine.syncLibrary([book], {
      strategy: 'send',
      deviceId: 'd',
      syncBooks: false,
      fullSync: true,
    });
    expect(result.failures).toBe(0);
    expect(saveBookConfig).not.toHaveBeenCalled();
    expect(sent[0]?.config.location).toBe(local.location);
    expect(sent[0]?.booknotes).toEqual(syncNotes ? local.booknotes : peer.booknotes);
  });

  test('a notes-only pull and push keep independent reading positions and clocks', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({ readText: async () => JSON.stringify(peer), captured });
    const engine = new FileSyncEngine(provider, fakeStore(), { syncProgress: false });
    const pull = await engine.pullBookConfig(book, { ...local, updatedAt: 1 });
    expect(pull.mergedConfig).toMatchObject({
      location: local.location,
      progress: local.progress,
      updatedAt: 1,
    });
    expect(pull.mergedNotes).toHaveLength(2);
    await engine.pushBookConfig(book, local, 'd');
    const sent = JSON.parse(captured.writes[0]!.body);
    expect(sent.config).toEqual(peer.config);
    expect(sent.booknotes).toHaveLength(2);
  });

  test('unknown reader state cannot overwrite an unreadable peer and re-merges after recovery', async () => {
    const captured: Captured = { writes: [] };
    const readText = vi
      .fn()
      .mockResolvedValueOnce('invalid')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(JSON.stringify(peer));
    const engine = new FileSyncEngine(fakeProvider({ captured, readText }), fakeStore());
    await expect(engine.readBookConfig(book)).rejects.toThrow('Invalid remote book config');
    await expect(
      engine.pushBookConfig(book, local, 'd', { mergeBeforeWrite: true }),
    ).rejects.toThrow('offline');
    expect(captured.writes).toEqual([]);
    await engine.pushBookConfig(book, local, 'd', { mergeBeforeWrite: true });
    const sent: RemoteBookConfig = JSON.parse(captured.writes[0]!.body);
    expect(sent.booknotes).toEqual([...local.booknotes!, ...peer.booknotes]);
  });

  test('progress only leaves both note sets intact and re-reads them on conflict', async () => {
    const provider = fakeProvider({
      readText: vi
        .fn()
        .mockResolvedValueOnce(JSON.stringify(peer))
        .mockResolvedValueOnce(JSON.stringify(peer))
        .mockResolvedValueOnce(JSON.stringify({ ...peer, booknotes: [] }))
        .mockResolvedValue(null),
    });
    const sent: RemoteBookConfig[] = [];
    provider.put = async (path, body) => {
      sent.push(JSON.parse(String(body)));
      if (sent.length < 3) throw new SyncConflictError(path, '*');
      return { size: 1 };
    };
    const engine = new FileSyncEngine(provider, fakeStore(), { syncNotes: false });
    expect((await engine.pullBookConfig(book, local)).mergedConfig?.booknotes).toBe(
      local.booknotes,
    );
    await engine.pushBookConfig(book, local, 'd');
    expect(sent.map((row) => row.booknotes)).toEqual([peer.booknotes, [], []]);
    expect(sent.every((row) => row.config.location === local.location)).toBe(true);
  });

  test('legacy writes preserve a changed remote on parent retry and reject invalid remote data', async () => {
    const readText = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify(peer))
      .mockResolvedValueOnce(
        JSON.stringify({ ...peer, config: { updatedAt: 31, location: 'moved' } }),
      )
      .mockResolvedValueOnce(JSON.stringify({ ...peer, bookHash: 'other' }))
      .mockResolvedValueOnce(JSON.stringify({ ...peer, booknotes: 'corrupt' }));
    const writeText = vi.fn().mockRejectedValueOnce(new FileSyncError('parent', 'UNKNOWN', 409));
    const engine = new FileSyncEngine(fakeProvider({ readText, writeText }), fakeStore(), {
      syncProgress: false,
    });
    await engine.pushBookConfig(book, local, 'd');
    expect(JSON.parse(writeText.mock.calls[1]![1]).config).toEqual({
      updatedAt: 31,
      location: 'moved',
    });
    await expect(engine.pushBookConfig(book, local, 'd')).rejects.toThrow();
    await expect(engine.pushBookConfig(book, local, 'd')).rejects.toThrow();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  test('with both groups disabled the library still syncs covers, titles and files without config I/O', async () => {
    const captured: Captured = { writes: [] };
    const remote = makeBook('a', { title: 'peer title', progress: [2, 90], updatedAt: 30 });
    const readText = vi.fn(async (path: string) =>
      path.endsWith('library.json')
        ? JSON.stringify({ schemaVersion: 1, books: [remote], updatedAt: 30 })
        : null,
    );
    const provider = fakeProvider({ readText, captured });
    const loadConfig = vi.fn(async () => local);
    const updateBookMetadata = vi.fn();
    const store = fakeStore({
      loadConfig,
      updateBookMetadata,
      loadBookCover: async () => ({ bytes: new ArrayBuffer(8), size: 8 }),
      loadBookFile: async () => ({ bytes: new ArrayBuffer(12), size: 12 }),
    });
    const engine = new FileSyncEngine(provider, store, { syncNotes: false, syncProgress: false });
    const res = await engine.syncLibrary([book, makeBook('new', { progress: [45, 80] })], {
      deviceId: 'd',
      fullSync: true,
      syncBooks: true,
    });
    expect(res).toMatchObject({
      configsUploaded: 0,
      configsDownloaded: 0,
      failures: 0,
      coversUploaded: 2,
      filesUploaded: 2,
    });
    expect(loadConfig).not.toHaveBeenCalled();
    expect(readText.mock.calls.every(([path]) => path.endsWith('library.json'))).toBe(true);
    expect(updateBookMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'peer title', progress: book.progress }),
    );
    expect(captured.writes).toHaveLength(1);
    const index: RemoteLibraryIndex = JSON.parse(captured.writes[0]!.body);
    expect(index.books.map((b) => b.progress)).toEqual([remote.progress, undefined]);
  });
});

describe('FileSyncEngine.pushBookFile — streaming upload', () => {
  test('retries a rejected stream and preserves its final diagnostic', async () => {
    const failure = new FileSyncError('Server storage full', 'UNKNOWN', 507);
    const uploadStream = vi.fn().mockRejectedValue(failure);
    const engine = new FileSyncEngine(
      fakeProvider({ uploadStream }),
      fakeStore({
        resolveLocalBookPath: async () => ({ path: '/local/book.pdf', size: 100 }),
      }),
    );
    await expect(engine.pushBookFile(makeBook('h1'))).rejects.toBe(failure);
    expect(uploadStream).toHaveBeenCalledTimes(2);
  });

  test('streams via provider.uploadStream when remote is missing', async () => {
    const uploadStream = vi.fn(async () => true);
    const provider = fakeProvider({ head: async () => null, uploadStream });
    const store = fakeStore({
      resolveLocalBookPath: async () => ({ path: '/local/x.epub', size: 100 }),
    });

    const res = await new FileSyncEngine(provider, store).pushBookFile(makeBook('h1'));

    expect(res).toEqual({ uploaded: true });
    expect(uploadStream).toHaveBeenCalledTimes(1);
    expect(uploadStream).toHaveBeenCalledWith(
      expect.stringContaining('/Readest/books/h1/'),
      '/local/x.epub',
    );
  });

  test('HEAD size match short-circuits without uploading', async () => {
    const uploadStream = vi.fn(async () => true);
    const provider = fakeProvider({ head: async () => ({ size: 100 }), uploadStream });
    const store = fakeStore({
      resolveLocalBookPath: async () => ({ path: '/local/x.epub', size: 100 }),
    });

    const res = await new FileSyncEngine(provider, store).pushBookFile(makeBook('h1'));

    expect(res).toEqual({ uploaded: false, reason: 'remote-matches' });
    expect(uploadStream).not.toHaveBeenCalled();
  });

  test('retries the stream once before failing', async () => {
    const uploadStream = vi
      .fn<(remotePath: string, localPath: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const provider = fakeProvider({ head: async () => null, uploadStream });
    const store = fakeStore({
      resolveLocalBookPath: async () => ({ path: '/local/x.epub', size: 100 }),
    });

    const res = await new FileSyncEngine(provider, store).pushBookFile(makeBook('h1'));

    expect(res).toEqual({ uploaded: true });
    expect(uploadStream).toHaveBeenCalledTimes(2);
  });
});

// pushBookFile is called both from syncLibrary's guarded push loop AND
// directly by the explicit per-book Upload action (runFileBookUpload), which
// bypasses needsFilePush entirely. It needs its own OPDSAUDIO guard so a direct
// call can never probe the synthetic opdsaudio:// path, regardless of caller.
describe('FileSyncEngine.pushBookFile — OPDSAUDIO books never push a file (direct call)', () => {
  test('short-circuits before touching the store or the provider', async () => {
    const uploadStream = vi.fn(async () => true);
    const head = vi.fn(async () => null);
    const provider = fakeProvider({ head, uploadStream });
    // Even if the store layer claimed a local source existed (e.g. a bug, or
    // a stale row), the OPDSAUDIO guard must win — it is checked before any store
    // call is made.
    const resolveLocalBookPath = vi.fn(async () => ({ path: '/local/x.abs', size: 100 }));
    const loadBookFile = vi.fn(async () => ({ bytes: new ArrayBuffer(10), size: 10 }));
    const store = fakeStore({ resolveLocalBookPath, loadBookFile });

    const res = await new FileSyncEngine(provider, store).pushBookFile(
      makeBook('h1', { format: 'OPDSAUDIO', filePath: 'opdsaudio://server-1/item-abc' }),
    );

    expect(res).toEqual({ uploaded: false, reason: 'no-source' });
    expect(resolveLocalBookPath).not.toHaveBeenCalled();
    expect(loadBookFile).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
  });
});

describe('FileSyncEngine.syncLibrary — remote discovery + cloud shelf (#5009)', () => {
  test('adds a remote-only book as metadata without downloading its file', async () => {
    const downloadStream = vi.fn(async () => true);
    const readBinary = vi.fn(async (path: string) =>
      path.endsWith('/cover.png') ? new ArrayBuffer(3) : null,
    );
    const remoteConfig: RemoteBookConfig = {
      schemaVersion: 1,
      bookHash: 'h2',
      config: { progress: [2, 10], updatedAt: 20 },
      booknotes: [],
      writerDeviceId: 'peer',
      writerVersion: 'readest-webdav-1',
      updatedAt: 20,
    };
    const provider = fakeProvider({
      readText: async (path: string) =>
        path.endsWith('/config.json') ? JSON.stringify(remoteConfig) : null,
      readBinary,
      list: async (path: string) =>
        path.endsWith('/books')
          ? [{ name: 'h2', path: '/Readest/books/h2', isDirectory: true }]
          : [
              {
                name: 'Remote.epub',
                path: '/Readest/books/h2/Remote.epub',
                isDirectory: false,
                size: 50,
              },
            ],
      downloadStream,
    });
    const addBookToLibrary = vi.fn<(book: Book) => Promise<void>>(async () => {});
    const prepareLocalBookPath = vi.fn(async () => '/local/h2/Remote.epub');
    const saveBookCover = vi.fn(async () => {});
    const saveBookConfig = vi.fn(async () => {});
    const store = fakeStore({
      addBookToLibrary,
      prepareLocalBookPath,
      saveBookCover,
      saveBookConfig,
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary([], {
      strategy: 'silent',
      syncBooks: false,
      deviceId: 'd',
    });

    expect(downloadStream).not.toHaveBeenCalled();
    expect(prepareLocalBookPath).not.toHaveBeenCalled();
    expect(readBinary).toHaveBeenCalledTimes(1);
    expect(readBinary).toHaveBeenCalledWith('/Readest/books/h2/cover.png');
    expect(saveBookCover).toHaveBeenCalledTimes(1);
    expect(saveBookConfig).toHaveBeenCalledWith(
      expect.objectContaining({ hash: 'h2' }),
      expect.objectContaining({ progress: [2, 10] }),
    );
    expect(addBookToLibrary).toHaveBeenCalledTimes(1);
    expect(addBookToLibrary.mock.calls[0]![0]).toMatchObject({
      hash: 'h2',
      downloadedAt: null,
    });
    expect(addBookToLibrary.mock.calls[0]![0].uploadedAt).toEqual(expect.any(Number));
    expect(addBookToLibrary.mock.calls[0]![0].coverDownloadedAt).toEqual(expect.any(Number));
    expect(res.configsDownloaded).toBe(1);
    expect(res.booksAdded).toBe(1);
  });

  test('still adds the cloud-shelf row when optional cover and config pulls fail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = fakeProvider({
      readText: async (path: string) => {
        if (path.endsWith('/config.json')) throw new Error('config unavailable');
        return null;
      },
      readBinary: async () => {
        throw new Error('cover unavailable');
      },
      list: async (path: string) =>
        path.endsWith('/books')
          ? [{ name: 'h2', path: '/Readest/books/h2', isDirectory: true }]
          : [
              {
                name: 'Remote.epub',
                path: '/Readest/books/h2/Remote.epub',
                isDirectory: false,
                size: 50,
              },
            ],
    });
    const addBookToLibrary = vi.fn<(book: Book) => Promise<void>>(async () => {});

    const res = await new FileSyncEngine(provider, fakeStore({ addBookToLibrary })).syncLibrary(
      [],
      {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd',
      },
    );

    expect(addBookToLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ hash: 'h2', uploadedAt: expect.any(Number), downloadedAt: null }),
    );
    expect(res.booksAdded).toBe(1);
    expect(res.failures).toBe(0);
    expect(warn).toHaveBeenCalledWith('file sync: cover download failed', 'h2', expect.any(Error));
    expect(warn).toHaveBeenCalledWith('file sync: config download failed', 'h2', expect.any(Error));
    warn.mockRestore();
  });
});

// The explicit per-book Download action (Book Details / bookshelf cloud
// button) routed to a third-party provider: fetch the binary from the hash
// dir (filename resolved by listing — titles go stale), plus cover + config
// best-effort.
describe('FileSyncEngine.downloadBookFile', () => {
  const hashDirListing = (withFile: boolean) => async (p: string) => {
    if (!p.endsWith('/books/h1')) return [];
    const entries = [
      { name: 'config.json', path: '/Readest/books/h1/config.json', isDirectory: false, size: 1 },
      { name: 'cover.png', path: '/Readest/books/h1/cover.png', isDirectory: false, size: 2 },
    ];
    if (withFile)
      entries.push({
        name: 'B.epub',
        path: '/Readest/books/h1/B.epub',
        isDirectory: false,
        size: 9,
      });
    return entries;
  };

  test('downloads the book file into the local store', async () => {
    const saveBookFile = vi.fn(async () => {});
    const provider = fakeProvider({
      list: hashDirListing(true),
      readBinary: async () => new ArrayBuffer(9),
    });
    const store = fakeStore({ saveBookFile });

    const ok = await new FileSyncEngine(provider, store).downloadBookFile(makeBook('h1'));

    expect(ok).toBe(true);
    expect(saveBookFile).toHaveBeenCalledTimes(1);
  });

  test('returns false when the remote holds no book file', async () => {
    const saveBookFile = vi.fn(async () => {});
    const provider = fakeProvider({ list: hashDirListing(false) });
    const store = fakeStore({ saveBookFile });

    const ok = await new FileSyncEngine(provider, store).downloadBookFile(makeBook('h1'));

    expect(ok).toBe(false);
    expect(saveBookFile).not.toHaveBeenCalled();
  });

  test('prefers the streaming downloader when available', async () => {
    const downloadStream = vi.fn(async () => true);
    const prepareLocalBookPath = vi.fn(async () => '/local/h1/B.epub');
    const provider = fakeProvider({ list: hashDirListing(true), downloadStream });
    const store = fakeStore({ prepareLocalBookPath });

    const ok = await new FileSyncEngine(provider, store).downloadBookFile(makeBook('h1'));

    expect(ok).toBe(true);
    expect(downloadStream).toHaveBeenCalledWith(
      '/Readest/books/h1/B.epub',
      '/local/h1/B.epub',
      undefined,
    );
  });

  test('forwards an onProgress handler to the streaming downloader', async () => {
    const onProgress = vi.fn();
    const downloadStream = vi.fn(async () => true);
    const prepareLocalBookPath = vi.fn(async () => '/local/h1/B.epub');
    const provider = fakeProvider({ list: hashDirListing(true), downloadStream });
    const store = fakeStore({ prepareLocalBookPath });

    const ok = await new FileSyncEngine(provider, store).downloadBookFile(
      makeBook('h1'),
      onProgress,
    );

    expect(ok).toBe(true);
    expect(downloadStream).toHaveBeenCalledWith(
      '/Readest/books/h1/B.epub',
      '/local/h1/B.epub',
      onProgress,
    );
  });
});

describe('FileSyncEngine.syncLibrary — receive strategy is pull-only', () => {
  test('never writes (no config push, no index re-push) under receive', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({ captured });
    const store = fakeStore({ loadConfig: async () => ({ updatedAt: 1, booknotes: [] }) });

    const res = await new FileSyncEngine(provider, store).syncLibrary([makeBook('h1')], {
      strategy: 'receive',
      syncBooks: true,
      deviceId: 'd',
    });

    expect(captured.writes).toHaveLength(0);
    expect(res.configsUploaded).toBe(0);
    expect(res.filesUploaded).toBe(0);
  });
});

const makeIndex = (books: Book[], uploadedHashes?: string[]): RemoteLibraryIndex => ({
  schemaVersion: 1,
  updatedAt: 1,
  books,
  ...(uploadedHashes ? { uploadedHashes } : {}),
});

const makeEnvelope = (over: Partial<RemoteBookConfig> = {}): RemoteBookConfig => ({
  schemaVersion: 1,
  bookHash: 'h1',
  config: { updatedAt: 100 },
  booknotes: [],
  writerDeviceId: 'peer',
  writerVersion: 'readest-webdav-1',
  updatedAt: 100,
  ...over,
});

const configWrites = (captured: Captured) =>
  captured.writes.filter((w) => w.path.endsWith('config.json'));

describe('full library config reconciliation', () => {
  const full = { syncBooks: false, fullSync: true, deviceId: 'local' };
  const book = makeBook('h1');
  const remote = makeEnvelope({ config: { updatedAt: 50, location: 'peer' } });
  const local = { updatedAt: 1, location: 'here' };

  test.each([
    'receive',
    'silent',
  ] as const)('restores an absent config without publishing an empty replacement (%s)', async (strategy) => {
    const captured: Captured = { writes: [] };
    const saveBookConfig = vi.fn();
    const readText = vi.fn(async (path: string) =>
      path.endsWith('library.json') ? JSON.stringify(makeIndex([book])) : JSON.stringify(remote),
    );
    const engine = new FileSyncEngine(
      fakeProvider({ readText, captured }),
      fakeStore({ saveBookConfig }),
    );
    const result = await engine.syncLibrary([book], { ...full, strategy });
    expect(saveBookConfig).toHaveBeenCalledWith(
      expect.objectContaining({ hash: 'h1' }),
      expect.objectContaining({ location: 'peer' }),
    );
    expect(result).toMatchObject({
      configsUploaded: 0,
      configsDownloaded: 1,
      failures: 0,
      booksSynced: 1,
    });
    expect(configWrites(captured)).toEqual([]);
    expect(readText.mock.calls.filter(([p]) => p.endsWith('/config.json'))).toHaveLength(1);
  });

  test('receive repairs tied rows and directory-only peers once, skipping local-only and deleted rows', async () => {
    const captured: Captured = { writes: [] };
    const deleted = makeBook('deleted', { deletedAt: 15 });
    const index = makeIndex([book, deleted]);
    const saveBookConfig = vi.fn();
    const readText = vi.fn(async (path: string) =>
      path.endsWith('library.json')
        ? JSON.stringify(index)
        : JSON.stringify({ ...remote, bookHash: path.split('/').at(-2) }),
    );
    const provider = fakeProvider({
      readText,
      captured,
      list: async () => [{ name: 'legacy', isDirectory: true, path: '/Readest/books/legacy' }],
    });
    const engine = new FileSyncEngine(
      provider,
      fakeStore({ loadConfig: async () => local, saveBookConfig }),
    );
    const onProgress = vi.fn();
    const result = await engine.syncLibrary(
      [book, makeBook('legacy'), makeBook('local'), deleted],
      { ...full, strategy: 'receive', syncBooks: true, onProgress },
    );
    expect(result).toMatchObject({ configsDownloaded: 2, configsUploaded: 0, failures: 0 });
    expect(saveBookConfig.mock.calls.map(([b]) => b.hash).sort()).toEqual(['h1', 'legacy']);
    expect(onProgress.mock.calls.map(([info]) => info.action)).toEqual([
      'downloading',
      'downloading',
    ]);
    expect(captured.writes).toEqual([]);
  });

  test.each([
    'failed',
    'malformed',
    'wrong book',
  ])('never publishes over a %s remote config read', async (fault) => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      captured,
      readText: async (path) => {
        if (path.endsWith('library.json')) return JSON.stringify(makeIndex([book]));
        if (fault === 'failed') throw new FileSyncError('offline', 'NETWORK', 503);
        return fault === 'malformed'
          ? 'not-json'
          : JSON.stringify({ ...remote, bookHash: 'other' });
      },
    });
    const engine = new FileSyncEngine(provider, fakeStore({ loadConfig: async () => local }));
    const result = await engine.syncLibrary([{ ...book, updatedAt: 30 }], {
      ...full,
      fullSync: false,
    });
    expect(result.failures).toBe(1);
    expect(configWrites(captured)).toEqual([]);
    const index = JSON.parse(captured.writes.find((w) => w.path.endsWith('library.json'))!.body);
    expect(index.books[0].updatedAt).toBe(book.updatedAt);
  });

  test.each([
    { strategy: 'receive', fullSync: false, fault: 'read' },
    { strategy: 'receive', fullSync: true, fault: 'save' },
    { strategy: 'silent', fullSync: false, fault: 'save' },
    { strategy: 'silent', fullSync: true, fault: 'read' },
  ] as const)('retries a failed $fault on the next incremental run ($strategy, full=$fullSync)', async ({
    strategy,
    fullSync,
    fault,
  }) => {
    const peer = { ...book, updatedAt: 20, title: 'Peer' };
    let row = book;
    let index = makeIndex([peer]);
    const readConfig = vi.fn(async () => JSON.stringify(remote));
    const saveBookConfig = vi.fn(async (_book: Book, _config: BookConfig) => {});
    if (fault === 'read') readConfig.mockRejectedValueOnce(new Error('offline'));
    else saveBookConfig.mockRejectedValueOnce(new Error('out of space'));
    const store = fakeStore({
      loadConfig: async () => local,
      saveBookConfig,
      updateBookMetadata: async (merged) => {
        row = merged;
      },
    });
    const provider = fakeProvider({
      readText: async (path) =>
        path.endsWith('library.json') ? JSON.stringify(index) : readConfig(),
      writeText: async (path, body) => {
        if (path.endsWith('library.json')) index = JSON.parse(body);
      },
    });
    const run = (fullSync = false) =>
      new FileSyncEngine(provider, store).syncLibrary([row], { ...full, fullSync, strategy });
    const first = await run(fullSync);
    expect(first).toMatchObject({
      failures: 1,
      metadataUpdated: 0,
      failedBooks: [{ hash: book.hash }],
    });
    expect(row.updatedAt).toBe(book.updatedAt);
    expect(index.books[0]?.updatedAt).toBe(peer.updatedAt);
    expect(await run()).toMatchObject({ failures: 0, configsDownloaded: 1, metadataUpdated: 1 });
    expect(row.title).toBe('Peer');
    expect(saveBookConfig.mock.calls.at(-1)?.[1].location).toBe('peer');
    await run();
    expect(readConfig).toHaveBeenCalledTimes(2);
  });

  test('simultaneous local progress and remote title changes share the config read', async () => {
    const peer = { ...book, title: 'Peer', metadataUpdatedAt: 20 };
    const readText = vi.fn(async (path: string) =>
      path.endsWith('library.json') ? JSON.stringify(makeIndex([peer])) : JSON.stringify(remote),
    );
    const store = fakeStore({
      loadConfig: async () => local,
      updateBookMetadata: vi.fn(),
      saveBookConfig: vi.fn(),
    });
    const result = await new FileSyncEngine(fakeProvider({ readText }), store).syncLibrary(
      [{ ...book, updatedAt: 10 }],
      { ...full, fullSync: false },
    );
    expect(result).toMatchObject({
      metadataUpdated: 1,
      configsUploaded: 1,
      configsDownloaded: 1,
      failures: 0,
    });
    expect(readText.mock.calls.filter(([path]) => path.endsWith('config.json'))).toHaveLength(1);
    expect(store.saveBookConfig).toHaveBeenCalledOnce();
    expect(store.updateBookMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Peer', updatedAt: 10 }),
    );
  });

  test('uses one config read per conditional attempt and retains the winner locally after a race', async () => {
    let attempt = 0;
    const readText = vi.fn(async (path: string) =>
      path.endsWith('library.json')
        ? JSON.stringify(makeIndex([book]))
        : JSON.stringify(
            attempt === 0
              ? remote
              : { ...remote, config: { ...remote.config, updatedAt: 90, location: 'last' } },
          ),
    );
    const provider = fakeProvider({ readText, head: async () => ({ etag: String(attempt) }) });
    provider.put = async (path, body, opts) => {
      expect(opts?.ifMatch).toBe(String(attempt));
      if (++attempt === 1) throw new SyncConflictError(path, '0', '1');
      expect(JSON.parse(String(body)).config.location).toBe('last');
      return { etag: '2' };
    };
    const saveBookConfig = vi.fn();
    const engine = new FileSyncEngine(
      provider,
      fakeStore({ loadConfig: async () => local, saveBookConfig }),
    );
    const result = await engine.syncLibrary([book], full);
    expect(readText.mock.calls.filter(([path]) => path.endsWith('config.json'))).toHaveLength(2);
    expect(saveBookConfig.mock.calls.at(-1)?.[1].location).toBe('last');
    expect(result).toMatchObject({ configsDownloaded: 1, configsUploaded: 1, failures: 0 });
  });
});

describe('FileSyncEngine.syncLibrary — incremental diff (default)', () => {
  test('skips a book whose updatedAt matches the remote index', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      captured,
    });
    const store = fakeStore({ loadConfig: async () => ({ updatedAt: 1, booknotes: [] }) });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd',
      },
    );

    expect(configWrites(captured)).toHaveLength(0);
    expect(res.configsUploaded).toBe(0);
    expect(res.booksSynced).toBe(0);
    // Nothing changed, so the byte-identical index is NOT re-pushed — a
    // restamped copy would only churn the remote and defeat every other
    // device's change detection.
    expect(captured.writes.some((w) => w.path.endsWith('library.json'))).toBe(false);
  });

  test('pushes a book that is newer locally than the index', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      captured,
    });
    const store = fakeStore({ loadConfig: async () => ({ updatedAt: 1, booknotes: [] }) });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 200 })],
      {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd',
      },
    );

    expect(res.configsUploaded).toBe(1);
    expect(res.booksSynced).toBe(1);
    expect(configWrites(captured)).toHaveLength(1);
  });

  test('pulls config + metadata for a book newer in the index', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) => {
        if (p.endsWith('library.json'))
          return JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 200, title: 'Remote' })]));
        if (p.endsWith('config.json'))
          return JSON.stringify(makeEnvelope({ config: { updatedAt: 200, progress: [9, 10] } }));
        return null;
      },
      captured,
    });
    const saveBookConfig = vi.fn(async () => {});
    const updateBookMetadata = vi.fn(async () => {});
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      saveBookConfig,
      updateBookMetadata,
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd',
      },
    );

    expect(res.metadataUpdated).toBe(1);
    expect(res.configsDownloaded).toBe(1);
    expect(res.booksSynced).toBe(1);
    expect(saveBookConfig).toHaveBeenCalledTimes(1);
    // Remote is newer, so the book is NOT in the push set — no config.json PUT.
    expect(configWrites(captured)).toHaveLength(0);
  });

  // #4856: enabling "Upload Book Files" AFTER the first (config-only) sync must
  // upload the file even though the book's config is already in sync with the
  // index (its updatedAt is unchanged, so the incremental cursor would skip it).
  test('uploads the file when syncBooks is enabled after a config-only first sync', async () => {
    const captured: Captured = { writes: [] };
    const binaryWrites: string[] = [];
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      head: async () => null, // no book file on the remote yet
      writeBinary: async (path: string) => {
        binaryWrites.push(path);
      },
      captured,
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile: async () => ({ bytes: new ArrayBuffer(10), size: 10 }),
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      {
        strategy: 'silent',
        syncBooks: true,
        deviceId: 'd',
      },
    );

    expect(res.filesUploaded).toBe(1);
    expect(binaryWrites.some((p) => p.includes('/Readest/books/h1/'))).toBe(true);
    // The config is already in sync, so it must NOT be re-pushed.
    expect(configWrites(captured)).toHaveLength(0);
    // The upload is recorded so the next incremental sync skips the probe.
    const idx = JSON.parse(
      captured.writes.find((w) => w.path.endsWith('library.json'))!.body,
    ) as RemoteLibraryIndex;
    expect(idx.uploadedHashes).toContain('h1');
  });

  test('skips the file when the remote already has a same-size copy (syncBooks on)', async () => {
    const captured: Captured = { writes: [] };
    const binaryWrites: string[] = [];
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      head: async () => ({ size: 10 }), // remote already has the file, same size
      writeBinary: async (path: string) => {
        binaryWrites.push(path);
      },
      captured,
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile: async () => ({ bytes: new ArrayBuffer(10), size: 10 }),
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      {
        strategy: 'silent',
        syncBooks: true,
        deviceId: 'd',
      },
    );

    expect(res.filesUploaded).toBe(0);
    expect(res.filesAlreadyInSync).toBe(1);
    expect(binaryWrites).toHaveLength(0);
    expect(configWrites(captured)).toHaveLength(0);
    // The freshly-verified file is now recorded so the next sync skips it.
    const idx = JSON.parse(
      captured.writes.find((w) => w.path.endsWith('library.json'))!.body,
    ) as RemoteLibraryIndex;
    expect(idx.uploadedHashes).toContain('h1');
  });

  // A device that holds no local copy of a book (e.g. web with a cloud-only
  // library) can never upload it, so the remote probe buys nothing — and at
  // library scale it is a full per-book request storm on every sync. The
  // no-source verdict must be reached from local state alone, with zero
  // remote traffic; the device that does hold the bytes uploads and records.
  test('spends no remote request on a no-source book', async () => {
    const captured: Captured = { writes: [] };
    const head = vi.fn(async () => ({ size: 10 }));
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      head,
      captured,
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile: async () => null, // no local copy on this device
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      { strategy: 'silent', syncBooks: true, deviceId: 'd' },
    );

    expect(head).not.toHaveBeenCalledWith(expect.stringContaining('/books/'));
    expect(res.filesUploaded).toBe(0);
    // Nothing recorded and nothing changed: the index is not re-pushed.
    expect(captured.writes.some((w) => w.path.endsWith('library.json'))).toBe(false);
  });

  test('leaves a no-source book unrecorded when the remote lacks it too', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      head: async () => null, // not on the remote either
      captured,
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile: async () => null, // no local copy on this device
    });

    await new FileSyncEngine(provider, store).syncLibrary([makeBook('h1', { updatedAt: 100 })], {
      strategy: 'silent',
      syncBooks: true,
      deviceId: 'd',
    });

    // A device that does have the file must still be able to upload and
    // record it later: nothing was recorded (no index write at all).
    expect(captured.writes.some((w) => w.path.endsWith('library.json'))).toBe(false);
  });

  // #4856 perf: once a file is recorded in the index, an incremental sync must
  // NOT HEAD-probe it again — the steady state stays O(changed), not O(library).
  test('does not probe an already-recorded file (stays O(changed))', async () => {
    const captured: Captured = { writes: [] };
    const head = vi.fn(async () => null);
    const loadBookFile = vi.fn(async () => ({ bytes: new ArrayBuffer(10), size: 10 }));
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })], ['h1']))
          : null,
      head,
      captured,
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile,
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      { strategy: 'silent', syncBooks: true, deviceId: 'd' },
    );

    // No file work at all: no HEAD probe on the book, no bytes read, no upload.
    expect(head).not.toHaveBeenCalledWith(expect.stringContaining('/books/'));
    expect(loadBookFile).not.toHaveBeenCalled();
    expect(res.filesUploaded).toBe(0);
    expect(res.filesAlreadyInSync).toBe(0);
    expect(res.booksSynced).toBe(0);
    // Nothing changed, so the index (and its record) is left untouched.
    expect(captured.writes.some((w) => w.path.endsWith('library.json'))).toBe(false);
  });

  test('fullSync re-probes a recorded file (drift escape hatch)', async () => {
    const head = vi.fn(async () => ({ size: 10 }));
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })], ['h1']))
          : null,
      head,
      captured: { writes: [] },
    });
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile: async () => ({ bytes: new ArrayBuffer(10), size: 10 }),
    });

    await new FileSyncEngine(provider, store).syncLibrary([makeBook('h1', { updatedAt: 100 })], {
      strategy: 'silent',
      syncBooks: true,
      deviceId: 'd',
      fullSync: true,
    });

    // Full Sync bypasses the record and re-verifies the file.
    expect(head).toHaveBeenCalled();
  });

  test('fullSync re-pushes an in-sync book', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      captured,
    });
    const store = fakeStore({ loadConfig: async () => ({ updatedAt: 1, booknotes: [] }) });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd',
        fullSync: true,
      },
    );

    expect(res.configsUploaded).toBe(1);
    expect(configWrites(captured)).toHaveLength(1);
  });
});

describe('FileSyncEngine.syncLibrary — bounded concurrency', () => {
  const runWithConcurrency = async (concurrency: number | undefined, bookCount: number) => {
    let inFlight = 0;
    let maxInFlight = 0;
    const loadConfig = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { updatedAt: 1, booknotes: [] };
    };
    const books = Array.from({ length: bookCount }, (_, i) =>
      makeBook(`h${i}`, { updatedAt: 100 }),
    );
    // No remote index -> every book is local-only -> all pushed.
    const provider = fakeProvider({ captured: { writes: [] } });
    const store = fakeStore({ loadConfig });
    const res = await new FileSyncEngine(provider, store).syncLibrary(books, {
      strategy: 'silent',
      syncBooks: false,
      deviceId: 'd',
      concurrency,
    });
    return { res, maxInFlight };
  };

  test('caps in-flight work at the configured concurrency', async () => {
    const { res, maxInFlight } = await runWithConcurrency(3, 8);
    expect(res.configsUploaded).toBe(8);
    expect(res.booksSynced).toBe(8);
    expect(maxInFlight).toBe(3);
  });

  test('defaults to 4 when concurrency is omitted', async () => {
    const { res, maxInFlight } = await runWithConcurrency(undefined, 8);
    expect(res.configsUploaded).toBe(8);
    expect(maxInFlight).toBe(4);
  });

  test('concurrency 1 runs strictly sequentially', async () => {
    const { res, maxInFlight } = await runWithConcurrency(1, 4);
    expect(res.configsUploaded).toBe(4);
    expect(maxInFlight).toBe(1);
  });
});

// The idle-run request budget: a sync where nothing changed on either side
// must cost ONE metadata stat — no index download, no discovery listing, no
// index re-push. The remote etag (Drive md5 / WebDAV ETag) is the change
// signal: every peer mutation rewrites library.json, so an unchanged etag
// means no remote-side news. The cache is keyed on the (memoised) provider,
// so it survives across engine builds within a session.
describe('FileSyncEngine.syncLibrary — remote change detection', () => {
  const opts = { strategy: 'silent', syncBooks: false, deviceId: 'd' } as const;
  const indexWrites = (captured: Captured) =>
    captured.writes.filter((w) => w.path.endsWith('library.json'));

  const makeChangeProbeHarness = (etagOf: () => string) => {
    const captured: Captured = { writes: [] };
    const readText = vi.fn(async (p: string) =>
      p.endsWith('library.json')
        ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
        : null,
    );
    const head = vi.fn(async (p: string) =>
      p.endsWith('library.json') ? { etag: etagOf() } : null,
    );
    const list = vi.fn(async () => []);
    const provider = fakeProvider({ readText, head, list, captured });
    const store = fakeStore({ loadConfig: async () => ({ updatedAt: 1, booknotes: [] }) });
    return { captured, readText, head, list, provider, store };
  };

  test('an unchanged remote index short-circuits: no pull, no discovery, no push', async () => {
    const h = makeChangeProbeHarness(() => 'E1');
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      opts,
    );
    expect(h.readText).toHaveBeenCalledTimes(1); // first run pulls
    expect(h.list).toHaveBeenCalled(); // and discovers

    h.readText.mockClear();
    h.list.mockClear();
    // Fresh engine, same provider — mirrors one engine build per sync run.
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      opts,
    );
    expect(h.readText).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
    expect(indexWrites(h.captured)).toHaveLength(0); // clean on both runs
  });

  test('a local change under an unchanged remote index pushes without re-pulling', async () => {
    const h = makeChangeProbeHarness(() => 'E1');
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      opts,
    );

    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 200 })],
      opts,
    );
    // The index itself was never re-pulled (the push loop's config pull-merge
    // reads config.json, which also goes through readText).
    const libraryReads = h.readText.mock.calls.filter((c) => String(c[0]).endsWith('library.json'));
    expect(libraryReads).toHaveLength(1);
    expect(configWrites(h.captured)).toHaveLength(1);
    expect(indexWrites(h.captured)).toHaveLength(1);
  });

  test('a changed remote etag re-pulls the index', async () => {
    let etag = 'E1';
    const h = makeChangeProbeHarness(() => etag);
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      opts,
    );
    etag = 'E2';
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100 })],
      opts,
    );
    expect(h.readText).toHaveBeenCalledTimes(2);
  });

  test('a local tombstone missing from the remote index still pushes the index', async () => {
    const h = makeChangeProbeHarness(() => 'E1');
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, deletedAt: 150 })],
      opts,
    );
    // No per-book counters fire for a tombstone, but the index MUST publish it.
    const idx = JSON.parse(indexWrites(h.captured)[0]!.body) as RemoteLibraryIndex;
    expect(idx.books.find((b) => b.hash === 'h1')?.deletedAt).toBe(150);
  });
});

// File-less hash dirs (config/cover only — legacy junk or peers that sync
// without "Upload Book Files") used to be re-listed by discovery on every
// run, forever. They are now recorded in the index once inspected and only
// re-checked when the index says their file arrived (uploadedHashes), or on
// a Full Sync.
describe('FileSyncEngine.syncLibrary — empty-dir record', () => {
  const opts = { strategy: 'silent', syncBooks: false, deviceId: 'd' } as const;
  const orphanListing = (withFile: boolean) => async (p: string) => {
    if (p.endsWith('/books')) return [{ name: 'h9', path: '/Readest/books/h9', isDirectory: true }];
    const entries = [
      { name: 'config.json', path: '/Readest/books/h9/config.json', isDirectory: false, size: 1 },
    ];
    if (withFile)
      entries.push({
        name: 'B.epub',
        path: '/Readest/books/h9/B.epub',
        isDirectory: false,
        size: 9,
      });
    return entries;
  };

  test('records an inspected file-less dir in the index', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h9', { updatedAt: 100 })]))
          : null,
      list: orphanListing(false),
      captured,
    });
    const res = await new FileSyncEngine(provider, fakeStore()).syncLibrary([], opts);

    expect(res.booksAdded).toBe(0);
    const idx = JSON.parse(
      captured.writes.find((w) => w.path.endsWith('library.json'))!.body,
    ) as RemoteLibraryIndex;
    expect(idx.emptyDirs).toContain('h9');
  });

  test('skips a recorded file-less dir on the next discovery', async () => {
    const captured: Captured = { writes: [] };
    const list = vi.fn(orphanListing(false));
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify({
              ...makeIndex([makeBook('h9', { updatedAt: 100 })]),
              emptyDirs: ['h9'],
            })
          : null,
      list,
      captured,
    });
    await new FileSyncEngine(provider, fakeStore()).syncLibrary([], opts);

    expect(list).toHaveBeenCalledWith(expect.stringContaining('/books'));
    expect(list).not.toHaveBeenCalledWith('/Readest/books/h9');
    // Nothing changed — the record survives by NOT re-pushing the index.
    expect(captured.writes.some((w) => w.path.endsWith('library.json'))).toBe(false);
  });

  test('re-inspects a recorded dir once the index says its file arrived', async () => {
    const captured: Captured = { writes: [] };
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify({
              ...makeIndex([makeBook('h9', { updatedAt: 100 })], ['h9']),
              emptyDirs: ['h9'],
            })
          : null,
      list: orphanListing(true),
      readBinary: async () => new ArrayBuffer(9),
      captured,
    });
    const addBookToLibrary = vi.fn(async () => {});
    const res = await new FileSyncEngine(provider, fakeStore({ addBookToLibrary })).syncLibrary(
      [],
      opts,
    );

    expect(res.booksAdded).toBe(1);
    const idx = JSON.parse(
      captured.writes.find((w) => w.path.endsWith('library.json'))!.body,
    ) as RemoteLibraryIndex;
    expect(idx.emptyDirs ?? []).not.toContain('h9');
  });
});

// Row-as-truth: the library row is authoritative for local file presence
// (import / download / delete all stamp downloadedAt; merges never let a
// peer clobber it). A book the row marks as absent is skipped without a
// single filesystem or remote probe — incremental sync stays pure metadata
// diffing. Row-vs-filesystem split-brain is healed by Full Sync, which
// bypasses the gate and audits the real filesystem.
describe('FileSyncEngine.syncLibrary — row-as-truth local file gate', () => {
  test('a book whose row marks no local file is never probed at all', async () => {
    const head = vi.fn(async (p: string) => (p.endsWith('library.json') ? { etag: 'E9' } : null));
    const provider = fakeProvider({
      head,
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
          : null,
      captured: { writes: [] },
    });
    const loadBookFile = vi.fn(async () => null);
    const resolveLocalBookPath = vi.fn(async () => null);
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile,
      resolveLocalBookPath,
    });

    // No downloadedAt, no filePath: this device has never had the file.
    await new FileSyncEngine(provider, store).syncLibrary([makeBook('h1', { updatedAt: 100 })], {
      strategy: 'silent',
      syncBooks: true,
      deviceId: 'd',
    });

    expect(loadBookFile).not.toHaveBeenCalled();
    expect(resolveLocalBookPath).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalledWith(expect.stringContaining('/books/'));
  });
});

// The plugin:fs|exists storm (Tauri): every sync run re-walked all books
// whose file is recorded nowhere, paying two local fs probes per book per
// run just to relearn "no local source". The verdict is now memoised per
// provider session, keyed to the book's updatedAt — an unchanged library
// costs zero local and zero remote probes on repeat runs; only a locally
// updated book, Full Sync, or a fresh session re-qualifies a probe.
describe('FileSyncEngine.syncLibrary — no-source probe memo', () => {
  const opts = { strategy: 'silent', syncBooks: true, deviceId: 'd' } as const;

  const makeProbeHarness = () => {
    const head = vi.fn(async (p: string) => (p.endsWith('library.json') ? { etag: 'E1' } : null));
    const readText = vi.fn(async (p: string) =>
      p.endsWith('library.json')
        ? JSON.stringify(makeIndex([makeBook('h1', { updatedAt: 100 })]))
        : null,
    );
    const provider = fakeProvider({ head, readText, captured: { writes: [] } });
    // Drifted row: downloadedAt claims a local file, the filesystem disagrees.
    const loadBookFile = vi.fn(async () => null);
    const resolveLocalBookPath = vi.fn(async () => null);
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile,
      resolveLocalBookPath,
    });
    return { provider, store, head, loadBookFile };
  };

  test('an unchanged no-source book is probed once per provider session', async () => {
    const h = makeProbeHarness();
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      opts,
    );
    expect(h.loadBookFile).toHaveBeenCalledTimes(1); // first run learns the verdict

    // Fresh engine, same (memoised) provider — one engine build per sync run.
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      opts,
    );
    expect(h.loadBookFile).toHaveBeenCalledTimes(1); // no local re-probe
    expect(h.head).not.toHaveBeenCalledWith(expect.stringContaining('/books/')); // no remote probe
  });

  test('a locally updated book is probed again', async () => {
    const h = makeProbeHarness();
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      opts,
    );
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 200, downloadedAt: 1 })],
      opts,
    );
    expect(h.loadBookFile).toHaveBeenCalledTimes(2);
  });

  test('fullSync bypasses the memo', async () => {
    const h = makeProbeHarness();
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      opts,
    );
    await new FileSyncEngine(h.provider, h.store).syncLibrary(
      [makeBook('h1', { updatedAt: 100, downloadedAt: 1 })],
      { ...opts, fullSync: true },
    );
    expect(h.loadBookFile).toHaveBeenCalledTimes(2);
  });
});

// OPDSAUDIO books stream from an Audiobookshelf server and never have a local or
// remote file — `filePath` is a synthetic `opdsaudio://<serverId>/<itemId>` marker,
// not a real path. The engine must never treat it as "this device holds the
// file" (which would schedule a doomed push attempt), in incremental sync OR
// full sync (which otherwise bypasses the local-file gate entirely). Config
// sync is unaffected: an OPDSAUDIO book's title/author/tags still replicate.
describe('FileSyncEngine.syncLibrary — OPDSAUDIO books never push a file', () => {
  test('incremental sync never probes for a file despite a synthetic filePath', async () => {
    const provider = fakeProvider({
      head: async (p: string) => (p.endsWith('library.json') ? { etag: 'E1' } : null),
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { format: 'OPDSAUDIO', updatedAt: 100 })]))
          : null,
      captured: { writes: [] },
    });
    const loadBookFile = vi.fn(async () => null);
    const resolveLocalBookPath = vi.fn(async () => null);
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile,
      resolveLocalBookPath,
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [
        makeBook('h1', {
          format: 'OPDSAUDIO',
          updatedAt: 200,
          filePath: 'opdsaudio://server-1/item-abc',
        }),
      ],
      { strategy: 'silent', syncBooks: true, deviceId: 'd' },
    );

    // Neither book-file loader is ever consulted — pushBookFile never runs
    // for an OPDSAUDIO book, so it never HEAD-probes the (nonexistent) binary either.
    expect(loadBookFile).not.toHaveBeenCalled();
    expect(resolveLocalBookPath).not.toHaveBeenCalled();
    expect(res.filesUploaded).toBe(0);
    // Metadata/config still sync normally for an OPDSAUDIO book.
    expect(res.configsUploaded).toBe(1);
  });

  test('full sync (which bypasses the local-file gate) still skips the file for OPDSAUDIO books', async () => {
    const provider = fakeProvider({
      readText: async (p) =>
        p.endsWith('library.json')
          ? JSON.stringify(makeIndex([makeBook('h1', { format: 'OPDSAUDIO', updatedAt: 100 })]))
          : null,
      captured: { writes: [] },
    });
    const loadBookFile = vi.fn(async () => null);
    const resolveLocalBookPath = vi.fn(async () => null);
    const store = fakeStore({
      loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
      loadBookFile,
      resolveLocalBookPath,
    });

    const res = await new FileSyncEngine(provider, store).syncLibrary(
      [
        makeBook('h1', {
          format: 'OPDSAUDIO',
          updatedAt: 100,
          filePath: 'opdsaudio://server-1/item-abc',
        }),
      ],
      { strategy: 'silent', syncBooks: true, deviceId: 'd', fullSync: true },
    );

    expect(loadBookFile).not.toHaveBeenCalled();
    expect(resolveLocalBookPath).not.toHaveBeenCalled();
    expect(res.filesUploaded).toBe(0);
    expect(res.configsUploaded).toBe(1);
  });
});

// The engine passes the FULL ancestor chain to ensureDir for every book, so a
// stateless provider (OneDrive create-folder, WebDAV MKCOL) re-creates the
// shared parents (/Readest, /Readest/books) on each book — a redundant round
// trip and a 409 "name already exists" flood at library scale. The engine now
// memoises ensured dirs (+ single-flights concurrent creates) for the session.
describe('FileSyncEngine — ensureDir session cache', () => {
  const cfg = { updatedAt: 1, booknotes: [] } as unknown as BookConfig;

  test('creates each shared parent once across books', async () => {
    const ensured: string[] = [];
    const provider = fakeProvider({
      captured: { writes: [] },
      ensureDir: async (paths: string[]) => {
        ensured.push(...paths);
      },
    });
    const engine = new FileSyncEngine(provider, fakeStore());
    await engine.pushBookConfig(makeBook('h1'), cfg, 'd');
    await engine.pushBookConfig(makeBook('h2'), cfg, 'd');

    // The shared parents are created exactly once despite two books...
    expect(ensured.filter((d) => d === '/Readest')).toHaveLength(1);
    expect(ensured.filter((d) => d === '/Readest/books')).toHaveLength(1);
    // ...while each book's own hash dir is still created.
    expect(ensured.filter((d) => d === '/Readest/books/h1')).toHaveLength(1);
    expect(ensured.filter((d) => d === '/Readest/books/h2')).toHaveLength(1);
  });

  test('single-flights concurrent creates of the same shared parent', async () => {
    let inFlightReadest = 0;
    let maxInFlightReadest = 0;
    const provider = fakeProvider({
      captured: { writes: [] },
      ensureDir: async (paths: string[]) => {
        if (paths[0] === '/Readest') {
          inFlightReadest += 1;
          maxInFlightReadest = Math.max(maxInFlightReadest, inFlightReadest);
          await new Promise((r) => setTimeout(r, 5));
          inFlightReadest -= 1;
        }
      },
    });
    const engine = new FileSyncEngine(provider, fakeStore());
    await Promise.all([
      engine.pushBookConfig(makeBook('h1'), cfg, 'd'),
      engine.pushBookConfig(makeBook('h2'), cfg, 'd'),
      engine.pushBookConfig(makeBook('h3'), cfg, 'd'),
    ]);

    // Three book pushes race to ensure /Readest, but the in-flight lock collapses
    // them to a single create.
    expect(maxInFlightReadest).toBe(1);
  });

  describe('pullBookConfig', () => {
    const remote = (config: Partial<BookConfig>, booknotes: BookConfig['booknotes'] = []) => ({
      readText: async () =>
        JSON.stringify({
          schemaVersion: 1,
          bookHash: 'h1',
          metaHash: 'm1',
          updatedAt: 100,
          writerDeviceId: 'other',
          config: { updatedAt: 100, ...config },
          booknotes,
        }),
    });
    const pull = (provider: Partial<FileSyncProvider>, local: BookConfig) =>
      new FileSyncEngine(fakeProvider(provider), fakeStore()).pullBookConfig(makeBook('h1'), local);

    test('says nothing changed when the remote holds what this device has', async () => {
      const note = { id: 'n1', type: 'annotation', cfi: 'c', updatedAt: 5 } as never;
      const local = { updatedAt: 100, location: 'epubcfi(/6/4)', booknotes: [note] } as BookConfig;

      const result = await pull(remote({ location: 'epubcfi(/6/4)' }, [note]), local);

      expect(result).toMatchObject({ applied: true, changed: false });
    });

    test('says something changed when the remote moved the reading position', async () => {
      const local = { updatedAt: 1, location: 'epubcfi(/6/4)', booknotes: [] } as BookConfig;

      const result = await pull(remote({ location: 'epubcfi(/6/8)' }), local);

      expect(result).toMatchObject({ applied: true, changed: true });
    });

    test('says something changed when the remote brought a note', async () => {
      const note = { id: 'n1', type: 'annotation', cfi: 'c', updatedAt: 5 } as never;
      const local = { updatedAt: 100, location: 'epubcfi(/6/4)', booknotes: [] } as BookConfig;

      const result = await pull(remote({ location: 'epubcfi(/6/4)' }, [note]), local);

      expect(result).toMatchObject({ applied: true, changed: true });
    });
  });
});
