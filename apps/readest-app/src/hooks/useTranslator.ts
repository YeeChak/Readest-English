import { useState, useCallback, useEffect, useMemo } from 'react';
import { ErrorCodes, getTranslators, isTranslatorAvailable } from '@/services/translators';
import {
  getCacheKey,
  getFromCache,
  storeInCache,
  UseTranslatorOptions,
} from '@/services/translators';
import {
  flushBookTranslations,
  holdBookTranslations,
  openBookTranslations,
  releaseBookTranslations,
} from '@/services/translators/bookSync';
import { polish, preprocess } from '@/services/translators';
import { eventDispatcher } from '@/utils/event';
import { getLocale } from '@/utils/misc';
import { useEnv } from '@/context/EnvContext';
import {
  ensureCustomTranslatorsLoaded,
  useCustomTranslatorStore,
} from '@/store/customTranslatorStore';
import { isCustomTranslatorName } from '@/services/translators/custom';
import { useTranslation } from './useTranslation';

export function useTranslator({
  enabled = true,
  provider = 'deepl',
  sourceLang = 'AUTO',
  targetLang = 'EN',
  enablePolishing = true,
  enablePreprocessing = true,
  promptId,
  bookTitle,
  bookAuthor,
  bookHash,
}: UseTranslatorOptions = {}) {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const [loading, setLoading] = useState(false);
  // A custom provider may still be loading. Never route its first paragraph
  // through the built-in fallback while its settings are being hydrated.
  const customTranslators = useCustomTranslatorStore((s) =>
    enabled && (s.loaded || !isCustomTranslatorName(provider)) ? s.translators : undefined,
  );
  const ready = customTranslators !== undefined;
  const translators = useMemo(
    () => (customTranslators ? getTranslators() : []),
    [customTranslators],
  );
  const translator = useMemo(
    () =>
      translators.find((t) => t.name === provider && isTranslatorAvailable(t)) ??
      translators.find(isTranslatorAvailable),
    [translators, provider],
  );
  const selectedProvider = translator?.name ?? provider;

  useEffect(() => {
    if (enabled) ensureCustomTranslatorsLoaded(envConfig);
  }, [enabled, envConfig]);

  useEffect(() => {
    setLoading(false);
  }, [enabled, provider, sourceLang, targetLang]);

  useEffect(() => {
    if (!ready || !bookHash) return;
    holdBookTranslations(bookHash);
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') void flushBookTranslations(bookHash);
    };
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden);
      void releaseBookTranslations(bookHash);
    };
  }, [ready, bookHash]);

  const translate = useCallback(
    async (
      input: string[],
      options?: { source?: string; target?: string; useCache?: boolean; signal?: AbortSignal },
    ): Promise<string[]> => {
      const signal = options?.signal;
      signal?.throwIfAborted();
      if (!ready) return input;
      const sourceLanguage = options?.source || sourceLang;
      const targetLanguage = options?.target || targetLang || getLocale();
      const useCache = options?.useCache ?? false;
      const context = { promptId, bookTitle, bookAuthor };
      const cacheProvider =
        translator?.getCacheKey?.(sourceLanguage, targetLanguage, context) ?? selectedProvider;
      const textsToTranslate = enablePreprocessing ? preprocess(input) : input;

      if (textsToTranslate.length === 0 || textsToTranslate.every((t) => !t?.trim())) {
        return textsToTranslate;
      }

      const results = [...textsToTranslate];
      const app = bookHash ? await envConfig.getAppService() : undefined;
      signal?.throwIfAborted();
      const book = bookHash && app ? openBookTranslations(app, bookHash) : undefined;
      const keyOf = (text: string) =>
        getCacheKey(text, sourceLanguage, targetLanguage, cacheProvider);

      // Cache reads run in parallel, but providers need the original reading
      // order. Keep each hit in its slot even if the cache is cleared later.
      const misses = await Promise.all(
        textsToTranslate.map(async (text, index) => {
          if (!text?.trim()) return;

          const cachedTranslation = await getFromCache(
            text,
            sourceLanguage,
            targetLanguage,
            cacheProvider,
          );
          signal?.throwIfAborted();
          if (cachedTranslation) {
            results[index] = cachedTranslation;
            book?.add(keyOf(text), cachedTranslation);
            return;
          }
          // Translated on another device: kept in the cache like any other.
          const synced = await book?.get(keyOf(text));
          signal?.throwIfAborted();
          if (synced) {
            results[index] = synced;
            await storeInCache(text, synced, sourceLanguage, targetLanguage, cacheProvider);
            return;
          }

          return index;
        }),
      );

      signal?.throwIfAborted();
      const indices = misses.filter((index) => index !== undefined);
      if (indices.length === 0) {
        return enablePolishing ? polish(results, targetLanguage) : results;
      }

      setLoading(true);

      try {
        if (!translator) {
          throw new Error(`No translator found for provider: ${selectedProvider}`);
        }
        const translatedTexts = await translator.translate(
          indices.map((index) => textsToTranslate[index]!),
          sourceLanguage,
          targetLanguage,
          undefined,
          useCache,
          signal,
          context,
        );
        signal?.throwIfAborted();

        await Promise.all(
          indices.map((originalIndex, index) => {
            const text = textsToTranslate[originalIndex]!;
            const translated = translatedTexts[index] || '';
            results[originalIndex] = translated;
            book?.add(keyOf(text), translated);
            return storeInCache(text, translated, sourceLanguage, targetLanguage, cacheProvider);
          }),
        );

        return enablePolishing ? polish(results, targetLanguage) : results;
      } catch (err) {
        signal?.throwIfAborted();
        if (
          err instanceof Error &&
          err.message === ErrorCodes.UNAUTHORIZED &&
          isCustomTranslatorName(selectedProvider)
        ) {
          eventDispatcher.dispatch('toast', {
            timeout: 5000,
            message: _('Check the API key for {{name}}', { name: translator?.label }),
            type: 'error',
          });
        }
        throw err instanceof Error ? err : new Error(String(err));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      ready,
      selectedProvider,
      sourceLang,
      targetLang,
      translator,
      enablePreprocessing,
      enablePolishing,
      promptId,
      bookTitle,
      bookAuthor,
      bookHash,
      envConfig,
    ],
  );

  return {
    translate,
    translator,
    translators,
    ready,
    loading,
  };
}
