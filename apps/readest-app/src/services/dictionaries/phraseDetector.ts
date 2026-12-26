import { phraseEntries, type EnglishEntry } from '@/data/englishCoreLexicon';
import { lemmatizeEnglish } from './lemmatize/english';

export interface DetectedPhrase {
  phrase: string;
  canonical: string;
  kind: 'phrasal-verb' | 'idiom' | 'collocation';
  startOffset: number;
  endOffset: number;
  matchedSpans: Array<{ start: number; end: number }>;
  meaning?: string;
  cefr?: EnglishEntry['cefr'];
  confidence: number;
}
const patterns = phraseEntries.map((entry) => ({ entry, parts: entry.w.split(' ') }));
const possessive = /^(?:my|your|his|her|our|their|its|\w+'s)$/;
const boundary =
  /^(?:and|but|or|then|who|that|when|if|was|is|were|are|be|to|at|from|in|on|by|with|he|she|they|we|i)$/;
export function detectPhrases(
  sentence: string,
  clickedWordOffset: number,
  clickedWordLength: number,
): DetectedPhrase[] {
  const hits: DetectedPhrase[] = [];
  if (
    clickedWordOffset < 0 ||
    clickedWordLength <= 0 ||
    clickedWordOffset + clickedWordLength > sentence.length
  )
    return hits;
  const tokens = Array.from(sentence.matchAll(/[a-z]+(?:['’][a-z]+)*/gi), (m) => ({
    word: m[0].toLowerCase().replace('’', "'"),
    start: m.index,
    end: m.index + m[0].length,
  }));
  const clicked = (i: number) =>
    tokens[i]!.start < clickedWordOffset + clickedWordLength && tokens[i]!.end > clickedWordOffset;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i]!;
    if (first.end < clickedWordOffset && tokens[i + 5] && tokens[i + 5]!.end <= clickedWordOffset)
      continue;
    if (first.start >= clickedWordOffset + clickedWordLength) break;
    const forms = [first.word, ...lemmatizeEnglish(first.word)];
    for (const { entry, parts } of patterns) {
      if (!forms.includes(parts[0]!)) continue;
      const separable = entry.pos === 'phrasal-verb' && parts.length === 2;
      for (let gap = 0; gap <= (separable ? 4 : 0); gap++) {
        const last = i + parts.length - 1 + gap;
        if (last >= tokens.length) break;
        const indices = parts.map((_, j) => i + j + (j ? gap : 0));
        if (!indices.some(clicked)) continue;
        if (gap && tokens.slice(i + 1, i + 1 + gap).some((t) => boundary.test(t.word))) break;
        const phrase = sentence.slice(first.start, tokens[last]!.end);
        if (/[^a-z'’ \t]/i.test(phrase)) break;
        if (
          !parts.every(
            (part, j) =>
              !j ||
              part === tokens[indices[j]!]!.word ||
              (part.endsWith("'s") && possessive.test(tokens[indices[j]!]!.word)),
          )
        )
          continue;
        hits.push({
          phrase,
          canonical: entry.w,
          kind: entry.pos as DetectedPhrase['kind'],
          startOffset: first.start,
          endOffset: tokens[last]!.end,
          matchedSpans: indices.map((index) => ({
            start: tokens[index]!.start,
            end: tokens[index]!.end,
          })),
          meaning: entry.defs[0]!.en + ' · ' + entry.defs[0]!.zh,
          cefr: entry.cefr,
          confidence: gap ? 0.9 - gap * 0.03 : Math.min(1, 0.94 + parts.length * 0.01),
        });
        break;
      }
    }
  }
  return hits.sort(
    (a, b) => b.confidence - a.confidence || b.matchedSpans.length - a.matchedSpans.length,
  );
}
