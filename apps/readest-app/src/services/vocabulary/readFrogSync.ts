import type { FileSyncProvider } from '../sync/file/provider';
import { useVocabularyStore } from '@/store/vocabularyStore';
import {
  backup,
  reply,
  settings,
  mergeReadFrogEvents,
  type ReadFrogChange,
} from './readFrogBridge';
export { exportReadFrogBackupJson, importReadFrogBackupJson } from './readFrogBridge';

const chunk = /^read-frog-sync-([a-f0-9]{64})\.json$/;
const snapshot = /^read-frog-backup-\d{13}-([a-f0-9]{64})\.json$/;
async function digest(raw: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
export function folder(prefix: string) {
  const parts = prefix.split('/').filter(Boolean);
  if (parts.some((s) => !/^[\w.-]+$/.test(s) || s === '.' || s === '..'))
    throw Error('Invalid Read Frog prefix');
  return parts.length ? parts.join('/') + '/' : '';
}
async function read(provider: FileSyncProvider, base: string, name: string) {
  const hash = chunk.exec(name)?.[1] ?? snapshot.exec(name)?.[1];
  if (!hash) throw Error('Invalid Read Frog file name');
  const raw = await provider.readText(base + name);
  if (!raw || (await digest(raw)) !== hash) throw Error('Read Frog checksum mismatch: ' + name);
  return backup.parse(JSON.parse(raw)).events;
}
async function prepare(provider: FileSyncProvider, prefix: string) {
  let base = provider.rootPath.replace(/\/+$/, '') + '/';
  const paths = folder(prefix)
    .split('/')
    .filter(Boolean)
    .map((part) => {
      base += part + '/';
      return base.slice(0, -1);
    });
  if (paths.length) await provider.ensureDir(paths);
  return base;
}
async function write(
  provider: FileSyncProvider,
  base: string,
  events: ReadFrogChange[],
  full = false,
) {
  const raw = JSON.stringify({ version: 1, events });
  const name =
    'read-frog-' + (full ? 'backup-' + Date.now() + '-' : 'sync-') + (await digest(raw)) + '.json';
  const path = base + name;
  if (provider.put)
    await provider.put(path, raw, { ifNoneMatch: '*', contentType: 'application/json' });
  else await provider.writeText(path, raw, 'application/json');
  return name;
}
export async function listReadFrogSnapshots(provider: FileSyncProvider, prefix = 'read-frog/') {
  const path = provider.rootPath.replace(/\/+$/, '') + '/' + folder(prefix);
  const files = await provider.list(path.slice(0, -1) || '/');
  return files
    .map((f) => f.name)
    .filter((name) => snapshot.test(name))
    .sort()
    .reverse();
}
export async function createReadFrogSnapshot(provider: FileSyncProvider, prefix = 'read-frog/') {
  const base = await prepare(provider, prefix);
  const events = mergeReadFrogEvents();
  await useVocabularyStore.getState().flush();
  const name = await write(provider, base, events, true);
  await read(provider, base, name);
  return name;
}
export async function restoreReadFrogSnapshot(
  provider: FileSyncProvider,
  name: string,
  prefix = 'read-frog/',
) {
  if (!snapshot.test(name)) throw Error('Invalid Read Frog snapshot');
  const events = mergeReadFrogEvents(await read(provider, await prepare(provider, prefix), name));
  await useVocabularyStore.getState().flush();
  return events;
}
export type ChunkIndex = Record<string, string[]>;
export async function syncReadFrogFolder(
  provider: FileSyncProvider,
  prefix = 'read-frog/',
  previous: ChunkIndex = {},
) {
  const base = await prepare(provider, prefix);
  const index: ChunkIndex = {};
  const incoming: ReadFrogChange[] = [];
  const known = new Set(
    Object.values(useVocabularyStore.getState().entries).flatMap(
      (e) => e.readFrogEvents?.map((x) => x.id) ?? [],
    ),
  );
  const files = await provider.list(base.slice(0, -1) || '/');
  for (const { name } of files) {
    if (!chunk.test(name)) continue;
    const ids = previous[name];
    if (ids && ids.every((id) => known.has(id))) index[name] = ids;
    else {
      const events = await read(provider, base, name);
      index[name] = events.map((x) => x.id);
      incoming.push(...events);
    }
  }
  const events = mergeReadFrogEvents(incoming);
  const seen = new Set(Object.values(index).flat());
  const pending = events.filter((e) => !seen.has(e.id));
  await useVocabularyStore.getState().flush();
  if (pending.length) index[await write(provider, base, pending)] = pending.map((x) => x.id);
  return {
    index,
    events,
    uploaded: pending.length,
    snapshots: files
      .map((f) => f.name)
      .filter((n) => snapshot.test(n))
      .sort()
      .reverse(),
  };
}
interface Exchange {
  url: string;
  token: string;
  server: string | null;
  cursor: number;
  pendingEvents: ReadFrogChange[];
}
export async function syncWithReadFrogServer({
  url,
  token,
  server,
  cursor,
  pendingEvents,
}: Exchange) {
  const base = settings.shape.url.parse(url).replace(/\/+$/, '');
  const endpoint = base.endsWith('/sync') ? base : base + '/sync';
  const events: ReadFrogChange[] = [];
  let offset = 0;
  while (true) {
    const page = pendingEvents.slice(offset, offset + 64);
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ server, cursor, events: page }),
    });
    if (!res.ok) throw Error('Read Frog sync HTTP ' + res.status);
    const data = reply.parse(await res.json());
    if (server !== null && server !== data.server) throw Error('Read Frog server changed');
    if (data.cursor < cursor || (data.more && data.cursor === cursor))
      throw Error('Invalid Read Frog cursor');
    server = data.server;
    cursor = data.cursor;
    events.push(...data.events);
    offset += page.length;
    if (!data.more && offset >= pendingEvents.length) return { server, cursor, events };
  }
}
export interface ServerState {
  server: string | null;
  cursor: number;
  ids: string[];
}
export async function syncReadFrogServer(
  url: string,
  token: string,
  state: ServerState = { server: null, cursor: 0, ids: [] },
) {
  const local = new Set(
    Object.values(useVocabularyStore.getState().entries).flatMap(
      (e) => e.readFrogEvents?.map((x) => x.id) ?? [],
    ),
  );
  const pull = await syncWithReadFrogServer({
    url,
    token,
    server: state.server,
    cursor: state.ids.every((id) => local.has(id)) ? state.cursor : 0,
    pendingEvents: [],
  });
  const known = new Set([...state.ids, ...pull.events.map((x) => x.id)]);
  const events = mergeReadFrogEvents(pull.events);
  await useVocabularyStore.getState().flush();
  const pendingEvents = events.filter((x) => !known.has(x.id));
  const result = pendingEvents.length
    ? await syncWithReadFrogServer({
        url,
        token,
        server: pull.server,
        cursor: pull.cursor,
        pendingEvents,
      })
    : pull;
  const merged = pendingEvents.length ? mergeReadFrogEvents(result.events) : events;
  await useVocabularyStore.getState().flush();
  return {
    server: result.server,
    cursor: result.cursor,
    ids: [
      ...new Set([...known, ...pendingEvents.map((x) => x.id), ...result.events.map((x) => x.id)]),
    ],
    events: merged,
  };
}
