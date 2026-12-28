// Modal dialogs: open through the `open` attribute, ARIA, or daisyUI's class.
const READER_MODALS = [
  'dialog[open]',
  'dialog.modal-open',
  '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])',
  '[role="dialog"].modal-open',
  '[role="alertdialog"]:not([aria-hidden="true"])',
];
const READER_MODAL_SELECTOR = READER_MODALS.join(',');

export const hasReaderModal = () =>
  typeof document !== 'undefined' && document.querySelector(READER_MODAL_SELECTOR) !== null;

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

export const hasReaderOverlay = () =>
  typeof document !== 'undefined' && document.querySelector(READER_OVERLAY_SELECTOR) !== null;

// The reader cell's own popups (the selection toolbar and the lookups opened
// from it) sit under a captured page turn's overlay, which covers them with
// the page it turns (#8921).
const TURN_BLOCKING_SELECTOR = READER_OVERLAYS.map(
  (selector) => `${selector}:not(.popup-container)`,
).join(',');

export const hasTurnBlockingOverlay = () =>
  typeof document !== 'undefined' && document.querySelector(TURN_BLOCKING_SELECTOR) !== null;

// Paragraph Mode is modal over the page, but it is a way of reading, not
// reader controls: the volume keys step through its paragraphs (#7227). A menu
// or dialog opened over it still counts.
const READER_CONTROLS_SELECTOR = READER_OVERLAYS.map(
  (selector) => `${selector}:not([data-reading-surface])`,
).join(',');

export const hasReaderControlsOverlay = () =>
  typeof document !== 'undefined' && document.querySelector(READER_CONTROLS_SELECTOR) !== null;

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
      // Page numbers, clocks and progress labels frequently replace children.
      // Skip the document-wide scans for all panes when no overlay can change.
      const relevant = records.some(
        (record) =>
          record.type === 'attributes' ||
          mayContainOverlay(record.addedNodes) ||
          mayContainOverlay(record.removedNodes),
      );
      if (relevant) for (const notify of listeners) notify();
    });
    observer.observe(document.body, {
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
    }
  };
};
