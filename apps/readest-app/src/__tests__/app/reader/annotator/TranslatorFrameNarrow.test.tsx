// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TranslatorFrame } from '@/app/reader/components/annotator/TranslatorFrame';
import { getLookupSideAnchor, getPopupPosition, getPosition } from '@/utils/sel';

vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (size: number) => size }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: vi.fn() }));

const sizeKey = 'readest-translator-popup-size';
afterEach(() => {
  cleanup();
  localStorage.removeItem(sizeKey);
  vi.unstubAllGlobals();
});

it.each([
  ['down', true],
  ['down', false],
  ['up', true],
  ['up', false],
] as const)('uses the available 240px %s from the selection (saved=%s)', (dir, saved) => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 530);
  const preferred = saved ? JSON.stringify({ w: 650, h: 480 }) : null;
  if (preferred) localStorage.setItem(sizeKey, preferred);
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={{ dir, point: { x: 10, y: dir === 'up' ? 30 : 231 } }}
      trianglePosition={{ dir, point: { x: 185, y: dir === 'up' ? 270 : 250 } }}
      popupWidth={370}
      popupHeight={265}
      cellInsets={{ top: 20, bottom: 24, left: 0, right: 0 }}
    >
      Text
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect(saved ? style.height : style.minHeight).toBe('240px');
  if (!saved) expect(style.maxHeight).toBe('240px');
  if (dir === 'down') expect(style.top).toBe('256px');
  else if (saved) expect(style.top).toBe('30px');
  else expect(style.bottom).toBe('260px');
  expect(localStorage.getItem(sizeKey)).toBe(preferred);
});

it.each([
  ['left', 600, 'auto', '67.5px', '702.5px'],
  ['right', 200, '67.5px', '', '698.5px'],
] as const)('keeps a short %s translation beside its word and grows into the larger gap', (dir, y, top, bottom, maxHeight) => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  const x = dir === 'left' ? 800 : 480;
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={{ dir, point: { x: dir === 'left' ? 320 : 486, y: y - 132.5 } }}
      trianglePosition={{ dir, point: { x, y } }}
      popupWidth={480}
      popupHeight={265}
      cellInsets={{ top: 20, bottom: 24, left: 0, right: 0 }}
    >
      Text
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect([style.top, style.bottom, style.maxHeight]).toEqual([top, bottom, maxHeight]);
});

it('anchors a growing translation by its bottom edge before the first measurement', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={{ dir: 'up', point: { x: 400, y: 275 } }}
      trianglePosition={{ dir: 'up', point: { x: 640, y: 540 } }}
      popupWidth={480}
      popupHeight={265}
      cellInsets={{ top: 20, bottom: 24, left: 0, right: 0 }}
    >
      {'Text '.repeat(300)}
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect([style.top, style.bottom, style.maxHeight]).toEqual(['auto', '260px', '510px']);
});

it.each(['up', 'down'] as const)('keeps a restored popup %s from the selected text', (dir) => {
  vi.stubGlobal('innerWidth', 360);
  vi.stubGlobal('innerHeight', 640);
  localStorage.setItem(sizeKey, JSON.stringify({ w: 650, h: 480 }));
  const anchorY = dir === 'up' ? 376 : 250;
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={{ dir, point: { x: 15, y: 40 } }}
      trianglePosition={{ dir, point: { x: 160, y: anchorY } }}
      popupWidth={340}
      popupHeight={265}
      cellInsets={{ top: 20, bottom: 24, left: 0, right: 0 }}
    >
      Text
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect(style.width).toBe('340px');
  expect([style.top, style.height]).toEqual(dir === 'up' ? ['30px', '346px'] : ['256px', '350px']);
});

it.each([
  false,
  true,
])('leaves a centered word exposed in a 640 × 320 landscape pane (saved=%s)', (saved) => {
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('innerHeight', 320);
  const preferred = saved ? JSON.stringify({ w: 740, h: 460 }) : null;
  if (preferred) localStorage.setItem(sizeKey, preferred);
  const frame = { top: 0, left: 0, bottom: 320, right: 640 };
  const word = { top: 132, left: 274, bottom: 156, right: 366 };
  const fallback = getPosition([word], frame, 26);
  const anchor = getLookupSideAnchor(word, frame, 480, 10, 1, fallback) ?? fallback;
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={getPopupPosition(anchor, frame, 480, 265, 10)}
      trianglePosition={anchor}
      popupWidth={480}
      popupHeight={265}
    >
      Text
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThan(word.left);
  expect(parseFloat(style.width)).toBeGreaterThanOrEqual(248);
  expect(localStorage.getItem(sizeKey)).toBe(preferred);
});

it.each([
  ['left', 570, 30, 540],
  ['right', 610, 616, 534],
] as const)('fits a restored %s panel next to its column without changing the saved size', (dir, x, left, width) => {
  vi.stubGlobal('innerWidth', 1200);
  vi.stubGlobal('innerHeight', 800);
  const preferred = JSON.stringify({ w: 980, h: 425 });
  localStorage.setItem(sizeKey, preferred);
  const { container } = render(
    <TranslatorFrame
      tabs='Translate'
      position={{ dir, point: { x: 10, y: 10 } }}
      trianglePosition={{ dir, point: { x, y: 370 } }}
      popupWidth={480}
      popupHeight={265}
      cellInsets={{ top: 0, bottom: 0, left: 20, right: 40 }}
    >
      Text
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  expect(style.width).toBe(`${width}px`);
  expect(style.left).toBe(`${left}px`);
  expect(localStorage.getItem(sizeKey)).toBe(preferred);
});

it.each([
  [320, 680],
  [360, 800],
  [390, 844],
  [420, 900],
  [740, 320],
  [844, 390],
])('fits a saved desktop size within the %i × %i safe area', (width, height) => {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  const landscape = width > height;
  const insets = { top: 24, left: landscape ? 44 : 0, right: 0, bottom: 34 };
  const anchor = { x: width - 15, y: Math.round(height * 0.6) };
  const saved = JSON.stringify({ w: 980, h: 780 });
  localStorage.setItem(sizeKey, saved);
  const { container } = render(
    <TranslatorFrame
      position={{ point: { x: 0, y: 0 }, dir: 'up' }}
      trianglePosition={{ point: anchor, dir: 'up' }}
      popupWidth={480}
      popupHeight={265}
      safeAreaInsets={insets}
      tabs='Translate'
    >
      test
    </TranslatorFrame>,
  );
  const { style } = container.querySelector<HTMLElement>('.popup-container')!;
  const right = parseFloat(style.left) + parseFloat(style.width);
  const bottom = parseFloat(style.top) + parseFloat(style.height);
  expect(parseFloat(style.left)).toBeGreaterThanOrEqual(insets.left + 10);
  expect(parseFloat(style.top)).toBeGreaterThanOrEqual(insets.top + 10);
  expect(right).toBeLessThanOrEqual(width - insets.right - 10);
  expect(bottom).toBeLessThanOrEqual(height - insets.bottom - 10);
  if (!landscape) expect(bottom).toBeLessThanOrEqual(anchor.y);
  expect(localStorage.getItem(sizeKey)).toBe(saved);
});
