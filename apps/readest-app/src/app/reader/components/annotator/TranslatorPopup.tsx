import { useVocabularyStore } from '@/store/vocabularyStore';
import { vocabularyLang } from '@/services/vocabulary/entry';
import dynamic from 'next/dynamic';
import ThinkingDisclosure from './ThinkingDisclosure';
import { AIRequestError, missingPrimary } from '@/services/ai/unified/providerError';
import {
  getUnifiedAIService,
  isPrimaryMissing,
  resolveEffectiveTargetLang,
  resolveTaskProfile,
  resolveThinkingLevel,
  useAIUnifiedStore,
} from '@/services/ai/unified';
import React, { useEffect, useRef, useState } from 'react';
import { MdExpandMore } from 'react-icons/md';
import { useShallow } from 'zustand/react/shallow';
import { TranslatorFrame, type TranslatorFrameProps } from './TranslatorFrame';
import ThinkingSelect from '@/components/ThinkingSelect';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { saveViewSettings } from '@/helpers/settings';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useTranslator } from '@/hooks/useTranslator';
import { TRANSLATOR_LANGS } from '@/services/constants';
import { isTauriAppPlatform } from '@/services/environment';
import {
  UseTranslatorOptions,
  getTranslatorDisplayLabel,
  isTranslatorAvailable,
} from '@/services/translators';
import Select from '@/components/Select';
import { decodeTranslatedText } from '@/app/reader/utils/translationMarkup';

const SyntaxAnalysisView = dynamic(() => import('./SyntaxAnalysisView'), {
  loading: () => <span role='status' className='loading loading-spinner m-auto' />,
});

const notSupportedLangs = [''];

const generateTranslatorLangs = () => {
  return Object.fromEntries(
    Object.entries(TRANSLATOR_LANGS).filter(([code]) => !notSupportedLangs.includes(code)),
  );
};

const translatorLangs = generateTranslatorLangs();

interface TranslatorPopupProps extends TranslatorFrameProps {
  initialTab?: 'translate' | 'syntax';
  cfi?: string;
  selectionRange?: Range;
  bookKey: string;
  text: string;
}

