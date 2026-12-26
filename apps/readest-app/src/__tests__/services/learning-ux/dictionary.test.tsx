// @vitest-environment happy-dom
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import DictionaryPopup from '@/app/reader/components/annotator/DictionaryPopup';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { pronounceWord } from '@/services/tts/wordPronouncer';

vi.hoisted(() => {});
vi.mock('@/components/Popup', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (n: number) => n }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: null }) }));
vi.mock('@/services/dictionaries/registry', () => ({
  getEnabledProviders: () => [],
  evictProvider: vi.fn(),
}));
vi.mock('@/services/tts/wordPronouncer', () => ({
  pronounceWord: vi.fn(),
  cancelWordPronounce: vi.fn(),
  warmWordAudio: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});
it('switches from trimmed selection context to a phrase and handles desktop shortcuts', () => {
  const pin = vi.fn(),
    dismiss = vi.fn();
  const position = { point: { x: 120, y: 180 }, dir: 'up' as const };
  render(
    <DictionaryPopup
      word='picked'
      lang='en'
      selection={{ before: 'She', after: 'the book up.' }}
      capture={{ lang: 'en', occurrence: { sentence: 'She picked the book up.', at: 1 } }}
      position={position}
      trianglePosition={position}
      popupWidth={400}
      popupHeight={360}
      onDismiss={dismiss}
      onPin={pin}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'pick up' }));
  fireEvent.keyDown(window, { key: 's' });
  expect(useVocabularyStore.getState().entries['en:pick up']).toMatchObject({
    masteryLevel: 'learning',
    lookupCount: 1,
  });
  fireEvent.keyDown(window, { key: 'a' });
  expect(vi.mocked(pronounceWord).mock.calls.at(-1)?.[0]).toBe('pick up');
  fireEvent.keyDown(window, { key: 'p' });
  expect(pin).toHaveBeenCalledWith(
    expect.objectContaining({
      word: 'pick up',
      selection: { before: 'She', surfaceText: 'picked the book up', after: '.' },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'picked' }));
  expect(useVocabularyStore.getState().entries['en:picked']?.lookupCount).toBe(2);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(dismiss).toHaveBeenCalledOnce();
});
