// @vitest-environment happy-dom
import { readFlowState } from '@/services/sync/dataFlow/log';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { SystemSettings } from '@/types/settings';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';

/**
 * The manual "Sync now" must keep the provider health surfaces honest: the
 * Cloud Sync chooser row and the SettingsMenu sync row read
 * `lastErrorByKind`, so a completed manual run has to clear a stale error
 * (server restarted, sync works again → "Sync failed" must not stick) and a
 * failed one has to record it.
 */

const syncLibrary = vi.fn();
const { syncEntities } = vi.hoisted(() => ({ syncEntities: vi.fn(async () => ({})) }));
vi.mock('@/services/sync/file/entityBridge', () => ({
  syncLocalFirstEntitiesWithStore: syncEntities,
}));
const { syncFonts } = vi.hoisted(() => ({ syncFonts: vi.fn(async () => {}) }));
vi.mock('@/services/sync/file/fonts', () => ({ syncFonts }));

vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div role='dialog'>{children}</div> : null,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => ({ loadLibraryBooks: async () => [] }) },
    appService: null,
  }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/services/sync/file/providerRegistry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/sync/file/providerRegistry')>();
  return { ...actual, createFileSyncProvider: vi.fn(async () => ({}) as never) };
});

vi.mock('@/services/sync/file/appLocalStore', () => ({
  createAppLocalStore: vi.fn(() => ({}) as never),
}));

vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: vi.fn(function (this: Record<string, unknown>) {
    this['syncLibrary'] = syncLibrary;
  }),
}));

import FileSyncForm from '@/components/settings/integrations/FileSyncForm';

const stored = {
  enabled: true,
  deviceId: 'd1',
  strategy: 'silent' as const,
  syncBooks: false,
};

const renderForm = () =>
  render(<FileSyncForm kind='webdav' stored={stored} persist={vi.fn(async () => {})} />);

beforeEach(() => {
  vi.clearAllMocks();
  syncLibrary.mockResolvedValue({ booksSynced: 1, failures: 0, totalBooks: 1, failedBooks: [] });
  useSettingsStore.setState({
    settings: { webdav: stored } as unknown as SystemSettings,
  } as never);
  useLibraryStore.setState({ library: [], libraryLoaded: true } as never);
  useFileSyncStore.setState({
    byKind: {},
    activeKind: null,
    lastErrorByKind: {},
  });
});

afterEach(() => {
  cleanup();
});

