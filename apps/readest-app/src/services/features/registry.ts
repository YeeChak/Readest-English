import { useFeatureFlagsStore } from '@/store/featureFlagsStore';
import { stubTranslation as _ } from '@/utils/misc';

export interface FeatureModule {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly defaultEnabled: boolean;
}

const builtins = [
  {
    id: 'opds',
    title: _('OPDS Catalogs'),
    description: _('Browse online catalogs and periodically check subscriptions for new books.'),
  },
  {
    id: 'calibreMetadata',
    title: _('Calibre Custom Columns'),
    description: _('Group and filter your library by custom Calibre metadata.'),
  },
  {
    id: 'readwise',
    title: _('Readwise'),
    description: _('Connect Readwise to export highlights and sync edits in the background.'),
  },
  {
    id: 'xray',
    title: _('AI X-Ray'),
    description: _(
      'Index characters and places. Automatic updates and name underlining use your dictionary settings.',
    ),
  },
  {
    id: 'advancedTypography',
    title: _('Advanced Typography'),
    description: _(
      'Enable Chinese script conversion, vertical punctuation and warichu when loading chapters.',
    ),
  },
] as const;
export type OptionalFeatureId = (typeof builtins)[number]['id'];

const modules = new Map<string, FeatureModule>();
export function registerFeatureModule(module: FeatureModule) {
  if (!module.id || modules.has(module.id)) throw new Error('Invalid or duplicate feature ID');
  modules.set(module.id, Object.freeze({ ...module }));
}
for (const module of builtins) registerFeatureModule({ ...module, defaultEnabled: false });

export const getRegisteredModules = () => Array.from(modules.values());

function enabled(id: string, flags: Record<string, boolean>) {
  const module = modules.get(id);
  if (!module) return false;
  return typeof flags[id] === 'boolean' ? flags[id] : module.defaultEnabled;
}

export const isFeatureEnabled = (id: string) => enabled(id, useFeatureFlagsStore.getState().flags);
export const useFeatureEnabled = (id: string) =>
  useFeatureFlagsStore((state) => enabled(id, state.flags));
export function setFeatureEnabled(id: string, value: boolean) {
  if (!modules.has(id)) throw new Error('Unknown feature ID');
  useFeatureFlagsStore.getState().setFlag(id, value);
}
