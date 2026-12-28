'use client';

import { useFeatureEnabled } from '@/services/features/registry';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MdArrowBack,
  MdAutoAwesome,
  MdChevronRight,
  MdOutlinePushPin,
  MdSettings,
  MdVolumeUp,
} from 'react-icons/md';
import clsx from 'clsx';
import dynamic from 'next/dynamic';
import { openUrl } from '@tauri-apps/plugin-opener';

import { useTranslation } from '@/hooks/useTranslation';
import { useEnv } from '@/context/EnvContext';
import { useThemeStore } from '@/store/themeStore';
import { convertBlobUrlToDataUrl } from '@/libs/document';
import ModalPortal from '@/components/ModalPortal';
import ImageViewer from '@/app/reader/components/ImageViewer';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { getEnabledProviders } from '@/services/dictionaries/registry';
import { dictionaryPickerName, dictionaryTabName } from '@/services/dictionaries/displayName';
import {
  contextProvider,
  getContextTranslator,
} from '@/services/dictionaries/providers/contextProvider';
import { xrayProvider } from '@/services/dictionaries/providers/xrayProvider';
import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { useXRayStore } from '@/services/xray/xrayService';
import { getLLMTranslators } from '@/store/customTranslatorStore';
import Select from '@/components/Select';
import { buildLookupCandidates } from '@/services/dictionaries/lookupCandidates';
import { isTauriAppPlatform } from '@/services/environment';
import { getDirFromUILanguage } from '@/utils/rtl';
import { cancelWordPronounce, pronounceWord, warmWordAudio } from '@/services/tts/wordPronouncer';
import {
  getBuiltinWebSearch,
  substituteUrlTemplate,
} from '@/services/dictionaries/webSearchTemplates';
import type {
  DictionaryLookupOutcome,
  DictionaryProvider,
  DictionarySelectionContext,
  WebSearchEntry,
} from '@/services/dictionaries/types';
import { BUILTIN_PROVIDER_IDS } from '@/services/dictionaries/types';
import type { Insets } from '@/types/misc';
import type { MasteryLevel, VocabularyOccurrence } from '@/services/vocabulary/types';
import { entryId, normalizeWordKey } from '@/services/vocabulary/entry';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { useLearningUiStore } from '@/store/learningUiStore';
import { englishIndex } from '@/data/englishCoreLexicon';
import { detectPhrases } from '@/services/dictionaries/phraseDetector';
import { lemmatizeEnglish } from '@/services/dictionaries/lemmatize/english';
import { getMasteryLevel } from '@/services/vocabulary/mastery';

const XRayStatus = dynamic(() => import('./XRayStatus'), { ssr: false });

