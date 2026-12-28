// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ColumnReturnAnchor } from 'foliate-js/paginator.js';

// A spread starts halfway through the text that fits on the portrait page.
function section() {
  const doc = document.implementation.createHTMLDocument();
  const text = doc.body.appendChild(doc.createTextNode('0123456789'.repeat(12)));
  return (start: number, end: number) => {
    const range = doc.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    return range;
  };
}

describe('column changes during a reading session', () => {
  function leaveSpread() {
    const saved = new ColumnReturnAnchor();
    const page = section();
    const spread = page(30, 80);
    expect(saved.change(spread, 7, 2, 1)).toBe(spread);
    return { saved, page };
  }

  it('returns to the original spread after turning away and back in portrait', () => {
    const { saved, page } = leaveSpread();
    const portrait = page(15, 55);
    saved.markPage(portrait);
    const back = saved.change(portrait, 7, 1, 2);
    expect(back.startContainer).toBe(portrait.startContainer);
    expect(back.startOffset).toBe(30);
  });

  it('uses the page chosen before Android briefly lays out one wide column', () => {
    const saved = new ColumnReturnAnchor();
    // The tablet's table of contents starts at an element and ends in a
    // different link's text node. A reflow can measure a third, temporary range.
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<p><a>First</a></p><p><a>Second</a></p><p><a>Third</a></p>';
    const [first, second, third] = Array.from(doc.querySelectorAll('p'));
    const spread = doc.createRange();
    spread.setStart(second!, 0);
    spread.setEnd(third!.firstChild!.firstChild!, 4);
    saved.change(spread, 7, 2, 1);
    const portrait = spread.cloneRange();
    portrait.setStart(first!, 0);
    saved.markPage(portrait);
    const back = saved.change(portrait, 7, 1, 2);
    expect(back.startContainer).toBe(second);
    expect(back.startOffset).toBe(0);
  });

  it('finds that point again if the chapter was unloaded and remounted', () => {
    const { saved } = leaveSpread();
    const portrait = section()(15, 55);
    saved.markPage(portrait);
    const back = saved.change(portrait, 7, 1, 2);
    expect(back.startContainer).toBe(portrait.startContainer);
    expect(back.startOffset).toBe(30);
  });

  it.each([
    [0, 30, 7, 2],
    [31, 60, 7, 2],
    [15, 55, 8, 2],
    [15, 55, 7, 3],
  ])('keeps the current page %i–%i of section %i when returning to %i columns', (lo, hi, index, count) => {
    const { saved, page } = leaveSpread();
    const current = page(lo, hi);
    saved.markPage(current);
    expect(saved.change(current, index, 1, count)).toBe(current);
  });

  it('respects an explicit jump inside the same portrait page', () => {
    const { saved, page } = leaveSpread();
    const portrait = page(15, 55);
    saved.markPage(portrait);
    const jump = portrait.cloneRange();
    expect(saved.change(jump, 7, 1, 2)).toBe(jump);
  });

  it('does not reinterpret a numeric location or an image-only page as text', () => {
    const { saved, page } = leaveSpread();
    expect(saved.change(0.5, 7, 1, 2)).toBe(0.5);
    const empty = page(0, 0);
    expect(saved.change(empty, 7, 2, 1)).toBe(empty);
  });
});
