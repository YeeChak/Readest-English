import { afterEach, expect, test } from 'vitest';
import {
  applyReadFrogConfigImport as apply,
  parseReadFrogConfig as parse,
  useAIUnifiedStore as ai,
} from '@/services/ai/unified';

afterEach(() => {
  ai.setState(ai.getInitialState(), true);
  localStorage.clear();
});

test('imports a manual export with current and legacy models and independent routes', () => {
  const config = {
    providersConfig: [
      {
        id: 'a',
        provider: 'anthropic',
        name: 'Claude',
        apiKey: ' key ',
        model: { model: 'use-custom-model', isCustomModel: true, customModel: ' main ' },
        models: { translate: { model: 'fast' }, read: { model: 'analysis' } },
        headers: { token: 'secret', invalid: 42 },
        temperature: 0,
        reasoning: 'none',
      },
      { id: 'g', provider: 'google', model: { model: 'flash' } },
      { id: 'o', provider: 'ollama' },
    ],
    pageTranslation: { providerId: 'a' },
    translate: { providerId: 'g' },
    selectionToolbar: {
      features: { translate: { providerId: 'g' } },
      builtInActions: { dictionary: { providerId: 'o' }, sentenceAnalysis: { providerId: 'a' } },
    },
    chat: { providerId: 'g' },
  };
  ai.getState().setTaskRoute('grammar_analysis', {
    primaryProfileId: 'old',
    primaryModel: 'old-model',
    promptTemplateId: 'custom',
    fallbackChain: [{ profileId: 'rf:a' }, { profileId: 'old', model: 'fallback' }],
  });
  const summary = apply(JSON.stringify({ schemaVersion: 159, config }));
  expect(summary).toMatchObject({
    importedCount: 3,
    createdCount: 3,
    updatedCount: 0,
    missingApiKeys: 1,
    skipped: [],
  });
  expect(summary.routedTasks).toHaveLength(6);
  expect(ai.getState().profiles).toMatchObject([
    {
      id: 'rf:a',
      name: 'Claude',
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'main',
      availableModels: ['main', 'fast', 'analysis'],
      temperature: 0,
      thinking: 'off',
      apiKey: 'key',
    },
    {
      id: 'rf:g',
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com',
      defaultModel: 'flash',
    },
    { id: 'rf:o', kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', localOnly: true },
  ]);
  expect(summary.profiles[0]?.customHeaders).toEqual({ token: 'secret' });
  expect(ai.getState().routes).toMatchObject({
    lookup: { primaryProfileId: 'rf:o' },
    translate_selection: { primaryProfileId: 'rf:g' },
    bilingual_inline: { primaryProfileId: 'rf:a', primaryModel: 'fast' },
    full_text_translate: { primaryProfileId: 'rf:a', primaryModel: 'fast' },
    grammar_analysis: {
      primaryProfileId: 'rf:a',
      primaryModel: 'analysis',
      promptTemplateId: 'custom',
      fallbackChain: [{ profileId: 'old', model: 'fallback' }],
    },
    chat_rag: { primaryProfileId: 'rf:g' },
  });
});

test('skips untouched defaults, placeholder URLs and unsupported providers, retaining relevant defaults', () => {
  const stubs = ['openai', 'jalapenocloud', 'ifapi', 'deepseek'].map((provider) => ({
    provider,
    id: provider + '-default',
    apiKey: ' [REDACTED] ',
    model: { model: 'preset' },
  }));
  const unsupported = [
    'google-translate',
    'microsoft-translate',
    'deepl',
    'deeplx',
    'bedrock',
    'replicate',
    'cohere',
    'unknown',
    'constructor',
  ];
  const result = parse({
    providersConfig: [
      ...stubs,
      {
        id: 'openai-compatible-default',
        provider: 'openai-compatible',
        baseURL: 'https://api.example.com/v1',
      },
      {
        id: 'placeholder',
        provider: 'open-responses',
        url: 'https://api.example.com/v1/responses',
      },
      ...unsupported.map((provider) => ({
        provider,
        id: provider,
        name: provider + ' name',
        apiKey: 'key',
        baseURL: 'https://example.org',
      })),
      {
        id: 'canonical-default',
        provider: 'openai',
        baseURL: 'https://api.openai.com/v1/',
        apiKey: ' ',
      },
      { id: 'custom-default', provider: 'deepseek', baseURL: 'https://gateway.test/v1' },
      {
        id: 'model-default',
        provider: 'openai',
        model: { isCustomModel: true, customModel: 'only' },
      },
      { id: 'key-default', provider: 'openai', apiKey: 'key' },
      { id: 'ollama-default', provider: 'ollama' },
    ],
    translate: { providerId: 'deepseek-default' },
  });
  expect(result.profiles.map((p) => p.id)).toEqual([
    'rf:deepseek-default',
    'rf:custom-default',
    'rf:model-default',
    'rf:key-default',
    'rf:ollama-default',
  ]);
  expect(result.skipped).toEqual([
    'openai-default',
    'jalapenocloud-default',
    'ifapi-default',
    'openai-compatible-default',
    'placeholder',
    ...unsupported.map((p) => p + ' name'),
    'canonical-default',
  ]);
  expect(ai.getState().profiles).toEqual([]);
});

test.each([
  [{ reasoning: 'MINIMAL' }, 'minimal'],
  [{ providerOptions: { reasoning_effort: ' Low ' } }, 'low'],
  [{ providerOptions: { reasoning: { effort: 'MEDIUM' } } }, 'medium'],
  [{ reasoning: 'high' }, 'high'],
  [{ providerOptions: { thinkingLevel: 'HIGH' } }, 'high'],
  [{ providerOptions: { thinkingConfig: { thinkingLevel: 'Low' } } }, 'low'],
  [{ reasoning: 'DISABLED' }, 'off'],
  [{ reasoning: 'OFF' }, 'off'],
  [{ reasoning: 'default' }, 'default'],
  [{ reasoning: 'invalid' }, undefined],
] as const)('imports Read Frog thinking from %j', (options, expected) => {
  const { profiles } = parse([{ id: 'model', provider: 'openai', ...options }]);
  expect(profiles[0]!.thinking).toBe(expected);
});

test('validates URLs and normalizes Responses endpoints without losing query parameters', () => {
  const { profiles, skipped } = parse([
    {
      id: 'responses',
      provider: 'open-responses',
      url: 'https://gateway.test/v1/responses/?v=2',
      providerOptions: { reasoning_effort: 'none' },
    },
    {
      id: 'azure',
      provider: 'azure',
      baseURL: 'https://azure.test/openai/v1',
      providerOptions: { chat_template_kwargs: { thinking: false } },
    },
    { id: 'legacy', provider: 'open-responses', baseURL: 'https://gateway.test/v1/responses' },
    { id: 'file', provider: 'openai', apiKey: 'key', baseURL: 'file:///tmp/test' },
    { id: 'invalid', provider: 'azure', baseURL: 'invalid' },
    { id: 'absent', provider: 'openai-compatible' },
    { id: 'js', provider: 'open-responses', url: 'javascript:alert(1)' },
  ]);
  expect(skipped).toEqual(['file', 'invalid', 'absent', 'js']);
  expect(profiles).toMatchObject([
    { kind: 'openai-responses', baseUrl: 'https://gateway.test/v1?v=2', thinking: 'off' },
    { kind: 'openai-compatible', baseUrl: 'https://azure.test/openai/v1', thinking: 'off' },
    { baseUrl: 'https://gateway.test/v1' },
  ]);
});

test('recognizes local endpoints by hostname and avoids lookalikes', () => {
  const hosts = [
    'localhost',
    '127.0.0.1',
    '[::1]',
    '10.1.2.3',
    '192.168.0.7',
    '172.16.0.1',
    '172.31.255.254',
    '172.15.0.1',
    '172.32.0.1',
    '192.168.1.1.example.org',
    'localhost.example.org',
  ];
  const result = apply(
    hosts.map((id) => ({
      id,
      provider: 'openai-compatible',
      baseURL: 'http://' + id + ':8080/v1',
    })),
  );
  expect(result.profiles.filter((p) => p.localOnly).map((p) => p.name)).toEqual(hosts.slice(0, 7));
  expect(result.missingApiKeys).toBe(4);
});

test('uses legacy translate and read models, drops duplicates, invalid settings and sentinels', () => {
  const a = {
    id: 'a',
    provider: 'deepseek',
    models: {
      translate: { model: 'fast', isCustomModel: true, customModel: ' ' },
      read: { model: 'use-custom-model', isCustomModel: true, customModel: 'reasoner' },
    },
    temperature: -1,
    headers: { bad: false },
  };
  const result = apply({
    providersConfig: [
      a,
      { ...a, id: 'b', model: { model: 'fast' }, temperature: Infinity },
      { id: 'c', provider: 'openai', model: { model: 'use-custom-model' } },
    ],
    translate: { providerId: 'a' },
    chat: { providerId: 'a' },
  });
  for (const p of result.profiles.slice(0, 2)) {
    expect(p.defaultModel).toBe('fast');
    expect(p.availableModels).toEqual(['fast', 'reasoner']);
    expect(p.temperature).toBeUndefined();
    expect(p.customHeaders).toBeUndefined();
  }
  expect(result.profiles[2]?.defaultModel).toBe('gpt-4o-mini');
  expect(ai.getState().routes.chat_rag?.primaryModel).toBe('reasoner');
  expect(ai.getState().routes.bilingual_inline?.primaryModel).toBeUndefined();
  expect(ai.getState().routes.full_text_translate?.primaryProfileId).toBe('rf:a');
});

test('only fills missing routes and prefers enabled ready profiles, then enabled profiles', () => {
  ai.getState().setTaskRoute('lookup', { primaryProfileId: 'manual', fallbackChain: [] });
  const disabled = { id: 'off', provider: 'openai', enabled: false, apiKey: 'secret' };
  expect(apply([disabled]).routedTasks).toEqual([]);
  const missing = { id: 'missing', provider: 'deepseek' };
  const ready = { id: 'ready', provider: 'openai', apiKey: 'key' };
  const result = apply([disabled, missing, ready]);
  expect(result.routedTasks).toHaveLength(5);
  expect(ai.getState().routes.lookup?.primaryProfileId).toBe('manual');
  expect(ai.getState().routes.chat_rag?.primaryProfileId).toBe('rf:ready');
  ai.getState().setTaskRoute('chat_rag');
  expect(apply([disabled, missing]).routedTasks).toEqual(['chat_rag']);
  expect(ai.getState().routes.chat_rag?.primaryProfileId).toBe('rf:missing');
});

test('re-import preserves secrets only for matching IDs, kinds and endpoints', () => {
  const p = { id: 'a', provider: 'openai', apiKey: 'local', headers: { token: 'header' } };
  apply([p]);
  const update = apply([{ id: 'a', provider: 'openai', apiKey: '[REDACTED]' }]);
  expect(update).toMatchObject({
    createdCount: 0,
    updatedCount: 1,
    importedCount: 1,
    missingApiKeys: 0,
    profiles: [{ apiKey: 'local', customHeaders: p.headers }],
    routedTasks: [],
  });
  expect(ai.getState().profiles).toHaveLength(1);
  for (const change of [
    { baseURL: 'https://other.test/v1' },
    { provider: 'google', baseURL: 'https://api.openai.com/v1' },
  ]) {
    apply([p]);
    const next = apply([{ id: 'a', provider: 'openai', ...change }]);
    expect(next.missingApiKeys).toBe(1);
    expect(next.profiles[0]?.apiKey).toBe('');
    expect(next.profiles[0]?.customHeaders).toBeUndefined();
  }
});

test('malformed inputs never change settings', () => {
  for (const invalid of ['{', null, 5, { config: {} }, { providersConfig: 'no' }]) {
    expect(() => apply(invalid)).toThrow();
  }
  expect(apply([]).importedCount).toBe(0);
  expect(ai.getState().profiles).toEqual([]);
  expect(ai.getState().routes).toEqual({});
});
