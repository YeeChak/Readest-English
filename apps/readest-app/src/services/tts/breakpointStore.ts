export interface TTSBreakpoint {
  bookHash: string;
  sectionIndex: number;
  cfi: string;
  textSnippet: string;
  voiceId: string;
  rate: number;
  updatedAt: number;
}
const key = (hash: string) => 'readest:tts:breakpoint:' + hash;
const pending = new Map<string, TTSBreakpoint>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
export function getTTSBreakpoint(hash: string): TTSBreakpoint | null {
  try {
    const b = pending.get(hash) ?? JSON.parse(localStorage.getItem(key(hash)) ?? 'null');
    return b?.bookHash === hash &&
      typeof b.cfi === 'string' &&
      b.cfi &&
      Number.isInteger(b.sectionIndex) &&
      b.sectionIndex >= 0 &&
      typeof b.voiceId === 'string' &&
      typeof b.textSnippet === 'string' &&
      Number.isFinite(b.rate) &&
      Number.isFinite(b.updatedAt)
      ? b
      : null;
  } catch {
    return null;
  }
}
export function flushTTSBreakpoint(hash: string) {
  clearTimeout(timers.get(hash));
  timers.delete(hash);
  const b = pending.get(hash);
  if (!b) return;
  try {
    localStorage.setItem(key(hash), JSON.stringify(b));
    pending.delete(hash);
  } catch {
    /* keep the in-memory copy */
  }
}
export function saveTTSBreakpoint(
  b: Omit<TTSBreakpoint, 'updatedAt'> & { updatedAt?: number },
  immediate = false,
) {
  const hash = b.bookHash;
  if (!hash || !b.cfi || b.sectionIndex < 0) return;
  pending.set(hash, { ...b, updatedAt: b.updatedAt ?? Date.now() });
  if (immediate) flushTTSBreakpoint(hash);
  else if (!timers.has(hash))
    timers.set(
      hash,
      setTimeout(() => flushTTSBreakpoint(hash), 2000),
    );
}
export function clearTTSBreakpoint(hash: string) {
  pending.delete(hash);
  flushTTSBreakpoint(hash);
  try {
    localStorage.removeItem(key(hash));
  } catch {
    /* storage disabled */
  }
}
if (typeof window !== 'undefined') {
  const flush = () => pending.forEach((_, hash) => flushTTSBreakpoint(hash));
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
}
