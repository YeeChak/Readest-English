import { pushBookData, type BookDataListings } from '@/services/sync/bookData/engine';
import type { BookDataDestination } from '@/services/sync/bookData/types';
import { SYNC_BOOK_XRAY_DIR } from '@/services/sync/file/layout';
import type { AppService } from '@/types/system';
import { runWithConcurrency } from '@/utils/concurrency';
import { md5Fingerprint } from '@/utils/md5';
import {
  checkpointXRay,
  getXRayBatches,
  getXRayGeneration,
  replaceXRay,
  type XRayBatch,
} from './store';
import type { XRayData } from './types';

// A book's X-Ray syncs as a file per batch, holding its end CFI and data:
// `<generation>-<start>-<end>-<previous>-<hash>.json`. A batch starts where
// the one before it, `previous` (0 for none), ends, and was read knowing what
// the ones before it found. A Clear leaves `<generation>.json`: the batches before it
// stay behind.
const BATCH = /^(\d+)-(\d+)-(\d+)-([0-9a-f]+)-([0-9a-f]+)\.json$/;
const CLEAR = /^(\d+)\.json$/;
const NONE = '0';

interface Link {
  start: number;
  end: number;
  previous: string;
  hash: string;
  batch?: XRayBatch;
  file?: string;
}

/** `batches` as links, each with the name and body of its file. */
const linksOf = (generation: number, batches: readonly XRayBatch[]) => {
  let previous = NONE;
  return batches.map((batch, i) => {
    const start = batches[i - 1]?.position ?? 0;
    const body = JSON.stringify({ endCfi: batch.endCfi, data: batch.data });
    // Of the batches up to it: two that read the same after different ones differ.
    const hash = md5Fingerprint(`${previous}\n${body}`);
    const file = `${generation}-${start}-${batch.position}-${previous}-${hash}.json`;
    const link = { start, end: batch.position, previous, hash, batch, file, body };
    previous = hash;
    return link;
  });
};

// Every valid link advances the position. Process later starts first so each
// suffix needs just its best next link and final position, not a copy of the
// entire path. Stable sorting and strict improvement preserve first-wins ties.
const furthest = (links: readonly Link[]): Link[] => {
  const paths = new Map<string, { link: Link; end: number }>();
  for (const link of [...links].sort((a, b) => b.start - a.start)) {
    if (link.end <= link.start) continue;
    const key = `${link.start}:${link.previous}`;
    const end = paths.get(`${link.end}:${link.hash}`)?.end ?? link.end;
    if (end > (paths.get(key)?.end ?? link.start)) paths.set(key, { link, end });
  }

  const result: Link[] = [];
  let step = paths.get(`0:${NONE}`);
  while (step) {
    const { link } = step;
    result.push(link);
    step = paths.get(`${link.end}:${link.hash}`);
  }
  return result;
};

const readBatch = async (
  dest: BookDataDestination,
  bookHash: string,
  file: string,
  { end, previous, hash }: Link,
): Promise<XRayBatch | null> => {
  const body = await dest.read(bookHash, SYNC_BOOK_XRAY_DIR, file).catch(() => null);
  if (!body) return null;
  try {
    const raw = new TextDecoder().decode(body);
    if (md5Fingerprint(`${previous}\n${raw}`) !== hash) return null;
    const { endCfi, data } = JSON.parse(raw) as {
      endCfi?: unknown;
      data?: XRayData;
    };
    const lists = [data?.entities, data?.relationships, data?.events];
    return typeof endCfi === 'string' && lists.every(Array.isArray)
      ? { position: end, endCfi, data: data! }
      : null;
  } catch {
    return null;
  }
};

/**
 * Brings a book's X-Ray up to what `destinations` hold: a newer Clear, or
 * batches that read further than the stored ones, which they replace. Then
 * sends them what they lack. Whether the stored X-Ray changed.
 */
