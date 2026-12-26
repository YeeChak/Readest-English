export type Priority = 'current' | 'lookahead' | 'next-chapter';
const rank = { current: 0, lookahead: 1, 'next-chapter': 2 };
const aborted = () => new DOMException('Aborted', 'AbortError');
interface Job<T> {
  key: string;
  priority: Priority;
  run: (signal: AbortSignal) => Promise<T>;
  controller: AbortController;
  listeners: Set<{ finish: (value: T) => void; fail: (error: unknown) => void }>;
}
export class PrefetchPool<T> {
  private jobs = new Map<string, Job<T>>();
  private queue: Job<T>[] = [];
  private active = 0;
  constructor(
    private limit = 2,
    private retries = 2,
  ) {}
  request(key: string, priority: Priority, run: Job<T>['run'], signal: AbortSignal): Promise<T> {
    if (signal.aborted) return Promise.reject(aborted());
    let job = this.jobs.get(key);
    if (!job) {
      job = { key, priority, run, controller: new AbortController(), listeners: new Set() };
      this.jobs.set(key, job);
      this.queue.push(job);
    } else if (rank[priority] < rank[job.priority]) job.priority = priority;
    const task = job;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', cancel);
        task.listeners.delete(listener);
      };
      const listener = {
        finish: (v: T) => {
          cleanup();
          resolve(v);
        },
        fail: (e: unknown) => {
          cleanup();
          reject(e);
        },
      };
      const cancel = () => {
        listener.fail(aborted());
        if (!task.listeners.size) {
          this.jobs.delete(key);
          this.queue = this.queue.filter((j) => j !== task);
          task.controller.abort();
        }
      };
      task.listeners.add(listener);
      signal.addEventListener('abort', cancel, { once: true });
      this.drain();
    });
  }
  private drain() {
    this.queue.sort((a, b) => rank[a.priority] - rank[b.priority]);
    while (this.queue.length && this.active < Math.max(1, this.limit)) {
      this.active++;
      void this.execute(this.queue.shift()!);
    }
  }
  private async execute(job: Job<T>) {
    const { signal } = job.controller;
    try {
      for (let i = 0; !signal.aborted; i++) {
        try {
          const result = await job.run(signal);
          for (const l of job.listeners) l.finish(result);
          return;
        } catch (error) {
          const status = Number((error as { status?: number })?.status);
          if (
            signal.aborted ||
            i >= this.retries ||
            !(status === 429 || (status >= 500 && status < 600))
          )
            throw error;
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', done);
              resolve();
            };
            const timer = setTimeout(done, 200 * 2 ** i);
            signal.addEventListener('abort', done, { once: true });
          });
        }
      }
    } catch (e) {
      for (const l of job.listeners) l.fail(e);
    } finally {
      if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
      this.active--;
      this.drain();
    }
  }
}
