import { test, expect } from 'vitest';
import {
  mergeVocabularyMaps,
  mergeSettingsEnvelope,
  mergeAIConfig,
  mergeBookshelves,
  type VocabularyMap,
  type Bookshelves,
  type AIConfig,
  type SettingsEnvelope,
} from '@/services/sync/file/entities';
function laws<T>(merge: (x: T, y: T) => T, a: T, b: T, c: T) {
  for (const x of [a, b, c]) {
    expect(merge(x, x)).toEqual(x);
    for (const y of [a, b, c]) {
      expect(merge(x, y)).toEqual(merge(y, x));
      for (const z of [a, b, c]) expect(merge(x, merge(y, z))).toEqual(merge(merge(x, y), z));
    }
  }
}
test('vocabulary joins independent counters, occurrences, FSRS and tombstones', () => {
  const word = (n: number): VocabularyMap => ({
    'en:a': {
      id: 'en:a',
      lang: 'en',
      key: 'a',
      word: 'A',
      state: 'learning',
      hint: String(n),
      modifiedAt: n,
      createdAt: 1,
      occurrences: [{ at: n, sentence: 'a' }],
      lookupCount: 4 - n,
      exposureCount: n,
      fsrs: { reps: n === 3 ? 1 : 2, lastReview: n },
      reviewLogs: [{ at: n }],
      ...(n === 2 ? { deletedAt: 2 } : {}),
    },
  });
  const a = word(1),
    b = word(2),
    c = word(3);
  laws(mergeVocabularyMaps, a, b, c);
  expect(mergeVocabularyMaps(a, b)['en:a']?.deletedAt).toBe(2);
  const joined = mergeVocabularyMaps(mergeVocabularyMaps(a, b), c)['en:a'];
  expect(joined).toMatchObject({
    hint: '3',
    lookupCount: 3,
    exposureCount: 3,
    fsrs: { reps: 2, lastReview: 2 },
  });
  expect(joined?.deletedAt).toBeUndefined();
  expect(joined?.occurrences.map((o) => o.at)).toEqual([3, 2, 1]);
});
test('independent settings and tied clocks', () => {
  const a: SettingsEnvelope = { values: { font: 12 }, fieldUpdatedAt: { font: 2 } };
  const b: SettingsEnvelope = { values: { key: 'F' }, fieldUpdatedAt: { key: 3 } };
  laws(mergeSettingsEnvelope, a, b, { values: { font: 16 }, fieldUpdatedAt: { font: 2 } });
  expect(mergeSettingsEnvelope(a, b).values).toEqual({ font: 12, key: 'F' });
});
test('AI profile deletion and prompt ties', () => {
  const make = (n: number): AIConfig => ({
    profiles: { p: { updatedAt: n, ...(n === 2 ? { deletedAt: 3 } : {}) } },
    prompts: { a: { updatedAt: 1, text: String(n) } },
    routes: { q: { updatedAt: n } },
  });
  laws(mergeAIConfig, make(1), make(2), make(4));
  expect(mergeAIConfig(make(1), make(2)).profiles['p']?.deletedAt).toBe(3);
});
test('shelf remove and re-add', () => {
  const make = (n: number): Bookshelves => ({
    s: {
      id: 's',
      name: String(n),
      updatedAt: n,
      books: {
        a: { addedAt: n, ...(n === 2 ? { removedAt: 3 } : {}) },
        [String(n)]: { addedAt: n },
      },
    },
  });
  laws(mergeBookshelves, make(1), make(2), make(4));
  expect(mergeBookshelves(make(1), make(2))['s']?.books['a']?.removedAt).toBe(3);
});
