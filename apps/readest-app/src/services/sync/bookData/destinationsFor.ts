import { useSettingsStore } from '@/store/settingsStore';
import { resolveCloudSyncGate } from '@/services/sync/cloudSyncProvider';
import { isSyncCategoryEnabled } from '@/services/sync/syncCategories';
import type { AppService } from '@/types/system';
import type { BookDataDestination } from './types';

export const getBookDataDestinations = async (
  _appService: AppService,
  _bookHash: string,
): Promise<BookDataDestination[]> => {
  if (!isSyncCategoryEnabled('book_data')) return [];
  const { backends } = resolveCloudSyncGate(useSettingsStore.getState().settings);
  if (!backends.length) return [];

  const [{ createFileSyncProvider, peekFileSyncProvider }, { createFileSyncDestination }] =
    await Promise.all([
      import('@/services/sync/file/providerRegistry'),
      import('./fileSyncDestination'),
    ]);
  const destinations: BookDataDestination[] = [];

  for (const backend of backends) {
    if (!isSyncCategoryEnabled('book_data')) return [];
    const settings = useSettingsStore.getState().settings;
    if (!resolveCloudSyncGate(settings).backends.includes(backend)) continue;
    const provider = await createFileSyncProvider(backend, settings).catch(() => null);
    if (!provider) continue;
    const isCurrent = () => {
      const latest = useSettingsStore.getState().settings;
      return (
        isSyncCategoryEnabled('book_data') &&
        resolveCloudSyncGate(latest).backends.includes(backend) &&
        peekFileSyncProvider(backend, latest) === provider
      );
    };
    destinations.push(createFileSyncDestination(backend, provider, isCurrent));
  }

  return destinations.filter((dest) => dest.isCurrent?.() !== false);
};

export const hasBookDataDestination = (_bookHash: string): boolean =>
  isSyncCategoryEnabled('book_data') &&
  resolveCloudSyncGate(useSettingsStore.getState().settings).backends.length > 0;
