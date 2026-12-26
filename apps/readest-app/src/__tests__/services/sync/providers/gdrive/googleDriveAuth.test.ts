// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import {
  createGoogleDriveAuth,
  resolveGoogleAccountLabel,
} from '@/services/sync/providers/gdrive/googleDriveAuth';
import { createGoogleDriveProvider } from '@/services/sync/providers/gdrive/GoogleDriveProvider';
import type { FetchFn } from '@/services/sync/providers/oauth/tokenEndpoint';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Google Drive token recovery', () => {
  const makeAuth = (fetchFn: FetchFn) => {
    const tokens = { accessToken: 'expired', refreshToken: 'renew', expiresAt: 0 };
    const persistence = {
      load: vi.fn(async () => tokens),
      save: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
    };
    const auth = createGoogleDriveAuth({
      clientId: 'test',
      fetchFn,
      persistence,
      initialTokens: tokens,
    });
    return { auth, persistence };
  };

  test('aborts a shared stalled refresh, keeps credentials and allows a fresh request', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi
        .fn<FetchFn>()
        .mockImplementationOnce(
          (_, init) =>
            new Promise((_, reject) => {
              init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
            }),
        )
        .mockResolvedValueOnce(json({ access_token: 'fresh', expires_in: 3600 }));
      const { auth, persistence } = makeAuth(fetchFn);
      const waiting = Promise.allSettled([auth.getAccessToken(), auth.getAccessToken()]);
      await vi.advanceTimersByTimeAsync(12000);
      for (const result of await waiting) {
        expect(result).toMatchObject({ status: 'rejected', reason: { code: 'NETWORK' } });
      }
      expect(persistence.clear).not.toHaveBeenCalled();
      expect(await auth.getAccessToken()).toBe('fresh');
      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(persistence.save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not back off and replay a revoked grant', async () => {
    const { auth, persistence } = makeAuth(async () => json({ error: 'invalid_grant' }, 400));
    const sleep = vi.fn();
    const provider = createGoogleDriveProvider(auth, vi.fn(), { sleep });
    await expect(provider.list('/Readest')).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      status: 400,
    });
    expect(sleep).not.toHaveBeenCalled();
    expect(persistence.clear).toHaveBeenCalledOnce();
  });
});

describe('resolveGoogleAccountLabel', () => {
  test('returns the email address from about.get', async () => {
    const fetchFn = vi.fn(async () =>
      json({ user: { emailAddress: 'a@b.com', displayName: 'A B' } }),
    ) as unknown as FetchFn;
    expect(await resolveGoogleAccountLabel('AT', fetchFn)).toBe('a@b.com');
  });

  test('falls back to the display name when emailAddress is absent', async () => {
    const fetchFn = vi.fn(async () => json({ user: { displayName: 'A B' } })) as unknown as FetchFn;
    expect(await resolveGoogleAccountLabel('AT', fetchFn)).toBe('A B');
  });

  test('returns null on a non-ok response', async () => {
    const fetchFn = vi.fn(async () => json({}, 500)) as unknown as FetchFn;
    expect(await resolveGoogleAccountLabel('AT', fetchFn)).toBeNull();
  });

  test('sends the access token as a bearer header against the about.get URL', async () => {
    const fetchFn = vi.fn(async () => json({ user: {} })) as unknown as FetchFn;
    await resolveGoogleAccountLabel('AT', fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('/about'),
      expect.objectContaining({ headers: { Authorization: 'Bearer AT' } }),
    );
  });
});
