// @vitest-environment node
import { DefaultScheduler } from 'ts-fsrs';
import { it, expect } from 'vitest';
import {
  createEmptyFsrsCard,
  reviewCard,
  previewRatings,
  isMasteredByS90,
  migrateFsrsCard,
} from '@/services/vocabulary/fsrs';
const start = Date.parse('2026-01-01T00:00:00Z');
const day = 86400000;
it('matches all four official previews and seven Read Frog reviews to the millisecond', async () => {
  const ref = await DefaultScheduler({
    version: 'FSRS-7',
    enableFuzz: false,
    allowModelOverride: false,
    desiredRetention: 0.9,
    learningSteps: ['1m', '10m'],
    relearningSteps: ['10m'],
  });
  let actual = createEmptyFsrsCard(start),
    card = ref.newCard({ now: new Date(start) });
  for (const [grade, offset] of [
    [3, 0],
    [3, 600000],
    [1, 5 * day],
    [2, 5 * day + 600000],
    [4, 5 * day + 1200000],
    [3, 31 * day],
    [4, 95 * day],
  ] as const) {
    const now = new Date(start + offset);
    const previews = previewRatings(actual, +now);
    for (const option of ref.preview({ card, now }))
      expect(previews[option.grade].nextDue).toBe(+option.card.dueAt);
    card = ref.review({ card, grade, now }).card;
    actual = reviewCard(JSON.parse(JSON.stringify(actual)), grade, +now).card;
    expect(actual).toMatchObject({
      due: +card.dueAt,
      shortTermStability: card.stabilityFast,
      longTermStability: card.stability,
      difficulty: card.difficulty,
      step: card.learningStep,
      lapses: card.lapses,
    });
    expect(isMasteredByS90(actual)).toBe(ref.model.nextInterval(card, 0.9) >= 21);
  }
});
it('seeds old cards without moving their due date', () => {
  const old = migrateFsrsCard({
    state: 'review',
    reps: 4,
    stability: 10,
    scheduledDays: 10,
    elapsedDays: 1,
    difficulty: 4,
    lapses: 1,
    lastReview: start,
    due: start + 10 * day,
  });
  expect(old).toMatchObject({
    modelVersion: 'FSRS-7',
    shortTermStability: 8,
    longTermStability: 10,
    due: start + 10 * day,
  });
  expect(reviewCard(old, 3, old.due).card.due).toBeGreaterThan(old.due);
});
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { vi } from 'vitest';
import { useVocabularyStore as store } from '@/store/vocabularyStore';
import {
  backup,
  content,
  projectReadFrogEvents,
  exportPairing,
  parsePairing,
} from '@/services/vocabulary/readFrogBridge';
import {
  syncReadFrogFolder,
  createReadFrogSnapshot,
  restoreReadFrogSnapshot,
  syncWithReadFrogServer,
  exportReadFrogBackupJson,
  importReadFrogBackupJson,
} from '@/services/vocabulary/readFrogSync';
import {
  renderReadFrogMarkdownNote,
  parseReadFrogMarkdownNote,
} from '@/services/vocabulary/readFrogMarkdown';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import { mergeVocabularyMaps } from '@/services/sync/file/entities';
const id = () => crypto.randomUUID();
function seed() {
  return backup.parse({
    version: 1,
    events: ['word', 'expression', 'note'].flatMap((kind, i) => {
      const item = id();
      return [
        {
          id: id(),
          item,
          at: start,
          type: 'edit',
          parents: [],
          deleted: false,
          data: content.parse({
            kind,
            term: ['go', 'take off', 'inversion'][i],
            meaning: '含义',
            prompt: '练习',
            context: 'take off',
            tags: ['sample'],
            source: 'https://example.com',
            collocations: 'take off quickly',
          }),
        },
        {
          id: id(),
          at: start + 1,
          item,
          type: 'review',
          rating: 3,
          answer: 'test',
          feedback: 'ok',
        },
      ];
    }),
  });
}
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');
it('round trips all kinds, preserves edits, immutable attempts, snapshots and Markdown', async () => {
  store.setState({ entries: {} });
  const raw = JSON.stringify(seed());
  const files = new Map([['/read-frog/read-frog-sync-' + hash(raw) + '.json', raw]]);
  const provider: FileSyncProvider = {
    rootPath: '/',
    ensureDir: vi.fn(),
    readBinary: vi.fn(),
    head: vi.fn(),
    writeBinary: vi.fn(),
    deleteDir: vi.fn(),
    list: async () =>
      Array.from(files.keys(), (path) => ({
        path,
        name: path.split('/').at(-1)!,
        isDirectory: false,
      })),
    readText: vi.fn(async (path) => files.get(path) ?? null),
    writeText: async (path, body) => {
      expect(files.has(path)).toBe(false);
      expect(path).toContain(hash(body));
      files.set(path, body);
    },
  };
  const first = await syncReadFrogFolder(provider);
  expect(first.uploaded).toBe(0);
  expect(
    Object.values(store.getState().entries)
      .map((x) => x.kind)
      .sort(),
  ).toEqual(['expression', 'note', 'word']);
  const key = 'en:take off';
  const before = store.getState().entries[key]!;
  store.getState().recordReview(key, 4, start + day, 'The plane took off.', '自然');
  store.getState().setHint(key, '起飞');
  const second = await syncReadFrogFolder(provider, 'read-frog/', first.index);
  expect(second.uploaded).toBe(2);
  expect((await syncReadFrogFolder(provider, 'read-frog/', second.index)).uploaded).toBe(0);
  expect(provider.readText).toHaveBeenCalledTimes(1);
  const all = [...files.values()].flatMap((x) => backup.parse(JSON.parse(x)).events);
  expect(new Set(all.map((e) => e.id)).size).toBe(8);
  const rows = projectReadFrogEvents(all);
  const row = rows.find((x) => x.item === before.readFrogItemId)!;
  expect(row.heads).toHaveLength(1);
  expect(row.parents).toEqual(before.readFrogHeadIds);
  expect(row.data.meaning).toBe('起飞');
  expect(row.reviews.at(-1)).toMatchObject({ answer: 'The plane took off.', feedback: '自然' });
  const local = store.getState().entries[key]!;
  expect(local.fsrs?.due).toBe(row.due);
  expect(parseReadFrogMarkdownNote(renderReadFrogMarkdownNote(local))).toMatchObject({
    base: row.id,
    item: row.item,
    data: row.data,
  });
  // The sibling checkout is optional for standalone Readest builds.
  const model = '../../../read-frog/src/study/model.ts';
  if (existsSync(model)) {
    const result = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {project,backup} from '" +
          model +
          "';import fs from 'node:fs';console.log(JSON.stringify(project(backup.parse(JSON.parse(fs.readFileSync(0,'utf8'))).events).map(r=>[r.item,r.heads.map(h=>h.id),r.data,r.due])))",
      ],
      { input: JSON.stringify({ version: 1, events: all }), encoding: 'utf8' },
    );
    expect(JSON.parse(result)).toEqual(
      rows.map((r) => [r.item, r.heads.map((h) => h.id), r.data, r.due]),
    );
  }
  const name = await createReadFrogSnapshot(provider);
  store.setState({ entries: {} });
  await restoreReadFrogSnapshot(provider, name);
  expect(store.getState().entries[key]?.fsrs).toEqual(local.fsrs);
  const exported = exportReadFrogBackupJson();
  expect(importReadFrogBackupJson(exported)).toHaveLength(8);
  files.set('/read-frog/' + name, '{}');
  await expect(restoreReadFrogSnapshot(provider, name)).rejects.toThrow('checksum');
});
it('checks server identity and requests each cursor once', async () => {
  const server = id(),
    events = seed().events;
  const exchange = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ server, cursor: 1, more: true, events: events.slice(0, 1) }),
    )
    .mockResolvedValueOnce(
      Response.json({ server, cursor: 6, more: false, events: events.slice(1) }),
    )
    .mockResolvedValueOnce(Response.json({ server: id(), cursor: 7, more: false, events: [] }));
  vi.stubGlobal('fetch', exchange);
  try {
    const options = {
      url: 'https://study.example.org',
      token: 'a'.repeat(32),
      server: null,
      cursor: 0,
      pendingEvents: events,
    };
    expect(await syncWithReadFrogServer(options)).toEqual({ server, cursor: 6, events });
    expect(exchange.mock.calls[0]![0]).toBe(options.url + '/sync');
    expect(exchange.mock.calls[0]![1].headers.Authorization).toBe('Bearer ' + options.token);
    expect(JSON.parse(exchange.mock.calls[1]![1].body)).toEqual({ server, cursor: 1, events: [] });
    await expect(syncWithReadFrogServer({ ...options, server, cursor: 6 })).rejects.toThrow(
      'server changed',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
it('omits pairing secrets unless explicitly requested', () => {
  const config = { url: 'https://example.org', transport: 'WebDAV' as const, secret: 'test' };
  expect(parsePairing(exportPairing(config)).secret).toBeUndefined();
  expect(parsePairing(exportPairing(config, true)).secret).toBe('test');
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { syncReadFrogServer } from '@/services/vocabulary/readFrogSync';
import { learningStats } from '@/services/vocabulary/mastery';
const service = '../../../read-frog/study/sync.mjs';
it.runIf(existsSync(service))(
  'exchanges more than 64 events with the real Read Frog SQLite server',
  async () => {
    const token = id();
    const child = spawn(process.execPath, [service], {
      env: { ...process.env, FROG_DB: ':memory:', FROG_TOKEN: token, PORT: '0' },
      windowsHide: true,
    });
    try {
      const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      const port = Number(String(line).trim().split(' ').at(-1));
      const url = 'http://127.0.0.1:' + port;
      store.setState({ entries: {} });
      const key = store.getState().ensureEntry('recall', 'en');
      for (let i = 0; i < 70; i++)
        store.getState().recordReview(key, 3, start + i * day, 'sentence ' + i, 'feedback ' + i);
      const first = await syncReadFrogServer(url, token);
      expect(first.ids).toHaveLength(71);
      const second = await syncReadFrogServer(url + '/sync', token, first);
      expect(second.cursor).toBe(first.cursor);
      store.setState({ entries: {} });
      const remote = await syncReadFrogServer(url, token);
      expect(remote.events).toHaveLength(71);
      const restored = store.getState().entries[key]!;
      expect(restored.reviewHistory).toHaveLength(70);
      expect(restored.reviewHistory?.[0]?.answer).toBe('sentence 0');
      expect(learningStats([restored], start + 69 * day)).toMatchObject({
        streakDays: 70,
        answersToday: 1,
      });
    } finally {
      child.kill();
    }
  },
  12000,
);
it('resolves concurrent edits, preserves a tombstone and revives against its latest head', () => {
  store.setState({ entries: {} });
  const [edit, review] = seed().events;
  if (edit?.type !== 'edit' || review?.type !== 'review') throw Error('fixture');
  const parent = { ...edit, at: start - 10 };
  const a = { ...edit, id: id(), parents: [parent.id] };
  const b = { ...a, id: id(), at: start + 1, deleted: true };
  const data = JSON.stringify({ version: 1, events: [b, a, parent, review] });
  importReadFrogBackupJson(data);
  const key = 'en:go';
  expect(store.getState().entries[key]?.readFrogHeadIds).toEqual([a.id, b.id]);
  store.getState().remove(key);
  const [removed] = projectReadFrogEvents(
    backup.parse(JSON.parse(exportReadFrogBackupJson())).events,
  );
  expect(removed?.deleted).toBe(true);
  expect(removed?.parents).toEqual([a.id, b.id]);
  store.getState().ensureEntry('go', 'en');
  const [revived] = projectReadFrogEvents(
    backup.parse(JSON.parse(exportReadFrogBackupJson())).events,
  );
  expect(revived?.item).toBe(parent.item);
  expect(revived?.parents).toEqual([removed?.id]);
  expect(revived?.deleted).toBe(false);
  expect(revived?.reviews).toEqual([review]);
});

it('preserves both offline attempts through file sync, store application and export', () => {
  store.setState({ entries: {} });
  const [edit] = seed().events;
  importReadFrogBackupJson(JSON.stringify({ version: 1, events: [edit] }));
  const key = 'en:go';
  const initial = store.getState().entries;
  const branch = (n: number) => {
    store.setState({ entries: initial });
    store.getState().recordReview(key, 3, start + n * day, 'answer ' + n);
    exportReadFrogBackupJson();
    return store.getState().entries;
  };
  const first = branch(1);
  const second = branch(2);
  const joined = mergeVocabularyMaps(first, second);
  expect(mergeVocabularyMaps(second, first)).toEqual(joined);
  expect(mergeVocabularyMaps(joined, first)).toEqual(joined);
  store.getState().applyRemote(Object.values(joined) as (typeof initial)[string][]);
  const local = store.getState().entries[key]!;
  expect(local.reviewHistory?.map((l) => l.answer)).toEqual(['answer 1', 'answer 2']);
  expect(local.fsrs?.reps).toBe(2);
  const rows = projectReadFrogEvents(backup.parse(JSON.parse(exportReadFrogBackupJson())).events);
  expect(rows[0]?.reviews).toHaveLength(2);
  expect(rows[0]?.due).toBe(local.fsrs?.due);
});

it('keeps a local item separate from a remote tombstone with the same term', () => {
  store.setState({ entries: {} });
  const [edit] = seed().events;
  const key = store.getState().ensureEntry('go', 'en');
  store.getState().setHint(key, 'local');
  const merged = importReadFrogBackupJson(
    JSON.stringify({ version: 1, events: [{ ...edit, deleted: true }] }),
  );
  expect(store.getState().entries[key]?.deletedAt).toBeNull();
  expect(
    projectReadFrogEvents(merged)
      .map((r) => r.deleted)
      .sort(),
  ).toEqual([false, true]);
});
it('keeps the linked identity through newer, unpaired hint changes', () => {
  store.setState({ entries: {} });
  const [edit] = seed().events;
  importReadFrogBackupJson(JSON.stringify({ version: 1, events: [edit] }));
  const paired = store.getState().entries;
  store.setState({ entries: {} });
  const key = store.getState().ensureEntry('go', 'en');
  store.getState().setHint(key, 'local');
  const merged = mergeVocabularyMaps(paired, store.getState().entries);
  expect(merged[key]?.readFrogItemId).toEqual(edit?.item);
  expect(merged[key]?.readFrogEvents).toEqual([edit]);
  expect(merged[key]?.meaning).toBe('local');
  expect(merged[key]).toMatchObject({ prompt: '练习', context: 'take off', tags: ['sample'] });
});
it('preserves independent Read Frog item IDs for the same word on two devices', () => {
  const branch = (hint: string) => {
    store.setState({ entries: {} });
    const key = store.getState().ensureEntry('go', 'en');
    store.getState().setHint(key, hint);
    exportReadFrogBackupJson();
    return store.getState().entries;
  };
  const a = branch('left');
  const b = branch('right');
  const joined = mergeVocabularyMaps(a, b);
  expect(Object.keys(joined)).toHaveLength(2);
  expect(mergeVocabularyMaps(b, a)).toEqual(joined);
  for (const original of [a, b]) {
    expect(mergeVocabularyMaps(joined, original)).toEqual(joined);
    store.setState({ entries: original });
    store.getState().applyRemote(Object.values(joined) as (typeof a)[string][]);
    const rows = projectReadFrogEvents(backup.parse(JSON.parse(exportReadFrogBackupJson())).events);
    expect(rows.map((row) => row.data.meaning).sort()).toEqual(['left', 'right']);
  }
});
it('exposes both edit heads after concurrent edits are joined by file sync', () => {
  store.setState({ entries: {} });
  const [edit] = seed().events;
  importReadFrogBackupJson(JSON.stringify({ version: 1, events: [edit] }));
  const key = 'en:go';
  const initial = store.getState().entries;
  const branch = (hint: string) => {
    store.setState({ entries: initial });
    store.getState().setHint(key, hint);
    exportReadFrogBackupJson();
    return store.getState().entries;
  };
  const joined = mergeVocabularyMaps(branch('abc'), branch('xyz'));
  store.setState({ entries: joined as typeof initial });
  exportReadFrogBackupJson();
  expect(store.getState().entries[key]?.readFrogHeadIds).toHaveLength(2);
});

it('keeps hint edits made before pairing and imported after pairing', () => {
  store.setState({ entries: {} });
  store.getState().saveStudyItem({ word: 'go', lang: 'en', kind: 'expression', meaning: 'old' });
  const key = 'en:go';
  expect(store.getState().entries[key]?.hint).toBe('old');
  store.getState().setHint(key, 'new');
  const exported = () =>
    projectReadFrogEvents(backup.parse(JSON.parse(exportReadFrogBackupJson())).events)[0]?.data
      .meaning;
  expect(exported()).toBe('new');
  store.getState().importWords([{ word: 'go', lang: 'en', hint: 'updated' }]);
  expect(exported()).toBe('updated');
});

it('does not reset a migrated card when exporting only the tail of its history', () => {
  store.setState({ entries: {} });
  const key = store.getState().ensureEntry('go', 'en');
  store.getState().recordReview(key, 3, start);
  store.getState().recordReview(key, 3, start + day);
  const old = store.getState().entries[key]!;
  store.setState({
    entries: { [key]: { ...old, reviewHistory: undefined, reviewLogs: old.reviewLogs!.slice(-1) } },
  });
  exportReadFrogBackupJson();
  expect(store.getState().entries[key]?.fsrs).toEqual(old.fsrs);
});
