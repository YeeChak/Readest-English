// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import {
  saveTTSBreakpoint,
  flushTTSBreakpoint,
  clearTTSBreakpoint,
} from '@/services/tts/breakpointStore';
it.each(['pagehide', 'beforeunload'])('flushes pending speech positions on %s', (type) => {
  const bookHash = 'unload';
  saveTTSBreakpoint({
    bookHash,
    sectionIndex: 0,
    cfi: 'last',
    textSnippet: 'text',
    voiceId: 'v',
    rate: 1,
  });
  window.dispatchEvent(new Event(type));
  expect(localStorage.getItem('readest:tts:breakpoint:' + bookHash)).toContain('"last"');
  clearTTSBreakpoint(bookHash);
});
it('coalesces writes, flushes on pause, survives reload and clears by book', async () => {
  vi.useFakeTimers();
  try {
    localStorage.clear();
    const b = {
      bookHash: 'a',
      sectionIndex: 0,
      cfi: 'cfi1',
      textSnippet: 'text',
      voiceId: 'v',
      rate: 1,
    };
    saveTTSBreakpoint(b);
    saveTTSBreakpoint({ ...b, cfi: 'cfi2' });
    saveTTSBreakpoint({ ...b, bookHash: 'b' });
    expect(localStorage.length).toBe(0);
    flushTTSBreakpoint('a');
    expect(localStorage.length).toBe(1);
    vi.advanceTimersByTime(2000);
    vi.resetModules();
    const { getTTSBreakpoint } = await import('@/services/tts/breakpointStore');
    expect(getTTSBreakpoint('a')?.cfi).toBe('cfi2');
    clearTTSBreakpoint('a');
    expect(getTTSBreakpoint('a')).toBeNull();
    expect(getTTSBreakpoint('b')).toMatchObject({ ...b, bookHash: 'b' });
  } finally {
    vi.useRealTimers();
  }
});
