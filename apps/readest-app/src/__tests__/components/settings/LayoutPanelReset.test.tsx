// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';

import {
  DEFAULT_BOOK_FONT,
  DEFAULT_BOOK_LAYOUT,
  DEFAULT_BOOK_STYLE,
  DEFAULT_VIEW_CONFIG,
} from '@/services/constants';
import { saveViewSettings } from '@/helpers/settings';
import { getViewInsets } from '@/utils/insets';
import type { ViewSettings } from '@/types/book';

/**
 * Layout's Reset must hand every stateful control to resetToDefaults; a setter
 * that is missing leaves its control (and the saved value it drives) unchanged,
 * as happened to Column Gap.
 */

const resetToDefaults = vi.hoisted(() => vi.fn());
const defaults = {
  ...DEFAULT_BOOK_LAYOUT,
  ...DEFAULT_BOOK_STYLE,
  ...DEFAULT_BOOK_FONT,
  ...DEFAULT_VIEW_CONFIG,
};
const viewSettings = { ...defaults } as ViewSettings;
let language = 'en';

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isMobileApp: false } }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useResetSettings', () => ({ useResetViewSettings: () => resetToDefaults }));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getView: () => null,
    getViewSettings: () => viewSettings,
    getGridInsets: () => null,
    setViewSettings: vi.fn(),
    recreateViewer: vi.fn(),
  }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({ getBookData: () => ({ bookDoc: { metadata: { language } } }) }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { globalViewSettings: viewSettings } }),
}));
vi.mock('@/helpers/settings', () => ({ saveViewSettings: vi.fn() }));

import LayoutPanel from '@/components/settings/LayoutPanel';

afterEach(() => {
  cleanup();
  resetToDefaults.mockClear();
  vi.mocked(saveViewSettings).mockReset();
  Object.assign(viewSettings, defaults);
  language = 'en';
  localStorage.removeItem('i18nextLng');
});

describe('LayoutPanel reading presets', () => {
  it.each([
    { lang: 'en-US', lineHeight: 1.75, paragraphMargin: 1, textIndent: 0 },
    { lang: 'zh-CN', lineHeight: 1.85, paragraphMargin: 1.2, textIndent: 2 },
  ])('applies the $lang preset in a Chinese UI and tracks the font size', ({
    lang,
    lineHeight,
    paragraphMargin,
    textIndent,
  }) => {
    localStorage.setItem('i18nextLng', 'zh-CN');
    language = lang;
    Object.assign(viewSettings, {
      useBookLayout: true,
      serifFont: 'Georgia',
      defaultFont: 'Sans-serif',
      textIndent: 2,
      wordSpacing: 3,
      letterSpacing: 1,
    });
    vi.mocked(saveViewSettings).mockImplementation(async (_env, _book, key, value) => {
      Object.assign(viewSettings, { [key]: value });
    });
    const panel = <LayoutPanel bookKey='book-1' onRegisterReset={vi.fn()} />;
    const { container, getByRole, getByText, rerender } = render(panel);
    const relaxed = getByRole('button', { name: /Relaxed/ });
    expect(getByText(`20px · ${lineHeight}× · 32px`)).toBeTruthy();
    fireEvent.click(relaxed);
    expect(viewSettings).toMatchObject({
      useBookLayout: false,
      defaultFontSize: 20,
      defaultFont: lang === 'en-US' ? 'Serif' : 'Sans-serif',
      serifFont: lang === 'en-US' ? 'Literata' : 'Georgia',
      lineHeight,
      paragraphMargin,
      textIndent,
      wordSpacing: 0,
      letterSpacing: 0,
      marginLeftPx: 32,
      marginRightPx: 32,
      gapPercent: 7,
    });
    expect(getViewInsets(viewSettings)).toMatchObject({ left: 32, right: 32 });
    expect(relaxed.getAttribute('aria-pressed')).toBe('true');
    const spacing = container.querySelector(
      '[data-setting-id="settings.layout.lineSpacing"] input',
    )!;
    fireEvent.blur(spacing);
    expect(viewSettings.lineHeight).toBe(lineHeight);
    viewSettings.defaultFontSize = 21;
    rerender(<LayoutPanel bookKey='book-1' onRegisterReset={vi.fn()} />);
    expect(relaxed.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('LayoutPanel reset', () => {
  it('resets Column Gap along with the other layout controls', () => {
    let reset: () => void = () => {};
    render(
      <LayoutPanel
        bookKey='book-1'
        onRegisterReset={(fn: () => void) => {
          reset = fn;
        }}
      />,
    );
    reset();
    expect(resetToDefaults).toHaveBeenCalledTimes(1);
    const setters = resetToDefaults.mock.calls[0]![0] as Record<string, unknown>;
    expect(setters['columnGapPx']).toBeTypeOf('function');
  });
});
