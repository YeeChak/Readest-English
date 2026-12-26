import type { BookDoc } from '@/libs/document';
/**
 * Keeps the cover alone at the start of the book, or pairs it with the next
 * page. A wide cover (a wraparound or spread image) keeps a spread of its own.
 */
export const setCoverSpread = (book: BookDoc, keepCoverSpread: boolean) => {
  const cover = book.sections[0];
  if (!cover || cover.pageSpread === 'center') return;
  cover.pageSpread = keepCoverSpread ? '' : book.dir === 'rtl' ? 'right' : 'left';
};
