import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

// A lookup popup can never stack above the platform's selection grabbers: iOS
// draws them as UIKit views over the whole web layer, outside the DOM. #5213
// rules out deselecting (the selection has to survive the lookup so its dismiss
// returns to the toolbar), so `suppressNativeSelectionHandles` takes the
// grabbers away and leaves the selection: empty the selection for one painted
// frame, then put the same range back programmatically. The engine only draws
// grabbers for a user-initiated selection, so they do not come back, and
// `handlesSuppressed` hands the job to the app's own handles.

const h = vi.hoisted(() => ({
  contents: [] as { doc: Document; index: number }[],
  view: {
    next: vi.fn(),
    prev: vi.fn(),
    deselect: vi.fn(),
    getCFI: vi.fn((index: number) => `cfi-${index}`),
    renderer: {
      containerPosition: 0,
      scrollLocked: false,
      getContents: () => h.contents,
    },
  },
  appService: { isAndroidApp: false, isMobile: true },
  osPlatform: 'ios',
  viewSettings: { scrolled: false } as {
    scrolled: boolean;
    enableAnnotationQuickActions?: boolean;
    annotationQuickAction?: string;
  },
  isFixedLayout: false,
  format: 'EPUB',
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: h.appService }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getView: () => h.view,
    getViewSettings: () => h.viewSettings,
    getProgress: () => null,
  }),
}));
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({
    getBookData: () => ({ isFixedLayout: h.isFixedLayout, book: { format: h.format } }),
  })),
}));
vi.mock('@/utils/event', () => ({
  eventDispatcher: { onSync: vi.fn(), offSync: vi.fn(), on: vi.fn(), off: vi.fn() },
}));
vi.mock('@/utils/bridge', () => ({
  setSelectionSuppressed: vi.fn(async () => {}),
}));
vi.mock('@/app/reader/hooks/useInstantAnnotation', () => ({
  useInstantAnnotation: () => ({
    isInstantAnnotationEnabled: () => false,
    handleInstantAnnotationPointerDown: vi.fn(),
    handleInstantAnnotationPointerMove: vi.fn(),
    handleInstantAnnotationPointerCancel: vi.fn(),
    handleInstantAnnotationPointerUp: vi.fn(),
    reapplyInstantAnnotation: vi.fn(),
    cancelInstantAnnotation: vi.fn(),
  }),
}));
vi.mock('@/utils/misc', async (importActual) => {
  const actual = await importActual<typeof import('@/utils/misc')>();
  return { ...actual, getOSPlatform: () => h.osPlatform };
});

import { useTextSelector } from '@/app/reader/hooks/useTextSelector';
import { useLearningUiStore } from '@/store/learningUiStore';
import * as tapLookup from '@/app/reader/utils/tapLookup';
import {
  beginLayeredTurnTouch,
  handleClick,
  handleMousedown,
  handleMouseup,
  cancelLayeredTurnTouch,
  endLayeredTurnTouch,
  isWordHoldTouch,
  setLayeredTurnTouchClaimed,
} from '@/app/reader/utils/iframeEventHandlers';
import { eventDispatcher } from '@/utils/event';
import type { TextSelection } from '@/utils/sel';

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

const setup = (
  getAnnotationText: (range: Range) => Promise<string> = async (range) => range.toString(),
) => {
  const setSelection = vi.fn();
  const dismissForNewPress = vi.fn();
  const noop = vi.fn();
  const hook = renderHook(() =>
    useTextSelector(
      'book-1',
      ZERO_INSETS,
      setSelection as never,
      noop,
      noop,
      getAnnotationText,
      noop,
      dismissForNewPress,
    ),
  );
  return { ...hook, setSelection, dismissForNewPress };
};

/** A section iframe with `text` selected, as a touch long-press would leave it. */
const makeSelectedPage = (text: string, index = 0) => {
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  const win = iframe.contentWindow as Window & typeof globalThis;
  win.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as never;
  doc.body.innerHTML = `<p><span>${text}</span></p>`;
  const span = doc.querySelector('span')!;
  const range = doc.createRange();
  range.selectNodeContents(span);
  doc.getSelection()!.addRange(range);
  return { doc, index, win };
};

