import { levels, englishIndex } from '@/data/englishCoreLexicon';
import { lemmatizeEnglish } from '../dictionaries/lemmatize/english';
import { spellingVariants } from '../dictionaries/lookupCandidates';
import { getMasteryLevel } from './mastery';
import type { VocabularyEntry, CefrLevel } from './types';

// Coverage is token weighted. Counts and recommendations use distinct headwords.
// Unclassified tokens stay in the denominator but don't inflate the level estimate.
export function analyzeBookVocabulary(
  sample: string | readonly string[],
  entries: VocabularyEntry[],
) {
  const tokens =
    (typeof sample === 'string' ? sample : sample.join(' '))
      .toLowerCase()
      .match(/[a-z]+(?:['’][a-z]+)*/g) ?? [];
  const user = new Map(
    entries.filter((e) => !e.deletedAt && /^(en|und)(-|$)/.test(e.lang)).map((e) => [e.key, e]),
  );
  const counts = new Map<string, number>();
  const cache = new Map<string, string>();
  for (const token of tokens) {
    let key = cache.get(token);
    if (!key) {
      const forms = [token, ...lemmatizeEnglish(token)];
      key =
        forms.find((w) => user.has(w)) ??
        forms.find((w) => englishIndex.has(w)) ??
        forms.flatMap(spellingVariants).find((w) => user.has(w) || englishIndex.has(w)) ??
        token;
      cache.set(token, key);
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const cefrDistribution: Record<CefrLevel, number> = { A1: 0, A2: 0, B1: 0, B2: 0, C1: 0, C2: 0 };
  let known = 0,
    learningCount = 0,
    classified = 0;
  const recommendations: { word: string; count: number; cefr: CefrLevel }[] = [];
  for (const [word, count] of counts) {
    const entry = user.get(word);
    const level = entry ? getMasteryLevel(entry) : 'new';
    const cefr = entry?.cefr ?? englishIndex.get(word)?.cefr;
    if (cefr) {
      cefrDistribution[cefr] += count;
      classified += count;
    }
    if (level === 'mastered' || level === 'familiar') known += count;
    else if (level === 'learning') learningCount++;
    else if (cefr) recommendations.push({ word, count, cefr });
  }
  recommendations.sort(
    (a, b) =>
      b.count - a.count ||
      levels.indexOf(b.cefr) - levels.indexOf(a.cefr) ||
      a.word.localeCompare(b.word),
  );
  const unknownHardWords = recommendations
    .filter((r) => levels.indexOf(r.cefr) >= 3)
    .map((r) => r.word);
  let remaining = classified * 0.9;
  const estimatedCefrLevel =
    levels.find((level) => (remaining -= cefrDistribution[level]) <= 0) ?? 'A1';
  return {
    totalWords: tokens.length,
    uniqueWords: counts.size,
    knownCoveragePct: tokens.length ? (known * 100) / tokens.length : 0,
    learningCount,
    unknownHardWords,
    cefrDistribution,
    estimatedCefrLevel,
    topRecommendedWords: recommendations.slice(0, 20),
  };
}
