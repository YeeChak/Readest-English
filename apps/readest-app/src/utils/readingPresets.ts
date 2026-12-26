import type { ViewSettings } from '@/types/book';
import { stubTranslation as _ } from '@/utils/misc';

export const READING_TYPOGRAPHY_PRESETS = [
  { id: 'balanced', title: _('Balanced Reading') },
  { id: 'compact', title: _('Compact') },
  { id: 'relaxed', title: _('Relaxed') },
] as const;

export type ReadingPresetId = (typeof READING_TYPOGRAPHY_PRESETS)[number]['id'];

const presetFields = [
  'defaultFontSize',
  'lineHeight',
  'paragraphMargin',
  'marginLeftPx',
  'marginRightPx',
  'gapPercent',
] as const;
type PresetMetrics = Pick<ViewSettings, (typeof presetFields)[number]>;
type PresetValues = PresetMetrics &
  Pick<ViewSettings, 'wordSpacing' | 'letterSpacing' | 'textIndent'> &
  Partial<Pick<ViewSettings, 'defaultFont' | 'serifFont'>>;

const presets = {
  balanced: {
    defaultFontSize: 18,
    margin: 24,
    gapPercent: 6,
    latin: { lineHeight: 1.6, paragraphMargin: 0.8 },
    cjk: { lineHeight: 1.7, paragraphMargin: 1 },
  },
  compact: {
    defaultFontSize: 16,
    margin: 16,
    gapPercent: 5,
    latin: { lineHeight: 1.45, paragraphMargin: 0.5 },
    cjk: { lineHeight: 1.55, paragraphMargin: 0.8 },
  },
  relaxed: {
    defaultFontSize: 20,
    margin: 32,
    gapPercent: 7,
    latin: { lineHeight: 1.75, paragraphMargin: 1 },
    cjk: { lineHeight: 1.85, paragraphMargin: 1.2 },
  },
};

export function getReadingPresetValues(id: ReadingPresetId, isCJK: boolean): PresetValues {
  const { defaultFontSize, margin, gapPercent, latin, cjk } = presets[id];
  return {
    defaultFontSize,
    marginLeftPx: margin,
    marginRightPx: margin,
    gapPercent,
    wordSpacing: 0,
    letterSpacing: 0,
    textIndent: isCJK ? 2 : 0,
    ...(isCJK ? cjk : latin),
    ...(!isCJK && id !== 'compact' ? { defaultFont: 'Serif', serifFont: 'Literata' } : {}),
  };
}

export function detectReadingPreset(
  viewSettings: PresetMetrics,
  isCJK: boolean,
): ReadingPresetId | null {
  for (const { id } of READING_TYPOGRAPHY_PRESETS) {
    const values = getReadingPresetValues(id, isCJK);
    if (presetFields.every((key) => Math.abs(viewSettings[key] - values[key]) <= 1e-3)) return id;
  }
  return null;
}
