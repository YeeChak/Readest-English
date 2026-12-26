import {
  dateChrono,
  defineScheduler,
  schedulerDesiredRetentionMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from 'ts-fsrs';
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7';
import type { VocabularyEntry } from './types';

export type FsrsState = 'new' | 'learning' | 'review' | 'relearning';
export type FsrsRating = 1 | 2 | 3 | 4;
export interface FsrsCard {
  modelVersion?: 'FSRS-7';
  shortTermStability?: number;
  longTermStability?: number;
  step?: number;
  state: FsrsState;
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  lastReview?: number;
}
export interface FsrsReviewLog {
  id?: string;
  answer?: string;
  feedback?: string;
  mastered?: boolean;
  rating: FsrsRating;
  review: number;
  state: FsrsState;
  elapsedDays: number;
  scheduledDays: number;
  stability: number;
  difficulty: number;
}
export interface FsrsParameters {
  requestRetention: number;
  maximumInterval: number;
  w: readonly number[];
}
export const FSRS_MODEL_VERSION = 'FSRS-7';
export const defaultFsrsParameters: FsrsParameters = {
  requestRetention: 0.9,
  maximumInterval: 36500,
  w: FSRS7_DEFAULT_WEIGHTS,
};
const DAY = 86400000;
function makeScheduler({ requestRetention, maximumInterval, w }: FsrsParameters) {
  if (
    !(requestRetention > 0 && requestRetention < 1 && maximumInterval >= 1) ||
    ![19, 34].includes(w.length) ||
    !w.every(Number.isFinite)
  )
    throw new RangeError('Invalid FSRS parameters');
  return defineScheduler({ model: FSRS7Model, chrono: dateChrono })
    .use(
      schedulerDesiredRetentionMiddleware,
      schedulerStatsMiddleware,
      schedulerScheduledDaysMiddleware,
      schedulerLearningStepsMiddleware,
      schedulerMaximumIntervalMiddleware,
      schedulerMonotonicIntervalMiddleware,
    )
    .create({
      config: {
        weights: w.length === 19 ? FSRS7_DEFAULT_WEIGHTS : [...w],
        desiredRetention: requestRetention,
        fractionalDays: true,
        enableShortTerm: true,
        learningSteps: ['1m', '10m'],
        relearningSteps: ['10m'],
        allowModelOverride: false,
        maximumInterval,
      },
    });
}
const scheduler = makeScheduler(defaultFsrsParameters);
const states = ['new', 'learning', 'review', 'relearning'] as const;
const time = (at: number) => new Date(Math.max(1, at));
export function createEmptyFsrsCard(now = Date.now()): FsrsCard {
  return {
    state: 'new',
    due: now,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    modelVersion: FSRS_MODEL_VERSION,
    shortTermStability: 0,
    longTermStability: 0,
    step: 0,
  };
}
export function migrateFsrsCard(card: FsrsCard, logs: FsrsReviewLog[] = []): FsrsCard {
  if (card.shortTermStability !== undefined) return card;
  if (logs.length && logs.length === card.reps && logs[0]?.state === 'new')
    return logs.reduce((c, l) => reviewCard(c, l.rating, l.review).card, createEmptyFsrsCard(0));
  return {
    ...card,
    modelVersion: FSRS_MODEL_VERSION,
    shortTermStability: 0.8 * card.stability,
    longTermStability: card.stability,
    step: card.step ?? 0,
  };
}
function toModel(c: FsrsCard): ReturnType<typeof scheduler.newCard> {
  return {
    state: states.indexOf(c.state) as 0 | 1 | 2 | 3,
    scheduleStatus: c.state === 'relearning' ? 'learning' : c.state,
    stability: c.longTermStability ?? c.stability,
    stabilityFast: c.shortTermStability ?? 0.8 * c.stability,
    difficulty: c.difficulty,
    learningStep: c.step ?? 0,
    dueAt: time(c.due),
    lastReviewAt: c.lastReview === undefined ? null : time(c.lastReview),
    reps: c.reps,
    lapses: c.lapses,
    scheduledDays: c.scheduledDays,
  };
}
const elapsed = (c: FsrsCard, now: number) =>
  Math.max(0, +time(now) - +time(c.lastReview ?? now)) / DAY;
export function getRetrievability(card: FsrsCard, now = Date.now()) {
  return card.reps ? scheduler.model.forgettingCurve(toModel(card), elapsed(card, now)) : 0;
}
export function isMasteredByS90(card: FsrsCard) {
  return !!card.reps && scheduler.model.forgettingCurve(toModel(card), 21) >= 0.9;
}
export function stabilityDays(card: FsrsCard) {
  return card.reps ? scheduler.model.nextInterval(toModel(card), 0.9) : 0;
}
export function reviewCard(
  previous: FsrsCard,
  rating: FsrsRating,
  now = Date.now(),
  params: Partial<FsrsParameters> = {},
): { card: FsrsCard; log: FsrsReviewLog } {
  const engine = Object.keys(params).length
    ? makeScheduler({ ...defaultFsrsParameters, ...params })
    : scheduler;
  const result = engine.review({ card: toModel(previous), grade: rating, now: time(now) }).card;
  const { stability, difficulty, scheduledDays, lapses, reps } = result;
  const elapsedDays = elapsed(previous, now);
  const card: FsrsCard = {
    modelVersion: FSRS_MODEL_VERSION,
    state: states[result.state],
    shortTermStability: result.stabilityFast,
    longTermStability: stability,
    step: result.learningStep,
    due: +result.dueAt,
    lastReview: now,
    stability,
    difficulty,
    scheduledDays,
    elapsedDays,
    lapses,
    reps,
  };
  return {
    card,
    log: {
      rating,
      review: now,
      state: previous.state,
      elapsedDays,
      scheduledDays,
      stability,
      difficulty,
      mastered: isMasteredByS90(card),
    },
  };
}
export function previewRatings(
  card: FsrsCard,
  now = Date.now(),
  params: Partial<FsrsParameters> = {},
) {
  const preview = (rating: FsrsRating) => {
    const { card: next } = reviewCard(card, rating, now, params);
    const intervalDays = (next.due - now) / DAY;
    return {
      intervalDays,
      nextDue: next.due,
      label:
        intervalDays < 1
          ? Math.round(intervalDays * 1440) + 'm'
          : Number(intervalDays.toFixed(1)) + 'd',
    };
  };
  return { 1: preview(1), 2: preview(2), 3: preview(3), 4: preview(4) };
}
export interface DueLimits {
  maxNew?: number;
  maxReview?: number;
}
function firstReviewToday(entry: VocabularyEntry, midnight: number, now: number) {
  // The short log can drop today's first grade after 30 learning steps.
  // History is chronological, so only walk the current day's tail.
  const logs = entry.reviewHistory ?? entry.reviewLogs;
  if (!logs) return;
  let first: FsrsReviewLog | undefined;
  for (let i = logs.length - 1; i >= 0; i--) {
    const log = logs[i]!;
    if (log.review < midnight) break;
    if (log.review <= now) first = log;
  }
  return first;
}
export function getDueQueue(entries: VocabularyEntry[], now = Date.now(), limits: DueLimits = {}) {
  const fresh: VocabularyEntry[] = [],
    due: VocabularyEntry[] = [];
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  let newSlots = limits.maxNew ?? Infinity;
  let reviewSlots = limits.maxReview ?? Infinity;
  const retries = new Set<VocabularyEntry>();
  for (const e of entries) {
    if (e.deletedAt || e.suspended) continue;
    // Count each card once per local day, even when it has multiple learning steps.
    if (limits.maxNew !== undefined || limits.maxReview !== undefined) {
      const first = firstReviewToday(e, midnight, now);
      if (first?.state === 'new') newSlots--;
      else if (first?.state === 'review') reviewSlots--;
      if (first && e.fsrs && e.fsrs.state !== 'review' && e.fsrs.due <= now) retries.add(e);
    }
    if (e.fsrs && e.fsrs.due > now) continue;
    if (!e.fsrs || e.fsrs.state === 'new') {
      if (e.state !== 'mastered') fresh.push(e);
    } else due.push(e);
  }
  due.sort((a, b) => a.fsrs!.due - b.fsrs!.due || a.id.localeCompare(b.id));
  fresh.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  // Once started, don't block a same-day retry behind the daily limit.
  return due
    .filter((e) => retries.has(e) || reviewSlots-- > 0)
    .concat(fresh.slice(0, Math.max(0, newSlots)));
}
