import { ReadFrogSyncCard } from './ReadFrogSyncCard';
import { useState, useEffect } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useFileSyncStore } from '@/store/fileSyncStore';
import type { SyncEntityKind } from '@/services/sync/file/entities';
import { BoxedList, SettingsSwitchRow, SettingsRow } from '../primitives';

const labels: Record<SyncEntityKind, string> = {
  vocabulary: 'Vocabulary & FSRS Spaced Repetition',
  aiConfig: 'Unified AI Providers, Prompts & Routing',
  settings: 'Reader & Learning Settings',
  dictionaries: 'Custom Dictionary Metadata',
  bookshelves: 'Bookshelves & Collections',
};
const preferenceKey = 'readest-local-first-preferences';
export default function LocalFirstSyncSection({
  backend = 'webdav',
  retry,
  disabled,
}: {
  backend?: 'webdav' | 's3';
  retry: () => Promise<void>;
  disabled?: boolean;
}) {
  const _ = useTranslation();
  const s = useFileSyncStore();
  const p = s.entitySyncPrefs;
  const [password, change] = useState('');
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
      const store = useFileSyncStore.getState();
      if (saved && !store.activeKind) {
        const prefs = { ...store.entitySyncPrefs };
        for (const key of [
          ...(Object.keys(labels) as SyncEntityKind[]),
          'dictionaryBinaries',
        ] as const) {
          const value = saved.entitySyncPrefs?.[key];
          if (typeof value === 'boolean') prefs[key] = value;
        }
        const limit = saved.entitySyncPrefs?.maxDictionaryBinaryMB;
        if (Number.isFinite(limit) && limit >= 1) prefs.maxDictionaryBinaryMB = limit;
        useFileSyncStore.setState({
          entitySyncPrefs: prefs,
          e2eeEnabled:
            typeof saved.e2eeEnabled === 'boolean' ? saved.e2eeEnabled : store.e2eeEnabled,
        });
      }
    } catch {
      /* Private browsing may block storage. */
    }
    return useFileSyncStore.subscribe(({ entitySyncPrefs, e2eeEnabled }, prev) => {
      if (entitySyncPrefs === prev.entitySyncPrefs && e2eeEnabled === prev.e2eeEnabled) return;
      try {
        localStorage.setItem(preferenceKey, JSON.stringify({ entitySyncPrefs, e2eeEnabled }));
      } catch {
        /* Session-only preferences. */
      }
    });
  }, []);
  return (
    <div className='mt-4 space-y-4 text-sm'>
      <ReadFrogSyncCard backend={backend} />
      <BoxedList title={_('Local-first sync')}>
        {(Object.keys(labels) as SyncEntityKind[]).map((k) => {
          const info = s.entityStatuses[k];
          return (
            <SettingsSwitchRow
              key={k}
              label={_(labels[k])}
              checked={p[k]}
              disabled={!!s.activeKind}
              onChange={() => s.setEntitySyncPrefs({ [k]: !p[k] })}
              description={
                <>
                  <span
                    className={
                      'badge badge-sm ' +
                      (info.status === 'error'
                        ? 'badge-error'
                        : info.status === 'ok'
                          ? 'badge-success'
                          : 'badge-ghost')
                    }
                  >
                    {_(info.status)}
                  </span>{' '}
                  {info.lastSyncedAt
                    ? new Date(info.lastSyncedAt).toLocaleString()
                    : _('Never synced')}
                </>
              }
            />
          );
        })}
        <SettingsSwitchRow
          label={_('Dictionary Binary Files')}
          checked={p.dictionaryBinaries}
          disabled={!!s.activeKind || !p.dictionaries}
          onChange={() => s.setEntitySyncPrefs({ dictionaryBinaries: !p.dictionaryBinaries })}
        />
        {p.dictionaryBinaries && (
          <SettingsRow label={_('Max File Size (MB)')}>
            <input
              type='number'
              min={1}
              disabled={!!s.activeKind}
              className='input input-sm w-24'
              value={p.maxDictionaryBinaryMB}
              onChange={(e) =>
                s.setEntitySyncPrefs({ maxDictionaryBinaryMB: Math.max(1, Number(e.target.value)) })
              }
            />
          </SettingsRow>
        )}
      </BoxedList>
      <BoxedList title={_('End-to-End Encryption')}>
        <SettingsSwitchRow
          label={_('AES-256-GCM')}
          checked={s.e2eeEnabled}
          disabled={!!s.activeKind}
          description={_(
            'Encrypts remembered API keys, vocabulary notes and reader settings on WebDAV/S3. Keys are omitted without encryption. Books, annotations, shelves and dictionary files are outside this protection.',
          )}
          onChange={() => {
            change('');
            s.setEncryption(!s.e2eeEnabled);
          }}
        />
        {s.e2eeEnabled && (
          <label className='block p-3'>
            {_('Passphrase for this session')}
            <input
              className='input w-full'
              autoComplete='off'
              type='password'
              disabled={!!s.activeKind}
              value={password}
              onChange={(e) => {
                change(e.target.value);
                s.setEncryption(true, e.target.value);
              }}
            />
          </label>
        )}
      </BoxedList>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span>
          {_('Outbox')} · {s.outboxPendingCount}
        </span>
        <button
          type='button'
          className='btn btn-sm'
          disabled={disabled || busy || !s.outboxPendingCount}
          onClick={async () => {
            wait(true);
            fail(false);
            try {
              await retry();
            } catch {
              fail(true);
            } finally {
              wait(false);
            }
          }}
        >
          {_('Retry Pending')}
        </button>
      </div>
      {failed && <p role='alert'>{_('Sync failed.')}</p>}
      <details>
        <summary>
          {_('Recent conflicts')} ({s.recentConflicts.length})
        </summary>
        {s.recentConflicts
          .slice()
          .reverse()
          .map((r, i) => (
            <p key={i} className='break-all py-1 text-xs'>
              {r.path} · {_('Merge retry')} {r.attempt} · {new Date(r.at).toLocaleString()}
            </p>
          ))}
      </details>
    </div>
  );
}
