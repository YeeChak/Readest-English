import {
  getUnifiedAIService,
  parsePartialJSON,
  resolveTaskProfile,
  useAIUnifiedStore,
} from '@/services/ai/unified';
import { jsonBody, wordSchema } from '@/services/ai/unified/structured';
import { stripReasoning } from '@/services/translators/custom/openaiCompatible';
import i18n from '@/i18n/i18n';
import { getTargetLang } from '@/utils/misc';
import { findTranslationPrompt, getLLMTranslators } from '@/store/customTranslatorStore';
import { parseNoteMarkdown } from '@/app/reader/utils/noteMarkdown';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import type { CustomTranslator } from '@/types/translation';
import type { DictionaryLookupContext, DictionaryProvider } from '../types';
import { BUILTIN_PROVIDER_IDS } from '../types';
import {
  IncompleteEntryError,
  lookupInContext,
  parseContextEntry,
  type ContextEntry,
} from '../contextDictionary';

const _ = (key: string, options?: Record<string, string>) =>
  i18n.t(key, { defaultValue: key, ...options });

/** The translator the context dictionary asks, or undefined when none is usable. */
export const getContextTranslator = (): CustomTranslator | undefined => {
  const translators = getLLMTranslators();
  const id = useCustomDictionaryStore.getState().settings.contextTranslatorId;
  return translators.find((t) => t.id === id) ?? translators[0];
};

export const getAITranslator = async (
  _feature: 'xray' | 'dictionary',
): Promise<CustomTranslator | undefined> => {
  return getContextTranslator();
};

const getUnifiedLookupProfile = () =>
  resolveTaskProfile(useAIUnifiedStore.getState(), 'lookup')?.profile;

export const isAIAvailable = (_token?: string | null): boolean =>
  useAIUnifiedStore.getState().routes.lookup
    ? !!getUnifiedLookupProfile()
    : !!getContextTranslator();

const append = (parent: HTMLElement, tag: string, className: string, text: string) => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
};

const renderEntry = (container: HTMLElement, word: string, entry: ContextEntry) => {
  const hgroup = document.createElement('hgroup');
  append(hgroup, 'h1', 'text-lg font-bold', entry.headword || word);
  const meta = [entry.pronunciation, entry.grammar].filter(Boolean).join(' · ');
  if (meta) append(hgroup, 'p', 'text-sm italic not-eink:opacity-75', meta);
  container.append(hgroup);

  if (entry.markdown !== undefined) {
    const content = append(
      container,
      'div',
      'prose theme-dark:prose-invert max-w-none text-inherit text-[length:inherit] mt-2 ' +
        '[&_h1]:text-lg [&_h2]:text-base [&_h3]:text-base [&_h4]:text-base ' +
        '[&_h1]:my-3 [&_h2]:my-3 [&_h3]:my-3 [&_h4]:my-3 [&_p]:my-2',
      '',
    );
    content.innerHTML = parseNoteMarkdown(entry.markdown);
    return;
  }

  append(container, 'p', 'mt-2 font-medium', entry.definition);
  if (entry.explanation) append(container, 'p', 'mt-2', entry.explanation);

  if (entry.examples.length) {
    append(container, 'h2', 'text-base font-semibold mt-4', _('Examples'));
    const ul = append(container, 'ul', 'list-disc ps-6', '');
    for (const { sentence, explanation } of entry.examples) {
      const li = append(ul, 'li', 'mt-1', '');
      append(li, 'span', 'italic', sentence);
      if (explanation) append(li, 'span', 'not-eink:opacity-75', ` — ${explanation}`);
    }
  }
  if (entry.synonyms.length) {
    append(container, 'h2', 'text-base font-semibold mt-4', _('Synonyms'));
    const ul = append(container, 'ul', 'list-disc ps-6', '');
    for (const { phrase, nuance } of entry.synonyms) {
      const li = append(ul, 'li', 'mt-1', '');
      append(li, 'span', 'font-medium', phrase);
      if (nuance) append(li, 'span', 'not-eink:opacity-75', ` — ${nuance}`);
    }
  }
};

const markdownEntry = (markdown: string): ContextEntry => ({
  headword: '',
  definition: '',
  examples: [],
  synonyms: [],
  markdown,
});

function parseUnifiedEntry(output: string): ContextEntry {
  const text = stripReasoning(output);
  if (!text || text.startsWith('<think>'))
    throw new Error('The AI provider returned an incomplete entry.');
  const body = jsonBody(text);
  if (!body.startsWith('{')) return markdownEntry(text);
  // The built-in lookup prompt uses WordExplanationResult. Custom templates
  // can also return the context dictionary's own JSON format.
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('The AI provider returned an invalid reply.');
  }
  const word = wordSchema.safeParse(parsed);
  if (!word.success) return parseContextEntry(text);
  const { contextualMeaning, ipa, pos, literalMeaning, nuance, collocation, examples } = word.data;
  return {
    headword: '',
    pronunciation: ipa,
    grammar: pos,
    definition: contextualMeaning,
    explanation: [literalMeaning, nuance, collocation].filter(Boolean).join(' · '),
    examples: examples.map((sentence) => ({ sentence, explanation: '' })),
    synonyms: [],
  };
}

