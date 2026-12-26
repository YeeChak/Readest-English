import { describe, expect, it } from 'vitest';
import { EXTS, getFileExtFromMimeType, getMimeTypeFromFileExt } from '@/libs/document';
import {
  getRegisteredModules,
  registerFeatureModule,
  isFeatureEnabled,
  setFeatureEnabled,
} from '@/services/features/registry';

describe('optional features', () => {
  it('starts with all built-in modules off and changes one at a time', () => {
    const ids = ['opds', 'calibreMetadata', 'readwise', 'xray', 'advancedTypography'] as const;
    expect(getRegisteredModules().map((m) => m.id)).toEqual(expect.arrayContaining([...ids]));
    for (const id of ids) {
      expect(isFeatureEnabled(id)).toBe(false);
      setFeatureEnabled(id, true);
      expect(ids.filter(isFeatureEnabled)).toEqual([id]);
      setFeatureEnabled(id, false);
      expect(isFeatureEnabled(id)).toBe(false);
    }
  });

  it('keeps the core formats and rejects comic archives', () => {
    for (const id of ['EPUB', 'PDF', 'MOBI', 'AZW3', 'FB2', 'TXT', 'MD'] as const) {
      expect(EXTS[id]).toBe(id.toLowerCase());
    }
    expect(EXTS).not.toHaveProperty('CBZ');
    expect(getFileExtFromMimeType('application/vnd.comicbook+zip')).toBe('');
    expect(getMimeTypeFromFileExt('CBZ')).toBe('application/octet-stream');
  });
});

it('respects an extension default and rejects duplicate registrations', () => {
  const extra = {
    id: 'custom',
    title: 'Custom',
    description: 'Test extension',
    defaultEnabled: true,
  };
  expect(isFeatureEnabled(extra.id)).toBe(false);
  registerFeatureModule(extra);
  expect(isFeatureEnabled(extra.id)).toBe(true);
  setFeatureEnabled(extra.id, false);
  expect(isFeatureEnabled(extra.id)).toBe(false);
  expect(() => registerFeatureModule(extra)).toThrow();
});