const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  h.appService = { isAndroidApp: false, isMobile: true };
  h.osPlatform = 'ios';
  h.viewSettings = { scrolled: false };
  h.isFixedLayout = false;
  h.format = 'EPUB';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('suppressNativeSelectionHandles', () => {
  test('puts the same selection back and hands the handles to the app', async () => {
    const page = makeSelectedPage('a selected phrase');
    h.contents = [page];
    const { result, setSelection } = setup();

    const done = result.current.suppressNativeSelectionHandles();
    // The selection is emptied first — that is the frame that drops the
    // platform's grabbers.
    expect(page.doc.getSelection()!.rangeCount).toBe(0);

    await done;
    await flush();

    // ...and the very same range is back, so the lookup still has its text and
    // the toolbar has something to return to (#5213).
    expect(page.doc.getSelection()!.toString()).toBe('a selected phrase');

    const update = setSelection.mock.calls.at(-1)![0] as (
      prev: TextSelection | null,
    ) => TextSelection | null;
    expect(update({ text: 'a selected phrase' } as TextSelection)).toMatchObject({
      handlesSuppressed: true,
    });
  });

  test('leaves a desktop selection alone — there are no grabbers to take away', async () => {
    h.appService = { isAndroidApp: false, isMobile: false };
    const page = makeSelectedPage('a selected phrase');
    h.contents = [page];
    const { result, setSelection } = setup();

    await result.current.suppressNativeSelectionHandles();
    await flush();

    expect(page.doc.getSelection()!.toString()).toBe('a selected phrase');
    expect(setSelection).not.toHaveBeenCalled();
  });

  test('backs off when another gesture re-selects while the frame is empty', async () => {
    const page = makeSelectedPage('a selected phrase');
    h.contents = [page];
    const { result, setSelection } = setup();

    const done = result.current.suppressNativeSelectionHandles();
    // A competing gesture lands during the empty frame: the cloned range is no
    // longer what is on screen, so it must not be forced back.
    const other = page.doc.createRange();
    other.selectNodeContents(page.doc.querySelector('p')!);
    page.doc.getSelection()!.addRange(other);

    await done;
    await flush();

    expect(setSelection).not.toHaveBeenCalled();
  });

  test('does nothing when there is no live selection', async () => {
    const page = makeSelectedPage('a selected phrase');
    page.doc.getSelection()!.removeAllRanges();
    h.contents = [page];
    const { result, setSelection } = setup();

    await result.current.suppressNativeSelectionHandles();
    await flush();

    expect(setSelection).not.toHaveBeenCalled();
  });
});

