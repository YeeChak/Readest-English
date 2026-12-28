// Each provider owns its queue. A released slot goes straight to the oldest
// live caller, so a new page cannot overtake a request that was waiting.
export function createRequestLimiter(limit: () => number) {
  let active = 0;
  const waiting = new Set<() => void>();
  return async <T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    signal?.throwIfAborted();
    if (active < limit()) {
      active++;
    } else {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener('abort', abort);
          resolve();
        };
        const abort = () => {
          waiting.delete(start);
          reject(signal?.reason);
        };
        waiting.add(start);
        signal?.addEventListener('abort', abort, { once: true });
      });
    }
    try {
      signal?.throwIfAborted();
      return await task();
    } finally {
      const next = waiting.values().next().value;
      if (next) {
        waiting.delete(next);
        next();
      } else active--;
    }
  };
}

// Cancel just this caller. Other paragraphs may need the same session.
export function waitForSession<T>(session: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return session;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    session.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

// Keep the signal live through body consumption. Native requests must detach
// afterwards so a later page turn cannot cancel an already closed resource.
export async function withRequestSignal<T>(
  direct: boolean,
  signal: AbortSignal | undefined,
  request: (signal?: AbortSignal) => Promise<T>,
  timeoutMs?: number,
): Promise<T> {
  signal?.throwIfAborted();
  if (!direct || (!signal && !timeoutMs)) return request(signal);
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = timeoutMs
    ? setTimeout(
        () => controller.abort(new DOMException('Translation request timed out', 'TimeoutError')),
        timeoutMs,
      )
    : undefined;
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// Each call owns its freshly split lines. Fill their slots in place to keep
// reading order without queuing an entire chapter of promises and listeners.
export async function translateChunks(
  lines: string[][],
  concurrency: number,
  translate: (text: string) => Promise<string>,
): Promise<string[]> {
  let line = 0;
  let offset = 0;
  const worker = async () => {
    while (line < lines.length) {
      const parts = lines[line]!;
      if (offset === parts.length) {
        line++;
        offset = 0;
        continue;
      }
      const index = offset++;
      try {
        parts[index] = await translate(parts[index]!);
      } catch (error) {
        line = lines.length;
        throw error;
      }
    }
  };
  const count = lines.reduce((total, parts) => total + parts.length, 0);
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, worker));
  return lines.map((parts) => parts.join(''));
}
