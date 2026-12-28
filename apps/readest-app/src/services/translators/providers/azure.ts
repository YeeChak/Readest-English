import { stubTranslation as _ } from '@/utils/misc';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { TranslationProvider } from '../types';
import {
  createRequestLimiter,
  translateChunks,
  waitForSession,
  withRequestSignal,
} from './transport';
import { splitTextIntoSentenceChunks } from '../utils';
import { normalizeToShortLang } from '@/utils/lang';
import {
  BING_REQUEST_HEADERS,
  BING_TRANSLATE_PATH,
  BING_TRANSLATE_URL,
  BING_TRANSLATOR_URL,
  BingAuthParams,
  isBingAuthParams,
  parseBingAuthParams,
} from './azureShared';

/**
 * Microsoft's free translation backend, reached the same way the Bing
 * Translator frontend reaches it. The provider keeps the `azure` name and
 * "Azure Translator" label so existing user settings keep working.
 *
 * It used to mint a bearer token from https://edge.microsoft.com/translate/auth
 * and call api-edge.cognitive.microsofttranslator.com. Microsoft retired that
 * token endpoint (it 404s for every request now, as part of the Edge
 * translation shutdown dated 2026-07-30), leaving the translate API reachable
 * but unusable. The auth material now comes from the www.bing.com/translator
 * page instead.
 *
 * Constraints:
 * - the token is short-lived (the page advertises one hour) and an expired one
 *   comes back as `statusCode: 205` inside an HTTP 200, so the body has to be
 *   inspected rather than just `response.ok`;
 * - bing.com sends no CORS headers, so a browser cannot call it at all. In the
 *   Tauri app the requests go out directly; in web builds they go through the
 *   same-origin proxy at /api/azure-translate;
 * - from some networks www.bing.com redirects to a regional host, and the
 *   translate POST has to go to that host too (see `translateUrl`).
 */
const PROXY_URL = '/api/azure-translate';
// Bing translates one text per request, so a page of paragraphs would fan out
// unbounded without a cap. How wide the cap can be depends on what is in the
// path: the web proxy budgets concurrency per user and sends the surplus back
// as 429, while on Tauri the requests go straight to bing.com with no proxy in
// between. Bing itself does not rate-limit this fan-out (verified against the
// live endpoint: 12 concurrent translate calls all answered 200), and the
// endpoint takes seconds per request, so holding the native path at the proxy's
// budget just serialises a page behind a slow upstream.
const PROXY_MAX_CONCURRENT_REQUESTS = 3;
const DIRECT_MAX_CONCURRENT_REQUESTS = 10;
const maxConcurrentRequests = () =>
  isTauriAppPlatform() ? DIRECT_MAX_CONCURRENT_REQUESTS : PROXY_MAX_CONCURRENT_REQUESTS;
// Bing answers `statusCode: 400` above exactly 1000 UTF-16 code units — the
// cap counts code units, not bytes, so CJK and emoji measure the same as ASCII
// (verified empirically: 1000 passes, 1001 fails, for all three).
const MAX_CHARS_PER_REQUEST = 1000;
// Bing rejects a translate call that omits these telemetry identifiers with
// `statusCode: 400`, so they are forwarded alongside the token.
const buildTranslateQuery = (auth: BingAuthParams) =>
  new URLSearchParams({ isVertical: '1', IG: auth.ig, IID: auth.iid });

let cachedAuth: BingAuthParams | null = null;
// Where the translate POST goes: the bing.com host that actually served the
// translator page. From mainland China www.bing.com answers a 302 to
// cn.bing.com for the page and for the POST alike; the page redirect is
// followed fine, but a followed POST redirect is replayed as a bodiless GET
// and comes back empty (#5823). Refreshed together with the auth material,
// since both come from the same page fetch.
let translateUrl = BING_TRANSLATE_URL;
// Only a bing.com host is ever used, so a stray redirect can never send the
// token and text anywhere else.
const translateUrlFor = (pageUrl: string | undefined): string => {
  try {
    const { protocol, host } = new URL(pageUrl ?? '');
    if (protocol === 'https:' && (host === 'bing.com' || host.endsWith('.bing.com'))) {
      return `https://${host}${BING_TRANSLATE_PATH}`;
    }
  } catch {
    // not a URL: keep the default host
  }
  return BING_TRANSLATE_URL;
};
// Concurrent lines must not each scrape the translator page, so the in-flight
// request is shared between callers.
let authPromise: Promise<BingAuthParams> | null = null;
const withRequestLimit = createRequestLimiter(maxConcurrentRequests);

