import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type MasteryMode = 'off' | 'underline' | 'underline-and-dim';
export type DesktopLookupMode = 'double-click' | 'single-click' | 'alt-click';
interface LearningPreferences {
  desktopLookupMode: DesktopLookupMode;
  tapToLookup: boolean;
  tapZoneMarginPct: number;
  altClickLookup: boolean;
  autoDetectPhrases: boolean;
  masteryUnderlineMode: MasteryMode;
  dailyReviewGoal: number;
}
export const useLearningUiStore = create<LearningPreferences>()(
  persist<LearningPreferences>(
    () => ({
      desktopLookupMode: 'double-click',
      tapToLookup: false,
      tapZoneMarginPct: 18,
      altClickLookup: true,
      autoDetectPhrases: true,
      masteryUnderlineMode: 'off',
      dailyReviewGoal: 20,
    }),
    {
      name: 'readest-learning-ui',
      version: 6,
      migrate: (persisted, version) => {
        // Retire the old mode without changing the shared tap preference.
        const prefs = { ...(persisted as LearningPreferences & Record<string, unknown>) };
        delete prefs['stylusSelectionMode'];
        delete prefs['penTapToLookup'];
        delete prefs['penDirectDragSelect'];
        return {
          ...prefs,
          ...(version < 3 && { desktopLookupMode: prefs.desktopLookupMode ?? 'double-click' }),
          ...(version < 4 && { tapToLookup: false }),
        };
      },
    },
  ),
);
