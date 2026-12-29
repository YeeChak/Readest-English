// Modal dialogs: open through the `open` attribute, ARIA, or daisyUI's class.
const READER_MODALS = [
  'dialog[open]',
  'dialog.modal-open',
  '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])',
  '[role="dialog"].modal-open',
  '[role="alertdialog"]:not([aria-hidden="true"])',
];
const READER_MODAL_SELECTOR = READER_MODALS.join(',');

export const hasReaderModal = () => hasOverlay(READER_MODAL_SELECTOR);

// Shared HTML/ARIA state covers dialogs and menus that can stay open after
// the reader toolbars hide, without subscribing to each popup's local state.
const READER_OVERLAYS = [
  ...READER_MODALS,
  '[aria-haspopup][aria-expanded="true"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  '[data-capture-blocking-overlay="true"]',
  '.fixed.inset-0 [role="alert"]:not([aria-hidden="true"])',
];
const READER_OVERLAY_SELECTOR = READER_OVERLAYS.join(',');

export const hasReaderOverlay = () => hasOverlay(READER_OVERLAY_SELECTOR);

const TRANSIENT_OVERLAY_SELECTOR = '[data-capture-invalidating-overlay="true"]';
export const hasTransientOverlay = () => hasOverlay(TRANSIENT_OVERLAY_SELECTOR);

// The reader cell's own popups (the selection toolbar and the lookups opened
// from it) sit under a captured page turn's overlay, which covers them with
// the page it turns (#8921).
const TURN_BLOCKING_SELECTOR = READER_OVERLAYS.map(
  (selector) => `${selector}:not(.popup-container)`,
).join(',');

export const hasTurnBlockingOverlay = () => hasOverlay(TURN_BLOCKING_SELECTOR);

// Paragraph Mode is modal over the page, but it is a way of reading, not
// reader controls: the volume keys step through its paragraphs (#7227). A menu
// or dialog opened over it still counts.
const READER_CONTROLS_SELECTOR = READER_OVERLAYS.map(
  (selector) => `${selector}:not([data-reading-surface])`,
).join(',');

export const hasReaderControlsOverlay = () => hasOverlay(READER_CONTROLS_SELECTOR);

// This book's Paragraph Mode overlay, unless a menu or dialog is open over it.
export const getReadingSurfaceModal = (bookKey: string) => {
  if (hasReaderControlsOverlay()) return null;
  const surfaces = document.querySelectorAll<HTMLElement>('[data-reading-surface]');
  return Array.from(surfaces).find((surface) => surface.dataset['bookKey'] === bookKey) ?? null;
};

// A detached subtree may have lost its .fixed.inset-0 ancestor. Check for
// potential overlay roots, then let subscribers evaluate the live document.
const OVERLAY_CANDIDATES =
  'dialog,[role],[aria-haspopup],[data-capture-blocking-overlay],[data-capture-invalidating-overlay]';

function mayContainOverlay(nodes: NodeList) {
  for (const node of nodes) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const element = node as Element;
    if (
      element.matches(OVERLAY_CANDIDATES) ||
      (element.childElementCount && element.querySelector(OVERLAY_CANDIDATES))
    )
      return true;
  }
  return false;
}

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

// Reuse the small set of possible overlays, never the answer. A dialog can
// open via a class change and a mounted alert can gain a fixed ancestor.
// Those don't warrant watching every class change in the reader.
const OVERLAY_ROOTS = [
  READER_OVERLAY_SELECTOR,
  TRANSIENT_OVERLAY_SELECTOR,
  'dialog',
  '[role="dialog"]',
  '[role="alert"]',
].join(',');
let roots: Element[] | null = null;
let pending: MutationObserver | null = null;

function invalidateRoots(records: MutationRecord[]) {
  // Page counters and clocks often replace children without changing a popup.
  if (
    !records.some(
      (record) =>
        record.type === 'attributes' ||
        mayContainOverlay(record.addedNodes) ||
        mayContainOverlay(record.removedNodes),
    )
  )
    return false;
  roots = null;
  return true;
}

function notifyOverlays() {
  pending = null;
  for (const notify of listeners) notify();
}

function hasOverlay(selector: string) {
  if (typeof document === 'undefined') return false;
  if (!observer) return document.querySelector(selector) !== null;
  // A touch or shortcut can arrive synchronously after a menu opens. Don't
  // delay the check or lose the normal batched notification by draining it.
  if (invalidateRoots(observer.takeRecords()) && !pending) {
    const current = observer;
    pending = current;
    queueMicrotask(() => {
      if (pending === current) notifyOverlays();
    });
  }
  roots ??= Array.from(document.querySelectorAll(OVERLAY_ROOTS));
  return roots.some((element) => element.matches(selector));
}

/** Share one document observer across every mounted reader cell. */
export const subscribeReaderOverlays = (listener: () => void) => {
  listeners.add(listener);
  if (
    !observer &&
    typeof MutationObserver !== 'undefined' &&
    typeof document !== 'undefined' &&
    document.body
  ) {
    observer = new MutationObserver((records) => {
      if (invalidateRoots(records)) notifyOverlays();
    });
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      // Modal classes are static on mounted controls. Keep routine class
      // churn out of the observer, but follow in-place ARIA changes.
      attributeFilter: [
        'open',
        'role',
        'aria-modal',
        'aria-haspopup',
        'data-reading-surface',
        'aria-expanded',
        'aria-hidden',
        'data-state',
        'data-capture-blocking-overlay',
        'data-capture-invalidating-overlay',
      ],
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
      roots = null;
      pending = null;
    }
  };
};
