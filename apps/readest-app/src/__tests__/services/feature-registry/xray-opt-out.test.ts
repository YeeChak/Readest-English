import { expect, it, vi } from 'vitest';
import { setFeatureEnabled } from '@/services/features/registry';
import { updateXRay } from '@/services/xray/xrayService';

const getAppService = vi.hoisted(() => vi.fn());
vi.mock('@/services/environment', () => ({
  default: { getAppService },
  isTauriAppPlatform: () => false,
}));
vi.mock('@/services/dictionaries/providers/contextProvider', () => ({
  isAIAvailable: () => true,
  getAITranslator: async () => ({ model: 'test' }),
}));
vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: { getState: () => ({ settings: {} }) },
}));
vi.mock('@/store/readerProgressStore', () => ({ getBookProgress: () => ({ location: 'page' }) }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: { getState: () => ({ getBookData: () => ({ book: {}, bookDoc: {} }) }) },
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: { getState: () => ({ getViewSettings: () => ({}) }) },
}));

it('stops an X-Ray update already waiting for the translator when disabled', async () => {
  setFeatureEnabled('xray', true);
  const pending = updateXRay('test', { wholeBatches: true });
  setFeatureEnabled('xray', false);
  await pending;
  expect(getAppService).not.toHaveBeenCalled();
});
