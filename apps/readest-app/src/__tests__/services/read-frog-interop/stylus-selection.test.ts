// @vitest-environment jsdom
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  handleClick,
  handleMousedown,
  handleMouseup,
} from '@/app/reader/utils/iframeEventHandlers';
import {
  installReadingGestures,
  allowsLookup,
  getRecentPointerKind,
} from '@/app/reader/utils/stylusSelection';
import { resolveTapLookupAtPoint } from '@/app/reader/utils/tapLookup';
import { useLearningUiStore as ui } from '@/store/learningUiStore';
import { eventDispatcher } from '@/utils/event';
let off: () => void;
const onPress = vi.fn();
function pointer(type: string, kind: string, x = 400, y = 100, id = 1) {
  const ev = new MouseEvent('pointer' + type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
  });
  Object.assign(ev, { pointerType: kind, pointerId: id });
  return document.querySelector('p')!.dispatchEvent(ev);
}
function send(name: string) {
  const ev = new Event(name, { bubbles: true, cancelable: true });
  if (name.startsWith('touch')) {
    const point = { identifier: 1, clientX: 400, clientY: 100, screenX: 400, screenY: 100 };
    Object.assign(ev, { touches: name === 'touchend' ? [] : [point], changedTouches: [point] });
  }
  return document.querySelector('p')!.dispatchEvent(ev);
}
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<p>take off today</p><button>Translate</button>';
  document.getSelection()?.removeAllRanges();
  vi.clearAllMocks();
  ui.setState(ui.getInitialState());
  document.caretRangeFromPoint = (x) => {
    const range = document.createRange();
    range.setStart(document.querySelector('p')!.firstChild!, x > 420 ? 8 : 0);
    range.collapse(true);
    return range;
  };
  Range.prototype.getClientRects = () =>
    [{ left: 390, right: 420, top: 95, bottom: 110 }] as unknown as DOMRectList;
  off = installReadingGestures(document, onPress);
});
afterEach(() => {
  off();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function chapterPage(scroll: number, x: number) {
  const pane = document.createElement('div');
  const frame = document.createElement('iframe');
  pane.attachShadow({ mode: 'open' }).append(frame);
  pane.getBoundingClientRect = () => new DOMRect(140, 40, 1120, 700);
  frame.getBoundingClientRect = () => new DOMRect(140 - scroll, 40, 6720, 700);
  vi.stubGlobal('frameElement', frame);
  vi.stubGlobal('innerWidth', 6720);
  document.querySelector('p')!.textContent = 'lurched';
  document.caretRangeFromPoint = vi.fn(() => {
    const range = document.createRange();
    range.setStart(document.querySelector('p')!.firstChild!, 2);
    return range;
  });
  Range.prototype.getClientRects = () => [new DOMRect(x - 5, 95, 50, 20)] as unknown as DOMRectList;
}

const chapterTaps = [
  { scroll: 0, x: 290, center: true },
  { scroll: 2240, x: 2350, center: false },
  { scroll: 5600, x: 5890, center: true },
];

it.each(chapterTaps)('uses visible margins for lookup at chapter x=$x', ({ scroll, x, center }) => {
  chapterPage(scroll, x);
  const hit = resolveTapLookupAtPoint(document, x, 100, window.innerWidth);
  expect(hit?.word).toBe(center ? 'lurched' : undefined);
  if (center) expect(document.caretRangeFromPoint).toHaveBeenCalledWith(x, 100);
  else expect(document.caretRangeFromPoint).not.toHaveBeenCalled();
});

it.each([
  ['finger by default', 'touch', 'touch', {}, false],
  ['finger after opt-in', 'touch', 'touch', { tapToLookup: true }, true],
  ['pen by default', 'pen', 'pen', {}, false],
  ['pen after opt-in', 'pen', 'pen', { tapToLookup: true }, true],
  ['WebView pen compatibility click', 'pen', '', {}, false],
  ['WebView pen after opt-in', 'pen', '', { tapToLookup: true }, true],
] as const)('routes a tap for %s', (_, kind, pointerType, prefs, shouldLookup) => {
  ui.setState({ ...ui.getInitialState(), ...prefs });
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const target = document.querySelector('p')!;
  target.textContent = 'take';
  pointer('down', kind);
  pointer('up', kind);
  const point = { clientX: 400, clientY: 100, bubbles: true };
  handleMousedown('book-1', new MouseEvent('mousedown', point));
  handleMouseup('book-1', new MouseEvent('mouseup', point));
  target.addEventListener('click', (event) =>
    handleClick('book-1', { current: true }, false, event),
  );
  target.dispatchEvent(
    Object.assign(new MouseEvent('click', point), {
      pointerType,
      sourceCapabilities: { firesTouchEvents: true },
    }),
  );
  expect(getRecentPointerKind(document)).toBe('touch');
  expect(dispatch.mock.calls.filter(([type]) => type === 'wordlens-dictionary')).toHaveLength(
    shouldLookup ? 1 : 0,
  );
  expect(post.mock.calls.some(([message]) => message.type === 'iframe-single-click')).toBe(
    !shouldLookup,
  );
});

it.each(['touch', 'pen'])('standard %s lets tap, swipe and native holds through', (kind) => {
  expect(pointer('down', kind)).toBe(true);
  expect(pointer('up', kind)).toBe(true);
  expect(allowsLookup(document, kind)).toBe(true);
  pointer('down', kind);
  expect(pointer('move', kind, 480)).toBe(true);
  pointer('up', kind, 480);
  expect(allowsLookup(document, kind)).toBe(false);
  expect(document.getSelection()?.isCollapsed).toBe(true);
  pointer('down', kind);
  document.getSelection()?.selectAllChildren(document.querySelector('p')!);
  expect(pointer('up', kind)).toBe(true);
  expect(document.getSelection()?.toString()).toContain('take off');
  expect(document.documentElement.hasAttribute('data-rd-touch-noselect')).toBe(false);
});
it.each([
  'touch',
  'pen',
])('a %s swipe passes to the pager and suppresses only its compatibility click', (kind) => {
  expect(pointer('down', kind)).toBe(true);
  expect(send('touchstart')).toBe(true);
  pointer('move', kind, 460);
  expect(send('touchmove')).toBe(true);
  pointer('up', kind, 460);
  expect(send('touchend')).toBe(true);
  expect(send('click')).toBe(false);
  pointer('down', kind);
  pointer('up', kind);
  expect(send('click')).toBe(true);
  expect(document.getSelection()?.isCollapsed).toBe(true);
});

it.each([
  'touch',
  'pen',
])('leaves %s long presses and handle drags to the common selector', (kind) => {
  pointer('down', kind);
  vi.advanceTimersByTime(600);
  expect(send('selectstart')).toBe(true);
  expect(document.getSelection()?.isCollapsed).toBe(true);
  document.getSelection()?.selectAllChildren(document.querySelector('p')!);
  pointer('move', kind, 480);
  pointer('up', kind, 480);
  expect(document.getSelection()?.toString()).toBe('take off today');
  expect(allowsLookup(document, kind)).toBe(false);
});

it('clears cancelled presses on blur and replaces listeners on chapter reload', () => {
  const replaced = vi.fn();
  off = installReadingGestures(document, replaced);
  pointer('down', 'pen');
  pointer('cancel', 'pen');
  expect(allowsLookup(document)).toBe(false);
  window.dispatchEvent(new Event('blur'));
  expect(getRecentPointerKind(document)).toBe('');
  expect(allowsLookup(document)).toBe(true);
  expect(replaced).toHaveBeenCalledOnce();
  expect(onPress).not.toHaveBeenCalled();
});
