import type { Priority } from './types';
import { ChatGPTUsageLimitError, ProviderError } from './providerError';

export function retryable(error: unknown) {
  if (error instanceof ChatGPTUsageLimitError) return false;
  return error instanceof ProviderError
    ? [429, 500, 502, 503, 504].includes(error.status)
    : error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError');
}
export function backoff(attempt: number, error: unknown, signal: AbortSignal) {
  const delay = Math.max(
    error instanceof ProviderError ? error.retryAfterMs : 0,
    2 ** attempt * 300 * (1 + Math.random()),
  );
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}
type Producer<T> = (emit: (chunk: T) => void, signal: AbortSignal) => Promise<void>;
const rank = { interactive: 0, viewport: 1, prefetch: 2 };
class Flight<T> {
  controller = new AbortController();
  chunks: T[] = [];
  listeners = new Set<() => void>();
  done = false;
  error?: unknown;
  constructor(
    public priority: Priority,
    readonly produce: Producer<T>,
  ) {}
  wake = () => {
    for (const listener of this.listeners) listener();
  };
  emit = (chunk: T) => {
    this.chunks.push(chunk);
    this.wake();
  };
}
export class RequestPool<T = string> {
  private flights = new Map<string, Flight<T>>();
  private queue: Flight<T>[] = [];
  private running = 0;
  private background = 0;
  constructor(
    public maxConcurrent = 4,
    public maxPrefetch = 1,
  ) {}
  private drain() {
    this.queue.sort((a, b) => rank[a.priority] - rank[b.priority]);
    while (this.queue.length && this.running < Math.max(1, this.maxConcurrent)) {
      const next = this.queue[0];
      if (!next) return;
      const low = next.priority === 'prefetch';
      // Reserve a foreground slot whenever the global cap allows it.
      if (low && this.background >= Math.max(1, Math.min(this.maxPrefetch, this.maxConcurrent - 1)))
        return;
      this.queue.shift();
      this.running++;
      if (low) this.background++;
      void Promise.resolve()
        .then(() => next.produce(next.emit, next.controller.signal))
        .catch((error) => {
          next.error = error;
        })
        .finally(() => {
          next.done = true;
          next.wake();
          this.running--;
          if (low) this.background--;
          this.drain();
        });
    }
  }
  async *subscribe(
    key: string,
    priority: Priority,
    produce: Producer<T>,
    signal?: AbortSignal,
    onJoin?: () => void,
  ) {
    signal?.throwIfAborted();
    let flight = this.flights.get(key);
    if (!flight) {
      flight = new Flight(priority, produce);
      this.flights.set(key, flight);
      this.queue.push(flight);
    } else {
      onJoin?.();
      if (rank[priority] < rank[flight.priority]) flight.priority = priority;
    }
    let resume: (() => void) | undefined;
    const wake = () => resume?.();
    const current = flight;
    const leave = () => {
      current.listeners.delete(wake);
      wake();
      if (!current.listeners.size && this.flights.get(key) === current) {
        this.flights.delete(key);
        this.queue = this.queue.filter((item) => item !== current);
        if (!current.done) current.controller.abort();
        this.drain();
      }
    };
    current.listeners.add(wake);
    signal?.addEventListener('abort', leave, { once: true });
    this.drain();
    try {
      let cursor = 0;
      while (true) {
        signal?.throwIfAborted();
        if (cursor < current.chunks.length) yield current.chunks[cursor++]!;
        else if (current.done) {
          if (current.error) throw current.error;
          return;
        } else
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
      }
    } finally {
      signal?.removeEventListener('abort', leave);
      leave();
    }
  }
}
