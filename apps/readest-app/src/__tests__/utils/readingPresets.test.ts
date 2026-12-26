import { describe, expect, it } from 'vitest';
import { detectReadingPreset, getReadingPresetValues } from '@/utils/readingPresets';

describe('reading presets', () => {
  it.each([
    ['balanced', false, 18, 1.6, 0.8, 24, 6],
    ['balanced', true, 18, 1.7, 1, 24, 6],
    ['compact', false, 16, 1.45, 0.5, 16, 5],
    ['compact', true, 16, 1.55, 0.8, 16, 5],
    ['relaxed', false, 20, 1.75, 1, 32, 7],
    ['relaxed', true, 20, 1.85, 1.2, 32, 7],
  ] as const)('returns and detects %s (CJK %s)', (id, isCJK, size, height, margin, side, gap) => {
    const values = getReadingPresetValues(id, isCJK);
    expect(values).toEqual({
      defaultFontSize: size,
      lineHeight: height,
      paragraphMargin: margin,
      marginLeftPx: side,
      marginRightPx: side,
      gapPercent: gap,
      wordSpacing: 0,
      letterSpacing: 0,
      textIndent: isCJK ? 2 : 0,
      ...(!isCJK && id !== 'compact' ? { defaultFont: 'Serif', serifFont: 'Literata' } : {}),
    });
    expect(detectReadingPreset(values, isCJK)).toBe(id);
    expect(detectReadingPreset(values, !isCJK)).toBeNull();
  });

  it.each([
    'defaultFontSize',
    'lineHeight',
    'paragraphMargin',
    'marginLeftPx',
    'marginRightPx',
    'gapPercent',
  ] as const)('tolerates rounding but detects custom %s', (key) => {
    const values = getReadingPresetValues('balanced', false);
    expect(detectReadingPreset({ ...values, [key]: values[key] + 0.0005 }, false)).toBe('balanced');
    expect(detectReadingPreset({ ...values, [key]: values[key] + 0.002 }, false)).toBeNull();
  });
});
