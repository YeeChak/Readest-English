// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import {
  NativePageTurn,
  type NativePaperCommand,
  type NativePaperResult,
} from '@/app/reader/utils/nativePageTurn';
import type { CapturedTurnHost } from '@/app/reader/utils/capturedTurn';
import type { Renderer } from '@/types/view';

const fixture = (columns?: number, flip?: () => boolean, canPipelineCapture = true) => {
  let page = 1;
  let allowed = true;
  let previewAllowed = true;
  const events: string[] = [];
  const renderer = {
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    getPageTurnKey: (delta = 0) => String(page + delta),
    previewPage: async <T>(forward: boolean, read: () => Promise<T>, signal?: AbortSignal) => {
      const original = page;
      page += forward ? 1 : -1;
      const key = String(page);
      // Like the paginator, an abort returns to the live page at once.
      const restore = () => {
        page = original;
      };
      signal?.addEventListener('abort', restore, { once: true });
      try {
        return { key, value: await read() };
      } finally {
        signal?.removeEventListener('abort', restore);
        restore();
      }
    },
  } as unknown as Renderer;
  const capture = vi.fn<CapturedTurnHost['capture']>(async () => {
    throw new Error('JPEG path must not run');
  });
  const navigate = vi.fn(async (forward: boolean) => {
    events.push('navigate');
    page += forward ? 1 : -1;
  });
  const call = vi.fn(async (args: NativePaperCommand): Promise<NativePaperResult> => {
    events.push(args.op);
    return {
      touchTracked: true,
      ...(args.op === 'start' ? { canPipelineCapture } : {}),
      ...(args.op === 'finish' && args.keepCover ? { coverHeld: true } : {}),
    };
  });
  const controller = new NativePageTurn(
    {
      getHostElement: () => document.body,
      getContentRect: () => new DOMRect(0, 0, 360, 780),
      ...(columns ? { getColumnCount: () => columns } : {}),
      ...(flip ? { isPageFlip: flip } : {}),
      isCaptureAllowed: () => allowed,
      isPreviewAllowed: () => previewAllowed,
      capture,
      navigate,
    },
    { renderer, enabled: () => true, canWarmAfterSettle: () => previewAllowed, call },
  );
  const block = () => {
    allowed = false;
  };
  const blockPreview = () => {
    previewAllowed = false;
  };
  return { controller, call, capture, navigate, events, renderer, block, blockPreview };
};

