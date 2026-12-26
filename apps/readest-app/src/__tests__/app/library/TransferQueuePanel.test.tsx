import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { transferManager } from '@/services/transferManager';
import { useTransferStore } from '@/store/transferStore';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (text: string) => text,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: null }),
}));

const createProvider = vi.hoisted(() => vi.fn());
const peekProvider = vi.hoisted(() => vi.fn());
vi.mock('@/services/sync/file/providerRegistry', () => ({
  peekFileSyncProvider: peekProvider,
  createFileSyncProvider: createProvider,
}));
const { default: TransferQueuePanel } = await import('@/app/library/components/TransferQueuePanel');

const localOnlyBook: Book = {
  hash: 'book-1',
  format: 'EPUB',
  title: 'Title',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 1000,
  downloadedAt: 1000,
};

const withSettings = (overrides: Partial<SystemSettings> = {}) =>
  useSettingsStore.setState({ settings: { version: 1, ...overrides } as SystemSettings });

beforeEach(() => {
  useTransferStore.setState({ transfers: {} });
  useLibraryStore.setState({ visibleLibrary: [localOnlyBook] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('book transfer overview', () => {
  it('groups by hash, scopes checks to matching titles, and keeps index files in history', async () => {
    withSettings({ googleDrive: { enabled: true } } as Partial<SystemSettings>);
    useLibraryStore.setState({
      visibleLibrary: [localOnlyBook, { ...localOnlyBook, title: 'Second', hash: 'book-2' }],
    });
    const store = useTransferStore.getState();
    store.setTransferStatus(
      store.addFileTransfer('gdrive', '/Readest/library.json', 'upload'),
      'completed',
    );
    store.setTransferStatus(
      store.addFileTransfer('gdrive', '/Readest/books/book-1/config.json', 'upload'),
      'completed',
    );
    const list = vi.fn(async () => [{ name: 'archive.epub', size: 200, isDirectory: false }]);
    const drive = { rootPath: '/', list };
    createProvider.mockResolvedValue(drive);
    peekProvider.mockReturnValue(drive);
    render(<TransferQueuePanel />);
    expect(screen.queryByText('library.json')).toBeNull();
    expect(screen.getAllByText('No record')).toHaveLength(3);
    expect(list).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SECOND' } });
    expect(screen.queryByText('Title')).toBeNull();
    fireEvent.click(screen.getByText('Check cloud'));
    expect(await screen.findByText('On cloud')).not.toBeNull();
    expect(screen.getByText('Missing')).not.toBeNull();
    expect(list).toHaveBeenCalledExactlyOnceWith('/Readest/books/book-2');
    fireEvent.click(screen.getByRole('button', { name: /Second/ }));
    expect(screen.queryByText('config.json')).toBeNull();
    fireEvent.click(screen.getByText('File history'));
    expect(screen.getByText('library.json')).not.toBeNull();
    expect(screen.getByText('config.json')).not.toBeNull();
    fireEvent.click(screen.getByText(/By book/));
    expect(screen.getByText('On cloud')).not.toBeNull();
    expect(list).toHaveBeenCalledTimes(1);
    peekProvider.mockReset();
  });
});

describe('generic provider transfer history', () => {
  beforeEach(() => useLibraryStore.setState({ visibleLibrary: [] }));
  it('shows token transport errors, then distinguishes recovery from an outstanding failure', () => {
    withSettings({} as Partial<SystemSettings>);
    const store = useTransferStore.getState();
    const add = () => store.addFileTransfer('gdrive', '/Readest/library.json', 'upload');
    store.setTransferStatus(
      add(),
      'failed',
      'error sending request for url (https://oauth2.googleapis.com/token)',
    );
    const view = render(<TransferQueuePanel />);
    expect(screen.getByText(/Unable to reach Google/)).not.toBeNull();
    view.unmount();
    store.setTransferStatus(add(), 'completed');
    render(<TransferQueuePanel />);
    expect(screen.getByText('Failed earlier, later succeeded')).not.toBeNull();
    expect(screen.queryByText('Clear Failed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
    expect(screen.queryByText('library.json')).toBeNull();
  });

  it('shows provider, file name and failure without unsupported queue controls', () => {
    withSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    const store = useTransferStore.getState();
    const id = store.addFileTransfer('s3', '/Readest/library.json', 'upload');
    store.setTransferStatus(id, 'failed', 'Offline');
    render(<TransferQueuePanel />);
    expect(screen.getByText('library.json')).not.toBeNull();
    expect(screen.getByText(/S3/)).not.toBeNull();
    expect(screen.getByText('Offline')).not.toBeNull();
    expect(screen.queryByLabelText('Retry')).toBeNull();
    expect(screen.queryByLabelText('Cancel')).toBeNull();
    expect(screen.queryByText('Retry All')).toBeNull();
    fireEvent.click(screen.getByText('Clear Failed'));
    expect(screen.queryByText('library.json')).toBeNull();
  });
});

describe('TransferQueuePanel Upload All', () => {
  it('is offered with an enabled file backend', () => {
    withSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    render(<TransferQueuePanel />);
    expect(screen.queryByLabelText('Upload All')).not.toBeNull();
  });

  it('is hidden while Books sync is off', () => {
    withSettings({ syncCategories: { book: false } } as Partial<SystemSettings>);
    render(<TransferQueuePanel />);
    expect(screen.queryByLabelText('Upload All')).toBeNull();
  });
});

describe('TransferQueuePanel Download All', () => {
  const cloudOnlyBook: Book = {
    ...localOnlyBook,
    hash: 'book-2',
    downloadedAt: null,
    uploadedAt: 1000,
  };

  it.each([
    'webdav',
    'googleDrive',
    's3',
    'onedrive',
    'icloud',
  ] as const)('queues cloud-only books with %s enabled', (provider) => {
    withSettings({ [provider]: { enabled: true } });
    useLibraryStore.setState({
      visibleLibrary: [
        cloudOnlyBook,
        localOnlyBook,
        { ...cloudOnlyBook, downloadedAt: 1000 },
        { ...cloudOnlyBook, hash: 'feed', url: 'feed://subscription' },
      ],
    });
    const queueDownload = vi.spyOn(transferManager, 'queueDownload').mockReturnValue('t-1');

    render(<TransferQueuePanel />);
    fireEvent.click(screen.getByLabelText('Download All'));

    expect(queueDownload).toHaveBeenCalledExactlyOnceWith(cloudOnlyBook, undefined, true);
  });

  it('is hidden when all providers are disabled', () => {
    withSettings({});
    useLibraryStore.setState({ visibleLibrary: [cloudOnlyBook] });
    render(<TransferQueuePanel />);
    expect(screen.queryByLabelText('Download All')).toBeNull();
  });

  // A library-wide download would otherwise toast "Book downloaded" once per
  // book for the whole run (#6418); the panel itself shows the progress.
  it('queues the downloads in the background', () => {
    withSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    useLibraryStore.setState({ visibleLibrary: [cloudOnlyBook] });
    const queueDownload = vi.spyOn(transferManager, 'queueDownload').mockReturnValue('t-1');

    render(<TransferQueuePanel />);
    fireEvent.click(screen.getByLabelText('Download All'));

    expect(queueDownload).toHaveBeenCalledWith(cloudOnlyBook, undefined, true);
  });
});
