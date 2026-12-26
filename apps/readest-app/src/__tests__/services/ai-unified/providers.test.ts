import { afterEach, expect, it, vi } from 'vitest';
import {
  type AIProviderProfile,
  completeProvider,
  listProviderModels,
  ProviderError,
  streamProvider,
  streamProviderEvents,
  testConnection,
  useAIUnifiedStore,
} from '@/services/ai/unified';
// Locale loading must not share the provider's mocked fetch or fake timers.
vi.mock('@/i18n/i18n', () => ({ default: { language: 'en' } }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const input = { system: 'rules', user: 'hello' };
const text = '翻译';
const payload = { content: text };
const gem = { candidates: [{ content: { parts: [{ text }] } }] };
const cases = [
  [
    'openai-responses',
    '/v1/responses',
    'authorization',
    'Bearer secret',
    {
      object: 'response',
      output: [
        { type: 'reasoning', summary: [{ text: 'hidden' }] },
        { type: 'message', content: [{ type: 'output_text', text }] },
      ],
    },
    { type: 'response.output_text.delta', delta: text },
  ],
  [
    'openai-compatible',
    '/v1/chat/completions',
    'authorization',
    'Bearer secret',
    { choices: [{ message: payload }] },
    { choices: [{ delta: payload }] },
  ],
  [
    'anthropic',
    '/v1/messages',
    'x-api-key',
    'secret',
    { content: [{ text }] },
    { type: 'content_block_delta', delta: { text } },
  ],
  ['gemini', '/v1beta/models/m:generateContent', 'x-goog-api-key', 'secret', gem, gem],
  ['ollama', '/api/chat', 'authorization', null, { message: payload }, { message: payload }],
] as const;
const profile = (kind: AIProviderProfile['kind']): AIProviderProfile => ({
  kind,
  id: 'id',
  name: 'provider',
  baseUrl: 'https://proxy.test',
  defaultModel: 'm',
  enabled: true,
  updatedAt: 1,
  apiKey: kind === 'ollama' ? '' : 'secret',
  customHeaders: { 'x-extra': 'value' },
  temperature: 0.2,
  topP: 0.7,
  maxTokens: 100,
});
it.each([
  'default',
  'off',
  'minimal',
  'low',
  'medium',
  'high',
] as const)('Responses reasoning %s', async (thinking) => {
  const mock = vi.fn().mockResolvedValue(Response.json({ output_text: 'OK' }));
  vi.stubGlobal('fetch', mock);
  await completeProvider(
    {
      ...profile('openai-responses'),
      baseUrl: 'https://proxy.test/prefix/responses?v=2',
      thinking,
    },
    input,
  );
  const [url, options] = mock.mock.calls[0]!;
  expect(url).toBe('https://proxy.test/prefix/responses?v=2');
  const body = JSON.parse(options.body);
  expect(body).toMatchObject({
    instructions: 'rules',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
    stream: false,
    store: false,
    max_output_tokens: 100,
  });
  if (thinking === 'default' || thinking === 'off') {
    expect(body).toMatchObject({ temperature: 0.2, top_p: 0.7 });
    expect(body.reasoning).toBeUndefined();
  } else {
    expect(body.reasoning).toEqual({ effort: thinking, summary: 'auto' });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('top_p');
  }
});
it.each([
  ['gpt-5', 'minimal'],
  ['gpt-5-mini', 'minimal'],
  ['gpt-5.1', 'none'],
  ['GPT-6', 'none'],
  ['o1', undefined],
  ['o3-mini', undefined],
  ['o4.1', undefined],
  ['custom-codex', undefined],
] as const)('uses compatible sampling and off effort for %s', async (model, effort) => {
  const mock = vi.fn().mockImplementation(async () => Response.json({ output_text: text }));
  vi.stubGlobal('fetch', mock);
  for (const thinking of ['default', 'off'] as const) {
    await completeProvider(
      { ...profile('openai-responses'), thinking },
      { ...input, system: ' ', model },
    );
    const body = JSON.parse(mock.mock.lastCall![1].body);
    expect(body.instructions).toBe('You are a helpful assistant.');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('top_p');
    expect(body.reasoning).toEqual(thinking === 'off' && effort ? { effort } : undefined);
  }
});
it('streams Responses summaries, text and terminal failures', async () => {
  const events = [
    { type: 'response.reasoning_summary_text.delta', delta: 'summary' },
    { type: 'response.reasoning_text.delta', delta: 'thought' },
    { type: 'response.output_text.delta', delta: text },
    { type: 'response.failed', response: { error: { message: 'failure' } } },
  ];
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('')),
      ),
  );
  const stream = streamProviderEvents(profile('openai-responses'), input);
  expect((await stream.next()).value).toEqual({ reasoning: 'summary' });
  expect((await stream.next()).value).toEqual({ reasoning: 'thought' });
  expect((await stream.next()).value).toEqual({ text });
  await expect(stream.next()).rejects.toThrow('failure');
});
it('retries Responses once without rejected summary', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response('unsupported summary', { status: 400 }))
    .mockResolvedValueOnce(Response.json({ output_text: text }));
  vi.stubGlobal('fetch', mock);
  expect(await completeProvider({ ...profile('openai-responses'), thinking: 'low' }, input)).toBe(
    text,
  );
  expect(JSON.parse(mock.mock.calls[1]![1].body).reasoning).toEqual({ effort: 'low' });
});
it.each([
  'temperature',
  'top_p',
  'max_output_tokens',
  'unexpected request value',
])('drops optional parameters once on rejection of %s with default thinking', async (message) => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ error: { message } }, { status: 422 }))
    .mockResolvedValueOnce(Response.json({ output_text: text }));
  vi.stubGlobal('fetch', mock);
  await completeProvider({ ...profile('openai-responses'), thinking: 'default' }, input);
  expect(mock).toHaveBeenCalledTimes(2);
  const body = JSON.parse(mock.mock.calls[1]![1].body);
  for (const key of ['temperature', 'top_p', 'max_output_tokens', 'reasoning'])
    expect(body).not.toHaveProperty(key);
});
it.each([
  [400, JSON.stringify({ error: { message: 'Input must be a list' } }), ': Input must be a list'],
  [403, JSON.stringify({ error: 'missing permission' }), ': missing permission'],
  [404, '   unknown\n  model  ', ': unknown model'],
  [422, JSON.stringify({ detail: 'a'.repeat(240) }), ': ' + 'a'.repeat(220)],
  [429, JSON.stringify({ message: 'slow down' }), ': slow down'],
  [403, ' <html>denied</html>', ''],
  [403, '', ''],
] as const)('reports safe HTTP %i errors', async (status, body, suffix) => {
  const mock = vi.fn().mockResolvedValueOnce(new Response(body, { status }));
  vi.stubGlobal('fetch', mock);
  await expect(completeProvider(profile('openai-responses'), input)).rejects.toMatchObject({
    status,
    message: 'AI provider HTTP ' + status + suffix,
  });
  expect(mock).toHaveBeenCalledTimes(1);
});
it('redacts echoed keys and tokens before displaying provider messages', async () => {
  const message =
    'Invalid input Bearer opaque sk-test_key oaiapp_demo eyJtest.part.sig secret client_secret=hidden';
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ error: { message } }, { status: 403 })),
  );
  await expect(completeProvider(profile('openai-responses'), input)).rejects.toThrow(
    /^AI provider HTTP 403: Invalid input (?!.*(?:opaque|sk-test|oaiapp|eyJ|hidden|\bsecret\b)).+$/,
  );
});
const chatGPT = {
  ...profile('openai-responses'),
  baseUrl: 'https://api.openai.com/v1',
  oauth: {
    provider: 'openai-chatgpt' as const,
    clientId: 'oaiapp_test',
    accessToken: 'old',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600000,
  },
};
it.each([200, 401])('injects bearer and refreshes only once on 401 then %i', async (status) => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'fresh' }))
    .mockResolvedValueOnce(Response.json({ output_text: text }, { status }));
  vi.stubGlobal('fetch', mock);
  const result = completeProvider(chatGPT, input);
  if (status === 200) expect(await result).toBe(text);
  else await expect(result).rejects.toMatchObject({ status: 401 });
  expect(mock).toHaveBeenCalledTimes(3);
  expect(mock.mock.calls[0]![1].headers.get('Authorization')).toBe('Bearer old');
  expect(mock.mock.calls[1]![0]).toBe('https://auth.openai.com/api/accounts/oauth/token');
  expect(mock.mock.calls[2]![1].headers.get('Authorization')).toBe('Bearer fresh');
});
it('keeps the single parameter retry limit across a token refresh', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response('unsupported effort', { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'rotated' }))
    .mockResolvedValueOnce(new Response('unsupported parameter rotated', { status: 422 }));
  vi.stubGlobal('fetch', mock);
  await expect(completeProvider({ ...chatGPT, thinking: 'high' }, input)).rejects.toMatchObject({
    status: 422,
    message: 'AI provider HTTP 422: unsupported parameter [redacted]',
  });
  expect(mock).toHaveBeenCalledTimes(4);
  expect(JSON.parse(mock.mock.calls[3]![1].body)).not.toHaveProperty('reasoning');
});
it('redacts the active OAuth token in a terminal stream error after refresh', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'rotated' }))
    .mockResolvedValueOnce(
      new Response(
        'data: {"type":"response.failed","response":{"error":{"message":"denied rotated"}}}\n\n',
      ),
    );
  vi.stubGlobal('fetch', mock);
  await expect(completeProvider(chatGPT, input)).rejects.toThrow('denied [redacted]');
});
it('uses streaming HTTP for plan completions, and tests against the account catalog', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        models: [
          { visibility: 'list', slug: 'plan-model' },
          { visibility: 'hidden', slug: 'hidden' },
        ],
      }),
    )
    .mockResolvedValueOnce(
      new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
  vi.stubGlobal('fetch', mock);
  const result = await testConnection(chatGPT);
  expect(result.ok).toBe(true);
  expect(result.models).toContain('plan-model');
  expect(result.models).not.toContain('hidden');
  expect(mock.mock.calls[0]![0]).toBe('https://api.openai.com/v1/models');
  expect(mock.mock.calls[0]![1].headers.has('Content-Type')).toBe(false);
  const body = JSON.parse(mock.mock.calls[1]![1].body);
  expect(body).toMatchObject({ stream: true, store: false });
  for (const key of ['temperature', 'top_p', 'max_output_tokens'])
    expect(body).not.toHaveProperty(key);
});
it('requires sign-in and permission before testing plan usage, retaining curated fallback models', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ output_text: 'OK' }));
  vi.stubGlobal('fetch', mock);
  const unsigned = await testConnection({ ...chatGPT, oauth: { provider: 'openai-chatgpt' } });
  expect(unsigned.error).toMatch(/sign in again/i);
  const denied = await testConnection({
    ...chatGPT,
    oauth: { ...chatGPT.oauth, planUsageGranted: false },
  });
  expect(denied.error).toMatch(/permission/i);
  expect(mock).not.toHaveBeenCalled();
  const tested = await testConnection({ ...chatGPT, availableModels: ['custom'] });
  expect(tested).toMatchObject({ ok: true, modelsFromFallback: true });
  expect(tested.models).toEqual(expect.arrayContaining(['custom', 'gpt-5-mini']));
});
it('reports plan limits with retry delay and refuses to forward OAuth to proxies', async () => {
  const mock = vi.fn().mockResolvedValue(
    new Response('subscription_sharing_usage_limit_exceeded', {
      status: 429,
      headers: { 'Retry-After': '3' },
    }),
  );
  vi.stubGlobal('fetch', mock);
  await expect(
    completeProvider({ ...chatGPT, baseUrl: 'https://proxy.test' }, input),
  ).rejects.toThrow(/OpenAI/);
  await expect(completeProvider(chatGPT, input)).rejects.toMatchObject({
    status: 429,
    message: 'ChatGPT subscription usage limit reached',
    retryAfterMs: 3000,
  });
  expect(mock).toHaveBeenCalledTimes(1);
});
it.each(
  cases,
)('%s JSON, fragmented stream and HTTP error', async (kind, path, auth, value, json, delta) => {
  const p = profile(kind);
  const body = JSON.stringify(delta);
  const raw =
    kind === 'ollama'
      ? body + '\n' + body
      : 'event: message\r\ndata: ' + body + '\r\n\r\ndata: ' + body + '\n\ndata: [DONE]\n\n';
  const bytes = new TextEncoder().encode(raw);
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(json))
    .mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(c) {
            for (const b of bytes) c.enqueue(Uint8Array.of(b));
            c.close();
          },
        }),
      ),
    )
    .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '2' } }));
  vi.stubGlobal('fetch', mock);
  expect(await completeProvider(p, input)).toBe(text);
  const [url, init] = mock.mock.calls[0] ?? [];
  expect(url).toBe('https://proxy.test' + path);
  expect(init.headers.get(auth)).toBe(value);
  expect(init.headers.get('x-extra')).toBe('value');
  const parsed = JSON.parse(init.body);
  if (kind === 'anthropic') {
    expect(parsed.system).toBe('rules');
    expect(init.headers.get('anthropic-version')).toBe('2023-06-01');
  }
  if (kind === 'gemini') {
    expect(parsed.systemInstruction.parts[0].text).toBe('rules');
    expect(parsed.generationConfig.maxOutputTokens).toBe(100);
  }
  if (kind === 'ollama')
    expect(parsed.options).toEqual({ temperature: 0.2, top_p: 0.7, num_predict: 100 });
  if (kind === 'openai-compatible') expect(parsed.messages[0].content).toBe('rules');
  const parts = [];
  for await (const part of streamProvider(p, input)) parts.push(part);
  expect(parts).toEqual([text, text]);
  if (kind === 'gemini')
    expect((mock.mock.calls[1] ?? [])[0]).toContain(':streamGenerateContent?alt=sse');
  else expect(JSON.parse((mock.mock.calls[1] ?? [])[1].body).stream).toBe(true);
  await expect(completeProvider(p, input)).rejects.toMatchObject({
    status: 429,
    retryAfterMs: 2000,
  });
});
it.each([
  [undefined, 0, 0],
  ['default', 0, 0],
  ['off', 0, 0],
  ['minimal', 512, 1024],
  ['low', 1024, 2048],
  ['medium', 4096, 4096],
  ['high', 8192, 8192],
] as const)('maps thinking %s across provider protocols', async (thinking, budget, claudeBudget) => {
  const mock = vi.fn().mockImplementation(async () => Response.json({ message: payload }));
  vi.stubGlobal('fetch', mock);
  async function body(kind: AIProviderProfile['kind'], host = 'proxy.test', model = 'm') {
    await completeProvider(
      { ...profile(kind), baseUrl: 'https://' + host, thinking },
      { ...input, model },
    );
    return JSON.parse(mock.mock.lastCall![1].body);
  }
  const automatic = !thinking || thinking === 'default';
  const off = thinking === 'off';
  const effort = off ? 'none' : thinking;
  const toggle = { thinking: { type: off ? 'disabled' : 'enabled' } };
  const enabled = off
    ? { enable_thinking: false }
    : { enable_thinking: true, thinking_budget: budget };
  const sampling = { temperature: 0.2, top_p: 0.7, max_tokens: 100 };
  for (const [host, fields] of Object.entries({
    'proxy.test': { reasoning_effort: effort },
    'api.openrouter.ai': { reasoning: { effort } },
    'api.deepseek.com': toggle,
    'dashscope.aliyuncs.com': enabled,
    'api.siliconflow.cn': enabled,
    'siliconflow.com': enabled,
    'ark.cn-beijing.volces.com': off ? toggle : { ...toggle, reasoning_effort: effort },
  })) {
    expect(await body('openai-compatible', host), host).toEqual({
      messages: expect.any(Array),
      model: 'm',
      stream: false,
      ...sampling,
      ...(automatic ? {} : fields),
    });
  }
  for (const model of ['gemini-2.5-flash', 'models/Gemini-3-pro']) {
    const config = model.includes('2.5')
      ? { thinkingBudget: budget, includeThoughts: true }
      : { thinkingLevel: thinking?.toUpperCase(), includeThoughts: true };
    expect((await body('gemini', undefined, model)).generationConfig).toEqual({
      temperature: 0.2,
      topP: 0.7,
      maxOutputTokens: 100,
      ...(automatic ? {} : { thinkingConfig: off ? { thinkingBudget: 0 } : config }),
    });
  }
  expect(await body('anthropic')).toEqual({
    model: 'm',
    messages: expect.any(Array),
    system: input.system,
    stream: false,
    ...(claudeBudget
      ? {
          thinking: { type: 'enabled', budget_tokens: claudeBudget },
          max_tokens: claudeBudget + 2048,
        }
      : { ...sampling, ...(off ? toggle : {}) }),
  });
  expect(await body('ollama')).toEqual({
    model: 'm',
    messages: expect.any(Array),
    stream: false,
    options: expect.any(Object),
    ...(automatic ? {} : { think: off ? false : thinking === 'minimal' ? 'low' : thinking }),
  });
});

