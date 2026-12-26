import { afterEach, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign, webcrypto } from 'node:crypto';
import {
  buildChatGPTAuthorizeUrl,
  createChatGPTAuthSession,
  parseChatGPTCallbackUrl,
  exchangeChatGPTCode,
  ensureValidChatGPTToken,
  decodeJwtPayload,
  getOrCreateChatGPTHostId,
  revokeChatGPTSession,
  CHATGPT_PLAN_SCOPE,
} from '@/services/ai/unified/chatgptOAuth';
import { useAIUnifiedStore as store } from '@/store/aiUnifiedStore';
import type { AIProviderProfile } from '@/services/ai/unified/types';
import { completeProvider } from '@/services/ai/unified/providers';

const redirectUri = 'http://127.0.0.1:1455/callback';
const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: native.listen }));
const clientId = 'oaiapp_test';
vi.mock('@/i18n/i18n', () => ({ default: { language: 'en' } }));
const profile: AIProviderProfile = {
  id: 'chat',
  name: 'ChatGPT',
  kind: 'openai-responses',
  apiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-5-mini',
  updatedAt: 0,
  enabled: true,
  oauth: {
    provider: 'openai-chatgpt',
    clientId,
    refreshToken: 'old-refresh',
    accessToken: 'old-access',
    accountEmail: 'test@example.org',
    planUsageGranted: true,
  },
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  store.setState(store.getInitialState(), true);
  localStorage.clear();
});

