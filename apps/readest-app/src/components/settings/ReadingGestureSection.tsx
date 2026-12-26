import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  useLearningUiStore,
  type MasteryMode,
  type DesktopLookupMode,
} from '@/store/learningUiStore';
import { BoxedList, SettingsRow, SettingsSelect, SettingsSwitchRow } from './primitives';

export default function ReadingGestureSection(_props: { bookKey: string }) {
  const _ = useTranslation();
  const { appService } = useEnv();
  const prefs = useLearningUiStore();
  const update = useLearningUiStore.setState;
  return (
    <>
      <BoxedList title={_('English Learning & Tap-to-Lookup')}>
        <p className='px-4 py-2 text-xs'>
          {_(
            'Use a finger or stylus to swipe between pages. Long-press a word to select it, then drag to extend the selection.',
          )}{' '}
          {prefs.tapToLookup
            ? _('Tap a word in the center of the page to look it up.')
            : _('Tap to turn pages or show the toolbar.')}
        </p>
        <SettingsSwitchRow
          data-setting-id='settings.control.tapToLookup'
          label={_('Touch Lookup (Center Zone)')}
          checked={prefs.tapToLookup}
          onChange={() => update({ tapToLookup: !prefs.tapToLookup })}
        />
        {(prefs.tapToLookup ||
          (!appService?.isMobileApp && prefs.desktopLookupMode === 'single-click')) && (
          <SettingsRow label={_('Page turn margin')}>
            <SettingsSelect
              ariaLabel={_('Page turn margin')}
              value={String(prefs.tapZoneMarginPct)}
              options={[10, 15, 18, 20, 25, 30].map((n) => ({ value: String(n), label: n + '%' }))}
              onChange={(e) => update({ tapZoneMarginPct: Number(e.target.value) })}
            />
          </SettingsRow>
        )}
        {!appService?.isMobileApp && (
          <>
            <SettingsRow label={_('Desktop Lookup Trigger')}>
              <SettingsSelect
                ariaLabel={_('Desktop Lookup Trigger')}
                value={prefs.desktopLookupMode}
                options={[
                  { value: 'double-click', label: _('Double-Click Word') },
                  { value: 'single-click', label: _('Single-Click Word (Center Zone)') },
                  { value: 'alt-click', label: _('Alt+Click Only') },
                ]}
                onChange={(e) => update({ desktopLookupMode: e.target.value as DesktopLookupMode })}
              />
            </SettingsRow>
            <SettingsSwitchRow
              label={_('Desktop Alt+Click Lookup')}
              checked={prefs.altClickLookup}
              onChange={() => update({ altClickLookup: !prefs.altClickLookup })}
            />
          </>
        )}
        <SettingsSwitchRow
          label={_('Auto-Detect Phrases & Idioms')}
          checked={prefs.autoDetectPhrases}
          onChange={() => update({ autoDetectPhrases: !prefs.autoDetectPhrases })}
        />
        <SettingsRow label={_('In-Book Mastery Highlights')}>
          <SettingsSelect
            ariaLabel={_('In-Book Mastery Highlights')}
            value={prefs.masteryUnderlineMode}
            options={[
              { value: 'off', label: _('Off') },
              { value: 'underline', label: _('Underline') },
              { value: 'underline-and-dim', label: _('Underline + Dim Mastered') },
            ]}
            onChange={(e) => update({ masteryUnderlineMode: e.target.value as MasteryMode })}
          />
        </SettingsRow>
        <SettingsRow label={_('Daily Review Goal')}>
          <SettingsSelect
            ariaLabel={_('Daily Review Goal')}
            value={String(prefs.dailyReviewGoal)}
            options={[5, 10, 20, 30, 50, 100].map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(e) => update({ dailyReviewGoal: Number(e.target.value) })}
          />
        </SettingsRow>
      </BoxedList>
    </>
  );
}
