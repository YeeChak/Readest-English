import { md5 } from '@/utils/md5';
export const computeOpdsCatalogContentId = (url: string): string =>
  md5(`opds:${url.trim().toLowerCase()}`);
