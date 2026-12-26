import { getMasteryLevel } from '@/services/vocabulary/mastery';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { useLearningUiStore, type MasteryMode } from '@/store/learningUiStore';
import { useReaderStore } from '@/store/readerStore';
import { getVocabularyEdits, useVocabularyStore } from '@/store/vocabularyStore';
import type { FoliateView } from '@/types/view';

export function clearMasteryHighlights(doc: Document) {
  doc.querySelector('style[data-rd-mastery]')?.remove();
  const parents = new Set<Node>();
  for (const span of doc.querySelectorAll('span[data-rd-mastery]')) {
    if (span.parentNode) parents.add(span.parentNode);
    span.replaceWith(...Array.from(span.childNodes));
  }
  for (const parent of parents) parent.normalize();
}

function visibleLevel(entry: VocabularyEntry | undefined, mode: MasteryMode) {
  if (!entry || entry.deletedAt || !/^(en|und)(-|$)/i.test(entry.lang)) return;
  const level = getMasteryLevel(entry);
  if (level === 'new' || (level === 'mastered' && mode !== 'underline-and-dim')) return;
  return level;
}

function collectWords(entries: VocabularyEntry[], mode: MasteryMode) {
  const words = new Map<string, string>();
  if (mode === 'off') return words;
  for (const entry of entries) {
    const level = visibleLevel(entry, mode);
    if (level) words.set(entry.key, level);
  }
  return words;
}

export function applyMasteryHighlights(
  doc: Document,
  entries: VocabularyEntry[],
  mode: MasteryMode,
) {
  paintWords(doc, collectWords(entries, mode));
}

const tokenPattern = /\b[a-z]+(?:['’\-‑][a-z]+)*\b/gi;
const excluded = 'ruby,a,script,style,textarea,button,svg,math,[contenteditable]';

function containsChangedWord(doc: Document, changed: Set<string>) {
  if (!doc.body) return false;
  // Check individual text nodes, just as painting does. Joining the text of
  // adjacent paragraphs can merge their last and first words.
  const walker = doc.createTreeWalker(doc.body, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const match of (node.nodeValue ?? '').matchAll(tokenPattern)) {
      if (changed.has(match[0].toLowerCase()) && !node.parentElement?.closest(excluded))
        return true;
    }
  }
  return false;
}

function paintWords(doc: Document, words: Map<string, string>) {
  clearMasteryHighlights(doc);
  if (!words.size || !doc.body) return;
  const style = doc.createElement('style');
  style.dataset['rdMastery'] = '';
  style.textContent =
    'span[data-rd-mastery="learning"]{text-decoration:underline dotted #d99644b0;text-underline-offset:.18em}span[data-rd-mastery="familiar"]{text-decoration:underline solid #609acc88 1px;text-underline-offset:.18em}span[data-rd-mastery="mastered"]{opacity:.78}';
  doc.head.append(style);
  const walker = doc.createTreeWalker(doc.body, 4);
  let current = walker.nextNode();
  while (current) {
    const node = current;
    current = walker.nextNode();
    if (node.parentElement?.closest(excluded + ',[data-rd-mastery]')) continue;
    const text = node.nodeValue ?? '';
    let start = 0;
    const fragment = doc.createDocumentFragment();
    for (const match of text.matchAll(tokenPattern)) {
      const level = words.get(match[0].toLowerCase());
      if (!level) continue;
      const span = doc.createElement('span');
      span.dataset['rdMastery'] = level;
      span.textContent = match[0];
      fragment.append(text.slice(start, match.index), span);
      start = match.index + match[0].length;
    }
    if (start) {
      fragment.append(text.slice(start));
      node.parentNode?.replaceChild(fragment, node);
    }
  }
}

// Keep only open views alive. A detached section owns all its own marks.
export function bindMasteryHighlights() {
  const views = new Set<FoliateView>();
  let words: Map<string, string> | undefined;
  const readWords = () =>
    collectWords(
      Object.values(useVocabularyStore.getState().entries),
      useLearningUiStore.getState().masteryUnderlineMode,
    );
  const paint = (doc: Document) => paintWords(doc, (words ??= readWords()));
  const load = (event: Event) => {
    const doc = (event as CustomEvent<{ doc?: Document }>).detail?.doc;
    if (doc) paint(doc);
  };
  function sync(refresh = false) {
    if (refresh) words = undefined;
    const active = new Set(
      useLearningUiStore.getState().masteryUnderlineMode === 'off'
        ? []
        : useReaderStore.getState().getViews().filter(Boolean),
    );
    for (const view of views) {
      if (active.has(view)) continue;
      view.removeEventListener('load', load);
      for (const { doc } of view.renderer?.getContents?.() ?? [])
        if (doc) clearMasteryHighlights(doc);
      views.delete(view);
    }
    if (!active.size) words = undefined;
    for (const view of active) {
      if (!refresh && views.has(view)) continue;
      views.add(view);
      view.addEventListener('load', load);
      for (const { doc } of view.renderer?.getContents?.() ?? []) if (doc) paint(doc);
    }
  }
  useReaderStore.subscribe((s, p) => {
    if (s.viewStates !== p.viewStates) sync();
  });
  useLearningUiStore.subscribe((s, p) => {
    if (s.masteryUnderlineMode !== p.masteryUnderlineMode) sync(true);
  });
  useVocabularyStore.subscribe((s, p) => {
    if (!views.size || !words || s.entries === p.entries) return;
    // Lookups, review logs and sync metadata usually change no visible mark.
    const mode = useLearningUiStore.getState().masteryUnderlineMode;
    const edits = getVocabularyEdits(p.entries, s.entries);
    if (
      edits?.every(({ id }) => {
        const a = p.entries[id],
          b = s.entries[id];
        const level = visibleLevel(a, mode);
        return level === visibleLevel(b, mode) && (!level || a?.key === b?.key);
      })
    )
      return;

    // Reconcile imports and changed levels in deck order: en and und may
    // share a key, so deleting the last match can reveal an earlier one.
    const next = readWords();
    const changed = new Set<string>();
    for (const [key, level] of words) if (next.get(key) !== level) changed.add(key);
    for (const key of next.keys()) if (!words.has(key)) changed.add(key);
    words = next;
    if (!changed.size) return;
    for (const view of views) {
      for (const { doc } of view.renderer?.getContents?.() ?? []) {
        if (doc && containsChangedWord(doc, changed)) paintWords(doc, next);
      }
    }
  });
  sync();
}
