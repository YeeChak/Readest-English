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
const progress = { index: 0, range: document.createRange() };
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAIUnifiedStore.setState(useAIUnifiedStore.getInitialState(), true);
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
