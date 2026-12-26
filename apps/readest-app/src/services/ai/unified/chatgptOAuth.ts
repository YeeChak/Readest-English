import { isTauriAppPlatform } from '@/services/environment';
import { authWithCustomTab } from '@/services/sync/providers/oauth/nativeAuth';
import { buildAuthUrl, createPkcePair } from '@/services/sync/providers/oauth/pkce';
import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { getOSPlatform } from '@/utils/misc';
import { openExternalUrl } from '@/utils/open';
import { ProviderError } from './providerError';
import type { AIOAuthCredentials, AIProviderProfile } from './types';

export const OPENAI_AUTH_ISSUER = 'https://auth.openai.com';
export const OPENAI_AUTHORIZE_ENDPOINT = OPENAI_AUTH_ISSUER + '/api/accounts/authorize';
export const OPENAI_TOKEN_ENDPOINT = OPENAI_AUTH_ISSUER + '/api/accounts/oauth/token';
export const OPENAI_REVOKE_ENDPOINT = OPENAI_AUTH_ISSUER + '/api/accounts/oauth/revoke';
export const OPENAI_API_RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_AGENT_CLIENT_ID = 'dynamic_agent_client';
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const CHATGPT_OAUTH_SCOPES =
  'openid profile email offline_access resource.invoke ' + CHATGPT_PLAN_SCOPE;

const hostKey = 'readest-openai-oauth-host-id';
let memoryHostId: string | undefined;
export function getOrCreateChatGPTHostId() {
  try {
    const id = localStorage.getItem(hostKey);
    if (id?.startsWith('urn:uuid:')) return id;
    memoryHostId ??= 'urn:uuid:' + crypto.randomUUID();
    localStorage.setItem(hostKey, memoryHostId);
  } catch {
    memoryHostId ??= 'urn:uuid:' + crypto.randomUUID();
  }
  return memoryHostId;
}

export function buildChatGPTAuthorizeUrl({
  clientId,
  redirectUri,
  codeChallenge,
  state,
  nonce,
  hostId,
}: {
  clientId?: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  nonce: string;
  hostId: string;
}) {
  const id = clientId || DYNAMIC_AGENT_CLIENT_ID;
  return buildAuthUrl({
    clientId: id,
    redirectUri,
    challenge: codeChallenge,
    state,
    scope: CHATGPT_OAUTH_SCOPES,
    authEndpoint: OPENAI_AUTHORIZE_ENDPOINT,
    extraParams: {
      resource: OPENAI_API_RESOURCE,
      nonce,
      ...(id === DYNAMIC_AGENT_CLIENT_ID && {
        agent_name_hint: 'Readest',
        ext_agent_host_id: hostId,
      }),
    },
  });
}

export function parseChatGPTCallbackUrl(rawUrl: string, expectedState: string) {
  const params = new URL(rawUrl).searchParams;
  if (!expectedState || params.get('state') !== expectedState)
    throw new Error('ChatGPT OAuth state mismatch');
  if (params.has('iss') && params.get('iss') !== OPENAI_AUTH_ISSUER)
    throw new Error('Unexpected ChatGPT OAuth issuer');
  if (params.has('error') || params.has('error_description'))
    throw new Error(
      [params.get('error'), params.get('error_description')].filter(Boolean).join(' — ') ||
        'ChatGPT authorization failed',
    );
  const code = params.get('code');
  if (!code) throw new Error('Missing ChatGPT authorization code');
  return { code, clientId: params.get('client_id') || undefined };
}

function decodeBytes(encoded: string) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), (c) =>
    c.charCodeAt(0),
  );
}
function jwtPart(encoded: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(decodeBytes(encoded)));
}
// Display metadata only. Interactive sign-in also verifies the ID token before accepting it.
export function decodeJwtPayload(jwt?: string): { email?: string; name?: string } {
  try {
    const parts = jwt?.split('.');
    if (parts?.length !== 3) return {};
    const claims = jwtPart(parts[1]!);
    return {
      email: typeof claims['email'] === 'string' ? claims['email'] : undefined,
      name: typeof claims['name'] === 'string' ? claims['name'] : undefined,
    };
  } catch {
    return {};
  }
}

async function authFetch(url: string, options: RequestInit) {
  const transport = isTauriAppPlatform()
    ? (await import('../utils/httpFetch')).getAIFetch()
    : fetch;
  return transport(url, { ...options, redirect: 'error' });
}