const paragraphOf = (node: Node) =>
  (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest(
    'p,li,blockquote,div',
  );

// Mobile temporarily clears the live selection to hide native handles.
// Use the published range, including its offsets when a phrase occurs twice.
const contextForRange = (range: Range | undefined, text: string) => {
  if (!range?.startContainer?.isConnected || range.collapsed) return text;
  const block = paragraphOf(range.startContainer);
  if (!block || paragraphOf(range.endContainer) !== block) return text;
  const before = range.cloneRange();
  before.setStart(block, 0);
  before.setEnd(range.startContainer, range.startOffset);
  const after = range.cloneRange();
  after.setEnd(block, block.childNodes.length);
  after.setStart(range.endContainer, range.endOffset);
  return before.toString().slice(-400) + text + after.toString().slice(0, 400);
};

const TranslatorPopup: React.FC<TranslatorPopupProps> = ({
  initialTab = 'translate',
  cfi,
  selectionRange,
  bookKey,
  text,
  ...frameProps
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { getViewSettings } = useReaderStore();
  const { settings, setSettings } = useSettingsStore();
  const [syntax, setSyntax] = useState(initialTab === 'syntax');
  const [visitedSyntax, setVisitedSyntax] = useState(false);
  useEffect(() => {
    if (syntax) setVisitedSyntax(true);
  }, [syntax]);
  useEffect(() => {
    setSyntax(initialTab === 'syntax');
  }, [initialTab]);
  const fetchedKeyRef = useRef<string | null>(null);
  const surroundingContext = React.useMemo(
    () => contextForRange(selectionRange, text),
    [selectionRange, text],
  );
  const [sourceLang, setSourceLang] = useState(
    getViewSettings(bookKey)?.translateSourceLang ?? 'AUTO',
  );
  const [targetLang, setTargetLang] = useState(() => {
    const saved = settings.globalReadSettings.translateTargetLang;
    // Fall back to System Language for unsupported codes, including the legacy default 'EN'.
    return Object.hasOwn(translatorLangs, saved) ? saved : '';
  });
  const effectiveTargetLang = resolveEffectiveTargetLang(targetLang);
  const routed = useAIUnifiedStore(useShallow((s) => resolveTaskProfile(s, 'translate_selection')));
  const selectionModel = routed && `${routed.profile.name} · ${routed.model}`;
  const selectionReady = !!selectionModel;
  const missing = useAIUnifiedStore((s) => isPrimaryMissing(s, 'translate_selection'));
  const selectionRoute = useAIUnifiedStore((s) => s.routes.translate_selection);
  const providerThinking = routed?.profile.thinking;
  const effectiveSelectionThinking = resolveThinkingLevel(
    providerThinking,
    selectionRoute?.thinking,
  );
  const [provider, setProvider] = useState(() => {
    const saved = settings.globalReadSettings.translationProvider;
    if (saved !== 'azure' && saved !== 'deepl') return saved;
    // Only the built-in proxy used the old default. Keep configured custom:<id> providers.
    if (saved === 'deepl' && isTauriAppPlatform()) {
      const bookProvider = getViewSettings(bookKey)?.translationProvider;
      if (bookProvider && bookProvider !== 'deepl' && bookProvider !== 'azure') return bookProvider;
      return selectionReady || missing ? 'unified-ai' : 'azure';
    }
    return selectionReady || missing ? 'unified-ai' : saved;
  });
  const [translation, setTranslation] = useState<string | null>(null);
  const [reasoning, setReasoning] = useState('');
  const [cached, setCached] = useState(false);
  const [detectedSourceLang, setDetectedSourceLang] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The provider's own failure reason (HTTP status, upstream status code,
  // network error), shown under the generic message so a failure can be
  // diagnosed from the popup itself (#5823).
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const book = useBookDataStore((s) => s.getBookData(bookKey)?.book);
  const {
    translate,
    translator,
    translators,
    ready = true,
  } = useTranslator({
    provider,
    sourceLang,
    targetLang: targetLang || effectiveTargetLang,
    promptId: getViewSettings(bookKey)?.translationPromptId,
    bookTitle: book?.title,
    bookAuthor: book?.author,
  } as UseTranslatorOptions);

  const handleSourceLangChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setSourceLang(event.target.value);
    saveViewSettings(envConfig, bookKey, 'translateSourceLang', event.target.value, true, false);
  };

  const handleTargetLangChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    settings.globalReadSettings.translateTargetLang = event.target.value;
    setSettings(settings);
    setTargetLang(event.target.value);
  };

  const providers = [
    ...translators.map((t) => ({
      name: t.name,
      label: getTranslatorDisplayLabel(
        t.name.startsWith('custom:') ? t : { ...t, label: _(t.label) },
        _,
      ),
      disabled: !isTranslatorAvailable(t),
    })),
    {
      label: selectionModel ? `${_('Unified AI')} (${selectionModel})` : _('Unified AI'),
      name: 'unified-ai',
      disabled: false,
    },
  ];

  const changeProvider = (requestedProvider: string) => {
    if (!providers.some((p) => p.name === requestedProvider && !p.disabled)) return;
    if (
      requestedProvider === 'unified-ai' ||
      getViewSettings(bookKey)?.translationProvider === 'unified-ai'
    )
      void saveViewSettings(
        envConfig,
        bookKey,
        'translationProvider',
        requestedProvider,
        true,
        false,
      );
    settings.globalReadSettings.translationProvider = requestedProvider;
    setSettings(settings);
    setProvider(requestedProvider);
  };

  const translationKey = JSON.stringify([
    text,
    sourceLang,
    targetLang,
    effectiveTargetLang,
    provider,
    provider === 'unified-ai'
      ? [routed?.profile.id, routed?.model, effectiveSelectionThinking]
      : null,
    surroundingContext,
    book?.title,
    book?.author,
  ]);
  useEffect(() => {
    if (syntax || fetchedKeyRef.current === translationKey) return;
    if (provider !== 'unified-ai' && !ready) return;
    fetchedKeyRef.current = null;
    const c = new AbortController();
    setLoading(true);
    const fetchTranslation = async () => {
      setError(null);
      setErrorDetail(null);
      setTranslation(null);
      setReasoning('');
      setCached(false);

      try {
        if (provider !== 'unified-ai' && translator?.name !== provider)
          throw Error(_('No translation available.'));
        if (provider === 'unified-ai' && missing) throw new AIRequestError(missingPrimary);
        if (provider === 'unified-ai' && !selectionReady)
          throw Error(_('Configure Selection Translation in AI Settings.'));
        const input = text.replaceAll('\n', '').trim();
        const result =
          provider === 'unified-ai'
            ? [
                await getUnifiedAIService().translateWithContext({
                  mode: 'sentence',
                  text,
                  sourceLang,
                  targetLang: effectiveTargetLang,
                  bookTitle: book?.title,
                  bookAuthor: book?.author,
                  surroundingContext,
                  signal: c.signal,
                  stream: true,
                  onResult: ({ cached }) => {
                    if (!c.signal.aborted) setCached(cached);
                  },
                  onReasoning: (_delta, full) => {
                    if (!c.signal.aborted) setReasoning(full);
                  },
                  onChunk: (delta) => {
                    if (!c.signal.aborted) setTranslation((prev) => (prev ?? '') + delta);
                  },
                }),
              ]
            : await translate([input], { signal: c.signal });
        if (c.signal.aborted) return;
        const translatedText = result[0];
        const detectedSource = null;

        if (!translatedText) {
          throw new Error(_('No translation found'));
        }

        setTranslation(decodeTranslatedText(translatedText));
        fetchedKeyRef.current = translationKey;
        if (sourceLang === 'AUTO' && detectedSource) {
          setDetectedSourceLang(detectedSource);
        }
      } catch (err) {
        if (c.signal.aborted) return;
        setError(_('Unable to fetch the translation. Try again later.'));
        setErrorDetail(
          err instanceof AIRequestError
            ? _(err.message)
            : err instanceof Error
              ? err.message
              : String(err),
        );
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    };

    fetchTranslation();
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    translationKey,
    provider === 'unified-ai' ? null : ready,
    provider === 'unified-ai' ? null : translator?.name,
    provider === 'unified-ai' ? null : translate,
    syntax,
  ]);

  const activeModel = provider === 'unified-ai' && routed?.model;
  const providerSelect = (
    <Select
      ariaLabel={_('Translation Service')}
      className={
        activeModel
          ? 'absolute! inset-0 h-full! w-full! max-w-none! cursor-pointer opacity-0'
          : 'min-w-0'
      }
      value={provider}
      onChange={(event) => changeProvider(event.target.value)}
      options={providers.map(({ name: value, label, disabled }) => ({ value, label, disabled }))}
    />
  );

  return (
    <TranslatorFrame
      {...frameProps}
      tabs={['Translate', 'Syntax & Grammar'].map((label, i) => (
        <button
          type='button'
          key={label}
          data-testid={i ? 'syntax-tab' : 'translate-tab'}
          aria-pressed={syntax === !!i}
          className='rf-tab-pill text-sm font-medium'
          onClick={() => setSyntax(!!i)}
        >
          {_(label)}
        </button>
      ))}
    >
      {(syntax || visitedSyntax) && (
        <SyntaxAnalysisView
          visible={syntax}
          cfi={cfi}
          bookHash={book?.hash}
          studyLang={vocabularyLang(
            sourceLang === 'AUTO' ? detectedSourceLang || book?.primaryLanguage : sourceLang,
          )}
          key={text}
          onSaveWord={({ word }) => {
            const lang =
              sourceLang === 'AUTO' ? detectedSourceLang || book?.primaryLanguage : sourceLang;
            useVocabularyStore.getState().recordLookup({ word, lang: vocabularyLang(lang) });
          }}
          sentence={text}
          sourceLang={sourceLang}
          targetLang={effectiveTargetLang}
          bookTitle={book?.title}
          bookAuthor={book?.author}
          surroundingContext={surroundingContext}
        />
      )}
      {!syntax && (
        <div className='@container grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]'>
          <div className='overflow-y-auto overscroll-contain p-4 font-sans @max-[421px]:p-2 [@media(max-height:420px)]:py-1'>
            <div className='mb-1 flex items-center justify-between gap-1'>
              <h1 className='text-sm font-medium'>{_('Original Text')}</h1>
              <Select
                ariaLabel={_('Original Text')}
                value={sourceLang}
                onChange={handleSourceLangChange}
                options={[
                  { value: 'AUTO', label: _('Auto Detect') },
                  ...Object.entries(translatorLangs)
                    .sort((a, b) => a[1].localeCompare(b[1]))
                    .map(([code, name]) => {
                      const label =
                        detectedSourceLang && sourceLang === 'AUTO' && code === 'AUTO'
                          ? `${translatorLangs[detectedSourceLang] || detectedSourceLang} ` +
                            _('(detected)')
                          : name;
                      return { value: code, label };
                    }),
                ]}
              />
            </div>
            <p dir='auto' className='text-base'>
              {text}
            </p>
          </div>

          <div className='mx-4 shrink-0 border-t border-base-content/20'></div>

          <div className='overflow-y-auto overscroll-contain p-4 font-sans @max-[421px]:p-2 [@media(max-height:420px)]:py-1'>
            <div className='mb-1 flex items-center justify-between gap-1'>
              <div className='flex min-w-0 items-center gap-1'>
                <h2 className='truncate text-sm font-medium'>{_('Translated Text')}</h2>
                {provider === 'unified-ai' && cached && !loading && !error && (
                  <span className='badge badge-sm shrink-0'>{_('Cache hit')}</span>
                )}
              </div>
              <Select
                ariaLabel={_('Translated Text')}
                value={targetLang}
                onChange={handleTargetLangChange}
                options={[
                  { value: '', label: _('System Language') },
                  ...Object.entries(translatorLangs)
                    .sort((a, b) => a[1].localeCompare(b[1]))
                    .map(([code, name]) => ({ value: code, label: name })),
                ]}
              />
            </div>
            {provider === 'unified-ai' && (
              <ThinkingDisclosure
                reasoning={reasoning}
                active={loading && !translation}
                className='mb-2'
              />
            )}
            {loading && !translation ? (
              !reasoning.trim() && <p className='text-base-content/80 italic'>{_('Loading...')}</p>
            ) : (
              <div>
                {error ? (
                  <div>
                    <p className='text-base text-red-600'>{error}</p>
                    {errorDetail && (
                      <p className='mt-1 break-words text-xs text-base-content/60'>{errorDetail}</p>
                    )}
                    {translation && (
                      <p dir='auto' className='mt-1 text-base'>
                        {translation}
                      </p>
                    )}
                  </div>
                ) : (
                  <p dir='auto' className='text-base'>
                    {translation || _('No translation available.')}
                  </p>
                )}
              </div>
            )}
          </div>
          {/* No top border or tinted fill: the footer reads as part of the popup
            surface, so its provider select can sit flush on the same color. */}
          <div
            className={
              activeModel
                ? 'flex min-w-0 items-center gap-2 rounded-b-lg py-1 ps-3 pe-9 [&>select]:min-w-0 [&>select]:max-w-[48%]'
                : 'flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-lg py-2 ps-4 pe-9'
            }
          >
            {activeModel ? (
              // The native picker keeps the full provider and profile names. Show the
              // model first in the closed control, where a phone has room for two lines.
              <label
                className='relative flex min-h-9 min-w-0 flex-1 items-center gap-1 rounded-md focus-within:outline pointer-coarse:min-h-11'
                title={selectionModel || undefined}
              >
                <span aria-hidden className='line-clamp-2 min-w-0 text-sm [overflow-wrap:anywhere]'>
                  {activeModel}
                </span>
                <MdExpandMore aria-hidden className='shrink-0' />
                {providerSelect}
              </label>
            ) : error && provider === 'deepl' ? (
              <button
                type='button'
                className='btn btn-contrast btn-sm'
                onClick={() => changeProvider('azure')}
              >
                {_('Switch to Microsoft Translator')}
              </button>
            ) : (
              <div className='line-clamp-1 min-w-0 flex-1 text-xs text-base-content/60'>
                {provider &&
                  !loading &&
                  !error &&
                  _('Translated by {{provider}}.', {
                    provider: providers.find((p) => p.name === provider)?.label,
                  })}
              </div>
            )}
            {!activeModel && providerSelect}
            {provider === 'unified-ai' && selectionRoute && (
              <ThinkingSelect
                mode='compact'
                testId='translate-thinking-select'
                value={selectionRoute.thinking}
                providerThinking={providerThinking}
                onChange={(thinking) =>
                  useAIUnifiedStore.getState().setTaskRoute('translate_selection', {
                    ...selectionRoute,
                    thinking,
                  })
                }
              />
            )}
          </div>
        </div>
      )}
    </TranslatorFrame>
  );
};

export default TranslatorPopup;
