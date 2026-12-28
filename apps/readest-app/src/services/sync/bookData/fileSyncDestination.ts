import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';
import { ancestorsOf, buildBookKindDirPath } from '@/services/sync/file/layout';
import type { BookDataDestination } from './types';

export const createFileSyncDestination = (
  id: FileSyncBackendKind,
  provider: FileSyncProvider,
  isCurrent: () => boolean = () => true,
): BookDataDestination => {
  const dirOf = (bookHash: string, kind: string) =>
    buildBookKindDirPath(provider.rootPath, bookHash, kind);
  const prepared = new Set<string>();
  const checkWrite = () => {
    if (!isCurrent()) throw new DOMException('Book data connection changed', 'AbortError');
  };

  return {
    id,
    isCurrent,
    async list(bookHash, kind) {
      if (!isCurrent()) return null;
      try {
        const dir = dirOf(bookHash, kind);
        const entries = await provider.list(dir);
        if (!isCurrent()) return null;
        // The folder exists: writing into it needs no preparing.
        prepared.add(dir);
        return new Set(entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name));
      } catch (err) {
        if (!isCurrent()) return null;
        // A missing folder means nothing synced yet. Any other error throws, so
        // push skips this destination instead of uploading everything again.
        if (err instanceof FileSyncError && err.code === 'NOT_FOUND') return new Set();
        throw err;
      }
    },
    async read(bookHash, kind, name) {
      try {
        if (!isCurrent()) return null;
        const body = await provider.readBinary(`${dirOf(bookHash, kind)}/${name}`);
        return isCurrent() ? body : null;
      } catch {
        return null;
      }
    },
    async write(bookHash, kind, name, body, contentType) {
      checkWrite();
      const dir = dirOf(bookHash, kind);
      if (!prepared.has(dir)) {
        await provider.ensureDir([...ancestorsOf(dir), dir]);
        checkWrite();
        prepared.add(dir);
      }
      const path = `${dir}/${name}`;
      if (!('localPath' in body)) {
        await provider.writeBinary(path, body, contentType);
      } else if (!(await provider.uploadStream?.(path, body.localPath))) {
        // Every backend streams on the app, the only place a file comes as a path.
        throw new FileSyncError('Streaming upload failed', 'NETWORK');
      }
    },
  };
};