const isTauri = isTauriAppPlatform();
const ZERO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The `src` worth blowing up for a tapped entry image. MDX bodies ship an
 * illustration twice — a hidden full-resolution copy beside the `thumb` that is
 * actually laid out (OALD9's `<div class="ox-enlarge">`) — and zooming the
 * 100px thumb is no enlargement at all. Take the largest decoded twin.
 */
const fullResolutionSrc = (image: HTMLImageElement | null) => {
  if (!image) return null;
  const wrapper = image.closest('a') ?? image.parentElement;
  const twins = wrapper ? [...wrapper.querySelectorAll('img')] : [];
  if (twins.length === 2) {
    const twin = twins.find((candidate) => candidate !== image);
    if (twin && twin.naturalWidth > image.naturalWidth) {
      const style = twin.ownerDocument.defaultView?.getComputedStyle(twin);
      if (
        twin.hidden ||
        twin.style.display === 'none' ||
        style?.display === 'none' ||
        style?.visibility === 'hidden'
      )
        return twin.getAttribute('src') ?? image.getAttribute('src');
    }
  }
  return image.getAttribute('src');
};

/**
 * Whether a tap on `target` opened a popup of the dictionary's own: something
 * its stylesheet shows only while a word is hovered or focused, as in
 * `.word:hover .popup { display: block }` or `.word:hover::after { content: … }`.
 */
const opensPopup = (target: Element) => {
  const root = target.getRootNode();
  if (!(root instanceof ShadowRoot)) return false;
  const isOpenedBy = (rule: CSSRule): boolean => {
    if (rule instanceof CSSMediaRule && !matchMedia(rule.media.mediaText).matches) return false;
    if (!(rule instanceof CSSStyleRule))
      return rule instanceof CSSGroupingRule && Array.from(rule.cssRules).some(isOpenedBy);
    const { display, visibility, opacity, content } = rule.style;
    if (!display && !visibility && !opacity && !content) return false;
    const shown = rule.selectorText;
    const atRest = shown.replace(
      /:(?:hover|focus|focus-within)(?![\w-])(?=[^\s>+~,]*(?:\s*[\s>+~]|::))/g,
      ':not(*)',
    );
    if (atRest === shown) return false;
    // ::before and ::after can't be queried, so look for the element they are in.
    const toElement = (selector: string) => selector.replace(/::(?:before|after)/g, ':is(*)');
    try {
      return Array.from(root.querySelectorAll(toElement(shown))).some(
        (el) => !el.matches(toElement(atRest)) && el.getClientRects().length > 0,
      );
    } catch {
      // Some selectors work only in a stylesheet, such as one with a namespace.
      return false;
    }
  };
  return Array.from(root.styleSheets).some((sheet) => Array.from(sheet.cssRules).some(isOpenedBy));
};

interface CardState {
  state: 'loading' | 'loaded' | 'empty' | 'unsupported' | 'error';
  loadKey: string;
  outcome?: DictionaryLookupOutcome;
  expanded: boolean;
  /**
   * Asking again with another AI translator (#7669): shows the skeleton but
   * stays `loaded`, so the footer picker keeps focus and the other cards keep
   * their auto-expand state.
   */
  refreshing?: boolean;
  /** Asked and not answered yet, though a streamed answer may already show. */
  pending?: boolean;
}

export interface UseDictionaryResultsArgs {
  word: string;
  lang?: string;
  /** Where `word` was selected in the book, for the AI context dictionary (#5544). */
  selection?: DictionarySelectionContext;
  /** Save the lookup to the vocabulary builder (#789); also enables the header chips. */
  capture?: VocabularyCapture;
  /** Ask the AI context dictionary alone, on or off in the list (#7497). */
  contextOnly?: boolean;
  /** Ask the X-Ray alone, on or off in the list. */
  xrayOnly?: boolean;
}

// The lookup Pin to Notebook hands over. A word reached through a link wasn't
// selected in the passage or sentence, so it goes without them, as the popup
// itself asks and saves it.
export const lookupToPin = (
  { word, lang, selection, capture, contextOnly, xrayOnly }: UseDictionaryResultsArgs,
  {
    canGoBack,
    currentWord,
    currentSelection,
  }: Pick<DictionaryResultsState, 'canGoBack' | 'currentWord' | 'currentSelection'>,
): UseDictionaryResultsArgs =>
  canGoBack
    ? {
        word: currentWord,
        lang,
        selection: currentSelection,
        capture: capture && { lang: capture.lang },
        contextOnly,
        xrayOnly,
      }
    : { word, lang, selection, capture, contextOnly, xrayOnly };

export interface VocabularyCapture {
  /** Vocabulary language of the book (see `vocabularyLang`). */
  lang: string;
  /** The sentence to save; without it the lookup isn't recorded, only the chips show. */
  occurrence?: VocabularyOccurrence;
}

export interface DictionaryResultsState {
  currentSelection?: DictionarySelectionContext;
  learningBar?: React.ReactNode;
  cycleMastery?: () => void;
  currentWord: string;
  canGoBack: boolean;
  goBack: () => void;
  visibleDefinitionProviders: DictionaryProvider[];
  webSearchProviders: DictionaryProvider[];
  /** Whether the web-search section renders above the dictionaries one (#5083). */
  webSearchFirst: boolean;
  cards: Record<string, CardState>;
  setContainerRef: (id: string) => (el: HTMLDivElement | null) => void;
  handleContainerClick: (e: React.MouseEvent) => void;
  toggleExpanded: (id: string) => void;
  resolveWebSearchUrl: (id: string) => string | undefined;
  onWebSearchClickTauri: (e: React.MouseEvent<HTMLAnchorElement>, id: string) => void;
  noProvidersAtAll: boolean;
  retryLookup?: () => void;
  /** The book the X-Ray alone was asked about. */
  xrayBookKey?: string;
  /** Ask the context dictionary card again with another AI translator (#7669). */
  setContextTranslator: (id: string) => void;
  /** Dictionary popup font-size multiplier (#4443); `1` = default sizes. */
  fontScale: number;
  /** Data URL of the entry image being shown full screen, or `null` (#6018). */
  zoomedImageSrc: string | null;
  closeZoomedImage: () => void;
  /** Whether the current word is being fetched/spoken by the TTS engine (#4876). */
  isSpeaking: boolean;
  /** Pronounce the current word via Edge TTS (falling back to platform speech). */
  speakWord: () => void;
  /** Vocabulary language for the header chips; unset hides them. */
  vocabularyLang?: string;
  manualVocabularyOccurrence?: VocabularyOccurrence;
}

/**
 * State + lookup orchestration shared by the desktop popup and the mobile
 * bottom sheet. Owns:
 *   - the in-component history stack (for in-content link navigation),
 *   - the per-provider lookup fan-out + abort wiring,
 *   - a compact context answer and one selected dictionary at a time,
 *   - external-link delegation (Tauri vs web target="_blank"),
 *   - web-search URL resolution.
 *
 * Both wrappers mount this hook and feed its return value into
 * {@link DictionaryResultsHeader} (sticky title + back + manage gear) and
 * {@link DictionaryResultsBody} (card stack + web-search rows).
 */
export function useDictionaryResults({
  word,
  lang,
  selection,
  capture,
  contextOnly,
  xrayOnly,
}: UseDictionaryResultsArgs): DictionaryResultsState {
  const { appService, envConfig } = useEnv();
  const { dictionaries, settings, setContextTranslatorId, saveCustomDictionaries } =
    useCustomDictionaryStore();
  const isDarkMode = useThemeStore((s) => s.isDarkMode);
  const themeCode = useThemeStore((s) => s.themeCode);
  // Speak the entry as soon as it renders, for dictionaries that carry their
  // own recordings (#6265). Providers without bundled audio ignore it.
  const autoPlayPronunciation = settings.autoPlayPronunciation ?? false;

  const allowXRay = useFeatureEnabled('xray');
  const computedProviders = (
    contextOnly
      ? [contextProvider]
      : xrayOnly
        ? [xrayProvider]
        : getEnabledProviders({
            settings,
            dictionaries,
            fs: appService ?? undefined,
          })
  ).filter((provider) => allowXRay || provider.id !== xrayProvider.id);
  const providersSignature = computedProviders.map((p) => p.id).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const providers = useMemo<DictionaryProvider[]>(() => computedProviders, [providersSignature]);

  const definitionProviders = useMemo(() => providers.filter((p) => p.kind !== 'web'), [providers]);
  const webSearchProviders = useMemo(() => providers.filter((p) => p.kind === 'web'), [providers]);
  // Every provider looks the word up concurrently, but they all speak through
  // one shared <audio> element — arming more than one lets whichever resolves
  // its bytes last cut off the others, in an order nobody chose. Arm only the
  // highest-ranked dictionary that can carry recordings (#6265).
  const autoPlayProviderId = useMemo(
    () => definitionProviders.find((p) => p.kind === 'mdict')?.id,
    [definitionProviders],
  );
  // Web entries live in their own section, so `providerOrder` alone can't lift
  // one above the dictionary cards (#5083). Let the top-most enabled provider
  // decide which section leads. Derived from the full enabled list rather than
  // the visible one so the sections don't reshuffle as lookups settle.
  const webSearchFirst = providers[0]?.kind === 'web';

  const [historyStack, setHistoryStack] = useState<{ word: string; phrase?: boolean }[]>([
    { word: word.trim() },
  ]);
  const current = historyStack[historyStack.length - 1];
  const currentWord = current?.word ?? word.trim();
  // Compared by value: the reader republishes the same selection as a new
  // object (e.g. after shedding native handles), which must not restart the
  // lookups and re-send a paid AI request.
  const selectionKey = selection ? JSON.stringify(selection) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableSelection = useMemo(() => selection, [selectionKey]);

  // Automatic capture: the word selected in the book, with its sentence.
  // Words reached through in-entry links have no sentence and aren't saved.
  // With saving off, a word marked Learning or Mastered still keeps the
  // sentences it is looked up in (#7691). A name looked up in the X-Ray is
  // saved only once marked, as with saving off (#8257).
  const saveLookups = settings.saveLookupsToVocabulary !== false && !xrayOnly;
  const auto = useLearningUiStore((s) => s.autoDetectPhrases);
  const base = word.trim();
  const sentence = capture?.occurrence?.sentence ?? '';
  const phraseContexts = useMemo(() => {
    const found = new Map<string, DictionarySelectionContext>();
    if (!auto || xrayOnly || contextOnly || !base || stableSelection?.surfaceText) return found;
    // buildSelectionContext trims both sides of the selected text.
    const before = stableSelection ? stableSelection.before.slice(-125) + ' ' : undefined;
    const text =
      before != null ? before + base + ' ' + stableSelection?.after.slice(0, 125) : sentence;
    const offset = before?.length ?? text.toLowerCase().indexOf(base.toLowerCase());
    for (const hit of detectPhrases(text, offset, base.length)) {
      if (hit.canonical === base || found.has(hit.canonical)) continue;
      found.set(hit.canonical, {
        ...stableSelection,
        before: text.slice(0, hit.startOffset).trim(),
        surfaceText: hit.phrase,
        after: text.slice(hit.endOffset).trim(),
      });
    }
    return found;
  }, [base, stableSelection, sentence, auto, xrayOnly, contextOnly]);
  // Only suggestions come from the passage. In-entry links remain context-free.
  const currentSelection =
    historyStack.length === 1
      ? stableSelection
      : current?.phrase
        ? phraseContexts.get(currentWord)
        : undefined;
  const key = normalizeWordKey(currentWord);
  const entry = useVocabularyStore((s) => s.entries[entryId(capture?.lang ?? 'und', key)]);
  const saved = entry?.deletedAt ? undefined : entry;
  const level = saved ? getMasteryLevel(saved) : 'new';
  const cycleMastery =
    capture && key
      ? () => {
          const store = useVocabularyStore.getState();
          if (!saved && capture.occurrence && (historyStack.length === 1 || current?.phrase))
            store.recordLookup({
              word: currentWord,
              lang: capture.lang,
              occurrence: capture.occurrence,
            });
          store.setMasteryLevel(
            store.ensureEntry(currentWord, capture.lang),
            (
              {
                new: 'learning',
                learning: 'familiar',
                familiar: 'mastered',
                mastered: 'new',
              } as const
            )[level],
          );
        }
      : undefined;
  const meta = useMemo(
    () =>
      /^(en|eng|und)(-|$)/i.test(capture?.lang ?? lang ?? 'en')
        ? (englishIndex.get(key) ??
          lemmatizeEnglish(key)
            .map((form) => englishIndex.get(form))
            .find(Boolean))
        : undefined,
    [capture?.lang, lang, key],
  );
  const badges = new Set([
    saved?.cefr ?? meta?.cefr,
    ...(saved?.tags ?? []),
    ...(meta?.tags ?? []),
  ]);
  const switchWord = (next: string) => {
    if (next === currentWord) return;
    setHistoryStack(
      next === base ? [{ word: base }] : [{ word: base }, { word: next, phrase: true }],
    );
    if (!capture) return;
    const store = useVocabularyStore.getState();
    if (saveLookups || store.isMarked(next, capture.lang)) {
      if (next === base) store.incrementLookup(entryId(capture.lang, normalizeWordKey(base)));
      else store.recordLookup({ word: next, lang: capture.lang, occurrence: capture.occurrence });
    }
  };
  // Keep this local to one open dictionary. Replayed effects must not inflate
  // the count, but closing and looking up the same word again must count.
  const recordedLookup = useRef<string | null>(null);
  useEffect(() => {
    // No sentence means a re-lookup (from the vocabulary window): chips only.
    if (!capture?.occurrence) {
      recordedLookup.current = null;
      return;
    }
    const { bookHash, sentence } = capture.occurrence;
    const lookup = JSON.stringify([word, capture.lang, bookHash, sentence]);
    if (recordedLookup.current === lookup) return;
    const vocabulary = useVocabularyStore.getState();
    if (!saveLookups && !vocabulary.isMarked(word, capture.lang)) {
      recordedLookup.current = null;
      return;
    }
    vocabulary.recordLookup({
      word,
      lang: capture.lang,
      occurrence: capture.occurrence,
    });
    recordedLookup.current = lookup;
    // Keyed on the occurrence's book and sentence rather than the capture
    // object, so a new sentence for the same word is saved too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    word,
    capture?.lang,
    capture?.occurrence?.bookHash,
    capture?.occurrence?.sentence,
    saveLookups,
  ]);

  // Reset the history when the host reopens with a new word from outside
  // (selection change in the reader). A double-click selection can carry
  // trailing whitespace, so trim before seeding.
  useEffect(() => {
    setHistoryStack([{ word: word.trim() }]);
  }, [word]);

  const [cards, setCards] = useState<Record<string, CardState>>({});

  const containerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const setContainerRef = useCallback(
    (id: string) => (el: HTMLDivElement | null) => {
      if (el) containerRefs.current.set(id, el);
      else containerRefs.current.delete(id);
    },
    [],
  );

  const pushWord = useCallback((next: string) => {
    const trimmed = next.trim();
    if (!trimmed) return;
    setHistoryStack((prev) => {
      if (prev[prev.length - 1]?.word === trimmed) return prev;
      return [...prev, { word: trimmed }];
    });
  }, []);

  const goBack = useCallback(() => {
    setHistoryStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  // Pronounce the current headword (#4876). `isSpeaking` covers both the
  // Edge fetch and playback so the header button can show one active state.
  const [isSpeaking, setIsSpeaking] = useState(false);
  const langCode = typeof lang === 'string' ? lang : Array.isArray(lang) ? lang[0] : undefined;
  // The X-Ray alone looks again when the book's X-Ray grows.
  const xrayRevision = useXRayStore((s) => (xrayOnly ? s.revision : 0));
  const [retry, setRetry] = useState(0);
  const loadKey = `${currentWord}::${langCode || ''}::${xrayRevision}::${retry}`;
  const speakWord = useCallback(() => {
    // Warm the audio context synchronously inside the click gesture; the
    // synth/play happens after a network await, outside the gesture window.
    warmWordAudio();
    setIsSpeaking(true);
    void pronounceWord(currentWord, langCode, { appService }, (status) => {
      if (status !== 'playing') setIsSpeaking(false);
    });
  }, [currentWord, langCode, appService]);

  // Stop any in-flight pronunciation when the word changes (in-content
  // navigation / reopen) or the popup unmounts.
  useEffect(() => {
    return () => cancelWordPronounce();
  }, []);
  useEffect(() => {
    cancelWordPronounce();
    setIsSpeaking(false);
  }, [currentWord]);

  const toggleExpanded = useCallback((id: string) => {
    setCards((prev) => {
      const old = prev[id];
      if (!old) return prev;
      return { ...prev, [id]: { ...old, expanded: !old.expanded } };
    });
  }, []);

  const [zoomedImageSrc, setZoomedImageSrc] = useState<string | null>(null);
  // Reading the image out of the entry is async, so a second tap (or a close)
  // while the first is still decoding must win. Only the newest request paints.
  const zoomRequestRef = useRef(0);
  const closeZoomedImage = useCallback(() => {
    zoomRequestRef.current += 1;
    setZoomedImageSrc(null);
  }, []);

  // Click delegation inside provider-rendered DOM. MDict entries render in a
  // shadow root, where `e.target` is retargeted to the host — only the composed
  // path names the element that was actually clicked.
  const handleContainerClick = useCallback((e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    let image: HTMLImageElement | null = null;
    let anchor: HTMLAnchorElement | null = null;
    for (const node of e.nativeEvent.composedPath()) {
      if (node === e.currentTarget) break;
      if (!(node instanceof Element)) continue;
      if (!image && node.tagName === 'IMG') image = node as HTMLImageElement;
      // Only a real link claims the tap: MDX bodies wrap illustrations in
      // hrefless anchors (OALD9 uses `<a class="topic no-href">`), which are
      // markup, not navigation.
      if (!anchor && node.tagName === 'A' && node.hasAttribute('href')) {
        anchor = node as HTMLAnchorElement;
      }
    }

    // Tap an illustration to blow it up, as in the book itself (#6018). An
    // image wrapped in a link belongs to the link.
    const imageSrc = anchor ? null : fullResolutionSrc(image);
    if (imageSrc) {
      e.preventDefault();
      const request = ++zoomRequestRef.current;
      void convertBlobUrlToDataUrl(imageSrc)
        .then((src) => {
          if (zoomRequestRef.current === request) setZoomedImageSrc(src);
        })
        .catch((err) => {
          console.warn('Failed to load dictionary image', imageSrc, err);
        });
      return;
    }

    // External links: on Tauri we route http(s) anchors through `openUrl`
    // because target="_blank" doesn't work; on web the anchor handles it.
    if (!isTauri || !anchor) return;
    const rawHref = anchor.getAttribute('href');
    if (!rawHref || !/^https?:\/\//i.test(rawHref)) return;
    e.preventDefault();
    void openUrl(rawHref).catch((err) => {
      console.warn('Failed to open external URL', rawHref, err);
    });
  }, []);

  // One in-flight lookup per provider; a new lookup for a provider aborts its
  // previous one.
  const controllersRef = useRef(new Map<string, AbortController>());
  const lookupProvider = useCallback(
    (provider: DictionaryProvider) => {
      controllersRef.current.get(provider.id)?.abort();
      const controller = new AbortController();
      controllersRef.current.set(provider.id, controller);

      const run = async () => {
        let outcome: DictionaryLookupOutcome;
        try {
          if (provider.init) await provider.init();
          const container = containerRefs.current.get(provider.id);
          if (!container) {
            outcome = { ok: false, reason: 'error', message: 'no container' };
          } else {
            // Try case/Unicode variants, lemmas, then accent-folded
            // fallbacks across providers, keeping the first hit.
            outcome = { ok: false, reason: 'empty' };
            for (const candidate of buildLookupCandidates(currentWord, langCode)) {
              container.replaceChildren();
              outcome = await provider.lookup(candidate, {
                hasOtherDictionaries: definitionProviders.length > 1,
                lang: langCode,
                signal: controller.signal,
                container,
                onNavigate: pushWord,
                isDarkMode,
                bg: themeCode.bg,
                fg: themeCode.fg,
                autoPlayPronunciation: autoPlayPronunciation && provider.id === autoPlayProviderId,
                selection: currentSelection,
                onUpdate: () => {
                  if (controller.signal.aborted) return;
                  setCards((prev) => {
                    const old = prev[provider.id];
                    if (!old || old.loadKey !== loadKey) return prev;
                    if (old.state !== 'loading' && !old.refreshing) return prev;
                    return {
                      ...prev,
                      [provider.id]: { ...old, state: 'loaded', refreshing: false },
                    };
                  });
                },
              });
              if (controller.signal.aborted) return;
              if (outcome.ok || outcome.reason !== 'empty') break;
            }
          }
        } catch (err) {
          outcome = {
            ok: false,
            reason: 'error',
            message: err instanceof Error ? err.message : String(err),
          };
        }
        if (controller.signal.aborted) return;
        const state = outcome.ok
          ? 'loaded'
          : outcome.reason === 'empty'
            ? 'empty'
            : outcome.reason === 'unsupported'
              ? 'unsupported'
              : 'error';
        setCards((prev) => {
          const old = prev[provider.id];
          if (!old || old.loadKey !== loadKey) return prev;
          return {
            ...prev,
            [provider.id]: { ...old, state, outcome, refreshing: false, pending: false },
          };
        });
      };
      void run();
    },
    [
      loadKey,
      currentWord,
      langCode,
      pushWord,
      isDarkMode,
      themeCode.bg,
      themeCode.fg,
      autoPlayPronunciation,
      autoPlayProviderId,
      definitionProviders,
      currentSelection,
    ],
  );

  // Lookup orchestration: fan out across all definition providers in
  // parallel whenever currentWord (or the provider list) changes.
  useEffect(() => {
    if (!definitionProviders.length) return;

    setCards(() => {
      const next: Record<string, CardState> = {};
      for (const provider of definitionProviders) {
        next[provider.id] = {
          state: 'loading',
          loadKey,
          outcome: undefined,
          expanded:
            provider.id !== BUILTIN_PROVIDER_IDS.context || definitionProviders.length === 1,
          pending: true,
        };
      }
      return next;
    });
    definitionProviders.forEach(lookupProvider);

    const controllers = controllersRef.current;
    return () => controllers.forEach((c) => c.abort());
  }, [definitionProviders, lookupProvider]);

  // Switching the AI translator re-asks the context dictionary card only.
  const setContextTranslator = useCallback(
    (id: string) => {
      setContextTranslatorId(id);
      void saveCustomDictionaries(envConfig);
      const provider = definitionProviders.find((p) => p.id === BUILTIN_PROVIDER_IDS.context);
      if (!provider) return;
      setCards((prev) => {
        const old = prev[provider.id];
        if (!old) return prev;
        return { ...prev, [provider.id]: { ...old, refreshing: true, pending: true } };
      });
      lookupProvider(provider);
    },
    [definitionProviders, lookupProvider, envConfig],
  );

  // Visible cards = providers that are still loading or finished with a
  // result. Empty/unsupported/error cards are removed entirely.
  const visibleDefinitionProviders = definitionProviders.filter((p) => {
    const card = cards[p.id];
    if (!card) return true;
    // A new query must remount containers hidden by the previous empty result
    // before the lookup effect asks providers to render into them.
    return card.loadKey !== loadKey || card.state === 'loading' || card.state === 'loaded';
  });

  const resolveWebSearchUrl = useCallback(
    (id: string): string | undefined => {
      if (id.startsWith('web:builtin:')) {
        const tpl = getBuiltinWebSearch(id);
        return tpl ? substituteUrlTemplate(tpl.urlTemplate, currentWord) : undefined;
      }
      const list: WebSearchEntry[] = settings.webSearches ?? [];
      const tpl = list.find((t) => t.id === id);
      if (!tpl || tpl.deletedAt) return undefined;
      return substituteUrlTemplate(tpl.urlTemplate, currentWord);
    },
    [currentWord, settings.webSearches],
  );

  const onWebSearchClickTauri = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
      if (!isTauri) return;
      e.preventDefault();
      const url = resolveWebSearchUrl(id);
      if (!url) return;
      void openUrl(url).catch((err) => {
        console.warn('Failed to open external URL', url, err);
      });
    },
    [resolveWebSearchUrl],
  );

  const canGoBack = historyStack.length > 1;
  const noProvidersAtAll = providers.length === 0;

  return {
    cycleMastery,
    currentSelection,
    learningBar:
      (phraseContexts.size > 0 || Array.from(badges).some(Boolean)) && !xrayOnly ? (
        <>
          {phraseContexts.size > 0 &&
            [base, ...phraseContexts.keys()].map((item) => (
              <button
                type='button'
                key={item}
                aria-pressed={item === currentWord}
                className='min-h-10 rounded-full px-3 hover:bg-base-content/[0.045] aria-pressed:bg-base-content/[0.09] motion-safe:transition-colors motion-safe:duration-[160ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'
                onClick={() => switchWord(item)}
              >
                {item}
              </button>
            ))}
          {Array.from(badges).map(
            (tag) =>
              tag && (
                <span className='rounded-md bg-base-content/[0.06] px-2 py-1' key={tag}>
                  {tag}
                </span>
              ),
          )}
        </>
      ) : null,
    currentWord,
    canGoBack,
    goBack,
    visibleDefinitionProviders,
    webSearchProviders,
    webSearchFirst,
    cards,
    setContainerRef,
    handleContainerClick,
    toggleExpanded,
    resolveWebSearchUrl,
    onWebSearchClickTauri,
    noProvidersAtAll,
    retryLookup: () => setRetry((n) => n + 1),
    xrayBookKey: xrayOnly ? selection?.bookKey : undefined,
    setContextTranslator,
    fontScale: settings.fontScale ?? 1,
    zoomedImageSrc,
    closeZoomedImage,
    isSpeaking,
    speakWord,
    vocabularyLang: capture?.lang,
    manualVocabularyOccurrence:
      !saveLookups && (historyStack.length === 1 || current?.phrase)
        ? capture?.occurrence
        : undefined,
  };
}

interface DictionaryResultsHeaderProps {
  headerClassName?: string;
  currentWord: string;
  canGoBack: boolean;
  goBack: () => void;
  onManage?: () => void;
  /** Move the lookup into the Notebook's Dictionary tab (#7730); omit to hide the pin. */
  onPin?: () => void;
  /** Pronounce the current word (#4876); omit to hide the speaker button. */
  onSpeak?: () => void;
  /** Whether pronunciation is in progress, for the active button state. */
  speaking?: boolean;
  /** Shows the mastery selector for `currentWord` in this language. */
  vocabularyLang?: string;
  manualVocabularyOccurrence?: VocabularyOccurrence;
  /** Pointer handlers that make the title row a handle for moving the popup (#7713). */
  dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
  /** Direction of where it sits: the Notebook panel's when docked, else the UI's. */
  dir?: 'ltr' | 'rtl';
}

export const VocabularyChips: React.FC<{
  word: string;
  lang: string;
  occurrence?: VocabularyOccurrence;
}> = ({ word, lang, occurrence }) => {
  const _ = useTranslation();
  const id = entryId(lang, normalizeWordKey(word));
  const entry = useVocabularyStore((s) => s.entries[id]);
  const saved = entry?.deletedAt ? undefined : entry;
  const level = saved ? getMasteryLevel(saved) : 'new';
  const choose = (target: MasteryLevel) => {
    if (target === level) return;
    const store = useVocabularyStore.getState();
    if (target !== 'new' && occurrence && !store.isMarked(word, lang))
      store.recordLookup({ word, lang, occurrence });
    store.setMasteryLevel(store.ensureEntry(word, lang), target);
  };
  const chips: { state: MasteryLevel; label: string }[] = [
    { state: 'new', label: _('New') },
    { state: 'learning', label: _('Learning') },
    { state: 'familiar', label: _('Familiar') },
    { state: 'mastered', label: _('Mastered') },
  ];
  return (
    <div className='flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-2'>
      <div role='group' aria-label={_('Mastery')} className='flex max-w-full flex-wrap gap-0.5'>
        {chips.map((chip) => {
          const active = level === chip.state;
          return (
            <button
              key={chip.state}
              type='button'
              aria-pressed={active}
              onClick={() => choose(chip.state)}
              className={clsx(
                'min-h-8 rounded-lg px-2 text-xs pointer-coarse:min-h-10',
                active
                  ? 'dict-level-current eink-bordered font-semibold'
                  : 'text-base-content/75 not-eink:hover:bg-base-content/5',
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
      {!!saved?.lookupCount && (
        <span className='ms-auto text-xs tabular-nums text-base-content/70'>
          {_('Lookups: {{n}}', { n: saved.lookupCount })}
        </span>
      )}
    </div>
  );
};

/**
 * The Word Lens hint for a Learning word, typed while its definition is in
 * view (#7325). Saves on Enter, on blur, and when the popup closes mid-edit.
 */
const LearningHintField: React.FC<{ word: string; lang: string }> = ({ word, lang }) => {
  const _ = useTranslation();
  const id = entryId(lang, normalizeWordKey(word));
  const learning = useVocabularyStore((s) => {
    const e = s.entries[id];
    return !!e && !e.deletedAt && e.state === 'learning';
  });
  const savedHint = useVocabularyStore((s) => s.entries[id]?.hint ?? '');
  const [value, setValue] = useState(savedHint);
  // What the reader typed and hasn't saved yet; null until they type, so a
  // hint synced in meanwhile isn't overwritten by the stale field.
  const editRef = useRef<string | null>(null);
  // An untouched field follows the saved hint; typing keeps the reader's text.
  useEffect(() => {
    if (editRef.current === null) setValue(savedHint);
  }, [savedHint]);

  const save = useCallback(() => {
    const typed = editRef.current;
    editRef.current = null;
    const store = useVocabularyStore.getState();
    if (typed !== null && typed.trim() !== (store.entries[id]?.hint ?? '')) {
      store.setHint(id, typed);
    }
  }, [id]);
  useEffect(() => (learning ? save : undefined), [learning, save]);

  if (!learning) return null;
  return (
    <div className='px-4 pb-1'>
      <input
        aria-label={_('Hint')}
        value={value}
        maxLength={80}
        onChange={(e) => {
          setValue(e.target.value);
          editRef.current = e.target.value;
        }}
        onBlur={save}
        onKeyDown={(e) => {
          // keyCode 229: WebKit's Enter that confirms an IME composition.
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) save();
        }}
        placeholder={_('Short hint shown above the word')}
        className='eink-bordered input input-sm border-base-content/20 w-full'
      />
    </div>
  );
};

export const DictionaryResultsHeader: React.FC<DictionaryResultsHeaderProps> = ({
  headerClassName,
  currentWord,
  canGoBack,
  goBack,
  onManage,
  onPin,
  onSpeak,
  speaking,
  vocabularyLang,
  manualVocabularyOccurrence,
  dragHandleProps,
  dir,
}) => {
  const _ = useTranslation();
  // `rtl:` would also match under `<html dir=rtl>` or an RTL book's panel.
  const mirror = (dir ?? getDirFromUILanguage()) === 'rtl';
  const iconButtonClassName =
    'btn btn-ghost btn-circle size-9 min-h-9 shrink-0 text-base-content/70 hover:text-base-content pointer-coarse:size-11';
  return (
    <div className={clsx('w-full', headerClassName)}>
      <div
        {...dragHandleProps}
        className={clsx(
          'flex min-h-12 w-full items-center gap-1 pe-2 ps-4',
          dragHandleProps && 'cursor-move touch-none select-none',
        )}
      >
        {canGoBack && (
          <button
            type='button'
            aria-label={_('Back')}
            onClick={goBack}
            className={clsx(iconButtonClassName, '-ms-2')}
          >
            <MdArrowBack size={20} className={mirror ? '-scale-x-100' : undefined} />
          </button>
        )}
        <span
          data-testid='dict-title'
          dir='auto'
          title={currentWord}
          className='min-w-0 truncate font-serif text-2xl font-semibold leading-tight'
        >
          {currentWord}
        </span>
        {onSpeak && (
          <button
            type='button'
            aria-label={_('Speak')}
            title={_('Speak')}
            aria-pressed={!!speaking}
            onClick={onSpeak}
            className={clsx(iconButtonClassName, 'dict-speak')}
          >
            <MdVolumeUp size={21} />
          </button>
        )}
        <div className='ms-auto flex shrink-0'>
          {onPin && (
            <button
              type='button'
              aria-label={_('Pin to Notebook')}
              title={_('Pin to Notebook')}
              onClick={onPin}
              className={iconButtonClassName}
            >
              <MdOutlinePushPin size={18} />
            </button>
          )}
          {onManage && (
            <button
              type='button'
              aria-label={_('Manage Dictionaries')}
              title={_('Manage Dictionaries')}
              onClick={onManage}
              className={iconButtonClassName}
            >
              <MdSettings size={18} />
            </button>
          )}
        </div>
      </div>
      {vocabularyLang && normalizeWordKey(currentWord) ? (
        <>
          <VocabularyChips
            word={currentWord}
            lang={vocabularyLang}
            occurrence={manualVocabularyOccurrence}
          />
          <LearningHintField key={currentWord} word={currentWord} lang={vocabularyLang} />
        </>
      ) : null}
    </div>
  );
};

interface DictionaryResultsBodyProps extends DictionaryResultsState {
  /** In the Notebook a tap only unfolds a card: one that clears a selection
   * must not fold it and lose the place (#7788). */
  keepOpenOnTap?: boolean;
  /** Direction of where it sits: the Notebook panel's when docked, else the UI's. */
  dir?: 'ltr' | 'rtl';
}

export const DictionaryResultsBody: React.FC<DictionaryResultsBodyProps> = ({
  learningBar,
  visibleDefinitionProviders,
  webSearchProviders,
  webSearchFirst,
  cards,
  setContainerRef,
  handleContainerClick,
  toggleExpanded,
  resolveWebSearchUrl,
  onWebSearchClickTauri,
  noProvidersAtAll,
  retryLookup,
  xrayBookKey,
  currentWord,
  setContextTranslator,
  fontScale,
  zoomedImageSrc,
  closeZoomedImage,
  keepOpenOnTap = false,
  dir,
}) => {
  const _ = useTranslation();
  const xrayEnabled = useFeatureEnabled('xray');
  const mirror = (dir ?? getDirFromUILanguage()) === 'rtl';
  const safeAreaInsets = useThemeStore((s) => s.safeAreaInsets);
  const unifiedLookup = useAIUnifiedStore((s) => !!s.routes.lookup);
  const contextTranslators = unifiedLookup ? [] : getLLMTranslators();
  const noResult = !visibleDefinitionProviders.length && !webSearchProviders.length;
  const failed = noResult && Object.values(cards).some((card) => card.state === 'error');
  const unavailable = noResult && Object.values(cards).some((card) => card.state === 'unsupported');
  const [chosenId, setChosenId] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const context = visibleDefinitionProviders.find((p) => p.id === BUILTIN_PROVIDER_IDS.context);
  const sources = visibleDefinitionProviders.filter((p) => p !== context);
  const activeSource = sources.find((p) => p.id === chosenId) ?? sources[0];
  const labelFor = (p: DictionaryProvider) => {
    const outcome = cards[p.id]?.outcome;
    return outcome?.ok && outcome.sourceLabel ? outcome.sourceLabel : _(p.label);
  };

  const sectionClassName = 'px-4 pt-1 [&+section]:pt-3';
  // Keep the top two shortcuts stable even when using a lower-ranked source.
  const shortcuts = sources.slice(0, 3);
  if (activeSource && !shortcuts.includes(activeSource)) shortcuts[2] = activeSource;
  const names = shortcuts.map((source) => dictionaryTabName(labelFor(source), _));
  const chooseDictionary = (id: string) => {
    if (activeSource?.id === id) return;
    // If the user scrolled deep into a long entry, reveal the next entry's
    // beginning just below the sticky buttons. Leave a visible AI card alone.
    const scroller = scrollRef.current;
    const entry = scroller?.querySelector<HTMLElement>('[data-current-source]');
    const bar = scroller?.querySelector<HTMLElement>('.dictionary-sources');
    if (scroller && entry && bar) {
      const overlap = bar.getBoundingClientRect().bottom - entry.getBoundingClientRect().top;
      if (overlap > 0) scroller.scrollTop -= overlap;
    }
    setChosenId(id);
  };
  const switcher = sources.length > 1 && activeSource && (
    <li className='dictionary-sources'>
      <div role='group' aria-label={_('Dictionaries')} className='flex items-stretch'>
        {shortcuts.map((source, index) => (
          <button
            type='button'
            key={source.id}
            title={labelFor(source)}
            aria-pressed={source === activeSource}
            className='dict-source min-w-0 flex-1 truncate px-1 text-sm'
            onClick={() => chooseDictionary(source.id)}
            onKeyDown={(event) => {
              const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              if (!delta) return;
              event.preventDefault();
              event.stopPropagation();
              const count = shortcuts.length;
              const next = (index + (mirror ? -delta : delta) + count) % count;
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            }}
          >
            {names.indexOf(names[index]!) !== names.lastIndexOf(names[index]!)
              ? `${names[index]} ${index + 1}`
              : names[index]}
          </button>
        ))}
        {sources.length > 3 && (
          <div className='relative flex shrink-0 items-center justify-center rounded-lg ps-2 text-sm'>
            <span aria-hidden='true'>{_('More')}</span>
            <MdChevronRight aria-hidden='true' className='rotate-90' size={16} />
            <select
              aria-label={_('Switch dictionary')}
              title={labelFor(activeSource)}
              value={activeSource.id}
              className='select dictionary-picker absolute! inset-0 h-full! w-full! min-w-0! cursor-pointer opacity-0'
              onChange={(event) => chooseDictionary(event.target.value)}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {sources.map((source) => (
                <option key={source.id} value={source.id} title={labelFor(source)}>
                  {dictionaryPickerName(labelFor(source), _)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </li>
  );

  const definitionsSection = visibleDefinitionProviders.length > 0 && (
    <section className={sectionClassName}>
      <h3 className='sr-only'>{_('Dictionaries')}</h3>
      <ul className='flex flex-col gap-2'>
        {(context ? [context, ...sources] : sources).map((p) => {
          const card = cards[p.id];
          const isLoading = !card || card.state === 'loading';
          const showSkeleton = isLoading || !!card.refreshing;
          const expanded = card?.expanded ?? false;
          const isContext = p === context;
          return (
            <React.Fragment key={p.id}>
              {p === sources[0] && switcher}
              <li
                hidden={!isContext && p !== activeSource}
                data-current-source={p === activeSource || undefined}
                className='min-w-0'
              >
                <div
                  data-testid='dict-card'
                  role='button'
                  tabIndex={0}
                  aria-expanded={expanded}
                  onClick={(e) => {
                    if (keepOpenOnTap && expanded) return;
                    // Releasing a drag that selected text isn't a tap (#7731). A
                    // double click still toggles twice, as before.
                    if (e.detail < 2 && document.getSelection()?.isCollapsed === false) return;
                    const path = e.nativeEvent.composedPath();
                    for (const node of path) {
                      if (node === e.currentTarget) break;
                      if (node instanceof Element) {
                        const tag = node.tagName;
                        if (tag === 'A' || tag === 'BUTTON' || tag === 'IMG' || tag === 'SELECT')
                          return;
                        // Folding the card would hide what this tap just opened.
                        if (expanded && (tag === 'SUMMARY' || tag === 'INPUT')) return;
                        // A tap on a label is followed by one on its input.
                        if (
                          node instanceof HTMLLabelElement &&
                          node.control &&
                          node.control !== path[0] &&
                          !node.control.matches(':disabled')
                        )
                          return;
                      }
                    }
                    if (expanded && path[0] instanceof Element && opensPopup(path[0])) return;
                    toggleExpanded(p.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpanded(p.id);
                    }
                  }}
                  className={clsx(
                    'cursor-pointer',
                    isContext && 'dict-context rounded-xl px-3 pb-2 pt-1',
                  )}
                >
                  {isContext && (
                    <div className='mb-1 flex min-h-8 items-center gap-1.5'>
                      <MdAutoAwesome aria-hidden='true' className='dict-spark' size={16} />
                      <span className='text-sm font-semibold'>{_('AI meaning in context')}</span>
                      <MdChevronRight
                        className={clsx(
                          'ms-auto shrink-0',
                          expanded ? 'rotate-90' : mirror && '-scale-x-100',
                        )}
                        size={18}
                      />
                    </div>
                  )}
                  {showSkeleton && (
                    <div
                      data-testid='dict-card-skeleton'
                      className='bg-base-200/50 h-12 animate-pulse rounded-sm'
                    />
                  )}
                  <div
                    ref={setContainerRef(p.id)}
                    onClick={handleContainerClick}
                    // `data-dict-content` + `--dict-font-scale` drive the
                    // popup font-size rules in globals.css (#4443): the
                    // light-DOM `font-size` cascade and the MDict shadow
                    // `::part(dict-content)` rule both read this scope.
                    data-dict-content=''
                    data-same-word={card?.outcome?.ok && card.outcome.headword === currentWord}
                    style={{ '--dict-font-scale': fontScale } as React.CSSProperties}
                    className={clsx(
                      'font-sans',
                      isContext &&
                        !expanded &&
                        '[&>hgroup]:hidden [&>p:not(:first-of-type)]:hidden [&>h2]:hidden [&>ul]:hidden [&>p]:mt-0',
                      showSkeleton && 'hidden',
                      !isLoading &&
                        !expanded &&
                        'line-clamp-4 max-h-40 overflow-hidden [-webkit-box-orient:vertical] [display:-webkit-box]',
                    )}
                  />
                  {!isLoading && (isContext || sources.length === 1) && (
                    <div className='mt-1'>
                      {p.id === BUILTIN_PROVIDER_IDS.context && contextTranslators.length > 1 ? (
                        <Select
                          ariaLabel={_('AI Translator')}
                          value={getContextTranslator()?.id ?? ''}
                          onChange={(e) => setContextTranslator(e.target.value)}
                          options={contextTranslators.map((t) => ({ value: t.id, label: t.name }))}
                          className='not-eink:opacity-60 focus-visible:ring-base-content/15 -ms-3 h-6 min-h-6 text-xs focus-visible:ring-2'
                        />
                      ) : (
                        (!isContext || expanded || unifiedLookup) && (
                          <span className='not-eink:opacity-60 text-xs'>{labelFor(p)}</span>
                        )
                      )}
                    </div>
                  )}
                </div>
              </li>
            </React.Fragment>
          );
        })}
      </ul>
    </section>
  );

  const webSearchSection = webSearchProviders.length > 0 && (
    <section className={sectionClassName}>
      <h3 className='not-eink:opacity-60 mb-1 text-xs font-medium uppercase tracking-wide'>
        {_('Search the web')}
      </h3>
      <ul className='flex flex-col'>
        {webSearchProviders.map((p) => {
          const url = resolveWebSearchUrl(p.id);
          return (
            <li key={p.id}>
              <a
                href={url ?? '#'}
                target={isTauri ? undefined : '_blank'}
                rel='noopener noreferrer'
                onClick={(e) => onWebSearchClickTauri(e, p.id)}
                className='hover:bg-base-200/40 flex w-full items-center justify-between rounded-md px-2 py-3 text-start text-sm no-underline'
              >
                <span>{_(p.label)}</span>
                <MdChevronRight
                  className={clsx('not-eink:opacity-60', mirror && '-scale-x-100')}
                  size={18}
                />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div ref={scrollRef} className='min-h-0 flex-1 overflow-y-auto pb-3'>
        {learningBar && (
          <div className='flex flex-wrap items-center gap-1 px-4 text-xs'>{learningBar}</div>
        )}
        {noProvidersAtAll ? (
          <div className='flex h-full flex-col items-center justify-center px-6 text-center'>
            <h1 className='text-base font-bold'>{_('No dictionaries enabled')}</h1>
            <p className='not-eink:opacity-70 mt-2 text-sm'>
              {_('Enable a dictionary in Settings → Language → Dictionaries.')}
            </p>
          </div>
        ) : xrayEnabled && xrayBookKey && !definitionsSection ? (
          <XRayStatus bookKey={xrayBookKey} word={currentWord} />
        ) : noResult ? (
          <div
            className='flex flex-col items-center gap-2 px-4 py-6 text-center text-sm'
            role='status'
          >
            {failed
              ? _('Dictionary lookup failed.')
              : unavailable
                ? _('Dictionary unavailable for this lookup.')
                : _('No matching entry found.')}
            {failed && retryLookup && (
              <button type='button' className='btn btn-sm btn-ghost' onClick={retryLookup}>
                {_('Try Again')}
              </button>
            )}
          </div>
        ) : webSearchFirst ? (
          <>
            {webSearchSection}
            {definitionsSection}
          </>
        ) : (
          <>
            {definitionsSection}
            {webSearchSection}
          </>
        )}
      </div>
      {zoomedImageSrc && (
        <ModalPortal showOverlay={false}>
          <ImageViewer
            gridInsets={safeAreaInsets ?? ZERO_INSETS}
            src={zoomedImageSrc}
            onClose={closeZoomedImage}
          />
        </ModalPortal>
      )}
    </div>
  );
};
