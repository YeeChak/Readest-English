import { isFeatureEnabled } from '@/services/features/registry';
import type { EnvConfigType } from '@/services/environment';
import type { OPDSCatalog } from '@/types/opds';
import type { KOSyncStrategy, SystemSettings } from '@/types/settings';
import { isTauriAppPlatform } from '@/services/environment';
import { isLocalSendEnabled } from '@/services/localsend/devicePrefs';
import { NotionClient } from '@/services/notion';
import { PageboundClient, type PageboundSession } from '@/services/pagebound';
import { checkFileSyncBackend } from '@/services/sync/file/providerRegistry';
import { canBackendRun } from '@/services/sync/file/runLibrarySync';
import {
  cloudProviderDisplayName,
  getActiveFileSyncBackends,
  settingsKeyForBackend,
} from '@/services/sync/cloudSyncProvider';
import { useLocalSendStore } from '@/store/localsendStore';
import { useSettingsStore } from '@/store/settingsStore';
import { stubTranslation as _ } from '@/utils/misc';
import { recordConnectionCheck } from './log';
import type { ConnectionCheck, ConnectorId, FlowKind } from './types';

/**
 * One integration seen from Readest's reading data: what it brings in
 * (`sources`), what it takes out (`sinks`) and how to ask whether it answers.
 * This describes an integration, it doesn't run it: each keeps its own sync
 * path and reports through `recordFlow`.
 */
export interface FlowConnector {
  id: ConnectorId;
  /** Translation key. */
  title: string;
  sources: FlowKind[];
  sinks: FlowKind[];
  /** Must be read-only: it runs whenever the data flow page opens. */
  check: () => Promise<ConnectionCheck>;
}

export interface ConnectorContext {
  settings: SystemSettings;
  envConfig: EnvConfigType;
  opdsCatalogs: OPDSCatalog[];
}

const byStrategy = (strategy: KOSyncStrategy | undefined, kinds: FlowKind[]) => ({
  sources: strategy === 'send' ? [] : kinds,
  sinks: strategy === 'receive' ? [] : kinds,
});

const fromToken = ({ valid, isNetworkError }: { valid: boolean; isNetworkError?: boolean }) => ({
  ok: valid,
  message: valid ? undefined : isNetworkError ? _('Server unreachable') : _('Sign-in expired'),
});

const passes = (ok: boolean) => ({ ok, message: ok ? undefined : _('Server unreachable') });

const readingConnectors = ({ settings, envConfig }: ConnectorContext): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  const { readwise, pagebound, notion, obsidian } = settings;

  if (isFeatureEnabled('readwise') && readwise?.enabled && readwise.accessToken) {
    connectors.push({
      id: 'readwise',
      title: _('Readwise'),
      sources: [],
      sinks: ['notes'],
      check: async () =>
        fromToken(
          await new (await import('@/services/readwise')).ReadwiseClient(readwise).validateToken(),
        ),
    });
  }
  if (isTauriAppPlatform() && pagebound?.enabled && pagebound.refreshToken) {
    connectors.push({
      id: 'pagebound',
      title: _('Pagebound'),
      sources: [],
      sinks: ['progress'],
      check: async () => {
        await new PageboundClient(pagebound, async (session: PageboundSession) => {
          const store = useSettingsStore.getState();
          const current = store.settings.pagebound;
          // Same guard as a push: skip a renewal the user signed out of meanwhile.
          if (!current?.enabled || current.refreshToken !== pagebound.refreshToken) return;
          const next = { ...store.settings, pagebound: { ...current, ...session } };
          store.setSettings(next);
          await store.saveSettings(envConfig, next);
        }).checkConnection();
        return { ok: true };
      },
    });
  }
  if (notion?.enabled && notion.accessToken && notion.databaseId) {
    connectors.push({
      id: 'notion',
      title: _('Notion'),
      sources: [],
      sinks: ['notes'],
      check: async () => fromToken(await new NotionClient(notion).validateToken()),
    });
  }
  if (obsidian?.enabled && obsidian.folder) {
    connectors.push({
      id: 'obsidian',
      title: _('Obsidian'),
      sources: [],
      sinks: ['notes'],
      check: async () => {
        const appService = await envConfig.getAppService();
        const ok = await appService.isDirectory(obsidian.folder, 'None');
        return { ok, message: ok ? undefined : _('Folder not available') };
      },
    });
  }
  return connectors;
};

const cloudConnectors = ({ settings }: ConnectorContext): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  // Only iCloud is left out where it can't run. The others are still set up when
  // their web token is gone, and their check says so.
  const backends = getActiveFileSyncBackends(settings).filter(
    (kind) => kind !== 'icloud' || canBackendRun(kind),
  );
  for (const kind of backends) {
    const slice = settings[settingsKeyForBackend(kind)];
    const kinds: FlowKind[] = [
      ...((slice?.syncProgress ?? true) ? (['progress'] as const) : []),
      ...((slice?.syncNotes ?? true) ? (['notes'] as const) : []),
      ...((slice?.syncBooks ?? false) ? (['books'] as const) : []),
    ];
    connectors.push({
      id: kind,
      title: cloudProviderDisplayName(kind),
      ...byStrategy(slice?.strategy, kinds),
      check: async () =>
        canBackendRun(kind)
          ? passes(await checkFileSyncBackend(kind, settings))
          : { ok: false, message: _('Sign-in expired') },
    });
  }
  return connectors;
};

const contentConnectors = (ctx: ConnectorContext): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  const catalogs = isFeatureEnabled('opds')
    ? ctx.opdsCatalogs.filter((catalog) => !catalog.deletedAt && !catalog.disabled)
    : [];
  if (catalogs.length > 0) {
    connectors.push({
      id: 'opds',
      title: _('OPDS Catalogs'),
      sources: ['books'],
      sinks: [],
      check: async () => {
        const { checkCatalogFeed } = await import('@/services/opds/feedChecker');
        return passes((await Promise.all(catalogs.map(checkCatalogFeed))).every(Boolean));
      },
    });
  }
  if (isTauriAppPlatform() && isLocalSendEnabled()) {
    connectors.push({
      id: 'localsend',
      title: _('Nearby BookDrop'),
      sources: ['books'],
      sinks: ['books'],
      check: async () => ({
        ok: !!useLocalSendStore.getState().status?.running,
        message: useLocalSendStore.getState().status?.running ? undefined : _('Not running'),
      }),
    });
  }
  return connectors;
};

/** Every integration set up on this device with something to carry. */
export const getFlowConnectors = (ctx: ConnectorContext): FlowConnector[] =>
  [...readingConnectors(ctx), ...cloudConnectors(ctx), ...contentConnectors(ctx)].filter(
    (connector) => connector.sources.length > 0 || connector.sinks.length > 0,
  );

export const runConnectionCheck = async (connector: FlowConnector) => {
  try {
    recordConnectionCheck(connector.id, await connector.check());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordConnectionCheck(connector.id, { ok: false, message });
  }
};