it('binds the browser callback to the PKCE attempt and verifies the signed ID token', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const open = vi.fn();
  const session = await createChatGPTAuthSession({ onOpenUrl: open });
  expect(open).toHaveBeenCalledWith(session.authUrl);
  expect(session.redirectUri).toBe(redirectUri);
  const params = new URL(session.authUrl).searchParams;
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const jwt =
    encode({ alg: 'RS256', kid: 'test' }) +
    '.' +
    encode({
      sub: 'account',
      iss: 'https://auth.openai.com',
      aud: clientId,
      exp: Date.now() / 1000 + 600,
      nonce: params.get('nonce'),
      name: '读者',
    });
  const id_token = jwt + '.' + sign('sha256', Buffer.from(jwt), privateKey).toString('base64url');
  const mock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ id_token, access_token: 'access', scope: CHATGPT_PLAN_SCOPE }),
    )
    .mockResolvedValueOnce(
      Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] }),
    );
  vi.stubGlobal('fetch', mock);
  const query = '?code=code&state=' + params.get('state') + '&client_id=' + clientId;
  expect(() => session.submitCallbackUrl('https://wrong.test/callback' + query)).toThrow(
    /callback URL/,
  );
  session.submitCallbackUrl(redirectUri + query);
  session.submitCallbackUrl(redirectUri + query);
  await expect(session.promise).resolves.toMatchObject({
    clientId,
    accountName: '读者',
    planUsageGranted: true,
  });
  const form = new URLSearchParams(mock.mock.calls[0]![1].body);
  expect(form.get('client_id')).toBe(clientId);
  expect(form.get('code_verifier')).toHaveLength(86);
  expect(mock).toHaveBeenCalledTimes(2);
});
it.each([
  'cancel',
  'denied',
])('cleans up native loopback and event listener on %s', async (action) => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
  native.invoke.mockResolvedValue(32123);
  const unlisten = vi.fn();
  native.listen.mockResolvedValue(unlisten);
  const session = await createChatGPTAuthSession({ clientId, onOpenUrl: vi.fn() });
  expect(session.redirectUri).toBe('http://127.0.0.1:32123/callback');
  expect(native.listen).toHaveBeenCalledWith('redirect_uri', expect.any(Function));
  if (action === 'cancel') session.cancel();
  else
    native.listen.mock.calls[0]![1]({
      payload:
        session.redirectUri +
        '?error=access_denied&state=' +
        new URL(session.authUrl).searchParams.get('state'),
    });
  await expect(session.promise).rejects.toThrow(action === 'cancel' ? /abort/i : /access_denied/);
  expect(native.invoke).toHaveBeenCalledWith('cancel_server', { port: 32123 });
  expect(unlisten).toHaveBeenCalledOnce();
});
it('registers once with a stable host and uses the issued client on return', () => {
  const hostId = getOrCreateChatGPTHostId();
  expect(hostId).toMatch(/^urn:uuid:/);
  expect(getOrCreateChatGPTHostId()).toBe(hostId);
  const args = { redirectUri, codeChallenge: 'challenge', state: 's', nonce: 'n', hostId };
  const first = new URL(buildChatGPTAuthorizeUrl(args));
  expect(first.origin + first.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
  expect(Object.fromEntries(first.searchParams)).toMatchObject({
    client_id: 'dynamic_agent_client',
    agent_name_hint: 'Readest',
    ext_agent_host_id: hostId,
    code_challenge_method: 'S256',
    state: 's',
    nonce: 'n',
    redirect_uri: redirectUri,
    resource: 'https://api.openai.com/v1',
  });
  const returning = new URL(buildChatGPTAuthorizeUrl({ ...args, clientId })).searchParams;
  expect(returning.get('client_id')).toBe(clientId);
  expect(returning.has('agent_name_hint')).toBe(false);
});
it('checks the state, issuer, code and callback errors', () => {
  const url = redirectUri + '?code=c&client_id=' + clientId + '&state=s';
  expect(parseChatGPTCallbackUrl(url + '&iss=https://auth.openai.com', 's')).toEqual({
    code: 'c',
    clientId,
  });
  expect(() => parseChatGPTCallbackUrl(url, 'bad')).toThrow(/state/i);
  expect(() => parseChatGPTCallbackUrl(url + '&iss=https://example.org', 's')).toThrow(/issuer/i);
  expect(() => parseChatGPTCallbackUrl(redirectUri + '?state=s&error=access_denied', 's')).toThrow(
    /access_denied/,
  );
  expect(decodeJwtPayload('bad')).toEqual({});
});
it.each([
  [CHATGPT_PLAN_SCOPE, true],
  ['openid', false],
  [undefined, undefined],
] as const)('exchanges code with scope %s', async (scope, granted) => {
  const id_token =
    'a.' +
    btoa(JSON.stringify({ name: 'Reader', email: 'me@example.org' })).replace(/=+$/, '') +
    '.z';
  const mock = vi.fn().mockResolvedValue(
    Response.json({
      client_id: clientId,
      access_token: 'access',
      refresh_token: 'refresh',
      scope,
      id_token,
    }),
  );
  vi.stubGlobal('fetch', mock);
  const tokens = await exchangeChatGPTCode({
    code: 'c',
    codeVerifier: 'verifier',
    redirectUri,
    clientId,
  });
  expect(tokens).toMatchObject({
    clientId,
    accountEmail: 'me@example.org',
    accountName: 'Reader',
    accessToken: 'access',
    refreshToken: 'refresh',
  });
  expect(tokens.planUsageGranted).toBe(granted);
  expect(new URLSearchParams(mock.mock.calls[0]![1].body).get('code_verifier')).toBe('verifier');
});
it('keeps plan requests compatible after rotating credentials', async () => {
  store.getState().upsertProfile(profile);
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ access_token: 'rotated' }))
    .mockResolvedValueOnce(Response.json({ output_text: 'OK' }));
  vi.stubGlobal('fetch', mock);
  await completeProvider(
    { ...profile, thinking: 'high', temperature: 0.2, topP: 0.8, maxTokens: 512 },
    { system: ' rules ', user: 'hello' },
  );
  expect(JSON.parse(mock.mock.calls[1]![1].body)).toEqual({
    model: 'gpt-5-mini',
    instructions: 'rules',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
    stream: true,
    store: false,
    reasoning: { effort: 'high' },
  });
});
it('shares a rotating refresh, preserves account metadata and reuses valid tokens', async () => {
  store.getState().upsertProfile(profile);
  const mock = vi
    .fn()
    .mockResolvedValue(Response.json({ access_token: 'new', refresh_token: 'rotated' }));
  vi.stubGlobal('fetch', mock);
  expect(
    await Promise.all([ensureValidChatGPTToken(profile), ensureValidChatGPTToken(profile)]),
  ).toEqual(['new', 'new']);
  const saved = store.getState().profiles[0]!;
  expect(saved.oauth).toMatchObject({
    ...profile.oauth,
    accessToken: 'new',
    refreshToken: 'rotated',
  });
  expect(await ensureValidChatGPTToken(saved)).toBe('new');
  expect(mock).toHaveBeenCalledTimes(1);
});
it('stops inference if the new grant explicitly drops plan access', async () => {
  store.getState().upsertProfile(profile);
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ access_token: 'restricted', scope: 'openid' })),
  );
  await expect(ensureValidChatGPTToken(profile)).rejects.toMatchObject({ status: 403 });
  expect(store.getState().profiles[0]?.oauth?.planUsageGranted).toBe(false);
});
it('requires a new sign-in when refresh is rejected', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 400 })));
  await expect(ensureValidChatGPTToken(profile)).rejects.toMatchObject({ status: 401 });
  await expect(ensureValidChatGPTToken({ ...profile, oauth: undefined })).rejects.toMatchObject({
    status: 401,
  });
});
it('does not restore a signed out session after an in-flight refresh', async () => {
  store.getState().upsertProfile(profile);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ access_token: 'late' })));
  const refreshing = ensureValidChatGPTToken(profile);
  store.getState().upsertProfile({ ...profile, oauth: { provider: 'openai-chatgpt', clientId } });
  await refreshing.catch(() => {});
  expect(store.getState().profiles[0]?.oauth?.accessToken).toBeUndefined();
});
it('clears locally even if revocation fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  expect(await revokeChatGPTSession(profile.oauth)).toEqual({
    provider: 'openai-chatgpt',
    clientId,
  });
});
it('redacts public sync, rejects imported secrets and remembers only metadata when disabled', () => {
  const s = store.getState();
  s.upsertProfile(profile);
  expect(s.exportConfigSnapshot(false).profiles['chat']).not.toHaveProperty('oauth');
  const snapshot = s.exportConfigSnapshot(true);
  s.configure({ rememberApiKeysLocally: false });
  expect(localStorage.getItem('readest-ai-unified-settings')).not.toMatch(/old-access|old-refresh/);
  s.configure({ profiles: [] });
  s.importConfigSnapshot(snapshot, false);
  expect(store.getState().profiles[0]?.oauth).toBeUndefined();
});
