import { getUnifiedAIService, PretranslationQueue, useAIUnifiedStore } from '@/services/ai/unified';
import { AIRequestError } from '@/services/ai/unified/providerError';
import { useEffect, useEffectEvent, useRef } from 'react';
import { FoliateView } from '@/types/view';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useBookProgress } from '@/store/readerProgressStore';
import { useTranslator } from '@/hooks/useTranslator';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { walkTextNodes } from '@/utils/walk';
import { isSameLang } from '@/utils/lang';
import { getLocale } from '@/utils/misc';
import { getDirFromLanguage } from '@/utils/rtl';
import {
  decodeTranslatedText,
  extractSourcePayload,
  sanitizeTranslatedMarkup,
  splitMarkupIntoChunks,
} from '@/app/reader/utils/translationMarkup';
import { keepScrolledPosition } from '@/app/reader/utils/keepScrolledPosition';
import { resolveTargetLang, splitTextIntoSentenceChunks } from '@/services/translators/utils';

/**
 * Markup inflates the payload and the provider's length cap counts the tags,
 * while the chunker splits on sentence boundaries and would cut through a tag.
 * Rather than build markup-aware chunking, longer formatted paragraphs fall
 * back to the plain-text path (losing formatting, exactly as before).
 *
 * Set to the verified hard limit of the only provider that currently opts in:
 * Bing accepts exactly 1000 UTF-16 code units and answers `statusCode: 400` at
 * 1001. Anything lower needlessly gives up formatting on paragraphs that would
 * have fit.
 */
const MAX_MARKUP_PAYLOAD_CHARS = 1000;

/**
 * Builds the node appended to a source paragraph to carry its translation.
 *
 * A single <font> rather than nested wrappers: it keeps the CFI path into
 * translated text two levels shallower, and puts `display: block` on the
 * element itself instead of on a block nested inside an inline parent. <font>
 * specifically because book CSS never targets it (so the wrapper picks up no
 * styling from the book) and because it is on INLINE_FORMATTING_TAGS, so the
 * enclosing source div keeps its paragraph layout.
 *
 * `content` may be a plain string or a sanitized fragment carrying the source's
 * inline formatting — the markup inside is *meant* to inherit the book's rules
 * so the translation matches the original's styling.
 */
export const createTranslationTargetNode = ({
  translatedText,
  content,
  lang,
  targetBlockClassName,
  hidden,
  widthLineBreak,
}: {
  translatedText?: string;
  content?: DocumentFragment;
  lang: string;
  targetBlockClassName: string;
  hidden: boolean;
  widthLineBreak: boolean;
}) => {
  const wrapper = document.createElement('font');
  wrapper.className = `translation-target ${targetBlockClassName} ${hidden ? 'hidden' : ''}`.trim();
  wrapper.setAttribute('translation-element-mark', '1');
  wrapper.setAttribute('lang', lang);
  // Set the base direction from the target language so justified RTL text
  // (e.g. Arabic) aligns to the start (right) instead of inheriting the
  // source document's LTR direction.
  wrapper.setAttribute('dir', getDirFromLanguage(lang));
  if (widthLineBreak) {
    wrapper.appendChild(document.createElement('br'));
  }

  if (content) {
    wrapper.appendChild(content);
    // Unwrapped tags and joined chunks leave adjacent text nodes, which split
    // a word for selection and Word Lens.
    wrapper.normalize();
  } else {
    wrapper.appendChild(document.createTextNode(translatedText ?? ''));
  }
  return wrapper;
};

const SOURCE_HIDDEN_CLASS = 'translation-source-hidden';

export const groupTextNodesByDocument = (nodes: HTMLElement[]) => {
  const grouped = new Map<Document, HTMLElement[]>();
  nodes.forEach((node) => {
    const documentNodes = grouped.get(node.ownerDocument);
    if (documentNodes) {
      documentNodes.push(node);
    } else {
      grouped.set(node.ownerDocument, [node]);
    }
  });
  return grouped;
};

export const observeTextNodesByDocument = (
  nodes: HTMLElement[],
  createObserver: (document: Document, nodes: HTMLElement[]) => IntersectionObserver,
) =>
  Array.from(groupTextNodesByDocument(nodes), ([document, documentNodes]) => {
    const observer = createObserver(document, documentNodes);
    documentNodes.forEach((node) => observer.observe(node));
    return observer;
  });

