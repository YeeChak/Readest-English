import { invoke } from '@tauri-apps/api/core';
import { stat } from '@tauri-apps/plugin-fs';
import { getInitializedAppService, isTauriAppPlatform } from '@/services/environment';
import { allowsSelfSignedCert } from '@/utils/tls';

export interface MediaProxyGrant {
  /** `scheme://host:port` of the upstream server. */
  origin: string;
  /**
   * `Authorization` header to send there, for a server that authenticates by
   * header rather than by a token in the URL. Held proxy-side, so it never
   * reaches the DOM and a refreshed token leaves the track URL untouched.
   */
  authorization?: string;
  /**
   * Extra headers to send there (a reverse proxy's own auth). Replaces the
   * set registered before; `{}` clears it.
   */
  headers?: Record<string, string>;
  /** The server accepts a self-signed certificate (see `allowsSelfSignedCert`). */
  allowSelfSignedCert?: boolean;
}

export const getMediaProxyBase = async (grant?: MediaProxyGrant): Promise<string | null> => {
  if (!isTauriAppPlatform()) return null;
  try {
    const origins = grant ? [grant.origin] : [];
    const selfSigned = grant && allowsSelfSignedCert(grant) ? origins : [];
    if (getInitializedAppService()?.isIOSApp) {
      return null;
    }
    const auth = grant?.authorization ? { [grant.origin]: grant.authorization } : undefined;
    const headers = grant?.headers ? { [grant.origin]: grant.headers } : undefined;
    return await invoke<string>('get_media_proxy_base', {
      origins: [...origins],
      auth,
      headers,
      selfSigned,
    });
  } catch (error) {
    console.warn('Media proxy unavailable, streaming tracks directly:', error);
    return null;
  }
};

/** The proxied form of an absolute track URL (token query included). */
export const proxiedMediaUrl = (base: string, upstreamUrl: string): string =>
  `${base}/media?u=${encodeURIComponent(upstreamUrl)}`;

/**
 * A loopback URL serving bytes [start, end) of a local file, with `Range`
 * support, so a media element can stream and seek audio stored inside a book
 * without the file being read into the WebView first. Null where there is no
 * proxy (see getMediaProxyBase) or the file is outside the asset scope.
 */
export const getMediaFileUrl = async (
  path: string,
  start: number,
  end: number,
  contentType: string,
): Promise<string | null> => {
  if (!isTauriAppPlatform() || getInitializedAppService()?.isIOSApp) return null;
  try {
    return await invoke<string>('get_media_file_url', { path, start, end, contentType });
  } catch (error) {
    console.warn('media proxy cannot serve the book file:', error);
    return null;
  }
};

/**
 * getMediaFileUrl for a whole local audio file. On desktop the asset protocol
 * answers a range request with at most 1,000 KiB, and macOS WebKit gives up on
 * a recording whose index is bigger than that: a long M4B reports "The
 * operation is not supported" and stays silent (#6848).
 */
export const getLocalMediaUrl = async (
  path: string,
  contentType: string,
): Promise<string | null> => {
  const size = await stat(path).then(
    (info) => info.size,
    () => null,
  );
  return size === null ? null : await getMediaFileUrl(path, 0, size, contentType);
};
