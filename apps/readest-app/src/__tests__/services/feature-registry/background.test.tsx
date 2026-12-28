import { act, renderHook } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { useOPDSSubscriptions } from '@/hooks/useOPDSSubscriptions';
import { useXRayAutoUpdate } from '@/app/reader/hooks/useXRayAutoUpdate';
import { useXRayNames } from '@/app/reader/hooks/useXRayNames';
import { useReadwiseSync } from '@/app/reader/hooks/useReadwiseSync';
import { setFeatureEnabled } from '@/services/features/registry';
import { syncBookXRay, getBookXRay, updateXRay } from '@/services/xray/xrayService';
import type { FoliateView } from '@/types/view';

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: {}, envConfig: {} };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => String }));
vi.mock('@/store/libraryStore', () => ({ useLibraryStore: () => true }));
vi.mock('@/store/settingsStore', async () => {
  const { create } = await import('zustand');
  return {
    useSettingsStore: create(() => ({
      settings: {
        opdsCatalogs: [{ id: 'test', autoDownload: true }],
        readwise: { enabled: true, accessToken: 'fixture' },
      },
    })),
  };
});
vi.mock('@/store/bookDataStore', async () => {
  const { create } = await import('zustand');
  return {
    useBookDataStore: create(() => ({
      getConfig: () => ({ booknotes: [{ id: 'pending', updatedAt: 2 }] }),
    })),
    useBookConfig: () => undefined,
  };
});
vi.mock('@/store/customDictionaryStore', () => ({ useCustomDictionaryStore: () => true }));
vi.mock('@/store/readerStore', () => ({ useReaderStore: () => true }));
vi.mock('@/services/xray/xrayService', () => ({
  syncBookXRay: vi.fn(),
  updateXRay: vi.fn(),
  useXRaySpoilerFree: () => false,
  useXRayStore: () => 0,
  isXRayAvailable: () => true,
  getBookXRay: vi.fn(async () => null),
}));
vi.mock('@/utils/cover', () => ({ getPublicCoverUrl: vi.fn() }));
vi.mock('@/services/sync/dataFlow/log', () => ({ recordFlow: vi.fn() }));
vi.mock('@/app/reader/utils/xrayNames', () => ({ markXRayNames: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
});

it('stops subscription checks, highlight sync and X-Ray work on live opt-out', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const getContents = vi.fn(() => []);
  const view = Object.assign(new EventTarget(), {
    renderer: { getContents },
  }) as unknown as FoliateView;
  const baseline = vi.getTimerCount();
  const { unmount } = renderHook(() => {
    useOPDSSubscriptions();
    useReadwiseSync('book');
    useXRayAutoUpdate('book', 'location');
    useXRayNames('book', view, 'location', 0);
  });
  vi.advanceTimersByTime(1);
  expect(vi.getTimerCount()).toBe(baseline);
  expect(getBookXRay).not.toHaveBeenCalled();
  expect(syncBookXRay).not.toHaveBeenCalled();
  expect(getContents).not.toHaveBeenCalled();
  const ids = ['opds', 'readwise', 'xray'] as const;
  ids.forEach((id, i) => {
    act(() => setFeatureEnabled(id, true));
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(baseline + i + 1);
  });
  expect(syncBookXRay).toHaveBeenCalledOnce();
  expect(getBookXRay).toHaveBeenCalledOnce();
  act(() => {
    for (const id of ids) setFeatureEnabled(id, false);
  });
  vi.advanceTimersByTime(1);
  expect(vi.getTimerCount()).toBe(baseline);
  act(() => {
    vi.advanceTimersByTime(600000);
  });
  expect(updateXRay).not.toHaveBeenCalled();
  unmount();
});