/**
 * Maps a fresh walk of the (possibly already translated) DOM back to one entry
 * per source paragraph.
 *
 * Two shapes have to be normalized. Generated `.translation-target` wrappers are
 * never source text, so they are dropped outright. A hidden original is *wrapped*
 * rather than erased, so `walkTextNodes` stops seeing direct text on the
 * paragraph, descends past it, and emits the `.translation-source-hidden` wrapper
 * instead — that one is folded back to the paragraph that owns it.
 *
 * Folding rather than dropping matters because `allTextNodes` is addressed by
 * index: `getTranslationContextNodes` slices a window around the visible nodes
 * and `findNodeIndicesInRange` maps the reading position to a slot. Dropping an
 * already translated paragraph shifts every index after it and leaves the
 * reading position unresolvable, which silently kills the read-ahead. Keeping
 * the paragraph is safe because `scheduleTranslation` and `translateElement`
 * both already bail when it holds a `.translation-target`.
 */
const collectTranslationSources = (nodes: HTMLElement[]) => {
  const sources: HTMLElement[] = [];
  const positions = new Map<Node, number>();
  for (const node of nodes) {
    if (node.closest('.translation-target')) continue;
    const hider = node.closest<HTMLElement>(`.${SOURCE_HIDDEN_CLASS}`);
    const source = hider?.parentElement ?? node;
    if (positions.has(source)) continue;
    positions.set(source, sources.length);
    sources.push(source);
  }
  return indexParagraphs(sources, positions);
};

export const resolveTranslationSourceNodes = (nodes: HTMLElement[]) =>
  collectTranslationSources(nodes).nodes;

// Reuse the deduplication map for playback and pending work. Additional
// per-document positions are only needed once a paragraph becomes visible.
const indexParagraphs = (nodes: HTMLElement[], positions?: Map<Node, number>) => {
  return {
    nodes,
    positionOf(node: Node) {
      if (!positions) {
        positions = new Map();
        for (let i = nodes.length - 1; i >= 0; i--) positions.set(nodes[i]!, i);
      }
      return positions.get(node);
    },
  };
};

type ParagraphIndex = ReturnType<typeof indexParagraphs>;

export const getTranslationContextNodes = (
  source: HTMLElement[] | ParagraphIndex,
  document: Document,
  visibleElements: Set<HTMLElement>,
) => {
  if (!visibleElements.size) return [];
  const { nodes, positionOf } = Array.isArray(source)
    ? indexParagraphs(source.filter((node) => node.ownerDocument === document))
    : source;
  let first = nodes.length;
  let last = -1;
  for (const element of visibleElements) {
    const index = positionOf(element);
    if (index === undefined) continue;
    first = Math.min(first, index);
    last = Math.max(last, index);
  }
  return last < 0 ? [] : nodes.slice(Math.max(0, first - 1), last + 3);
};

// A boundary may be a text node, a source paragraph, or a child of an
// annotation or hidden-source wrapper. Walk live ancestors so markup changes
// do not invalidate offsets. Nested sources use the same first/last match as
// a scan in reading order.
const findNodeIndicesInRange = (range: Range, index: ParagraphIndex) => {
  const locate = (container: Node, first: boolean) => {
    let match = -1;
    for (let node: Node | null = container; node; node = node.parentNode) {
      const position = index.positionOf(node);
      if (position === undefined) continue;
      if (match < 0 || (first ? position < match : position > match)) match = position;
    }
    return match;
  };
  const startIndex = locate(range.startContainer, true);
  const end = locate(range.endContainer, false);
  return { startIndex, endIndex: end < 0 ? startIndex : end };
};

/**
 * Hides or restores a paragraph's original text.
 *
 * The original is wrapped in a `cfi-skip` element rather than having its text
 * erased. cfi-skip hoists the wrapper's children for indexing, so every source
 * text node keeps the exact index and offset it had unwrapped — a highlight on
 * the original still resolves whether or not the original is on screen. Erasing
 * the text (the previous approach) destroyed that anchor.
 */
