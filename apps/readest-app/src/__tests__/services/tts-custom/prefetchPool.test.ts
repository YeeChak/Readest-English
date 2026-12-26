import { it, expect, vi } from 'vitest';
import { PrefetchPool } from '@/services/tts/providers/prefetchPool';
it('shares work and prioritizes queued speech', async () => {
  const pool = new PrefetchPool<string>(1);
  const order: string[] = [];
  const signal = new AbortController().signal;
  const run = vi.fn(async () => {
    order.push('a');
    return 'ok';
  });
  await Promise.all([
    pool.request('a', 'current', run, signal),
    pool.request('a', 'current', run, signal),
    ...(['next-chapter', 'lookahead', 'current'] as const).map((p) =>
      pool.request(
        p,
        p,
        async () => {
          order.push(p);
          return p;
        },
        signal,
      ),
    ),
  ]);
  expect(run).toHaveBeenCalledTimes(1);
  expect(order).toEqual(['a', 'current', 'lookahead', 'next-chapter']);
});
it('caps concurrent work', async () => {
  const pool = new PrefetchPool<number>();
  let n = 0,
    peak = 0;
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      pool.request(
        String(i),
        'current',
        async () => {
          peak = Math.max(peak, ++n);
          await Promise.resolve();
          return --n;
        },
        new AbortController().signal,
      ),
    ),
  );
  expect(peak).toBe(2);
});
it('aborts transport only when all listeners cancel', async () => {
  const pool = new PrefetchPool<number>();
  const a = new AbortController(),
    b = new AbortController();
  const run = vi.fn(
    (signal: AbortSignal) =>
      new Promise<number>((resolve) => signal.addEventListener('abort', () => resolve(0))),
  );
  const first = pool.request('a', 'current', run, a.signal);
  const second = pool.request('a', 'current', run, b.signal);
  a.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(run.mock.calls[0]![0].aborted).toBe(false);
  b.abort();
  await expect(second).rejects.toMatchObject({ name: 'AbortError' });
  expect(run.mock.calls[0]![0].aborted).toBe(true);
});
it('backs off on rate limits and server errors', async () => {
  vi.useFakeTimers();
  try {
    const run = vi
      .fn()
      .mockRejectedValueOnce({ status: 429 })
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValue('ok');
    const result = new PrefetchPool().request('a', 'current', run, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(600);
    expect(await result).toBe('ok');
    expect(run).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it('removes cancelled work before it reaches the transport', async () => {
  const pool = new PrefetchPool<string>(1);
  const cancel = new AbortController();
  const next = vi.fn(async () => 'later');
  const current = pool.request('now', 'current', async () => 'done', new AbortController().signal);
  const pending = pool.request('later', 'lookahead', next, cancel.signal);
  cancel.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await current;
  expect(next).not.toHaveBeenCalled();
});
