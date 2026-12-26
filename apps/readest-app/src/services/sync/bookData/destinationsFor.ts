import { useSettingsStore } from '@/store/settingsStore';
import { resolveCloudSyncGate } from '@/services/sync/cloudSyncProvider';
import { createFileSyncProvider } from '@/services/sync/file/providerRegistry';
import { isSyncCategoryEnabled } from '@/services/sync/syncCategories';
import type { AppService } from '@/types/system';
import { createFileSyncDestination } from './fileSyncDestination';
import type { BookDataDestination } from './types';
export const getBookDataDestinations = async (
  _appService: AppService,
  _bookHash: string,
): Promise<BookDataDestination[]> => {
  if (!isSyncCategoryEnabled('book_data')) return [];
  const settings = useSettingsStore.getState().settings;
  const gate = resolveCloudSyncGate(settings);
  const destinations: BookDataDestination[] = [];

  for (const backend of gate.backends) {
    const provider = await createFileSyncProvider(backend, settings).catch(() => null);
    if (provider) destinations.push(createFileSyncDestination(backend, provider));
  }

  return destinations;
};
export const hasBookDataDestination = (_bookHash: string): boolean =>
  isSyncCategoryEnabled('book_data') &&
  resolveCloudSyncGate(useSettingsStore.getState().settings).backends.length > 0;