it.each([
  400, 422,
])('rebuilds once without rejected thinking parameters on HTTP %i', async (status) => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response('unsupported thinking parameter', { status }))
    .mockResolvedValueOnce(Response.json({ content: [{ text }] }));
  vi.stubGlobal('fetch', mock);
  const p = { ...profile('anthropic'), thinking: 'high' as const };
  expect(await completeProvider(p, input)).toBe(text);
  expect(mock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(mock.mock.calls[0]![1].body).thinking.type).toBe('enabled');
  const fallback = JSON.parse(mock.mock.calls[1]![1].body);
  expect(fallback).not.toHaveProperty('thinking');
  expect(fallback.max_tokens).toBe(2048);
  expect(fallback).not.toHaveProperty('temperature');
  expect(fallback).not.toHaveProperty('top_p');
  expect(p.thinking).toBe('high');
});

it('does not retry a second rejection when streaming', async () => {
  const mock = vi
    .fn()
    .mockImplementation(async () => new Response('unknown reasoning_effort', { status: 422 }));
  vi.stubGlobal('fetch', mock);
  const stream = streamProvider({ ...profile('openai-compatible'), thinking: 'off' }, input);
  await expect(stream.next()).rejects.toMatchObject({ status: 422 });
  expect(mock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(mock.mock.calls[1]![1].body)).not.toHaveProperty('reasoning_effort');
});