describe.each(['touch', 'pen'])('Android %s word hold', (pointerType) => {
  afterEach(() => {
    cancelLayeredTurnTouch('book-1');
    vi.useRealTimers();
  });

  const start = (replacing = false) => {
    vi.useFakeTimers();
    h.appService.isAndroidApp = true;
    h.osPlatform = 'android';
    const page = makeSelectedPage('winter comes');
    h.contents = [page];
    const { doc, win } = page;
    const target = doc.querySelector('span')!;
    const highlights = new Map<string, unknown>();
    Object.defineProperty(win, 'CSS', { value: { highlights } });
    Object.defineProperty(win, 'Highlight', { value: class {} });
    const sel = doc.getSelection()!;
    if (replacing) h.view.deselect.mockImplementationOnce(() => sel.removeAllRanges());
    else sel.removeAllRanges();
    Object.defineProperty(doc, 'caretPositionFromPoint', {
      value: (x: number) => ({ offsetNode: target.firstChild, offset: x > 50 ? 12 : 2 }),
    });
    win.Range.prototype.getClientRects = () =>
      [new DOMRect(0, 0, 50, 20)] as unknown as DOMRectList;
    const { result, setSelection } = setup();
    const down = {
      target,
      button: 0,
      isPrimary: true,
      pointerType,
      clientX: 10,
      clientY: 10,
    } as unknown as PointerEvent;
    result.current.handlePointerDown(doc, 0, down);
    beginLayeredTurnTouch('book-1');
    result.current.handleTouchStart();
    return { result, setSelection, doc, sel, highlights };
  };

  test('stops measuring the iframe once the pager owns the swipe', () => {
    const { result, doc, highlights, sel } = start();
    const measure = vi.spyOn(doc.defaultView!.frameElement!, 'getBoundingClientRect');
    const move = (clientX: number) =>
      result.current.handlePointerMove(doc, 0, {
        pointerType,
        buttons: 1,
        clientX,
        clientY: 10,
      } as PointerEvent);
    move(11);
    expect(measure).toHaveBeenCalled();
    measure.mockClear();
    setLayeredTurnTouchClaimed('book-1', true);
    for (let i = 0; i < 100; i++) move(30 + i);
    expect(measure).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(highlights.size).toBe(0);
    expect(sel.isCollapsed).toBe(true);
  });

  test('previews at 420 ms without stealing a native hold and supplies handles at release', async () => {
    const { result, setSelection, highlights, sel } = start();
    vi.advanceTimersByTime(419);
    expect(highlights.size).toBe(0);
    vi.advanceTimersByTime(1);
    expect(highlights.size).toBe(1);
    expect(sel.isCollapsed).toBe(true);
    expect(setSelection).not.toHaveBeenCalled();
    const end = new TouchEvent('touchend', { cancelable: true });
    result.current.handleTouchEnd(end);
    expect(highlights.size).toBe(0);
    expect(sel.toString()).toBe('winter');
    expect(end.defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(setSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'winter',
        handlesSuppressed: true,
      }),
    );
  });

  test('holds a word through pointerup until touchend', async () => {
    const { result, doc, sel, highlights, setSelection } = start();
    vi.advanceTimersByTime(420);
    expect(highlights.size).toBe(1);
    await result.current.handlePointerUp(doc, 0, { pointerType } as PointerEvent);
    result.current.handleTouchEnd();
    await Promise.resolve();
    expect(sel.toString()).toBe('winter');
    expect(setSelection).toHaveBeenCalledOnce();
  });

  const cancelDomPointerAfterPreview = () => {
    const ctx = start();
    const { result, doc, sel, highlights } = ctx;
    const win = doc.defaultView as Window & typeof globalThis;
    win.frameElement!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    win.Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 50, 20);
    vi.advanceTimersByTime(490);
    expect(highlights.size).toBe(1);
    result.current.handlePointerCancel(doc, 0, { pointerType } as PointerEvent);
    expect(sel.isCollapsed).toBe(true);
    return ctx;
  };

  test('keeps the held word for a bridge drag when Blink stops pointer events without selecting', () => {
    const { result, doc, sel } = cancelDomPointerAfterPreview();
    result.current.handleNativeTouchMove(95, 10, doc);
    expect(sel.toString()).toBe('winter comes');
    result.current.handleTouchEnd();
  });

  test('resumes an early word if Blink clears the range in the middle of its drag', () => {
    const { result, doc, sel } = cancelDomPointerAfterPreview();
    result.current.handleNativeTouchMove(95, 10, doc);
    expect(sel.toString()).toBe('winter comes');
    sel.removeAllRanges();
    result.current.handleSelectionchange(doc, 0);
    result.current.handleNativeTouchMove(96, 10, doc);
    expect(sel.toString()).toBe('winter comes');
    result.current.handleTouchEnd();
  });

  test('a cancelled or released early drag cannot restore a collapsed range', () => {
    const { result, doc, sel } = cancelDomPointerAfterPreview();
    result.current.handleNativeTouchMove(95, 10, doc);
    expect(sel.toString()).toBe('winter comes');
    result.current.handleTouchCancel();
    sel.removeAllRanges();
    result.current.handleNativeTouchMove(96, 10, doc);
    expect(sel.isCollapsed).toBe(true);
  });

  test('lets a real native selection take over after pointer cancellation', () => {
    const { result, doc, sel } = cancelDomPointerAfterPreview();
    const text = doc.querySelector('span')!.firstChild!;
    sel.setBaseAndExtent(text, 7, text, 12);
    result.current.handleSelectionchange(doc, 0);
    result.current.handleTouchEnd();
    expect(sel.toString()).toBe('comes');
  });

  test('takes over a paragraph-start word when selectionchange trails the native release', async () => {
    const { result, doc, sel, setSelection } = cancelDomPointerAfterPreview();
    const left = makeSelectedPage('Contents', 1);
    left.doc.getSelection()!.removeAllRanges();
    h.contents.unshift(left);
    const text = doc.querySelector('span')!.firstChild!;
    sel.setBaseAndExtent(text, 0, text, 6);
    result.current.handleTouchEnd();
    const release = result.current.handlePointerUp(left.doc, 1);
    result.current.handleSelectionchange(doc, 0);
    await vi.advanceTimersByTimeAsync(30);
    await release;
    expect(sel.toString()).toBe('winter');
    expect(setSelection.mock.calls.at(-1)?.[0]).toMatchObject({
      index: 0,
      text: 'winter',
      handlesSuppressed: true,
    });
    expect(left.doc.getSelection()!.isCollapsed).toBe(true);
  });

  test.each([
    'turn',
    'cancel',
  ])('discards a preview after pointer cancellation and a real %s', (outcome) => {
    const { result, doc, sel, highlights, setSelection } = cancelDomPointerAfterPreview();
    if (outcome === 'cancel') result.current.handleTouchCancel();
    else setLayeredTurnTouchClaimed('book-1', true);
    result.current.handleNativeTouchMove(95, 10, doc);
    result.current.handleTouchEnd();
    expect(sel.isCollapsed).toBe(true);
    expect(highlights.size).toBe(0);
    expect(setSelection).not.toHaveBeenCalled();
  });

  test('a held pointer can extend the word', () => {
    const { result, doc, sel } = start();
    const win = doc.defaultView as Window & typeof globalThis;
    win.frameElement!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    win.Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 50, 20);
    vi.advanceTimersByTime(420);
    result.current.handleNativeTouchMove(95, 10, doc);
    expect(sel.toString()).toBe('winter comes');
  });

  test('a new hold can replace a previous selection without turning the page', () => {
    const { result, doc, sel, highlights } = start(true);
    const win = doc.defaultView as Window & typeof globalThis;
    win.frameElement!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    win.Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 50, 20);
    expect(sel.isCollapsed).toBe(true);
    vi.advanceTimersByTime(420);
    expect(highlights.size).toBe(1);
    expect(isWordHoldTouch('book-1')).toBe(true);
    result.current.handleNativeTouchMove(16, 10, doc);
    expect(isWordHoldTouch('book-1')).toBe(true);
    result.current.handleNativeTouchMove(95, 10, doc);
    expect(sel.toString()).toBe('winter comes');
    result.current.handleTouchEnd();
    endLayeredTurnTouch('book-1');
    beginLayeredTurnTouch('book-1');
    expect(isWordHoldTouch('book-1')).toBe(false);
  });

  test.each([
    'DOM',
    'bridge',
  ])('uses the %s release when a drag finishes between move samples', async (source) => {
    const { result, doc, sel } = start(true);
    const win = doc.defaultView as Window & typeof globalThis;
    win.frameElement!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    win.Range.prototype.getBoundingClientRect = function () {
      return this.collapsed ? new DOMRect() : new DOMRect(0, 0, 50, 20);
    };
    vi.advanceTimersByTime(420);
    if (source === 'DOM') {
      const end = new TouchEvent('touchend', { cancelable: true });
      Object.defineProperties(end, {
        currentTarget: { value: doc },
        changedTouches: { value: [{ clientX: 95, clientY: 10 }] },
      });
      result.current.handleTouchEnd(end);
    } else {
      result.current.setNativeTouchPoint(95, 10);
      result.current.handleTouchEnd();
    }
    const release = result.current.handlePointerUp(doc, 0);
    await vi.advanceTimersByTimeAsync(80);
    await release;
    expect(sel.toString()).toBe('winter comes');
  });

  test('a claimed short swipe cannot preview a word when the finger pauses', () => {
    const { result, doc, sel, highlights } = start();
    result.current.handleNativeTouchMove(16, 10, doc);
    setLayeredTurnTouchClaimed('book-1', true);
    vi.advanceTimersByTime(500);
    expect(highlights.size).toBe(0);
    result.current.handleTouchEnd();
    expect(sel.isCollapsed).toBe(true);
  });

  test('a turn claimed after the preview does not publish a selection on release', () => {
    const { result, sel, highlights, setSelection } = start();
    vi.advanceTimersByTime(420);
    expect(highlights.size).toBe(1);
    setLayeredTurnTouchClaimed('book-1', true);
    endLayeredTurnTouch('book-1');
    const end = new TouchEvent('touchend', { cancelable: true });
    result.current.handleTouchEnd(end);
    expect(highlights.size).toBe(0);
    expect(sel.isCollapsed).toBe(true);
    expect(end.defaultPrevented).toBe(false);
    expect(setSelection).not.toHaveBeenCalled();
  });

  test('a shorter tap stays available for pagination', () => {
    const { result, sel } = start();
    vi.advanceTimersByTime(350);
    const end = new TouchEvent('touchend', { cancelable: true });
    result.current.handleTouchEnd(end);
    vi.advanceTimersByTime(150);
    expect(sel.isCollapsed).toBe(true);
    expect(end.defaultPrevented).toBe(false);
  });

  test('moving before the hold cancels selection even when the finger stops', () => {
    const { result, doc, sel } = start();
    result.current.handleNativeTouchMove(35, 10, doc);
    vi.advanceTimersByTime(500);
    expect(sel.isCollapsed).toBe(true);
    const end = new TouchEvent('touchend', { cancelable: true });
    result.current.handleTouchEnd(end);
    expect(end.defaultPrevented).toBe(false);
  });
});

