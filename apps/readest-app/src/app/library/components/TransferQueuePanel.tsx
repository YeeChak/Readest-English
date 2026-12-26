import clsx from 'clsx';
import BookTransferList from './BookTransferList';
import React, { useState } from 'react';
import {
  MdClose,
  MdRefresh,
  MdPause,
  MdPlayArrow,
  MdCloudUpload,
  MdCloudDownload,
  MdCheckCircle,
  MdError,
  MdCancel,
  MdDeleteSweep,
} from 'react-icons/md';
import { useTransferQueue } from '@/hooks/useTransferQueue';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import {
  getActiveFileSyncBackends,
  cloudProviderDisplayName,
} from '@/services/sync/cloudSyncProvider';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { isBookOrbitSyncedBook } from '@/services/bookorbit/librarySync';
import {
  TransferItem,
  TransferStatus,
  isFailedLikeTransfer,
  isDriveTokenConnectionFailure,
  useTransferStore,
} from '@/store/transferStore';

const formatBytes = (bytes: number): string => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

// A left-to-right isolate (LRI ... PDI), as in utils/book.ts formatBytes: in
// RTL text the bidi algorithm otherwise draws "1.2 MB/s" as "s/MB 1.2".
const formatSpeed = (bytesPerSec: number): string => {
  return `\u2066${formatBytes(bytesPerSec)}/s\u2069`;
};

const formatDateTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();

  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (isToday) {
    return timeStr;
  } else {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + timeStr;
  }
};

const StatusIcon: React.FC<{
  status: TransferStatus;
  type: 'upload' | 'download' | 'delete';
  size: number;
}> = ({ status, type, size }) => {
  switch (status) {
    case 'completed':
      return <MdCheckCircle className='text-success' size={size} />;
    case 'failed':
      return <MdError className='text-error' size={size} />;
    case 'cancelled':
      return <MdCancel className='text-warning' size={size} />;
    case 'in_progress':
    case 'pending':
    default:
      return type === 'upload' ? (
        <MdCloudUpload className='text-primary' size={size} />
      ) : type === 'delete' ? (
        <MdDeleteSweep className='text-primary' size={size} />
      ) : (
        <MdCloudDownload className='text-primary' size={size} />
      );
  }
};

const TransferItemRow: React.FC<{
  transfer: TransferItem;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  iconSize: number;
}> = ({ transfer, onCancel, onRetry, iconSize }) => {
  const _ = useTranslation();

  const completedLabel = {
    upload: _('Uploaded'),
    download: _('Downloaded'),
    delete: _('Deleted'),
  };

  return (
    <div className='hover:bg-base-200 flex items-center gap-3 rounded-lg p-3'>
      {transfer.recoveredAt != null ? (
        <MdRefresh className='text-base-content/50' size={iconSize} />
      ) : (
        <StatusIcon status={transfer.status} type={transfer.type} size={iconSize} />
      )}

      <div className='min-w-0 flex-1'>
        <div className='truncate font-medium' title={transfer.filePath}>
          {transfer.bookTitle}
        </div>
        <div className='text-base-content/70 [overflow-wrap:anywhere] text-xs'>
          {(transfer.provider || transfer.type !== 'download') && (
            <>
              {transfer.provider && cloudProviderDisplayName(transfer.provider)}
              {' · '}
            </>
          )}
          {transfer.status === 'in_progress' && (
            <>
              {transfer.progress >= 0
                ? `${Math.round(transfer.progress)}% - ${formatSpeed(transfer.transferSpeed)}`
                : transfer.type === 'upload'
                  ? _('Uploading')
                  : transfer.type === 'delete'
                    ? _('Delete')
                    : _('Downloading')}
            </>
          )}
          {transfer.status === 'pending' && transfer.error && (
            <span className='text-warning'>{transfer.error}</span>
          )}
          {transfer.status === 'pending' && !transfer.error && _('Waiting...')}
          {transfer.status === 'failed' &&
            (transfer.recoveredAt != null ? (
              <span title={transfer.error}>{_('Failed earlier, later succeeded')}</span>
            ) : (
              <span className='text-error' title={transfer.error}>
                {isDriveTokenConnectionFailure(transfer)
                  ? _(
                      'Unable to reach Google authorization service. Check your network and sync again.',
                    )
                  : transfer.error || _('Failed')}
              </span>
            ))}
          {transfer.status === 'completed' && (completedLabel[transfer.type] || _('Completed'))}
          {transfer.status === 'cancelled' &&
            (transfer.cancelReason === 'policy'
              ? `${_('Cancelled')} · ${_('Cloud provider switched')}`
              : _('Cancelled'))}
          {' · '}
          {formatDateTime(transfer.completedAt || transfer.startedAt || transfer.createdAt)}
        </div>

        {transfer.status === 'in_progress' && transfer.progress >= 0 && (
          <div className='bg-base-300 mt-1 h-1.5 w-full overflow-hidden rounded-full'>
            <div
              className='bg-primary h-full motion-safe:not-eink:transition-[width]'
              style={{ width: `${transfer.progress}%` }}
            />
          </div>
        )}
      </div>

      <div className='flex items-center gap-1'>
        {transfer.kind !== 'file' && isFailedLikeTransfer(transfer) && (
          <button
            onClick={() => onRetry(transfer.id)}
            className='btn btn-ghost btn-sm btn-circle'
            aria-label={_('Retry')}
          >
            <MdRefresh size={iconSize} />
          </button>
        )}
        {transfer.kind !== 'file' && ['pending', 'in_progress'].includes(transfer.status) && (
          <button
            onClick={() => onCancel(transfer.id)}
            className='btn btn-ghost btn-sm btn-circle'
            aria-label={_('Cancel')}
          >
            <MdClose size={iconSize} />
          </button>
        )}
      </div>
    </div>
  );
};

