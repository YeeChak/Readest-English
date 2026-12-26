import { afterEach, test, vi, expect } from 'vitest';
import { render, renderHook, cleanup, act } from '@testing-library/react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useCurrentTime } from '@/app/reader/hooks/useCurrentTime';
import {
  BooknoteTimeLabel,
  BooknoteTimeProvider,
} from '@/app/reader/components/sidebar/BooknoteTime';

dayjs.extend(relativeTime);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('minute clock wakes only at a minute boundary and refreshes when enabled again', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 10, 12, 59, 900));
  const clock = renderHook((enabled: boolean) => useCurrentTime(enabled), { initialProps: true });
  const before = clock.result.current;
  act(() => vi.advanceTimersByTime(100));
  expect(clock.result.current).not.toBe(before);
  const after = clock.result.current;
  clock.rerender(false);
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(120000));
  clock.rerender(true);
  expect(clock.result.current).not.toBe(after);
});

test('reader clock and note labels stop while hidden, catch up on return and resume once', () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const change = (state: DocumentVisibilityState) =>
    act(() => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    });
  const start = Date.now();
  const clock = renderHook(() => useCurrentTime(true, true, 60000));
  const note = render(
    <BooknoteTimeProvider>
      <BooknoteTimeLabel createdAt={start} />
    </BooknoteTimeProvider>,
  );
  const snapshot = () => [clock.result.current, note.container.textContent];
  const initial = snapshot();
  change('hidden');
  act(() => vi.advanceTimersByTime(300000));
  expect(snapshot()).toEqual(initial);
  expect(vi.getTimerCount()).toBe(0);
  change('visible');
  const resumed = snapshot();
  expect(resumed[0]).not.toBe(initial[0]);
  expect(resumed[1]).toBe(dayjs(start).fromNow());
  change('visible');
  expect(vi.getTimerCount()).toBe(2);
  act(() => vi.advanceTimersByTime(60000));
  expect(snapshot()[0]).not.toBe(resumed[0]);
  expect(snapshot()[1]).not.toBe(resumed[1]);
  cleanup();
  change('hidden');
  change('visible');
  expect(vi.getTimerCount()).toBe(0);
});