describe('Android native page-turn pipeline', () => {
  const contact = { screenX: 117, screenY: 214, rtl: false };
  it.each([
    'start',
    'animate',
    'finish',
  ])('keeps turning when the normal %s reply trails the completed Android operation by five seconds', async (op) => {
    vi.useFakeTimers();
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    let delayed: NativePaperCommand | undefined;
    const channel = Object.assign(new EventTarget(), {
      postMessage: vi.fn((ticket: string) => {
        const command = delayed!;
        const match = [
          command.owner,
          command.generation,
          command.turnId,
          command.op,
          command.requestId,
        ].join('/');
        if (ticket !== match) return;
        channel.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ ticket, result: { touchTracked: true, deferNavigation: true } }),
          }),
        );
      }),
    });
    vi.stubGlobal('readestPaperStatus', channel);
    f.call.mockImplementation(async (args) => {
      const result = { ...(await base(args)), deferNavigation: true };
      if (args.op === op && !delayed) {
        delayed = args;
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      return result;
    });
    try {
      await f.controller.prepareCapture('curl');
      const first = f.controller.turn(true, false);
      await vi.advanceTimersByTimeAsync(350);
      const second = f.controller.turn(false, false);
      await vi.advanceTimersByTimeAsync(350);
      expect(f.navigate.mock.calls, 'a completed turn must not block the next press').toEqual([
        [true],
        [false],
      ]);
      expect(channel.postMessage).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(5000);
      await Promise.all([first, second]);
      expect(f.call.mock.calls.filter(([a]) => a.op === op)).toHaveLength(2);
      expect(f.navigate).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      f.controller.dispose();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('ignores stale and malformed receipts and honours the real Android cancellation', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    const channel = Object.assign(new EventTarget(), {
      postMessage: vi.fn((ticket: string) => {
        for (const data of [
          '{',
          JSON.stringify({ ticket: ticket + '1', result: {} }),
          JSON.stringify({ ticket, result: null }),
        ]) {
          channel.dispatchEvent(new MessageEvent('message', { data }));
        }
      }),
    });
    vi.stubGlobal('readestPaperStatus', channel);
    const removed = vi.spyOn(channel, 'removeEventListener');
    f.call.mockImplementation(async (args) => {
      if (args.op !== 'animate') return { ...(await base(args)), deferNavigation: true };
      await new Promise((resolve) => setTimeout(resolve, 600));
      return { cancelled: true };
    });
    try {
      const done = f.controller.turn(true, false);
      await vi.advanceTimersByTimeAsync(400);
      expect(channel.postMessage).toHaveBeenCalledOnce();
      expect(f.navigate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      await done;
      expect(f.navigate).not.toHaveBeenCalled();
      expect(removed).toHaveBeenCalled();
    } finally {
      f.controller.dispose();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('keeps the ordinary reply if the status channel detaches during a long operation', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    const channel = Object.assign(new EventTarget(), {
      postMessage: vi.fn(() => {
        throw new Error('detached');
      }),
      removeEventListener: vi.fn(() => {
        throw new Error('already detached');
      }),
    });
    vi.stubGlobal('readestPaperStatus', channel);
    f.call.mockImplementation(async (command) => {
      if (command.op === 'start') await new Promise((resolve) => setTimeout(resolve, 150));
      return base(command);
    });
    try {
      const result = f.controller.turn(true, false).catch(() => false);
      await vi.advanceTimersByTimeAsync(200);
      expect(channel.postMessage).toHaveBeenCalledOnce();
      expect(await result).toBe(true);
      expect(f.navigate).toHaveBeenCalledOnce();
    } finally {
      f.controller.dispose();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('drops the outstanding receipt listener when the book closes during a stalled start', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    const channel = Object.assign(new EventTarget(), { postMessage: vi.fn() });
    vi.stubGlobal('readestPaperStatus', channel);
    const removed = vi.spyOn(channel, 'removeEventListener');
    f.call.mockImplementation(async (command) => {
      if (command.op === 'start') return new Promise<NativePaperResult>(() => {});
      return base(command);
    });
    try {
      const turn = f.controller.turn(true, false).catch(() => false);
      await vi.advanceTimersByTimeAsync(100);
      expect(channel.postMessage).toHaveBeenCalledOnce();
      f.controller.dispose();
      await vi.advanceTimersByTimeAsync(10);
      expect(removed).toHaveBeenCalledOnce();
      expect(await turn).toBe(false);
      expect(f.navigate).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('lets the paginator refill only after the last idle preview has restored the live page', async () => {
    const f = fixture();
    const refill = vi.fn(() => {
      expect(f.renderer.getPageTurnKey?.()).toBe('1');
      expect(f.events.at(-1)).toBe('idle');
    });
    f.renderer.resumePaperPreload = refill;
    try {
      await f.controller.prepareCapture();
      expect(refill).toHaveBeenCalledOnce();
      // Already resident. A later scroll can still have queued a new top-up.
      await f.controller.prepareCapture();
      expect(refill).toHaveBeenCalledTimes(2);
      f.controller.retainPreparedCapture();
      await f.controller.prepareCapture();
      expect(refill).toHaveBeenCalledTimes(2);
      f.controller.releasePreparedCapture();
      f.controller.invalidateNativePages();
      const warming = f.controller.prepareCapture();
      f.controller.invalidatePreparedCapture();
      await warming;
      expect(refill).toHaveBeenCalledTimes(2);
    } finally {
      f.controller.dispose();
    }
  });

  it('protects both resident and still-copying pages when checking an appended document', async () => {
    const f = fixture(2);
    const chapter = document.implementation.createHTMLDocument();
    try {
      expect(f.controller.isBeyondCapturedPages(chapter)).toBe(false);
      const check = vi.fn((_doc: Document | null, keys: readonly string[]) => !keys.includes('2'));
      f.renderer.isBeyondPageTurns = check;
      f.call.mockImplementation(async (args) => {
        if (args.op === 'capture' && args.key === '2') {
          expect(f.controller.isBeyondCapturedPages(chapter)).toBe(false);
          expect(check).toHaveBeenLastCalledWith(chapter, ['1', '2']);
        }
        return { ready: true };
      });
      await f.controller.prepareCapture('curl');
      expect(check).toHaveBeenCalledOnce();
      expect(f.controller.isBeyondCapturedPages(chapter)).toBe(false);
      expect(check).toHaveBeenLastCalledWith(chapter, ['1', '2', '0']);
      f.controller.invalidateNativePages();
      expect(f.controller.isBeyondCapturedPages(chapter)).toBe(true);
      expect(check).toHaveBeenLastCalledWith(chapter, []);
    } finally {
      f.controller.dispose();
    }
  });

  it('offers only resident neighbours for this touch without starting or navigating', async () => {
    const f = fixture(2);
    try {
      await f.controller.prepareCapture('curl');
      f.controller.retainPreparedCapture();
      f.events.length = 0;
      await f.controller.prepareCapture('curl', contact);
      expect(f.events).toEqual(['prime']);
      expect(f.call).toHaveBeenLastCalledWith(
        expect.objectContaining({
          op: 'prime',
          key: '1',
          previous: '0',
          next: '2',
          columns: 2,
          rtl: false,
          screenX: 117,
          screenY: 214,
          turnId: 1,
        }),
      );
      expect(f.navigate).not.toHaveBeenCalled();
      await f.controller.beginDrag(true, false);
      expect(f.call).toHaveBeenCalledWith(
        expect.objectContaining({ op: 'start', turnId: 1, destination: '2' }),
      );
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('offers just the current native contact and never starts a warm-up from it', async () => {
    const f = fixture();
    const postMessage = vi.fn<(data: string) => void>();
    vi.stubGlobal('readestPaperPreview', { postMessage });
    try {
      f.controller.offerCachedSwipe(contact, 4);
      expect(f.events).toEqual([]);
      expect(postMessage).not.toHaveBeenCalled();
      await f.controller.prepareCapture('curl');
      f.events.length = 0;
      f.controller.offerCachedSwipe(contact, 12);
      expect(postMessage).toHaveBeenCalledOnce();
      expect(JSON.parse(postMessage.mock.calls[0]![0])).toMatchObject({
        key: '1',
        previous: '0',
        next: '2',
        downTime: 12,
        ...contact,
      });
      const keys = vi.spyOn(f.renderer, 'getPageTurnKey');
      f.controller.retainPreparedCapture();
      f.controller.offerCachedSwipe(contact, 13);
      f.controller.releasePreparedCapture();
      f.blockPreview();
      f.controller.offerCachedSwipe(contact, 14);
      expect(keys).not.toHaveBeenCalled();
      expect(postMessage).toHaveBeenCalledOnce();
      expect(f.events).toEqual([]);
      expect(f.navigate).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      f.controller.dispose();
    }
  });

  it('looks up a warm spread once per press and respects missing or changed neighbours', async () => {
    const f = fixture();
    const postMessage = vi.fn<(data: string) => void>();
    vi.stubGlobal('readestPaperPreview', { postMessage });
    try {
      await f.controller.prepareCapture('curl');
      const keys = vi.spyOn(f.renderer, 'getPageTurnKey');
      const batch = vi.fn((): (string | null)[] => ['0', '1', '2']);
      Object.assign(f.renderer, { getPageTurnKeys: batch });
      f.controller.offerCachedSwipe(contact, 9, () => false);
      expect(batch).not.toHaveBeenCalled();
      f.controller.offerCachedSwipe(contact, 10);
      batch.mockReturnValue(['0', '1', null]);
      f.controller.offerCachedSwipe(contact, 11);
      batch.mockReturnValue(['0', null, '2']);
      f.controller.offerCachedSwipe(contact, 12);
      expect(batch).toHaveBeenCalledTimes(3);
      expect(keys).not.toHaveBeenCalled();
      expect(postMessage).toHaveBeenCalledTimes(2);
      const messages = postMessage.mock.calls.map(([data]) => JSON.parse(data));
      expect(messages[0]).toMatchObject({ previous: '0', key: '1', next: '2' });
      expect(messages[1]).toMatchObject({ previous: '0', key: '1' });
      expect(messages[1]).not.toHaveProperty('next');
    } finally {
      vi.unstubAllGlobals();
      f.controller.dispose();
    }
  });

  it('leaves a detached channel to the ordinary touchstart path', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      f.events.length = 0;
      const keys = vi.spyOn(f.renderer, 'getPageTurnKey');
      f.controller.offerCachedSwipe(contact, 12);
      expect(keys).not.toHaveBeenCalled();
      expect(f.events).toEqual([]);
      f.controller.retainPreparedCapture();
      await f.controller.prepareCapture('curl', contact);
      expect(f.events).toEqual(['prime']);
    } finally {
      f.controller.dispose();
    }
  });

  it('sends only hints through the fast channel and falls back when it detaches', async () => {
    const f = fixture(1);
    const postMessage = vi.fn<(data: string) => void>();
    vi.stubGlobal('readestPaperPreview', { postMessage });
    try {
      await f.controller.prepareCapture('curl');
      expect(postMessage).not.toHaveBeenCalled();
      f.events.length = 0;
      postMessage.mockImplementationOnce(() => {
        throw new Error('WebView detached during DOWN');
      });
      f.controller.offerCachedSwipe(contact, 12);
      expect(postMessage).toHaveBeenCalledOnce();
      expect(f.events).toEqual([]);
      postMessage.mockClear();
      f.controller.retainPreparedCapture();
      await f.controller.prepareCapture('curl', contact);
      expect(f.events).toEqual([]);
      expect(postMessage).toHaveBeenCalledOnce();
      const hint = JSON.parse(postMessage.mock.calls[0]![0]);
      expect(hint).not.toHaveProperty('op');
      expect(hint).toMatchObject({
        ...contact,
        key: '1',
        next: '2',
        previous: '0',
        columns: 1,
        width: 360,
        height: 780,
        owner: expect.any(Number),
        generation: expect.any(Number),
      });
      postMessage.mockImplementationOnce(() => {
        throw new Error('WebView detached');
      });
      await f.controller.prepareCapture('curl', contact);
      expect(f.call).toHaveBeenLastCalledWith({ ...hint, op: 'prime' });
      await f.controller.beginDrag(true, false);
      expect(f.events).toContain('start');
      expect(postMessage).toHaveBeenCalledTimes(2);
      await f.controller.endDrag(false);
    } finally {
      vi.unstubAllGlobals();
      f.controller.dispose();
    }
  });

  it('never primes a cold, blocked, invalidated or unretained page', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl', contact);
      f.controller.retainPreparedCapture();
      f.blockPreview();
      await f.controller.prepareCapture('curl', contact);
      f.controller.invalidateNativePages();
      await f.controller.prepareCapture('curl', contact);
      f.block();
      await f.controller.prepareCapture('curl', contact);
      expect(f.events).not.toContain('prime');
    } finally {
      f.controller.dispose();
    }
  });

  it('honours boundaries, RTL and failed optional previews without breaking a normal turn', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      f.controller.retainPreparedCapture();
      Object.defineProperty(f.renderer, 'atStart', { value: true });
      f.call.mockRejectedValueOnce(new Error('unavailable'));
      await f.controller.prepareCapture('curl', { ...contact, rtl: true });
      expect(f.call).toHaveBeenLastCalledWith(
        expect.objectContaining({
          op: 'prime',
          next: '2',
          previous: undefined,
          rtl: true,
        }),
      );
      expect(await f.controller.beginDrag(true, true)).toBe(true);
      await f.controller.endDrag(true);
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'boundary',
    'throw',
    'invalidate',
  ])('releases a handed-off warm cover before scene creation on %s', async (reason) => {
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    let drag!: Promise<boolean>;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2') {
        drag = f.controller.beginDrag(true, false);
        Object.defineProperty(f.renderer, 'atEnd', {
          get() {
            document.body.dataset['nativeTurnFrozen'] = 'true';
            if (reason === 'throw') throw new Error('lost renderer');
            if (reason === 'invalidate') f.controller.invalidatePreparedCapture();
            return true;
          },
        });
      }
      return base(args);
    });
    try {
      await f.controller.prepareCapture('curl');
      const ending = f.controller.endDrag(false);
      if (reason === 'throw') await expect(drag).rejects.toThrow('lost renderer');
      else expect(await drag).toBe(false);
      await ending;
      expect(f.events.filter((op) => op === 'idle')).toHaveLength(1);
      expect(document.body.hasAttribute('data-native-turn-frozen')).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('thaws a superseded start but leaves its cover for the queued drag', async () => {
    const f = fixture();
    const base = f.call.getMockImplementation()!;
    let first!: Promise<boolean>;
    let next!: Promise<boolean>;
    let checked = false;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2') {
        first = f.controller.beginDrag(true, false);
        next = f.controller.beginDrag(true, false);
        Object.defineProperty(f.renderer, 'atEnd', {
          get() {
            if (!checked) {
              checked = true;
              document.body.dataset['nativeTurnFrozen'] = 'true';
              return true;
            }
            expect(document.body.hasAttribute('data-native-turn-frozen')).toBe(false);
            return false;
          },
        });
      }
      return base(args);
    });
    try {
      await f.controller.prepareCapture('curl');
      expect(await first).toBe(false);
      expect(await next).toBe(true);
      expect(f.events).not.toContain('idle');
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('thaws an orphaned host on invalidation without disturbing a live scene', async () => {
    const f = fixture();
    try {
      document.body.dataset['nativeTurnFrozen'] = 'true';
      f.controller.invalidatePreparedCapture();
      expect(document.body.hasAttribute('data-native-turn-frozen')).toBe(false);
      expect(await f.controller.beginDrag(true, false)).toBe(true);
      f.controller.invalidatePreparedCapture();
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  // The native scene outlives a page reload (WebContent crash, reopen). A
  // reloaded reader must not reuse the previous page's owner, or the native
  // side keeps that page's generation and rejects every capture.
  it('gives a reader on a reloaded page a new native owner', async () => {
    const owners = new Set<number>();
    for (let load = 0; load < 2; load++) {
      vi.resetModules();
      const { NativePageTurn: Fresh } = await import('@/app/reader/utils/nativePageTurn');
      const call = vi.fn(async (_args: NativePaperCommand): Promise<NativePaperResult> => ({}));
      const controller = new Fresh(
        {
          getHostElement: () => document.body,
          getContentRect: () => new DOMRect(0, 0, 360, 780),
          capture: vi.fn(),
          navigate: vi.fn(),
        },
        { renderer: fixture().renderer, enabled: () => true, call },
      );
      controller.dispose();
      owners.add(call.mock.calls[0]![0].owner);
    }
    expect(owners.size).toBe(2);
  });

  it('tells the native scene how many columns the spread shows', async () => {
    for (const columns of [1, 2]) {
      const f = fixture(columns);
      try {
        expect(await f.controller.turn(true, false)).toBe(true);
        expect(f.call.mock.calls.find(([args]) => args.op === 'start')?.[0]).toMatchObject({
          columns,
        });
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('tells every capture how many columns the spread shows', async () => {
    for (const columns of [1, 2]) {
      const f = fixture(columns);
      try {
        expect(await f.controller.turn(true, false)).toBe(true);
        const captures = f.call.mock.calls.filter(([args]) => args.op === 'capture');
        expect(captures.length).toBeGreaterThan(0);
        for (const [args] of captures) expect(args).toMatchObject({ columns });
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('asks the native scene for Page Flip only while it is the chosen style', async () => {
    for (const [flip, expected] of [
      [undefined, false],
      [() => false, false],
      [() => true, true],
    ] as const) {
      const f = fixture(1, flip);
      try {
        expect(await f.controller.turn(true, false)).toBe(true);
        expect(f.call.mock.calls.find(([args]) => args.op === 'start')?.[0].flip ?? false).toBe(
          expected,
        );
      } finally {
        f.controller.dispose();
      }
    }
  });

  // Hiding the toolbars as a turn starts changes the system UI, which invalidates
  // the native pages while the live page is parked on a neighbour for its capture.
  it('keeps the cover and its sheet through an invalidation during a cold turn', async () => {
    const f = fixture();
    const { controller } = f;
    const host = (controller as unknown as { host: CapturedTurnHost }).host;
    host.onCovered = async () => controller.invalidateNativePages();
    try {
      expect(await controller.turn(true, false)).toBe(true);
      expect(f.events).toEqual([
        'capture',
        'cover',
        'capture',
        'start',
        'animate',
        'navigate',
        'finish',
        'invalidate',
      ]);
    } finally {
      controller.dispose();
    }
  });

  // A warmed turn hides the toolbars only after its scene has started.
  it('finishes a started turn when an invalidation follows it', async () => {
    const f = fixture();
    const { controller } = f;
    const host = (controller as unknown as { host: CapturedTurnHost }).host;
    try {
      await controller.prepareCapture('curl');
      host.onCovered = async () => controller.invalidateNativePages();
      f.events.length = 0;
      expect(await controller.turn(true, false)).toBe(true);
      expect(f.events).toEqual(['start', 'animate', 'navigate', 'finish', 'invalidate']);
    } finally {
      controller.dispose();
    }
  });

  it('keeps the cover through an invalidation during a rollback', async () => {
    const f = fixture();
    const { controller } = f;
    const host = (controller as unknown as { host: CapturedTurnHost }).host;
    host.onCancelled = async () => controller.invalidateNativePages();
    const call = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'start') throw new Error('start failed');
      return call(args);
    });
    try {
      await expect(controller.beginDrag(true, false)).rejects.toThrow('start failed');
      expect(f.events.indexOf('finish')).toBeGreaterThan(-1);
      expect(f.events.indexOf('finish')).toBeLessThan(f.events.indexOf('invalidate'));
    } finally {
      controller.dispose();
    }
  });

  // A PDF page draws its sharp layer only once on screen. Its sheet was taken
  // while it was the neighbour being turned to, so the next touch would show
  // that softer copy over the live page.
  it('retakes the current page once its pixels change after a turn', async () => {
    const f = fixture();
    const { controller } = f;
    // A low-RAM bank keeps three sheets, never evicting the one on screen.
    const bank: string[] = [];
    let shown = '';
    const call = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      const result = await call(args);
      if (args.op === 'cover') shown = args.key!;
      if (args.op === 'start') shown = args.destination!;
      if (args.op !== 'capture') return result;
      if (bank.includes(args.key!)) bank.splice(bank.indexOf(args.key!), 1);
      bank.push(args.key!);
      while (bank.length > 3)
        bank.splice(
          bank.findIndex((key) => key !== shown),
          1,
        );
      return { ...result, keys: [...bank] };
    });
    try {
      await controller.prepareCapture('curl');
      expect(await controller.turn(true, false)).toBe(true);
      await controller.prepareCapture('curl');
      f.call.mockClear();
      (controller as unknown as { refreshCurrentPage?: () => void }).refreshCurrentPage?.();
      await controller.prepareCapture('curl');
      const captured = f.call.mock.calls.filter(([args]) => args.op === 'capture');
      expect(
        captured.map(([args]) => args.key),
        'the page now on screen is captured again',
      ).toContain('2');
    } finally {
      controller.dispose();
    }
  });

  it.each([5, 3])('reuses only the %i resident pages when reversing direction', async (limit) => {
    const f = fixture(2);
    delete (f.renderer as { previewPage?: unknown }).previewPage;
    const call = f.call.getMockImplementation()!;
    const bank: string[] = [];
    f.call.mockImplementation(async (args) => {
      const result = await call(args);
      if (args.op !== 'capture' || limit === 5) return result;
      bank.push(args.key!);
      return { ...result, keys: bank.slice(-limit) };
    });
    try {
      for (let i = 0; i < 4; i++) expect(await f.controller.turn(true, false)).toBe(true);
      f.call.mockClear();
      for (let i = 0; i < 4; i++) expect(await f.controller.turn(false, false)).toBe(true);
      const captures = f.call.mock.calls.filter(([args]) => args.op === 'capture');
      expect(captures.map(([args]) => args.key)).toEqual(limit === 5 ? [] : ['2', '1']);
    } finally {
      f.controller.dispose();
    }
  });

  describe('resident pages reported during a held invalidation', () => {
    // The native bank lists every resident page, including those the held
    // invalidation is about to delete.
    const withNativeBank = () => {
      const f = fixture();
      const resident = new Set<string>();
      const call = f.call.getMockImplementation()!;
      f.call.mockImplementation(async (args) => {
        const result = await call(args);
        if (args.op === 'invalidate') resident.clear();
        if (args.op !== 'capture') return result;
        resident.add(args.key!);
        return { ...result, keys: [...resident] };
      });
      const host = (f.controller as unknown as { host: CapturedTurnHost }).host;
      return { ...f, host };
    };

    it('recaptures a destination that was resident before the invalidation', async () => {
      const f = withNativeBank();
      try {
        await f.controller.prepareCapture('curl');
        f.host.onBeforeCapture = () => f.controller.invalidateNativePages();
        f.call.mockClear();
        expect(await f.controller.turn(true, false)).toBe(true);
        const captured = f.call.mock.calls.filter(([args]) => args.op === 'capture');
        expect(captured.map(([args]) => args.key)).toEqual(['1', '2']);
      } finally {
        f.controller.dispose();
      }
    });

    it('forgets every page once the held invalidation reaches native', async () => {
      const f = withNativeBank();
      f.host.onCovered = async () => f.controller.invalidateNativePages();
      try {
        expect(await f.controller.turn(true, false)).toBe(true);
        f.host.onCovered = undefined;
        f.events.length = 0;
        await f.controller.prepareCapture('curl');
        expect(f.events.slice(0, 2)).toEqual(['capture', 'cover']);
      } finally {
        f.controller.dispose();
      }
    });
  });

  it('keeps the cover through an invalidation while warming the neighbouring pages', async () => {
    const f = fixture();
    const preview = f.renderer.previewPage!;
    let invalidated = false;
    f.renderer.previewPage = async (forward, read, signal) => {
      if (!invalidated) {
        invalidated = true;
        f.controller.invalidateNativePages();
      }
      return preview(forward, read, signal);
    };
    try {
      await f.controller.prepareCapture('curl');
      expect(f.events.indexOf('cover')).toBeLessThan(f.events.indexOf('idle'));
      expect(f.events.indexOf('idle')).toBeLessThan(f.events.indexOf('invalidate'));
      expect(f.events.filter((op) => op === 'invalidate')).toHaveLength(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('invalidates the native pages at once when nothing holds the cover', async () => {
    const f = fixture();
    f.controller.invalidateNativePages();
    expect(f.events).toEqual(['invalidate']);
    f.controller.dispose();
  });

  it('turns a renderer without page previews by navigating under the cover', async () => {
    const f = fixture();
    delete (f.renderer as { previewPage?: unknown }).previewPage;
    try {
      await f.controller.prepareCapture('curl');
      expect(await f.controller.turn(true, false)).toBe(true);
      expect(f.events.indexOf('cover')).toBeLessThan(f.events.indexOf('navigate'));
      expect(f.call.mock.calls.find(([args]) => args.op === 'start')?.[0]).toMatchObject({
        key: '1',
        destination: '2',
      });
      // The page left behind stays resident, so turning back starts at once.
      f.events.length = 0;
      expect(await f.controller.turn(false, false)).toBe(true);
      expect(f.events[0]).toBe('start');
      expect(f.capture).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  // A horizontal page between vertical sections (#7829). A vertical layout
  // names no pages, so the page a cold turn lands on there has no key.
  it('turns into a section in the other writing mode instead of rolling back', async () => {
    for (const forward of [true, false]) {
      const f = fixture();
      const key = f.renderer.getPageTurnKey!;
      f.renderer.getPageTurnKey = (delta = 0) => (key(delta) === '1' ? '1' : null);
      try {
        const started = await f.controller.turn(forward, true);
        // Not navigated back to the horizontal page.
        expect(f.navigate.mock.calls).toEqual([[forward]]);
        expect(started).toBe(true);
        const start = f.call.mock.calls.find(([args]) => args.op === 'start')?.[0];
        expect(start).toMatchObject({ key: '1', forward });
        const captured = f.call.mock.calls.map(([args]) => args.op === 'capture' && args.key);
        expect(captured).toContain(start?.destination);
        expect(start?.destination).not.toBe('1');
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('does not roll a cancelled boundary clamp forwards and keeps the next turn usable', async () => {
    const f = fixture();
    const key = f.renderer.getPageTurnKey!;
    const navigate = f.navigate.getMockImplementation()!;
    f.renderer.getPageTurnKey = (delta = 0) => (delta < 0 ? null : key(delta));
    f.navigate.mockImplementation(async (forward) => {
      if (forward) await navigate(forward);
    });
    try {
      const beginning = f.controller.beginDrag(false, false);
      const ending = f.controller.endDrag(false);
      expect(await beginning).toBe(false);
      await ending;
      expect(f.navigate.mock.calls).toEqual([[false]]);
      expect(await f.controller.turn(true, false)).toBe(true);
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
    } finally {
      f.controller.dispose();
    }
  });

  it('does not create a previous sheet when the reader clamps navigation at the first page', async () => {
    const f = fixture();
    const key = f.renderer.getPageTurnKey!;
    const navigate = f.navigate.getMockImplementation()!;
    f.renderer.getPageTurnKey = (delta = 0) => (delta < 0 ? null : key(delta));
    f.navigate.mockImplementation(async (forward) => {
      if (forward) await navigate(forward);
    });
    try {
      expect(await f.controller.turn(false, false)).toBe(false);
      expect(f.call.mock.calls.filter(([args]) => args.op === 'start')).toHaveLength(0);
      expect(await f.controller.turn(true, false)).toBe(true);
      expect(
        f.call.mock.calls.filter(([args]) => args.op === 'start').map(([args]) => args.key),
      ).toEqual(['1']);
      expect(f.navigate.mock.calls).toEqual([[false], [true]]);
    } finally {
      f.controller.dispose();
    }
  });

  it('rechecks the book boundary when a queued tap reaches the reader', async () => {
    const f = fixture();
    const key = f.renderer.getPageTurnKey!;
    Object.defineProperty(f.renderer, 'atEnd', { get: () => key() === '2' });
    try {
      const results = await Promise.all([
        f.controller.turn(true, false),
        f.controller.turn(true, false),
        f.controller.turn(true, false),
      ]);
      expect(results).toEqual([true, false, false]);
      expect(f.navigate.mock.calls).toEqual([[true]]);
    } finally {
      f.controller.dispose();
    }
  });

  it('animates every tap in a burst without dropping turns during preparation', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      const results = await Promise.all([
        f.controller.turn(true, false),
        f.controller.turn(true, false),
        f.controller.turn(false, false),
      ]);
      expect(results).toEqual([true, true, true]);
      expect(f.navigate.mock.calls).toEqual([[true], [true], [false]]);
      expect(f.call.mock.calls.filter(([args]) => args.op === 'animate')).toHaveLength(3);
      expect(
        f.call.mock.calls.filter(([args]) => args.op === 'start').map(([args]) => args.key),
      ).toEqual(['1', '2', '3']);
      const starts = f.call.mock.calls
        .filter(([args]) => args.op === 'start')
        .map(([args]) => args.turnId);
      const completed = f.call.mock.calls
        .filter(([args]) => args.op === 'complete')
        .map(([args]) => args.turnId);
      expect(completed).toEqual(starts.slice(0, 2));
    } finally {
      f.controller.dispose();
    }
  });

  it('marks a swipe released before start separately from missing native touch tracking', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      const begun = f.controller.beginDrag(true, false);
      f.controller.moveDrag(1, 0.5);
      const ended = f.controller.endDrag(true);
      await begun;
      await ended;
      expect(f.call.mock.calls.find(([args]) => args.op === 'start')?.[0]).toMatchObject({
        released: true,
      });
    } finally {
      f.controller.dispose();
    }
  });
  it('keeps commands tied to their own turn when the next swipe interrupts a settling sheet', async () => {
    const f = fixture();
    let complete!: (result: NativePaperResult) => void;
    let settling = false;
    try {
      await f.controller.prepareCapture('curl');
      await f.controller.beginDrag(true, false);
      f.call.mockImplementation(async (args) => {
        if (args.op === 'animate' && !settling) {
          settling = true;
          return new Promise<NativePaperResult>((resolve) => {
            complete = resolve;
          });
        }
        if (args.op === 'complete') complete({});
        return {};
      });
      const first = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settling).toBe(true));
      expect(await f.controller.beginDrag(false, false)).toBe(true);
      await first;
      await f.controller.endDrag(true);
      const commands = f.call.mock.calls.map(([args]) => args);
      const turns = commands.filter((args) => args.op === 'start').map((args) => args.turnId);
      expect(turns).toHaveLength(2);
      expect(turns[0]).not.toBe(turns[1]);
      expect(commands.find((args) => args.op === 'complete')?.turnId).toBe(turns[0]);
      expect(commands.filter((args) => args.op === 'finish').map((args) => args.turnId)).toEqual(
        turns,
      );
      expect(f.navigate.mock.calls).toEqual([[true], [false]]);
    } finally {
      f.controller.dispose();
    }
  });
  it('retries a programmatic turn after a failed start', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      f.call.mockRejectedValueOnce(new Error('interrupted native frame'));
      await expect(f.controller.turn(true, false)).rejects.toThrow('interrupted native frame');
      expect(await f.controller.turn(true, false)).toBe(true);
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
    } finally {
      f.controller.dispose();
    }
  });
  it('does not roll a cancelled cold section back twice when final presentation fails', async () => {
    const f = fixture();
    const key = f.renderer.getPageTurnKey!;
    f.renderer.getPageTurnKey = (delta = 0) => (delta ? null : key(0));
    try {
      await f.controller.beginDrag(true, false, 'curl');
      f.call.mockImplementation(async ({ op }) => {
        if (op === 'finish') throw new Error('presentation failed');
        return { touchTracked: true };
      });
      await expect(f.controller.endDrag(false)).rejects.toThrow('presentation failed');
      expect(f.navigate.mock.calls).toEqual([[true], [false]]);
      expect(f.controller.active).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });
  it('releases a failed native scene and permits the next gesture', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      f.call.mockImplementationOnce(async () => {
        throw new Error('native frame failed');
      });
      await expect(f.controller.beginDrag(true, false, 'curl')).rejects.toThrow(
        'native frame failed',
      );
      expect(f.controller.active).toBe(false);
      expect(f.navigate).not.toHaveBeenCalled();
      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      await f.controller.endDrag(true);
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      expect(f.renderer.removeAttribute).toHaveBeenCalledWith('data-native-paper-commit');
    } finally {
      f.controller.dispose();
    }
  });

  it('restores a cold section when the gesture is cancelled', async () => {
    const f = fixture();
    const key = f.renderer.getPageTurnKey!;
    f.renderer.getPageTurnKey = (delta = 0) => (delta ? null : key(0));
    try {
      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      expect(f.navigate).toHaveBeenNthCalledWith(1, true);
      await f.controller.endDrag(false);
      expect(f.navigate).toHaveBeenNthCalledWith(2, false);
      expect(f.controller.active).toBe(false);
      expect(f.events.at(-1)).toBe('finish');
      expect(f.capture).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });
  it('keeps page pixels native and starts the animation before navigating', async () => {
    const f = fixture();
    try {
      expect(await f.controller.prepareCapture('curl')).toBe(true);
      const preparedCalls = f.call.mock.calls.length;
      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      expect(f.call.mock.calls.slice(preparedCalls).map(([args]) => args.op)).not.toContain(
        'cover',
      );
      f.controller.moveDrag(0.4, 0.6);
      expect(f.navigate).not.toHaveBeenCalled();
      await f.controller.endDrag(true);
      expect(f.capture).not.toHaveBeenCalled();
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      expect(f.events.indexOf('animate')).toBeLessThan(f.events.indexOf('navigate'));
      expect(f.events.indexOf('navigate')).toBeLessThan(f.events.lastIndexOf('finish'));
    } finally {
      f.controller.dispose();
    }
  });

  it('cancels a resident sheet without navigating or transferring a screenshot', async () => {
    const f = fixture();
    try {
      await f.controller.prepareCapture('curl');
      await f.controller.beginDrag(false, false, 'curl');
      f.controller.moveDrag(0.3, 0.5);
      await f.controller.endDrag(false);
      expect(f.navigate).not.toHaveBeenCalled();
      expect(f.capture).not.toHaveBeenCalled();
      expect(f.events.at(-1)).toBe('finish');
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('shares the live DOWN capture with the first drag, forward=%s', async (forward) => {
    const f = fixture();
    let release!: (result: NativePaperResult) => void;
    f.call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    try {
      f.controller.retainPreparedCapture();
      const preparing = f.controller.prepareCapture('curl', contact);
      await vi.waitFor(() => expect(f.call).toHaveBeenCalledOnce());
      const drag = f.controller.beginDrag(forward, false);
      release({ ready: true });
      expect(await preparing).toBe(true);
      expect(await drag).toBe(true);
      const calls = f.call.mock.calls.map(([args]) => args);
      expect(calls.filter((args) => args.op === 'capture').map((args) => args.key)).toEqual([
        '1',
        forward ? '2' : '0',
      ]);
      expect(calls.some((args) => args.op === 'abortCapture')).toBe(false);
      expect(calls.filter((args) => args.op === 'cover')).toHaveLength(1);
      await f.controller.endDrag(false);
      expect(f.navigate).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it('retires a stale current copy before a new drag can reuse its pixels', async () => {
    const f = fixture();
    let release!: (result: NativePaperResult) => void;
    f.call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    try {
      const preparing = f.controller.prepareCapture();
      await vi.waitFor(() => expect(f.call).toHaveBeenCalledOnce());
      expect(f.controller.retiringPreparation).toBeNull();
      f.controller.invalidateNativePages();
      const retiring = f.controller.retiringPreparation;
      expect(retiring).toBe(preparing);
      const drag = f.controller.beginDrag(true, false);
      release({ ready: true });
      expect(await retiring).toBe(false);
      expect(await drag).toBe(true);
      expect(f.controller.retiringPreparation).toBeNull();
      const copies = f.call.mock.calls.filter(
        ([args]) => args.op === 'capture' && args.key === '1',
      );
      expect(copies.map(([args]) => args.generation)).toEqual([0, 1]);
      expect(f.events).toContain('abortCapture');
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('reuses an in-flight matching warm-up capture and hands off the cover without idle/recapture', async () => {
    const f = fixture();
    let releaseSecondCapture!: (result: NativePaperResult) => void;
    let captureCount = 0;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && ++captureCount === 2) {
        f.events.push('capture');
        return await new Promise<NativePaperResult>((resolve) => {
          releaseSecondCapture = resolve;
        });
      }
      return baseCall(args);
    });
    try {
      const warming = f.controller.prepareCapture('curl');
      await vi.waitFor(() => expect(captureCount).toBe(2));

      // Dragging toward page '2' while page '2' is mid-capture must NOT abort or wait for idle.
      const dragging = f.controller.beginDrag(true, false, 'curl');
      releaseSecondCapture({ ready: true });

      expect(await warming).toBe(true);
      expect(await dragging).toBe(true);

      const capturedKeys = f.call.mock.calls
        .filter(([args]) => args.op === 'capture')
        .map(([args]) => args.key);
      expect(capturedKeys).toEqual(['1', '2']);
      expect(f.call.mock.calls.some(([args]) => args.op === 'abortCapture')).toBe(false);
      expect(f.events).not.toContain('idle');
      expect(f.events.indexOf('cover')).toBeLessThan(f.events.indexOf('start'));
      expect(f.call.mock.calls.filter(([args]) => args.op === 'cover')).toHaveLength(1);

      await f.controller.endDrag(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('binds data-native-turn-frozen strictly to the turning host cell during start..settling and thaws on navigate/error', async () => {
    const f = fixture();
    const frozenAtOp: Record<string, string | undefined> = {};
    let frozenAtNavigate: string | undefined;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      frozenAtOp[args.op] = document.body.dataset['nativeTurnFrozen'];
      return baseCall(args);
    });
    const baseNavigate = f.navigate.getMockImplementation()!;
    f.navigate.mockImplementation(async (forward) => {
      frozenAtNavigate = document.body.dataset['nativeTurnFrozen'];
      await baseNavigate(forward);
    });
    try {
      await f.controller.prepareCapture('curl');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();

      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      // Document root must stay untouched so sibling parallel-view readers are not hidden.
      expect(document.documentElement.dataset['nativeTurnFrozen']).toBeUndefined();

      await f.controller.endDrag(true);
      expect(frozenAtOp['capture']).toBeUndefined();
      expect(frozenAtOp['animate']).toBe('true');
      expect(frozenAtNavigate).toBeUndefined();
      expect(frozenAtOp['finish']).toBeUndefined();
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();

      // Also clears cleanly when animate itself fails (rejecting animate specifically, not cover).
      let frozenWhenAnimateRejected: string | undefined;
      f.call.mockImplementation(async (args) => {
        if (args.op === 'animate') {
          frozenWhenAnimateRejected = document.body.dataset['nativeTurnFrozen'];
          throw new Error('animate failed');
        }
        return baseCall(args);
      });
      await expect(f.controller.turn(true, false, 'curl')).rejects.toThrow('animate failed');
      expect(frozenWhenAnimateRejected).toBe('true');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
    } finally {
      delete document.body.dataset['nativeTurnFrozen'];
      f.controller.dispose();
    }
  });

  it('suppresses op: move IPC before start resolves and replays the buffered drag pose once start settles with touchTracked: false', async () => {
    const f = fixture();
    let releaseStart!: (result: NativePaperResult) => void;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'start') {
        f.events.push('start');
        return await new Promise<NativePaperResult>((resolve) => {
          releaseStart = resolve;
        });
      }
      return baseCall(args);
    });
    try {
      await f.controller.prepareCapture('curl');
      f.call.mockClear();
      const dragging = f.controller.beginDrag(true, false, 'curl');
      await vi.waitFor(() =>
        expect(f.call.mock.calls.some(([args]) => args.op === 'start')).toBe(true),
      );

      // Move calls before start resolves must only buffer session state, not emit op: move IPCs.
      f.controller.moveDrag(0.35, 0.5);
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      expect(f.call.mock.calls.some(([args]) => args.op === 'move')).toBe(false);

      // Once start resolves with touchTracked: false, the buffered pose (0.35) is replayed
      // even if the user holds still without further moveDrag calls.
      releaseStart({ ready: true, touchTracked: false });
      expect(await dragging).toBe(true);
      await vi.waitFor(() =>
        expect(
          f.call.mock.calls.some(([args]) => args.op === 'move' && args.progress === 0.35),
        ).toBe(true),
      );

      f.controller.moveDrag(0.55, 0.6);
      await vi.waitFor(() =>
        expect(
          f.call.mock.calls.some(([args]) => args.op === 'move' && args.progress === 0.55),
        ).toBe(true),
      );

      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('does not freeze the host when start resolves after dispose', async () => {
    const f = fixture();
    let releaseStart!: (result: NativePaperResult) => void;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'start') {
        return await new Promise<NativePaperResult>((resolve) => {
          releaseStart = resolve;
        });
      }
      return baseCall(args);
    });
    try {
      await f.controller.prepareCapture('curl');
      const dragging = f.controller.beginDrag(true, false, 'curl');
      await vi.waitFor(() => expect(releaseStart).toBeTypeOf('function'));

      f.controller.dispose();
      releaseStart({ ready: true, touchTracked: true });
      expect(await dragging).toBe(false);
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
    } finally {
      delete document.body.dataset['nativeTurnFrozen'];
      f.controller.dispose();
    }
  });

  it('reconciles resident keys when an aborted capture still returns native keys', async () => {
    const f = fixture();
    // Leave page 2 to the idle warm-up rather than the preceding settle.
    f.blockPreview();
    let resolveAdjacent!: (result: NativePaperResult) => void;
    let adjacentCaptures = 0;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2' && ++adjacentCaptures === 1) {
        f.events.push('capture');
        return await new Promise<NativePaperResult>((resolve) => {
          resolveAdjacent = resolve;
        });
      }
      return baseCall(args);
    });
    const captures = (key: string) =>
      f.call.mock.calls.filter(([args]) => args.op === 'capture' && args.key === key).length;
    try {
      // Make page 0 resident beside page 1, then warm page 2.
      expect(await f.controller.turn(false, false, 'curl')).toBe(true);
      expect(await f.controller.turn(true, false, 'curl')).toBe(true);
      expect(captures('0')).toBe(1);
      const warm = f.controller.prepareCapture('curl');
      await vi.waitFor(() => expect(resolveAdjacent).toBeTypeOf('function'));

      // Abort warm-up by starting a backward drag (opposite direction).
      const drag = f.controller.beginDrag(false, false, 'curl');
      // Native uploaded page 2 before the abort arrived, evicting page 0. Its
      // `abortCapture` then drops page 2 again.
      resolveAdjacent({ ready: true, keys: ['1', '2'] });
      await warm;
      expect(await drag).toBe(true);
      // Page 0 was evicted, so the backward turn takes it again.
      expect(captures('0')).toBe(2);
      await f.controller.endDrag(false);

      // The aborted upload of page 2 is not resident either.
      expect(await f.controller.turn(true, false, 'curl')).toBe(true);
      expect(captures('2')).toBe(2);
    } finally {
      f.controller.dispose();
    }
  });

  // A PDF page draws its sharp layer once shown, so its sheet is retaken.
  it('keeps a refreshed page stale when an aborted warm-up returns native keys', async () => {
    const f = fixture();
    let resolveAdjacent!: (result: NativePaperResult) => void;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2' && !resolveAdjacent) {
        f.events.push('capture');
        return await new Promise<NativePaperResult>((resolve) => {
          resolveAdjacent = resolve;
        });
      }
      return baseCall(args);
    });
    const captures = (key: string) =>
      f.call.mock.calls.filter(([args]) => args.op === 'capture' && args.key === key).length;
    try {
      const warm = f.controller.prepareCapture('curl');
      await vi.waitFor(() => expect(resolveAdjacent).toBeTypeOf('function'));
      expect(captures('1')).toBe(1);

      f.controller.refreshCurrentPage();
      // Native finished page 2 before the abort, and still holds the old page 1.
      resolveAdjacent({ ready: true, keys: ['1', '2'] });
      await warm;

      expect(await f.controller.turn(true, false, 'curl')).toBe(true);
      expect(captures('1')).toBe(2);
    } finally {
      f.controller.dispose();
    }
  });

  it('lowers a held cover when the turn that adopted it fails before start', async () => {
    const f = fixture();
    // Native binds the cover to the turn that raised it and drops another turn's `finish`.
    let nativeTurn = 0;
    let coverUp = false;
    f.call.mockImplementation(async (args) => {
      f.events.push(args.op);
      if (args.op === 'cover' || args.op === 'start') {
        nativeTurn = args.turnId ?? 0;
        coverUp = true;
      } else if (args.op === 'idle') {
        coverUp = false;
      } else if (args.op === 'finish') {
        if (args.turnId !== nativeTurn) return { ready: false, cancelled: true };
        if (args.keepCover) return { coverHeld: true };
        coverUp = false;
      } else if (args.op === 'capture' && args.key === '3') {
        // The queued turn cannot take its destination sheet.
        return { ready: false };
      }
      return { touchTracked: true };
    });
    try {
      await f.controller.prepareCapture('curl');
      const turns = await Promise.all([
        f.controller.turn(true, false, 'curl'),
        f.controller.turn(true, false, 'curl'),
      ]);
      expect(turns).toEqual([true, false]);
      // Only the warm-up raised a cover: the second turn adopted the held one.
      expect(f.call.mock.calls.filter(([args]) => args.op === 'cover')).toHaveLength(1);
      expect(coverUp).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('warms both neighbouring pages again after a cancelled swipe', async () => {
    const f = fixture();
    try {
      // A swipe retains the prepared surface on touch-down. A DOM touch end
      // takes the drag path, which does not release it, and a cancelled
      // turn sends no relocate to release it either.
      f.controller.retainPreparedCapture();
      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      await f.controller.endDrag(false);

      expect(await f.controller.prepareCapture('curl')).toBe(true);
      expect(f.call.mock.calls.some(([args]) => args.op === 'capture' && args.key === '0')).toBe(
        true,
      );
    } finally {
      f.controller.dispose();
    }
  });

  it('returns a touched page from a warm-up preview to the live page', async () => {
    const f = fixture();
    let releaseAdjacent!: (result: NativePaperResult) => void;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2') {
        f.events.push('capture');
        return await new Promise<NativePaperResult>((resolve) => {
          releaseAdjacent = resolve;
        });
      }
      return baseCall(args);
    });
    // The paginator restores the live page when its preview signal aborts.
    const preview = f.renderer.previewPage!;
    let previewSignal: AbortSignal | undefined;
    f.renderer.previewPage = (forward, read, signal) => {
      previewSignal = signal;
      return preview(forward, read, signal);
    };
    try {
      const warm = f.controller.prepareCapture('curl');
      await vi.waitFor(() => expect(releaseAdjacent).toBeTypeOf('function'));
      expect(f.renderer.getPageTurnKey!()).toBe('2');

      // A finger lands while page 2 is parked under the cover, e.g. on a link.
      f.controller.retainPreparedCapture();
      expect(previewSignal?.aborted).toBe(true);
      releaseAdjacent({ ready: true });
      await warm;
      // No further preview starts under the finger.
      expect(f.call.mock.calls.some(([args]) => args.op === 'capture' && args.key === '0')).toBe(
        false,
      );
    } finally {
      f.controller.dispose();
    }
  });

  it('shows the reader again when an overlay cancels a native turn mid-drag', async () => {
    const f = fixture();
    try {
      expect(await f.controller.beginDrag(true, false, 'curl')).toBe(true);
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');

      // Native `cancel` hides its sheet while the finger is still down.
      f.block();
      f.controller.invalidatePreparedCapture();
      expect(f.events.at(-1)).toBe('cancel');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      await f.controller.endDrag(false);
    } finally {
      delete document.body.dataset['nativeTurnFrozen'];
      f.controller.dispose();
    }
  });

  it('releases a warm-up held cover when an interrupting drag is rejected at a boundary', async () => {
    const f = fixture();
    let releaseCapture!: (result: NativePaperResult) => void;
    const baseCall = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.key === '2') {
        f.events.push('capture');
        return await new Promise<NativePaperResult>((resolve) => {
          releaseCapture = resolve;
        });
      }
      return baseCall(args);
    });
    try {
      const warm = f.controller.prepareCapture('curl');
      await vi.waitFor(() => expect(releaseCapture).toBeTypeOf('function'));

      // Mark atEnd so the interrupting forward drag hands off cover, then rejects at boundary.
      (f.renderer as unknown as { atEnd: boolean }).atEnd = true;
      const drag = f.controller.beginDrag(true, false, 'curl');
      releaseCapture({ ready: true, keys: ['1', '2'] });
      await warm;
      expect(await drag).toBe(false);
      expect(f.events.at(-1)).toBe('idle');
    } finally {
      f.controller.dispose();
    }
  });

  it('re-covers on the next queued turn when native finish does not report coverHeld (e.g. iOS)', async () => {
    const f = fixture();
    // Simulate a native bridge (such as iOS) that ignores keepCover and lowers its cover on finish.
    f.call.mockImplementation(async (args) => {
      f.events.push(args.op);
      return { touchTracked: true };
    });
    try {
      await f.controller.prepareCapture('curl');
      f.call.mockClear();

      expect(
        await Promise.all([
          f.controller.turn(true, false, 'curl'),
          f.controller.turn(true, false, 'curl'),
        ]),
      ).toEqual([true, true]);

      // Turn 2 needed to capture page 3 and native did not hold the cover, so it must re-cover first.
      const ops = f.call.mock.calls.map(([args]) => args);
      const second = ops.filter((args) => args.op === 'start')[1]?.turnId;
      const cover = ops.findIndex((args) => args.op === 'cover' && args.turnId === second);
      const capture = ops.findIndex((args) => args.op === 'capture' && args.key === '3');
      expect(cover).toBeGreaterThan(-1);
      expect(cover).toBeLessThan(capture);
    } finally {
      f.controller.dispose();
    }
  });

  // Holds each `animate` until the test settles it, as a playing native sheet does.
  const holdSettles = (f: ReturnType<typeof fixture>) => {
    const settles: Array<(result: NativePaperResult) => void> = [];
    const base = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op !== 'animate') return base(args);
      f.events.push('animate');
      return new Promise<NativePaperResult>((resolve) => settles.push(resolve));
    });
    return settles;
  };
  // Tap twice, the second time while the first sheet still settles, and wait
  // until the second sheet settles in turn.
  const burst = async (f: ReturnType<typeof fixture>) => {
    const settles = holdSettles(f);
    const first = f.controller.turn(true, false);
    await vi.waitFor(() => expect(settles).toHaveLength(1));
    const second = f.controller.turn(true, false);
    settles[0]!({});
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(settles).toHaveLength(2));
    return { second, settles };
  };
  const settleCapture = (f: ReturnType<typeof fixture>) =>
    f.call.mock.calls.findLast(([args]) => args.op === 'capture' && args.allowActive)?.[0];

  it.each([1, 2])('captures ahead during a %i-column RuntimeShader burst turn', async (columns) => {
    const f = fixture(columns);
    let frozenAtCapture: string | undefined = 'not captured';
    const base = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.allowActive)
        frozenAtCapture = document.body.dataset['nativeTurnFrozen'];
      return base(args);
    });
    try {
      const { second, settles } = await burst(f);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('4'));
      expect(frozenAtCapture).toBeUndefined();
      // The second turn's navigation was committed under its settling sheet.
      expect(f.navigate).toHaveBeenCalledTimes(2);
      settles[1]!({});
      expect(await second).toBe(true);
      expect(f.navigate).toHaveBeenCalledTimes(2);

      // The third turn starts from resident sheets.
      f.call.mockClear();
      expect(await f.controller.beginDrag(true, false)).toBe(true);
      expect(f.call.mock.calls.map(([args]) => args.op)).toEqual(['start']);
      const third = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settles).toHaveLength(3));
      settles[2]!({});
      await third;
    } finally {
      f.controller.dispose();
    }
  });

  it('captures the page after next while the next queued turn waits for the settle', async () => {
    const f = fixture();
    const settles = holdSettles(f);
    try {
      // Both turns are queued before either has a scene, as with rapid taps
      // or `Promise.all` of `view.next()`.
      const first = f.controller.turn(true, false);
      const second = f.controller.turn(true, false);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('3'));
      f.call.mockClear();
      settles[0]!({});
      expect(await first).toBe(true);
      await vi.waitFor(() => expect(settles).toHaveLength(2));
      // The queued turn starts from resident sheets, under the held cover.
      expect(f.call.mock.calls.slice(0, 3).map(([args]) => args.op)).toEqual([
        'finish',
        'start',
        'animate',
      ]);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('4'));
      settles[1]!({});
      expect(await second).toBe(true);
      expect(f.navigate).toHaveBeenCalledTimes(2);
    } finally {
      f.controller.dispose();
    }
  });

  it('navigates once and captures the page after next while a single turn settles', async () => {
    const f = fixture();
    const settles = holdSettles(f);
    try {
      const turn = f.controller.turn(true, false);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('3'));
      settles[0]!({});
      expect(await turn).toBe(true);
      expect(f.navigate).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('aborts an in-flight preview and rolls back a cancelled single swipe before finish', async () => {
    const f = fixture();
    const settles = holdSettles(f);
    const base = f.call.getMockImplementation()!;
    let release: () => void;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.allowActive) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      if (args.op === 'abortCapture') release();
      return base(args);
    });
    try {
      await f.controller.beginDrag(false, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('-1'));
      settles[0]!({ cancelled: true });
      await turn;
      expect(f.navigate.mock.calls).toEqual([[false], [true]]);
      expect(f.renderer.getPageTurnKey?.()).toBe('1');
      expect(f.events.indexOf('abortCapture')).toBeGreaterThan(f.events.indexOf('animate'));
      expect(f.events.lastIndexOf('navigate')).toBeLessThan(f.events.indexOf('finish'));
    } finally {
      f.controller.dispose();
    }
  });

  const deferredFixture = ({
    touchTracked = true,
    canPipelineCapture = false,
    canStageSpread = false,
    columns = 2,
    flip = false,
  } = {}) => {
    const f = fixture(columns, () => flip, canPipelineCapture);
    const base = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      const result = await base(args);
      return args.op === 'start'
        ? { ...result, touchTracked, deferNavigation: true, canStageSpread }
        : result;
    });
    return f;
  };

  const spreadFixture = (capacity = 0, columns = 2, flip = false) => {
    const f = deferredFixture({ canStageSpread: true, columns, flip });
    if (capacity) {
      const base = f.call.getMockImplementation()!;
      let pages = 0;
      f.call.mockImplementation(async (args) => {
        const result = await base(args);
        if (args.op === 'capture') return { ...result, canPrepareAhead: ++pages < capacity };
        return result;
      });
    }
    f.renderer.hasAttribute = (name) => name === 'data-native-paper-buffer';
    f.renderer.previewPaperAhead = async (forward, read) => ({
      key: f.renderer.getPageTurnKey!(forward ? 2 : -2)!,
      value: await read(),
    });
    return f;
  };

  it.each([
    3, 4, 5,
  ])('keeps both immediate neighbours before using spare slots (%i)', async (capacity) => {
    const f = spreadFixture(capacity);
    try {
      await f.controller.prepareCapture();
      await f.controller.prepareCapture();
      const captures = f.call.mock.calls.map(([a]) => a).filter((a) => a.op === 'capture');
      expect(captures.map((a) => a.key)).toEqual(['1', '2', '0', '3', '-1'].slice(0, capacity));
      expect(captures.slice(3).map((a) => a.idleNeighbor)).toEqual(
        ['2', '0'].slice(0, capacity - 3),
      );
      expect(f.events.filter((e) => e === 'cover')).toHaveLength(1);
      expect(f.navigate).not.toHaveBeenCalled();
      if (capacity < 4) return;
      await f.controller.beginDrag(true, false);
      await f.controller.endDrag(true);
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events[0]).toBe('start');
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'curl',
    'flip',
    'blocked',
    'failed',
  ])('preserves both immediate pages during single-column preparation (%s)', async (mode) => {
    const f = spreadFixture(5, 1, mode === 'flip');
    const project = vi.spyOn(f.renderer, 'previewPaperAhead');
    if (mode === 'failed') project.mockRejectedValue(new Error('preview unavailable'));
    if (mode === 'blocked') f.blockPreview();
    try {
      expect(await f.controller.prepareCapture()).toBe(true);
      expect(project).toHaveBeenCalledTimes(mode === 'curl' ? 2 : mode === 'failed' ? 1 : 0);
      expect(f.events.at(-1)).toBe('idle');
      f.events.length = 0;
      expect(await f.controller.beginDrag(false, false)).toBe(true);
      expect(f.events[0]).toBe('start');
      await f.controller.endDrag(false);
      expect(f.navigate).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('keeps clean paper through toolbar dismissal without capturing controls (commit %s)', async (commit) => {
    const f = spreadFixture(Infinity);
    try {
      await f.controller.prepareCapture();
      f.events.length = 0;
      expect(f.controller.preserveSheetsOnToolbarChange(true)).toBe(true);
      expect(await f.controller.prepareCapture()).toBe(false);
      await f.controller.beginDrag(true, false);
      expect(f.events).toEqual(['start']);
      expect(f.controller.preserveSheetsOnToolbarChange(false)).toBe(true);
      await f.controller.endDrag(commit);
      expect(f.renderer.getPageTurnKey?.()).toBe(commit ? '2' : '1');
      f.events.length = 0;
      await f.controller.beginDrag(commit, false);
      // A forward repeat can start producing page 4 after the resident pair.
      expect(f.events[0]).toBe('start');
      if (commit) expect(settleCapture(f)).toMatchObject({ key: '4', turnId: 2 });
      else expect(f.events).toEqual(['start']);
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('never reuses a partial, moved or invalidated bank behind the toolbar', async () => {
    const f = spreadFixture(Infinity);
    try {
      expect(f.controller.preserveSheetsOnToolbarChange(true)).toBe(false);
      await f.controller.prepareCapture();
      expect(f.controller.preserveSheetsOnToolbarChange(true)).toBe(true);
      await f.navigate(true);
      expect(f.controller.preserveSheetsOnToolbarChange(false)).toBe(false);
      await f.navigate(false);
      expect(f.controller.preserveSheetsOnToolbarChange(true)).toBe(true);
      f.controller.invalidateNativePages();
      expect(f.controller.preserveSheetsOnToolbarChange(false)).toBe(false);
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events).toContain('capture');
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('rebalances a full cache across pauses without evicting the reverse pair', async () => {
    const f = spreadFixture(Infinity);
    const base = f.call.getMockImplementation()!;
    const keys = new Set<string>();
    const replaced: string[] = [];
    f.call.mockImplementation(async (args) => {
      const reply = await base(args);
      if (args.op !== 'capture') return reply;
      if (args.idleReplace) {
        replaced.push(args.idleReplace);
        keys.delete(args.idleReplace);
      }
      keys.add(args.key!);
      return { ...reply, keys: [...keys] };
    });
    try {
      expect(f.controller.canDeferPreparation).toBe(false);
      await f.controller.prepareCapture();
      for (const forward of [true, true, true, false, false, false]) {
        f.events.length = 0;
        await f.controller.beginDrag(forward, false);
        expect(f.events[0]).toBe('start');
        await f.controller.endDrag(true);
        expect(f.controller.canDeferPreparation).toBe(true);
        await f.controller.prepareCapture();
        expect(keys).toEqual(new Set([-2, -1, 0, 1, 2].map((d) => f.renderer.getPageTurnKey!(d))));
      }
      expect(replaced).toEqual(['-1', '0', '1', '6', '5', '4']);
      f.controller.invalidateNativePages();
      expect(f.controller.canDeferPreparation).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('abandons a spare slot immediately when a new contact needs the live page', async () => {
    const f = spreadFixture(5);
    let stopped = false;
    f.renderer.previewPaperAhead = async (_forward, _read, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => {
          stopped = true;
          resolve(null);
        });
      });
    try {
      const preparing = f.controller.prepareCapture();
      await vi.waitFor(() => expect(f.events.filter((e) => e === 'capture')).toHaveLength(3));
      f.controller.retainPreparedCapture();
      expect(stopped).toBe(true);
      await preparing;
      expect(f.events.at(-1)).toBe('idle');
      expect(f.navigate).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('feeds the next native drag without moving the reading position (forward %s)', async (forward) => {
    const f = spreadFixture();
    const next = forward ? '3' : '-1';
    const captures = () => f.call.mock.calls.filter(([a]) => a.op === 'capture' && a.key === next);
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(forward, false);
      await vi.waitFor(() => expect(captures()).toHaveLength(1));
      expect(captures()[0]![0]).toMatchObject({ allowActive: true, turnId: 1 });
      expect(f.renderer.getPageTurnKey?.()).toBe('1');
      expect(f.navigate).not.toHaveBeenCalled();
      await f.controller.endDrag(true);
      f.events.length = 0;
      await f.controller.beginDrag(forward, false);
      expect(f.events[0]).toBe('start');
      expect(captures()).toHaveLength(1);
      await f.controller.endDrag(false);
      expect(f.navigate.mock.calls).toEqual([[forward]]);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'unsupported',
    'blocked',
    'released',
    'missing',
    'failed',
  ])('keeps the foreground turn independent of the spread producer (%s)', async (mode) => {
    const f = spreadFixture();
    const stage = vi.spyOn(f.renderer, 'previewPaperAhead');
    if (mode === 'unsupported') f.renderer.hasAttribute = () => false;
    if (mode === 'missing') stage.mockResolvedValue(null);
    if (mode === 'failed') stage.mockRejectedValue(new Error('staging unavailable'));
    try {
      await f.controller.prepareCapture();
      if (mode === 'blocked') f.blockPreview();
      const start = f.controller.beginDrag(true, false);
      if (mode === 'released') await f.controller.endDrag(true);
      expect(await start).toBe(true);
      if (mode !== 'released') await f.controller.endDrag(true);
      expect(stage).toHaveBeenCalledTimes(mode === 'failed' || mode === 'missing' ? 1 : 0);
      expect(f.navigate.mock.calls).toEqual([[true]]);
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
      expect(f.events.at(-1)).toBe('finish');
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'contact',
    'invalidate',
    'reverse',
    'dispose',
  ])('drops a late spread on %s without waiting for the pixels', async (reason) => {
    const f = spreadFixture();
    const base = f.call.getMockImplementation()!;
    let upload!: (value: NativePaperResult) => void;
    f.call.mockImplementation((a) =>
      a.op === 'capture' && a.turnId
        ? new Promise((resolve) => {
            upload = resolve;
          })
        : base(a),
    );
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      await vi.waitFor(() => expect(upload).toBeDefined());
      if (reason === 'contact') f.controller.retainPreparedCapture();
      if (reason === 'invalidate') f.controller.invalidateNativePages();
      if (reason === 'dispose') f.controller.dispose();
      else await f.controller.endDrag(false);
      expect(f.events).toContain('abortCapture');
      expect(f.navigate).not.toHaveBeenCalled();
      upload({ ready: true, keys: ['0', '1', '2', '3'] });
      await Promise.resolve();
      if (reason !== 'dispose') {
        f.controller.releasePreparedCapture();
        await f.controller.beginDrag(false, false);
        await f.controller.endDrag(true);
        expect(f.renderer.getPageTurnKey?.()).toBe('0');
      }
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'android',
    'other',
    'released',
    'blocked',
    'invalidated',
    'different-page',
  ])('starts a missing neighbour before scroll restoration only for a live Android drag (%s)', async (mode) => {
    const f = deferredFixture();
    f.renderer.hasAttribute = (name) => name === 'data-native-paper-buffer' && mode !== 'other';
    const preview = f.renderer.previewPage!;
    let startsDuringPreview = -1;
    let release: Promise<void> | undefined;
    const starts = () => f.events.filter((op) => op === 'start').length;
    f.renderer.previewPage = async (forward, read, signal) => {
      const result = await preview(forward, read, signal);
      startsDuringPreview = starts();
      if (mode === 'android') {
        release = f.controller.endDrag(false);
        await Promise.resolve();
        expect(f.events).not.toContain('animate');
      }
      return result;
    };
    const base = f.call.getMockImplementation()!;
    f.call.mockImplementation(async (args) => {
      const result = await base(args);
      if (args.op === 'capture' && args.key === '2') {
        if (mode === 'blocked') f.block();
        if (mode === 'invalidated') f.controller.invalidateNativePages();
        if (mode === 'different-page') f.renderer.getPageTurnKey = () => 'other';
      }
      return result;
    });
    try {
      const begin = f.controller.beginDrag(true, false);
      if (mode === 'released') release = f.controller.endDrag(false);
      await begin;
      expect(startsDuringPreview).toBe(mode === 'android' ? 1 : 0);
      await (release ?? f.controller.endDrag(false));
      expect(starts()).toBe(mode === 'blocked' || mode === 'invalidated' ? 0 : 1);
      if (mode === 'android') {
        expect(f.navigate).not.toHaveBeenCalled();
        expect(f.events.indexOf('animate')).toBeGreaterThan(f.events.indexOf('start'));
      }
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('checks the ribbon captured on the arriving page (marked %s)', async (marked) => {
    const f = deferredFixture();
    const ribbon = document.createElement('div');
    ribbon.className = 'ribbon';
    const preview = f.renderer.previewPage!;
    f.renderer.previewPage = async (forward, read, signal) => {
      if (forward && marked) document.body.append(ribbon);
      try {
        return await preview(forward, read, signal);
      } finally {
        ribbon.remove();
      }
    };
    const navigate = f.navigate.getMockImplementation()!;
    f.navigate.mockImplementation(async (forward) => {
      await navigate(forward);
      expect(f.controller.matchesDestinationRibbon(!marked)).toBe(false);
      expect(f.controller.matchesDestinationRibbon(marked)).toBe(true);
      f.controller.invalidateNativePages();
      expect(f.controller.matchesDestinationRibbon(marked)).toBe(false);
    });
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      expect(f.controller.matchesDestinationRibbon(marked)).toBe(false);
      await f.controller.endDrag(true);
      expect(f.navigate).toHaveBeenCalledOnce();
      expect(f.controller.matchesDestinationRibbon(marked)).toBe(false);
    } finally {
      ribbon.remove();
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('recognizes delayed ribbon updates after a committed turn (tracked %s)', async (touchTracked) => {
    const f = deferredFixture({ touchTracked });
    try {
      await f.controller.beginDrag(true, false);
      expect(f.controller.matchesDestinationRibbon(false)).toBe(false);
      await f.controller.endDrag(true);
      expect(f.controller.matchesDestinationRibbon(false)).toBe(true);
      expect(f.controller.matchesDestinationRibbon(true)).toBe(false);
      await f.navigate(false);
      expect(f.controller.matchesDestinationRibbon(false)).toBe(false);
      await f.controller.beginDrag(true, false);
      await f.controller.endDrag(false);
      expect(f.controller.matchesDestinationRibbon(false)).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });

  it('checks the committed ribbon while the paginator is previewing the next spread', async () => {
    const f = deferredFixture();
    const preview = f.renderer.previewPage!;
    let matched: boolean | undefined;
    try {
      await f.controller.prepareCapture('curl');
      await f.controller.beginDrag(true, false);
      f.renderer.previewPage = (forward, read, signal) =>
        preview(
          forward,
          () => {
            if (f.renderer.getPageTurnKey?.() === '3') {
              matched = f.controller.matchesDestinationRibbon(false);
            }
            return read();
          },
          signal,
        );
      await f.controller.endDrag(true);
      expect(matched).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    true,
    false,
  ])('leaves static pages visible until the sheet settles (commit %s)', async (commit) => {
    const f = deferredFixture();
    const settles = holdSettles(f);
    try {
      expect(await f.controller.prepareCapture('curl')).toBe(true);
      f.events.length = 0;
      expect(await f.controller.beginDrag(true, false)).toBe(true);
      f.controller.moveDrag(0.4, 0.6);
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      const turn = f.controller.endDrag(commit);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      expect(f.events).toEqual(['start', 'animate']);
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      settles[0]!({});
      await turn;
      expect(f.navigate.mock.calls).toEqual(commit ? [[true]] : []);
      expect(f.events.at(-1)).toBe('finish');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    { kind: 'moving page', options: {} },
    { kind: 'web drag', options: { touchTracked: false } },
    { kind: 'pipelined capture', options: { canPipelineCapture: true } },
  ])('still freezes a resident deferred $kind', async ({ kind, options }) => {
    const f = deferredFixture(options);
    try {
      await f.controller.prepareCapture('curl');
      if (kind === 'moving page') f.blockPreview();
      await f.controller.beginDrag(false, false);
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      await f.controller.endDrag(false);
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
    } finally {
      f.controller.dispose();
    }
  });

  it('lets the next chapter start once the forward sheet is cached and the real page is back', async () => {
    const f = deferredFixture();
    try {
      await f.controller.prepareCapture();
      f.events.length = 0;
      f.renderer.resumePaperPreload = () =>
        f.events.push(`refill:${f.renderer.getPageTurnKey?.()}`);
      await f.controller.beginDrag(true, false);
      await f.controller.endDrag(true);
      expect(f.events).toEqual(['start', 'animate', 'navigate', 'capture', 'refill:2', 'finish']);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'interrupted',
    'failed',
    'blocked',
    'reversed',
  ])('leaves the idle refill in charge when the forward copy is %s', async (reason) => {
    const f = deferredFixture();
    const base = f.call.getMockImplementation()!;
    try {
      await f.controller.prepareCapture();
      const refill = vi.fn();
      f.renderer.resumePaperPreload = refill;
      f.call.mockImplementation(async (args) => {
        if (args.op === 'capture' && args.allowActive) {
          if (reason === 'interrupted') f.controller.retainPreparedCapture();
          if (reason === 'failed') return { ready: false };
          if (reason === 'blocked') f.blockPreview();
        }
        return base(args);
      });
      await f.controller.beginDrag(reason !== 'reversed', false);
      await f.controller.endDrag(true);
      expect(refill).not.toHaveBeenCalled();
      expect(f.events.at(-1)).toBe('finish');
    } finally {
      f.controller.dispose();
    }
  });

  it('finishes a confirmed turn even if the background chapter cannot start', async () => {
    const f = deferredFixture();
    try {
      await f.controller.prepareCapture();
      f.renderer.resumePaperPreload = () => {
        throw new Error('chapter unavailable');
      };
      await f.controller.beginDrag(true, false);
      await f.controller.endDrag(true);
      expect(f.events.at(-1)).toBe('finish');
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('captures the next page under the settled sheet, never under a moving curl', async () => {
    const f = deferredFixture();
    const settles = holdSettles(f);
    try {
      await f.controller.prepareCapture();
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      expect(f.events).toEqual(['start', 'animate']);
      settles[0]!({});
      await turn;
      expect(settleCapture(f)?.key).toBe('3');
      expect(f.events).toEqual(['start', 'animate', 'navigate', 'capture', 'finish']);
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events).toEqual(['start']);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'touch',
    'blocked',
    'invalidated',
    'different-page',
  ])('skips an unsafe after-settle preview on %s', async (reason) => {
    const f = deferredFixture();
    const settles = holdSettles(f);
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      if (reason === 'touch') f.controller.retainPreparedCapture();
      if (reason === 'blocked') f.blockPreview();
      if (reason === 'invalidated') f.controller.invalidateNativePages();
      if (reason === 'different-page') f.renderer.getPageTurnKey = () => 'other';
      settles[0]!({});
      await turn;
      expect(settleCapture(f)).toBeUndefined();
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'uploaded',
    'pending',
    'invalidated',
    'failed',
    'evicted',
    'blocked',
    'no-ack',
  ])('reuses only a confirmed same-turn upload when a new contact interrupts the reply (%s)', async (state) => {
    const f = deferredFixture();
    const base = f.call.getMockImplementation()!;
    let release!: () => void;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.allowActive) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { ready: state !== 'failed', keys: state === 'evicted' ? ['2'] : ['2', '3'] };
      }
      if (args.op === 'abortCapture') {
        release();
        await Promise.resolve();
        if (state === 'blocked') f.blockPreview();
        if (state === 'no-ack') throw new Error('lost reply');
        return { retained: state !== 'pending' };
      }
      return base(args);
    });
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('3'));
      f.controller.retainPreparedCapture();
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
      if (state === 'invalidated') f.controller.invalidateNativePages();
      await turn;
      const abort = f.call.mock.calls.find(([a]) => a.op === 'abortCapture')?.[0];
      expect(abort).toMatchObject({ key: '3', turnId: 1, requestId: settleCapture(f)?.requestId });
      f.controller.releasePreparedCapture();
      f.events.length = 0;
      expect(await f.controller.beginDrag(true, false)).toBe(true);
      if (state === 'uploaded') expect(f.events).toEqual(['start']);
      else expect(f.events).toContain('capture');
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    'accepted',
    'refused',
    'failed',
    'timeout',
    'reverse',
    'invalidated',
  ])('handles a retained upload that returns after the cover handoff (%s)', async (state) => {
    const f = deferredFixture();
    const base = f.call.getMockImplementation()!;
    const preview = f.renderer.previewPage!;
    let release!: () => void;
    // Like Foliate, restore immediately on contact. The native upload can
    // finish after previewPage and the previous turn's finish command.
    f.renderer.previewPage = (forward, read, signal) =>
      preview(
        forward,
        () =>
          Promise.race([
            read(),
            new Promise<never>((_, reject) => {
              signal?.addEventListener('abort', () => reject(new Error('interrupted')), {
                once: true,
              });
            }),
          ]),
        signal,
      );
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.allowActive) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { ready: state !== 'failed', keys: ['1', '2', '3'] };
      }
      if (args.op === 'abortCapture') return { retained: state !== 'refused' };
      return base(args);
    });
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('3'));
      vi.useFakeTimers();
      f.controller.retainPreparedCapture();
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
      const next = f.controller.beginDrag(state !== 'reverse', false);
      await vi.advanceTimersByTimeAsync(0);
      expect(f.events).toContain('finish');
      if (state === 'reverse' || state === 'refused') expect(f.events.at(-1)).toBe('start');
      if (state === 'invalidated') f.controller.invalidateNativePages();
      if (state === 'timeout') {
        await vi.advanceTimersByTimeAsync(20);
        expect(f.events.at(-1)).toBe('start');
      } else {
        await vi.advanceTimersByTimeAsync(6);
      }
      release();
      await vi.advanceTimersByTimeAsync(0);
      await turn;
      expect(await next).toBe(true);
      const retries = f.call.mock.calls.filter(
        ([c]) => c.op === 'capture' && !c.allowActive && c.key === '3',
      );
      expect(retries).toHaveLength(state === 'accepted' || state === 'reverse' ? 0 : 1);
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      await f.controller.endDrag(false);
    } finally {
      f.controller.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    true,
    false,
  ])('recovers the next spread during a live drag after a neighbour miss (forward %s)', async (forward) => {
    const f = spreadFixture();
    const project = vi.spyOn(f.renderer, 'previewPaperAhead');
    try {
      await f.controller.prepareCapture();
      // Force the first handoff to lose its head start.
      project.mockResolvedValueOnce(null);
      await f.controller.beginDrag(forward, false);
      f.controller.retainPreparedCapture();
      await f.controller.endDrag(true);
      f.controller.releasePreparedCapture();
      f.events.length = 0;
      await f.controller.beginDrag(forward, false);
      expect(f.events).toContain('cover');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe(forward ? '4' : '-2'));
      expect(f.renderer.getPageTurnKey?.()).toBe(forward ? '2' : '0');
      f.controller.retainPreparedCapture();
      await f.controller.endDrag(true);
      f.controller.releasePreparedCapture();
      f.events.length = 0;
      project.mockResolvedValueOnce(null);
      await f.controller.beginDrag(forward, false);
      expect(f.events).toEqual(['start']);
      await f.controller.endDrag(false);
      expect(f.renderer.getPageTurnKey?.()).toBe(forward ? '3' : '-1');
    } finally {
      f.controller.dispose();
    }
  });

  it('resumes prefetch behind the settled sheet after a missing neighbour was recaptured', async () => {
    const f = deferredFixture();
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      f.controller.retainPreparedCapture();
      await f.controller.endDrag(true);
      f.controller.releasePreparedCapture();
      expect(settleCapture(f)).toBeUndefined();
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events).toContain('cover');
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      await f.controller.endDrag(true);
      expect(settleCapture(f)?.key).toBe('4');
      expect(f.events.slice(-3)).toEqual(['navigate', 'capture', 'finish']);
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events).toEqual(['start']);
    } finally {
      f.controller.dispose();
    }
  });

  it('restores the committed page immediately when a touch interrupts a settled copy', async () => {
    const f = deferredFixture();
    const base = f.call.getMockImplementation()!;
    let release!: () => void;
    f.call.mockImplementation(async (args) => {
      if (args.op === 'capture' && args.allowActive)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      if (args.op === 'abortCapture') release();
      return base(args);
    });
    try {
      await f.controller.prepareCapture();
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settleCapture(f)?.key).toBe('3'));
      f.controller.retainPreparedCapture();
      expect(f.renderer.getPageTurnKey?.()).toBe('2');
      await turn;
      expect(f.events).toContain('abortCapture');
      expect(f.events.at(-1)).toBe('finish');
      f.controller.releasePreparedCapture();
      f.events.length = 0;
      await f.controller.beginDrag(true, false);
      expect(f.events).toContain('capture');
    } finally {
      f.controller.dispose();
    }
  });

  it('keeps the WebView frozen through a cold deferred settle and finishes only after navigation', async () => {
    const f = deferredFixture();
    const settles = holdSettles(f);
    let release!: () => void;
    const navigation = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.navigate.mockImplementationOnce(() => navigation);
    try {
      await f.controller.beginDrag(false, false);
      const preview = vi.spyOn(f.renderer, 'previewPage');
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      expect(document.body.dataset['nativeTurnFrozen']).toBe('true');
      expect(f.navigate).not.toHaveBeenCalled();
      settles[0]!({});
      await vi.waitFor(() => expect(f.navigate).toHaveBeenCalledExactlyOnceWith(false));
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      expect(f.events).not.toContain('finish');
      release();
      await turn;
      expect(f.events.at(-1)).toBe('finish');
      expect(preview).not.toHaveBeenCalled();
      expect(settleCapture(f)).toBeUndefined();
    } finally {
      f.controller.dispose();
    }
  });

  it.each(['rollback', 'cancel', 'dispose'])('skips deferred navigation on %s', async (reason) => {
    const f = deferredFixture();
    const settles = holdSettles(f);
    try {
      await f.controller.beginDrag(true, false);
      const turn = f.controller.endDrag(reason !== 'rollback');
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      if (reason === 'dispose') f.controller.dispose();
      settles[0]!({ cancelled: reason === 'cancel' });
      await turn;
      expect(f.navigate).not.toHaveBeenCalled();
      expect(f.renderer.getPageTurnKey?.()).toBe('1');
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      expect(f.events).toContain(reason === 'dispose' ? 'dispose' : 'finish');
    } finally {
      f.controller.dispose();
    }
  });

  it('holds the cover between queued deferred turns and navigates once after each settle', async () => {
    const f = deferredFixture();
    try {
      const { second, settles } = await burst(f);
      const finishes = () => f.call.mock.calls.filter(([args]) => args.op === 'finish');
      expect(finishes()[0]?.[0].keepCover).toBe(true);
      expect(f.events.slice(f.events.indexOf('finish'))).not.toContain('cover');
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      // The held sheet covers the live page without a hide/show repaint.
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      settles[1]!({});
      expect(await second).toBe(true);
      expect(f.navigate.mock.calls).toEqual([[true], [true]]);
      expect(f.renderer.getPageTurnKey?.()).toBe('3');
      expect(finishes()).toHaveLength(2);
      expect(finishes()[1]?.[0].keepCover).toBeUndefined();
      expect(settleCapture(f)).toBeUndefined();
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
    } finally {
      f.controller.dispose();
    }
  });

  it('navigates both queued GL turns during their settles without capturing ahead', async () => {
    const f = fixture(2, undefined, false);
    try {
      const { second, settles } = await burst(f);
      expect(f.navigate).toHaveBeenCalledTimes(2);
      expect(settleCapture(f)).toBeUndefined();
      settles[1]!({});
      expect(await second).toBe(true);
      expect(f.navigate).toHaveBeenCalledTimes(2);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    false,
    true,
  ])('navigates under the GL cover without preview (cancelled=%s)', async (cancelled) => {
    const f = fixture(2, undefined, false);
    try {
      const settles = holdSettles(f);
      await f.controller.beginDrag(true, false);
      const preview = vi.spyOn(f.renderer, 'previewPage');
      const turn = f.controller.endDrag(true);
      await vi.waitFor(() => expect(settles).toHaveLength(1));
      expect(f.navigate).toHaveBeenCalledExactlyOnceWith(true);
      expect(f.events.indexOf('animate')).toBeLessThan(f.events.indexOf('navigate'));
      expect(document.body.dataset['nativeTurnFrozen']).toBeUndefined();
      expect(preview).not.toHaveBeenCalled();
      expect(settleCapture(f)).toBeUndefined();
      settles[0]!({ cancelled });
      await turn;
      expect(f.navigate.mock.calls).toEqual(cancelled ? [[true], [false]] : [[true]]);
      expect(f.renderer.getPageTurnKey?.()).toBe(cancelled ? '1' : '2');
      expect(f.events.lastIndexOf('navigate')).toBeLessThan(f.events.indexOf('finish'));
    } finally {
      f.controller.dispose();
    }
  });

  it('does not park the view on another page during a settle under Read Aloud or Auto Scroll', async () => {
    const f = fixture();
    f.blockPreview();
    try {
      const { second, settles } = await burst(f);
      expect(f.navigate).toHaveBeenCalledTimes(2);
      expect(f.renderer.getPageTurnKey?.()).toBe('3');
      expect(settleCapture(f)).toBeUndefined();
      settles[1]!({});
      expect(await second).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('keeps the page a disposed reader navigated to under its settling sheet', async () => {
    const f = fixture();
    try {
      const { second, settles } = await burst(f);
      await vi.waitFor(() => expect(f.navigate).toHaveBeenCalledTimes(2));
      f.controller.dispose();
      settles[1]!({ cancelled: true });
      await second;
      expect(f.navigate).toHaveBeenCalledTimes(2);
    } finally {
      f.controller.dispose();
    }
  });

  it('fails a burst turn whose navigation under the settling sheet fails, without navigating again', async () => {
    const f = fixture();
    const base = f.navigate.getMockImplementation()!;
    f.navigate.mockImplementation(async (forward) => {
      if (f.navigate.mock.calls.length === 2) throw new Error('navigation failed');
      return base(forward);
    });
    try {
      const { second, settles } = await burst(f);
      await vi.waitFor(() => expect(f.navigate).toHaveBeenCalledTimes(2));
      settles[1]!({});
      await expect(second).rejects.toThrow('navigation failed');
      expect(f.navigate).toHaveBeenCalledTimes(2);
    } finally {
      f.controller.dispose();
    }
  });
});
