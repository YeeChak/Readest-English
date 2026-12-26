import { useFeatureEnabled } from '@/services/features/registry';
import { useMemo, useSyncExternalStore } from 'react';
import { useEnv } from '@/context/EnvContext';
import { getFlowConnectors } from '@/services/sync/dataFlow/connectors';
import { readFlowState, subscribeFlowState } from '@/services/sync/dataFlow/log';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useSettingsStore } from '@/store/settingsStore';

export const useFlowConnectors = () => {
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const opdsEnabled = useFeatureEnabled('opds');
  const readwiseEnabled = useFeatureEnabled('readwise');
  const opdsCatalogs = useCustomOPDSStore((s) => s.catalogs);
  return useMemo(
    () =>
      getFlowConnectors({
        settings,
        envConfig,
        opdsCatalogs,
      }),
    [settings, envConfig, opdsEnabled, readwiseEnabled, opdsCatalogs],
  );
};

export const useFlowState = () =>
  useSyncExternalStore(subscribeFlowState, readFlowState, readFlowState);
