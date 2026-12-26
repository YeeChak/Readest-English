import { it, expect, afterEach } from 'vitest';
import { setFeatureEnabled } from '@/services/features/registry';
import { transformContent } from '@/services/transformService';
import {
  createBookFilter,
  ensureLibraryGroupByType,
  getCalibreGroupColumns,
} from '@/app/library/utils/libraryUtils';
import type { Book, ViewSettings } from '@/types/book';

afterEach(() => {
  setFeatureEnabled('calibreMetadata', false);
  setFeatureEnabled('advancedTypography', false);
});

it('skips advanced typography when the existing book setting remains enabled', async () => {
  const ctx = {
    bookKey: 'b',
    userLocale: 'en',
    content: '\u201c',
    isFixedLayout: false,
    viewSettings: { vertical: true, replaceQuotationMarks: true } as ViewSettings,
    transformers: ['punctuation'],
  };
  expect(await transformContent(ctx)).toBe(ctx.content);
  setFeatureEnabled('advancedTypography', true);
  expect(await transformContent(ctx)).toBe('\ufe43');
  setFeatureEnabled('advancedTypography', false);
  expect(await transformContent(ctx)).toBe(ctx.content);
});

it('ignores saved Calibre grouping and search values until opted in', () => {
  const book = {
    title: 'Test',
    author: 'Alice',
    format: 'EPUB',
    metadata: {
      calibreColumns: [{ label: 'course', name: 'Course', value: 'phonetics', datatype: 'text' }],
    },
  } as unknown as Book;
  const group = 'calibre:course';
  expect(ensureLibraryGroupByType(null, group)).toBe('group');
  expect(getCalibreGroupColumns([book])).toEqual([]);
  expect(createBookFilter('phonetics')(book)).toBeFalsy();
  setFeatureEnabled('calibreMetadata', true);
  expect(ensureLibraryGroupByType(group, 'group')).toBe(group);
  expect(getCalibreGroupColumns([book])).toEqual([{ label: 'Course', value: group }]);
  expect(createBookFilter('phonetics')(book)).toBe(true);
});
