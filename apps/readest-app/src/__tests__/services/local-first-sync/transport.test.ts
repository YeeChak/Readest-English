import { test, expect, vi, afterEach } from 'vitest';
import { createS3Provider } from '@/services/sync/providers/s3/S3Provider';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import { SyncConflictError } from '@/services/sync/file/provider';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test.each(['s3', 'webdav'])('%s sends validators and maps 412', async (kind) => {
  const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (headers.get('If-Match') === '"old"')
      return new Response(null, { status: 412, headers: { etag: '"new"' } });
    return new Response(null, { status: 201, headers: { etag: '"created"' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const provider =
    kind === 's3'
      ? createS3Provider(
          {
            endpoint: 'https://storage.example.com',
            region: 'auto',
            bucket: 'readest',
            accessKeyId: 'test',
            secretAccessKey: 'test',
          },
          fetchMock,
        )
      : createWebDAVProvider({
          enabled: true,
          serverUrl: 'https://example.com',
          username: 'test',
          password: 'test',
          rootPath: '/',
        });
  await expect(provider.put?.('/x', '{}', { ifMatch: 'old' })).rejects.toBeInstanceOf(
    SyncConflictError,
  );
  await expect(provider.put?.('/x', '{}', { ifNoneMatch: '*' })).resolves.toMatchObject({
    etag: '"created"',
  });
  expect(new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers).get('If-None-Match')).toBe('*');
});
test('local-first build enables local integrations', async () => {
  vi.stubEnv('NEXT_PUBLIC_LOCAL_FIRST_EDITION', 'true');
  const access = await import('@/utils/access');
  expect(access.isCloudSyncAllowed('free', false)).toBe(true);
  expect(access.isCustomTranslatorAllowed(null)).toBe(true);
});