async function lookupLegacy(
  translator: CustomTranslator,
  word: string,
  ctx: DictionaryLookupContext,
  onUpdate: (entry: ContextEntry) => void,
) {
  const { selection } = ctx;
  const settings = useCustomDictionaryStore.getState().settings;
  const savedPrompt = settings.contextPromptId
    ? findTranslationPrompt(settings.contextPromptId)
    : undefined;
  const systemPrompt =
    settings.contextPromptId === 'custom'
      ? settings.contextSystemPrompt
      : savedPrompt && !savedPrompt.deletedAt
        ? savedPrompt.systemPrompt
        : undefined;
  return lookupInContext(
    translator,
    {
      text: selection?.surfaceText || word,
      before: selection?.before ?? '',
      after: selection?.after ?? '',
      sourceLang: ctx.lang,
      targetLang: selection?.targetLang || getTargetLang(),
      bookTitle: selection?.bookTitle,
      bookAuthor: selection?.bookAuthor,
    },
    ctx.signal,
    {
      systemPrompt,
      maxOutputTokens: settings.contextMaxOutputTokens,
      onUpdate,
    },
  );
}

export const contextProvider: DictionaryProvider = {
  id: BUILTIN_PROVIDER_IDS.context,
  kind: 'builtin',
  label: 'Context Dictionary',
  async lookup(word, ctx) {
    const profile = getUnifiedLookupProfile();
    // A blocked route must not send book excerpts to a legacy cloud translator.
    const { routes } = useAIUnifiedStore.getState();
    if (!profile && routes.lookup) {
      return { ok: false, reason: 'unsupported' };
    }
    const translator = profile ? undefined : await getAITranslator('dictionary');
    let sourceLabel = profile?.name ?? translator?.name;
    if (!profile && !translator) return { ok: false, reason: 'unsupported' };
    const { selection } = ctx;
    const onUpdate = (entry: ContextEntry) => {
      if (ctx.signal.aborted) return;
      ctx.container.replaceChildren();
      renderEntry(ctx.container, word, entry);
      ctx.onUpdate?.();
    };
    try {
      let entry: ContextEntry;
      if (translator) {
        entry = await lookupLegacy(translator, word, ctx, onUpdate);
      } else {
        const response = await getUnifiedAIService().runTask({
          task: 'lookup',
          text: word,
          sourceLang: ctx.lang,
          targetLang: selection?.targetLang || getTargetLang(),
          bookTitle: selection?.bookTitle,
          bookAuthor: selection?.bookAuthor,
          // Keep the actual word in the passage, including at paragraph edges.
          // An ellipsis loses which occurrence and grammatical role to explain.
          surroundingContext:
            selection && (selection.before || selection.after || selection.surfaceText)
              ? [selection.before, `⟦${selection.surfaceText || word}⟧`, selection.after]
                  .filter(Boolean)
                  .join(' ')
              : '',
          stream: true,
          signal: ctx.signal,
          validateDictionaryEntry: parseUnifiedEntry,
          onToken: async (_delta, full) => {
            const text = stripReasoning(full);
            if (!text || '<think>'.startsWith(text) || text.startsWith('<think>')) return;
            if (text.startsWith('{') || text.startsWith('```')) {
              const partial = await parsePartialJSON<Record<string, unknown>>(text);
              const definition = partial?.['contextualMeaning'] ?? partial?.['definition'];
              if (typeof definition === 'string' && definition)
                onUpdate({ headword: word, definition, examples: [], synonyms: [] });
            } else {
              onUpdate(markdownEntry(text));
            }
          },
        });
        sourceLabel =
          useAIUnifiedStore.getState().profiles.find((p) => p.id === response.providerId)?.name ??
          sourceLabel;
        entry = parseUnifiedEntry(response.result);
      }
      // A cache hit resolves without looking at the signal; once cancelled,
      // the container belongs to the next lookup.
      if (ctx.signal.aborted) return { ok: false, reason: 'error', message: 'aborted' };
      ctx.container.replaceChildren();
      renderEntry(ctx.container, word, entry);
      return { ok: true, headword: entry.headword || word, sourceLabel };
    } catch (err) {
      if (ctx.signal.aborted) return { ok: false, reason: 'error', message: 'aborted' };
      // Registered messages (e.g. the on-device ones) are translated.
      const message = _(err instanceof Error ? err.message : String(err));
      if (err instanceof IncompleteEntryError) {
        // Keep the part that arrived before the stream ended, marked as cut off.
        append(
          ctx.container,
          'p',
          'mt-2 text-sm text-error',
          _('The answer is incomplete: {{message}}', { message }),
        );
        return { ok: true, headword: word, sourceLabel };
      }
      // Unlike a dictionary miss, a failed AI request (bad key, quota, model
      // name) is something the user has to fix, so it stays visible.
      ctx.container.replaceChildren();
      append(
        ctx.container,
        'p',
        'text-sm text-error',
        _('Context Dictionary failed: {{message}}', { message }),
      );
      return { ok: true, headword: word, sourceLabel };
    }
  },
};
