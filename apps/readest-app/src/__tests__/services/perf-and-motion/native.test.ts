import { expect, test, vi } from 'vitest';
import {
  lookupViaNativeEngine,
  tryOpenNativeStarDict,
} from '@/services/dictionaries/stardictReader';
import * as engine from '@/services/dictionaries/nativeDictEngine';
vi.mock('@/services/dictionaries/nativeDictEngine', () => ({
  isNativeDictEngineAvailable: vi.fn(() => true),
  openNativeStarDict: vi.fn(async () => ({})),
  lookupNativeDict: vi.fn(),
  closeNativeDict: vi.fn(async () => true),
}));
test('only a local path on Tauri opens a handle, native misses and errors fall back', async () => {
  const fallback = vi.fn(async () => undefined);
  expect(await tryOpenNativeStarDict()).toBeNull();
  vi.mocked(engine.isNativeDictEngineAvailable).mockReturnValueOnce(false);
  expect(await tryOpenNativeStarDict('/test.ifo')).toBeNull();
  expect(engine.openNativeStarDict).not.toHaveBeenCalled();
  const handle = await tryOpenNativeStarDict('/test.ifo');
  expect(handle).toBeTruthy();
  const entry = { headword: 'book', definition: 'volume', format: 'm' };
  vi.mocked(engine.lookupNativeDict)
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('closed'));
  expect(await lookupViaNativeEngine(handle, 'book', fallback)).toEqual(entry);
  expect(fallback).not.toHaveBeenCalled();
  await lookupViaNativeEngine(handle, 'missing', fallback);
  await lookupViaNativeEngine(handle, 'closed', fallback);
  await lookupViaNativeEngine(null, 'web', fallback);
  expect(fallback).toHaveBeenCalledTimes(3);
  await handle?.close();
  expect(engine.closeNativeDict).toHaveBeenCalledTimes(1);
});
