import { z } from 'zod';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { entryId, normalizeWordKey } from './entry';
import {
  createEmptyFsrsCard,
  migrateFsrsCard,
  reviewCard,
  stabilityDays,
  type FsrsReviewLog,
} from './fsrs';
import { masteryAfterReview, withMastery } from './mastery';
import type { VocabularyEntry } from './types';
export const kinds = ['word', 'expression', 'note'] as const;
const field = z.string().max(32000);
export const content = z.strictObject({
  kind: z.enum(kinds),
  term: field.trim().min(1),
  meaning: field.default(''),
  context: field.default(''),
  source: field.default(''),
  collocations: field.default(''),
  prompt: field.default(''),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  suspended: z.boolean().default(false),
});
export type ReadFrogContent = z.output<typeof content>;
const base = { id: z.uuid(), item: z.uuid(), at: z.int().min(0).max(864000000000000) };
export const grade = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export const revision = z.strictObject({
  ...base,
  type: z.literal('edit'),
  parents: z.array(z.uuid()),
  data: content,
  deleted: z.boolean(),
});
export const attempt = z.strictObject({
  ...base,
  type: z.literal('review'),
  rating: grade,
  answer: field,
  feedback: field,
});
export const eventSchema = z.discriminatedUnion('type', [revision, attempt]);
export type ReadFrogChange = z.infer<typeof eventSchema>;
export type ReadFrogRevision = z.infer<typeof revision>;
export type ReadFrogAttempt = z.infer<typeof attempt>;
export const backup = z.strictObject({ version: z.literal(1), events: z.array(eventSchema) });
export const batch = z.strictObject({
  cursor: z.int().nonnegative(),
  server: z.uuid().nullable(),
  events: z.array(eventSchema).max(64),
});
export const reply = batch.extend({ server: z.uuid(), more: z.boolean() });
export const settings = z.strictObject({
  url: z.url().refine((value) => {
    let u: URL;
    try {
      u = new URL(value);
    } catch {
      return false;
    }
    return (
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.protocol === 'https:' ||
        (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)))
    );
  }, '请使用 HTTPS 或本机 HTTP 地址'),
  token: z.string().regex(/^[!-~]{32,256}$/, '令牌需要 32–256 个非空 ASCII 字符'),
});

export type ReadFrogBackup = z.infer<typeof backup>;
function schedule(reviews: ReadFrogAttempt[]) {
  let card = createEmptyFsrsCard(0);
  const logs: FsrsReviewLog[] = [];
  for (const { id, at, rating, answer, feedback } of reviews) {
    const next = reviewCard(card, rating, at);
    card = next.card;
    logs.push({ ...next.log, id, answer, feedback });
  }
  return {
    card,
    logs,
    mastery: logs.map((l) => !!l.mastered),
    stabilityDays: stabilityDays(card),
    due: card.due,
  };
}
function unique(events: ReadFrogChange[]) {
  const map = new Map<string, ReadFrogChange>();
  for (const event of events) {
    const old = map.get(event.id);
    if (old && JSON.stringify(old) !== JSON.stringify(event))
      throw Error('Conflicting Read Frog event ID');
    map.set(event.id, event);
  }
  return [...map.values()];
}
export function projectReadFrogEvents(events: ReadFrogChange[]) {
  const groups = new Map<string, ReadFrogChange[]>();
  for (const e of unique(events)) {
    const group = groups.get(e.item) ?? [];
    group.push(e);
    groups.set(e.item, group);
  }
  return Array.from(groups.values())
    .flatMap((group) => {
      group.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
      const history = group.filter((e) => e.type === 'edit').reverse();
      const consumed = new Set(history.flatMap((h) => h.parents));
      const heads = history.filter((h) => !consumed.has(h.id));
      const current = heads.find((h) => !h.deleted) ?? heads[0];
      if (!current) return [];
      const reviews = group.filter((e) => e.type === 'review');
      return [{ ...current, heads, history, reviews, ...schedule(reviews) }];
    })
    .sort((a, b) => b.at - a.at);
}

