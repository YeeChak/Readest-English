import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MdExpandMore, MdSearch, MdCloudDone } from 'react-icons/md';
import BookCover from '@/components/BookCover';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { isFailedLikeTransfer, type TransferItem } from '@/store/transferStore';
import {
  cloudProviderDisplayName,
  type CloudSyncProviderKind,
} from '@/services/sync/cloudSyncProvider';
import {
  buildBookDirPath,
  SYNC_BOOK_CONFIG_FILE,
  SYNC_BOOK_COVER_FILE,
} from '@/services/sync/file/layout';
import { EXTS } from '@/libs/document';
import {
  createFileSyncProvider,
  peekFileSyncProvider,
} from '@/services/sync/file/providerRegistry';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { Book } from '@/types/book';

type Part = 'book' | 'config' | 'cover';
type Check = { at: number; files?: Record<Part, boolean> };
// Follow the connection lifetime, including account switches. Never persist
// another account's observations or credentials in the library.
const observations = new WeakMap<FileSyncProvider, Map<string, Check>>();
const PAGE_SIZE = 20;
const time = (row: TransferItem) => row.completedAt ?? row.createdAt;
const active = (row: TransferItem) => row.status === 'pending' || row.status === 'in_progress';
const bookPath = /(?:^|\/)Readest\/books\/([^/]+)(?:\/(.*))?$/;

function groupTransfers(rows: TransferItem[], provider: CloudSyncProviderKind, single: boolean) {
  const groups = new Map<string, TransferItem[]>();
  for (const row of rows) {
    if (row.provider !== provider && !(single && !row.provider && row.kind === 'book')) continue;
    const hash = row.kind === 'book' ? row.bookHash : row.filePath?.match(bookPath)?.[1];
    if (!hash) continue;
    const group = groups.get(hash) ?? [];
    group.push(row);
    groups.set(hash, group);
  }
  return groups;
}

const partOf = (row: TransferItem, book: Book): Part | undefined => {
  if (row.kind === 'book') return 'book';
  const name = row.filePath?.match(bookPath)?.[2];
  if (name === SYNC_BOOK_CONFIG_FILE) return 'config';
  if (name === SYNC_BOOK_COVER_FILE) return 'cover';
  if (name && !name.includes('/') && name.toLowerCase().endsWith('.' + EXTS[book.format]))
    return 'book';
  return undefined;
};

interface Props {
  books: Book[];
  transfers: TransferItem[];
  providers: CloudSyncProviderKind[];
  renderRow: (row: TransferItem) => ReactNode;
  formatTime: (at: number) => string;
}

