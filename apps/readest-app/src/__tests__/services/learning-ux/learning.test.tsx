import { it, expect, vi, afterEach } from 'vitest';
import { act, render, fireEvent, screen, cleanup } from '@testing-library/react';
import { resolveTapLookupAtPoint } from '@/app/reader/utils/tapLookup';
import {
  applyMasteryHighlights,
  clearMasteryHighlights,
} from '@/app/reader/utils/masteryHighlights';
import { FsrsReviewSession } from '@/components/vocabulary/FsrsReviewSession';
import { BookVocabAnalytics } from '@/components/vocabulary/BookVocabAnalytics';
import { useVocabularyStore as vocab } from '@/store/vocabularyStore';
import { useLearningUiStore as prefs } from '@/store/learningUiStore';
import { previewRatings, createEmptyFsrsCard } from '@/services/vocabulary/fsrs';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({}) }));
vi.mock('@/services/tts/wordPronouncer', () => ({
  pronounceWord: vi.fn(),
  cancelWordPronounce: vi.fn(),
}));
vi.mock('@/store/readerStore', () => ({ useReaderStore: {} }));
const complete = vi.hoisted(() => vi.fn());
vi.mock('@/services/ai/unified', () => ({
  getUnifiedAIService: () => ({ router: { complete } }),
}));

afterEach(() => {
  complete.mockReset();
  cleanup();
  vocab.setState({ entries: {} });
  prefs.setState(prefs.getInitialState());
});
function lookup(text: string, offset: number, x = 500, altKey = false, y = 12) {
  const doc = document.implementation.createHTMLDocument();
  const node = doc.createTextNode(text);
  doc.body.append(node);
  const range = doc.createRange();
  range.setStart(node, offset);
  doc.caretRangeFromPoint = () => range;
  const create = doc.createRange.bind(doc);
  doc.createRange = () =>
    Object.assign(create(), {
      getBoundingClientRect: () => new DOMRect(x - 3, 0, 28, 20),
      getClientRects: () => [],
    });
  return resolveTapLookupAtPoint(doc, x, y, 1000, { altKey, autoDetectPhrases: true });
}
it('reserves edges, supports Alt and rejects blank space, numbers and punctuation', () => {
  for (const x of [10, 990]) expect(lookup('read', 1, x)).toBeNull();
  expect(lookup("don't", 2, 10, true)?.word).toBe("don't");
  expect(lookup('well-read', 4)?.word).toBe('well-read');
  expect(lookup('read', 2, 500, false, 65)).toBeNull();
  expect(lookup('234', 1)).toBeNull();
  expect(lookup('... ', 1)).toBeNull();
  expect(lookup('   ', 1)).toBeNull();
});
it.each([
  ['We make up for lost time.', 4, 'make up for'],
  ['She picked the book up.', 6, 'pick up'],
])('detects %s', (text, offset, phrase) => {
  const hit = lookup(text, offset);
  expect(hit?.sentence).toBe(text);
  expect(hit?.detectedPhrases.map((p) => p.canonical)).toContain(phrase);
});
it('marks text once, skips protected nodes and restores a single text node', () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML =
    '<p>one two three</p><a>one</a><ruby>two</ruby><script>three</script><style>one</style>';
  const original = doc.body.innerHTML;
  const levels = ['learning', 'familiar', 'mastered'] as const;
  const entries = ['one', 'two', 'three'].map((word, i) => {
    const id = vocab.getState().ensureEntry(word, 'en');
    vocab.getState().setMasteryLevel(id, levels[i]!);
    return vocab.getState().entries[id]!;
  });
  applyMasteryHighlights(doc, entries, 'underline');
  expect(doc.querySelectorAll('span')).toHaveLength(2);
  applyMasteryHighlights(doc, entries, 'underline-and-dim');
  expect(Array.from(doc.querySelectorAll('span'), (s) => s.dataset['rdMastery'])).toEqual(levels);
  clearMasteryHighlights(doc);
  expect(doc.body.innerHTML).toBe(original);
  expect(doc.querySelector('p')?.childNodes).toHaveLength(1);
  expect(doc.querySelector('[data-rd-mastery]')).toBeNull();
});
it('defaults to hold selection and preserves a finger tap opt-in and daily goal', async () => {
  expect(prefs.getInitialState()).toMatchObject({
    tapToLookup: false,
    tapZoneMarginPct: 18,
  });
  prefs.setState({ tapToLookup: true, dailyReviewGoal: 30 });
  await prefs.persist.rehydrate();
  expect(prefs.getState().tapToLookup).toBe(true);
  expect(JSON.parse(localStorage.getItem('readest-learning-ui')!).state).toMatchObject({
    tapToLookup: true,
    dailyReviewGoal: 30,
  });
});

