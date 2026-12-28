import i18n from 'i18next';
import { getAPIBaseUrl } from '@/services/environment';
import { stubTranslation as _ } from '@/utils/misc';
import { TranslationProvider } from '../types';
import { normalizeToShortLang } from '@/utils/lang';

const DEEPL_API_ENDPOINT = getAPIBaseUrl() + '/deepl/translate';

/**
 * DeepL language codes are upper-case, but the service answers 500 when the
 * *script* subtag is upper-cased too. Measured against the live endpoint:
 * `ZH-HANT` and `ZH-TW` both fail, while `ZH-Hant` answers 200 with real
 * Traditional Chinese — and the same holds for `source_lang`. Upper-casing the
 * whole code therefore turned every zh-TW/zh-HK/zh-MO translation into a hard
 * failure. `normalizeToShortLang` already returns the canonical `zh-Hans` /
 * `zh-Hant`, so only the primary subtag is upper-cased and the script subtag
 * keeps the casing it came with. Languages without a script subtag ('en' -> 'EN',
 * and 'AUTO' -> 'AUTO') are unaffected.
 */
export const toDeepLLang = (lang: string): string => {
  const [primary, ...rest] = normalizeToShortLang(lang).split('-');
  return [primary!.toUpperCase(), ...rest].join('-');
};

export const deeplProvider: TranslationProvider = {
  name: 'deepl',
  label: _('DeepL'),
  // No `preservesMarkup`: round-tripping inline markup through this endpoint
  // corrupts it, silently and inconsistently. Measured against the live API —
  // `<b>` and `<i>` alone survive, but `<em>` is dropped outright, and when a
  // sentence carries both bold and italic the bold content is moved outside
  // its own tag, leaving an empty `<b></b>` so nothing renders bold. Losing
  // the formatting while keeping the text (the plain-text path) is better than
  // emitting markup that lies about it.
  // DeepL proper supports `tag_handling=html`, but that would have to be set
  // by the /deepl/translate service, which lives outside this repo; passing the
  // field from here is ignored.
  // Measured against the live service: the plain text it returns is
  // HTML-encoded, `c&#39;est` for `c'est` (#8721).
  answersInHtml: true,
  translate: async (
    text: string[],
    sourceLang: string,
    targetLang: string,
    _token?: string | null,
    useCache: boolean = false,
    signal?: AbortSignal,
  ): Promise<string[]> => {
    signal?.throwIfAborted();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const normalizedSourceLang = toDeepLLang(sourceLang);
    const body = JSON.stringify({
      text: text,
      ...(normalizedSourceLang !== 'AUTO' ? { source_lang: normalizedSourceLang } : {}),
      target_lang: toDeepLLang(targetLang),
      use_cache: useCache,
    });

    const response = await fetch(DEEPL_API_ENDPOINT, { method: 'POST', headers, body, signal });
    // Standalone builds can return the app's HTML shell with a 200 status.
    const data = response.ok ? await response.json().catch(() => null) : null;
    signal?.throwIfAborted();
    if (!Array.isArray(data?.translations)) {
      const message = _(
        'The built-in DeepL proxy is unavailable. Switch to Microsoft or Google, or configure a custom AI translator or DeepL API key in Settings.',
      );
      throw new Error(i18n.t(message, { defaultValue: message }) || message);
    }

    return text.map((line, i) => (line?.trim() && data.translations[i]?.text) || line);
  },
};