// OpenAI advertises RS256 in its OIDC discovery document. Never follow a key URL from a token.
async function validateIdentity(
  jwt: string | undefined,
  clientId: string,
  nonce: string,
  signal?: AbortSignal,
) {
  const invalid = new Error('Invalid ChatGPT ID token');
  const [header, payload, signature, extra] = jwt?.split('.') ?? [];
  if (!header || !payload || !signature || extra !== undefined) throw invalid;
  const meta = jwtPart(header);
  const claims = jwtPart(payload);
  const audience = claims['aud'];
  if (
    meta['alg'] !== 'RS256' ||
    typeof meta['kid'] !== 'string' ||
    claims['iss'] !== OPENAI_AUTH_ISSUER ||
    !(Array.isArray(audience) ? audience.includes(clientId) : audience === clientId) ||
    claims['nonce'] !== nonce ||
    typeof claims['sub'] !== 'string' ||
    typeof claims['exp'] !== 'number' ||
    claims['exp'] * 1000 <= Date.now()
  )
    throw invalid;
  const response = await authFetch(OPENAI_AUTH_ISSUER + '/.well-known/jwks.json', { signal });
  if (!response.ok) throw invalid;
  const { keys }: { keys: (JsonWebKey & { kid: string })[] } = await response.json();
  const jwk = keys.find((key) => key.kid === meta['kid'] && key.kty === 'RSA');
  if (!jwk) throw invalid;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  if (
    !(await crypto.subtle.verify(
      algorithm,
      key,
      decodeBytes(signature),
      new TextEncoder().encode(header + '.' + payload),
    ))
  )
    throw invalid;
}

const sessionExpired = () =>
  new ProviderError('ChatGPT session expired. Please sign in again in AI Settings.', 401);
function postForm(url: string, params: Record<string, string>, signal?: AbortSignal) {
  return authFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal,
  });
}
interface TokenResult {
  access_token?: string;
  refresh_token?: string;
  client_id?: string;
  expires_in?: number | string;
  scope?: string;
  id_token?: string;
}
async function grant(
  params: Record<string, string>,
  signal?: AbortSignal,
  previous?: AIOAuthCredentials,
  nonce?: string,
): Promise<AIOAuthCredentials> {
  const response = await postForm(
    OPENAI_TOKEN_ENDPOINT,
    { ...params, resource: OPENAI_API_RESOURCE },
    signal,
  );
  if (!response.ok) {
    if (previous && [400, 401, 403].includes(response.status)) throw sessionExpired();
    throw new ProviderError('ChatGPT OAuth HTTP ' + response.status, response.status);
  }
  const json: TokenResult = await response.json();
  if (!json.access_token) throw sessionExpired();
  const issued = json.client_id || params['client_id'];
  const clientId = issued === DYNAMIC_AGENT_CLIENT_ID ? undefined : issued;
  if (previous && clientId !== previous.clientId) throw sessionExpired();
  if (nonce) {
    const expected = params['client_id'];
    if (!clientId || (expected !== DYNAMIC_AGENT_CLIENT_ID && clientId !== expected))
      throw new Error('ChatGPT client ID mismatch');
    await validateIdentity(json.id_token, clientId, nonce, signal);
  }
  const { email, name } = decodeJwtPayload(json.id_token);
  const scope = typeof json.scope === 'string' ? json.scope : undefined;
  return {
    provider: 'openai-chatgpt',
    clientId,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || previous?.refreshToken,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    scope: scope ?? previous?.scope,
    accountEmail: email ?? previous?.accountEmail,
    accountName: name ?? previous?.accountName,
    planUsageGranted:
      scope === undefined
        ? previous?.planUsageGranted
        : scope.split(/\s+/).includes(CHATGPT_PLAN_SCOPE),
  };
}

export function exchangeChatGPTCode({
  code,
  codeVerifier,
  redirectUri,
  clientId,
  signal,
  nonce,
}: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId?: string;
  signal?: AbortSignal;
  nonce?: string;
}) {
  return grant(
    {
      grant_type: 'authorization_code',
      client_id: clientId || DYNAMIC_AGENT_CLIENT_ID,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    },
    signal,
    undefined,
    nonce,
  );
}
export async function refreshChatGPTToken(oauth: AIOAuthCredentials, signal?: AbortSignal) {
  if (!oauth.clientId || !oauth.refreshToken || oauth.clientId === DYNAMIC_AGENT_CLIENT_ID)
    throw sessionExpired();
  return grant(
    { grant_type: 'refresh_token', client_id: oauth.clientId, refresh_token: oauth.refreshToken },
    signal,
    oauth,
  );
}