export default function BookTransferList({
  books,
  transfers,
  providers,
  renderRow,
  formatTime,
}: Props) {
  const _ = useTranslation();
  const [selected, setSelected] = useState(providers[0]!);
  const provider = providers.includes(selected) ? selected : providers[0]!;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState('');
  const connection = useSettingsStore((s) => peekFileSyncProvider(provider, s.settings));
  const checks = connection && observations.get(connection);
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const [, redraw] = useState(0);
  const [checking, setChecking] = useState(false);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );
  const groups = groupTransfers(transfers, provider, providers.length === 1);
  const search = query.trim().toLowerCase();
  const matches = books
    .filter((b) => !search || (b.title + ' ' + b.author).toLowerCase().includes(search))
    .map((book) => {
      const rows = groups.get(book.hash) ?? [];
      const latest = rows.reduce((t, row) => Math.max(t, time(row)), 0);
      const rank = rows.some(active) ? 0 : rows.some(isFailedLikeTransfer) ? 1 : 2;
      return { book, rows, latest, rank };
    })
    .sort((a, b) => a.rank - b.rank || b.latest - a.latest);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = matches.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  // Read folder metadata only, on demand. Limit concurrent calls and stop
  // starting requests as soon as the panel is closed or the source changes.
  const verify = async () => {
    const id = ++run.current;
    setChecking(true);
    const pending = [...visible];
    setUnavailable(new Set());
    try {
      const drive = await createFileSyncProvider(provider, useSettingsStore.getState().settings);
      if (!drive) throw new Error('Provider unavailable');
      const results = observations.get(drive) ?? new Map<string, Check>();
      observations.set(drive, results);
      const worker = async () => {
        while (run.current === id) {
          const next = pending.shift();
          if (!next) return;
          const { book } = next;
          const check: Check = { at: Date.now() };
          try {
            const entries = await drive.list(buildBookDirPath(drive.rootPath, book.hash));
            const files = entries.filter((e) => !e.isDirectory && e.size !== 0).map((e) => e.name);
            check.files = {
              book: files.some((name) => name.toLowerCase().endsWith('.' + EXTS[book.format])),
              config: files.includes(SYNC_BOOK_CONFIG_FILE),
              cover: files.includes(SYNC_BOOK_COVER_FILE),
            };
          } catch {
            // A failed probe is distinct from a successful empty directory listing.
          }
          if (run.current === id) {
            results.set(book.hash, check);
            redraw((n) => n + 1);
          }
        }
      };
      await Promise.all([worker(), worker()]);
    } catch {
      if (run.current === id) setUnavailable(new Set(visible.map(({ book }) => book.hash)));
    } finally {
      if (run.current === id) setChecking(false);
    }
  };

  return (
    <>
      <div className='border-base-content/10 flex flex-wrap items-center gap-2 border-b px-4 py-3'>
        <label className='bg-base-content/5 focus-within:ring-1 focus-within:ring-base-content/50 flex min-w-32 flex-1 items-center gap-1 rounded-lg px-2 py-2'>
          <MdSearch size={18} className='shrink-0 opacity-60' />
          <input
            type='search'
            className='min-w-0 flex-1 bg-transparent text-sm outline-none'
            aria-label={_('Search Books')}
            placeholder={_('Search Books...')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        {providers.length > 1 ? (
          <select
            className='select select-sm w-auto'
            aria-label={_('Cloud storage')}
            value={provider}
            onChange={(e) => {
              run.current++;
              setChecking(false);
              setSelected(e.target.value as CloudSyncProviderKind);
              setPage(0);
              setUnavailable(new Set());
            }}
          >
            {providers.map((p) => (
              <option key={p} value={p}>
                {cloudProviderDisplayName(p)}
              </option>
            ))}
          </select>
        ) : (
          <span className='text-base-content/65 text-xs'>{cloudProviderDisplayName(provider)}</span>
        )}
        <button
          className='btn btn-sm btn-ghost text-primary'
          disabled={checking || !visible.length}
          onClick={verify}
        >
          <MdCloudDone size={17} />
          {checking ? _('Checking…') : pages > 1 ? _('Check this page') : _('Check cloud')}
        </button>
      </div>
      <div
        key={provider + current + search}
        className='divide-base-content/10 flex-1 divide-y overflow-y-auto px-4'
      >
        {!visible.length && (
          <div className='py-8 text-center opacity-60'>{_('No matching books')}</div>
        )}
        {visible.map(({ book, rows, latest }) => {
          const open = expanded === book.hash;
          const check = checks?.get(book.hash);
          const stamp = check && check.at >= latest ? check : undefined;
          const status = (part: Part) => {
            const row = rows.find(
              (r) =>
                partOf(r, book) === part &&
                (active(r) || isFailedLikeTransfer(r) || r.status === 'completed'),
            );
            if (row && active(row))
              return (
                <span className='text-primary'>
                  {row.status === 'pending'
                    ? _('Waiting...')
                    : row.type === 'upload'
                      ? _('Uploading')
                      : _('Downloading')}
                </span>
              );
            if (row && isFailedLikeTransfer(row))
              return <span className='text-error'>{_('Failed')}</span>;
            if (check?.files && (!row || check.at >= time(row)))
              return check.files[part] ? (
                <span className='text-success'>{_('On cloud')}</span>
              ) : (
                <span className='text-warning'>{_('Missing')}</span>
              );
            if (row)
              return row.type === 'delete'
                ? _('Deleted')
                : row.type === 'upload'
                  ? _('Uploaded')
                  : _('Downloaded');
            return <span className='opacity-60'>{_('No record')}</span>;
          };
          return (
            <div key={book.hash}>
              <button
                className='hover:bg-base-200 flex w-full items-center gap-3 py-3 text-start'
                aria-expanded={open}
                onClick={() => setExpanded(open ? '' : book.hash)}
              >
                <div className='h-14 w-10 shrink-0 overflow-hidden rounded-sm' aria-hidden='true'>
                  <BookCover book={book} mode='list' isPreview />
                </div>
                <div className='min-w-0 flex-1'>
                  <div className='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
                    <span className='line-clamp-2 min-w-0 flex-auto basis-32 [overflow-wrap:anywhere] text-sm font-semibold'>
                      {book.title}
                    </span>
                    <span className='text-base-content/70 tabular-nums text-xs'>
                      {unavailable.has(book.hash)
                        ? _('Check failed')
                        : stamp
                          ? stamp.files
                            ? _('Checked') + ' ' + formatTime(stamp.at)
                            : _('Check failed')
                          : latest
                            ? formatTime(latest)
                            : ''}
                    </span>
                  </div>
                  <div className='mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs'>
                    <span>
                      {_('Book file')} · {status('book')}
                    </span>
                    <span>
                      {_('Progress and notes')} · {status('config')}
                    </span>
                  </div>
                  {rows.some(isFailedLikeTransfer) && (
                    <span className='text-error text-xs'>{_('Transfer failed')}</span>
                  )}
                </div>
                <MdExpandMore className={open ? 'rotate-180' : ''} size={19} />
              </button>
              {open && (
                <div className='bg-base-200/50 mb-2 rounded-lg px-2 py-2'>
                  <div className='flex flex-wrap justify-between gap-2 px-3 py-1 text-xs'>
                    <span>
                      {book.author} · {book.format}
                    </span>
                    <span>
                      {_('Cover Image')} · {status('cover')}
                    </span>
                  </div>
                  {check?.files && (
                    <div className='text-base-content/60 px-3 py-1 text-xs'>
                      {_('Cloud check confirms file presence only.')}
                    </div>
                  )}
                  {rows.length ? (
                    rows.map(renderRow)
                  ) : (
                    <div className='px-3 py-2 text-sm opacity-60'>
                      {_('No local transfer history for this book.')}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {pages > 1 && (
        <div className='border-base-content/10 flex flex-wrap items-center justify-center gap-4 border-t p-2 text-xs'>
          <button
            className='btn btn-sm btn-ghost'
            disabled={checking || !current}
            onClick={() => setPage(current - 1)}
          >
            {_('Previous Page')}
          </button>
          {current + 1} / {pages}
          <button
            className='btn btn-sm btn-ghost'
            disabled={checking || current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            {_('Next Page')}
          </button>
        </div>
      )}
    </>
  );
}
