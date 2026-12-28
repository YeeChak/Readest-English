// @vitest-environment happy-dom
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const { generateTextMock, getFromCacheMock, storeInCacheMock, isTauriMock, auth, h } = vi.hoisted(
  () => ({
    generateTextMock: vi.fn(),
    getFromCacheMock: vi.fn(),
    storeInCacheMock: vi.fn(),
    isTauriMock: vi.fn(() => false),
    auth: { token: null as string | null },
    h: { appService: {} as unknown, destinations: [] as unknown[] },
  }),
);

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: generateTextMock,
}));
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));
vi.mock('@/services/translators/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/translators/cache')>()),
  getFromCache: getFromCacheMock,
  storeInCache: storeInCacheMock,
}));
vi.mock('@/services/sync/bookData/destinationsFor', () => ({
  getBookDataDestinations: async () => h.destinations,
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: isTauriMock,
}));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: auth.token }) }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: async () => h.appService } }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

import { useTranslator } from '@/hooks/useTranslator';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import { getTranslatorDisplayLabel, getTranslators } from '@/services/translators';
import type { CustomTranslator } from '@/types/translation';
import { cloud, device } from '../services/translators/bookSyncFakes';

const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
const sessionToken = (claims: object) => `${encode({ alg: 'none' })}.${encode(claims)}.sig`;

const llm: CustomTranslator = {
  id: 'llm',
  type: 'openai-compatible',
  name: 'My LLM',
  baseUrl: 'https://llm.example.com/v1',
  model: 'm1',
  addedAt: 1,
  updatedAt: 1,
};
const deepl: CustomTranslator = {
  id: 'dl',
  type: 'deepl',
  name: 'My DeepL',
  apiKey: 'k:fx',
  addedAt: 1,
  updatedAt: 1,
};

afterEach(cleanup);

