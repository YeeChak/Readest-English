// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import BookDetailEdit from '@/components/metadata/BookDetailEdit';
import type { Book } from '@/types/book';

const { appService } = vi.hoisted(() => ({
  appService: {
    appPlatform: 'tauri',
    writeFile: vi.fn(),
    resolveFilePath: vi.fn(async () => '/cache/cover.png'),
    getCachedImageUrl: vi.fn(async () => 'cached-cover'),
    getImageURL: vi.fn(async () => 'cached-cover'),
  },
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService }) }));
vi.mock('@/hooks/useFileSelector', () => ({ useFileSelector: () => ({ selectFiles: vi.fn() }) }));
vi.mock('@/hooks/useDefaultBookshelfCovers', () => ({
  useDefaultBookshelfCovers: () => ({ skeuomorphicCovers: false }),
}));
vi.mock('@/components/BookCover', () => ({ default: () => <span>Cover preview</span> }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const show = (locked = false) => {
  const onFieldChange = vi.fn();
  render(
    <BookDetailEdit
      book={{ title: 'Book', author: 'Author' } as Book}
      metadata={{ title: 'Book', author: 'Author', language: 'en' }}
      tags={[]}
      fieldSources={{}}
      lockedFields={{ coverImageUrl: locked }}
      fieldErrors={{}}
      searchLoading={false}
      onFieldChange={onFieldChange}
      onToggleFieldLock={vi.fn()}
      onAutoRetrieve={vi.fn()}
      onLockAll={vi.fn()}
      onUnlockAll={vi.fn()}
      onCancel={vi.fn()}
      onReset={vi.fn()}
      onSave={vi.fn()}
    />,
  );
  return onFieldChange;
};

describe('cover image search in metadata editor', () => {
  it('disables search when the cover is locked', () => {
    show(true);
    expect(
      (screen.getByRole('button', { name: 'Search Book Covers' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('locks and errors in the metadata editor', () => {
  const showWith = (lockedFields: Record<string, boolean>, fieldErrors = {}) =>
    render(
      <BookDetailEdit
        book={{ title: 'Book', author: 'Author' } as Book}
        metadata={{ title: 'Book', author: '', language: 'en' }}
        tags={[]}
        fieldSources={{}}
        lockedFields={lockedFields}
        fieldErrors={fieldErrors}
        searchLoading={false}
        onFieldChange={vi.fn()}
        onToggleFieldLock={vi.fn()}
        onAutoRetrieve={vi.fn()}
        onLockAll={vi.fn()}
        onUnlockAll={vi.fn()}
        onCancel={vi.fn()}
        onReset={vi.fn()}
        onSave={vi.fn()}
      />,
    );

  it('names a lock by what a click does, with no pressed state saying the opposite', () => {
    showWith({ title: true, coverImageUrl: true });
    for (const name of ['Unlock cover', 'Unlock field']) {
      expect(screen.getAllByRole('button', { name })[0]!.getAttribute('aria-pressed')).toBeNull();
    }
  });

  it('describes a field with its error', () => {
    showWith({}, { author: 'This field is required' });
    const author = screen.getByLabelText('Author *');
    const description = document.getElementById(author.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('This field is required');
  });
});