export function studyContent(e: VocabularyEntry): ReadFrogContent {
  const o = e.occurrences[0];
  const source = o?.bookHash
    ? 'readest://book/' +
      encodeURIComponent(o.bookHash) +
      '?' +
      new URLSearchParams({ title: o.bookTitle ?? '', cfi: o.cfi ?? '' })
    : '';
  return content.parse({
    term: e.word,
    kind: e.kind ?? 'word',
    meaning: e.meaning ?? e.hint,
    context: e.context ?? o?.sentence,
    source: e.source ?? source,
    collocations: e.collocations,
    prompt: e.prompt,
    tags: e.tags,
    suspended: e.suspended,
  });
}
type Row = ReturnType<typeof projectReadFrogEvents>[number];
function localEvents(e: VocabularyEntry, match?: Row) {
  // The local-first sync serializer can sort object keys. Normalize before comparing immutable events.
  const events = (e.readFrogEvents ?? []).map((value) => eventSchema.parse(value));
  const item = e.readFrogItemId ?? match?.item ?? crypto.randomUUID();
  const data = studyContent(e);
  const previous = events.find(
    (x): x is ReadFrogRevision => x.type === 'edit' && x.id === e.readFrogHeadIds?.[0],
  );
  const deleted = !!e.deletedAt;
  if (match && !previous) {
    // First contact with an existing term. Keep local fields that have no remote equivalent.
    for (const k of ['meaning', 'context', 'source', 'collocations', 'prompt'] as const)
      data[k] = e.modifiedAt && data[k] ? data[k] : match.data[k] || data[k];
    data.tags = [...new Set([...match.data.tags, ...data.tags])];
    data.kind = e.kind ?? match.data.kind;
    data.term = match.data.term;
    data.suspended = match.data.suspended;
  }
  const base = previous ?? match;
  if (
    !base ||
    (!match && deleted !== base.deleted) ||
    JSON.stringify(data) !== JSON.stringify(base.data)
  ) {
    events.push(
      revision.parse({
        id: crypto.randomUUID(),
        item,
        type: 'edit',
        at: e.modifiedAt || e.createdAt,
        parents: e.readFrogHeadIds ?? match?.heads.map((h) => h.id) ?? [],
        data,
        deleted: match?.deleted ?? deleted,
      }),
    );
  }
  const known = new Set(events.map((x) => x.id));
  for (const l of e.reviewHistory ?? e.reviewLogs ?? []) {
    if (l.id && known.has(l.id)) continue;
    events.push(
      attempt.parse({
        id: l.id ?? crypto.randomUUID(),
        item,
        type: 'review',
        at: l.review,
        rating: l.rating,
        answer: l.answer ?? '',
        feedback: l.feedback ?? '',
      }),
    );
  }
  return events;
}
function toEntry(row: Row, id: string, lang: string, old?: VocabularyEntry): VocabularyEntry {
  const { term, ...fields } = row.data;
  const last = row.reviews.at(-1);
  // A legacy file may have retained just the most recent 30 attempts. Replaying
  // that suffix from scratch would erase the existing schedule on first export.
  let card = row.card;
  if (old?.fsrs && old.fsrs.reps > (old.reviewHistory ?? old.reviewLogs ?? []).length) {
    card = migrateFsrsCard(old.fsrs);
    for (const attempt of row.reviews) {
      if (attempt.at > (old.fsrs.lastReview ?? 0))
        card = reviewCard(card, attempt.rating, attempt.at).card;
    }
  }
  const modifiedAt = Math.max(row.at, last?.at ?? 0, old?.modifiedAt ?? 0);
  const entry: VocabularyEntry = {
    state: 'none',
    occurrences: [],
    createdAt: row.history.at(-1)!.at,
    ...old,
    ...fields,
    word: term,
    key: normalizeWordKey(term),
    id,
    lang,
    modifiedAt,
    deletedAt: row.deleted ? row.at || 1 : null,
    readFrogItemId: row.item,
    readFrogHeadIds: [row.id, ...row.heads.filter((h) => h.id !== row.id).map((h) => h.id)],
    readFrogEvents: [...row.history, ...row.reviews],
    reviewHistory: row.logs,
    reviewLogs: row.logs.slice(-30),
    fsrs: card,
    dirty: true,
  };
  if (fields.meaning || entry.hint !== undefined) entry.hint = fields.meaning;
  return last ? withMastery(entry, masteryAfterReview('new', card, last.rating)) : entry;
}

