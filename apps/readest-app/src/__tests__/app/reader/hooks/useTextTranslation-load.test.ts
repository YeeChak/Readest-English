import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTextTranslation } from '@/app/reader/hooks/useTextTranslation';
import { eventDispatcher } from '@/utils/event';
import { useReaderStore } from '@/store/readerStore';
import type { FileSystem } from '@/types/system';
import { getDefaultViewSettings } from '@/services/settingsService';

vi.mock('@/hooks/useTranslator', () => ({
  useTranslator: () => ({
    translate: async (texts: string[]) => texts.map((s) => `Перевод: ${s}`),
  }),
}));

it('translates newly loaded sections after translation is enabled in the open reader', async () => {
  const settings = {
    ...getDefaultViewSettings({
      fs: {} as FileSystem,
      isMobile: false,
      isEink: false,
      isAppDataSandbox: false,
    }),
    translationEnabled: false,
    translateTargetLang: 'ru',
  };
  const getViewSettings = vi
    .spyOn(useReaderStore.getState(), 'getViewSettings')
    .mockReturnValue(settings);
  const hint = vi.fn();
  eventDispatcher.on('hint', hint);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ target, isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
      disconnect() {}
    },
  );
  const view = Object.assign(document.createElement('div'), { renderer: {} });
  document.body.append(view);
  const loadSection = (text: string) => {
    const frame = document.createElement('iframe');
    view.replaceChildren(frame);
    const paragraph = frame.contentDocument!.createElement('p');
    paragraph.textContent = text;
    frame.contentDocument!.body.append(paragraph);
    view.dispatchEvent(new Event('load'));
    return paragraph;
  };
  const hook = renderHook(() => useTextTranslation('book', view));
  try {
    const first = loadSection('First chapter');
    expect(hint).not.toHaveBeenCalled();
    getViewSettings.mockReturnValue({ ...settings, translationEnabled: true });
    hook.rerender();
    await waitFor(() =>
      expect(first.querySelector('.translation-target')?.textContent).toBe(
        'Перевод: First chapter',
      ),
    );
    const second = loadSection('Next chapter');
    await waitFor(() =>
      expect(second.querySelector('.translation-target')?.textContent).toBe(
        'Перевод: Next chapter',
      ),
    );
  } finally {
    hook.unmount();
    eventDispatcher.off('hint', hint);
    getViewSettings.mockRestore();
    vi.unstubAllGlobals();
    view.remove();
  }
});

it('owns at most one loading hint across section changes and releases listeners when off', async () => {
  vi.useFakeTimers();
  const view = Object.assign(document.createElement('div'), { renderer: {} });
  const settings = {
    ...getDefaultViewSettings({
      fs: {} as FileSystem,
      isMobile: false,
      isEink: false,
      isAppDataSandbox: false,
    }),
    translationEnabled: false,
    translateTargetLang: 'fr',
    ttsReadAloudText: 'both',
  };
  const state = useReaderStore.getState();
  const getView = vi.spyOn(state, 'getViewSettings').mockReturnValue(settings);
  const setLoading = vi.spyOn(state, 'setIsLoading').mockImplementation(() => {});
  const listen = vi.spyOn(view, 'addEventListener');
  const remove = vi.spyOn(view, 'removeEventListener');
  const subscribe = vi.spyOn(eventDispatcher, 'on');
  const unsubscribe = vi.spyOn(eventDispatcher, 'off');
  const hint = vi.fn();
  eventDispatcher.on('hint', hint);
  const hook = renderHook(() => useTextTranslation('book', view));
  try {
    expect(listen).not.toHaveBeenCalledWith('load', expect.any(Function));
    expect(subscribe).not.toHaveBeenCalledWith('tts-position', expect.any(Function));
    getView.mockReturnValue({ ...settings, translationEnabled: true });
    hook.rerender();
    const load = listen.mock.calls.find(([name]) => name === 'load');
    const tts = subscribe.mock.calls.find(([name]) => name === 'tts-position');
    expect(load).toBeDefined();
    expect(tts).toBeDefined();
    const timers = vi.getTimerCount();
    for (let i = 0; i < 6; i++) view.dispatchEvent(new Event('load'));
    expect(vi.getTimerCount() - timers).toBe(1);
    expect(hint).toHaveBeenCalledTimes(1);
    getView.mockReturnValue(settings);
    hook.rerender();
    expect(remove).toHaveBeenCalledWith('load', load![1]);
    expect(unsubscribe).toHaveBeenCalledWith('tts-position', tts![1]);
    expect(setLoading).toHaveBeenLastCalledWith('book', false);
    hook.unmount();
    setLoading.mockClear();
    await vi.advanceTimersByTimeAsync(3000);
    expect(setLoading).not.toHaveBeenCalled();
  } finally {
    hook.unmount();
    eventDispatcher.off('hint', hint);
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