describe('Android paginated selection dismissal', () => {
  beforeEach(() => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
  });

  const primary = (doc: Document, pointerType = 'touch') =>
    ({ pointerType, isPrimary: true, button: 0, target: doc.body }) as unknown as PointerEvent;

  test.each([
    'touch',
    'pen',
  ])('a %s dismissal skips lookup through compatibility mouse events', async (kind) => {
    const { doc, index } = makeSelectedPage('word');
    h.contents = [{ doc, index }];
    h.view.deselect.mockImplementationOnce(() => doc.getSelection()!.removeAllRanges());
    const { result, dismissForNewPress } = setup();
    const previous = useLearningUiStore.getState().tapToLookup;
    const lookup = vi.spyOn(tapLookup, 'resolveTapLookupAtPoint').mockReturnValue(null);
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    useLearningUiStore.setState({ tapToLookup: true });
    try {
      const ev = {
        ...primary(doc, kind),
        target: doc.querySelector('span'),
        currentTarget: doc,
        clientX: 400,
        clientY: 100,
        detail: 1,
      } as unknown as PointerEvent;
      const tap = async () => {
        result.current.handlePointerDown(doc, index, ev);
        result.current.handleTouchStart();
        await result.current.handlePointerUp(doc, index, ev);
        result.current.handleTouchEnd();
        handleMousedown('book-1', ev);
        handleMouseup('book-1', ev);
        handleClick('book-1', { current: true }, false, ev);
      };
      await tap();
      expect(dismissForNewPress).toHaveBeenCalledOnce();
      expect(lookup).not.toHaveBeenCalled();
      expect(post.mock.calls.some(([message]) => message.type === 'iframe-single-click')).toBe(
        false,
      );
      await tap();
      expect(lookup).toHaveBeenCalledOnce();
    } finally {
      useLearningUiStore.setState({ tapToLookup: previous });
      lookup.mockRestore();
      post.mockRestore();
    }
  });

  test.each([
    'touch',
    'pen',
  ])('a new %s press clears the opposite page before touchstart', (kind) => {
    const left = makeSelectedPage('left', 1);
    const right = makeSelectedPage('right', 2);
    left.doc.getSelection()!.removeAllRanges();
    h.contents = [left, right];
    h.view.deselect.mockImplementationOnce(() => right.doc.getSelection()!.removeAllRanges());
    const { result, dismissForNewPress } = setup();
    result.current.handlePointerDown(left.doc, 1, primary(left.doc, kind));
    expect(right.doc.getSelection()!.isCollapsed).toBe(true);
    expect(dismissForNewPress).toHaveBeenCalledOnce();
    result.current.handleTouchStart();
    result.current.handleTouchEnd();
    const click = vi
      .mocked(eventDispatcher.onSync)
      .mock.calls.find(([type]) => type === 'iframe-single-click')![1]!;
    const tap = new CustomEvent('iframe-single-click', { detail: { bookKey: 'book-1' } });
    expect(click(tap)).toBe(true);
    expect(click(tap)).toBe(false);
  });

  test('a new press during handle replacement cancels the old selection and preview', async () => {
    const page = makeSelectedPage('old');
    const clear = vi.fn();
    h.contents = [Object.assign(page, { overlayer: { previewSelection: () => clear } })];
    const { result, dismissForNewPress, setSelection } = setup();
    const pending = result.current.suppressNativeSelectionHandles(0);
    expect(page.doc.getSelection()!.rangeCount).toBe(0);
    result.current.handlePointerDown(page.doc, 0, primary(page.doc));
    expect(dismissForNewPress).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    await pending;
    expect(page.doc.getSelection()!.rangeCount).toBe(0);
    expect(setSelection).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledOnce();
  });

  test('a control, secondary touch or handle drag leaves the range alone', () => {
    const page = makeSelectedPage('selected');
    h.contents = [page];
    const { result, dismissForNewPress } = setup();
    const down = primary(page.doc);
    const button = page.doc.createElement('button');
    result.current.handlePointerDown(page.doc, 0, { ...down, target: button } as PointerEvent);
    result.current.handlePointerDown(page.doc, 0, { ...down, isPrimary: false } as PointerEvent);
    result.current.handleSelectionHandleDrag(true);
    result.current.handlePointerDown(page.doc, 0, down);
    expect(dismissForNewPress).not.toHaveBeenCalled();
    expect(h.view.deselect).not.toHaveBeenCalled();
  });
});

