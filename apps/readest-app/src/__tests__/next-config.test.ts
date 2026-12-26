// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';
import nextConfig from '../../next.config.mjs';

/** Next's own `getCloneableBody` fallback (`DEFAULT_BODY_CLONE_SIZE_LIMIT`). */
const NEXT_DEFAULT_BODY_CLONE_LIMIT = 10 * 1024 * 1024;

/** Re-evaluate next.config.mjs as the Docker image builds it. */
const loadSelfHostedConfig = async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'web');
  vi.stubEnv('BUILD_STANDALONE', 'true');
  vi.resetModules();
  return (await import('../../next.config.mjs')).default;
};

describe('Next.js static asset headers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test('keeps web reader and annotation routes without a hosted book share', async () => {
    const web = await loadSelfHostedConfig();
    const rules = await web.rewrites?.();
    expect(Array.isArray(rules) && rules.map((rule) => rule.source)).toEqual([
      '/reader/:ids',
      '/o/book/:hash/annotation/:id',
    ]);
  });

  test('omits server routes during static export', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
    vi.resetModules();
    const tauri = (await import('../../next.config.mjs')).default;
    expect(tauri.output).toBe('export');
    expect(tauri.rewrites).toBeUndefined();
    expect(tauri.headers).toBeUndefined();
  });
  test('keeps bundled workers cross-origin isolated', async () => {
    const web = await loadSelfHostedConfig();
    const rules = ((await web.headers?.()) ?? []) as Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    const staticRule = rules.find((rule) => rule.source === '/_next/static/:path*');

    expect(staticRule?.headers).toContainEqual({
      key: 'Cross-Origin-Embedder-Policy',
      value: 'require-corp',
    });
  });
});

describe('Proxy request body clone limit', () => {
  // `middleware.ts` matches every /api/* route, and Next buffers a clone of the
  // request body so both the middleware and the route handler can read it. Past
  // `experimental.proxyClientMaxBodySize` the clone is truncated and the route
  // handler sees a short body with a clean `end` — a silently corrupt upload,
  // not an error (#6091).
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test('every build raises it past the truncating default', () => {
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeGreaterThan(
      NEXT_DEFAULT_BODY_CLONE_LIMIT,
    );
  });

  test('uses the same request buffer budget in Docker after inbox removal', async () => {
    const selfHosted = await loadSelfHostedConfig();
    expect(selfHosted.output).toBe('standalone');
    expect(selfHosted.experimental?.proxyClientMaxBodySize).toEqual(
      nextConfig.experimental?.proxyClientMaxBodySize,
    );
  });
});

describe('Browser-only database WASM', () => {
  // The web build stores its database in turso's WASM build; Tauri uses the
  // native turso crate. Tauri embeds every file in `out/` into the binary, so
  // the WASM chunk must not be emitted there (a 12.7MB file, 3.3MB in the APK).
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const loadConfig = async (platform: string) => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', platform);
    vi.resetModules();
    return (await import('../../next.config.mjs')).default;
  };

  test('the Tauri build stubs the package the web database imports', async () => {
    const tauri = await loadConfig('tauri');
    expect(tauri.turbopack?.resolveAlias?.['@readest/turso-database-wasm/webpack']).toBe(
      './src/utils/stub.ts',
    );
  });

  test('the web build keeps it', async () => {
    const web = await loadConfig('web');
    expect(web.turbopack?.resolveAlias?.['@readest/turso-database-wasm/webpack']).toBeUndefined();
  });
});

describe('Service worker precache', () => {
  // sw.ts serves its offline fallback from the precache only, so the web build
  // has to add /offline to the manifest, next to the public/ files.
  type ManifestEntry = { url: string; revision: string | null; size: number };
  type SerwistOptions = {
    manifestTransforms?: ((manifest: ManifestEntry[]) => Promise<{ manifest: ManifestEntry[] }>)[];
  };

  afterEach(() => {
    vi.doUnmock('@serwist/next');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test('the web build precaches the offline page', async () => {
    const withSerwistInit = vi.fn((_options: SerwistOptions) => (config: unknown) => config);
    vi.doMock('@serwist/next', () => ({ default: withSerwistInit }));
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'web');
    vi.resetModules();
    await import('../../next.config.mjs');
    expect(withSerwistInit, 'the web build sets up Serwist').toHaveBeenCalled();

    let manifest: ManifestEntry[] = [
      { url: '/vendor/pdfjs/pdf.worker.min.mjs', revision: 'r1', size: 1 },
    ];
    for (const transform of withSerwistInit.mock.lastCall?.[0].manifestTransforms ?? []) {
      ({ manifest } = await transform(manifest));
    }
    const urls = manifest.map(({ url }) => url);

    expect(urls, 'the precache lists the offline page').toContain('/offline');
    expect(urls).toContain('/vendor/pdfjs/pdf.worker.min.mjs');
  });
});