it.each([
  ['low', 'context length exceeded'],
  ['high', 'unknown model'],
  ['off', 'x'.repeat(2048) + 'thinking'],
  ['default', 'unsupported reasoning_effort'],
] as const)('preserves unrelated HTTP errors for %s', async (thinking, error) => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(error, { status: 400, headers: { 'Retry-After': '2' } }));
  vi.stubGlobal('fetch', mock);
  await expect(
    completeProvider(
      {
        ...profile('openai-compatible'),
        thinking,
        temperature: undefined,
        topP: undefined,
        maxTokens: undefined,
      },
      input,
    ),
  ).rejects.toMatchObject({ status: 400, retryAfterMs: 2000 });
  expect(mock).toHaveBeenCalledTimes(1);
});

it('renews the idle timeout on reasoning, keepalive bytes and answers, then times out on silence', async () => {
  vi.useFakeTimers();
  let body!: ReadableStreamDefaultController<Uint8Array>;
  let signal!: AbortSignal;
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    signal = init.signal!;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          body = c;
        },
      }),
    );
  });
  const stream = streamProvider({ ...profile('openai-compatible'), timeoutMs: 1000 }, input);
  const first = stream.next();
  for (const piece of [
    'data: {"choices":[{"delta":{"reasoning_content":"why"}}]}\n',
    ': ping',
    '\n',
    'data: {"choices":[{"delta":{"content":"ok"}}]}\n',
  ]) {
    await vi.advanceTimersByTimeAsync(55000);
    expect(signal.aborted).toBe(false);
    body.enqueue(new TextEncoder().encode(piece));
  }
  expect(await first).toMatchObject({ value: 'ok' });
  const next = stream.next();
  await vi.advanceTimersByTimeAsync(59999);
  expect(signal.aborted).toBe(false);
  const timeout = expect(next).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.advanceTimersByTimeAsync(1);
  expect(signal.aborted).toBe(true);
  await timeout;
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  [
    'openai-compatible',
    '',
    '/v1/models',
    { data: [{ id: ' a ' }, { id: 'b' }, { id: 'a' }, { id: '' }, null] },
  ],
  [
    'openai-compatible',
    '/relay/v1/chat/completions/?v=2',
    '/relay/v1/models?v=2',
    [' a ', '', 'b', 'a'],
  ],
  [
    'openai-compatible',
    '/v1',
    '/v1/models',
    { models: [{ id: 'a', slug: 'ignored' }, { name: 'b' }, { slug: 'a' }] },
  ],
  [
    'openai-responses',
    '/gateway/responses/',
    '/gateway/models',
    { models: [{ slug: 'a', id: 'ignored' }, { id: 'b' }, { name: 'a' }] },
  ],
  ['openai-responses', '/', '/v1/models', { data: [{ id: 'a' }, { id: 'b' }] }],
  ['anthropic', '/v1', '/v1/models', { data: [{ id: 'a' }, { id: 'b' }] }],
  [
    'gemini',
    '/v1beta',
    '/v1beta/models',
    {
      models: [
        { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/a', supportedGenerationMethods: ['generateContent'] },
        { name: ' models/b ' },
        { name: 'models/none', supportedGenerationMethods: [] },
      ],
    },
  ],
  ['ollama', '', '/api/tags', { models: [{ name: 'a' }, { name: 'b' }] }],
] as const)('probes %s at %s without a default model', async (kind, path, expected, catalog) => {
  const mock = vi.fn().mockResolvedValue(Response.json(catalog));
  vi.stubGlobal('fetch', mock);
  const p = { ...profile(kind), defaultModel: '', baseUrl: 'https://proxy.test' + path };
  expect(await listProviderModels(p)).toEqual(['a', 'b']);
  const [url, init] = mock.mock.calls[0]!;
  expect(url).toBe('https://proxy.test' + expected);
  expect(init.method).toBe('GET');
  expect(init.body).toBeUndefined();
  expect(init.headers.get('x-extra')).toBe('value');
  if (kind === 'anthropic') {
    expect(init.headers.get('x-api-key')).toBe('secret');
    expect(init.headers.get('anthropic-version')).toBe('2023-06-01');
  } else if (kind === 'gemini') expect(init.headers.get('x-goog-api-key')).toBe('secret');
  else if (kind !== 'ollama') expect(init.headers.get('Authorization')).toBe('Bearer secret');
});

