import { renderHook, waitFor } from '@testing-library/react';
import { vi, test, expect, afterEach } from 'vitest';
import { useTextTranslation } from '@/app/reader/hooks/useTextTranslation';
import { getUnifiedAIService, PretranslationQueue, useAIUnifiedStore } from '@/services/ai/unified';

const settings = {
  translationEnabled: true,
  translationProvider: 'unified-ai',
  translateTargetLang: 'zh',
  showTranslateSource: true,
};
let progress = { index: 0, range: document.createRange() };
const legacy = vi.fn();
vi.mock('@/store/readerStore', () => ({
  useReaderStore: (selector: (s: unknown) => unknown) =>
    selector({ getViewSettings: () => settings, setIsLoading: vi.fn() }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({ title: 'Book', author: 'Author', primaryLanguage: 'en' }),
}));
vi.mock('@/store/readerProgressStore', () => ({ useBookProgress: () => progress }));
vi.mock('@/services/translators', () => ({ getTranslators: () => [] }));
vi.mock('@/hooks/useTranslator', () => ({ useTranslator: () => ({ translate: legacy }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/utils/walk', () => ({ walkTextNodes: (root: Element) => Array.from(root.children) }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAIUnifiedStore.setState(useAIUnifiedStore.getInitialState(), true);
});
test.each([true, false])('only translates the last settled page (closed=%s)', async (closed) => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = document.createElement('div');
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('p');
    p.textContent = 'Paragraph ' + i;
    root.appendChild(p);
  }
  document.body.append(root);
  const jump = (i: number) => {
    progress = { index: 0, range: document.createRange() };
    progress.range.selectNodeContents(root.children[i]!);
  };
  jump(4);
  const translate = vi
    .spyOn(getUnifiedAIService(), 'translateWithContext')
    .mockResolvedValue('译文');
  const hook = renderHook(() => useTextTranslation('book', root));
  for (const i of [21, 38]) {
    await vi.advanceTimersByTimeAsync(100);
    jump(i);
    hook.rerender();
  }
  if (closed) hook.unmount();
  await vi.advanceTimersByTimeAsync(800);
  expect(translate.mock.calls.map(([req]) => req.text)).toEqual(
    closed ? [] : Array.from({ length: 8 }, (_, i) => 'Paragraph ' + (36 + i)),
  );
  if (!closed) hook.unmount();
  root.remove();
});
test('translates visible paragraphs and disposes read-ahead on chapter change', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = document.createElement('div');
  for (let i = 0; i < 10; i++) {
    const p = document.createElement('p');
    p.textContent = 'Paragraph ' + i;
    root.appendChild(p);
  }
  document.body.append(root);
  progress.range.selectNodeContents(root.firstElementChild!);
  useAIUnifiedStore.getState().configure({ enablePretranslation: true });
  const translate = vi
    .spyOn(getUnifiedAIService(), 'translateWithContext')
    .mockResolvedValue('译文');
  const enqueue = vi.spyOn(PretranslationQueue.prototype, 'enqueue').mockImplementation(() => {});
  const dispose = vi.spyOn(PretranslationQueue.prototype, 'dispose');
  const hook = renderHook(() => useTextTranslation('book', root));
  await waitFor(() => expect(enqueue).toHaveBeenCalled(), { timeout: 2500 });
  expect(enqueue.mock.calls[0]?.[0][0]?.text).toBe('Paragraph 6');
  expect(translate).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: 'paragraph',
      priority: 'viewport',
      text: 'Paragraph 0',
      targetLang: 'zh',
      bookAuthor: 'Author',
    }),
  );
  expect(legacy).not.toHaveBeenCalled();
  await waitFor(() => expect(root.querySelector('.translation-target')?.textContent).toBe('译文'));
  progress.index++;
  hook.rerender();
  expect(dispose).toHaveBeenCalledTimes(1);
  hook.unmount();
  expect(translate.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  expect(dispose).toHaveBeenCalledTimes(2);
  root.remove();
});
