import { CachingProvider, type TTSCacheEntry } from '@/services/tts/providers/cache';
import { it, expect, vi, beforeEach } from 'vitest';
import type { CustomTTSService } from '@/types/customTTS';
import { OpenAICompatibleSpeechProvider } from '@/services/tts/providers/openaiCompatible';
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => fetchMock }));
const base: CustomTTSService = {
  id: 'svc',
  name: 'test',
  baseUrl: 'https://proxy.example/path/v1',
  model: 'm',
  addedAt: 0,
  updatedAt: 0,
  headers: { 'X-Proxy': 'ok', 'content-type': 'wrong' },
};
const req = { text: 'a & <b>', voice: 'svc:42', lang: 'en-US', pitch: 1 };
function provider(patch: Partial<CustomTTSService>) {
  return new OpenAICompatibleSpeechProvider(() => [{ ...base, ...patch }]);
}
async function speak(patch: Partial<CustomTTSService>) {
  await provider(patch).synthesize(req, new AbortController().signal);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(init.headers['X-Proxy']).toBe('ok');
  expect(init.headers['content-type']).toBeUndefined();
  return { url, ...init };
}
beforeEach(() => fetchMock.mockReset().mockImplementation(async () => new Response('audio')));
it('keeps a live cache reader when a shared preload is cancelled', async () => {
  const cached = new CachingProvider(provider({}), {
    get: async () => null,
    put: async () => {},
  });
  const preload = new AbortController();
  const first = cached.synthesize(req, preload.signal);
  const playback = cached.synthesize(req, new AbortController().signal);
  preload.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await expect(playback).resolves.toMatchObject({ boundaries: [] });
  expect(fetchMock).toHaveBeenCalledOnce();
});
it('stops delivery and further lookups when a seek cancels a cache read', async () => {
  const controller = new AbortController();
  const onDelivered = vi.fn();
  const get = vi.fn(async () => ({ audio: new ArrayBuffer(2), boundaries: [] }));
  const cached = new CachingProvider(provider({}), { get, put: async () => {} });
  cached.prefetch!([req, { ...req, text: 'second' }], 'listen', controller.signal, { onDelivered });
  controller.abort();
  await Promise.resolve();
  expect(onDelivered).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledOnce();
});
it('keeps reflected API keys and custom headers out of synthesis errors', async () => {
  fetchMock.mockResolvedValueOnce(new Response('bad secret-key or secret-header', { status: 401 }));
  const p = provider({ apiKey: 'secret-key', headers: { 'X-Proxy': 'secret-header' } });
  const failure = p.synthesize(req, new AbortController().signal);
  await expect(failure).rejects.toThrow('401');
  await expect(failure).rejects.not.toThrow('secret');
});
it.each(['openai', 'kokoro'] as const)('uses %s with opus and no key', async (protocol) => {
  const { url, body, headers } = await speak({
    protocol,
    responseFormat: 'opus',
    baseUrl: 'https://api.elevenlabs.io/v1',
  });
  expect(url).toBe('https://api.elevenlabs.io/v1/audio/speech');
  expect(JSON.parse(body).response_format).toBe('opus');
  expect(headers.Authorization).toBeUndefined();
});
it('escapes Azure SSML and sends native authentication', async () => {
  const { url, body, headers } = await speak({
    protocol: 'azure',
    baseUrl: '',
    region: 'eastasia',
    apiKey: 'key',
    defaultPitch: 1.2,
  });
  expect(url).toBe('https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1');
  expect(headers['Ocp-Apim-Subscription-Key']).toBe('key');
  expect(body).toContain('a &amp; &lt;b&gt;');
  expect(body).toContain('pitch="+20%"');
});
it('keeps proxy prefixes for ElevenLabs', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ audio_base64: 'YQ==' }));
  expect((await speak({ protocol: 'elevenlabs' })).url).toBe(
    'https://proxy.example/path/v1/text-to-speech/42/with-timestamps',
  );
});
it('posts to local Piper', async () => {
  const { url, body } = await speak({
    protocol: 'piper',
    baseUrl: 'http://127.0.0.1:5000',
    localOnly: true,
    defaultRate: 2,
  });
  expect(url).toBe('http://127.0.0.1:5000');
  expect(JSON.parse(body)).toEqual({ speaker: 42, text: req.text, length_scale: 0.5 });
});
it('blocks remote hosts for local-only voices', async () => {
  await expect(
    provider({ localOnly: true }).synthesize(req, new AbortController().signal),
  ).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
});
it('reuses a prefetched buffer without detaching the original', async () => {
  const p = provider({});
  const signal = new AbortController().signal;
  p.prefetch([req], 'listen', signal);
  const a = await p.synthesize({ ...req }, signal);
  const b = await p.synthesize({ ...req }, signal);
  expect(a.audio).not.toBe(b.audio);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('deduplicates live and prefetched synthesis and reopens the durable cache', async () => {
  const entries = new Map<string, TTSCacheEntry>();
  const store = {
    get: async (key: string) => entries.get(key) ?? null,
    put: async (key: string, entry: TTSCacheEntry) => {
      entries.set(key, entry);
    },
  };
  const signal = new AbortController().signal;
  const cached = new CachingProvider(provider({ protocol: 'openai' }), store);
  cached.prefetch!([{ ...req }, { ...req, text: 'next' }], 'listen', signal);
  await cached.synthesize({ ...req }, signal);
  await vi.waitFor(() => expect(entries.size).toBe(2));
  const reloaded = new CachingProvider(provider({ protocol: 'openai' }), store);
  await reloaded.synthesize({ ...req, text: 'next' }, signal);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
it('loads Azure ShortName and forwards proxy headers for discovery', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json([{ ShortName: 'zh-CN-XiaoxiaoNeural', Locale: 'zh-CN' }]),
  );
  const voices = await provider({
    protocol: 'azure',
    baseUrl: 'https://proxy.example/custom',
  }).getAllVoices();
  expect(voices[0]).toMatchObject({ id: 'svc:zh-CN-XiaoxiaoNeural', lang: 'zh-CN' });
  expect(fetchMock.mock.calls[0]![0]).toBe(
    'https://proxy.example/custom/cognitiveservices/voices/list',
  );
  expect(fetchMock.mock.calls[0]![1].headers['X-Proxy']).toBe('ok');
});
it('falls back to Piper speaker zero when discovery is unavailable', async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const voices = await provider({
    protocol: 'piper',
    baseUrl: 'http://localhost:5000',
  }).getAllVoices();
  expect(voices[0]?.id).toBe('svc:0');
  expect(fetchMock.mock.calls[0]![0]).toBe('http://localhost:5000/voices');
});
it('preserves proxy paths on the Fish timestamps route', async () => {
  fetchMock.mockResolvedValueOnce(new Response('data: {"audio_base64":"YQ=="}\n'));
  const { url } = await speak({ protocol: 'fish' });
  expect(url).toBe('https://proxy.example/path/v1/tts/stream/with-timestamp');
});
