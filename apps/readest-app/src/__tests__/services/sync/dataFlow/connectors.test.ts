// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvConfigType } from '@/services/environment';
import type { OPDSCatalog } from '@/types/opds';
import type { SystemSettings } from '@/types/settings';
import {
  getFlowConnectors,
  runConnectionCheck,
  type ConnectorContext,
} from '@/services/sync/dataFlow/connectors';
import { readFlowState } from '@/services/sync/dataFlow/log';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/utils/fetch', () => ({ fetchWithAuth: vi.fn() }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => h.tauri,
  isWebAppPlatform: () => h.web,
}));

const h = vi.hoisted(() => ({ tauri: false, web: false }));

const context = (overrides: Partial<ConnectorContext> = {}): ConnectorContext => ({
  settings: {} as SystemSettings,
  envConfig: {} as EnvConfigType,
  opdsCatalogs: [],
  ...overrides,
});

const settings = (patch: object) => patch as SystemSettings;

const byId = (ctx: ConnectorContext, id: string) =>
  getFlowConnectors(ctx).find((connector) => connector.id === id);

vi.mock('@/services/features/registry', () => ({ isFeatureEnabled: () => true }));
describe('getFlowConnectors', () => {
  beforeEach(() => localStorage.clear());

  it('leaves out everything that is not set up', () => {
    expect(getFlowConnectors(context()).filter((c) => c.id !== 'localsend')).toEqual([]);
  });

  it('shows exporters only as sinks', () => {
    const ctx = context({
      settings: settings({
        readwise: { enabled: true, accessToken: 't' },
        notion: { enabled: true, accessToken: 't', databaseId: 'd' },
      }),
    });

    expect(byId(ctx, 'readwise')).toMatchObject({ sources: [], sinks: ['notes'] });
    expect(byId(ctx, 'notion')).toMatchObject({ sources: [], sinks: ['notes'] });
  });

  it('shows Obsidian as a place notes go, once it has a folder', () => {
    const obsidian = { enabled: true, folder: '/vault/Readest' };

    expect(byId(context({ settings: settings({ obsidian }) }), 'obsidian')).toMatchObject({
      sources: [],
      sinks: ['notes'],
    });
    expect(
      byId(context({ settings: settings({ obsidian: { ...obsidian, folder: '' } }) }), 'obsidian'),
    ).toBeUndefined();
    expect(
      byId(
        context({ settings: settings({ obsidian: { ...obsidian, enabled: false } }) }),
        'obsidian',
      ),
    ).toBeUndefined();
  });

  it('flags a vault folder this device can no longer open', async () => {
    const isDirectory = vi.fn(async () => false);
    const ctx = context({
      settings: settings({ obsidian: { enabled: true, folder: '/vault/Readest' } }),
      envConfig: { getAppService: async () => ({ isDirectory }) } as unknown as EnvConfigType,
    });

    await runConnectionCheck(byId(ctx, 'obsidian')!);

    expect(isDirectory).toHaveBeenCalledWith('/vault/Readest', 'None');
    expect(readFlowState().checks.obsidian).toMatchObject({
      ok: false,
      message: 'Folder not available',
    });
  });

  it('keeps showing web Google Drive when its token is gone, as needing attention', async () => {
    h.web = true;
    const ctx = context({
      settings: settings({ googleDrive: { enabled: true } }),
    });

    const drive = byId(ctx, 'gdrive');
    expect(drive).toBeDefined();
    await runConnectionCheck(drive!);
    h.web = false;

    expect(readFlowState().checks.gdrive).toMatchObject({ ok: false, message: 'Sign-in expired' });
  });

  it('keeps showing web OneDrive when its token is gone, as needing attention', async () => {
    h.web = true;
    const ctx = context({
      settings: settings({ onedrive: { enabled: true } }),
    });

    const onedrive = byId(ctx, 'onedrive');
    expect(onedrive).toBeDefined();
    await runConnectionCheck(onedrive!);
    h.web = false;

    expect(readFlowState().checks.onedrive).toMatchObject({
      ok: false,
      message: 'Sign-in expired',
    });
  });

  it('needs a Notion target as well as a token', () => {
    const ctx = context({ settings: settings({ notion: { enabled: true, accessToken: 't' } }) });
    expect(byId(ctx, 'notion')).toBeUndefined();
  });

  it('shows what a file backend is set to carry', () => {
    const ctx = context({
      settings: settings({
        webdav: { enabled: true, syncNotes: false, syncBooks: true, strategy: 'send' },
      }),
    });

    expect(byId(ctx, 'webdav')).toMatchObject({ sources: [], sinks: ['progress', 'books'] });
  });

  it('shows OPDS for an active catalog, as a book source', () => {
    const catalog = { id: '1', name: 'Feed', url: 'http://x' } as OPDSCatalog;

    expect(byId(context({ opdsCatalogs: [catalog] }), 'opds')).toMatchObject({
      sources: ['books'],
      sinks: [],
    });
    expect(byId(context({ opdsCatalogs: [{ ...catalog, deletedAt: 1 }] }), 'opds')).toBeUndefined();
  });

  it('shows BookDrop both ways, since it receives and sends book files', () => {
    h.tauri = true;
    const connector = byId(context(), 'localsend');
    h.tauri = false;

    expect(connector).toMatchObject({ sources: ['books'], sinks: ['books'] });
  });
});

describe('runConnectionCheck', () => {
  beforeEach(() => localStorage.clear());

  const connector = (check: () => Promise<{ ok: boolean; message?: string }>) => ({
    id: 'readwise' as const,
    title: 'Readwise',
    sources: [],
    sinks: [],
    check,
  });

  it('stores what the check found', async () => {
    await runConnectionCheck(connector(async () => ({ ok: true })));

    expect(readFlowState().checks.readwise).toMatchObject({ ok: true });
  });

  it('turns a throwing check into a failed one', async () => {
    await runConnectionCheck(
      connector(async () => {
        throw new Error('Token expired');
      }),
    );

    expect(readFlowState().checks.readwise).toMatchObject({ ok: false, message: 'Token expired' });
  });
});
