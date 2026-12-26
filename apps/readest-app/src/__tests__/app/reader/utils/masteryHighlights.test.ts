import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { bindMasteryHighlights } from '@/app/reader/utils/masteryHighlights';
import { useLearningUiStore as prefs } from '@/store/learningUiStore';
import { useVocabularyStore as vocab } from '@/store/vocabularyStore';

const pages: Document[] = [];
const view = Object.assign(new EventTarget(), {
  renderer: { getContents: () => pages.map((doc) => ({ doc })) },
});
vi.mock('@/store/readerStore', () => ({
  useReaderStore: { getState: () => ({ getViews: () => [view] }), subscribe: vi.fn() },
}));

function page(html: string) {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = html;
  pages.push(doc);
  return doc;
}

const mark = (doc: Document) => doc.querySelector<HTMLElement>('span[data-rd-mastery]');
beforeAll(() => bindMasteryHighlights());
afterEach(() => {
  vi.restoreAllMocks();
  prefs.setState({ masteryUnderlineMode: 'off' });
  pages.length = 0;
  vocab.setState({ entries: {} });
});

it('leaves live marks and the vocabulary index alone on lookups and metadata edits', () => {
  const doc = page('<p>Learn this word.</p>');
  vocab.getState().importWords([{ word: 'learn', lang: 'en', state: 'learning' }]);
  prefs.setState({ masteryUnderlineMode: 'underline' });
  const original = mark(doc);
  expect(original?.textContent).toBe('Learn');
  const scan = vi.spyOn(doc, 'createTreeWalker');
  const list = vi.spyOn(Object, 'values');
  vocab.getState().recordLookup({ word: 'word', lang: 'en' });
  vocab.getState().recordLookup({ word: 'learn', lang: 'en' });
  vocab.getState().importWords([{ word: 'learn', lang: 'fr', state: 'learning' }]);
  expect(list).not.toHaveBeenCalledWith(vocab.getState().entries);
  expect(scan).not.toHaveBeenCalled();
  expect(mark(doc)).toBe(original);
});

it('updates levels in place and defers structural edits until selection ends', () => {
  vi.useFakeTimers();
  const frame = document.createElement('iframe');
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<p>this</p><p>different again</p>';
    pages.push(doc);
    vocab.getState().importWords([
      { word: 'this', lang: 'en', state: 'learning' },
      { word: 'different', lang: 'en', state: 'learning' },
    ]);
    prefs.setState({ masteryUnderlineMode: 'underline' });
    const original = mark(doc)!.firstChild!;
    const range = doc.createRange();
    range.selectNodeContents(original);
    const copy = range.cloneRange();
    const selection = doc.getSelection()!;
    selection.addRange(range);
    const scan = vi.spyOn(doc, 'createTreeWalker');
    vocab.getState().setMasteryLevel('en:different', 'familiar');
    expect(doc.querySelector('[data-rd-mastery=familiar]')?.textContent).toBe('different');
    expect(scan).not.toHaveBeenCalledWith(doc.body, NodeFilter.SHOW_TEXT);
    vocab.getState().remove('en:this');
    vocab.getState().importWords([{ word: 'again', lang: 'en', state: 'learning' }]);
    expect(original.isConnected).toBe(true);
    expect(copy.toString()).toBe('this');
    expect(selection.toString()).toBe('this');
    selection.removeAllRanges();
    doc.dispatchEvent(new Event('selectionchange'));
    // Blink replaces handles with a transient empty selection.
    selection.addRange(copy);
    vi.advanceTimersByTime(150);
    expect(selection.toString()).toBe('this');
    selection.removeAllRanges();
    doc.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(150);
    expect(Array.from(doc.querySelectorAll('span'), (s) => s.textContent)).toEqual([
      'different',
      'again',
    ]);
  } finally {
    frame.remove();
    vi.useRealTimers();
  }
});

it('retains the last visible language variant and restores the preceding one after deletion', () => {
  const doc = page('<p>Read</p><p>again.</p>');
  const other = page('<p>Reader again.</p><a>Read</a>');
  vocab.getState().importWords([
    { word: 'read', lang: 'en', state: 'learning' },
    { word: 'again', lang: 'en', state: 'learning' },
    { word: 'read', lang: 'und', state: 'learning' },
  ]);
  prefs.setState({ masteryUnderlineMode: 'underline' });
  const stable = mark(other);
  expect(stable?.textContent).toBe('again');
  const first = mark(doc);
  vocab.getState().setMasteryLevel('en:read', 'familiar');
  expect(mark(doc)).toBe(first);
  vocab.getState().remove('und:read');
  expect(mark(doc)?.dataset['rdMastery']).toBe('familiar');
  expect(mark(other)).toBe(stable);
  vocab.getState().setMasteryLevel('en:read', 'mastered');
  expect(mark(doc)?.textContent).toBe('again');
  prefs.setState({ masteryUnderlineMode: 'underline-and-dim' });
  expect(mark(doc)?.dataset['rdMastery']).toBe('mastered');
  prefs.setState({ masteryUnderlineMode: 'off' });
  expect(mark(doc)).toBeNull();
  expect(mark(other)).toBeNull();
});

it('reconciles full replacements and uses the latest index for newly loaded sections', () => {
  const doc = page('<p>One two.</p>');
  prefs.setState({ masteryUnderlineMode: 'underline' });
  vocab.getState().importWords([{ word: 'one', lang: 'en', state: 'learning' }]);
  const original = mark(doc);
  const entries = vocab.getState().entries;
  vocab.getState().replaceStudyEntries({ ...entries });
  expect(mark(doc)).toBe(original);
  const two = { ...entries['en:one']!, id: 'en:two', word: 'two', key: 'two' };
  vocab.getState().replaceStudyEntries({ [two.id]: two });
  expect(mark(doc)?.textContent).toBe('two');
  const next = page('<p>Two more.</p>');
  view.dispatchEvent(new CustomEvent('load', { detail: { doc: next } }));
  expect(mark(next)?.textContent).toBe('Two');
  vocab.getState().replaceStudyEntries({});
  expect(mark(next)).toBeNull();
});