describe('FileSyncForm — Sync now health reporting', () => {
  test('shows a recent failure above the previous sync time without exposing provider errors', () => {
    useFileSyncStore.getState().setLastError('gdrive', 'private provider details');
    render(
      <FileSyncForm
        kind='gdrive'
        stored={{ ...stored, lastSyncedAt: Date.now() }}
        persist={vi.fn()}
      />,
    );
    expect(screen.queryByText('Sync failed')).not.toBeNull();
    expect(screen.queryByText('Last synced {{time}}')).not.toBeNull();
    expect(screen.queryByText('Synced {{time}}')).toBeNull();
    expect(screen.queryByText('private provider details')).toBeNull();
  });

  test('a retry shows its progress instead of the earlier failure', () => {
    const sync = useFileSyncStore.getState();
    sync.setLastError('webdav', 'offline');
    sync.beginSync('webdav', 'Checking books');
    renderForm();
    expect(screen.queryByText('Checking books')).not.toBeNull();
    expect(screen.queryByText('Sync failed')).toBeNull();
    expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  test('a different provider failing does not hide a successful sync', () => {
    useFileSyncStore.getState().setLastError('gdrive', 'offline');
    render(
      <FileSyncForm
        kind='webdav'
        stored={{ ...stored, lastSyncedAt: Date.now() }}
        persist={vi.fn()}
      />,
    );
    expect(screen.queryByText('Synced {{time}}')).not.toBeNull();
    expect(screen.queryByText('Sync failed')).toBeNull();
  });

  test('passes the selected direction and reports entity failure without stamping success', async () => {
    syncEntities.mockRejectedValueOnce(new Error('Local-first sync failed.'));
    const persist = vi.fn(async () => {});
    render(
      <FileSyncForm kind='webdav' stored={{ ...stored, strategy: 'receive' }} persist={persist} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(syncEntities).toHaveBeenCalledOnce());
    expect(syncEntities.mock.calls[0]).toEqual([
      expect.anything(),
      expect.anything(),
      false,
      'webdav',
      'receive',
    ]);
    expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBe('Local-first sync failed.');
    expect(persist).not.toHaveBeenCalled();
  });
  test('a completed run clears a stale lastError', async () => {
    useFileSyncStore.getState().setLastError('webdav', 'server unreachable');
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => {
      expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBeNull();
    });
    expect(syncLibrary).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sync failed')).toBeNull();
    // Mutex released.
    expect(useFileSyncStore.getState().byKind.webdav?.isSyncing ?? false).toBe(false);
  });

  test('Sync now syncs custom fonts too, and a font failure is not a sync error (#7793)', async () => {
    syncFonts.mockRejectedValueOnce(new Error('font upload failed'));
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => expect(syncFonts).toHaveBeenCalledTimes(1));
    expect((syncFonts.mock.calls[0] as unknown[])[2]).toBe('silent');
    await waitFor(() => expect(useFileSyncStore.getState().byKind.webdav?.isSyncing).toBe(false));
    expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBeNull();
  });

  test('Sync now reports what moved to Data Flow', async () => {
    localStorage.clear();
    syncLibrary.mockResolvedValueOnce({
      booksSynced: 1,
      failures: 0,
      totalBooks: 1,
      failedBooks: [],
      configsUploaded: 2,
    });
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => {
      expect(readFlowState().totals['webdav:push:progress']?.count).toBe(2);
    });
  });

  test('a failed Sync now reaches Data Flow', async () => {
    localStorage.clear();
    syncLibrary.mockRejectedValueOnce(new Error('boom'));
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => {
      expect(readFlowState().entries[0]).toMatchObject({ connector: 'webdav', error: 'boom' });
    });
  });

  test('a failed run records lastError for the health surfaces', async () => {
    syncLibrary.mockRejectedValueOnce(new Error('boom'));
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => {
      expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBe('boom');
    });
    expect(useFileSyncStore.getState().byKind.webdav?.isSyncing ?? false).toBe(false);
  });
});

test.each([
  { failures: 1, indexPushFailed: false },
  { failures: 0, indexPushFailed: true },
])('records incomplete results as a sync error and does not stamp success: %j', async (failure) => {
  const persist = vi.fn(async () => {});
  syncLibrary.mockResolvedValueOnce({
    booksSynced: 1,
    totalBooks: 2,
    failedBooks: [{ hash: 'a', title: 'Failed PDF', phase: 'upload-file', reason: 'HTTP 507' }],
    ...failure,
  });
  render(<FileSyncForm kind='webdav' stored={stored} persist={persist} />);
  fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
  await waitFor(() => expect(useFileSyncStore.getState().byKind.webdav?.isSyncing).toBe(false));
  expect(persist).not.toHaveBeenCalled();
  expect(useFileSyncStore.getState().lastErrorByKind.webdav).toMatch(/HTTP 507/);
});

test('renders Sync Custom Fonts checked by default and persists toggle changes', () => {
  const persist = vi.fn(async () => {});
  render(<FileSyncForm kind='webdav' stored={stored} persist={persist} />);

  const toggle = screen.getByRole('checkbox', { name: /Sync Custom Fonts/ }) as HTMLInputElement;
  expect(toggle.checked).toBe(true);

  fireEvent.click(toggle);
  expect(persist).toHaveBeenCalledWith({ syncFonts: false });
});

test('Sync now skips custom font sync when syncFonts is false', async () => {
  render(
    <FileSyncForm
      kind='webdav'
      stored={{ ...stored, syncFonts: false }}
      persist={vi.fn(async () => {})}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

  await waitFor(() => expect(useFileSyncStore.getState().byKind.webdav?.isSyncing).toBe(false));
  expect(syncLibrary).toHaveBeenCalledTimes(1);
  expect(syncFonts).not.toHaveBeenCalled();
});
