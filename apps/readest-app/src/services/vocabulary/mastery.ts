import type { MasteryLevel, VocabularyEntry, VocabularyState } from './types';
import {
  getDueQueue,
  getRetrievability,
  isMasteredByS90,
  stabilityDays,
  type FsrsCard,
  type FsrsRating,
} from './fsrs';

export function stateToMastery(state: VocabularyState): MasteryLevel {
  return state === 'none' ? 'new' : state;
}
export function masteryToState(level: MasteryLevel): VocabularyState {
  return level === 'new' ? 'none' : level === 'familiar' ? 'learning' : level;
}
export function getMasteryLevel(e: VocabularyEntry) {
  return e.masteryLevel ?? stateToMastery(e.state);
}
export function withMastery(e: VocabularyEntry, masteryLevel: MasteryLevel): VocabularyEntry {
  return { ...e, masteryLevel, state: masteryToState(masteryLevel) };
}
export function masteryAfterReview(
  _level: MasteryLevel,
  card: FsrsCard,
  _rating: FsrsRating,
): MasteryLevel {
  if (isMasteredByS90(card)) return 'mastered';
  return stabilityDays(card) >= 7 ? 'familiar' : 'learning';
}
export function readingEvent(e: VocabularyEntry, event: 'lookup' | 'exposure') {
  const level = getMasteryLevel(e);
  if (event === 'lookup') {
    const lookupCount = (e.lookupCount ?? 0) + 1;
    const next =
      level === 'mastered'
        ? 'familiar'
        : level === 'familiar' || lookupCount >= 2
          ? 'learning'
          : level;
    return withMastery({ ...e, lookupCount }, next);
  }
  const exposureCount = (e.exposureCount ?? 0) + 1;
  return withMastery(
    { ...e, exposureCount },
    level === 'learning' && exposureCount % 5 === 0 ? 'familiar' : level,
  );
}

// Convert local calendar dates to consecutive integers even across DST transitions.
function day(at: number) {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}
export function learningStats(entries: VocabularyEntry[], now = Date.now()) {
  const counts = { new: 0, learning: 0, familiar: 0, mastered: 0 };
  const dates = new Set<number>();
  const today = day(now);
  const monday = today - ((new Date(now).getDay() + 6) % 7);
  let masteredS90 = 0,
    beforeWeek = 0;
  let total = 0,
    sum = 0,
    reviewedToday = 0,
    streakDays = 0;
  for (const entry of entries) {
    const logs = entry.reviewHistory ?? entry.reviewLogs ?? [];
    for (const log of logs) {
      if (log.review > now) continue;
      const date = day(log.review);
      dates.add(date);
      if (date === today) reviewedToday++;
    }
    if (entry.deletedAt) continue;
    const current = logs.findLast((log) => log.review <= now);
    if (
      current?.mastered ??
      (entry.fsrs && (entry.fsrs.lastReview ?? 0) <= now && isMasteredByS90(entry.fsrs))
    )
      masteredS90++;
    if (logs.findLast((l) => day(l.review) < monday)?.mastered) beforeWeek++;
    counts[getMasteryLevel(entry)]++;
    if (entry.fsrs?.reps) {
      total++;
      sum += getRetrievability(entry.fsrs, now);
    }
  }
  let cursor = dates.has(today) ? today : today - 1;
  while (dates.has(cursor--)) streakDays++;
  return {
    ...counts,
    masteredS90,
    masteredThisWeek: masteredS90 - beforeWeek,
    answersToday: reviewedToday,
    week: Array.from({ length: 7 }, (_, i) => ({
      reviewed: dates.has(monday + i),
      isToday: monday + i === today,
      isFuture: monday + i > today,
    })),
    dueCount: getDueQueue(entries, now).length,
    reviewedToday,
    retentionEstimate: total ? sum / total : 0,
    streakDays,
  };
}