type FilterType = 'all' | 'active' | 'completed' | 'failed';

const TransferQueuePanel: React.FC = () => {
  const _ = useTranslation();
  const iconSize = useResponsiveSize(18);
  const setIsOpen = useTransferStore((state) => state.setIsTransferQueueOpen);
  const visibleLibrary = useLibraryStore((state) => state.visibleLibrary);
  const {
    transfers,
    stats,
    isQueuePaused,
    cancelTransfer,
    retryTransfer,
    retryAllFailed,
    pauseQueue,
    resumeQueue,
    clearCompleted,
    clearFailed,
    clearPending,
    queueUpload,
    queueDownload,
  } = useTransferQueue();

  const [filter, setFilter] = useState<FilterType>('all');
  const [byBook, setByBook] = useState(true);

  const onClose = () => setIsOpen(false);
  const divRef = useKeyDownActions({ onCancel: onClose, onConfirm: onClose });

  const settings = useSettingsStore((state) => state.settings);
  const providers = getActiveFileSyncBackends(settings);
  const uploadAllowed = providers.length > 0;
  const books = visibleLibrary.filter((book) => !isFeedBook(book) && !isBookOrbitSyncedBook(book));
  const canGroup = uploadAllowed && books.length > 0;
  const grouped = canGroup && byBook;

  // Feed books are fileless (#5307): sweeping them into "Upload All" only fills
  // the queue with transfers that can never resolve a source.
  const booksToUpload = books.filter((book) => book.downloadedAt && !book.uploadedAt);
  const booksToDownload = uploadAllowed
    ? visibleLibrary.filter((book) => book.uploadedAt && !book.downloadedAt && !isFeedBook(book))
    : [];

  const handleUploadAll = () => {
    booksToUpload.forEach((book) => queueUpload(book));
  };

  const handleDownloadAll = () => {
    // Background: a library-wide download must not toast once per book (#6418).
    booksToDownload.forEach((book) => queueDownload(book, undefined, true));
  };

  const renderRow = (transfer: TransferItem) => (
    <TransferItemRow
      key={transfer.id}
      transfer={transfer}
      onCancel={cancelTransfer}
      onRetry={retryTransfer}
      iconSize={iconSize}
    />
  );
  const filteredTransfers = transfers
    .filter((t) => {
      if (grouped) return true;
      switch (filter) {
        case 'active':
          return ['pending', 'in_progress'].includes(t.status);
        case 'completed':
          return t.status === 'completed';
        case 'failed':
          return isFailedLikeTransfer(t);
        default:
          return true;
      }
    })
    .sort((a, b) => {
      // Active jobs first. Show history in time order, including recovered failures.
      const priority = (t: TransferItem) =>
        t.status === 'in_progress'
          ? 0
          : t.status === 'pending'
            ? 1
            : isFailedLikeTransfer(t)
              ? 2
              : 3;
      const statusDiff = priority(a) - priority(b);
      if (statusDiff !== 0) return statusDiff;
      return (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt);
    });

  const filterLabels: Record<FilterType, string> = {
    all: _('All'),
    active: _('Active'),
    completed: _('Completed'),
    failed: _('Failed'),
  };

  return (
    <div className='fixed inset-0 z-50 flex items-center justify-center'>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        data-capture-blocking-overlay='true'
        className='absolute inset-0 bg-black/50'
        onClick={onClose}
      />
      <div
        ref={divRef}
        className={clsx(
          'modal-box transfer-panel bg-base-100 relative flex max-h-[85%] min-h-[65%] w-[95%] flex-col rounded-2xl p-0 shadow-xl',
          'min-w-64 max-w-xl overflow-hidden',
        )}
      >
        {/* Header */}
        <div className='border-base-content/10 flex flex-wrap items-center justify-between gap-1 border-b px-4 py-3'>
          <h2 className='text-lg font-semibold'>{_('Cloud File Transfers')}</h2>
          <div className='ms-auto flex flex-wrap items-center gap-1 tabular-nums'>
            {uploadAllowed && booksToUpload.length > 0 && (
              <button
                onClick={handleUploadAll}
                className='btn btn-ghost btn-sm gap-1'
                title={_('Upload All')}
                aria-label={_('Upload All')}
              >
                <MdCloudUpload size={iconSize} />
                <span className='text-xs'>{booksToUpload.length}</span>
              </button>
            )}
            {booksToDownload.length > 0 && (
              <button
                onClick={handleDownloadAll}
                className='btn btn-ghost btn-sm gap-1'
                title={_('Download All')}
                aria-label={_('Download All')}
              >
                <MdCloudDownload size={iconSize} />
                <span className='text-xs'>{booksToDownload.length}</span>
              </button>
            )}
            <button
              onClick={isQueuePaused ? resumeQueue : pauseQueue}
              className='btn btn-ghost btn-sm btn-circle'
              title={isQueuePaused ? _('Resume Transfers') : _('Pause Transfers')}
              aria-label={isQueuePaused ? _('Resume Transfers') : _('Pause Transfers')}
            >
              {isQueuePaused ? <MdPlayArrow size={iconSize} /> : <MdPause size={iconSize} />}
            </button>
            <button
              onClick={onClose}
              className='btn btn-ghost btn-sm btn-circle'
              title={_('Close')}
              aria-label={_('Close')}
            >
              <MdClose size={iconSize} />
            </button>
          </div>
        </div>

        {canGroup && (
          <div className='ui-switcher mx-4 mt-3 flex text-sm'>
            <button
              className={clsx('flex-1', grouped && 'eink-bordered font-semibold')}
              aria-pressed={grouped}
              onClick={() => setByBook(true)}
            >
              {_('By book')} · {books.length}
            </button>
            <button
              className={clsx('flex-1', !grouped && 'eink-bordered font-semibold')}
              aria-pressed={!grouped}
              onClick={() => setByBook(false)}
            >
              {_('File history')}
              {stats.failed > 0 && (
                <span className='text-error'>
                  {' '}
                  · {_('Failed')} {stats.failed}
                </span>
              )}
            </button>
          </div>
        )}
        {grouped ? (
          <BookTransferList
            providers={providers}
            books={books}
            transfers={filteredTransfers}
            renderRow={renderRow}
            formatTime={formatDateTime}
          />
        ) : (
          <>
            {/* Stats bar */}
            <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-3 text-xs tabular-nums text-base-content/75'>
              <span>
                {_('Active')}: {stats.active}
              </span>
              <span>
                {_('Pending')}: {stats.pending}
              </span>
              <span>
                {_('Completed')}: {stats.completed}
              </span>
              <span>
                {_('Failed')}: {stats.failed}
              </span>
            </div>

            {/* Filter tabs */}
            <div className='flex flex-wrap gap-1 border-b border-base-content/10 px-3 py-2'>
              {(['all', 'active', 'completed', 'failed'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={clsx(
                    'min-h-9 flex-1 rounded-lg px-2 text-sm pointer-coarse:min-h-11',
                    filter === f
                      ? 'ui-current eink-bordered font-semibold'
                      : 'hover:bg-base-content/5',
                  )}
                >
                  {filterLabels[f]}
                </button>
              ))}
            </div>

            {/* Transfer list */}
            <div className='flex-1 overflow-y-auto p-2'>
              {filteredTransfers.length === 0 ? (
                <div className='text-base-content/60 py-8 text-center'>{_('No transfers')}</div>
              ) : (
                filteredTransfers.map(renderRow)
              )}
            </div>

            {/* Footer actions */}
            <div className='border-base-content/10 flex flex-wrap items-center justify-evenly gap-1 border-t p-2'>
              {transfers.some(
                (transfer) => transfer.kind !== 'file' && isFailedLikeTransfer(transfer),
              ) && (
                <button onClick={retryAllFailed} className='btn btn-ghost btn-sm gap-1'>
                  <MdRefresh size={iconSize - 2} />
                  {_('Retry All')}
                </button>
              )}
              {stats.pending > 0 && (
                <button onClick={clearPending} className='btn btn-ghost btn-sm gap-1'>
                  <MdDeleteSweep size={iconSize - 2} />
                  {_('Clear Pending')}
                </button>
              )}
              {stats.completed > 0 && (
                <button onClick={clearCompleted} className='btn btn-ghost btn-sm gap-1'>
                  <MdDeleteSweep size={iconSize - 2} />
                  {_('Clear Completed')}
                </button>
              )}
              {stats.failed > 0 && (
                <button onClick={clearFailed} className='btn btn-ghost btn-sm gap-1'>
                  <MdDeleteSweep size={iconSize - 2} />
                  {_('Clear Failed')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default TransferQueuePanel;
