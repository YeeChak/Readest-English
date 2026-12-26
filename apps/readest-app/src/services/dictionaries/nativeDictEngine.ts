import { invoke, isTauri } from '@tauri-apps/api/core';
import { isTauriAppPlatform } from '@/services/environment';

export interface DictOpenInfo {
  dictId: string;
  bookname: string;
  wordcount: number;
  idxfilesize: number;
  idxoffsetbits: 32 | 64;
  sametypesequence: string;
  synonymCount: number;
}

export interface DictEntry {
  headword: string;
  /** Untrusted dictionary content. Sanitize markup before rendering. */
  definition: string;
  /** StarDict field code, e.g. m (text), h (HTML), x (XDXF). */
  format: string;
  phonetic?: string;
}

export interface DictEngineStats {
  openDictCount: number;
  cachedEntries: number;
  cacheHits: number;
  cacheMisses: number;
  estimatedIndexBytes: number;
}

export interface FileHashResult {
  sha256Hex: string;
  sizeBytes: number;
  mtimeMs: number;
}

export type FileHashBatchItem = { path: string } & (
  | { result: FileHashResult; error: null }
  | { result: null; error: string }
);

export function isNativeDictEngineAvailable(): boolean {
  return typeof window !== 'undefined' && isTauriAppPlatform() && isTauri();
}

// A browser has no local handles. Native IO and permission errors still
// propagate so a sync caller never treats a failed read as a valid digest.
async function native<T>(command: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  return isNativeDictEngineAvailable() ? invoke<T>(command, args) : fallback;
}

export function openNativeStarDict(dictId: string, ifoPath: string) {
  return native<DictOpenInfo | null>('dict_open_stardict', { dictId, ifoPath }, null);
}

export function lookupNativeDict(dictId: string, candidates: string[], maxResults?: number) {
  return native<DictEntry[]>('dict_lookup', { dictId, candidates, maxResults }, []);
}

export function prefixSearchNativeDict(dictId: string, prefix: string, limit?: number) {
  return native<string[]>('dict_prefix_search', { dictId, prefix, limit }, []);
}

export function closeNativeDict(dictId: string) {
  return native<boolean>('dict_close', { dictId }, false);
}

export function getNativeDictStats() {
  return native<DictEngineStats | null>('dict_engine_stats', {}, null);
}

export function hashFileNative(path: string) {
  return native<FileHashResult | null>('hash_file_sha256', { path }, null);
}

export function hashFilesBatchNative(paths: string[]) {
  return native<FileHashBatchItem[]>('hash_files_batch', { paths }, []);
}