it.each([
  2, 3, 4, 5,
])('unifies v%i reading gestures without changing existing tap or desktop settings', async (version) => {
  const key = 'readest-learning-ui';
  const state = {
    tapToLookup: true,
    stylusSelectionMode: 'pen-select-finger-read',
    penTapToLookup: true,
    penDirectDragSelect: true,
    desktopLookupMode: 'single-click',
    dailyReviewGoal: 32,
  };
  localStorage.setItem(key, JSON.stringify({ version, state }));
  await prefs.persist.rehydrate();
  const migrated = {
    tapToLookup: version >= 4,
    desktopLookupMode: 'single-click',
    dailyReviewGoal: 32,
  };
  expect(prefs.getState()).toMatchObject(migrated);
  const saved = JSON.parse(localStorage.getItem(key)!);
  expect(saved).toMatchObject({ version: 6, state: migrated });
  expect(saved.state).not.toHaveProperty('stylusSelectionMode');
  expect(saved.state).not.toHaveProperty('penTapToLookup');
  expect(saved.state).not.toHaveProperty('penDirectDragSelect');
});
it('reveals, previews and rates each due card once using Space and 1–4', () => {
  for (const word of ['alpha', 'bravo', 'charlie', 'delta'])
    vocab.getState().ensureEntry(word, 'en');
  const queue = vocab.getState().getDueForReview();
  expect(queue).toHaveLength(4);
  render(<FsrsReviewSession />);
  queue.forEach((entry, i) => {
    expect(screen.getByText(entry.word)).toBeTruthy();
    fireEvent.keyDown(window, { key: ' ' });
    const rating = ([1, 2, 3, 4] as const)[i]!;
    const next = previewRatings(entry.fsrs ?? createEmptyFsrsCard())[rating];
    expect(screen.getAllByText(next.label).length).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: String(rating) });
    const after = vocab.getState().entries[entry.id]!;
    expect(after.reviewLogs?.[0]?.rating).toBe(rating);
    expect(after.fsrs!.due).toBeGreaterThan(Date.now());
  });
  expect(screen.getByText('Session complete')).toBeTruthy();
  expect(screen.getByText(/4 reviewed/)).toBeTruthy();
});
it('cancels a stale correction when editing and saves only feedback for the resubmitted answer', async () => {
  const id = vocab.getState().ensureEntry('alpha', 'en');
  const old = Promise.withResolvers<{ result: string }>();
  complete.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ result: 'feedback B' });
  render(<FsrsReviewSession />);
  const answer = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(answer, { target: { value: 'A' } });
  fireEvent.click(screen.getByText(/AI Coach/));
  expect(answer.disabled).toBe(false);
  fireEvent.change(answer, { target: { value: 'B' } });
  expect(complete.mock.calls[0]![0].signal.aborted).toBe(true);
  fireEvent.click(screen.getByText(/AI Coach/));
  await screen.findByText('feedback B');
  await act(async () => old.resolve({ result: 'feedback A' }));
  expect(screen.queryByText('feedback A')).toBeNull();
  fireEvent.keyDown(window, { key: ' ' });
  fireEvent.keyDown(window, { key: '3' });
  expect(vocab.getState().entries[id]!.reviewHistory?.[0]).toMatchObject({
    answer: 'B',
    feedback: 'feedback B',
  });
});
it('ignores a pending correction after moving to the next card', async () => {
  vocab.getState().ensureEntry('alpha', 'en');
  vocab.getState().ensureEntry('beta', 'en');
  const [first, next] = vocab.getState().getDueForReview();
  const old = Promise.withResolvers<{ result: string }>();
  complete.mockReturnValueOnce(old.promise);
  render(<FsrsReviewSession />);
  fireEvent.click(screen.getByText(/AI Coach/));
  fireEvent.keyDown(window, { key: ' ' });
  fireEvent.keyDown(window, { key: '3' });
  expect(screen.getByText(next!.word)).toBeTruthy();
  expect(complete.mock.calls[0]![0].signal.aborted).toBe(true);
  await act(async () => old.resolve({ result: 'late correction' }));
  expect(screen.queryByText('late correction')).toBeNull();
  expect(vocab.getState().entries[first!.id]!.reviewHistory?.[0]?.feedback).toBe('');
});
it('renders learning stats and analyzes passage coverage', () => {
  const id = vocab.getState().ensureEntry('read', 'en');
  vocab.getState().setMasteryLevel(id, 'mastered');
  render(<BookVocabAnalytics />);
  expect(screen.getByText('0 / 20')).toBeTruthy();
  expect(screen.getByText('mastered 1')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('English passage'), { target: { value: 'Read read' } });
  fireEvent.click(screen.getByText('Analyze'));
  expect(screen.getByText(/100.0% coverage/)).toBeTruthy();
});