// Materialize pending local edits against the heads actually seen by this device,
// before incorporating remote siblings. Publish only after the entire batch validates.
export function mergeReadFrogEvents(incoming: ReadFrogChange[] = [], lang = 'en') {
  const store = useVocabularyStore.getState();
  const entries = { ...store.entries };
  const linked = new Set(Object.values(entries).map((entry) => entry.readFrogItemId));
  const byTerm = new Map(
    projectReadFrogEvents(incoming)
      .filter((row) => !row.deleted && !linked.has(row.item))
      .map((row) => [entryId(lang, normalizeWordKey(row.data.term)), row]),
  );
  const byItem = new Map<string, VocabularyEntry>();
  const all = [...incoming];
  for (const e of Object.values(entries)) {
    if (e.deletedAt && !e.readFrogItemId) continue;
    const events = localEvents(e, e.readFrogItemId ? undefined : byTerm.get(e.id));
    const item = e.readFrogItemId ?? events[0]?.item ?? byTerm.get(e.id)?.item;
    if (item) byItem.set(item, e);
    all.push(...events);
  }
  const events = unique(all);
  const rows = projectReadFrogEvents(events);
  if (rows.length !== new Set(events.map((x) => x.item)).size)
    throw Error('Incomplete Read Frog history');
  for (const row of rows) {
    const old = byItem.get(row.item);
    const language = old?.lang ?? lang;
    const key = entryId(language, normalizeWordKey(row.data.term));
    const id = entries[key] && entries[key] !== old ? (old?.id ?? key + ':' + row.item) : key;
    if (
      old?.readFrogEvents?.length === row.history.length + row.reviews.length &&
      old.readFrogHeadIds?.length === row.heads.length &&
      old.readFrogHeadIds[0] === row.id &&
      row.heads.every((head) => old.readFrogHeadIds?.includes(head.id))
    )
      continue;
    if (old && old.id !== id) delete entries[old.id];
    entries[id] = toEntry(row, id, language, old);
  }
  store.replaceStudyEntries(entries);
  return events;
}
export function exportReadFrogBackupJson() {
  return JSON.stringify({ version: 1, events: mergeReadFrogEvents() });
}
export function importReadFrogBackupJson(raw: string) {
  return mergeReadFrogEvents(backup.parse(JSON.parse(raw)).events);
}

const pairing = z.strictObject({
  format: z.literal('readest-readfrog-pair-v1'),
  transport: z.enum(['WebDAV', 'S3', 'sync-server']),
  url: settings.shape.url,
  prefix: z
    .string()
    .regex(/^([\w.-]+\/)*$/)
    .refine((p) => !p.split('/').some((x) => x === '.' || x === '..'))
    .optional(),
  region: z
    .string()
    .regex(/^[\w-]+$/)
    .optional(),
  user: z.string().optional(),
  secret: z.string().optional(),
  token: z.string().optional(),
});
export type PairingConfig = z.infer<typeof pairing>;
export function parsePairing(raw: string) {
  return pairing.parse(JSON.parse(raw));
}
export function exportPairing(config: Omit<PairingConfig, 'format'>, includeSecrets = false) {
  const { token, secret, ...rest } = config;
  return JSON.stringify(
    pairing.parse({
      ...rest,
      format: 'readest-readfrog-pair-v1',
      ...(includeSecrets ? (config.transport === 'sync-server' ? { token } : { secret }) : {}),
    }),
    null,
    2,
  );
}
