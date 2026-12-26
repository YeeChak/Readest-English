// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookMetadata } from '@/libs/document';
import { eventDispatcher } from '@/utils/event';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));

const { useMetadataEdit } = await import('@/components/metadata/useMetadataEdit');

const metadata = { title: 'Book', author: 'Author', language: 'en' } as BookMetadata;
const tags: string[] = [];

describe('useMetadataEdit Auto-Retrieve failure', () => {
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');

  beforeEach(() => {
    dispatch.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  const retrieve = async () => {
    const { result } = renderHook(() => useMetadataEdit(metadata, tags));
    await act(() => result.current.handleAutoRetrieve());
    return result;
  };

  it('says the search failed when the server does', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'Internal server error' }, { status: 500 })),
    );

    await retrieve();

    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
  });
});
