// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { SETTINGS_FILENAME } from '@/services/constants';
import {
  loadSettings,
  migrateLegacyReadingTypography,
  migrateSyntaxToolbarItem,
} from '@/services/settingsService';
import type { SystemSettings } from '@/types/settings';
import type { FileSystem } from '@/types/system';

const legacy = {
  defaultFontSize: 16,
  defaultFont: 'Sans-serif',
  serifFont: 'Bitter',
  lineHeight: 1.4,
  paragraphMargin: 0.6,
  textIndent: 0,
  marginLeftPx: 16,
  marginRightPx: 16,
  compactMarginLeftPx: 16,
  compactMarginRightPx: 16,
  gapPercent: 5,
};
const mobile = { isMobile: true };
const makeSettings = (overrides: Partial<typeof legacy> = {}) =>
  ({ globalViewSettings: { ...legacy, ...overrides } }) as SystemSettings;

describe('migrateSyntaxToolbarItem', () => {
  it('inserts after Translate only once and respects later removal', () => {
    const settings = makeSettings();
    const view = settings.globalViewSettings;
    view.annotationToolbarItems = ['copy', 'translate', 'separator', 'tts'];
    expect(migrateSyntaxToolbarItem(settings)).toBe(true);
    expect(view.annotationToolbarItems).toEqual([
      'copy',
      'translate',
      'syntax',
      'separator',
      'tts',
    ]);
    view.annotationToolbarItems = ['translate'];
    expect(migrateSyntaxToolbarItem(settings)).toBe(false);
    expect(view.annotationToolbarItems).toEqual(['translate']);
  });
  it('preserves an existing syntax position, missing Translate and implicit defaults', () => {
    for (const items of [['syntax', 'copy', 'translate'], ['copy'], undefined] as const) {
      const settings = makeSettings();
      if (items) settings.globalViewSettings.annotationToolbarItems = [...items];
      expect(migrateSyntaxToolbarItem(settings)).toBe(true);
      expect(settings.globalViewSettings.annotationToolbarItems).toEqual(items);
    }
  });
});

describe('migrateLegacyReadingTypography', () => {
  it.each([
    { name: 'Latin', overrides: {}, lineHeight: 1.6, paragraphMargin: 0.8, textIndent: 0 },
    {
      name: 'CJK',
      overrides: { lineHeight: 1.6, paragraphMargin: 1, textIndent: 2 },
      lineHeight: 1.7,
      paragraphMargin: 1,
      textIndent: 2,
    },
  ])('upgrades untouched $name defaults only once', ({ overrides, ...expected }) => {
    const settings = makeSettings(overrides);
    expect(migrateLegacyReadingTypography(settings, mobile)).toBe(true);
    expect(settings.typographyDefaultsUpgraded).toBe(true);
    expect(settings.globalViewSettings).toMatchObject({
      defaultFontSize: 18,
      defaultFont: 'Serif',
      serifFont: 'Literata',
      lineHeight: expected.lineHeight,
      paragraphMargin: expected.paragraphMargin,
      textIndent: expected.textIndent,
      marginLeftPx: 24,
      marginRightPx: 24,
      compactMarginLeftPx: 24,
      compactMarginRightPx: 24,
      gapPercent: 6,
    });
    const restored = { ...legacy, ...overrides };
    Object.assign(settings.globalViewSettings, restored);
    expect(migrateLegacyReadingTypography(settings, mobile)).toBe(false);
    expect(settings.globalViewSettings).toEqual(restored);
  });

  it.each([
    { lineHeight: 1.4001 },
    { defaultFontSize: 17 },
    { marginRightPx: 17 },
    { marginLeftPx: 15 },
    { gapPercent: 6 },
    { paragraphMargin: 0.7 },
    { lineHeight: 1.6, paragraphMargin: 1, textIndent: 0 },
  ])('marks customized settings without changing them (%o)', (overrides) => {
    const settings = makeSettings(overrides);
    expect(migrateLegacyReadingTypography(settings, mobile)).toBe(true);
    expect(settings.typographyDefaultsUpgraded).toBe(true);
    expect(settings.globalViewSettings).toEqual({ ...legacy, ...overrides });
  });

  it('preserves custom fonts, horizontal margins and desktop font preferences', () => {
    const custom = { serifFont: 'Georgia', defaultFont: 'Monospace', compactMarginLeftPx: 30 };
    const settings = makeSettings(custom);
    migrateLegacyReadingTypography(settings, mobile);
    expect(settings.globalViewSettings).toMatchObject({ ...custom, defaultFontSize: 18 });
    const desktop = makeSettings();
    migrateLegacyReadingTypography(desktop, { isMobile: false });
    expect(desktop.globalViewSettings.defaultFont).toBe('Sans-serif');
  });

  it.each([
    false,
    true,
  ])('saves the toolbar once with typography already upgraded = %s', async (upgraded) => {
    let json = JSON.stringify({
      typographyDefaultsUpgraded: upgraded,
      globalViewSettings: { ...legacy, annotationToolbarItems: ['translate', 'copy'] },
      replicaDeviceId: 'existing',
      bookshelves: { rows: {}, legacySettingsMigrated: true },
    });
    let writes = 0;
    const fs = {
      getPrefix: async () => 'Books',
      readFile: async () => json,
      writeFile: async (path: string, _base: string, content: string) => {
        if (path !== SETTINGS_FILENAME) return;
        json = content;
        writes++;
      },
    } as unknown as FileSystem;
    const ctx = { ...mobile, fs, isEink: false, isAppDataSandbox: false };
    await loadSettings(ctx);
    expect(JSON.parse(json)).toMatchObject({
      typographyDefaultsUpgraded: true,
      syntaxToolbarItemAdded: true,
      globalViewSettings: {
        defaultFontSize: upgraded ? legacy.defaultFontSize : 18,
        lineHeight: upgraded ? legacy.lineHeight : 1.6,
        annotationToolbarItems: ['translate', 'syntax', 'copy'],
      },
    });
    await loadSettings(ctx);
    expect(writes).toBe(1);
  });
});
