// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  clearTapLookupHighlight,
  hasTapLookupHighlight,
  highlightTapLookupRange,
} from '@/app/reader/utils/tapLookupHighlight';

function frame() {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const doc = iframe.contentDocument!;
  doc.body.innerHTML = '<p>take off today</p>';
  const range = doc.createRange();
  range.setStart(doc.body.firstChild!.firstChild!, 0);
  range.setEnd(range.startContainer, 8);
  return { iframe, doc, range };
}

afterEach(() => {
  clearTapLookupHighlight();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('uses the iframe registry and constructor, clones the phrase and replaces it on a second tap', () => {
  const { doc, range, iframe } = frame();
  class FrameHighlight {
    constructor(readonly range: Range) {}
  }
  const registry = new Map<string, FrameHighlight>();
  vi.stubGlobal('Highlight', vi.fn());
  Object.defineProperties(doc.defaultView!, {
    CSS: { value: { highlights: registry } },
    Highlight: { value: FrameHighlight },
  });
  expect(highlightTapLookupRange(range, 'a')).toBe(true);
  const first = registry.get('rd-tap-lookup');
  expect(first).toBeInstanceOf(FrameHighlight);
  range.setStart(range.startContainer, 9);
  range.setEnd(range.startContainer, 14);
  expect(first?.range.toString()).toBe('take off');
  expect(highlightTapLookupRange(range, 'a')).toBe(true);
  expect(registry.get('rd-tap-lookup')?.range.toString()).toBe('today');
  expect(doc.head.querySelectorAll('style[data-rd-tap-highlight]')).toHaveLength(1);
  expect(doc.body.innerHTML).toBe('<p>take off today</p>');
  expect(doc.getSelection()?.isCollapsed).toBe(true);
  expect(hasTapLookupHighlight('a')).toBe(true);
  iframe.remove();
  clearTapLookupHighlight('a');
  expect(registry.size).toBe(0);
  expect(hasTapLookupHighlight()).toBe(false);
});

it('places fallback boxes over each line, accounts for scrolling and isolates books', () => {
  const { doc, range } = frame();
  const other = frame();
  const overlay = '[data-rd-tap-highlight-overlay]';
  const rects = () => [new DOMRect(15, 12, 45, 17), new DOMRect(3, 31, 25, 17)];
  for (const r of [range, other.range])
    Object.defineProperty(r, 'getClientRects', { value: rects });
  doc.documentElement.scrollLeft = 5;
  doc.documentElement.scrollTop = 8;
  const text = range.startContainer;
  expect(highlightTapLookupRange(range, 'a')).toBe(true);
  const boxes = doc.querySelectorAll<HTMLElement>(overlay);
  expect(boxes).toHaveLength(2);
  expect(boxes[0]!.style.left).toBe('20px');
  expect(boxes[0]!.style.top).toBe('20px');
  expect(boxes[0]!.parentElement?.style.pointerEvents).toBe('none');
  expect(doc.body.firstChild?.firstChild).toBe(text);
  highlightTapLookupRange(other.range, 'b');
  clearTapLookupHighlight('b');
  expect(other.doc.querySelector(overlay)).toBeNull();
  expect(hasTapLookupHighlight('a')).toBe(true);
  highlightTapLookupRange(range, 'c');
  expect(hasTapLookupHighlight('a')).toBe(false);
  expect(doc.querySelectorAll(overlay)).toHaveLength(2);
  highlightTapLookupRange(other.range, 'c');
  expect(doc.querySelector(overlay)).toBeNull();
  other.range.collapse(true);
  expect(highlightTapLookupRange(other.range, 'c')).toBe(false);
  expect(other.doc.querySelector(overlay)).toBeNull();
  expect(hasTapLookupHighlight()).toBe(false);
});

it('skips ranges outside the document and empty lookups', () => {
  const detached = document.createRange();
  detached.selectNodeContents(document.createTextNode('text'));
  expect(highlightTapLookupRange(detached)).toBe(false);
  expect(highlightTapLookupRange(null)).toBe(false);
  expect(hasTapLookupHighlight()).toBe(false);
});
