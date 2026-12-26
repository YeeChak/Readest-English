import { useEffect, useState, useMemo } from 'react';

export function startVisibleInterval(refresh: () => void, delay: number, immediate = false) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const doc = typeof document === 'undefined' ? undefined : document;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const start = (refreshNow: boolean) => {
    if (doc?.visibilityState === 'hidden') return stop();
    if (timer !== undefined) return;
    if (refreshNow) refresh();
    timer = setInterval(refresh, delay);
  };
  const onVisibilityChange = () => start(true);
  doc?.addEventListener('visibilitychange', onVisibilityChange);
  start(immediate);
  return () => {
    stop();
    doc?.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

const MINUTE = 60_000;
const currentMinute = () => Math.floor(Date.now() / MINUTE);

export function useCurrentTime(enabled: boolean, use24Hour = true, intervalMs = MINUTE) {
  const [minute, setMinute] = useState(currentMinute);

  useEffect(() => {
    if (!enabled) return;

    if (intervalMs !== MINUTE)
      return startVisibleInterval(() => setMinute(currentMinute()), intervalMs, true);
    // Align each tick to the displayed minute, including after sleep or a delayed callback.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      setMinute(Math.floor(now / MINUTE));
      timer = setTimeout(schedule, MINUTE - (now % MINUTE));
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [enabled, intervalMs]);

  return useMemo(() => {
    if (!enabled) return '';

    return new Date(minute * MINUTE).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: !use24Hour,
    });
  }, [minute, enabled, use24Hour]);
}