export const setSourceVisibility = (el: HTMLElement, visible: boolean) => {
  const existing = el.querySelector(`:scope > .${SOURCE_HIDDEN_CLASS}`);
  if (visible) {
    if (existing) existing.replaceWith(...Array.from(existing.childNodes));
    return;
  }
  if (existing) return;

  const sourceNodes = Array.from(el.childNodes).filter(
    (node) =>
      !(node.nodeType === Node.ELEMENT_NODE && (node as Element).closest('.translation-target')),
  );
  if (!sourceNodes.length) return;

  const hider = document.createElement('font');
  hider.className = SOURCE_HIDDEN_CLASS;
  hider.setAttribute('cfi-skip', '');
  el.insertBefore(hider, sourceNodes[0]!);
  sourceNodes.forEach((node) => hider.appendChild(node));
};

export function useTextTranslation(
  bookKey: string,
  view: FoliateView | HTMLElement | null,
  widthLineBreak = false,
  targetBlockClassName = 'translation-target-block',
) {
  const _ = useTranslation();
  const viewSettings = useReaderStore((s) => s.getViewSettings(bookKey));
  const setIsLoading = useReaderStore((s) => s.setIsLoading);
  const provider = viewSettings?.translationProvider;
  const promptId = viewSettings?.translationPromptId;
  const showTranslateSource = !!viewSettings?.showTranslateSource;
  const book = useBookDataStore((s) => s.getBookData(bookKey)?.book);
  const targetLang = resolveTargetLang(viewSettings?.translateTargetLang, book);
  const requested =
    !!view &&
    !!viewSettings?.translationEnabled &&
    !isSameLang(book?.primaryLanguage, targetLang || getLocale());
  const unified = provider === 'unified-ai';
  const {
    translate,
    translator,
    ready = true,
  } = useTranslator({
    enabled: requested && !unified,
    provider,
    targetLang: targetLang || getLocale(),
    promptId,
    bookTitle: book?.title,
    bookAuthor: book?.author,
    bookHash: book?.hash,
  });
  const translationEnabled = requested && (unified || ready);
  const enabled = useRef(false);
  const showTranslateSourceRef = useRef(showTranslateSource);

  // An inactive reader follows neither page turns nor AI prefetch settings.
  const progress = useBookProgress(translationEnabled ? bookKey : null);
  const prefetch = useAIUnifiedStore(
    (s) => translationEnabled && unified && s.enablePretranslation,
  );
  const section = progress?.index ?? progress?.range?.startContainer?.ownerDocument;
  const ahead = useRef<{
    queue: PretranslationQueue;
    section: typeof section;
    seen: WeakSet<HTMLElement>;
  } | null>(null);
  const context = {
    bookTitle: book?.title,
    bookAuthor: book?.author,
    sourceLang: book?.primaryLanguage,
    targetLang: targetLang || getLocale(),
  };
  useEffect(() => {
    if (!prefetch) return;
    const queue = new PretranslationQueue();
    ahead.current = { queue, section, seen: new WeakSet() };
    return () => {
      queue.dispose();
      ahead.current = null;
    };
  }, [prefetch, section, translationEnabled, provider, targetLang, bookKey, view]);
  const translatorPreservesMarkup = !!translator?.preservesMarkup;
  const translatorAnswersInHtml = !!translator?.answersInHtml;
  const translationRef = useRef({
    translate,
    provider,
    targetLang,
    promptId,
    translatorPreservesMarkup,
    translatorAnswersInHtml,
  });
  const observerRefs = useRef<IntersectionObserver[]>([]);
  const translatedElements = useRef<HTMLElement[]>([]);
  const allTextNodes = useRef<ParagraphIndex | null>(null);
  const translationQueue = useRef<HTMLElement[]>([]);
  const scheduledTranslations = useRef(new Set<HTMLElement>());
  const activeTranslations = useRef(0);
  // A reset starts a fresh queue while its previous requests can still resolve.
  const translationGeneration = useRef(0);
  const lastAIError = useRef<string | undefined>(undefined);
  const viewport = useRef<AbortController | null>(null);
  // Read through a ref: the queue drains from observer callbacks created on
  // earlier renders. Batching providers ask for more in-flight paragraphs.
  const maxConcurrentRef = useRef(5);
  maxConcurrentRef.current = translator?.concurrency ?? 5;
  const pendingDOMUpdates = useRef<Array<[Document, () => void]>>([]);
  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A translation drawn, hidden or removed moves the text after it: run each
  // section's changes keeping the text in view in place.
  const changeInPlace = (changes: Array<[Document, () => void]>) => {
    for (const doc of new Set(changes.map(([doc]) => doc))) {
      const change = () => changes.forEach(([d, fn]) => d === doc && fn());
      if (view && 'renderer' in view) keepScrolledPosition(view.renderer, doc, change);
      else change();
    }
  };

  const toggleTranslationVisibility = (visible: boolean) => {
    changeInPlace(
      translatedElements.current.map((element) => [
        element.ownerDocument,
        () => {
          const translationTargets = element.querySelectorAll('.translation-target');
          translationTargets.forEach((target) => {
            if (visible) {
              target.classList.remove('hidden');
            } else {
              target.classList.add('hidden');
            }
          });
          setSourceVisibility(element, visible ? !!showTranslateSourceRef.current : true);
        },
      ]),
    );
  };

  const finishHintAfter = (delay: number) => {
    if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => {
      hintTimerRef.current = null;
      setIsLoading(bookKey, false);
    }, delay);
  };

  const hintInitialTranslating = () => {
    if (hintTimerRef.current === null) {
      setIsLoading(bookKey, true);
      eventDispatcher.dispatch('hint', { bookKey, message: _('Translating...') });
    }
    finishHintAfter(2000);
  };

  const observeTextNodes = () => {
    if (!view || !enabled.current) return;
    const snapshot = collectTranslationSources(
      walkTextNodes(view, ['pre', 'code', 'math', 'rt', 'rp']),
    );
    const { nodes } = snapshot;
    allTextNodes.current = snapshot;
    // Adjacent sections load independently. Keep their outstanding requests,
    // but don't spend a provider call on paragraphs that have left the book.
    if (translationQueue.current.length) {
      translationQueue.current = translationQueue.current.filter((node) => {
        if (snapshot.positionOf(node) !== undefined) return true;
        scheduledTranslations.current.delete(node);
        return false;
      });
    }
    observerRefs.current.forEach((observer) => observer.disconnect());
    observerRefs.current = observeTextNodesByDocument(nodes, (doc, group) =>
      createTranslationObserver(
        doc,
        group.length === nodes.length ? snapshot : indexParagraphs(group),
      ),
    );
  };

  const removeTranslations = () => {
    changeInPlace(
      translatedElements.current.map((element) => [
        element.ownerDocument,
        () => {
          const translationTargets = element.querySelectorAll('.translation-target');
          translationTargets.forEach((target) => target.remove());
          // The hidden source wrapper is `display: none`, so a paragraph left with
          // neither a target nor a visible original renders blank for as long as the
          // re-translation is in flight, and stays blank if that translation fails.
          setSourceVisibility(element, true);
        },
      ]),
    );

    translatedElements.current = [];
  };

  const createTranslationObserver = (document: Document, group: ParagraphIndex) => {
    const snapshot = allTextNodes.current;
    const visibleElements = new Set<HTMLElement>();
    const Observer = document.defaultView?.IntersectionObserver ?? IntersectionObserver;
    return new Observer(
      (entries) => {
        if (!enabled.current || snapshot !== allTextNodes.current) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visibleElements.add(entry.target as HTMLElement);
          } else {
            visibleElements.delete(entry.target as HTMLElement);
          }
        }

        const nodes = getTranslationContextNodes(group, document, visibleElements);
        nodes.forEach((node) => scheduleTranslation(node));
      },
      { threshold: 0 },
    );
  };

  const scheduleTranslation = (el: HTMLElement) => {
    if (!enabled.current || scheduledTranslations.current.has(el)) return;
    if (el.classList.contains('translation-target')) return;
    if (el.querySelector('.translation-target')) return;
    scheduledTranslations.current.add(el);
    translationQueue.current.push(el);
    drainTranslationQueue();
  };

  const drainTranslationQueue = () => {
    const generation = translationGeneration.current;
    while (
      activeTranslations.current < maxConcurrentRef.current &&
      translationQueue.current.length > 0
    ) {
      const el = translationQueue.current.shift()!;
      if (el.querySelector('.translation-target') || !enabled.current) {
        scheduledTranslations.current.delete(el);
        continue;
      }
      activeTranslations.current++;
      translateElement(el, generation).finally(() => {
        if (generation !== translationGeneration.current) return;
        activeTranslations.current--;
        drainTranslationQueue();
      });
    }
    if (translationQueue.current.length === 0 && activeTranslations.current === 0) {
      if (hintTimerRef.current !== null) finishHintAfter(500);
    }
  };

  const batchDOMUpdate = (doc: Document, update: () => void) => {
    if (!enabled.current) return;
    pendingDOMUpdates.current.push([doc, update]);
    if (!batchTimerRef.current) {
      batchTimerRef.current = setTimeout(() => {
        batchTimerRef.current = null;
        changeInPlace(pendingDOMUpdates.current.splice(0));
      }, 50);
    }
  };

  const translateElement = async (el: HTMLElement, generation: number) => {
    const scheduled = scheduledTranslations.current;
    const isCurrent = () =>
      enabled.current &&
      generation === translationGeneration.current &&
      allTextNodes.current?.positionOf(el) !== undefined;
    let pendingDOMUpdate = false;
    try {
      if (!enabled.current) return;
      const { translate, targetLang, translatorPreservesMarkup, translatorAnswersInHtml } =
        translationRef.current;
      const payload = extractSourcePayload(el);
      const text = payload.text.replaceAll('\n', '').trim();
      if (!text || el.classList.contains('translation-target')) return;
      // Round-trip the paragraph's inline markup when the provider repositions
      // tags for us; otherwise send bare text. Markup is split at run
      // boundaries so a long formatted paragraph still keeps its formatting
      // instead of falling back — each chunk is well-formed on its own. A run
      // too long for one chunk is cut between sentences, never at `A. D.` (#8462).
      const markupChunks =
        translatorPreservesMarkup && payload.hasMarkup
          ? splitMarkupIntoChunks(payload.html, MAX_MARKUP_PAYLOAD_CHARS, (text, max) =>
              splitTextIntoSentenceChunks(text, max, max),
            )
          : [];
      const useMarkup = markupChunks.length > 0;

      const signal = (viewport.current ??= new AbortController()).signal;
      const translated =
        translationRef.current.provider === 'unified-ai'
          ? [
              await getUnifiedAIService().translateWithContext({
                ...context,
                targetLang: targetLang || getLocale(),
                text,
                mode: 'paragraph',
                priority: 'viewport',
                signal,
                stream: false,
              }),
            ]
          : await translate(useMarkup ? markupChunks : [text], { signal });
      if (!isCurrent()) return;
      lastAIError.current = undefined;
      const joined = translated.join('');
      // A plain-text reply is drawn as text; one that came back HTML-encoded
      // (`c&#39;est`) is decoded first.
      const translatedText =
        !useMarkup && translatorAnswersInHtml ? decodeTranslatedText(joined) : joined;
      if (!translatedText || text === translatedText) return;

      let content: DocumentFragment | undefined;
      if (useMarkup) {
        // Sanitize per chunk: each was translated independently, and a chunk
        // that loses everything must not discard its siblings.
        const combined = el.ownerDocument.createDocumentFragment();
        for (const chunk of translated) {
          const part = sanitizeTranslatedMarkup(chunk, payload.allowedAttrs, el.ownerDocument);
          if (part) combined.appendChild(part);
        }
        content = combined.childNodes.length ? combined : undefined;
      }

      const wrapper = createTranslationTargetNode({
        // Falls back to the raw string when markup was not used or did not
        // survive sanitizing, which is exactly the previous behaviour.
        translatedText,
        content,
        lang: targetLang || getLocale(),
        targetBlockClassName,
        hidden: !enabled.current,
        widthLineBreak,
      });

      if (el.querySelector('.translation-target')) {
        return;
      }
      pendingDOMUpdate = true;
      batchDOMUpdate(el.ownerDocument, () => {
        scheduled.delete(el);
        if (!isCurrent() || el.querySelector('.translation-target')) return;
        el.classList.add('translation-source');
        setSourceVisibility(el, !!showTranslateSourceRef.current);
        el.appendChild(wrapper);
        translatedElements.current.push(el);
        // Translations land long after the section's annotations were drawn, so
        // any highlight anchored inside this paragraph has to be re-attached.
        eventDispatcher.dispatch('translation-inserted', { bookKey, element: el });
      });
    } catch (err) {
      if (err instanceof AIRequestError) {
        if (isCurrent() && lastAIError.current !== err.message) {
          lastAIError.current = err.message;
          eventDispatcher.dispatch('hint', { bookKey, message: _(err.message) });
        }
      } else if (!(err instanceof Error && err.name === 'AbortError'))
        console.warn('Translation failed:', err);
    } finally {
      if (!pendingDOMUpdate) scheduled.delete(el);
    }
  };

  const scheduleTranslationInRange = (range: Range) => {
    if (!enabled.current) return;
    // Indexed across every loaded section, so near a section's end the window
    // reaches the start of the next one before it is read or shown.
    const snapshot = allTextNodes.current;
    if (!snapshot) return;
    const { nodes } = snapshot;
    const { startIndex, endIndex } = findNodeIndicesInRange(range, snapshot);
    if (startIndex === -1) return;
    const beforeContext = 2;
    const afterContext = 5;
    const pending = ahead.current;
    if (pending && pending.section === section) {
      const items = nodes
        .slice(endIndex + afterContext + 1, endIndex + afterContext + 25)
        .flatMap((node) => {
          if (pending.seen.has(node) || node.querySelector('.translation-target')) return [];
          pending.seen.add(node);
          const text = extractSourcePayload(node).text.replaceAll('\n', '').trim();
          return text ? [{ ...context, text }] : [];
        });
      if (items.length) pending.queue.enqueue(items);
    }
    nodes
      .slice(Math.max(0, startIndex - beforeContext), endIndex + afterContext + 1)
      .forEach(scheduleTranslation);
  };

  const translateInRange = useEffectEvent((range: Range) => {
    if (progress?.range === range) scheduleTranslationInRange(range);
  });

  const handlePlaybackPosition = useEffectEvent((event: CustomEvent) => {
    const detail = event.detail as { bookKey: string; playbackRange?: Range };
    if (detail.bookKey === bookKey && enabled.current && detail.playbackRange) {
      // Audio can run ahead of layout when page following is unavailable.
      scheduleTranslationInRange(detail.playbackRange);
    }
  });

  const followPlayback = translationEnabled && viewSettings?.ttsReadAloudText !== 'source';
  useEffect(() => {
    if (!followPlayback || !view || !('renderer' in view)) return;
    const onPosition = (event: CustomEvent) => handlePlaybackPosition(event);
    eventDispatcher.on('tts-position', onPosition);
    return () => eventDispatcher.off('tts-position', onPosition);
  }, [view, followPlayback]);

  useEffect(() => {
    if (!translationEnabled || !progress?.range) return;
    const { range } = progress;
    const timer = setTimeout(() => translateInRange(range), 500);
    return () => clearTimeout(timer);
  }, [bookKey, view, progress, prefetch, translationEnabled, provider, targetLang, promptId]);

  useEffect(
    () => () => {
      translatedElements.current = [];
    },
    [bookKey, view],
  );

  useEffect(() => {
    const previous = translationRef.current;
    translationRef.current = {
      translate,
      provider,
      targetLang,
      promptId,
      translatorPreservesMarkup,
      translatorAnswersInHtml,
    };
    if (
      previous.provider !== provider ||
      previous.targetLang !== targetLang ||
      previous.promptId !== promptId
    ) {
      removeTranslations();
    }
  }, [
    translate,
    provider,
    targetLang,
    promptId,
    translatorPreservesMarkup,
    translatorAnswersInHtml,
  ]);

  // Source visibility is presentation only. Keep the drawn translations and
  // their annotation anchors when switching between source and bilingual text.
  useEffect(() => {
    showTranslateSourceRef.current = showTranslateSource;
    toggleTranslationVisibility(translationEnabled);
  }, [translationEnabled, showTranslateSource]);

  const onSectionLoad = useEffectEvent(() => {
    if (!enabled.current) return;
    observeTextNodes();
    hintInitialTranslating();
  });

  useEffect(() => {
    if (!view || !translationEnabled) return;
    enabled.current = true;
    const handleLoad = () => onSectionLoad();
    if ('renderer' in view) view.addEventListener('load', handleLoad);
    // Switching on in an open book must pick up the section already on screen.
    observeTextNodes();
    return () => {
      enabled.current = false;
      translationGeneration.current++;
      if ('renderer' in view) view.removeEventListener('load', handleLoad);
      viewport.current?.abort();
      viewport.current = null;
      observerRefs.current.forEach((observer) => observer.disconnect());
      observerRefs.current = [];
      allTextNodes.current = null;
      lastAIError.current = undefined;
      translationQueue.current = [];
      scheduledTranslations.current = new Set();
      activeTranslations.current = 0;
      if (batchTimerRef.current !== null) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
      if (hintTimerRef.current !== null) {
        clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
        setIsLoading(bookKey, false);
      }
      pendingDOMUpdates.current = [];
    };
  }, [view, bookKey, translationEnabled, provider, targetLang, promptId]);
}
