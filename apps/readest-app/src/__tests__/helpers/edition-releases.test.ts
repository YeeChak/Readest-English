import { expect, it, vi } from 'vitest';
import { ask } from '@tauri-apps/plugin-dialog';
import { fetch } from '@tauri-apps/plugin-http';
import { type as osType } from '@tauri-apps/plugin-os';
import { openExternalUrl } from '@/utils/open';
import { checkForAppUpdates } from '@/helpers/updater';
import type { TranslationFunc } from '@/hooks/useTranslation';
import { editionVersions, editionChangelog, editionReleaseApi } from '@/helpers/editionReleases';
import {
  DOWNLOAD_READEST_URL,
  READEST_UPDATER_FILE,
  READEST_NIGHTLY_UPDATER_FILE,
  READEST_CHANGELOG_FILE,
} from '@/services/constants';
import tauri from '../../../src-tauri/tauri.conf.json';

vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn() }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: vi.fn() }));
vi.mock('@/utils/open', () => ({ openExternalUrl: vi.fn() }));
vi.mock('@/components/UpdaterWindow', () => ({ setUpdaterWindowVisible: vi.fn() }));

it('uses English edition update endpoints on desktop and Android', () => {
  expect(editionReleaseApi).toBe('https://api.github.com/repos/YeeChak/Readest-English/releases');
  expect(DOWNLOAD_READEST_URL).toBe('https://github.com/YeeChak/Readest-English/releases/latest');
  for (const url of [
    READEST_UPDATER_FILE,
    READEST_NIGHTLY_UPDATER_FILE,
    READEST_CHANGELOG_FILE,
    ...tauri.plugins.updater.endpoints,
  ])
    expect(url.startsWith('https://github.com/YeeChak/Readest-English/releases/')).toBe(true);
});

it.each([
  'windows',
  'android',
] as const)('names and opens the same GitHub source on %s', async (os) => {
  vi.mocked(osType).mockReturnValue(os);
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json([
      {
        tag_name: 'english-v9.8.7',
        html_url: 'https://other.invalid',
        assets: [{ name: os === 'android' ? 'reader.apk' : 'setup.exe' }],
      },
    ]),
  );
  vi.mocked(ask).mockResolvedValueOnce(true);
  const translate: TranslationFunc = (key, values) =>
    key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name]));
  expect(await checkForAppUpdates(translate, false)).toBe(true);
  expect(fetch).toHaveBeenLastCalledWith(editionReleaseApi, expect.anything());
  expect(ask).toHaveBeenLastCalledWith(
    expect.stringContaining('YeeChak/Readest-English'),
    expect.anything(),
  );
  expect(openExternalUrl).toHaveBeenLastCalledWith(
    'https://github.com/YeeChak/Readest-English/releases/tag/english-v9.8.7',
  );
});

it('resolves only published edition tags and never follows external release links', () => {
  const feed = [
    {
      tag_name: 'english-v0.12.27-20261228',
      body: '- Fix',
      html_url: 'https://other.invalid',
      assets: [{ name: 'signed.apk' }],
    },
    { tag_name: 'v9.0.0' },
    { tag_name: 'english-v2.0.0', draft: true },
    { tag_name: 'english-v1.2.0-2026122801', prerelease: true },
  ];
  expect(editionVersions(feed)).toMatchObject([
    {
      version: '0.12.27',
      url: 'https://github.com/YeeChak/Readest-English/releases/tag/english-v0.12.27-20261228',
      files: ['signed.apk'],
    },
  ]);
  expect(editionVersions(feed, true)).toHaveLength(2);
  expect(editionChangelog(feed).releases['0.12.27']?.notes).toEqual(['Fix']);
});
