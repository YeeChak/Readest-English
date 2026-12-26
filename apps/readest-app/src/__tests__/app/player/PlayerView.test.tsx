import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { AudioChapter } from '@/types/audiobook';
import type { AudiobookController } from '@/services/audiobook/AudiobookController';

// A real render of PlayerView (unlike src/app/player/page.test.tsx, which
// mocks PlayerView out entirely - that file's harness cannot exercise
// anything PlayerView itself does). This file carried two prior regressions
// in the route that hosts it (StrictMode double-invoke, spurious resume on
// an unrelated store write - see page.tsx), so its own session-ended
// episode guard (PlayerView.tsx's `if (controller.getEpisodeId()) return;`)
// and the tap-a-different-episode pending state deserve the same direct
// coverage rather than staying reachable only through the mocked-out route.

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (size: number) => size,
}));

const envConfig = { getAppService: vi.fn() };
const env = { appService: null as { hasWindowBar?: boolean } | null };
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig, appService: env.appService }),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { globalViewSettings: { isEink: false } } }),
}));

vi.mock('@/app/reader/components/tts/TTSScrubber', () => ({
  default: () => <div data-testid='scrubber' />,
}));

const mocks = vi.hoisted(() => ({
  getSessionByHash: vi.fn(() => null as { bookKey: string; controller: unknown } | null),
  sessionListeners: new Set<() => void>(),
}));

vi.mock('@/services/tts/TTSSessionManager', () => ({
  TTS_STOP_AT_CHAPTER_END: -1,
  ttsSessionManager: {
    getSessionByHash: mocks.getSessionByHash,
    getStopAtChapterEnd: () => false,
    getSleepTimer: () => null,
    setStopAtChapterEnd: vi.fn(),
    setSleepTimer: vi.fn(),
    addEventListener: (_type: string, fn: () => void) => {
      mocks.sessionListeners.add(fn);
    },
    removeEventListener: (_type: string, fn: () => void) => {
      mocks.sessionListeners.delete(fn);
    },
  },
}));

import PlayerView from '@/app/player/components/PlayerView';

const book: Book = {
  hash: 'h1',
  format: 'OPDSAUDIO',
  filePath: 'opdsaudio://srv1/show1',
  title: 'The Daily Show',
  author: 'A Network',
  createdAt: 0,
  updatedAt: 0,
};

// Minimal fake satisfying only the surface PlayerView actually touches. Cast
// to AudiobookController at the call site - the real class's private fields
// make it impossible to satisfy structurally, same as the plain-object
// controller mocks already used in page.test.tsx.
class FakeController extends EventTarget {
  readonly kind = 'audiobook' as const;
  state = 'playing';
  rate = 1;
  #episodeId?: string;
  constructor(episodeId?: string) {
    super();
    this.#episodeId = episodeId;
  }
  getCurrentChapter(): AudioChapter | null {
    return null;
  }
  getChapters(): AudioChapter[] {
    return [];
  }
  getEpisodeId(): string | undefined {
    return this.#episodeId;
  }
  getTitle(): string {
    return 'Episode Title';
  }
  getPlaybackInfo() {
    return null;
  }
  async start() {}
  async pause() {}
  async backward() {}
  async forward() {}
  async setRate() {}
  async seekToTime() {}
  async seekToChapter() {}
}

const asController = (c: FakeController) => c as unknown as AudiobookController;

describe('PlayerView session-ended guard', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('calls onGoBack when the session ends for a plain audiobook (no episodeId)', () => {
    const onGoBack = vi.fn();
    const controller = new FakeController(undefined);

    render(
      <PlayerView
        book={book}
        bookKey='h1-book'
        controller={asController(controller)}
        onGoBack={onGoBack}
      />,
    );

    mocks.getSessionByHash.mockReturnValue(null);
    act(() => {
      mocks.sessionListeners.forEach((fn) => fn());
    });

    expect(onGoBack).toHaveBeenCalledTimes(1);
  });
});

describe('PlayerView rate re-sync', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('re-syncs the displayed speed when the controller is swapped for a new episode', () => {
    const controller1 = new FakeController('ep1');
    controller1.rate = 1;

    const { rerender } = render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller1)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Speed').textContent).toContain('1×');

    // page.tsx's handleSelectEpisode carries the old rate onto the new
    // controller's clock (setRate), so by the time this component receives
    // the swapped controller its .rate already reflects that - this only
    // has to re-read it instead of leaving the display frozen on the
    // PREVIOUS controller's rate.
    const controller2 = new FakeController('ep2');
    controller2.rate = 1.5;

    rerender(
      <PlayerView
        book={book}
        bookKey='h1-ep2'
        controller={asController(controller2)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Speed').textContent).toContain('1.5×');
  });
});

describe('PlayerView picker sheets', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  const audiobookOf = (episodeId?: string) => {
    const controller = new FakeController(episodeId);
    controller.getChapters = () => [
      { id: 1, title: 'Chapter One', start: 0, end: 120 },
      { id: 2, title: 'Chapter Two', start: 120, end: 240 },
    ];
    return controller;
  };

  it('opens the Speed picker in a dialog over the still-mounted transport, and applies live', () => {
    const controller = audiobookOf('ep1');
    const setRateSpy = vi.spyOn(controller, 'setRate');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByLabelText('Speed'));

    expect(screen.getByRole('dialog')).toBeTruthy();
    // Transport (scrubber, cover) stays mounted underneath the sheet.
    expect(screen.getByTestId('scrubber')).toBeTruthy();

    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '1.5' } });
    fireEvent.pointerUp(slider);
    // Speed applies live, straight to the controller - no "confirm" step.
    expect(setRateSpy).toHaveBeenCalledWith(1.5);
  });

  it('dismissing the Speed sheet returns to the transport', () => {
    const controller = audiobookOf('ep1');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Speed'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Matches the Settings-sheet dismissal convention: the Dialog's own
    // close affordance calls onClose. The default header renders both a
    // mobile back-styled button and a desktop pill, both labeled 'Close'.
    fireEvent.click(screen.getAllByLabelText('Close')[0]!);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });

  it('opens the Sleep Timer picker and selecting an option applies it and closes the sheet', () => {
    const controller = audiobookOf('ep1');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Sleep Timer'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByText('End of Chapter'));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });

  it('opens the Chapters picker and tapping a chapter seeks and closes the sheet', () => {
    const controller = audiobookOf('ep1');
    const seekSpy = vi.spyOn(controller, 'seekToChapter');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Chapters'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByText('Chapter Two'));

    expect(seekSpy).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });
});
// listeners to the header it is given, so a route that omits it leaves the
// window unmovable from that page.
describe('PlayerView desktop window chrome', () => {
  afterEach(() => {
    cleanup();
    env.appService = null;
  });

  it('renders the window controls so the header can drag the window', () => {
    env.appService = { hasWindowBar: true };

    const { container } = render(
      <PlayerView
        book={book}
        bookKey='h1'
        controller={asController(new FakeController(undefined))}
        onGoBack={vi.fn()}
      />,
    );

    expect(container.querySelector('.window-buttons')).not.toBeNull();
  });

  it('omits them where the OS draws the title bar', () => {
    env.appService = { hasWindowBar: false };

    const { container } = render(
      <PlayerView
        book={book}
        bookKey='h1'
        controller={asController(new FakeController(undefined))}
        onGoBack={vi.fn()}
      />,
    );

    expect(container.querySelector('.window-buttons')).toBeNull();
  });
});
