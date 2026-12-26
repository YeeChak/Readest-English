import { useTranslation } from '@/hooks/useTranslation';
import { useEffect, useState } from 'react';
import envConfig from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { useReadFrogSyncStore as useSync } from '@/store/readFrogSyncStore';
import {
  exportPairing,
  parsePairing,
  settings as serverSettings,
  type PairingConfig,
} from '@/services/vocabulary/readFrogBridge';
import {
  folder,
  syncReadFrogFolder,
  syncReadFrogServer,
  listReadFrogSnapshots,
  createReadFrogSnapshot,
  restoreReadFrogSnapshot,
  exportReadFrogBackupJson,
  importReadFrogBackupJson,
} from '@/services/vocabulary/readFrogSync';
import { BoxedList } from '../primitives';

export function resolveFrogTarget(
  s: ReturnType<typeof useSync.getState>,
  settings: ReturnType<typeof useSettingsStore.getState>['settings'],
  backend: 'webdav' | 's3',
) {
  const transport = s.transport ?? (backend === 'webdav' ? 'WebDAV' : 'S3');
  const server = transport === 'sync-server';
  const dav = settings.webdav;
  const s3 = settings.s3;
  const active =
    transport === 'WebDAV'
      ? {
          url:
            (dav?.serverUrl ?? '').replace(/\/+$/, '') +
            '/' +
            (dav?.rootPath ?? '').replace(/^\/+/, ''),
          user: dav?.username,
          secret: dav?.password,
          region: 'auto',
        }
      : {
          url: (s3?.endpoint ?? '').replace(/\/+$/, '') + '/' + (s3?.bucket ?? ''),
          user: s3?.accessKeyId,
          secret: s3?.secretAccessKey,
          region: s3?.region,
        };
  const address = server || s.url ? s.url : active.url;
  const user = server ? '' : s.url ? s.user : active.user;
  const target = JSON.stringify([transport, address, server ? '' : s.prefix, user]);
  const same = s.target === target;
  const secret = server || s.url ? s.secret : active.secret;
  const region = server ? undefined : s.url ? s.region : active.region;
  let validFolder = true;
  if (!server) {
    try {
      folder(s.prefix);
    } catch {
      validFolder = false;
    }
  }
  const configured =
    serverSettings.shape.url.safeParse(address).success &&
    (server
      ? serverSettings.shape.token.safeParse(s.secret).success
      : validFolder && !!(user && secret && (transport !== 'S3' || s.url || s3?.bucket)));
  const needsAttention =
    !configured &&
    !!(server || s.url ? s.url : transport === 'WebDAV' ? dav?.serverUrl : s3?.endpoint);
  return { transport, server, active, target, same, configured, needsAttention, secret, region };
}
const patch = (update: Partial<ReturnType<typeof useSync.getState>>) =>
  useSync.setState({
    ...('url' in update || 'user' in update || 'prefix' in update || 'secret' in update
      ? { error: '' }
      : {}),
    ...update,
  });
