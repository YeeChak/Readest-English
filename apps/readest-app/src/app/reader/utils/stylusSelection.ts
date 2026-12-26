// WebView can dispatch a compatibility click without a pointer type after a
// tap, hold or swipe. Track the source in the section that received the press.
const recent = new WeakMap<Document, { kind: string; at: number; blocked: boolean }>();
const installed = new WeakMap<Document, () => void>();
const pointerKind = (kind: string) => (kind === 'pen' ? 'touch' : kind);
export function getRecentPointerKind(doc: Document) {
  const state = recent.get(doc);
  return state && Date.now() - state.at < 900 ? state.kind : '';
}
export function allowsLookup(doc: Document, kind?: string) {
  const state = recent.get(doc);
  if ((kind || getRecentPointerKind(doc)) === 'mouse') return true;
  return !state?.blocked || Date.now() - state.at >= 900;
}

export function installReadingGestures(doc: Document, onPress: () => void) {
  installed.get(doc)?.();
  const win = doc.defaultView;
  if (!win) return () => {};
  let start: PointerEvent | undefined;
  let moved = false;
  let blockClick = false;
  const isControl = (ev: Event) =>
    (ev.target as Element)?.closest?.(
      'a,button,input,textarea,select,[contenteditable],[role=button],[role=toolbar],[role=dialog]',
    );
  const point = (ev: PointerEvent) => {
    if (ev.type === 'pointerdown') {
      if (isControl(ev)) return;
      start = ev;
      moved = false;
      blockClick = false;
      recent.set(doc, { kind: pointerKind(ev.pointerType), at: Date.now(), blocked: false });
      onPress();
      return;
    }
    if (!start || start.pointerId !== ev.pointerId) return;
    moved ||= Math.hypot(ev.clientX - start.clientX, ev.clientY - start.clientY) > 8;
    const elapsed = ev.timeStamp - start.timeStamp;
    const kind = pointerKind(start.pointerType);
    if (moved && kind === 'touch' && elapsed < 450 && doc.getSelection()?.isCollapsed) {
      blockClick = true;
    }
    if (ev.type === 'pointermove') return;
    recent.set(doc, {
      kind,
      at: Date.now(),
      blocked: moved || ev.type === 'pointercancel' || elapsed > 500,
    });
    start = undefined;
  };
  const click = (ev: MouseEvent) => {
    if (!blockClick || isControl(ev)) return;
    blockClick = false;
    if (Date.now() - (recent.get(doc)?.at ?? 0) >= 850) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };
  const reset = () => {
    start = undefined;
    blockClick = false;
    recent.delete(doc);
  };
  const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
  const detach = () => {
    for (const type of types) win.removeEventListener(type, point, true);
    win.removeEventListener('click', click, true);
    win.removeEventListener('blur', reset);
    win.removeEventListener('pagehide', detach);
    installed.delete(doc);
    reset();
  };
  for (const type of types) win.addEventListener(type, point, true);
  win.addEventListener('click', click, true);
  win.addEventListener('blur', reset);
  win.addEventListener('pagehide', detach);
  installed.set(doc, detach);
  return detach;
}
