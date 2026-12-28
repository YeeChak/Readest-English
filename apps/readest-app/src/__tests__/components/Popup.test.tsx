// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (value: number) => value,
}));
vi.mock('@/hooks/useKeyDownActions', () => ({
  useKeyDownActions: vi.fn(),
}));

import Popup from '@/components/Popup';

describe('Popup capture state', () => {
  let measure: ResizeObserverCallback;
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          measure = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(cleanup);
  afterAll(() => vi.unstubAllGlobals());

  it('returns to the word when a growing popup shrinks to its original height', () => {
    const { container } = render(
      <Popup
        width={240}
        minHeight={120}
        position={{ point: { x: 20, y: 300 }, dir: 'up' }}
        trianglePosition={{ point: { x: 140, y: 420 }, dir: 'up' }}
      >
        Translation
      </Popup>,
    );
    const popup = container.querySelector<HTMLElement>('.popup-container')!;
    for (const height of [250, 120]) {
      act(() =>
        measure([{ contentRect: { height } } as ResizeObserverEntry], {} as ResizeObserver),
      );
      expect(popup.style.top).toBe(`${420 - height}px`);
    }
  });

  it('does not subscribe closed, detached or fixed-height panels to resize updates', () => {
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe');
    try {
      const props = {
        width: 280,
        position: { point: { x: 20, y: 120 }, dir: 'up' as const },
        trianglePosition: { point: { x: 100, y: 400 }, dir: 'up' as const },
      };
      const { container, rerender } = render(
        <Popup {...props} isOpen={false}>
          Note
        </Popup>,
      );
      rerender(
        <Popup {...props} trianglePosition={undefined} minHeight={265}>
          Detached
        </Popup>,
      );
      const panel = container.querySelector<HTMLElement>('.popup-container')!;
      expect(panel.style.minHeight).toBe('265px');
      rerender(
        <Popup {...props} height={180}>
          Tools
        </Popup>,
      );
      expect(observe).not.toHaveBeenCalled();
      expect(panel.style.minHeight).toBe('');
      expect(panel.style.top).toBe('220px');
      rerender(<Popup {...props}>Translation</Popup>);
      expect(observe).toHaveBeenCalledOnce();
    } finally {
      observe.mockRestore();
    }
  });

  it('marks only an open popup as capture-blocking', () => {
    const { container, rerender } = render(
      <Popup isOpen={false} width={240}>
        Footnote
      </Popup>,
    );
    const popup = container.querySelector<HTMLElement>('.popup-container')!;

    expect(popup.getAttribute('aria-hidden')).toBe('true');
    expect(popup.hasAttribute('data-capture-blocking-overlay')).toBe(false);

    rerender(
      <Popup isOpen width={240}>
        Footnote
      </Popup>,
    );

    expect(popup.getAttribute('aria-hidden')).toBe('false');
    expect(popup.getAttribute('data-capture-blocking-overlay')).toBe('true');
  });

  it('clamps upward popups above safeAreaInsets.top (#7389)', () => {
    const props = {
      isOpen: true,
      width: 240,
      position: { point: { x: 20, y: 120 }, dir: 'up' as const },
      trianglePosition: { point: { x: 140, y: 40 }, dir: 'up' as const },
    };
    const { container, rerender } = render(<Popup {...props}>Footnote</Popup>);
    const popup = container.querySelector<HTMLElement>('.popup-container')!;
    expect(popup.style.top).toBe('40px');

    rerender(
      <Popup {...props} safeAreaInsets={{ top: 59, right: 0, bottom: 34, left: 0 }}>
        Footnote
      </Popup>,
    );
    expect(popup.style.top).toBe('69px');
  });
});
