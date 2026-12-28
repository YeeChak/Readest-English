import { stubTranslation as _ } from '@/utils/misc';
import { normalizeToShortLang } from '@/utils/lang';
import { TranslationProvider } from '../types';
import { createRequestLimiter, translateChunks } from './transport';

/**
 * The unofficial endpoint behind the Google Translate widget. It needs no key,
 * but Google decides per caller whether the traffic looks automated and answers
 * HTTP 429 with "your computer or network may be sending automated queries"
 * when it does. Two things keep us on the right side of that:
 *
 * - the request goes out through the webview's own network stack, never the
 *   Tauri HTTP plugin. Google refuses the Rust client: measured on an Android
 *   device, `window.fetch` answered 200 five times in a row while `tauriFetch`
 *   answered 429 for the same URL in the same run, and the block on the Rust
 *   client outlasted a restart. The endpoint sends permissive CORS headers so
 *   the response is readable cross-origin, and `translate.googleapis.com` is
 *   already in the app's `connect-src` CSP, so this works on every platform;
 * - the fan-out is capped. Google translates one text per request, so a page of
 *   paragraphs used to go out all at once, which is what earns the 429 in the
 *   first place.
 */
const TRANSLATE_URL = 'https://translate.googleapis.com/translate_a/single';
// Deliberately conservative: the endpoint is unofficial, its threshold is
// undocumented, and being flagged costs minutes rather than one failed request.
const MAX_CONCURRENT_REQUESTS = 4;

const withRequestLimit = createRequestLimiter(() => MAX_CONCURRENT_REQUESTS);

const buildUrl = (line: string, sourceLang: string, targetLang: string) => {
  const url = new URL(TRANSLATE_URL);
  url.searchParams.append('client', 'gtx');
  // No `format=html` — adding it makes the endpoint strip inline tags instead
  // of keeping them on the semantically matching words.
  url.searchParams.append('dt', 't');
  url.searchParams.append('sl', normalizeToShortLang(sourceLang).toLowerCase() || 'auto');
  url.searchParams.append('tl', normalizeToShortLang(targetLang).toLowerCase());
  url.searchParams.append('q', line);
  return url.toString();
};

export const googleProvider: TranslationProvider = {
  name: 'google',
  label: _('Google Translate'),
  // Verified against the live endpoint with the exact request built above:
  // inline tags come back on the semantically matching words even when the
  // sentence reorders, including nested tags, class and href attributes, and
  // non-Latin targets.
  preservesMarkup: true,
  translate: async (text, sourceLang, targetLang, _token, _useCache, signal) => {
    signal?.throwIfAborted();
    return translateChunks(
      text.map((line) => [line]),
      MAX_CONCURRENT_REQUESTS,
      async (line) => {
        if (!line?.trim()) return line;
        return withRequestLimit(async () => {
          const url = buildUrl(line, sourceLang, targetLang);
          const response = await window.fetch(url, { signal });
          if (!response.ok) throw new Error(`Translation failed with status ${response.status}`);
          const data = await response.json();
          signal?.throwIfAborted();
          if (!Array.isArray(data) || !Array.isArray(data[0])) return line;
          const translatedText = data[0]
            .filter((segment) => Array.isArray(segment) && segment[0])
            .map((segment) => segment[0])
            .join('');
          return translatedText || line;
        }, signal);
      },
    );
  },
};