describe('Android hyphenated paragraph selection (#1553)', () => {
  test('a dictionary dismissal survives focus returning to the book after touchend', () => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    const page = makeSelectedPage('telephone');
    h.contents = [page];
    const { result } = setup();
    result.current.handleShowPopup(true);
    result.current.handlePointerDown(page.doc, 0, { pointerType: 'touch' } as PointerEvent);
    result.current.handleTouchStart();
    result.current.handleTouchEnd();
    page.doc.getSelection()!.removeAllRanges();
    result.current.handleShowPopup(false);
    window.dispatchEvent(new Event('blur'));
    const click = vi
      .mocked(eventDispatcher.onSync)
      .mock.calls.find(([type]) => type === 'iframe-single-click')![1]!;
    const event = new CustomEvent('iframe-single-click', { detail: { bookKey: 'book-1' } });
    expect(click(event)).toBe(true);
    expect(click(event)).toBe(false);
  });

  test.each([
    true,
    false,
  ])('a tap clears the other frame even after lookup (toolbar active: %s)', (active) => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    const left = makeSelectedPage('Contents', 1);
    const right = makeSelectedPage('Winner of the Nobel Prize', 2);
    left.doc.getSelection()!.removeAllRanges();
    h.contents = [left, right];
    h.view.deselect.mockImplementationOnce(() => right.doc.getSelection()!.removeAllRanges());
    const { result } = setup();
    result.current.isTextSelected.current = active;
    result.current.handlePointerDown(left.doc, 1, { pointerType: 'touch' } as PointerEvent);
    result.current.handleSelectionchange(left.doc, 1);
    expect(result.current.isTextSelected.current).toBe(false);
    const click = vi
      .mocked(eventDispatcher.onSync)
      .mock.calls.find(([type]) => type === 'iframe-single-click')![1]!;
    const tap = (bookKey: string) =>
      click(new CustomEvent('iframe-single-click', { detail: { bookKey } }));
    expect(tap('book-2')).toBe(false);
    expect(right.doc.getSelection()!.rangeCount).toBe(1);
    expect(tap('book-1')).toBe(true);
    expect(right.doc.getSelection()!.rangeCount).toBe(0);
    expect(tap('book-1')).toBe(false);
  });

  const sentence = 'Now, as it turned out, this was easier than anyone had expected.';
  const startDrag = (end: DOMRect) => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    const page = makeSelectedPage(sentence + ' Some hy\u00adphenated text.');
    const { doc, win, index } = page;
    h.contents = [page];
    win.frameElement!.getBoundingClientRect = () => new DOMRect(30, 40, 600, 800);
    const node = doc.querySelector('span')!.firstChild!;
    const sel = doc.getSelection()!;
    const native = sel.getRangeAt(0);
    native.setStart(node, 0);
    native.setEnd(node, 3);
    // The full text probe sees a generated hyphen after the first line.
    win.Range.prototype.getClientRects = () =>
      [new DOMRect(0, 0, 300, 20), new DOMRect(300, 0, 6, 20), end] as unknown as DOMRectList;
    win.Range.prototype.getBoundingClientRect = function () {
      return this.collapsed ? new DOMRect(end.right, end.top, 0, end.height) : end;
    };
    const caret = doc.createRange();
    caret.setStart(node, sentence.indexOf('had') + 1);
    caret.collapse(true);
    doc.caretRangeFromPoint = vi.fn(() => caret);
    const { result, setSelection } = setup();
    result.current.handleTouchStart();
    result.current.handleSelectionchange(doc, index);
    native.setEnd(node, sentence.length);
    const release = async () => {
      result.current.handleTouchEnd();
      await result.current.handlePointerUp(doc, index);
      expect(setSelection.mock.calls.at(-1)?.[0]).toMatchObject({ handlesSuppressed: true });
    };
    return { doc, node, sel, native, result, release, setSelection };
  };

  test('keeps the native range including punctuation when the finger is near its end', async () => {
    const { doc, sel, native, result, release } = startDrag(new DOMRect(0, 80, 170, 20));
    result.current.handleNativeTouchMove(150, 130, doc);
    await release();
    expect(sel.toString()).toBe(sentence);
    expect(sel.getRangeAt(0)).toBe(native);
  });

  test('catches up at release when a mid-paragraph drag misses the last move', async () => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    const page = makeSelectedPage('print shop to pick me up. The guy is obviously poor');
    const { doc, win } = page;
    h.contents = [page];
    win.frameElement!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    win.Range.prototype.getBoundingClientRect = function () {
      return this.collapsed ? new DOMRect(240, 60, 0, 24) : new DOMRect(10, 60, 45, 24);
    };
    const node = doc.querySelector('span')!.firstChild!;
    const sel = doc.getSelection()!;
    const range = sel.getRangeAt(0);
    range.setStart(node, 6);
    range.setEnd(node, 10);
    const { result } = setup();
    result.current.handleTouchStart();
    result.current.handleSelectionchange(doc, 0);
    range.setEnd(node, 29);
    const caret = doc.createRange();
    caret.setStart(node, 40);
    caret.collapse(true);
    doc.caretRangeFromPoint = () => caret;
    result.current.setNativeTouchPoint(325, 72);
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(doc, 0);
    expect(sel.toString()).toBe('shop to pick me up. The guy is obviously');
  });

  test.each([
    new DOMRect(0, 200, 170, 20),
    new DOMRect(0, 80, 330, 20),
  ])('repairs a distant extent using the last finite release point in iframe CSS pixels (%j)', async (end) => {
    vi.stubGlobal('devicePixelRatio', 2);
    try {
      const { doc, sel, result, release } = startDrag(end);
      result.current.handleNativeTouchMove(100, 100, doc);
      result.current.setNativeTouchPoint(300, 260);
      result.current.setNativeTouchPoint(Number.NaN, 0);
      result.current.setNativeTouchPoint(0, Infinity);
      await release();
      expect(doc.caretRangeFromPoint).toHaveBeenCalledWith(120, 90);
      expect(sel.toString()).toBe(sentence.slice(0, sentence.indexOf(' expected')));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('restores a jumped base even without a finger position', async () => {
    const { native, node, sel, release } = startDrag(new DOMRect(0, 80, 170, 20));
    native.setStart(node, sentence.indexOf('anyone'));
    await release();
    expect(sel.toString()).toBe(sentence);
  });

  test.each([
    false,
    true,
  ])('a backward drag into the heading retains only the first word (overshoot: %s)', async (overshoot) => {
    const { doc, sel, native, result, release } = startDrag(
      new DOMRect(0, overshoot ? 10 : 200, 170, 20),
    );
    const heading = doc.createElement('h1');
    heading.textContent = 'About the Book';
    doc.body.prepend(heading);
    if (overshoot) native.setStart(heading.firstChild!, 10);
    const caret = doc.createRange();
    caret.setStart(heading.firstChild!, 11);
    caret.collapse(true);
    doc.caretRangeFromPoint = () => caret;
    result.current.handleNativeTouchMove(150, 60, doc);
    await release();
    expect(sel.toString()).toBe('BookNow');
  });

  test.each([
    false,
    true,
  ])('keeps both chapters in reading order (after turn: %s)', async (turned) => {
    const { doc, result, setSelection } = startDrag(new DOMRect(0, 80, 170, 20));
    const next = makeSelectedPage('Richard Feynman was', 1);
    next.doc.getSelection()!.removeAllRanges();
    h.contents.push(next);
    if (turned) {
      doc.defaultView!.frameElement!.getBoundingClientRect = () => new DOMRect(-610, 0, 600, 800);
    }
    const x = turned ? 30 : 650;
    next.win.frameElement!.getBoundingClientRect = () => new DOMRect(x, 40, 600, 800);
    const caret = next.doc.createRange();
    caret.setStart(next.doc.querySelector('span')!.firstChild!, 10);
    caret.collapse(true);
    next.doc.caretRangeFromPoint = () => caret;
    result.current.handleNativeTouchMove(x + 100, 90, next.doc);
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(next.doc, 1);
    expect(setSelection.mock.calls.at(-1)?.[0]).toMatchObject({
      text: doc.body.textContent + ' Richard Feynman',
      handlesSuppressed: true,
      segments: [{ index: 0 }, { index: 1 }],
    });

    // The new end handle must still have access to the previous chapter.
    const start = doc.querySelector('span')!.firstChild!;
    const anchor = { doc, index: 0, pos: { node: start, offset: 0 } };
    result.current.handleTouchStart();
    caret.setStart(next.doc.querySelector('span')!.firstChild!, 3);
    caret.collapse(true);
    await result.current.dragSelectionTo(anchor, { x: x + 55, y: 90 }, false);
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(next.doc, 1);
    await result.current.dragSelectionTo(anchor, { x: x + 55, y: 90 }, true);
    expect(setSelection.mock.calls.at(-1)?.[0].text).toBe(doc.body.textContent + ' Richard');
    if (!turned) {
      await result.current.dragSelectionTo(anchor, { x: 150, y: 130 }, true);
      expect(next.doc.getSelection()!.rangeCount).toBe(0);
      expect(setSelection.mock.calls.at(-1)?.[0].segments).toBeUndefined();
    }
  });

  test('extends a stuck first word on the secondary page and publishes its own handles', async () => {
    const { doc, sel, native, node, result, setSelection } = startDrag(new DOMRect(0, 80, 170, 20));
    const left = makeSelectedPage('Contents', 5);
    left.doc.getSelection()!.removeAllRanges();
    h.contents.unshift(left);
    native.setEnd(node, 3);
    result.current.handleNativeTouchMove(150, 130, left.doc);
    expect(sel.toString()).toBe(sentence.slice(0, sentence.indexOf(' expected')));
    // The last native move was throttled. The release is still within the
    // normal word-snapping tolerance but now points at the next word.
    const end = doc.createRange();
    end.setStart(node, sentence.indexOf('expected') + 2);
    end.collapse(true);
    doc.caretRangeFromPoint = vi.fn(() => end);
    result.current.setNativeTouchPoint(190, 130);
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(left.doc, left.index);
    expect(sel.toString()).toBe(sentence.slice(0, -1));
    expect(setSelection.mock.calls.at(-1)?.[0]).toMatchObject({
      index: 0,
      handlesSuppressed: true,
    });
    expect(left.doc.getSelection()!.rangeCount).toBe(0);
  });
});

describe('Android PDF endpoint handles', () => {
  test('an older asynchronous selection cannot replace the released PDF app handles', async () => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    h.format = 'PDF';
    h.isFixedLayout = true;
    const page = makeSelectedPage('a selected phrase', 3);
    const win = page.doc.defaultView as Window & typeof globalThis;
    win.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    win.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 100, 20);
    h.contents = [page];
    let finishOld!: (text: string) => void;
    const text = vi
      .fn<(range: Range) => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockImplementation(async (range) => range.toString());
    const { result, setSelection } = setup(text);
    result.current.handleTouchStart();
    result.current.handleSelectionchange(page.doc, page.index);
    result.current.handleTouchEnd();
    expect(text).toHaveBeenCalledTimes(1);
    await result.current.handlePointerUp(page.doc, page.index);
    await flush();
    expect(setSelection.mock.calls.at(-1)![0]).toMatchObject({ handlesSuppressed: true });
    finishOld('a selected phrase');
    await flush();
    expect(setSelection.mock.calls.at(-1)![0]).toMatchObject({ handlesSuppressed: true });
  });

  test.each([
    'PDF',
    'EPUB',
  ])('publishes app handles only for a paginated %s selection', async (format) => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    h.format = format;
    h.isFixedLayout = format === 'PDF';
    const page = makeSelectedPage('a selected phrase', 3);
    const win = page.doc.defaultView as Window & typeof globalThis;
    win.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    win.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 100, 20);
    h.contents = [page];
    const { result, setSelection } = setup();
    result.current.handleTouchStart();
    result.current.handleSelectionchange(page.doc, page.index);
    await flush();
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(page.doc, page.index);
    await flush();
    expect(page.doc.getSelection()!.toString()).toBe('a selected phrase');
    const published = setSelection.mock.calls
      .map(([value]) => value)
      .filter((value) => typeof value !== 'function');
    expect(published.at(-1)).toMatchObject({
      text: 'a selected phrase',
      handlesSuppressed: format === 'PDF',
    });
  });

  // A spread shows two pages, and the other page can still hold an older
  // selection when the finger lifts on this one.
  test('publishes the selection of the page the touch was released on', async () => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    h.format = 'PDF';
    h.isFixedLayout = true;
    const other = makeSelectedPage('an older phrase', 2);
    const page = makeSelectedPage('a selected phrase', 3);
    for (const { win } of [other, page]) {
      win.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
      win.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 100, 20);
    }
    h.contents = [other, page];
    const { result, setSelection } = setup();
    result.current.handleTouchStart();
    result.current.handleSelectionchange(page.doc, page.index);
    await flush();
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(page.doc, page.index);
    await flush();
    const published = setSelection.mock.calls
      .map(([value]) => value)
      .filter((value) => typeof value !== 'function');
    expect(published.at(-1)).toMatchObject({
      text: 'a selected phrase',
      index: 3,
      handlesSuppressed: true,
    });
  });

  // An armed quick action already ran on the first publish; publishing the
  // same selection again would run it a second time.
  test('keeps the native handles when a quick action is armed', async () => {
    h.appService = { isAndroidApp: true, isMobile: true };
    h.osPlatform = 'android';
    h.format = 'PDF';
    h.isFixedLayout = true;
    h.viewSettings = {
      scrolled: false,
      enableAnnotationQuickActions: true,
      annotationQuickAction: 'search',
    };
    const page = makeSelectedPage('a selected phrase', 3);
    page.win.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    page.win.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 100, 20);
    h.contents = [page];
    const { result, setSelection } = setup();
    result.current.handleTouchStart();
    result.current.handleSelectionchange(page.doc, page.index);
    await flush();
    result.current.handleTouchEnd();
    await result.current.handlePointerUp(page.doc, page.index);
    await flush();
    const published = setSelection.mock.calls
      .map(([value]) => value)
      .filter((value) => typeof value !== 'function');
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ text: 'a selected phrase', handlesSuppressed: false });
  });
});

