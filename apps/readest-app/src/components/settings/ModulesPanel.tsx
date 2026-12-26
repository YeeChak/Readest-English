import { useTranslation } from '@/hooks/useTranslation';
import {
  getRegisteredModules,
  setFeatureEnabled,
  useFeatureEnabled,
  type FeatureModule,
} from '@/services/features/registry';
import { BoxedList, SettingsSwitchRow } from './primitives';

function ModuleRow({ module }: { module: FeatureModule }) {
  const _ = useTranslation();
  const checked = useFeatureEnabled(module.id);
  return (
    <SettingsSwitchRow
      label={_(module.title)}
      description={_(module.description)}
      checked={checked}
      onChange={() => setFeatureEnabled(module.id, !checked)}
    />
  );
}

export default function ModulesPanel() {
  const _ = useTranslation();
  return (
    <BoxedList title={_('Optional Modules')}>
      {getRegisteredModules().map((module) => (
        <ModuleRow key={module.id} module={module} />
      ))}
    </BoxedList>
  );
}
