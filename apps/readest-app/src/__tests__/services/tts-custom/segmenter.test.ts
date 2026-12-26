import { it, expect } from 'vitest';
import { segmentText } from '@/services/tts/providers/segmenter';
it('preserves abbreviations, decimals, closing quotes and UTF-16 offsets', () => {
  const first = '“Dr. Smith, Mr. Lee in the U.S. paid 3.14, e.g. today!”';
  const text = first + ' ' + '😀字'.repeat(240) + '。';
  const parts = segmentText(text);
  expect(parts[0]?.text).toBe(first);
  expect(parts.map((p) => p.text).join('')).toBe(text);
  for (const p of parts) {
    expect(text.slice(p.start, p.end)).toBe(p.text);
    expect(p.text.length).toBeLessThanOrEqual(220);
    expect(p.text.endsWith('\ud83d')).toBe(false);
  }
});
it('starts with a short clause and leaves short prose intact', () => {
  expect(segmentText('Hello, world!')).toHaveLength(1);
  const first = 'First clause —';
  expect(segmentText(first + ' another word'.repeat(25))[0]?.end).toBe(first.length);
});