async function fetchAuthParams(_token?: string | null): Promise<BingAuthParams> {
  if (isTauriAppPlatform()) {
    const response = await withRequestLimit(() =>
      tauriFetch(BING_TRANSLATOR_URL, {
        method: 'GET',
        headers: { 'User-Agent': BING_REQUEST_HEADERS['User-Agent'] },
      }),
    );
    if (!response.ok) {
      throw new Error(`bing translate auth failed with status ${response.status}`);
    }
    translateUrl = translateUrlFor(response.url);
    return parseBingAuthParams(await response.text(), Date.now());
  }

  // The translator page is ~650KB of markup; the proxy parses it server-side
  // and returns just the auth material.
  const response = await withRequestLimit(() =>
    window.fetch(`${PROXY_URL}?endpoint=auth`, {
      method: 'POST',
    }),
  );
  if (!response.ok) {
    throw new Error(`bing translate auth failed with status ${response.status}`);
  }
  const data = await response.json().catch(() => null);
  if (!isBingAuthParams(data)) {
    throw new Error('bing translate auth failed: malformed response');
  }
  return data;
}

async function getAuthParams(token?: string | null, signal?: AbortSignal): Promise<BingAuthParams> {
  signal?.throwIfAborted();
  if (cachedAuth && cachedAuth.expiresAt > Date.now()) {
    return cachedAuth;
  }
  authPromise ??= fetchAuthParams(token)
    .then((auth) => {
      cachedAuth = auth;
      return auth;
    })
    .finally(() => {
      authPromise = null;
    });
  return waitForSession(authPromise, signal);
}

async function translateChunk(
  chunk: string,
  fromLang: string,
  toLang: string,
  token?: string | null,
  signal?: AbortSignal,
  retryAuth = true,
): Promise<string> {
  const auth = await getAuthParams(token, signal);
  signal?.throwIfAborted();
  const body = new URLSearchParams({
    fromLang,
    text: chunk,
    to: toLang,
    token: auth.token,
    key: auth.key,
  });
  const query = buildTranslateQuery(auth);

  const direct = isTauriAppPlatform();
  const data = await withRequestLimit(
    () =>
      withRequestSignal(direct, signal, async (transportSignal) => {
        const init = {
          method: 'POST',
          headers: direct
            ? BING_REQUEST_HEADERS
            : { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: transportSignal,
        };
        const response = direct
          ? await tauriFetch(`${translateUrl}?${query}`, init)
          : await window.fetch(`${PROXY_URL}?endpoint=translate&${query}`, init);
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`bing translate failed with status ${response.status}`);
        }
        return response.json().catch(() => {
          signal?.throwIfAborted();
          throw new Error('bing translate failed: malformed response');
        });
      }),
    signal,
  );
  signal?.throwIfAborted();
  // A rejected or expired token answers `statusCode: 205` with HTTP 200.
  const statusCode = typeof data?.statusCode === 'number' ? data.statusCode : null;
  if (statusCode !== null && statusCode !== 200) {
    if (statusCode === 205 && retryAuth) {
      // Drop the params this attempt used so the retry scrapes a fresh page,
      // without discarding params another call may have just refreshed.
      if (cachedAuth?.token === auth.token) cachedAuth = null;
      return translateChunk(chunk, fromLang, toLang, token, signal, false);
    }
    throw new Error(`bing translate failed with status ${statusCode}`);
  }

  if (Array.isArray(data) && data.length > 0 && data[0]?.translations) {
    return data[0].translations[0]?.text || chunk;
  }
  return chunk;
}

export const azureProvider: TranslationProvider = {
  name: 'azure',
  label: _('Azure Translator'),
  // Verified against the live endpoint: `The <b>quick</b> brown fox …` comes
  // back as `那只<b>敏捷</b>的棕色狐狸 …`, with the tag on the matching word
  // despite the reordering, with or without an explicit textType=html.
  preservesMarkup: true,
  translate: async (
    text: string[],
    sourceLang: string,
    targetLang: string,
    token?: string | null,
    _useCache?: boolean,
    signal?: AbortSignal,
  ): Promise<string[]> => {
    signal?.throwIfAborted();
    if (!text.length) return [];

    // Bing only accepts its own language list — bare subtags plus script
    // variants like zh-Hans — and answers `statusCode: 400` for maximized
    // culture codes such as en-US or de-DE (the retired api-edge endpoint
    // tolerated them, so this must not go back to normalizeToFullLang).
    const normalized = sourceLang ? normalizeToShortLang(sourceLang) : '';
    // Bing spells auto-detection `auto-detect`; an empty or `auto` source
    // language means the same thing here.
    const fromLang =
      !normalized || normalized.toLowerCase() === 'auto' ? 'auto-detect' : normalized;
    const toLang = normalizeToShortLang(targetLang);

    const lines = text.map((line) =>
      line?.trim()
        ? splitTextIntoSentenceChunks(line, MAX_CHARS_PER_REQUEST, MAX_CHARS_PER_REQUEST)
        : [line],
    );
    return translateChunks(lines, maxConcurrentRequests(), async (chunk) =>
      chunk?.trim() ? translateChunk(chunk, fromLang, toLang, token, signal) : chunk,
    );
  },
};
