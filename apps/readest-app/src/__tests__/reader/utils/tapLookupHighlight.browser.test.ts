import { expect, test } from 'vitest';
import {
  highlightTapLookupRange,
  clearTapLookupHighlight,
} from '@/app/reader/utils/tapLookupHighlight';
import { glossWordRange } from '@/app/reader/utils/wordlensRuby';

test('marks only the ruby base in the book frame without changing text layout or selection', () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = doc.defaultView!;
  doc.body.innerHTML = '<p>They <ruby class="wl-gloss">take off<rt>depart</rt></ruby> today.</p>';
  const ruby = doc.querySelector('ruby')!;
  const range = glossWordRange(ruby)!;
  const before = range.getBoundingClientRect().toJSON();
  try {
    expect(highlightTapLookupRange(range, 'book')).toBe(true);
    const highlight = win.CSS.highlights.get('rd-tap-lookup');
    expect(highlight).toBeInstanceOf(win.Highlight);
    expect(highlight?.values().next().value?.toString()).toBe('take off');
    expect(win.getComputedStyle(ruby, '::highlight(rd-tap-lookup)').backgroundColor).toBe(
      'rgba(59, 130, 246, 0.28)',
    );
    expect(range.getBoundingClientRect().toJSON()).toEqual(before);
    expect(doc.getSelection()?.isCollapsed).toBe(true);
    clearTapLookupHighlight('book');
    expect(win.CSS.highlights.has('rd-tap-lookup')).toBe(false);
  } finally {
    clearTapLookupHighlight('book');
    frame.remove();
  }
});
