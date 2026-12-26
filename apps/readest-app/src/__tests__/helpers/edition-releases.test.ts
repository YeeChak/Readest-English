import { expect, it } from 'vitest';
import { editionVersions, editionChangelog } from '@/helpers/editionReleases';
import {
  READEST_UPDATER_FILE,
  READEST_NIGHTLY_UPDATER_FILE,
  READEST_CHANGELOG_FILE,
} from '@/services/constants';
import tauri from '../../../src-tauri/tauri.conf.json';
it('uses English edition update endpoints on desktop and Android', () => {
  for (const url of [
    READEST_UPDATER_FILE,
    READEST_NIGHTLY_UPDATER_FILE,
    READEST_CHANGELOG_FILE,
    ...tauri.plugins.updater.endpoints,
  ])
    expect(url.startsWith('https://github.com/YeeChak/Readest-English/releases/')).toBe(true);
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
