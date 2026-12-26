import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

test('no billing, hosted identity or analytics SDKs are installed', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const packages = Object.keys({
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.optionalDependencies,
  });
  const forbidden: string[] = JSON.parse(readFileSync('test-data/forbidden-sdks.json', 'utf8'));
  expect(
    packages.filter((name) =>
      forbidden.some(
        (sdk) => name.startsWith('@' + sdk + '/') || name === sdk || name.startsWith(sdk + '-'),
      ),
    ),
  ).toEqual([]);
});

test('all reader features are available on a fresh install', async () => {
  const gates = await import('@/utils/access');
  expect(gates).toHaveProperty('isLocalFirstEdition');
  for (const [name, gate] of Object.entries(gates)) {
    expect(name).toMatch(/^is/);
    expect(Reflect.apply(gate, undefined, []), name).toBe(true);
  }
});

test('the local session renders children without contacting a server', async () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  try {
    const { AuthProvider, useAuth } = await import('@/context/AuthContext');
    const { result, unmount } = renderHook(useAuth, {
      wrapper: ({ children }) => createElement(AuthProvider, { children }),
    });
    expect(result.current).toMatchObject({ token: null, user: null });
    result.current.login();
    result.current.logout();
    await expect(result.current.refresh()).resolves.toBe(false);
    unmount();
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