it.each([
  {
    models: [
      { visibility: 'hidden', slug: 'hidden' },
      { visibility: 'list', slug: 'plan' },
    ],
  },
  { models: [{ slug: ' plan ' }, { slug: '' }] },
  { data: [{ id: 'plan' }] },
])('reads the official ChatGPT catalog with OAuth: %j', async (catalog) => {
  const mock = vi.fn().mockResolvedValue(Response.json(catalog));
  vi.stubGlobal('fetch', mock);
  expect(
    await listProviderModels({ ...chatGPT, baseUrl: 'https://proxy.test', defaultModel: '' }),
  ).toEqual(['plan']);
  const [url, init] = mock.mock.calls[0]!;
  expect(url).toBe('https://api.openai.com/v1/models');
  expect(init.method).toBe('GET');
  expect(init.headers.get('Authorization')).toBe('Bearer old');
});

it('retries a ChatGPT model probe once with refreshed credentials', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'fresh' }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'plan' }] }));
  vi.stubGlobal('fetch', mock);
  expect(await listProviderModels(chatGPT)).toEqual(['plan']);
  expect(mock.mock.calls[2]![1].headers.get('Authorization')).toBe('Bearer fresh');
  expect(mock).toHaveBeenCalledTimes(3);
});

it('blocks cloud catalogs in local-only mode and honors cancellation before sending', async () => {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  const local = { ...profile('ollama'), baseUrl: 'http://localhost:11434' };
  const previous = useAIUnifiedStore.getState().privacyMode;
  useAIUnifiedStore.setState({ privacyMode: 'local-only' });
  try {
    await expect(listProviderModels(profile('anthropic'))).rejects.toThrow(
      'Cloud provider blocked',
    );
    await expect(
      listProviderModels({ ...chatGPT, localOnly: true, baseUrl: local.baseUrl }),
    ).rejects.toThrow('Cloud provider blocked');
    await expect(listProviderModels(local, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(mock).not.toHaveBeenCalled();
    mock.mockResolvedValue(Response.json({ models: [{ name: 'local' }] }));
    expect(await listProviderModels(local)).toEqual(['local']);
  } finally {
    useAIUnifiedStore.setState({ privacyMode: previous });
  }
});

it('uses native transport and bounds the probe timeout independently of generation', async () => {
  const http = await import('@/services/ai/utils/httpFetch');
  const native = vi.fn(async () => Response.json(['native']));
  vi.spyOn(http, 'getAIFetch').mockReturnValue(native);
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  for (const [timeoutMs, expected] of [
    [undefined, 12000],
    [3000, 3000],
    [90000, 15000],
  ] as const) {
    expect(await listProviderModels({ ...profile('openai-compatible'), timeoutMs })).toEqual([
      'native',
    ]);
    expect(timeout).toHaveBeenLastCalledWith(expected);
  }
  expect(native).toHaveBeenCalledTimes(3);
});

it('throws ProviderError for HTTP failures and malformed JSON', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response('<html>')),
  );
  const p = profile('gemini');
  await expect(listProviderModels(p)).rejects.toMatchObject({
    status: 403,
    message: 'AI provider HTTP 403',
  });
  const invalid = listProviderModels(p);
  await expect(invalid).rejects.toBeInstanceOf(ProviderError);
  await expect(invalid).rejects.toThrow(/Invalid JSON/);
});