describe('custom translators in the registry and useTranslator', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    getFromCacheMock.mockReset().mockResolvedValue(null);
    storeInCacheMock.mockReset().mockResolvedValue(undefined);
    isTauriMock.mockReturnValue(false);
    auth.token = sessionToken({ plan: 'plus' });
    useCustomTranslatorStore.setState({ translators: [llm, deepl], prompts: [], loaded: true });
  });

  it('stays idle until enabled and waits for the requested custom translator to load', async () => {
    useCustomTranslatorStore.setState({ loaded: false, translators: [] });
    const state = useCustomTranslatorStore.getState();
    const load = vi.spyOn(state, 'loadCustomTranslators').mockResolvedValue();
    const list = vi.spyOn(state, 'getAvailableTranslators');
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const hook = renderHook(
      (enabled) => useTranslator({ enabled, bookHash: 'idle-book', provider: 'custom:llm' }),
      { initialProps: false },
    );
    try {
      hook.rerender(false);
      expect(load).not.toHaveBeenCalled();
      expect(list).not.toHaveBeenCalled();
      expect(add.mock.calls.filter(([name]) => name === 'visibilitychange')).toHaveLength(0);
      expect(hook.result.current.translators).toEqual([]);
      expect(await hook.result.current.translate(['offline'])).toEqual(['offline']);
      expect(getFromCacheMock).not.toHaveBeenCalled();

      hook.rerender(true);
      expect(load).toHaveBeenCalled();
      expect(hook.result.current.translator).toBeUndefined();
      act(() => useCustomTranslatorStore.setState({ loaded: true, translators: [llm] }));
      expect(hook.result.current.translator?.name).toBe('custom:llm');
      const listener = add.mock.calls.find(([name]) => name === 'visibilitychange');
      expect(listener).toBeDefined();
      hook.rerender(false);
      expect(remove).toHaveBeenCalledWith('visibilitychange', listener![1]);
      expect(hook.result.current.translator).toBeUndefined();
    } finally {
      hook.unmount();
      vi.restoreAllMocks();
    }
  });

  it('does not contact a provider when the reader cancels during a cache lookup', async () => {
    const abort = new AbortController();
    getFromCacheMock.mockImplementationOnce(async () => {
      abort.abort();
      return null;
    });
    const hook = renderHook(() => useTranslator({ provider: 'custom:llm' }));
    try {
      await expect(
        hook.result.current.translate(['Hello'], { signal: abort.signal }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(generateTextMock).not.toHaveBeenCalled();
      expect(storeInCacheMock).not.toHaveBeenCalled();
    } finally {
      hook.unmount();
    }
  });

  it('lists custom translators after the built-ins', () => {
    const names = getTranslators().map((t) => t.name);
    expect(names.slice(-2)).toEqual(['custom:llm', 'custom:dl']);
  });

  it('retains a cache hit even if it is evicted before the rest of the batch finishes', async () => {
    getFromCacheMock.mockResolvedValueOnce('Bonjour').mockResolvedValueOnce('Monde');
    const { result } = renderHook(() =>
      useTranslator({ provider: 'custom:llm', targetLang: 'fr' }),
    );
    const translated = await result.current.translate(['Hello', 'World']);
    expect(translated).toEqual(['Bonjour', 'Monde']);
    expect(getFromCacheMock).toHaveBeenCalledTimes(2);
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it('sends misses in reading order when cache lookups resolve out of order', async () => {
    const first = Promise.withResolvers<string | null>();
    getFromCacheMock.mockImplementation(async (text: string) => {
      if (text === 'first') return first.promise;
      return text === 'second' ? 'cached' : null;
    });
    const { result } = renderHook(() =>
      useTranslator({
        provider: 'custom:llm',
        enablePolishing: false,
        enablePreprocessing: false,
      }),
    );
    const provider = result.current.translators.find((t) => t.name === 'custom:llm')!;
    const send = vi
      .spyOn(provider, 'translate')
      .mockImplementation(async (texts) => texts.map((t) => t.toUpperCase()));
    try {
      await act(async () => {
        const response = result.current.translate(['first', 'second', ' ', 'third']);
        await Promise.resolve();
        first.resolve(null);
        expect(await response).toEqual(['FIRST', 'cached', ' ', 'THIRD']);
      });
      expect(send.mock.calls[0]![0]).toEqual(['first', 'third']);
      expect(getFromCacheMock).toHaveBeenCalledTimes(3);
      expect(storeInCacheMock).toHaveBeenCalledTimes(2);
    } finally {
      send.mockRestore();
    }
  });

  it('greys out the DeepL type on web and enables it in the app', () => {
    const web = getTranslators().find((t) => t.name === 'custom:dl')!;
    expect(web.disabled).toBe(true);
    expect(getTranslatorDisplayLabel(web, (s) => s)).toBe('My DeepL (App only)');
    isTauriMock.mockReturnValue(true);
    useCustomTranslatorStore.setState({ translators: [llm, { ...deepl, updatedAt: 2 }] });
    expect(getTranslators().find((t) => t.name === 'custom:dl')!.disabled).toBe(false);
  });

  it('caches custom translations under a prompt-aware key and forwards the book context', async () => {
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const { result } = renderHook(() =>
      useTranslator({ provider: 'custom:llm', targetLang: 'fr', bookTitle: 'Candide' }),
    );
    await waitFor(() => expect(result.current.translator?.name).toBe('custom:llm'));
    let out: string[] = [];
    await act(async () => {
      out = await result.current.translate(['Hello']);
    });
    expect(out).toEqual(['Bonjour']);
    expect(generateTextMock.mock.calls[0]![0].system).toContain('Candide');
    const cacheKey = storeInCacheMock.mock.calls[0]![4] as string;
    expect(cacheKey).toMatch(/^custom:llm#/);
  });

  it('falls back to a built-in translator when the custom one is missing', async () => {
    const { result } = renderHook(() => useTranslator({ provider: 'custom:gone' }));
    await waitFor(() => expect(result.current.translator).toBeDefined());
    expect(result.current.translator!.name.startsWith('custom:')).toBe(false);
  });

  it('uses the configured translator when signed out', async () => {
    auth.token = null;
    const { result } = renderHook(() => useTranslator({ provider: 'custom:llm' }));
    await waitFor(() => expect(result.current.translator).toBeDefined());
    expect(result.current.translator!.name.startsWith('custom:')).toBe(true);
  });
});

describe('translations of a book synced with Book Data', () => {
  const options = { provider: 'custom:llm', targetLang: 'fr', bookHash: 'book-1' } as const;
  // Each device has its own translation cache.
  const translateOn = async (app: ReturnType<typeof device>) => {
    const cache = new Map<string, string>();
    getFromCacheMock.mockImplementation(async (...key: string[]) => cache.get(key.join()) ?? null);
    storeInCacheMock.mockImplementation(async (text: string, value: string, ...rest: string[]) => {
      cache.set([text, ...rest].join(), value);
    });
    h.appService = app;
    const hook = renderHook(() => useTranslator(options));
    await waitFor(() => expect(hook.result.current.translator?.name).toBe('custom:llm'));
    let out: string[] = [];
    await act(async () => {
      out = await hook.result.current.translate(['Hello']);
    });
    return { hook, out };
  };

  beforeEach(() => {
    generateTextMock.mockReset();
    getFromCacheMock.mockReset().mockResolvedValue(null);
    storeInCacheMock.mockReset().mockResolvedValue(undefined);
    auth.token = sessionToken({ plan: 'plus' });
    useCustomTranslatorStore.setState({ translators: [llm], prompts: [], loaded: true });
  });

  it('carries a translation to another device, which does not ask the translator again', async () => {
    const dest = cloud();
    h.destinations = [dest];
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const first = await translateOn(device());
    expect(first.out).toEqual(['Bonjour']);
    first.hook.unmount();
    await vi.waitFor(() => expect(dest.files.size).toBe(1));

    generateTextMock.mockReset();
    const second = await translateOn(device());
    expect(second.out).toEqual(['Bonjour']);
    expect(generateTextMock).not.toHaveBeenCalled();
    second.hook.unmount();
  });

  it('syncs what was translated when the app goes to the background', async () => {
    const dest = cloud();
    h.destinations = [dest];
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const { hook } = await translateOn(device());
    expect(dest.files.size).toBe(0);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(dest.files.size).toBe(1));
    visibility.mockRestore();
    hook.unmount();
  });

  it('keeps one sync for the book while another view of it stays open', async () => {
    const dest = cloud();
    h.destinations = [dest];
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const { hook: page } = await translateOn(device());
    // The table of contents translates the same book, then its tab closes.
    const toc = renderHook(() => useTranslator(options));
    toc.unmount();
    await act(async () => {
      await page.result.current.translate(['World']);
    });
    page.unmount();
    await vi.waitFor(() => expect(dest.files.size).toBe(1));
    expect(dest.lists).toBe(1);
  });

  it('syncs nothing with Book Data off', async () => {
    h.destinations = [];
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const app = device();
    const { hook, out } = await translateOn(app);
    expect(out).toEqual(['Bonjour']);
    hook.unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.files.size).toBe(0);
  });
});
