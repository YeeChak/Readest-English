import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { defaultRouter, type AIRouter } from './router';
import type { ReadingContext } from './types';
export interface PretranslationProgress {
  total: number;
  completed: number;
  cached: number;
  failed: number;
  status: 'idle' | 'running' | 'paused' | 'cancelled' | 'completed';
}
export interface PretranslationOptions {
  maxItemsPerMinute?: number;
  concurrency?: number;
  onProgress?: (snapshot: PretranslationProgress) => void;
  router?: Pick<AIRouter, 'complete'>;
}
export type Paragraph = Omit<ReadingContext, 'priority' | 'signal' | 'stream'> & { text: string };
const initial = (): PretranslationProgress => ({
  total: 0,
  completed: 0,
  cached: 0,
  failed: 0,
  status: 'idle',
});
export class PretranslationQueue {
  private pending: Paragraph[] = [];
  private active = new Map<AbortController, Paragraph>();
  private starts = new Map<AbortController, number>();
  private timer?: ReturnType<typeof setTimeout>;
  private paused = false;
  private progress = initial();
  private unsubscribe: () => void;
  constructor(private options: PretranslationOptions = {}) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.pump);
    this.unsubscribe = useAIUnifiedStore.subscribe((s, prev) => {
      if (
        s.enablePretranslation !== prev.enablePretranslation ||
        s.pretranslationConcurrency !== prev.pretranslationConcurrency
      )
        this.pump();
    });
  }
  get snapshot() {
    return { ...this.progress };
  }
  private update(status: PretranslationProgress['status']) {
    this.progress.status = status;
    this.options.onProgress?.(this.snapshot);
  }
  enqueue(items: Paragraph[]) {
    if (this.progress.status === 'cancelled' || this.progress.status === 'completed')
      this.progress = initial();
    this.pending.push(...items);
    this.progress.total += items.length;
    this.pump();
  }
  switchChapter(items: Paragraph[]) {
    this.cancel();
    this.enqueue(items);
  }
  private stop() {
    clearTimeout(this.timer);
    for (const [controller, item] of this.active) {
      controller.abort();
      this.pending.unshift(item);
    }
    this.active.clear();
  }
  pause() {
    this.paused = true;
    this.pump();
  }
  resume() {
    this.paused = false;
    this.pump();
  }
  cancel() {
    this.stop();
    this.pending = [];
    this.paused = false;
    this.update('cancelled');
  }
  dispose() {
    this.unsubscribe();
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', this.pump);
    this.cancel();
  }
  private pump = () => {
    if (!this.pending.length && !this.active.size) {
      if (this.progress.total && this.progress.status !== 'cancelled') this.update('completed');
      return;
    }
    const config = useAIUnifiedStore.getState();
    if (
      this.paused ||
      !config.enablePretranslation ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    ) {
      this.stop();
      this.update('paused');
      return;
    }
    clearTimeout(this.timer);
    const cap = Math.max(
      1,
      Math.min(config.pretranslationConcurrency, this.options.concurrency ?? Infinity),
    );
    const limit = Math.max(1, this.options.maxItemsPerMinute ?? 30);
    for (const [controller, time] of this.starts) {
      if (Date.now() - time >= 60000) this.starts.delete(controller);
    }
    while (this.pending.length && this.active.size < cap) {
      if (this.starts.size >= limit) {
        this.timer = setTimeout(
          this.pump,
          Math.max(1, (this.starts.values().next().value ?? 0) + 60000 - Date.now()),
        );
        break;
      }
      const item = this.pending.shift();
      if (!item) break;

      const controller = new AbortController();
      this.starts.set(controller, Date.now());
      this.active.set(controller, item);
      void this.process(item, controller);
    }
    this.update('running');
  };
  private async process(item: Paragraph, controller: AbortController) {
    try {
      const result = await (this.options.router ?? defaultRouter).complete({
        ...item,
        task: 'bilingual_inline',
        mode: 'paragraph',
        priority: 'prefetch',
        stream: false,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      this.progress.completed++;
      if (result.cached) {
        this.starts.delete(controller);
        this.progress.cached++;
      }
    } catch {
      if (!controller.signal.aborted) this.progress.failed++;
    } finally {
      if (this.active.delete(controller)) this.pump();
    }
  }
}