export function ReadFrogSyncCard({ backend }: { backend: 'webdav' | 's3' }) {
  const _ = useTranslation();
  const { settings } = useSettingsStore();

  const s = useSync();
  const [include, setInclude] = useState(false);
  const { transport, server, active, target, same, secret, region } = resolveFrogTarget(
    s,
    settings,
    backend,
  );
  // Consent belongs to one export of the current account only.
  useEffect(() => setInclude(false), [target, secret, region]);
  const config = () =>
    server
      ? { transport, url: s.url, token: s.secret }
      : {
          transport,
          prefix: folder(s.prefix),
          ...(s.url ? { url: s.url, user: s.user, secret: s.secret, region: s.region } : active),
        };
  async function run(action: string, file?: File) {
    if (useSync.getState().busy) return;
    if (action === 'pair' || action === 'share') setInclude(false);
    patch({ busy: true, error: '' });
    try {
      const app = await envConfig.getAppService();
      if (!app) throw Error(_('Storage unavailable'));
      await useVocabularyStore.getState().load(app);
      if (useVocabularyStore.getState().loadFailed) throw Error(_('Storage unavailable'));
      if (action === 'pair' && file) {
        const p = parsePairing(await file.text());
        patch({
          transport: p.transport,
          url: p.url,
          user: p.user ?? '',
          secret: (p.transport === 'sync-server' ? p.token : p.secret) ?? '',
          region: p.region ?? 'auto',
          prefix: p.prefix ?? '',
        });
        return;
      }
      if (action === 'share') {
        await app.saveFile('readest-readfrog-pair.json', exportPairing(config(), include), {
          mimeType: 'application/json',
        });
        return;
      }
      if (action === 'export') {
        const raw = exportReadFrogBackupJson();
        await useVocabularyStore.getState().flush();
        await app.saveFile('read-frog-backup.json', raw, { mimeType: 'application/json' });
        return;
      }
      if (action === 'import' && file) {
        importReadFrogBackupJson(await file.text());
        await useVocabularyStore.getState().flush();
        return;
      }
      if (server) {
        const { url, token } = serverSettings.parse({ url: s.url, token: s.secret });
        const { events, ...state } = await syncReadFrogServer(
          url,
          token,
          same ? s.server : undefined,
        );
        patch({ target, server: state, index: undefined, snapshots: [], count: events.length });
      } else {
        const pair = parsePairing(exportPairing(config(), true));
        if (!pair.user || !pair.secret) throw Error(_('Supply the shared folder credentials'));
        const provider =
          transport === 'WebDAV'
            ? (
                await import('@/services/sync/providers/webdav/WebDAVProvider')
              ).createWebDAVProvider({
                enabled: true,
                serverUrl: pair.url,
                username: pair.user,
                password: pair.secret,
                rootPath: '/',
              })
            : (await import('@/services/sync/providers/s3/S3Provider')).createS3Provider({
                endpoint: pair.url,
                bucket: '',
                region: pair.region,
                accessKeyId: pair.user,
                secretAccessKey: pair.secret,
              });
        if (action === 'list' || action === 'backup') {
          const snapshots =
            action === 'list'
              ? await listReadFrogSnapshots(provider, s.prefix)
              : [
                  await createReadFrogSnapshot(provider, s.prefix),
                  ...(same ? (s.snapshots ?? []) : []),
                ];
          patch({
            target,
            index: same ? s.index : undefined,
            snapshots,
            ...(same ? {} : { items: 0, count: 0, last: undefined }),
          });
          return;
        }
        if (action !== 'sync') {
          await restoreReadFrogSnapshot(provider, action, s.prefix);
          return;
        }
        const { events, index, snapshots } = await syncReadFrogFolder(
          provider,
          s.prefix,
          same ? s.index : undefined,
        );
        patch({ target, index, snapshots, server: undefined, count: events.length });
      }
      patch({
        last: Date.now(),
        items: Object.values(useVocabularyStore.getState().entries).filter((e) => !e.deletedAt)
          .length,
      });
    } catch (error) {
      patch({
        error:
          error instanceof Error && error.name !== 'ZodError'
            ? error.message
            : _('Invalid Read Frog data or credentials'),
      });
    } finally {
      patch({ busy: false });
    }
  }
  const upload = (action: string, label: string) => (
    <label className='btn btn-sm eink-bordered'>
      {_(label)}
      <input
        className='sr-only'
        type='file'
        accept='.json'
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) void run(action, f);
          e.currentTarget.value = '';
        }}
      />
    </label>
  );
  return (
    <BoxedList title={_('Read Frog (陪读蛙) Unified Memory Sync')}>
      <fieldset disabled={s.busy} className='grid min-w-0 gap-3 p-4 text-sm'>
        <select
          aria-label={_('Read Frog transport')}
          className='select eink-bordered w-full'
          value={transport}
          onChange={(e) =>
            patch({
              transport: e.target.value as PairingConfig['transport'],
              url: '',
              user: '',
              secret: '',
              region: 'auto',
              prefix: 'read-frog/',
            })
          }
        >
          <option value='WebDAV'>{_('Shared WebDAV prefix')}</option>
          <option value='S3'>{_('Shared S3 prefix')}</option>
          <option value='sync-server'>{_('Self-hosted server (POST /sync)')}</option>
        </select>
        {!server && (
          <input
            className='input eink-bordered w-full'
            aria-label={_('Read Frog prefix')}
            value={s.prefix}
            onChange={(e) => patch({ prefix: e.target.value })}
          />
        )}
        {server || s.url ? (
          <>
            <input
              className='input eink-bordered w-full rtl:text-right'
              dir='ltr'
              type='url'
              aria-label={_('Server URL')}
              placeholder='https://…'
              value={s.url}
              onChange={(e) => patch({ url: e.target.value, secret: '' })}
            />
            {!server && (
              <input
                className='input eink-bordered w-full'
                aria-label={_('Username or Access Key ID')}
                value={s.user}
                onChange={(e) => patch({ user: e.target.value })}
              />
            )}
            <input
              className='input eink-bordered w-full'
              aria-label={_('Password or token')}
              type='password'
              autoComplete='off'
              placeholder={_('Password / token · this session only')}
              value={s.secret}
              onChange={(e) => patch({ secret: e.target.value })}
            />
          </>
        ) : (
          <p className='break-all'>
            {_('Using {{transport}} credentials', { transport })} · {active.url}
          </p>
        )}
        <p>
          {_('Sync shares all study history, including answers and deleted items, in plain JSON.')}
        </p>
        <div className='flex flex-wrap gap-2'>
          <button
            className='btn btn-sm btn-contrast'
            type='button'
            onClick={() => void run('sync')}
          >
            {s.busy ? '…' : _('Sync Now')}
          </button>
          {!server && (
            <button className='btn btn-sm' type='button' onClick={() => void run('backup')}>
              {_('Create snapshot')}
            </button>
          )}
          {!server && (
            <button className='btn btn-sm' type='button' onClick={() => void run('list')}>
              {_('List snapshots')}
            </button>
          )}
          {upload('import', 'Import Read Frog backup JSON')}
          <button className='btn btn-sm' type='button' onClick={() => void run('export')}>
            {_('Export Read Frog backup JSON')}
          </button>
        </div>
        <p role='status'>
          {_('{{items}} items · {{events}} events', {
            items: same ? (s.items ?? 0) : 0,
            events: same ? (s.count ?? 0) : 0,
          })}{' '}
          · {same && s.last ? new Date(s.last).toLocaleString() : _('Never synced')}
        </p>
        {s.error && (
          <p className='text-error break-all' role='alert'>
            {s.error}
          </p>
        )}
        {same && !server && !!s.snapshots?.length && (
          <details>
            <summary>{_('Merge snapshot')}</summary>
            {s.snapshots.map((name) => (
              <button
                type='button'
                className='btn btn-sm'
                key={name}
                onClick={() => void run(name)}
              >
                {new Date(Number(name.split('-')[3])).toLocaleString()}
              </button>
            ))}
          </details>
        )}
        <div className='flex flex-wrap gap-2'>
          {upload('pair', '导入联动配置')}
          <button type='button' className='btn btn-sm' onClick={() => void run('share')}>
            导出联动配置（给 Read Frog）
          </button>
        </div>
        <label>
          <input type='checkbox' checked={include} onChange={(e) => setInclude(e.target.checked)} />{' '}
          {_('Include plaintext password or token')}
        </label>
      </fieldset>
    </BoxedList>
  );
}