export const syncXRay = async (
  appService: AppService,
  bookHash: string,
  destinations: readonly BookDataDestination[],
  signal?: AbortSignal,
): Promise<boolean> => {
  const listings: BookDataListings = new Map();
  const remote = new Map<string, BookDataDestination[]>();
  for (const dest of destinations) {
    if (signal?.aborted) return false;
    try {
      const files = await dest.list(bookHash, SYNC_BOOK_XRAY_DIR);
      listings.set(dest.id, files);
      for (const file of files ?? []) {
        const sources = remote.get(file);
        if (sources) sources.push(dest);
        else remote.set(file, [dest]);
      }
    } catch (err) {
      console.warn(`X-Ray listing on ${dest.id} failed`, err);
    }
  }

  if (signal?.aborted) return false;
  const stored = await getXRayBatches(appService, bookHash);
  const storedGeneration = await getXRayGeneration(appService, bookHash);
  if (signal?.aborted) return false;
  let generation = storedGeneration;
  let lastClear = storedGeneration;
  for (const file of remote.keys()) {
    const marker = CLEAR.exec(file);
    const version = Number((marker ?? BATCH.exec(file))?.[1]);
    if (!Number.isSafeInteger(version)) continue;
    if (marker) lastClear = Math.max(lastClear, version);
    generation = Math.max(generation, version);
  }
  let batches = generation === storedGeneration ? stored : [];
  const local = linksOf(generation, batches);
  const links: Link[] = [...local];
  const localEnd = batches.at(-1)?.position ?? 0;
  let remoteEnd = 0;
  for (const file of remote.keys()) {
    const [, of, start, end, previous, hash] = BATCH.exec(file) ?? [];
    if (
      Number(of) === generation &&
      Number.isSafeInteger(Number(end)) &&
      Number(end) > Number(start)
    ) {
      remoteEnd = Math.max(remoteEnd, Number(end));
      links.push({
        start: Number(start),
        end: Number(end),
        previous: previous!,
        hash: hash!,
        file,
      });
    }
  }
  const chain = remoteEnd > localEnd ? furthest(links) : [];
  if ((chain.at(-1)?.end ?? 0) > localEnd) {
    // Fetch a few batches at a time, preserving chain order. Stop scheduling
    // reads on the first gap. Another destination may still have a good copy.
    let missing = false;
    const results = await runWithConcurrency(chain, 4, async (link) => {
      if (link.batch) return link.batch;
      for (const source of remote.get(link.file!) ?? []) {
        if (missing || signal?.aborted) return null;
        const batch = await readBatch(source, bookHash, link.file!, link);
        if (batch) return batch;
      }
      missing = true;
      return null;
    });
    // All or nothing: a gap would read as the book never saying it.
    const read = results.map((outcome) => ('result' in outcome ? outcome.result : null));
    if (read.every((batch) => batch !== null)) batches = read;
  }
  if (signal?.aborted) return false;
  // Never turn a newer, incomplete chain into a Clear on other devices.
  // An explicit Clear still applies even if a later batch cannot be read.
  if (!batches.length && generation > lastClear) {
    if (lastClear === storedGeneration) return false;
    generation = lastClear;
  }
  const changed = batches !== stored;
  if (changed) {
    await replaceXRay(appService, bookHash, generation, batches);
    await checkpointXRay(appService);
  }

  if (signal?.aborted) return changed;
  const files = new Map<string, string>();
  if (generation) files.set(`${generation}.json`, '{}');
  const outgoing = changed && batches.length ? linksOf(generation, batches) : local;
  for (const { file, body } of outgoing) files.set(file, body);
  await pushBookData(
    {
      id: SYNC_BOOK_XRAY_DIR,
      listLocal: async () => [...files.keys()],
      filesOf: (file) => [file],
      contentTypeOf: () => 'application/json',
      readLocal: async (file) => new TextEncoder().encode(files.get(file)).buffer as ArrayBuffer,
      // Taken in above, in reading order.
      unitOf: () => null,
      hasLocal: async (file) => files.has(file),
      importUnit: async () => false,
    },
    bookHash,
    [...destinations],
    listings,
    signal,
  );
  return changed;
};
