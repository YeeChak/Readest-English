import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import {
  useAIUnifiedStore as ai,
  AIRouter,
  resolveTaskProfile,
  getUnifiedAIService,
  type SentenceAnalysisResult,
} from '@/services/ai/unified';
import { useFileSyncStore as sync } from '@/store/fileSyncStore';
import UnifiedAIHub from '@/components/settings/UnifiedAIHub';
import * as oauth from '@/services/ai/unified/chatgptOAuth';
import {
  SettingsSubPageBackScope,
  stepBackSettingsSubPage,
} from '@/components/settings/settingsSubPageBack';
import LocalFirstSyncSection from '@/components/settings/integrations/LocalFirstSyncSection';
import {
  ReadFrogSyncCard,
  resolveFrogTarget,
} from '@/components/settings/integrations/ReadFrogSyncCard';
import { useReadFrogSyncStore } from '@/store/readFrogSyncStore';
import { useSettingsStore } from '@/store/settingsStore';
import SyntaxAnalysisView from '@/app/reader/components/annotator/SyntaxAnalysisView';
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, options?: { count?: number }) =>
    options?.count == null ? s : s.replace('{{count}}', String(options.count)),
}));
test('Read Frog binds plaintext export to the current destination and checks the folder before reporting readiness', () => {
  const original = useReadFrogSyncStore.getState();
  try {
    useReadFrogSyncStore.setState({
      transport: 'WebDAV',
      url: 'https://sync.example.org',
      user: 'reader',
      secret: 'mock-only',
      prefix: 'books/',
    });
    const status = () =>
      resolveFrogTarget(
        useReadFrogSyncStore.getState(),
        useSettingsStore.getState().settings,
        'webdav',
      );
    expect(status().configured).toBe(true);
    render(<ReadFrogSyncCard backend='webdav' />);
    const checkbox = screen.getByLabelText(
      'Include plaintext password or token',
    ) as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Read Frog prefix'), { target: { value: '../' } });
    expect(checkbox.checked).toBe(false);
    expect(status()).toMatchObject({ configured: false, needsAttention: true });
  } finally {
    cleanup();
    useReadFrogSyncStore.setState(original, true);
  }
});
const profile = {
  id: 'a',
  name: 'Local',
  kind: 'ollama' as const,
  baseUrl: 'http://localhost:11434',
  apiKey: 'private',
  customHeaders: { token: 'private-header' },
  enabled: true,
  updatedAt: 1,
  defaultModel: 'm',
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  ai.setState(ai.getInitialState(), true);
  sync.setState(sync.getInitialState(), true);
  localStorage.clear();
});
test.each([true, false])('restart remembers keys = %s', async (rememberApiKeysLocally) => {
  const s = ai.getState();
  s.upsertProfile(profile);
  s.setTaskRoute('grammar_analysis', { primaryProfileId: 'a', fallbackChain: [] });
  s.upsertTemplate({ ...s.templates[0]!, user: 'custom' });
  s.configure({ rememberApiKeysLocally });
  s.record('requests');
  const raw = localStorage.getItem('readest-ai-unified-settings')!;
  expect(raw.includes('private')).toBe(rememberApiKeysLocally);
  expect(raw.includes('customHeaders')).toBe(rememberApiKeysLocally);
  await ai.persist.rehydrate();
  expect(ai.getState().profiles[0]?.apiKey).toBe(rememberApiKeysLocally ? 'private' : '');
  expect(ai.getState().usage.requests).toBe(1);
  const snapshot = s.exportConfigSnapshot();
  s.deleteProfile('a');
  s.deleteTemplate(s.templates[0]!.id);
  expect(ai.getState().templates).toHaveLength(5);
  expect(ai.getState().routes.grammar_analysis).toBeUndefined();
  s.importConfigSnapshot(snapshot);
  expect(ai.getState().routes.grammar_analysis?.primaryProfileId).toBe('a');
  expect(ai.getState().templates.some((t) => t.user === 'custom')).toBe(true);
  s.resetUsage();
  expect(ai.getState().usage.requests).toBe(0);
});
test('session-only profiles never persist credentials embedded in URLs', () => {
  ai.getState().configure({ rememberApiKeysLocally: false });
  ai.getState().upsertProfile(profile);
  const original = ai.getState().exportConfigSnapshot();
  ai.getState().importConfigSnapshot(original);
  ai.getState().upsertProfile({ ...profile, baseUrl: 'https://example.org/?token=private' });
  expect(localStorage.getItem('readest-ai-unified-settings')).not.toContain('private');
  expect(ai.getState().profiles[0]?.baseUrl).toContain('private');
  expect(JSON.stringify(ai.getState().exportConfigSnapshot())).not.toContain('private');
  const snapshot = ai.getState().exportConfigSnapshot(false);
  expect(snapshot.profiles).toEqual({});
  ai.getState().importConfigSnapshot(snapshot);
  expect(ai.getState().profiles[0]?.baseUrl).toContain('private');
  ai.getState().importConfigSnapshot(original);
  expect(ai.getState().profiles[0]?.baseUrl).toContain('private');
});
test.each([
  true,
  false,
])('a session-only primary requires explicit reselection on restart (fallback %s)', async (withFallback) => {
  const state = ai.getState();
  state.configure({ rememberApiKeysLocally: false });
  state.upsertProfile({ ...profile, baseUrl: 'https://example.org/?token=private' });
  state.upsertProfile({ ...profile, id: 'b', name: 'Backup' });
  state.setTaskRoute('grammar_analysis', {
    primaryProfileId: 'a',
    fallbackChain: withFallback ? [{ profileId: 'b' }] : [],
  });
  const hub = render(<UnifiedAIHub />);
  expect(screen.getByText(/session-only\. After restarting/)).toBeTruthy();
  expect(localStorage.getItem('readest-ai-unified-settings')).not.toContain('private');
  expect(resolveTaskProfile(ai.getState(), 'grammar_analysis')?.profile.id).toBe('a');
  await act(async () => {
    await ai.persist.rehydrate();
  });
  expect(resolveTaskProfile(ai.getState(), 'grammar_analysis')).toBeUndefined();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(
    new AIRouter().complete({ task: 'grammar_analysis', text: 'Hello', targetLang: 'zh' }),
  ).rejects.toThrow('Primary provider missing');
  expect(fetch).not.toHaveBeenCalled();
  const select = hub.container.querySelector('#provider-grammar_analysis')!;
  expect(select.textContent).toContain('Primary provider missing');
  fireEvent.change(select, { target: { value: 'b' } });
  expect(resolveTaskProfile(ai.getState(), 'grammar_analysis')?.profile.id).toBe('b');
});
test('changing syntax depth stays local until reanalysis and preserves the previous request', () => {
  ai.getState().upsertProfile({ ...profile, thinking: 'off' });
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'a', fallbackChain: [] });
  const analyze = vi
    .spyOn(getUnifiedAIService(), 'analyzeComplexSentence')
    .mockImplementation(() => {
      return new Promise<SentenceAnalysisResult>(() => {});
    });
  render(<SyntaxAnalysisView sentence='Hello' targetLang='zh' />);
  const select = screen.getByTestId('syntax-thinking-select');
  expect(select.getAttribute('aria-label')).toBe('Thinking Depth');
  expect(select).toHaveProperty('value', '');
  fireEvent.change(select, { target: { value: 'minimal' } });
  expect(analyze.mock.calls[0]?.[0].signal?.aborted).toBe(false);
  expect(ai.getState().routes.grammar_analysis?.thinking).toBeUndefined();
  expect(analyze).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Cancel'));
  fireEvent.click(screen.getByText('Reanalyze'));
  expect(analyze.mock.calls[1]?.[0].analysisChoice?.thinking).toBe('minimal');
});

