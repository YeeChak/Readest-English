import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { measure, suite } from './run-edition-benchmarks.mjs';

export default await suite(
  import.meta.url,
  'english-learning',
  'English lookup, review and coverage',
  async () => {
    const { buildLookupCandidates } = await import('@/services/dictionaries/lookupCandidates');
    const { detectPhrases: detectPhrasesInContext } = await import(
      '@/services/dictionaries/phraseDetector'
    );
    const { BuiltinEnglishProvider } = await import(
      '@/services/dictionaries/providers/builtinEnglishProvider'
    );
    const { englishIndex } = await import('@/data/englishCoreLexicon');
    const { analyzeBookVocabulary } = await import('@/services/vocabulary/bookStats');
    const { reviewCard, previewRatings, getDueQueue, createEmptyFsrsCard } = await import(
      '@/services/vocabulary/fsrs'
    );
    const repeat = (list: string[], length: number) =>
      Array.from({ length }, (_, i) => list[i % list.length]!);
    const tokens = repeat(
      'running studied travelling clung children misled geese better written went colours favourite centre behavior organised analysis mice phenomena learnt realised'.split(
        ' ',
      ),
      10000,
    );
    const subjects = 'Alice Ben Clara Daniel Eve Frank Grace Henry Iris James'.split(' ');
    const times = [
      'before lunch',
      'after class',
      'at noon',
      'that morning',
      'yesterday',
      'before sunset',
      'on Monday',
      'last Friday',
      'after breakfast',
      'late that evening',
    ];
    const places = [
      'the library',
      'our office',
      'school',
      'the town hall',
      'the studio',
      'the cafe',
      'home',
      'the station',
      'the hotel',
      'the museum',
    ];
    const sentences = repeat(
      [
        'She picked the dusty book up.',
        'They called the meeting off.',
        'He broke the ice with a joke.',
        'We looked the number up.',
        'She read the letter twice.',
      ],
      5000,
    ).map((example, i) => {
      const predicate = example.slice(example.indexOf(' ') + 1, -1);
      const prefix =
        'At ' + places[Math.floor(i / 500)] + ', ' + subjects[Math.floor(i / 5) % 10] + ' ';
      const text = prefix + predicate + ' ' + times[Math.floor(i / 50) % 10] + '.';
      return { text, word: predicate.split(' ')[0]!, offset: prefix.length };
    });
    const keys = [...englishIndex.keys()];
    const queries = repeat(keys, 10000);
    const provider = new BuiltinEnglishProvider();
    // Discard rendered rows, keeping the provider's formatting and phrase logic.
    const container = {
      ownerDocument: { createElement: () => ({ textContent: '' }) },
      replaceChildren() {},
    } as unknown as HTMLElement;
    const ctx = { container, lang: 'en', signal: new AbortController().signal };
    const now = 1700000000000;
    const deck = Array.from({ length: 5000 }, (_, i) => {
      const key = keys[i] ?? 'word' + i;
      const createdAt = now - 864000000 + i;
      return {
        id: 'en:' + key,
        key,
        word: key,
        lang: 'en',
        state: 'learning' as const,
        createdAt,
        modifiedAt: createdAt,
        occurrences: [],
        fsrs: reviewCard(createEmptyFsrsCard(createdAt), i % 2 ? 2 : 3, createdAt).card,
      };
    });
    const file = new URL('./fixtures/alice.txt', import.meta.url);
    const passage = existsSync(file)
      ? readFileSync(file, 'utf8')
      : repeat(
          sentences
            .map((s) => s.text)
            .join(' ')
            .split(' '),
          30000,
        ).join(' ');
    return [
      await measure('Lookup candidates', tokens.length, () => {
        for (const t of tokens) buildLookupCandidates(t, 'en');
      }),
      await measure('Context phrases', sentences.length, () => {
        let hits = 0;
        for (const s of sentences)
          hits += detectPhrasesInContext(s.text, s.offset, s.word.length).length;
        assert(hits >= 3000);
      }),
      await measure('Index hits', queries.length, () => {
        let hits = 0;
        for (const q of queries) if (englishIndex.get(q)) hits++;
        assert.equal(hits, queries.length);
      }),
      await measure('Builtin provider (DOM stub)', queries.length, async () => {
        for (const q of queries) assert((await provider.lookup(q, ctx)).ok);
      }),
      await measure('FSRS deck', deck.length, () => {
        const queue = getDueQueue(deck, now);
        assert.equal(queue.length, deck.length);
        for (const e of queue) {
          previewRatings(e.fsrs!, now);
          reviewCard(e.fsrs!, 3, now);
        }
      }),
      {
        ...(await measure('Book coverage', 1, () => {
          assert(analyzeBookVocabulary(passage, deck).totalWords > 0);
        })),
        details: {
          source: existsSync(file) ? 'Alice' : 'synthetic',
          words: passage.trim().split(/\s+/).length,
        },
      },
    ];
  },
);
