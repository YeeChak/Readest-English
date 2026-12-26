// File sync must still skip legacy server-owned records.
import type { Book } from '@/types/book';
const BOOKORBIT_EBOOK_SOURCE_PREFIX = 'bookorbit:ebook:';
const parseBookOrbitEbookSource = (
  source: string | undefined,
): { bookId: number; fileId: number } | null => {
  if (!source || !source.startsWith(BOOKORBIT_EBOOK_SOURCE_PREFIX)) return null;
  const parts = source.slice(BOOKORBIT_EBOOK_SOURCE_PREFIX.length).split(':');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) return null;
  const bookId = Number(parts[0]);
  const fileId = Number(parts[1]);
  return bookId > 0 && fileId > 0 ? { bookId, fileId } : null;
};

export const isBookOrbitSyncedBook = (book: Pick<Book, 'metadata'>): boolean =>
  parseBookOrbitEbookSource(book.metadata?.bookOrbitSource) !== null;