const refreshing = new Map<string, Promise<string>>();
export async function ensureValidChatGPTToken(
  profile: AIProviderProfile,
  { forceRefresh, signal }: { forceRefresh?: boolean; signal?: AbortSignal } = {},
) {
  signal?.throwIfAborted();
  const { id, oauth } = profile;
  if (!forceRefresh && oauth?.accessToken && (oauth.expiresAt ?? 0) > Date.now() + 60000)
    return oauth.accessToken;
  if (!oauth?.refreshToken || !oauth.clientId) throw sessionExpired();
  const pending = refreshing.get(id);
  if (pending) return pending;
  const task = refreshChatGPTToken(oauth, signal)
    .then((updated) => {
      const store = useAIUnifiedStore.getState();
      const latest = store.profiles.find((p) => p.id === id);
      if (latest) {
        // A late refresh must never undo a sign-out or replace a different session.
        if (
          latest.oauth?.clientId !== oauth.clientId ||
          latest.oauth?.refreshToken !== oauth.refreshToken
        )
          throw sessionExpired();
        store.upsertProfile({ ...latest, oauth: updated });
      }
      if (updated.planUsageGranted === false)
        throw new ProviderError('Plan usage permission was not granted during sign-in.', 403);
      return updated.accessToken!;
    })
    .finally(() => refreshing.delete(id));
  refreshing.set(id, task);
  return task;
}

export async function revokeChatGPTSession(
  oauth?: AIOAuthCredentials,
): Promise<AIOAuthCredentials> {
  const token = oauth?.refreshToken || oauth?.accessToken;
  if (token && oauth?.clientId) {
    await postForm(
      OPENAI_REVOKE_ENDPOINT,
      { token, client_id: oauth.clientId },
      AbortSignal.timeout(8000),
    ).catch(() => {});
  }
  return { provider: 'openai-chatgpt', clientId: oauth?.clientId };
}

export async function createChatGPTAuthSession({
  clientId,
  onOpenUrl,
}: {
  clientId?: string;
  onOpenUrl?: (url: string) => void;
} = {}) {
  const { verifier, challenge } = await createPkcePair();
  const state = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const native = isTauriAppPlatform();
  const invoke = native ? (await import('@tauri-apps/api/core')).invoke : undefined;
  const port = invoke ? await invoke<number>('start_server') : 1455;
  const redirectUri = 'http://127.0.0.1:' + port + '/callback';
  const authUrl = buildChatGPTAuthorizeUrl({
    clientId,
    redirectUri,
    codeChallenge: challenge,
    state,
    nonce,
    hostId: getOrCreateChatGPTHostId(),
  });
  const controller = new AbortController();
  let unlisten: (() => void) | undefined;
  let exchanging = false;
  // Older WebViews do not implement Promise.withResolvers.
  let resolve!: (value: AIOAuthCredentials) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<AIOAuthCredentials>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  const cleanup = () => {
    unlisten?.();
    void invoke?.('cancel_server', { port }).catch(() => {});
  };
  const submitCallbackUrl = (rawUrl: string) => {
    if (exchanging || controller.signal.aborted) return;
    const url = new URL(rawUrl.trim());
    if (url.origin + url.pathname !== redirectUri || url.username || url.password)
      throw new Error('Unexpected ChatGPT callback URL');
    const callback = parseChatGPTCallbackUrl(url.href, state);
    if (clientId && callback.clientId && callback.clientId !== clientId)
      throw new Error('Missing or mismatched ChatGPT client ID');
    const exchangeClientId = callback.clientId || clientId || DYNAMIC_AGENT_CLIENT_ID;
    exchanging = true;
    void exchangeChatGPTCode({
      code: callback.code,
      codeVerifier: verifier,
      redirectUri,
      clientId: exchangeClientId,
      signal: controller.signal,
      nonce,
    }).then(resolve, reject);
  };
  try {
    if (native) {
      const { listen } = await import('@tauri-apps/api/event');
      unlisten = await listen<string>('redirect_uri', ({ payload }) => {
        if (!payload.startsWith(redirectUri + '?')) return;
        try {
          submitCallbackUrl(payload);
        } catch (error) {
          reject(error);
        }
      });
    }
    if (onOpenUrl) {
      onOpenUrl(authUrl);
    } else if (native && getOSPlatform() === 'android') {
      // Android 14+ drops 127.0.0.1 loopback packets to backgrounded apps
      // (oom=900). Opening consent in a Chrome Custom Tab keeps Readest in the
      // foreground task so the loopback callback succeeds and 302s back via
      // `readest://oauth-complete`.
      void authWithCustomTab({
        authUrl,
        callbackUrl: 'readest://oauth-complete',
      }).catch(() => {
        if (!exchanging && !controller.signal.aborted) openExternalUrl(authUrl);
      });
    } else {
      openExternalUrl(authUrl);
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return {
    authUrl,
    redirectUri,
    promise: promise.finally(cleanup),
    submitCallbackUrl,
    cancel() {
      controller.abort();
      reject(controller.signal.reason);
    },
  };
}