test('only relevant changes restart syntax and tab switching respects a manual cancellation', () => {
  ai.getState().upsertProfile(profile);
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'a', fallbackChain: [] });
  const analyze = vi
    .spyOn(getUnifiedAIService(), 'analyzeComplexSentence')
    .mockImplementation(() => new Promise<SentenceAnalysisResult>(() => {}));
  const panel = (visible: boolean, sentence = 'Hello') => (
    <SyntaxAnalysisView sentence={sentence} targetLang='zh' visible={visible} />
  );
  const { rerender } = render(panel(true));
  act(() => ai.getState().upsertProfile({ ...profile, id: 'other' }));
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(analyze.mock.calls[0]?.[0].signal?.aborted).toBe(false);
  fireEvent.click(screen.getByText('Cancel'));
  rerender(panel(false));
  rerender(panel(true));
  expect(analyze.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  expect(analyze).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Reanalyze'));
  expect(analyze).toHaveBeenCalledTimes(2);
  act(() => ai.getState().upsertProfile({ ...profile, thinking: 'high' }));
  expect(analyze).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('Cancel'));
  rerender(panel(true, 'New sentence'));
  expect(analyze).toHaveBeenCalledTimes(4);
});

test('analysis streams before completion and cancels on dismissal', async () => {
  ai.getState().upsertProfile(profile);
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'a', fallbackChain: [] });
  const analyze = vi
    .spyOn(getUnifiedAIService(), 'analyzeComplexSentence')
    .mockImplementation(async (input) => {
      input.onPartial?.({ naturalTranslation: 'partial' });
      return new Promise<SentenceAnalysisResult>(() => {});
    });
  const { unmount } = render(<SyntaxAnalysisView sentence='Hello' targetLang='zh' />);
  expect(await screen.findByText('partial')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  expect(analyze.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  fireEvent.click(screen.getByText('Reanalyze'));
  unmount();
  expect(analyze.mock.calls[1]?.[0].signal?.aborted).toBe(true);
});
test('restores partial sync preferences without dropping encryption or size limits', () => {
  localStorage.setItem(
    'readest-local-first-preferences',
    JSON.stringify({
      e2eeEnabled: true,
      entitySyncPrefs: { settings: false, dictionaryBinaries: 'false', maxDictionaryBinaryMB: -1 },
    }),
  );
  render(<LocalFirstSyncSection retry={vi.fn()} />);
  expect(sync.getState().entitySyncPrefs).toEqual({
    ...sync.getInitialState().entitySyncPrefs,
    settings: false,
  });
  expect(sync.getState().e2eeEnabled).toBe(true);
});
test('keeps encryption and its passphrase stable across a running sync', () => {
  sync.getState().setEncryption(true);
  sync.getState().beginSync('webdav', 'Sync');
  render(<LocalFirstSyncSection retry={vi.fn()} />);
  fireEvent.click(screen.getByText('AES-256-GCM'));
  expect(sync.getState().e2eeEnabled).toBe(true);
  expect(screen.getByLabelText('Passphrase for this session').matches(':disabled')).toBe(true);
});
function editProvider(availableModels?: string[]) {
  ai.getState().upsertProfile({ ...profile, availableModels });
  render(
    <SettingsSubPageBackScope>
      <UnifiedAIHub>Legacy settings</UnifiedAIHub>
    </SettingsSubPageBackScope>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
}

test('the provider sub-page isolates the form and discards changes on Cancel or Back', () => {
  editProvider();
  expect(screen.queryByText('Model Routing')).toBeNull();
  expect(screen.queryByText('Legacy settings')).toBeNull();
  expect(screen.getByText('Local')).toBeTruthy();
  for (const title of ['Connection', 'Model & Thinking']) {
    expect(screen.getByText(title).closest('details')).toBeNull();
  }
  expect(screen.getByText('Advanced Settings').closest('details')?.open).toBe(false);
  expect(screen.getByText('Customized')).toBeTruthy();
  const key = screen.getByLabelText('API Key');
  expect(key).toHaveProperty('type', 'password');
  fireEvent.click(screen.getByRole('button', { name: 'Show key' }));
  expect(key).toHaveProperty('type', 'text');
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  expect(key).toHaveProperty('type', 'password');

  for (const exit of ['Cancel', 'Provider Profiles', 'Settings Back']) {
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Unsaved ' } });
    expect(screen.getByText('Unsaved')).toBeTruthy();
    if (exit === 'Settings Back') {
      act(() => {
        expect(stepBackSettingsSubPage()).toBe(true);
      });
    } else {
      fireEvent.click(screen.getByRole('button', { name: exit }));
    }
    expect(screen.getByText('Model Routing')).toBeTruthy();
    expect(screen.getByText('Legacy settings')).toBeTruthy();
    expect(ai.getState().profiles[0]?.name).toBe('Local');
    expect(stepBackSettingsSubPage()).toBe(false);
    if (exit !== 'Settings Back') fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  }
});

test('ChatGPT preset accepts manual callback, displays the account and signs out', async () => {
  const list = vi.spyOn(getUnifiedAIService(), 'listModels').mockResolvedValue(['plan-model']);
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof oauth.exchangeChatGPTCode>>>();
  const submitCallbackUrl = vi.fn(() =>
    pending.resolve({
      provider: 'openai-chatgpt',
      clientId: 'oaiapp_test',
      accessToken: 'token',
      accountEmail: 'reader@example.org',
      planUsageGranted: true,
    }),
  );
  vi.spyOn(oauth, 'createChatGPTAuthSession').mockResolvedValue({
    authUrl: 'https://auth.openai.com/',
    redirectUri: 'http://127.0.0.1:1455/callback',
    promise: pending.promise,
    submitCallbackUrl,
    cancel: vi.fn(),
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
  render(<UnifiedAIHub />);
  fireEvent.change(screen.getByLabelText('Preset'), {
    target: { value: 'ChatGPT / Codex (OAuth)' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(screen.queryByLabelText('API Key', { selector: 'input' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Fetch Models' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByText('Sign in with ChatGPT'));
  fireEvent.click(await screen.findByText('Paste callback URL manually'));
  const url = 'http://127.0.0.1:1455/callback?code=c&state=s';
  fireEvent.change(screen.getByLabelText('Callback URL'), { target: { value: url } });
  fireEvent.click(screen.getByText('Complete Sign-In'));
  expect(await screen.findByText('reader@example.org')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'plan-model' })).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(1);
  expect(list.mock.calls[0]![0]).toMatchObject({ apiKey: '', oauth: { accessToken: 'token' } });
  expect(screen.getByLabelText('Default Model')).toHaveProperty('value', 'gpt-5-mini');
  expect(submitCallbackUrl).toHaveBeenCalledWith(url);
  expect(screen.getByText('Plan quota enabled')).toBeTruthy();
  fireEvent.click(screen.getByText('Sign out'));
  expect(await screen.findByText('Sign in with ChatGPT')).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Save'));
  expect(ai.getState().profiles[0]).toMatchObject({
    kind: 'openai-responses',
    apiKey: '',
    oauth: { provider: 'openai-chatgpt', clientId: 'oaiapp_test' },
  });
  expect(ai.getState().profiles[0]?.oauth?.accessToken).toBeUndefined();
});
test('adding a provider requires a name, HTTP(S) endpoint and model, and preserves zero values', () => {
  render(<UnifiedAIHub />);
  fireEvent.change(screen.getByLabelText('Preset'), { target: { value: 'Custom' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(screen.getByText('Add Provider')).toBeTruthy();
  expect(screen.queryByText('Customized')).toBeNull();
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toHaveProperty('disabled', true);
  expect(screen.getByText(/Enter a name, a valid/)).toBeTruthy();
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change('Kind', 'anthropic');
  expect(screen.getByLabelText('Base URL')).toHaveProperty(
    'placeholder',
    'https://api.anthropic.com',
  );
  change('Default Model', 'custom');
  for (const url of ['https://', 'ftp://example.org']) {
    change('Base URL', url);
    expect(save).toHaveProperty('disabled', true);
  }
  change('Base URL', 'https://example.org');
  change('Name', ' ');
  expect(save).toHaveProperty('disabled', true);
  change('Name', 'Test');
  change('Default Model', ' ');
  expect(save).toHaveProperty('disabled', true);
  change('Default Model', 'model');
  expect(save).toHaveProperty('disabled', false);
  expect(screen.queryByText(/Enter a name, a valid/)).toBeNull();
  fireEvent.click(screen.getByText('Advanced Settings'));
  change('Temperature', '0');
  expect(screen.getByText('Customized')).toBeTruthy();
  change('Custom Headers', 'X-Title=Readest');
  fireEvent.click(save);
  expect(ai.getState().profiles).toMatchObject([
    {
      name: 'Test',
      defaultModel: 'model',
      temperature: 0,
      customHeaders: { 'X-Title': 'Readest' },
    },
  ]);
  expect(screen.getByText('Model Routing')).toBeTruthy();
});

test('a successful test summarizes discovered models and saves the selected pill', async () => {
  const models = Array.from({ length: 10 }, (_, i) => `model-${i}`);
  vi.spyOn(getUnifiedAIService(), 'testConnection').mockResolvedValue({
    ok: true,
    latencyMs: 123,
    models,
  });
  editProvider();
  fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
  expect(screen.getByRole('button', { name: 'Testing…' })).toHaveProperty('disabled', true);
  expect((await screen.findByRole('status')).textContent).toBe(
    'Connection succeeded · 123 ms · 10 models found',
  );
  const pill = screen.getByRole('button', { name: 'model-9' });
  fireEvent.click(pill);
  expect(pill.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Default Model')).toHaveProperty('value', 'model-9');
  expect(ai.getState().profiles[0]?.defaultModel).toBe('m');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Model Routing')).toBeTruthy();
  expect(ai.getState().profiles[0]).toMatchObject({
    defaultModel: 'model-9',
    availableModels: models,
  });
});

test('fetches without a default, selects the first model and filters a large catalog', async () => {
  const models = Array.from({ length: 12 }, (_, i) => `relay-${i}`);
  const list = vi.spyOn(getUnifiedAIService(), 'listModels').mockResolvedValue(models);
  editProvider();
  const model = screen.getByLabelText('Default Model');
  fireEvent.change(model, { target: { value: '' } });
  const fetchButton = screen.getByRole('button', { name: 'Fetch Models' });
  expect(fetchButton).toHaveProperty('disabled', false);
  fireEvent.click(fetchButton);
  expect(screen.getByRole('button', { name: 'Fetching…' })).toHaveProperty('disabled', true);
  expect(list.mock.calls[0]![0]).toMatchObject({
    defaultModel: '',
    customHeaders: profile.customHeaders,
  });
  expect((await screen.findByRole('status')).textContent).toBe('12 models found');
  expect(model).toHaveProperty('value', 'relay-0');
  const picker = screen.getByRole('combobox', { name: 'Discovered Models' }) as HTMLSelectElement;
  fireEvent.change(screen.getByPlaceholderText('Filter models…'), {
    target: { value: 'RELAY-11' },
  });
  expect(Array.from(picker.options, (o) => o.value)).toEqual(['', 'relay-11']);
  expect(model).toHaveProperty('value', 'relay-0');
  fireEvent.change(picker, { target: { value: 'relay-11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(ai.getState().profiles[0]).toMatchObject({
    defaultModel: 'relay-11',
    availableModels: models,
  });
});

test('reports empty catalogs and probe errors without overwriting a manual model', async () => {
  vi.spyOn(getUnifiedAIService(), 'listModels')
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('HTTP 403'));
  editProvider();
  for (const message of ['No models returned by this provider', 'HTTP 403']) {
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Models' }));
    expect((await screen.findByRole('status')).textContent).toBe(message);
    expect(screen.getByLabelText('Default Model')).toHaveProperty('value', 'm');
  }
});

test('ignores a late catalog after the endpoint changes', async () => {
  const pending = Promise.withResolvers<string[]>();
  const list = vi.spyOn(getUnifiedAIService(), 'listModels').mockReturnValue(pending.promise);
  editProvider();
  fireEvent.click(screen.getByRole('button', { name: 'Fetch Models' }));
  fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'invalid' } });
  expect(list.mock.calls[0]![1]?.aborted).toBe(true);
  await act(async () => pending.resolve(['stale']));
  expect(screen.queryByRole('button', { name: 'stale' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Fetch Models' })).toHaveProperty('disabled', true);
});

test('large model lists use a native picker alongside the editable default model', () => {
  const models = Array.from({ length: 11 }, (_, i) => `model-${i}`);
  editProvider(models);
  expect(screen.queryByRole('button', { name: 'model-10' })).toBeNull();
  const picker = screen.getByRole('combobox', { name: 'Discovered Models' });
  expect(picker).toHaveProperty('value', '');
  fireEvent.change(picker, { target: { value: 'model-10' } });
  const model = screen.getByLabelText('Default Model') as HTMLInputElement;
  expect(model.value).toBe('model-10');
  expect(model.list?.options).toHaveLength(11);
  fireEvent.change(model, { target: { value: 'manual' } });
  expect(picker).toHaveProperty('value', '');
});

test('offers discovered alternatives after a failed generation test', async () => {
  vi.spyOn(getUnifiedAIService(), 'testConnection').mockResolvedValue({
    ok: false,
    latencyMs: 12,
    error: 'Unknown model',
    models: ['valid'],
  });
  editProvider();
  fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
  expect((await screen.findByRole('status')).textContent).toBe('Unknown model');
  expect(screen.getByLabelText('Default Model')).toHaveProperty('value', 'm');
  fireEvent.click(screen.getByRole('button', { name: 'valid' }));
  expect(screen.getByLabelText('Default Model')).toHaveProperty('value', 'valid');
});

test('connection failures show returned and thrown errors without old results', async () => {
  vi.spyOn(getUnifiedAIService(), 'testConnection')
    .mockResolvedValueOnce({ ok: false, latencyMs: 12, error: 'Invalid key' })
    .mockRejectedValueOnce(new Error('Network unavailable'));
  editProvider();
  for (const message of ['Invalid key', 'Network unavailable']) {
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect((await screen.findByRole('status')).textContent).toBe(message);
  }
});

test('hub persists provider thinking and independent overrides for all six tasks', () => {
  const state = ai.getState();
  state.upsertProfile(profile);
  for (const { task } of state.templates) {
    state.setTaskRoute(task, { primaryProfileId: 'a', fallbackChain: [] });
  }
  render(<UnifiedAIHub />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const provider = screen.getByLabelText('Thinking') as HTMLSelectElement;
  const levels = ['default', 'off', 'minimal', 'low', 'medium', 'high'];
  expect(Array.from(provider.options, (option) => option.value)).toEqual(levels);
  fireEvent.change(provider, { target: { value: 'low' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const controls = screen.getAllByLabelText('Thinking Depth') as HTMLSelectElement[];
  expect(controls).toHaveLength(6);
  for (const select of controls) {
    expect(Array.from(select.options, (option) => option.value)).toEqual(['', ...levels]);
    expect(select.value).toBe('');
  }
  fireEvent.change(controls[0]!, { target: { value: 'default' } });
  fireEvent.change(controls[1]!, { target: { value: 'high' } });
  expect(JSON.parse(localStorage.getItem('readest-ai-unified-settings')!).state).toMatchObject({
    profiles: [{ thinking: 'low' }],
    routes: { lookup: { thinking: 'default' }, translate_selection: { thinking: 'high' } },
  });
  fireEvent.change(controls[1]!, { target: { value: '' } });
  expect(ai.getState().routes.translate_selection?.thinking).toBeUndefined();
});

test('pasting Read Frog JSON imports profiles and immediately selects task routes', () => {
  render(<UnifiedAIHub />);
  fireEvent.click(screen.getByRole('button', { name: 'Import Read Frog Config' }));
  const paste = screen.getByPlaceholderText('Or paste Read Frog config JSON here…');
  fireEvent.change(paste, { target: { value: '{"private":' } });
  fireEvent.click(screen.getByText('Import JSON'));
  expect(screen.getByRole('status').textContent).toContain('Invalid Read Frog config');
  expect(screen.getByRole('status').textContent).not.toContain('private');
  expect(ai.getState().profiles).toEqual([]);
  const config = {
    providersConfig: [
      { id: 'cloud', name: 'Cloud', provider: 'deepseek', apiKey: '[REDACTED]' },
      { id: 'desk', name: 'Desk', provider: 'ollama', model: { model: 'gemma3' } },
    ],
    chat: { providerId: 'cloud' },
  };
  fireEvent.change(paste, { target: { value: JSON.stringify({ schemaVersion: 1, config }) } });
  fireEvent.click(screen.getByText('Import JSON'));
  expect(ai.getState().profiles.map((p) => p.id)).toEqual(['rf:cloud', 'rf:desk']);
  expect(screen.getByLabelText('Book Chat / RAG')).toHaveProperty('value', 'rf:cloud');
  expect(screen.getByLabelText('Word & Phrase Context Lookup')).toHaveProperty('value', 'rf:desk');
  expect(screen.getByRole('status').textContent).toMatch(/2.*6.*API keys/);
  expect(screen.queryByDisplayValue(JSON.stringify({ schemaVersion: 1, config }))).toBeNull();
});

test('choosing a Read Frog file imports it without a second click', async () => {
  render(<UnifiedAIHub />);
  fireEvent.click(screen.getByText('Import Read Frog Config'));
  const picker = screen.getByLabelText('Choose JSON File');
  const file = { text: async () => JSON.stringify([{ id: 'desk', provider: 'ollama' }]) };
  fireEvent.change(picker, { target: { files: [file] } });
  expect((await screen.findByRole('status')).textContent).toMatch(/1.*6/);
  expect(ai.getState().routes.grammar_analysis?.primaryProfileId).toBe('rf:desk');
});

test('shows profiles and independent task routes immediately, with optional model overrides', () => {
  ai.getState().upsertProfile({ ...profile, availableModels: ['fast', 'reasoner'] });
  ai.getState().upsertProfile({ ...profile, id: 'b', name: 'Translator' });
  ai.getState().upsertProfile({ ...profile, id: 'c', name: 'Analyst' });
  render(<UnifiedAIHub />);
  for (const title of ['Provider Profiles', 'Model Routing']) {
    expect(screen.getByText(title).closest('details:not([open])')).toBeNull();
  }
  for (const title of ['Prompt Templates', 'Privacy, Concurrency & Cache']) {
    expect(screen.getByText(title).closest('details')?.open).toBe(false);
  }
  const choose = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  choose('Word & Phrase Context Lookup', 'a');
  const override = screen.getByLabelText('Model Override') as HTMLInputElement;
  expect(override.placeholder).toBe('m');
  expect(override.list?.options[0]?.value).toBe('fast');
  fireEvent.change(override, { target: { value: 'fast' } });
  fireEvent.click(screen.getByRole('button', { name: 'Translator' }));
  choose('Selection & Paragraph Translation', 'b');
  choose('Syntax & Grammar Analysis', 'c');
  expect(ai.getState().routes).toMatchObject({
    lookup: { primaryProfileId: 'a', primaryModel: 'fast', fallbackChain: [{ profileId: 'b' }] },
    translate_selection: { primaryProfileId: 'b' },
    grammar_analysis: { primaryProfileId: 'c' },
  });
  choose('Syntax & Grammar Analysis', 'a');
  fireEvent.change(screen.getAllByLabelText('Model Override')[2]!, {
    target: { value: 'reasoner' },
  });
  expect(ai.getState().routes.grammar_analysis?.primaryModel).toBe('reasoner');
  expect(ai.getState().routes.lookup?.primaryModel).toBe('fast');
});
test('hub and sync controls update stores without persisting the passphrase', () => {
  render(
    <>
      <UnifiedAIHub />
      <LocalFirstSyncSection retry={vi.fn()} />
    </>,
  );
  fireEvent.click(screen.getByText('Privacy, Concurrency & Cache'));
  fireEvent.click(screen.getByText('Remember API Keys Locally'));
  expect(ai.getState().rememberApiKeysLocally).toBe(false);
  fireEvent.click(screen.getByText('Reader & Learning Settings'));
  expect(sync.getState().entitySyncPrefs.settings).toBe(false);
  fireEvent.click(screen.getByText('AES-256-GCM'));
  fireEvent.change(screen.getByLabelText('Passphrase for this session'), {
    target: { value: 'private-pass' },
  });
  expect(JSON.stringify(localStorage)).not.toContain('private-pass');
  act(() => sync.getState().setEncryption(false));
});
test('syntax labels only cached responses and renders structured vocabulary', async () => {
  ai.getState().upsertProfile({ ...profile, kind: 'openai-compatible' });
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'a', fallbackChain: [] });
  const word = { word: 'went', lemma: 'go', pos: 'verb', cefr: 'A1', contextualMeaning: 'left' };
  const content = JSON.stringify({
    naturalTranslation: '我走了',
    literalStructure: { subject: 'I', verb: 'went', object: '', coreMeaning: 'left' },
    clauses: [],
    grammarPoints: [],
    idiomsAndCollocations: [],
    keyVocabulary: [word],
  });
  const fetchMock = vi.fn(async (url: string) =>
    String(url).endsWith('/chat/completions')
      ? new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      : Response.json({}),
  );
  vi.stubGlobal('fetch', fetchMock);
  const save = vi.fn();
  const view = render(<SyntaxAnalysisView sentence='I went' targetLang='zh' onSaveWord={save} />);
  await screen.findByText('Reanalyze');
  expect(screen.queryByText('Cache hit')).toBeNull();
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenCalledWith(word);
  view.unmount();
  render(<SyntaxAnalysisView sentence='I went' targetLang='zh' onSaveWord={save} />);
  expect(await screen.findByText('Cache hit')).toBeTruthy();
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions')),
  ).toHaveLength(1);
});
