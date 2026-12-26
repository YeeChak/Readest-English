import { englishIndex } from '@/data/englishCoreLexicon';
import i18n from '@/i18n/i18n';
import { lemmatizeEnglish } from '../lemmatize/english';
import { spellingVariants } from '../lookupCandidates';
import { detectPhrases } from '../phraseDetector';
import type {
  DictionaryLookupContext,
  DictionaryLookupOutcome,
  DictionaryProvider,
} from '../types';

const _ = (key: string) => i18n.t(key, { defaultValue: key }) || key;

export function analyzeMorphology(word: string) {
  const lower = word.toLowerCase();
  const prefix =
    lower.match(/^(?:under|over|anti|inter|pre|dis|non|mis|un|re)-?(?=[a-z]{3})/)?.[0] ?? '';
  const rest = lower.slice(prefix.length);
  const suffix =
    rest.match(
      /(?<=[a-z]{3})(?:ability|ation|tion|ness|ment|able|ible|less|ful|ous|ism|ist|ity|ize|ing|ed|ly|er|s)$/,
    )?.[0] ?? '';
  const root = rest.slice(0, rest.length - suffix.length).replace(/i$/, 'y');
  const lemmas = lemmatizeEnglish(lower);
  const lemma = lemmas.find((x) => englishIndex.has(x)) ?? lemmas[0] ?? lower;
  const related = englishIndex.get(root) ?? englishIndex.get(root + 'e');
  return { lemma, prefix, root, suffix, related };
}

export class BuiltinEnglishProvider implements DictionaryProvider {
  readonly id = 'builtin:english';
  readonly kind = 'builtin';
  get label() {
    return _('English · Offline');
  }
  async lookup(word: string, ctx: DictionaryLookupContext): Promise<DictionaryLookupOutcome> {
    const key = word.trim().toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ');
    if (ctx.signal.aborted || !key) return { ok: false, reason: 'empty' };
    if (!/[a-z]/.test(key) || (ctx.lang && !/^(en|eng|und)(-|$)/i.test(ctx.lang)))
      return { ok: false, reason: 'unsupported' };
    const { before = '', after = '' } = ctx.selection ?? {};
    const hits = detectPhrases(before + word + after, before.length, word.length);
    let found = englishIndex.get(key);
    if (!found) {
      for (const form of [key, ...lemmatizeEnglish(key)]) {
        found = englishIndex.get(form) ?? englishIndex.get(spellingVariants(form)[0] ?? '');
        if (found) break;
      }
    }
    const lines: string[] = [];
    for (const hit of hits)
      if (hit.canonical !== found?.w)
        lines.push(hit.canonical + ' · ' + hit.cefr + ' · ' + hit.meaning);
    if (found) {
      lines.push(
        found.w + ' /' + found.ipa + '/ · ' + found.pos,
        [found.cefr, ...found.tags, `${_('Frequency')} ${found.freq}/6`].join(' · '),
        ...found.defs.map((d) => d.en + ' · ' + d.zh),
        found.ex,
      );
      if (found.collocations) lines.push(found.collocations.join(' · '));
    } else if (!hits.length) {
      const { lemma, prefix, root, suffix, related } = analyzeMorphology(key);
      const parts = [prefix, root, suffix].filter(Boolean);
      lines.push(`${_('Possible lemma')} · ${lemma}`);
      if (parts.length > 1) lines.push(`${_('Possible parts')} · ${parts.join(' + ')}`);
      if (related)
        lines.push([_('Related word'), related.w, related.cefr, related.defs[0]!.zh].join(' · '));
      lines.push(
        ctx.hasOtherDictionaries
          ? _('No definition in the built-in dictionary.')
          : _('Import MDict or StarDict, or use AI Context Dictionary for definitions.'),
      );
    }
    ctx.container.replaceChildren(
      ...lines.map((line) => {
        const row = ctx.container.ownerDocument.createElement('p');
        row.textContent = line;
        return row;
      }),
    );
    return { ok: true, headword: hits[0]?.canonical ?? found?.w ?? key, sourceLabel: this.label };
  }
}
export const builtinEnglishProvider = new BuiltinEnglishProvider();
