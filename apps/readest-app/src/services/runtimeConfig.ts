export interface ReadestRuntimeConfig {
  apiBaseUrl?: string;
  fontBaseUrl?: string;
}

declare global {
  interface Window {
    __READEST_RUNTIME_CONFIG?: ReadestRuntimeConfig;
  }
}

// Where /runtime-config.js saves the config it sets, for the next page load.
export const RUNTIME_CONFIG_STORAGE_KEY = 'readest-runtime-config';

const getSavedRuntimeConfig = (): ReadestRuntimeConfig | undefined => {
  if (process.env['NEXT_PUBLIC_APP_PLATFORM'] !== 'web') return undefined;
  try {
    const saved = localStorage.getItem(RUNTIME_CONFIG_STORAGE_KEY);
    return saved ? JSON.parse(saved) : undefined;
  } catch {
    return undefined;
  }
};

export const getRuntimeConfig = () =>
  typeof window === 'undefined'
    ? undefined
    : (window.__READEST_RUNTIME_CONFIG ?? getSavedRuntimeConfig());

export const getServerRuntimeConfig = (): ReadestRuntimeConfig => ({
  apiBaseUrl:
    process.env['API_BASE_URL'] ??
    process.env['NEXT_PUBLIC_API_BASE_URL'] ??
    process.env['SITE_URL'],
  // Base URL of the directory holding the self-hosted CJK webfont bundles.
  // Readest's own CDN only answers CORS for readest.com origins, so a
  // self-hosted deployment on a custom domain has to serve them itself (#5550).
  // `||` not `??`: compose passes the variable through even when it is unset,
  // and an empty string would build root-relative font URLs.
  fontBaseUrl:
    process.env['FONT_BASE_URL'] || process.env['NEXT_PUBLIC_FONT_BASE_URL'] || undefined,
});
