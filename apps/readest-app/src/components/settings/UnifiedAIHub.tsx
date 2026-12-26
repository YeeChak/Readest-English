import { type ReactNode, useEffect, useRef, useState } from 'react';
import { writeTextToClipboard } from '@/utils/clipboard';
import ThinkingSelect from '@/components/ThinkingSelect';
import { useTranslation } from '@/hooks/useTranslation';
import { isPublicEndpoint } from '@/services/ai/unified/publicProfile';
import { missingPrimary } from '@/services/ai/unified/providerError';
import {
  applyReadFrogConfigImport,
  type AIOAuthCredentials,
  createChatGPTAuthSession,
  revokeChatGPTSession,
  openAIResponsesModels,
  OPENAI_API_RESOURCE,
  builtInTemplates,
  getUnifiedAIService,
  useAIUnifiedStore,
  type AIProviderProfile as Profile,
  type AITaskType,
} from '@/services/ai/unified';
import { BoxedList, SettingLabel, SettingsSwitchRow, SettingsRow } from './primitives';
import SubPageHeader from './SubPageHeader';

const presets: Record<string, [Profile['kind'], string, string]> = {
  OpenAI: ['openai-compatible', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  'ChatGPT / Codex (OAuth)': ['openai-responses', OPENAI_API_RESOURCE, 'gpt-5-mini'],
  'OpenAI Responses': ['openai-responses', OPENAI_API_RESOURCE, 'gpt-5-mini'],
  DeepSeek: ['openai-compatible', 'https://api.deepseek.com/v1', 'deepseek-chat'],
  OpenRouter: ['openai-compatible', 'https://openrouter.ai/api/v1', 'openai/gpt-4o-mini'],
  SiliconFlow: ['openai-compatible', 'https://api.siliconflow.cn/v1', ''],
  'LM Studio': ['openai-compatible', 'http://localhost:1234/v1', ''],
  Custom: ['openai-compatible', '', ''],
  Anthropic: ['anthropic', 'https://api.anthropic.com', ''],
  'Google Gemini': ['gemini', 'https://generativelanguage.googleapis.com', ''],
  Ollama: ['ollama', 'http://localhost:11434', ''],
};
const input = 'eink-bordered input input-sm w-full min-w-0';
const select = 'eink-bordered select select-sm w-full min-w-0';
const controlSize = 'min-h-9 pointer-coarse:min-h-11';
const editorInput = `${input} ${controlSize}`;
const editorSelect = `${select} ${controlSize}`;
const field = 'flex min-w-0 flex-col gap-1.5';
const fieldGrid = 'grid grid-cols-1 gap-3 sm:grid-cols-2';
const providerPresets = {
  'openai-compatible': 'OpenAI',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  ollama: 'Ollama',
} satisfies Record<Profile['kind'], string>;

function validBaseUrl(value: string) {
  try {
    return /^https?:\/\//i.test(value) && !!new URL(value).hostname;
  } catch {
    return false;
  }
}

function DiscoveredModels({
  models,
  value,
  onSelect,
}: {
  models: string[];
  value: string;
  onSelect: (model: string) => void;
}) {
  const _ = useTranslation();
  const [filter, setFilter] = useState('');
  if (models.length > 10) {
    const query = filter.trim().toLowerCase();
    const matches = models.filter((model) => model.toLowerCase().includes(query));
    return (
      <div className={field}>
        <input
          type='search'
          dir='auto'
          className={editorInput}
          aria-label={_('Filter models…')}
          placeholder={_('Filter models…')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          className={editorSelect}
          aria-label={_('Discovered Models')}
          value={matches.includes(value) ? value : ''}
          onChange={(e) => onSelect(e.target.value)}
        >
          <option disabled value=''>
            {_('Discovered Models')}
          </option>
          {matches.map((model) => (
            <option key={model} value={model} dir='ltr'>
              {model}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <div role='group' aria-label={_('Discovered Models')} className='flex flex-wrap gap-2'>
      {models.map((model) => (
        <button
          key={model}
          type='button'
          dir='ltr'
          aria-pressed={value === model}
          className={`eink-bordered max-w-full rounded-md border px-2.5 py-1 text-xs break-all ${controlSize} ${value === model ? 'border-primary/50 bg-primary/10' : 'border-base-content/15'}`}
          onClick={() => onSelect(model)}
        >
          {model}
        </button>
      ))}
    </div>
  );
}

type ChatGPTSession = Awaited<ReturnType<typeof createChatGPTAuthSession>>;
function ChatGPTAccount({
  oauth,
  onChange,
}: {
  oauth: AIOAuthCredentials;
  onChange: (credentials: AIOAuthCredentials) => void;
}) {
  const _ = useTranslation();
  const [session, setSession] = useState<ChatGPTSession>();
  const [callback, setCallback] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  const button = 'btn btn-sm eink-bordered ' + controlSize;
  const signedIn = !!(oauth.accessToken || oauth.refreshToken);
  async function signIn() {
    setStarting(true);
    setError('');
    setCopied(false);
    setCallback('');
    const current = new AbortController();
    attempt.current = current;
    try {
      const auth = await createChatGPTAuthSession({ clientId: oauth.clientId });
      if (current.signal.aborted) auth.cancel();
      else {
        current.signal.addEventListener('abort', auth.cancel, { once: true });
        setSession(auth);
      }
      const credentials = await auth.promise;
      if (!current.signal.aborted) onChange(credentials);
    } catch (e) {
      if (!current.signal.aborted && !(e instanceof Error && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : _('ChatGPT sign-in failed.'));
    } finally {
      if (attempt.current === current) {
        attempt.current = null;
        setStarting(false);
        setSession(undefined);
        setCallback('');
      }
    }
  }
  return (
    <div className='eink-bordered space-y-2 rounded-lg border border-base-content/15 p-3 text-sm'>
      {starting ? (
        <>
          <p role='status'>{_('Waiting for browser sign-in…')}</p>
          <div className='flex flex-wrap gap-2'>
            <button
              type='button'
              className={button + ' btn-ghost'}
              onClick={() => attempt.current?.abort()}
            >
              {_('Cancel')}
            </button>
            {session && (
              <button
                type='button'
                className={button}
                onClick={async () => {
                  if (await writeTextToClipboard(session.authUrl)) setCopied(true);
                  else setError(_('Could not copy the sign-in link.'));
                }}
              >
                {copied ? _('Copied') : _('Copy sign-in link')}
              </button>
            )}
          </div>
          {session && (
            <details>
              <summary className='cursor-pointer py-2'>{_('Paste callback URL manually')}</summary>
              <div className='flex flex-wrap gap-2'>
                <input
                  className={editorInput + ' flex-[1_1_12rem] rtl:text-right'}
                  type='url'
                  dir='ltr'
                  autoComplete='off'
                  spellCheck={false}
                  aria-label={_('Callback URL')}
                  placeholder={session.redirectUri}
                  value={callback}
                  onChange={(e) => setCallback(e.target.value)}
                />
                <button
                  type='button'
                  disabled={!callback.trim()}
                  className={button + ' btn-contrast'}
                  onClick={() => {
                    setError('');
                    try {
                      session.submitCallbackUrl(callback.trim());
                    } catch (e) {
                      setError(e instanceof Error ? e.message : _('ChatGPT sign-in failed.'));
                    }
                  }}
                >
                  {_('Complete Sign-In')}
                </button>
              </div>
            </details>
          )}
        </>
      ) : signedIn ? (
        <>
          <div className='flex flex-wrap items-center gap-2'>
            <bdi className='break-all font-medium'>
              {oauth.accountEmail || _('Signed in with ChatGPT')}
            </bdi>
            {oauth.planUsageGranted === true && (
              <span className='rounded-full border border-base-content/20 px-2 py-1 text-xs'>
                {_('Plan quota enabled')}
              </span>
            )}
          </div>
          {oauth.planUsageGranted === false && (
            <p role='alert'>{_('Plan usage permission was not granted during sign-in.')}</p>
          )}
          <div className='flex flex-wrap gap-2'>
            <button type='button' className={button} onClick={signIn}>
              {_('Re-authorize')}
            </button>
            <button
              type='button'
              className={button + ' btn-ghost'}
              onClick={() => {
                setError('');
                onChange({ provider: 'openai-chatgpt', clientId: oauth.clientId });
                void revokeChatGPTSession(oauth);
              }}
            >
              {_('Sign out')}
            </button>
          </div>
        </>
      ) : (
        <>
          <button type='button' className={button + ' btn-contrast'} onClick={signIn}>
            {_('Sign in with ChatGPT')}
          </button>
          <p className='text-xs text-base-content/70'>
            {_('Uses your ChatGPT Plus/Pro subscription quota via official OpenAI OAuth.')}
          </p>
        </>
      )}
      {error && (
        <p role='alert' className='break-words text-error'>
          {error}
        </p>
      )}
    </div>
  );
}

function SessionAddressNotice({ address }: { address: string }) {
  const _ = useTranslation();
  const remember = useAIUnifiedStore((s) => s.rememberApiKeysLocally);
  return !remember && !isPublicEndpoint(address) ? (
    <p className='text-xs text-base-content bg-warning/20 p-2' role='status'>
      {_(
        'This provider address is session-only. After restarting, add it again or choose another provider.',
      )}
    </p>
  ) : null;
}

function Editor({
  initial,
  isNew,
  close,
}: {
  initial: Profile;
  isNew: boolean;
  close: () => void;
}) {
  const _ = useTranslation();
  const [draft, set] = useState(initial);
  const storedOAuth = useAIUnifiedStore((s) => s.profiles.find((p) => p.id === initial.id)?.oauth);
  const oauth =
    draft.oauth === initial.oauth && draft.oauth ? (storedOAuth ?? draft.oauth) : draft.oauth;
  const [lines, setLines] = useState(
    Object.entries(initial.customHeaders ?? {})
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
  );
  const [show, reveal] = useState(false);
  const [status, report] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, wait] = useState(false);
  const [probing, setProbing] = useState(false);
  const probe = useRef<AbortController | null>(null);
  useEffect(() => () => probe.current?.abort(), []);
  const profile = {
    ...draft,
    oauth,
    apiKey: oauth ? '' : draft.apiKey,
    customHeaders: Object.fromEntries(
      lines
        .split('\n')
        .filter((l) => l.indexOf('=') > 0)
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
    ),
  };
  const models = draft.availableModels ?? [];
  const canSave = !!draft.name.trim() && !!draft.defaultModel.trim() && validBaseUrl(draft.baseUrl);
  const parameters = [
    ['temperature', _('Temperature'), 0, 0.1],
    ['topP', _('Top-P'), 0, 0.1],
    ['maxTokens', _('Max Tokens'), 1, 1],
    ['timeoutMs', _('Timeout (ms)'), 1, 1],
  ] as const;
  const customized =
    draft.localOnly ||
    Object.keys(profile.customHeaders).length > 0 ||
    parameters.some(([key]) => draft[key] != null);

  function applyModels(availableModels: string[]) {
    set((current) => ({
      ...current,
      availableModels,
      defaultModel: current.defaultModel.trim() ? current.defaultModel : (availableModels[0] ?? ''),
    }));
  }

  function resetProbe() {
    probe.current?.abort();
    setProbing(false);
    report(null);
  }

  async function fetchModels(provider: Profile) {
    resetProbe();
    const controller = new AbortController();
    probe.current = controller;
    setProbing(true);
    try {
      const found = await getUnifiedAIService().listModels(provider, controller.signal);
      if (controller.signal.aborted) return;
      applyModels(found);
      report(
        found.length
          ? { ok: true, text: _('{{count}} models found', { count: found.length }) }
          : { ok: false, text: _('No models returned by this provider') },
      );
    } catch (e) {
      if (!controller.signal.aborted)
        report({
          ok: false,
          text: e instanceof Error && e.message ? e.message : _('Failed to fetch models'),
        });
    } finally {
      if (probe.current === controller) {
        probe.current = null;
        setProbing(false);
      }
    }
  }

  async function test() {
    report(null);
    wait(true);
    try {
      const result = await getUnifiedAIService().testConnection(profile);
      const discovered = result.models;
      if (discovered) applyModels(discovered);
      if (!result.ok || result.error) {
        report({ ok: false, text: result.error || _('Connection failed') });
        return;
      }
      const parts = [_('Connection succeeded'), `${result.latencyMs} ms`];
      if (discovered?.length && !result.modelsFromFallback) {
        parts.push(_('{{count}} models found', { count: discovered.length }));
      }
      report({ ok: true, text: parts.join(' · ') });
    } catch (e) {
      report({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      wait(false);
    }
  }
  return (
    <div className='my-4 min-w-0'>
      <SubPageHeader
        parentLabel={_('Provider Profiles')}
        currentLabel={isNew ? _('Add Provider') : draft.name.trim() || _('Edit Provider')}
        onBack={close}
        cutCurrentLabel
      />
      <fieldset disabled={busy} className='min-w-0 space-y-4'>
        <BoxedList title={_('Connection')}>
          <div className='space-y-3 py-3 pe-4' onChange={resetProbe}>
            <div className={fieldGrid}>
              <label className={field}>
                <SettingLabel>{_('Name')}</SettingLabel>
                <input
                  className={editorInput}
                  placeholder={_('My OpenAI')}
                  value={draft.name}
                  onChange={(e) => set({ ...draft, name: e.target.value })}
                />
              </label>
              <label className={field}>
                <SettingLabel>{_('Kind')}</SettingLabel>
                <select
                  className={editorSelect}
                  value={draft.kind}
                  onChange={(e) =>
                    set({ ...draft, kind: e.target.value as Profile['kind'], oauth: undefined })
                  }
                >
                  {Object.entries(providerPresets).map(([kind, name]) => (
                    <option key={kind} value={kind}>
                      {kind === 'openai-compatible'
                        ? _('OpenAI-compatible')
                        : kind === 'openai-responses'
                          ? _('OpenAI Responses')
                          : name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={field}>
              <SettingLabel>{_('Base URL')}</SettingLabel>
              <input
                dir='ltr'
                type='url'
                className={editorInput + ' rtl:text-right'}
                placeholder={presets[providerPresets[draft.kind]]?.[1]}
                value={draft.baseUrl}
                readOnly={!!oauth}
                onChange={(e) => set({ ...draft, baseUrl: e.target.value })}
              />
            </label>
            <SessionAddressNotice address={draft.baseUrl} />
            {draft.kind === 'openai-responses' && (
              <label className={field}>
                <SettingLabel>{_('Authentication')}</SettingLabel>
                <select
                  className={editorSelect}
                  value={oauth ? 'oauth' : 'key'}
                  onChange={(e) => {
                    if (e.target.value === 'oauth')
                      set({
                        ...draft,
                        baseUrl: OPENAI_API_RESOURCE,
                        oauth: storedOAuth ?? { provider: 'openai-chatgpt' },
                      });
                    else set({ ...draft, oauth: undefined });
                  }}
                >
                  <option value='key'>{_('API Key')}</option>
                  <option value='oauth'>{_('ChatGPT Subscription (OAuth)')}</option>
                </select>
              </label>
            )}
            {oauth ? (
              <ChatGPTAccount
                oauth={oauth}
                onChange={(credentials) => {
                  set((current) => ({ ...current, oauth: credentials }));
                  if (credentials.accessToken || credentials.refreshToken) {
                    void fetchModels({ ...profile, oauth: credentials });
                    return;
                  }
                  resetProbe();
                  const store = useAIUnifiedStore.getState();
                  const saved = store.profiles.find((p) => p.id === initial.id);
                  if (saved?.oauth && saved.oauth.clientId === credentials.clientId)
                    store.upsertProfile({ ...saved, oauth: credentials });
                }}
              />
            ) : (
              <div className={field}>
                <SettingLabel as='label' htmlFor='provider-api-key'>
                  {_('API Key')}
                </SettingLabel>
                <div className='flex items-center gap-2'>
                  <input
                    id='provider-api-key'
                    dir='ltr'
                    autoComplete='off'
                    type={show ? 'text' : 'password'}
                    className={editorInput + ' flex-1 rtl:text-right'}
                    placeholder={
                      draft.kind === 'ollama' ? _('Optional for local Ollama') : undefined
                    }
                    value={draft.apiKey}
                    onChange={(e) => set({ ...draft, apiKey: e.target.value })}
                  />
                  <button
                    type='button'
                    className={`btn btn-sm btn-ghost shrink-0 border border-base-content/15 ${controlSize}`}
                    onClick={() => reveal(!show)}
                  >
                    {show ? _('Hide') : _('Show key')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </BoxedList>

        <BoxedList title={_('Model & Thinking')}>
          <div className='space-y-3 py-3 pe-4'>
            <div className={fieldGrid}>
              <div className={field}>
                <SettingLabel as='label' htmlFor='provider-default-model'>
                  {_('Default Model')}
                </SettingLabel>
                <div className='flex flex-wrap items-center gap-2'>
                  <input
                    id='provider-default-model'
                    dir='ltr'
                    className={editorInput + ' flex-[1_1_8rem] rtl:text-right'}
                    list='discovered-models'
                    value={draft.defaultModel}
                    onChange={(e) => set({ ...draft, defaultModel: e.target.value })}
                  />
                  <button
                    type='button'
                    className={`btn btn-sm eink-bordered ${controlSize}`}
                    disabled={
                      busy ||
                      probing ||
                      !validBaseUrl(draft.baseUrl) ||
                      !!(oauth && !oauth.accessToken && !oauth.refreshToken)
                    }
                    onClick={() => void fetchModels(profile)}
                  >
                    {probing ? _('Fetching…') : _('Fetch Models')}
                  </button>
                </div>
              </div>
              <label className={field + ' [&>select]:min-h-9 pointer-coarse:[&>select]:min-h-11'}>
                <SettingLabel>{_('Thinking')}</SettingLabel>
                <ThinkingSelect
                  mode='provider'
                  value={draft.thinking}
                  onChange={(thinking) => set({ ...draft, thinking })}
                />
              </label>
            </div>
            <datalist id='discovered-models'>
              {models.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
            {models.length > 0 && (
              <DiscoveredModels
                models={models}
                value={draft.defaultModel}
                onSelect={(defaultModel) => set({ ...draft, defaultModel })}
              />
            )}
          </div>
        </BoxedList>

        <details
          className='eink-bordered rounded-xl border border-base-content/15 bg-base-200/40'
          onChange={resetProbe}
        >
          <summary className='min-h-9 cursor-pointer px-4 py-3 pointer-coarse:min-h-11'>
            {_('Advanced Settings')}
            {customized && (
              <span className='ms-2 text-xs text-base-content/60'>{_('Customized')}</span>
            )}
          </summary>
          <div className='space-y-3 px-4 pb-3'>
            <div className={fieldGrid}>
              {parameters.map(([key, label, min, step]) => (
                <label key={key} className={field}>
                  <SettingLabel>{label}</SettingLabel>
                  <input
                    type='number'
                    min={min}
                    step={step}
                    placeholder={_('Auto')}
                    className={editorInput}
                    value={draft[key] ?? ''}
                    onChange={(e) =>
                      set({
                        ...draft,
                        [key]: e.target.value === '' ? undefined : e.target.valueAsNumber,
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <div className={field}>
              <SettingLabel as='label' htmlFor='provider-headers'>
                {_('Custom Headers')}
              </SettingLabel>
              <textarea
                id='provider-headers'
                dir='ltr'
                rows={3}
                aria-describedby='provider-headers-hint'
                className='eink-bordered textarea w-full font-mono text-xs rtl:text-right'
                placeholder='X-Title=Readest'
                value={lines}
                onChange={(e) => setLines(e.target.value)}
              />
              <p id='provider-headers-hint' className='text-xs text-base-content/60'>
                {_('One key=value header per line')}
              </p>
            </div>
          </div>
          <div className='border-t border-base-content/10 ps-4'>
            <SettingsSwitchRow
              label={_('Local only')}
              checked={!!draft.localOnly}
              onChange={() => set({ ...draft, localOnly: !draft.localOnly })}
            />
          </div>
        </details>
      </fieldset>

      {status && (
        <p
          role='status'
          className={`eink-bordered mt-4 max-h-24 overflow-auto rounded-lg border px-3 py-2 text-sm break-words ${status.ok ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-error/30 bg-error/10 text-error'}`}
        >
          {status.text}
        </p>
      )}
      <div className='flex flex-wrap items-center justify-between gap-2 pt-2'>
        <button
          type='button'
          className={`btn btn-sm ${controlSize}`}
          disabled={busy || probing}
          onClick={test}
        >
          {busy ? _('Testing…') : _('Test Connection')}
        </button>
        <div className='ms-auto flex items-center gap-2'>
          <button type='button' className={`btn btn-sm btn-ghost ${controlSize}`} onClick={close}>
            {_('Cancel')}
          </button>
          <button
            type='button'
            className={`btn btn-primary btn-sm ${controlSize}`}
            disabled={busy || !canSave}
            onClick={() => {
              useAIUnifiedStore.getState().upsertProfile(profile);
              close();
            }}
          >
            {_('Save')}
          </button>
        </div>
      </div>
      {!canSave && (
        <p className='mt-1 text-end text-xs text-base-content/60'>
          {_('Enter a name, a valid HTTP(S) base URL and a default model to save.')}
        </p>
      )}
    </div>
  );
}

function ReadFrogImport({ onImported }: { onImported: () => void }) {
  const _ = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [json, setJson] = useState('');
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);

  function toggle() {
    setJson('');
    setMessage('');
    setExpanded(!expanded);
  }

  function importConfig(text: string) {
    try {
      const { importedCount, routedTasks, missingApiKeys } = applyReadFrogConfigImport(text);
      if (!importedCount) {
        setMessage(_('No configured AI providers found in this Read Frog export.'));
        return;
      }
      setJson('');
      setExpanded(false);
      onImported();
      const counts = `${_('Profiles imported')} ${importedCount} · ${_('Tasks automatically assigned')} ${routedTasks.length}`;
      setMessage(
        missingApiKeys
          ? counts +
              '. ' +
              _(
                'Some API keys were missing from the export. Export again with Include API Keys checked, or select Edit to enter them.',
              )
          : counts,
      );
    } catch {
      setMessage(_('Invalid Read Frog config. Check the JSON and try again.'));
    }
  }

  async function importFile(file: File) {
    setReading(true);
    try {
      importConfig(await file.text());
    } catch {
      setMessage(_('Could not read the JSON file. Please try again.'));
    } finally {
      setReading(false);
    }
  }

  return (
    <>
      <button
        type='button'
        className='btn btn-sm btn-outline'
        disabled={reading}
        aria-expanded={expanded}
        onClick={toggle}
      >
        {_('Import Read Frog Config')}
      </button>
      {expanded && (
        <fieldset disabled={reading} className='min-w-0 basis-full space-y-2'>
          <p className='text-xs text-base-content/70'>
            {_(
              'In Read Frog: Settings → Preferences → Manual Config Sync → Export Config (check Include API Keys).',
            )}
          </p>
          <div className='flex flex-wrap items-center gap-2'>
            <label className='btn btn-sm btn-outline focus-within:outline'>
              {_('Choose JSON File')}
              <input
                type='file'
                accept='.json,application/json'
                className='sr-only'
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) void importFile(file);
                }}
              />
            </label>
            <textarea
              className='eink-bordered textarea textarea-sm min-w-0 flex-[1_1_14rem]'
              dir='ltr'
              rows={2}
              autoComplete='off'
              spellCheck={false}
              aria-label={_('Or paste Read Frog config JSON here…')}
              placeholder={_('Or paste Read Frog config JSON here…')}
              value={json}
              onChange={(e) => setJson(e.target.value)}
            />
            <button
              type='button'
              className='btn btn-primary btn-sm'
              disabled={!json.trim()}
              onClick={() => importConfig(json)}
            >
              {_('Import JSON')}
            </button>
            <button type='button' className='eink-bordered btn btn-sm' onClick={toggle}>
              {_('Cancel')}
            </button>
          </div>
        </fieldset>
      )}
      {message && (
        <p role='status' className='basis-full text-xs'>
          {message}
        </p>
      )}
    </>
  );
}

export default function UnifiedAIHub({ children }: { children?: ReactNode }) {
  const _ = useTranslation();
  const tasks: Record<AITaskType, [string, string]> = {
    lookup: [
      _('Word & Phrase Context Lookup'),
      _('Choose a fast model for quick definitions in context.'),
    ],
    translate_selection: [
      _('Selection & Paragraph Translation'),
      _('Translate selected sentences or paragraphs in the popup.'),
    ],
    bilingual_inline: [
      _('Bilingual Parallel Reading'),
      _('Show translations alongside the original text.'),
    ],
    grammar_analysis: [
      _('Syntax & Grammar Analysis'),
      _('Choose a reasoning model for complex sentences.'),
    ],
    full_text_translate: [
      _('Full-Text / Chapter Translation'),
      _('Use a model that can handle long passages.'),
    ],
    chat_rag: [_('Book Chat / RAG'), _('Answer questions using passages from the book.')],
  };
  const s = useAIUnifiedStore();
  const [edit, open] = useState<Profile>();
  const [preset, choose] = useState('OpenAI');
  const [task, change] = useState<AITaskType>('translate_selection');
  const original = builtInTemplates.find((t) => t.task === task)!;
  const template =
    s.templates.find(
      (t) => t.id === (s.routes[task]?.promptTemplateId ?? task) && t.task === task,
    ) ?? original;
  const [cache, status] = useState('');
  if (edit) {
    const isNew = !s.profiles.some((p) => p.id === edit.id);
    return <Editor initial={edit} isNew={isNew} close={() => open(undefined)} />;
  }
  return (
    <div className='my-4 w-full min-w-0 space-y-4 text-sm'>
      <BoxedList
        title={_('Provider Profiles')}
        description={_(
          'Add multiple AI providers (OpenAI, DeepSeek, Anthropic, Gemini, Ollama, etc.) and assign different models to each reading task below.',
        )}
      >
        {s.profiles.map((p) => (
          <div key={p.id} className='flex flex-wrap items-center justify-between gap-2 p-3'>
            <div className='min-w-0 flex-[1_1_14rem] break-all'>
              <p className='font-medium'>{p.name}</p>
              <p className='text-xs text-base-content/70'>
                {p.kind === 'openai-compatible'
                  ? _('OpenAI-compatible')
                  : p.kind === 'openai-responses'
                    ? _('OpenAI Responses')
                    : p.kind}{' '}
                · {p.defaultModel}
                {p.oauth && (
                  <>
                    {' '}
                    · {_('ChatGPT OAuth')}
                    {p.oauth.accessToken && p.oauth.accountEmail && (
                      <>
                        {' '}
                        · <bdi>{p.oauth.accountEmail}</bdi>
                      </>
                    )}
                  </>
                )}
              </p>
              <SessionAddressNotice address={p.baseUrl} />
            </div>
            <div className='flex flex-wrap items-center gap-1'>
              <input
                type='checkbox'
                aria-label={_('Enabled')}
                className='toggle'
                checked={p.enabled}
                onChange={() => s.upsertProfile({ ...p, enabled: !p.enabled })}
              />
              <button type='button' className='btn btn-xs' onClick={() => open(p)}>
                {_('Edit')}
              </button>
              <button
                type='button'
                className='btn btn-xs text-error'
                onClick={() => s.deleteProfile(p.id)}
              >
                {_('Delete')}
              </button>
            </div>
          </div>
        ))}
        <div className='flex flex-wrap gap-2 p-3'>
          <select
            aria-label={_('Preset')}
            className={select + ' flex-[1_1_9rem]'}
            value={preset}
            onChange={(e) => choose(e.target.value)}
          >
            {Object.keys(presets).map((k) => (
              <option key={k} value={k}>
                {k === 'Custom'
                  ? _('Custom')
                  : k === 'OpenAI Responses'
                    ? _('OpenAI Responses')
                    : k}
              </option>
            ))}
          </select>
          <button
            type='button'
            className='btn btn-sm'
            onClick={() => {
              const [kind, baseUrl, defaultModel] = presets[preset]!;
              open({
                id: crypto.randomUUID(),
                name: preset,
                ...(preset === 'ChatGPT / Codex (OAuth)' && {
                  oauth: { provider: 'openai-chatgpt' },
                  availableModels: [...openAIResponsesModels],
                }),
                baseUrl,
                defaultModel,
                kind,
                apiKey: '',
                enabled: true,
                localOnly: kind === 'ollama' || preset === 'LM Studio',
                updatedAt: Date.now(),
              });
            }}
          >
            {_('Add')}
          </button>
          <ReadFrogImport onImported={() => open(undefined)} />
        </div>
      </BoxedList>
      <BoxedList title={_('Model Routing')}>
        {(Object.keys(tasks) as AITaskType[]).map((t) => {
          const r = s.routes[t];
          const primary = s.profiles.find((p) => p.id === r?.primaryProfileId);
          const [label, hint] = tasks[t];
          return (
            <div key={t} className='space-y-2 p-3'>
              <label className='block font-medium' htmlFor={`provider-${t}`}>
                {label}
              </label>
              <p id={`hint-${t}`} className='text-xs text-base-content/70'>
                {hint}
              </p>
              <select
                id={`provider-${t}`}
                aria-describedby={`hint-${t}`}
                className={select}
                value={r?.primaryProfileId ?? ''}
                onChange={(e) =>
                  s.setTaskRoute(
                    t,
                    e.target.value
                      ? {
                          ...r,
                          primaryProfileId: e.target.value,
                          primaryModel: undefined,
                          fallbackChain:
                            r?.fallbackChain.filter((f) => f.profileId !== e.target.value) ?? [],
                        }
                      : undefined,
                  )
                }
              >
                <option value=''>{_('Off')}</option>
                {r && !primary && (
                  <option value={r.primaryProfileId} disabled>
                    {_(missingPrimary)}
                  </option>
                )}
                {s.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {r && (
                <>
                  <div className='grid gap-2 sm:grid-cols-2'>
                    <label className='min-w-0 text-xs'>
                      {_('Model Override')}
                      <input
                        className={input}
                        list={`models-${t}`}
                        placeholder={primary?.defaultModel}
                        value={r.primaryModel ?? ''}
                        onChange={(e) =>
                          s.setTaskRoute(t, { ...r, primaryModel: e.target.value || undefined })
                        }
                      />
                    </label>
                    <label className='min-w-0 text-xs'>
                      {_('Thinking Depth')}
                      <ThinkingSelect
                        mode='route'
                        value={r.thinking}
                        providerThinking={primary?.thinking}
                        onChange={(thinking) => s.setTaskRoute(t, { ...r, thinking })}
                      />
                    </label>
                  </div>
                  <datalist id={`models-${t}`}>
                    {primary?.availableModels?.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                  {s.profiles.length > 1 && (
                    <div className='flex flex-wrap items-center gap-2 text-xs'>
                      {_('Fallbacks')}
                      {s.profiles
                        .filter((p) => p.id !== r.primaryProfileId)
                        .map((p) => {
                          const i = r.fallbackChain.findIndex((f) => f.profileId === p.id);
                          return (
                            <button
                              key={p.id}
                              type='button'
                              aria-pressed={i >= 0}
                              className={'btn btn-xs ' + (i >= 0 ? 'btn-primary' : '')}
                              onClick={() =>
                                s.setTaskRoute(t, {
                                  ...r,
                                  fallbackChain:
                                    i >= 0
                                      ? r.fallbackChain.filter((f) => f.profileId !== p.id)
                                      : [...r.fallbackChain, { profileId: p.id }],
                                })
                              }
                            >
                              {i >= 0 ? i + 1 + '. ' : ''}
                              {p.name}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </BoxedList>
      <details className='rounded-xl bg-base-200/50 p-3'>
        <summary className='cursor-pointer font-semibold'>{_('Prompt Templates')}</summary>
        <div className='mt-3 space-y-2 break-words'>
          <select
            className={select}
            aria-label={_('Task')}
            value={task}
            onChange={(e) => change(e.target.value as AITaskType)}
          >
            {builtInTemplates.map((t) => (
              <option key={t.task} value={t.task}>
                {tasks[t.task][0]}
              </option>
            ))}
          </select>
          <small>
            {
              '{{text}} {{context}} {{bookTitle}} {{bookAuthor}} {{sourceLang}} {{targetLang}} {{mode}} {{proficiencyLevel}}'
            }
          </small>
          {(['system', 'user'] as const).map((k) => (
            <label className='block' key={k}>
              {k === 'system' ? _('System prompt') : _('User prompt')}
              <textarea
                className='textarea w-full'
                rows={4}
                value={template[k]}
                onChange={(e) => s.upsertTemplate({ ...template, [k]: e.target.value })}
              />
            </label>
          ))}
          <button
            type='button'
            className='btn btn-sm'
            onClick={() => s.upsertTemplate({ ...original, id: template.id })}
          >
            {_('Reset to Default')}
          </button>
        </div>
      </details>
      <details className='rounded-xl bg-base-200/50 p-3'>
        <summary className='cursor-pointer font-semibold'>
          {_('Privacy, Concurrency & Cache')}
        </summary>
        <BoxedList className='mt-3'>
          <SettingsSwitchRow
            label={_('Local-Only Privacy Mode')}
            description={_('Only Ollama or marked local providers on loopback and LAN addresses.')}
            checked={s.privacyMode === 'local-only'}
            onChange={() =>
              s.configure({ privacyMode: s.privacyMode === 'standard' ? 'local-only' : 'standard' })
            }
          />
          <SettingsSwitchRow
            label={_('Remember API Keys Locally')}
            description={_(
              'Stores API keys, headers and OAuth tokens in plain text on this device. Turn off for session-only use on shared devices.',
            )}
            checked={s.rememberApiKeysLocally}
            onChange={() => s.configure({ rememberApiKeysLocally: !s.rememberApiKeysLocally })}
          />
          <SettingsSwitchRow
            label={_('Background Chapter Pre-Translation')}
            checked={s.enablePretranslation}
            onChange={() => s.configure({ enablePretranslation: !s.enablePretranslation })}
          />
          {(
            ['maxConcurrentRequests', 'pretranslationConcurrency', 'dailyTokenBudget'] as const
          ).map((k, i) => (
            <SettingsRow
              key={k}
              label={_(
                ['Max Concurrent Requests', 'Background concurrency', 'Daily Token Budget'][i]!,
              )}
            >
              <input
                type='number'
                className='input input-sm w-24'
                min={1}
                placeholder={_('Unlimited')}
                value={s[k] ?? ''}
                onChange={(e) =>
                  s.configure({
                    [k]:
                      !e.target.value && i === 2
                        ? undefined
                        : Math.max(1, Math.floor(Number(e.target.value))),
                  })
                }
              />
            </SettingsRow>
          ))}
        </BoxedList>
        <div className='mt-3 flex flex-wrap items-center gap-2 text-xs'>
          {Object.entries(s.usage).map(([k, v], i) => (
            <span key={k}>
              {_(['Requests', 'Cache Hits', 'Dedup Hits', 'Fallbacks', 'Est. Tokens'][i]!)} {v}
            </span>
          ))}
          <button type='button' className='btn btn-xs' onClick={s.resetUsage}>
            {_('Reset')}
          </button>
          <button
            type='button'
            className='btn btn-xs'
            onClick={() =>
              getUnifiedAIService()
                .cache.clear()
                .then(
                  () => status(_('Cleared')),
                  () => status(_('Failed')),
                )
            }
          >
            {_('Clear AI Cache')}
          </button>
          {cache}
        </div>
      </details>
      {children}
    </div>
  );
}
