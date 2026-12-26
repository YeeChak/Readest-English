// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChapterTools } from '@/app/reader/components/notebook/ChapterTools';

const state = vi.hoisted(() => ({ index: 0, signal: undefined as AbortSignal | undefined }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => ({
    section: { current: state.index },
    sectionLabel: 'Section ' + state.index,
  }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: { getState: () => ({ getView: () => null }) },
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({
      getBookData: () => ({ bookDoc: { sections: [{ createDocument: () => document }] } }),
    }),
  },
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => false, {
    getState: () => ({ settings: { globalReadSettings: { translateTargetLang: 'fr' } } }),
  }),
}));
vi.mock('@/store/aiUnifiedStore', () => ({ useAIUnifiedStore: () => 3 }));
vi.mock('@/services/ai/unified/router', () => ({ resolveTaskProfile: vi.fn() }));
vi.mock('@/services/ai/unified/chapter', () => ({
  chapterText: () => 'excerpt',
  askChapter: async (
    _text: string,
    _query: string,
    context: { signal: AbortSignal },
    show: (s: string) => void,
  ) => {
    state.signal = context.signal;
    show('previous chapter answer');
    await new Promise<void>((resolve) =>
      context.signal.addEventListener('abort', () => resolve(), { once: true }),
    );
  },
}));
afterEach(cleanup);
it('cancels on a chapter change and clears stale output while retaining the language', async () => {
  const panel = () => (
    <ChapterTools bookKey='book-1' history={false}>
      {null}
    </ChapterTools>
  );
  const { rerender } = render(panel());
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'de' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'question' } });
  fireEvent.click(screen.getByText('Ask question'));
  await screen.findByText('previous chapter answer');
  state.index = 1;
  rerender(panel());
  expect(state.signal?.aborted).toBe(true);
  expect(screen.queryByText('previous chapter answer')).toBeNull();
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('de');
});
