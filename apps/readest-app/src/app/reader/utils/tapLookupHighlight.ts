const name = 'rd-tap-lookup';
const active = new Map<string | undefined, { doc: Document; remove: () => void }>();
const clearListeners = new Set<(bookKey?: string) => void>();

export function onTapLookupCleared(listener: (bookKey?: string) => void) {
  clearListeners.add(listener);
  return () => clearListeners.delete(listener);
}

export function clearTapLookupHighlight(bookKey?: string): void {
  for (const [key, mark] of active) {
    if (bookKey !== undefined && key !== bookKey) continue;
    active.delete(key);
    mark.remove();
    for (const listener of clearListeners) listener(key);
  }
}

export function hasTapLookupHighlight(bookKey?: string): boolean {
  return bookKey === undefined ? active.size > 0 : active.has(bookKey);
}

function drawOverlay(doc: Document, range: Range) {
  const root = doc.documentElement;
  const scroll = doc.scrollingElement ?? root;
  const layer = doc.createElement('div');
  layer.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none;z-index:2147483640';
  layer.setAttribute('aria-hidden', 'true');
  for (const rect of Array.from(range.getClientRects?.() ?? [])) {
    if (!rect.width || !rect.height) continue;
    const box = doc.createElement('div');
    box.setAttribute('data-rd-tap-highlight-overlay', '');
    Object.assign(box.style, {
      position: 'absolute',
      boxSizing: 'border-box',
      pointerEvents: 'none',
      left: `${rect.left + scroll.scrollLeft}px`,
      top: `${rect.top + scroll.scrollTop}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      backgroundColor: 'rgba(59, 130, 246, 0.24)',
      borderBottom: '2px solid rgba(59, 130, 246, 0.78)',
      borderRadius: '3px',
    });
    layer.append(box);
  }
  if (!layer.childElementCount) return;
  root.append(layer);
  return () => layer.remove();
}

export function highlightTapLookupRange(
  range: Range | null | undefined,
  bookKey?: string,
): boolean {
  clearTapLookupHighlight(bookKey);
  const doc = range?.startContainer.ownerDocument;
  if (!range || range.collapsed || !range.startContainer.isConnected || !doc?.documentElement)
    return false;
  for (const [key, mark] of active) {
    if (mark.doc === doc) clearTapLookupHighlight(key);
  }

  const win = doc.defaultView;
  const registry = win?.CSS?.highlights;
  const HighlightClass = win?.Highlight ?? globalThis.Highlight;
  let remove: (() => void) | undefined;
  if (registry && HighlightClass && doc.head) {
    if (!doc.head.querySelector('style[data-rd-tap-highlight]')) {
      const style = doc.createElement('style');
      style.setAttribute('data-rd-tap-highlight', '');
      style.textContent = `::highlight(rd-tap-lookup) {
        background-color: rgba(59, 130, 246, 0.28);
        color: inherit;
        text-decoration: underline 2px rgba(59, 130, 246, 0.8);
      }`;
      doc.head.append(style);
    }
    registry.set(name, new HighlightClass(range.cloneRange()));
    remove = () => registry.delete(name);
  } else {
    remove = drawOverlay(doc, range);
  }
  if (!remove) return false;
  const onHide = () => clearTapLookupHighlight(bookKey);
  win?.addEventListener('pagehide', onHide);
  active.set(bookKey, {
    doc,
    remove: () => {
      win?.removeEventListener('pagehide', onHide);
      remove();
    },
  });
  return true;
}