it('keeps discovered models when a configured model fails and tests the first when blank', async () => {
  const catalog = { data: [{ id: 'good' }] };
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(new Response('unknown model', { status: 400 }))
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: payload }] }));
  vi.stubGlobal('fetch', mock);
  const p = { ...profile('openai-compatible'), baseUrl: 'https://relay.test/v1/chat/completions' };
  expect(await testConnection(p)).toMatchObject({
    ok: false,
    models: ['good'],
    error: expect.stringContaining('400'),
  });
  expect(mock.mock.calls[1]![0]).toBe(p.baseUrl);
  expect(JSON.parse(mock.mock.calls[1]![1].body).model).toBe('m');
  expect(await testConnection({ ...p, defaultModel: ' ' })).toMatchObject({
    ok: true,
    models: ['good'],
  });
  expect(JSON.parse(mock.mock.calls[3]![1].body).model).toBe('good');
});

it('lists Ollama tags without credentials', async () => {
  const mock = vi.fn().mockResolvedValue(Response.json({ models: [{ name: 'local' }] }));
  vi.stubGlobal('fetch', mock);
  expect(
    await testConnection({ ...profile('ollama'), baseUrl: 'http://localhost:11434/api' }),
  ).toMatchObject({ ok: true, models: ['local'] });
  expect((mock.mock.calls[0] ?? [])[0]).toBe('http://localhost:11434/api/tags');
  expect(mock).toHaveBeenCalledTimes(1);
});
