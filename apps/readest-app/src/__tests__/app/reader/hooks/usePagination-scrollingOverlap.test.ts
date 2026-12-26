// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { FoliateView } from '@/types/view';
import type { ViewSettings } from '@/types/book';

vi.mock('@/utils/bridge', () => ({
  interceptKeys: vi.fn(),
  getScreenBrightness: vi.fn(),
  setScreenBrightness: vi.fn(),
  refreshEinkScreen: vi.fn(() => Promise.resolve({ success: true })),
  getCachedEinkRefreshSupported: vi.fn(() => false),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: Object.assign(() => ({}), { getState: () => ({}) }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({ getBookData: () => ({}) }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => ({}), { getState: () => ({}) }),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: Object.assign(() => ({}), { getState: () => ({}) }),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: {} }),
}));

import { viewPagination } from '@/app/reader/hooks/usePagination';

const SIZE = 800;

// A scrolled view with no rendered contents, so the reflowable line snap falls
// back to the raw distance and the test sees exactly what viewPagination asks for.
const makeView = (layout: 'pre-paginated' | 'reflowable') => ({
  book: { rendition: { layout } },
  renderer: { scrolled: true, size: SIZE, getContents: () => [] },
  next: vi.fn(() => Promise.resolve()),
  prev: vi.fn(() => Promise.resolve()),
});

const viewSettings = { scrollingOverlap: 100 } as ViewSettings;

describe('viewPagination scrolling overlap', () => {
  afterEach(() => vi.unstubAllGlobals());

  test.each([
    false,
    true,
  ])('snaps the chapter crossing the outgoing edge, reversed=%s', (reversed) => {
    class Container {
      id = 'container';
      scrollTop = 200;
      getBoundingClientRect = () => ({ top: 20, height: SIZE });
    }
    vi.stubGlobal('HTMLElement', Container);
    vi.stubGlobal('window', { innerHeight: 900 });
    const parentElement = new Container();
    const chapter = (top: number, bottom: number, lines: number[]) => ({
      doc: {
        defaultView: {
          frameElement: { parentElement, getBoundingClientRect: () => ({ top, bottom }) },
        },
        createRange: vi.fn(() => ({
          selectNodeContents: vi.fn(),
          getClientRects: () =>
            lines.map((y) => ({ top: y, bottom: y + 20, width: 120, height: 20 })),
        })),
      },
    });
    const first = chapter(-180, 420, [165, 190, 215]);
    const second = chapter(420, 1420, [367, 392, 417]);
    const view = makeView('reflowable');
    const scrolled = {
      ...view,
      renderer: {
        ...view.renderer,
        getContents: () => (reversed ? [second, first] : [first, second]),
      },
    } as unknown as FoliateView;
    viewPagination(scrolled, viewSettings, 'down');
    expect(view.next).toHaveBeenCalledWith(792);
    expect(first.doc.createRange).not.toHaveBeenCalled();
    viewPagination(scrolled, viewSettings, 'up');
    expect(view.prev).toHaveBeenCalledWith(790);
    expect(second.doc.createRange).toHaveBeenCalledOnce();
  });

  test('snaps to the nearest line in both directions, including ties and unsorted fragments', () => {
    class Container {
      id = 'container';
      scrollTop = 1000;
      getBoundingClientRect = () => ({ top: 20, height: SIZE });
    }
    vi.stubGlobal('HTMLElement', Container);
    vi.stubGlobal('window', { innerHeight: 900 });
    const frameElement = {
      parentElement: new Container(),
      getBoundingClientRect: vi.fn(() => ({ top: -980, bottom: 1900 })),
    };
    const line = (top: number, height = 20, width = 100) => ({
      top,
      bottom: top + height,
      height,
      width,
    });
    const rects = [
      line(1810),
      line(990, 14),
      line(980),
      line(1000),
      line(990),
      line(1770),
      line(1792),
      line(1740, 130), // Paragraph box
      line(1782, 20, 1), // Narrow decoration
      line(998, 1), // Hairline
      line(1781), // Exactly within the one-pixel tolerance
    ];
    const doc = {
      defaultView: { frameElement },
      createRange: () => ({ selectNodeContents: vi.fn(), getClientRects: () => rects }),
    };
    const view = makeView('reflowable');
    const scrolled = {
      ...view,
      renderer: { ...view.renderer, getContents: () => [{ doc }] },
    } as unknown as FoliateView;
    viewPagination(scrolled, viewSettings, 'down');
    expect(view.next).toHaveBeenCalledWith(792);
    viewPagination(scrolled, viewSettings, 'up');
    expect(view.prev).toHaveBeenCalledWith(790);
    expect(frameElement.getBoundingClientRect).toHaveBeenCalledTimes(2);
  });
  test('fixed layout scrolls a viewport minus the overlap', () => {
    const view = makeView('pre-paginated');
    viewPagination(view as unknown as FoliateView, viewSettings, 'down');
    expect(view.next).toHaveBeenCalledWith(SIZE - 100);
    viewPagination(view as unknown as FoliateView, viewSettings, 'up');
    expect(view.prev).toHaveBeenCalledWith(SIZE - 100);
  });

  test('reflowable ignores the overlap (line snapping keeps the lines whole)', () => {
    const view = makeView('reflowable');
    viewPagination(view as unknown as FoliateView, viewSettings, 'down');
    expect(view.next).toHaveBeenCalledWith(SIZE);
    viewPagination(view as unknown as FoliateView, viewSettings, 'up');
    expect(view.prev).toHaveBeenCalledWith(SIZE);
  });
});
