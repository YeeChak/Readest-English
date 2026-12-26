// @vitest-environment node
import { expect, it } from 'vitest';
import {
  createEmptyFsrsCard,
  reviewCard,
  getRetrievability,
  getDueQueue,
  previewRatings,
} from '@/services/vocabulary/fsrs';
import { getMasteryLevel, masteryAfterReview } from '@/services/vocabulary/mastery';
import { analyzeBookVocabulary } from '@/services/vocabulary/bookStats';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { useVocabularyStore } from '@/store/vocabularyStore';

const day = 86400000;
const legacy = (key: string): VocabularyEntry => ({
  key,
  word: key,
  id: 'en:' + key,
  state: 'none',
  lang: 'en',
  occurrences: [],
  modifiedAt: 0,
  createdAt: 0,
});
it('previews deterministic steps and initial FSRS-7 weights', () => {
  const card = createEmptyFsrsCard(0);
  expect(card).toMatchObject({ state: 'new', due: 0, reps: 0 });
  expect(getRetrievability(card, 0)).toBe(0);
  const previews = previewRatings(card, 0);
  expect(Object.values(previews).map((p) => p.label)).toEqual(['1m', '6m', '10m', '53.9d']);
  for (const grade of [1, 2, 3, 4] as const) {
    const result = reviewCard(card, grade, 0);
    expect(result.card.stability).toBe([0.1104, 2.2395, 3.9221, 11.7841][grade - 1]);
    expect(result.card.due).toBe(previews[grade].nextDue);
    expect(result.log.rating).toBe(grade);
  }
  expect(card.reps).toBe(0);
  expect(reviewCard(card, 4, 0, { maximumInterval: 3 }).card.scheduledDays).toBe(3);
  expect(reviewCard(card, 4, 0, { requestRetention: 0.95 }).card.scheduledDays).toBeLessThan(
    previews[4].intervalDays,
  );
});
it('updates same-day stability, graduates, grows, and relearns after lapses', () => {
  const first = reviewCard(createEmptyFsrsCard(0), 3, 0).card;
  const second = reviewCard(first, 3, first.due).card;
  expect(second.stability).toBeCloseTo(second.longTermStability!);
  expect(second.state).toBe('review');
  expect(getRetrievability(second, first.due + second.scheduledDays * day)).toBeCloseTo(0.9);
  expect(getRetrievability(second, 0)).toBeCloseTo(1, 4);
  expect(getRetrievability(second, 1e15)).toBeGreaterThanOrEqual(0);
  const third = reviewCard(second, 3, second.due).card;
  expect(third.scheduledDays).toBeGreaterThan(second.scheduledDays);
  expect(masteryAfterReview('learning', third, 3)).toBe('mastered');
  const fourth = reviewCard(third, 3, third.due).card;
  expect(fourth.stability).toBeGreaterThanOrEqual(21);
  expect(masteryAfterReview('familiar', fourth, 3)).toBe('mastered');
  const lapse = reviewCard(third, 1, third.due).card;
  expect(lapse).toMatchObject({ state: 'relearning', lapses: 1 });
  expect(lapse.stability).toBeLessThan(third.stability);
  expect(masteryAfterReview('mastered', lapse, 1)).toBe('learning');
});
it('sorts overdue cards first and limits new and scheduled cards independently', () => {
  const card = reviewCard(createEmptyFsrsCard(0), 1, 0).card;
  const list = [
    legacy('a'),
    legacy('b'),
    { ...legacy('c'), fsrs: card },
    { ...legacy('d'), fsrs: { ...card, due: 5 } },
    { ...legacy('e'), deletedAt: 12 },
  ];
  expect(getDueQueue(list, day, { maxReview: 1, maxNew: 1 }).map((e) => e.key)).toEqual(['d', 'a']);
  expect(getDueQueue(list, 1, { maxNew: 0 })).toEqual([]);
  const { card: started, log } = reviewCard(createEmptyFsrsCard(day), 3, day);
  const today = [legacy('new'), { ...legacy('started'), fsrs: started, reviewLogs: [log] }];
  expect(getDueQueue(today, day, { maxNew: 1 })).toEqual([]);
  expect(getDueQueue(today, started.due, { maxNew: 1, maxReview: 0 }).map((e) => e.key)).toEqual([
    'started',
  ]);
});
it('counts the first grade even after 31 retries, then resets the daily limit at local midnight', () => {
  const first = legacy('alpha');
  const next = legacy('beta');
  useVocabularyStore.setState({ entries: { [first.id]: first, [next.id]: next } });
  const store = useVocabularyStore.getState();
  const current = () => useVocabularyStore.getState().entries[first.id]!;
  let time = new Date(2026, 0, 5, 10).getTime();
  for (let i = 1; i <= 31; i++) {
    store.recordReview(first.id, 1, time);
    if (i >= 30) expect(store.getDueForReview(time, { maxNew: 1 })).toEqual([]);
    time = current().fsrs!.due;
  }
  expect(current().reviewLogs).toHaveLength(30);
  expect(current().reviewHistory).toHaveLength(31);
  const limits = { maxNew: 1, maxReview: 0 };
  expect(store.getDueForReview(time, limits).map((e) => e.id)).toEqual([first.id]);
  const midnight = new Date(2026, 0, 6).getTime();
  expect(store.getDueForReview(midnight, limits).map((e) => e.id)).toEqual([next.id]);
});
it('reads legacy entries, maps familiar, counts reading and caps logs', () => {
  const e = legacy('read');
  expect(getMasteryLevel(e)).toBe('new');
  useVocabularyStore.setState({ entries: { [e.id]: e } });
  const store = useVocabularyStore.getState();
  const current = () => useVocabularyStore.getState().entries[e.id]!;
  store.setMasteryLevel(e.id, 'learning');
  for (let i = 0; i < 5; i++) store.recordExposure(e.id);
  expect(current()).toMatchObject({
    state: 'learning',
    masteryLevel: 'familiar',
    exposureCount: 5,
  });
  store.incrementLookup(e.id);
  expect(current()).toMatchObject({ masteryLevel: 'learning', lookupCount: 1 });
  store.recordReview(e.id, 4, 0);
  expect(current().masteryLevel).toBe('mastered');
  expect(store.getDueForReview(1)).toEqual([]);
  for (let i = 1; i <= 31; i++) store.recordReview(e.id, 1, day * i);
  expect(current().reviewLogs).toHaveLength(30);
  expect(store.getLearningStats(day * 31)).toMatchObject({
    streakDays: 32,
    reviewedToday: 1,
    learning: 1,
  });
});
it('measures token coverage and recommends repeated advanced words', () => {
  const stats = analyzeBookVocabulary('Books book read ephemeral ephemeral.', [
    { ...legacy('book'), state: 'mastered' },
    { ...legacy('read'), state: 'learning' },
  ]);
  expect(stats).toMatchObject({
    totalWords: 5,
    uniqueWords: 3,
    knownCoveragePct: 40,
    learningCount: 1,
    unknownHardWords: ['ephemeral'],
    estimatedCefrLevel: 'C2',
    cefrDistribution: { C2: 2 },
  });
  expect(stats.topRecommendedWords[0]).toMatchObject({ word: 'ephemeral', count: 2 });
  expect(analyzeBookVocabulary([], []).knownCoveragePct).toBe(0);
});