// The other half of the same trick (#6213): the instant dictionary quick action
// deselects as it opens, and hands the selection back when the lookup closes so
// the word can still be highlighted or copied. The re-add is programmatic for
// the same reason — no grabbers come back — and it must publish nothing, or the
// Annotator would read it as a fresh selection and re-run the quick action.
describe('restoreSelectionRange', () => {
  test('puts the range back on screen without republishing the selection', () => {
    const page = makeSelectedPage('a selected phrase');
    const range = page.doc.getSelection()!.getRangeAt(0).cloneRange();
    page.doc.getSelection()!.removeAllRanges();
    h.contents = [page];
    const { result, setSelection } = setup();

    expect(result.current.restoreSelectionRange(range)).toBe(true);

    expect(page.doc.getSelection()!.toString()).toBe('a selected phrase');
    expect(result.current.isTextSelected.current).toBe(true);
    expect(setSelection).not.toHaveBeenCalled();
  });

  test('the selectionchange it fires is ignored', async () => {
    const page = makeSelectedPage('a selected phrase');
    const range = page.doc.getSelection()!.getRangeAt(0).cloneRange();
    page.doc.getSelection()!.removeAllRanges();
    h.contents = [page];
    const { result, setSelection } = setup();

    result.current.restoreSelectionRange(range);
    await result.current.handleSelectionchange(page.doc, page.index);

    expect(setSelection).not.toHaveBeenCalled();
  });

  test('refuses a collapsed range', () => {
    const page = makeSelectedPage('a selected phrase');
    const range = page.doc.createRange();
    range.setStart(page.doc.querySelector('span')!.firstChild!, 0);
    range.collapse(true);
    page.doc.getSelection()!.removeAllRanges();
    h.contents = [page];
    const { result } = setup();

    expect(result.current.restoreSelectionRange(range)).toBe(false);
    expect(page.doc.getSelection()!.rangeCount).toBe(0);
  });
});

// A paginated iOS touch defers selectionchange to touchend. A touch that clears
// the selection while the last one is still extracting its text must not let
// that extraction publish the selection it just dismissed.
test('a touch that clears the selection drops a text extraction still pending', async () => {
  const page = makeSelectedPage('a selected phrase', 3);
  h.contents = [page];
  let finishText!: (text: string) => void;
  const text = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finishText = resolve;
      }),
  );
  const { result, setSelection } = setup(text);
  result.current.handleTouchStart();
  result.current.handleSelectionchange(page.doc, page.index);
  result.current.handleTouchEnd();
  expect(text).toHaveBeenCalledOnce();

  result.current.handleTouchStart();
  page.doc.getSelection()!.removeAllRanges();
  result.current.handleSelectionchange(page.doc, page.index);
  result.current.handleTouchEnd();

  finishText('a selected phrase');
  await flush();
  expect(setSelection).not.toHaveBeenCalled();
});
