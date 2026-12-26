import { getMasteryLevel } from '@/services/vocabulary/mastery';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { useLearningUiStore, type MasteryMode } from '@/store/learningUiStore';
import { useReaderStore } from '@/store/readerStore';
import { getVocabularyEdits, useVocabularyStore } from '@/store/vocabularyStore';
import type { FoliateView } from '@/types/view';

export function clearMasteryHighlights(doc: Document) {
  paintWords(doc, new Map());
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

// One pending structural update per live chapter. The handle replacement in
// useTextSelector briefly clears the range for two animation frames.
const deferred = new WeakMap<Document, Map<string, string>>();
function deferPaint(doc: Document, words: Map<string, string>) {
  const waiting = deferred.has(doc);
  deferred.set(doc, words);
  if (waiting) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resume = () => {
    clearTimeout(timer);
    if (doc.getSelection()?.isCollapsed === false) return;
    timer = setTimeout(() => {
      if (doc.getSelection()?.isCollapsed === false) return;
      doc.removeEventListener('selectionchange', resume);
      const latest = deferred.get(doc)!;
      deferred.delete(doc);
      paintWords(doc, latest);
    }, 100);
  };
  doc.addEventListener('selectionchange', resume);
}

function paintWords(doc: Document, words: Map<string, string>, addMissing = true) {
  const style = doc.querySelector('style[data-rd-mastery]');
  if (!words.size) style?.remove();
  const stale: HTMLElement[] = [];
  for (const span of doc.querySelectorAll<HTMLElement>('span[data-rd-mastery]')) {
    const level = words.get(span.textContent.toLowerCase()) ?? '';
    if (level !== span.dataset['rdMastery']) span.dataset['rdMastery'] = level;
    if (!level) stale.push(span);
  }
  // Attribute changes keep both native selections and cloned ranges intact.
  // Wrapping, unwrapping or normalizing text nodes can invalidate either.
  const structural = stale.length > 0 || (addMissing && words.size > 0);
  if (deferred.has(doc) || (structural && doc.getSelection()?.isCollapsed === false)) {
    deferPaint(doc, words);
    return;
  }
  const parents = new Set<Node>();
  for (const span of stale) {
    if (span.parentNode) parents.add(span.parentNode);
    span.replaceWith(...Array.from(span.childNodes));
  }
  for (const parent of parents) parent.normalize();
  if (!words.size || !doc.body || !addMissing) return;
  if (!style) {
    const sheet = doc.createElement('style');
    sheet.dataset['rdMastery'] = '';
    sheet.textContent =
      'span[data-rd-mastery="learning"]{text-decoration:underline dotted #d99644b0;text-underline-offset:.18em}span[data-rd-mastery="familiar"]{text-decoration:underline solid #609acc88 1px;text-underline-offset:.18em}span[data-rd-mastery="mastered"]{opacity:.78}';
    doc.head.append(sheet);
  }
  const walker = doc.createTreeWalker(doc.body, 4);
  let current = walker.nextNode();
  while (current) {
    const node = current;
    current = walker.nextNode();
    if (node.parentElement?.closest(excluded + ',[data-rd-mastery]')) continue;
    const text = node.nodeValue ?? '';
    let start = 0;
    let fragment: DocumentFragment | undefined;
    for (const match of text.matchAll(tokenPattern)) {
      const level = words.get(match[0].toLowerCase());
      if (!level) continue;
      fragment ??= doc.createDocumentFragment();
      const span = doc.createElement('span');
      span.dataset['rdMastery'] = level;
      span.textContent = match[0];
      fragment.append(text.slice(start, match.index), span);
      start = match.index + match[0].length;
    }
    if (fragment) {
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
    let changed = words.size !== next.size;
    let added = false;
    for (const [key, level] of next) {
      if (!words.has(key)) {
        changed = true;
        added = true;
        break;
      }
      if (words.get(key) !== level) changed = true;
    }
    words = next;
    if (!changed) return;
    for (const view of views) {
      for (const { doc } of view.renderer?.getContents?.() ?? []) {
        if (doc) paintWords(doc, next, added);
      }
    }
  });
  sync();
}
