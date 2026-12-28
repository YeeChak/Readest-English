// @vitest-environment happy-dom
/**
 * The desktop / tablet dictionary popup can be resized from a corner grip
 * (#7344) and moved by its title row (#7713). Only the size is remembered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (value: number) => value,
}));
vi.mock('@/hooks/useKeyDownActions', () => ({
  useKeyDownActions: vi.fn(),
}));
vi.mock('@/app/reader/components/annotator/DictionaryResultsView', () => ({
  useDictionaryResults: () => ({}),
  lookupToPin: () => ({}),
  DictionaryResultsHeader: ({
    dragHandleProps,
  }: {
    dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
  }) => (
    <div data-testid='title-row' {...dragHandleProps}>
      <button type='button'>back</button>
      header
    </div>
  ),
  DictionaryResultsBody: () => <div>body</div>,
}));

import DictionaryPopup from '@/app/reader/components/annotator/DictionaryPopup';
import type { Position } from '@/utils/sel';

const PADDING = 10;
const CELL = { w: 1200, h: 800 };
const SIZE_KEY = 'readest-dictionary-popup-size';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem(SIZE_KEY);
});

// Opened above the word: the popup's bottom edge rests on the selection.
const renderPopup = () => {
  const position: Position = { point: { x: 300, y: 100 }, dir: 'up' };
  const trianglePosition: Position = { point: { x: 540, y: 460 }, dir: 'up' };
  const { container } = render(
    <DictionaryPopup
      word='word'
      position={position}
      trianglePosition={trianglePosition}
      popupWidth={480}
      popupHeight={360}
    />,
  );
  const popup = container.querySelector<HTMLElement>('.popup-container')!;
  // jsdom has no layout: report the box Popup placed, in its cell's coordinates.
  const cell = { clientWidth: CELL.w, clientHeight: CELL.h };
  Object.defineProperties(popup, {
    offsetParent: { get: () => cell },
    offsetLeft: { get: () => parseFloat(popup.style.left) },
    offsetTop: { get: () => parseFloat(popup.style.top) },
    offsetWidth: { get: () => parseFloat(popup.style.width) },
    offsetHeight: { get: () => parseFloat(popup.style.height) },
  });
  const grip = container.querySelector<HTMLElement>('[data-dictionary-popup-resize]');
  expect(grip, 'the popup has a resize grip').not.toBeNull();
  const titleRow = container.querySelector<HTMLElement>('[data-testid="title-row"]')!;
  return { container, popup, grip: grip!, titleRow };
};

const drag = (grip: HTMLElement, dx: number, dy: number) => {
  fireEvent.pointerDown(grip, { clientX: 500, clientY: 500, pointerId: 1, button: 0 });
  fireEvent.pointerMove(grip, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
  fireEvent.pointerUp(grip, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
};

const boxOf = (popup: HTMLElement) => ({
  x: parseFloat(popup.style.left),
  y: parseFloat(popup.style.top),
  w: parseFloat(popup.style.width),
  h: parseFloat(popup.style.height),
});

describe('DictionaryPopup resize grip', () => {
  it('grows from the top-start corner with the pointer and lets go of the word', () => {
    const { container, popup, grip } = renderPopup();
    expect(container.querySelector('.popup-triangle-inner')).toBeTruthy();

    drag(grip, 120, 200);
    expect(boxOf(popup)).toEqual({ x: 300, y: 100, w: 600, h: 560 });
    // The box now covers the word it pointed at, so the triangle goes.
    expect(container.querySelector('.popup-triangle-inner')).toBeNull();
    expect(container.querySelector('.popup-triangle-outer')).toBeNull();
  });

  it('stays inside the book cell and shrinks below the opening size to the minimum', () => {
    const { popup, grip } = renderPopup();

    drag(grip, 5000, 5000);
    // The whole cell less the popup padding; the opposite corner moved back in.
    expect(boxOf(popup)).toEqual({
      x: PADDING,
      y: PADDING,
      w: CELL.w - 2 * PADDING,
      h: CELL.h - 2 * PADDING,
    });

    drag(grip, -5000, -5000);
    expect(boxOf(popup)).toMatchObject({ w: 280, h: 220 });
  });

  it('grows toward the start side when the UI is right-to-left', () => {
    const { popup, grip } = renderPopup();
    popup.style.direction = 'rtl';

    // In RTL the grip sits in the bottom-left corner: dragging left widens.
    drag(grip, -100, 0);
    expect(boxOf(popup)).toMatchObject({ x: 200, w: 580 });
  });

  it('reopens at the resized dimensions anchored to the word and resets on double-click', () => {
    const first = renderPopup();
    drag(first.grip, 200, -100);
    expect(JSON.parse(localStorage.getItem(SIZE_KEY)!)).toEqual({ w: 680, h: 260 });
    cleanup();

    const { popup, grip, container } = renderPopup();
    expect(boxOf(popup)).toEqual({ x: 200, y: 200, w: 680, h: 260 });
    expect(container.querySelector('.popup-triangle-inner')).toBeTruthy();
    drag(grip, -100, 40);
    fireEvent.doubleClick(grip);
    expect(localStorage.getItem(SIZE_KEY)).toBeNull();
    expect(boxOf(container.querySelector<HTMLElement>('.popup-container')!)).toEqual({
      x: 300,
      y: 100,
      w: 480,
      h: 360,
    });
    expect(container.querySelector('.popup-triangle-inner')).toBeTruthy();
  });

  it('does not save a stationary grip, a cancelled resize or a move', () => {
    const { grip, titleRow } = renderPopup();
    drag(grip, 0, 0);
    expect(localStorage.getItem(SIZE_KEY)).toBeNull();
    fireEvent.pointerDown(grip, { clientX: 500, clientY: 500, pointerId: 1, button: 0 });
    fireEvent.pointerMove(grip, { clientX: 600, clientY: 600, pointerId: 1 });
    expect(localStorage.getItem(SIZE_KEY)).toBeNull();
    fireEvent.pointerCancel(grip, { pointerId: 1 });
    drag(titleRow, 40, 40);
    expect(localStorage.getItem(SIZE_KEY)).toBeNull();
  });

  it('clamps an oversized preference above the word without overwriting it', () => {
    const saved = JSON.stringify({ w: 5000, h: 5000 });
    localStorage.setItem(SIZE_KEY, saved);
    const { popup } = renderPopup();
    expect(boxOf(popup)).toMatchObject({
      x: PADDING,
      y: PADDING,
      w: window.innerWidth - 2 * PADDING,
      h: 460 - PADDING,
    });
    expect(localStorage.getItem(SIZE_KEY)).toBe(saved);
  });

  it.each([true, false])('keeps the word visible in a short pane (saved=%s)', (saved) => {
    const preferred = saved ? JSON.stringify({ w: 650, h: 480 }) : null;
    if (preferred) localStorage.setItem(SIZE_KEY, preferred);
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 530);
    const { container } = render(
      <DictionaryPopup
        word='reading'
        position={{ dir: 'down', point: { x: 10, y: 136 } }}
        trianglePosition={{ dir: 'down', point: { x: 185, y: 250 } }}
        popupWidth={370}
        popupHeight={360}
        cellInsets={{ top: 20, bottom: 24, left: 0, right: 0 }}
      />,
    );
    const popup = container.querySelector<HTMLElement>('.popup-container')!;
    expect(boxOf(popup)).toEqual({ x: 10, y: 256, w: 370, h: 240 });
    expect(container.querySelector('.popup-triangle-inner.visible')).toBeTruthy();
    expect(localStorage.getItem(SIZE_KEY)).toBe(preferred);
  });

  it.each(['{', '{"w":199,"h":300}', '{"w":300,"h":"400"}'])('ignores invalid size %s', (saved) => {
    localStorage.setItem(SIZE_KEY, saved);
    expect(boxOf(renderPopup().popup)).toMatchObject({ w: 480, h: 360 });
  });
});

describe('DictionaryPopup title-row move', () => {
  it('moves with the pointer at its size and lets go of the word', () => {
    const { container, popup, titleRow } = renderPopup();

    drag(titleRow, -200, 150);
    expect(boxOf(popup)).toEqual({ x: 100, y: 250, w: 480, h: 360 });
    expect(container.querySelector('.popup-triangle-inner')).toBeNull();
    expect(container.querySelector('.popup-triangle-outer')).toBeNull();
  });

  it('stays inside the book cell', () => {
    const { popup, titleRow } = renderPopup();

    drag(titleRow, 5000, 5000);
    expect(boxOf(popup)).toEqual({
      x: CELL.w - PADDING - 480,
      y: CELL.h - PADDING - 360,
      w: 480,
      h: 360,
    });

    drag(titleRow, -5000, -5000);
    expect(boxOf(popup)).toEqual({ x: PADDING, y: PADDING, w: 480, h: 360 });
  });

  it('keeps anchored and moved lookups in the pane when it shrinks and restores them when widened', () => {
    const pane = document.createElement('div');
    const size = { ...CELL };
    Object.defineProperties(pane, {
      clientWidth: { get: () => size.w },
      clientHeight: { get: () => size.h },
    });
    const proto = HTMLDivElement.prototype;
    const offsetParent = Object.getOwnPropertyDescriptor(proto, 'offsetParent');
    Object.defineProperty(proto, 'offsetParent', { configurable: true, get: () => pane });
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe');
    let measured: ResizeObserverCallback | undefined;
    const Original = ResizeObserver;
    class TestObserver extends Original {
      constructor(callback: ResizeObserverCallback) {
        super(callback);
        measured = callback;
      }
    }
    vi.stubGlobal('ResizeObserver', TestObserver);
    try {
      const { popup, titleRow } = renderPopup();
      expect(observe).toHaveBeenCalledWith(pane);
      const resize = (w: number, h: number) => {
        Object.assign(size, { w, h });
        act(() => measured!([], {} as ResizeObserver));
      };
      // The word's old anchor (y=460) is outside a short landscape pane.
      resize(640, 320);
      expect(boxOf(popup)).toEqual({ x: 150, y: 10, w: 480, h: 300 });
      resize(CELL.w, CELL.h);
      expect(boxOf(popup)).toEqual({ x: 300, y: 100, w: 480, h: 360 });
      drag(titleRow, 800, 500);
      const original = boxOf(popup);
      expect(original).toMatchObject({ x: 710, y: 430 });
      resize(360, 530);
      expect(boxOf(popup)).toEqual({ x: 10, y: 160, w: 340, h: 360 });
      resize(640, 320);
      expect(boxOf(popup)).toEqual({ x: 150, y: 10, w: 480, h: 300 });
      resize(CELL.w, CELL.h);
      expect(boxOf(popup)).toEqual(original);
      expect(localStorage.getItem(SIZE_KEY)).toBeNull();
    } finally {
      vi.stubGlobal('ResizeObserver', Original);
      observe.mockRestore();
      if (offsetParent) Object.defineProperty(proto, 'offsetParent', offsetParent);
      else Reflect.deleteProperty(proto, 'offsetParent');
    }
  });

  it('stays on the word after a press with no real travel, like a tap', () => {
    const { container, popup, titleRow } = renderPopup();

    drag(titleRow, 2, -2);
    expect(boxOf(popup)).toEqual({ x: 300, y: 100, w: 480, h: 360 });
    expect(container.querySelector('.popup-triangle-inner')).toBeTruthy();
  });

  it('leaves presses on the title row buttons to the buttons', () => {
    const { container, popup, titleRow } = renderPopup();

    drag(titleRow.querySelector('button')!, -200, 150);
    expect(boxOf(popup)).toEqual({ x: 300, y: 100, w: 480, h: 360 });
    expect(container.querySelector('.popup-triangle-inner')).toBeTruthy();
  });

  it('widens after moving away from the cell edge it opened against', () => {
    const { popup, grip, titleRow } = renderPopup();
    // A word near the end edge: the grip has no room left to drag outward.
    drag(titleRow, 5000, 0);
    expect(boxOf(popup)).toMatchObject({ x: CELL.w - PADDING - 480, w: 480 });

    drag(titleRow, -400, 0);
    drag(grip, 300, 0);
    expect(boxOf(popup)).toMatchObject({ x: CELL.w - PADDING - 880, w: 780 });
  });
});
