import semver from 'semver';

export const editionRepository = 'YeeChak/Readest-English';
export const editionRepositoryUrl = `https://github.com/${editionRepository}`;
export const editionReleases = `${editionRepositoryUrl}/releases`;
export const editionReleaseApi = `https://api.github.com/repos/${editionRepository}/releases`;

interface EditionRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at: string;
  body?: string;
  assets?: { name: string }[];
}

// The date suffix of an English release tag identifies the build, not a prerelease.
export function editionVersions(data: unknown, nightly = false) {
  if (!Array.isArray(data)) throw new Error('Invalid release list');
  return (data as EditionRelease[]).flatMap((item) => {
    const match = /^english-v(\d+\.\d+\.\d+)(?:-(\d{8}|\d{10}))?$/.exec(item?.tag_name);
    if (!match?.[1] || item.draft || (!nightly && item.prerelease)) return [];
    const stamp = match[2];
    const version = stamp?.length === 10 ? match[1] + '-' + stamp : match[1];
    if (!semver.valid(version) || (!nightly && stamp?.length === 10)) return [];
    return [
      {
        version,
        url: editionReleases + '/tag/' + item.tag_name,
        date: item.published_at,
        notes: (item.body ?? '')
          .split(/\r?\n/)
          .map((line) => line.replace(/^[-#]+\s*/, '').trim())
          .filter(Boolean),
        files: item.assets?.map((a) => a.name) ?? [],
      },
    ];
  });
}
export const editionChangelog = (data: unknown) => ({
  releases: Object.fromEntries(
    editionVersions(data)
      .reverse()
      .map(({ version, date, notes }) => [version, { date, notes }]),
  ),
});
