import { afterEach, expect, it, vi } from 'vitest';
import { renderNovelPage } from '@/services/novel/renderNovelPage';

afterEach(() => vi.unstubAllGlobals());

it('uses HTTP for a public chapter and propagates cancellation', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('chapter'));
  vi.stubGlobal('fetch', fetch);
  const url = 'https://example.org/1';
  await expect(renderNovelPage(url)).resolves.toEqual({ html: 'chapter', finalUrl: url });
  await expect(renderNovelPage(url, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  'http://127.0.0.1/chapter',
  'http://localhost./chapter',
  'http://[::ffff:7f00:1]/chapter',
  'http://[::127.0.0.1]/chapter',
  'http://[fec0::1]/chapter',
  'http://[ff02::1]/chapter',
])('rejects private chapter URLs: %s', async (url) => {
  await expect(renderNovelPage(url)).rejects.toThrow('private');
});
