import { md5 } from '@/utils/md5';
import type { ImportedDictionary } from '@/services/dictionaries/types';

export const DICTIONARY_KIND = 'dictionary';
export const DICTIONARY_SCHEMA_VERSION = 1;

export interface DictionarySyncedFields {
  name: string;
  kind: ImportedDictionary['kind'];
  lang?: string;
  addedAt: number;
  unsupported?: boolean;
  unsupportedReason?: string;
}

export const primaryDictionaryFile = (d: ImportedDictionary): string | null => {
  switch (d.kind) {
    case 'mdict':
      return d.files.mdx ?? null;
    case 'stardict':
      return d.files.ifo ?? null;
    case 'dict':
      return d.files.dict ?? null;
    case 'slob':
      return d.files.slob ?? null;
    case 'bgl':
      return d.files.bgl ?? null;
    case 'plugin':
      return d.files.pluginSource ?? null;
    default:
      return null;
  }
};

export const enumerateDictionaryFiles = (
  d: ImportedDictionary,
): { logical: string; lfp: string; byteSize: number }[] => {
  const out: { logical: string; lfp: string; byteSize: number }[] = [];
  const push = (filename?: string) => {
    if (!filename) return;
    out.push({
      logical: filename,
      lfp: `${d.bundleDir}/${filename}`,
      byteSize: 0,
    });
  };
  switch (d.kind) {
    case 'mdict':
      push(d.files.mdx);
      d.files.mdd?.forEach(push);
      d.files.css?.forEach(push);
      break;
    case 'stardict':
      push(d.files.ifo);
      push(d.files.idx);
      push(d.files.dict);
      push(d.files.syn);
      break;
    case 'dict':
      push(d.files.dict);
      push(d.files.index);
      break;
    case 'slob':
      push(d.files.slob);
      break;
    case 'bgl':
      push(d.files.bgl);
      break;
    case 'plugin':
      if (d.files.pluginSource) {
        out.push({
          logical: d.files.pluginSource,
          lfp: `${d.bundleDir}/${d.files.pluginSource}`,
          byteSize: d.plugin?.source.byteSize ?? 0,
        });
      }
      break;
  }
  return out;
};

export const computeDictionaryReplicaId = (
  partialMd5: string,
  byteSize: number,
  filenames: string[],
): string => {
  const sortedFilenames = [...filenames].sort();
  return md5(`${partialMd5}|${byteSize}|${sortedFilenames.join(',')}`);
};
