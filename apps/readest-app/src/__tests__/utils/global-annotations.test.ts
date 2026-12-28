// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import {
  expandGlobalAnnotation,
  expandAfterOverlayAttached,
  expandAllRenderedSections,
  removeGlobalAnnotationOverlays,
} from '@/app/reader/utils/globalAnnotations';
import { removeBookNoteOverlays } from '@/app/reader/utils/annotatorUtil';
import { BookNote } from '@/types/book';
import { FoliateView, NOTE_PREFIX } from '@/types/view';

/**
 * Regression coverage for issue #4575: highlighting recurring character names
 * (global annotations) made page turning very laggy. The `progress` effect
 * re-fans-out every global annotation across every rendered section on EVERY
 * page turn. Because the overlays are already drawn, re-walking the DOM and
 * re-computing `view.getCFI()` for every occurrence is pure wasted work — the
 * dominant per-page-turn cost on books with frequent highlighted words.
 *
 * `expandGlobalAnnotation` must therefore be idempotent: expanding the same
 * note into the same (already-expanded) section a second time must do no work.
 */

const note = (overrides: Partial<BookNote>): BookNote => ({
  id: 'note-1',
  type: 'annotation',
  cfi: 'home-cfi',
  note: '',
  text: 'foo',
  style: 'highlight',
  color: 'yellow',
  global: true,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

/** A jsdom section document where `text` recurs `count` times. */
const makeDoc = (needle: string, count: number): Document => {
  const doc = document.implementation.createHTMLDocument('section');
  const body = Array.from({ length: count }, () => `${needle} `).join('gap ');
  doc.body.innerHTML = `<p>${body}</p>`;
  return doc;
};

type FakeView = FoliateView & { getCfiCalls: number };

/**
 * Minimal stand-in for the foliate view. `getCFI` returns a unique value per
 * call (so it never collides with the note's home anchor) and counts how many
 * times it ran — our proxy for the expensive per-occurrence work a page turn
 * would repeat.
 */
const makeView = (docs: Document[]): FakeView => {
  const overlayer = { add: vi.fn(), remove: vi.fn() };
  const view = {
    getCfiCalls: 0,
    renderer: {
      getContents: () => docs.map((doc, index) => ({ index, doc, overlayer })),
    },
    getCFI(_index: number, _range: Range) {
      this.getCfiCalls += 1;
      return `cfi-${this.getCfiCalls}`;
    },
    dispatchEvent: () => true,
  };
  return view as unknown as FakeView;
};

describe('expandGlobalAnnotation idempotency (issue #4575)', () => {
  it('reads rendered sections once per page for all global marks, including warm turns', () => {
    const view = makeView(Array.from({ length: 3 }, () => makeDoc('foo', 1)));
    const contents = vi.spyOn(view.renderer, 'getContents');
    const globals = Array.from({ length: 100 }, (_, i) => note({ id: 'g' + i }));
    for (const turn of [1, 2]) {
      expandAllRenderedSections(view, globals);
      expect(view.getCfiCalls).toBe(300);
      expect(contents).toHaveBeenCalledTimes(turn);
    }
  });
  it('expands every occurrence on first call for a section', () => {
    const doc = makeDoc('foo', 3);
    const view = makeView([doc]);
    const added = expandGlobalAnnotation(view, note({}), doc, 0);
    expect(added).toHaveLength(3);
    expect(view.getCfiCalls).toBe(3);
  });

  it('keeps separate overlays for chunks sharing a spine and redraws only replaced layers', () => {
    const first = makeDoc('foo', 1);
    const second = makeDoc('foo', 2);
    const a = { add: vi.fn(), remove: vi.fn() };
    const b = { add: vi.fn(), remove: vi.fn() };
    const replacement = { add: vi.fn(), remove: vi.fn() };
    const sections = [
      { index: 5, doc: first, overlayer: a },
      { index: 5, doc: second, overlayer: b },
    ];
    const view = makeView([]);
    view.renderer.getContents = () => sections;
    view.dispatchEvent = (event: Event) => {
      (event as CustomEvent).detail.draw(vi.fn());
      return true;
    };
    const global = note({});
    expandAllRenderedSections(view, [global]);
    expect(a.add).toHaveBeenCalledOnce();
    expect(b.add).toHaveBeenCalledTimes(2);
    sections[1]!.overlayer = replacement;
    expandAllRenderedSections(view, [global]);
    expect(a.add).toHaveBeenCalledOnce();
    expect(replacement.add).toHaveBeenCalledTimes(2);
    sections.shift();
    expect(expandGlobalAnnotation(view, note({ id: 'late' }), first, 5)).toEqual([]);
    expect(replacement.add).toHaveBeenCalledTimes(2);
    global.deletedAt = 2;
    sections[0]!.doc = makeDoc('foo', 3);
    expandAllRenderedSections(view, [global]);
    expect(replacement.add).toHaveBeenCalledTimes(2);
    expandAllRenderedSections(view, note({}));
    expect(replacement.add).toHaveBeenCalledTimes(5);
  });

  it('draws late adjacent chunks after attachment without waiting for another page turn', async () => {
    const view = makeView([]);
    const doc = makeDoc('foo', 2);
    const section = { index: 2, doc, overlayer: { add: vi.fn(), remove: vi.fn() } };
    const chunks: (typeof section)[] = [];
    const contents = vi.fn(() => chunks);
    view.renderer.getContents = contents as unknown as typeof view.renderer.getContents;
    const getNotes = () => [note({})];
    expandAfterOverlayAttached(view, getNotes);
    chunks.push(section);
    expandAfterOverlayAttached(view, getNotes);
    chunks.push({ ...section, doc: makeDoc('foo', 1) });
    expect(contents).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(contents).toHaveBeenCalledTimes(1);
    expect(view.getCfiCalls).toBe(3);
    expandAfterOverlayAttached(view, getNotes);
    section.overlayer = { add: vi.fn(), remove: vi.fn() };
    await Promise.resolve();
    expect(view.getCfiCalls).toBe(5);
  });

  it('ignores an overlay when the book closed before attachment', async () => {
    const view = makeView([makeDoc('foo', 1)]);
    expandAfterOverlayAttached(view, () => undefined);
    await Promise.resolve();
    expect(view.getCfiCalls).toBe(0);
  });

  it('does not memoize a chunk until its overlayer is attached', () => {
    const view = makeView([]);
    const doc = makeDoc('foo', 2);
    const section: { index: number; doc: Document; overlayer?: unknown } = { index: 0, doc };
    view.renderer.getContents = () => [section];
    expandAllRenderedSections(view, [note({})]);
    expect(view.getCfiCalls).toBe(0);
    section.overlayer = { add: vi.fn(), remove: vi.fn() };
    expandAllRenderedSections(view, [note({})]);
    expect(view.getCfiCalls).toBe(2);
  });

  it('does NO work when re-expanding the same note into the same section', () => {
    const doc = makeDoc('foo', 3);
    const view = makeView([doc]);
    const n = note({ id: 'same-note' });
    expandGlobalAnnotation(view, n, doc, 0);
    expect(view.getCfiCalls).toBe(3);

    // Second pass simulates the next page turn — overlays already exist.
    const added2 = expandGlobalAnnotation(view, n, doc, 0);
    expect(added2).toEqual([]);
    expect(view.getCfiCalls).toBe(3); // unchanged: no re-walk, no re-getCFI
  });

  it('re-expands when the note content changes (edit/recolor bumps updatedAt)', () => {
    const doc = makeDoc('foo', 2);
    const view = makeView([doc]);
    const n = note({ id: 'edited-note', updatedAt: 10 });
    expandGlobalAnnotation(view, n, doc, 0);
    expect(view.getCfiCalls).toBe(2);
    const added = expandGlobalAnnotation(view, { ...n, updatedAt: 11 }, doc, 0);
    expect(added).toHaveLength(2);
    expect(view.getCfiCalls).toBe(4);
  });

  it('re-expands after overlays are removed (toggle global off then on)', () => {
    const doc = makeDoc('foo', 2);
    const view = makeView([doc]);
    const n = note({ id: 'retoggle-note' });
    expandGlobalAnnotation(view, n, doc, 0);
    expect(view.getCfiCalls).toBe(2);

    // Toggle off: overlays torn down and the memo cleared.
    removeGlobalAnnotationOverlays(view, n);

    // Toggle back on with identical content — must re-fan-out, not short-circuit.
    const added = expandGlobalAnnotation(view, n, doc, 0);
    expect(added).toHaveLength(2);
    expect(view.getCfiCalls).toBe(4);
  });

  it('re-expands into a freshly rendered section (different doc)', () => {
    const docA = makeDoc('foo', 2);
    const docB = makeDoc('foo', 2);
    const view = makeView([docA, docB]);
    const n = note({ id: 'multi-section' });
    expandGlobalAnnotation(view, n, docA, 0);
    const addedB = expandGlobalAnnotation(view, n, docB, 1);
    expect(addedB).toHaveLength(2);
    expect(view.getCfiCalls).toBe(4); // 2 per distinct section
  });
});

/**
 * Issue #6186: a note on a global annotation (e.g. a character name) must be
 * reachable from every occurrence, so each fan-out copy carries the note
 * bubble too, not only the home anchor.
 */
describe('global annotation copies (issue #6186)', () => {
  const makeDrawingView = (docs: Document[]) => {
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const drawn: string[] = [];
    let calls = 0;
    const view = {
      renderer: {
        getContents: () => docs.map((doc, index) => ({ index, doc, overlayer })),
      },
      getCFI: () => `cfi-${++calls}`,
      addAnnotation: vi.fn(),
      dispatchEvent: (event: CustomEvent) => {
        drawn.push(event.detail.annotation.value);
        return true;
      },
    };
    return { view: view as unknown as FoliateView, overlayer, drawn };
  };
  const bubbles = (values: string[]) => values.filter((v) => v.startsWith(NOTE_PREFIX));

  it('draws one copy per occurrence and no note bubble for a global note', () => {
    const doc = makeDoc('Thorin', 3);
    const { view, drawn } = makeDrawingView([doc]);
    const added = expandGlobalAnnotation(
      view,
      note({ id: 'with-note', text: 'Thorin', note: 'Dwarf king' }),
      doc,
      0,
    );
    expect(added).toHaveLength(3);
    expect(bubbles(drawn)).toHaveLength(0);
  });

  it('removes the copies', () => {
    const doc = makeDoc('Thorin', 2);
    const { view, overlayer } = makeDrawingView([doc]);
    const n = note({ id: 'remove-note', text: 'Thorin', note: 'Dwarf king' });
    const added = expandGlobalAnnotation(view, n, doc, 0);
    removeGlobalAnnotationOverlays(view, n);
    const removed = overlayer.remove.mock.calls.map(([value]) => value);
    expect(removed).toEqual(added);
  });

  it('clears every copy past 256 matches even when the first match is the home anchor', () => {
    const doc = makeDoc('Thorin', 300);
    const { view, overlayer } = makeDrawingView([doc]);
    const n = note({ text: 'Thorin', cfi: 'cfi-1' });
    const added = expandGlobalAnnotation(view, n, doc, 0);
    expect(added).toHaveLength(299);
    removeGlobalAnnotationOverlays(view, n);
    const removed = new Set(overlayer.remove.mock.calls.map(([value]) => value));
    expect(added.filter((key) => !removed.has(key))).toHaveLength(0);
  });

  it('removes the copies when a global note is deleted', () => {
    const doc = makeDoc('Thorin', 2);
    const { view, overlayer } = makeDrawingView([doc]);
    const n = note({ id: 'delete-note', text: 'Thorin', note: 'Dwarf king' });
    const added = expandGlobalAnnotation(view, n, doc, 0);

    removeBookNoteOverlays(view, n);
    const removed = overlayer.remove.mock.calls.map(([value]) => value);
    for (const value of added) expect(removed).toContain(value);
  });
});
