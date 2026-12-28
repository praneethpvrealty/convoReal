import { AuthClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { endSession } from './end-session';

const STORAGE_KEY = 'sb-test-auth-token';

const failure = (status: number, code?: string) => async () =>
  new Response(JSON.stringify({ msg: 'refused', error_code: code }), {
    status,
  });

function signedInBrowser(respond: () => Promise<Response>) {
  const stored = new Map<string, string>([
    [
      STORAGE_KEY,
      JSON.stringify({
        access_token: 'header.payload.signature',
        refresh_token: 'refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 'user-1' },
      }),
    ],
  ]);
  const requests: string[] = [];
  const events: string[] = [];
  const auth = new AuthClient({
    url: 'https://auth.test',
    storageKey: STORAGE_KEY,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => void stored.set(key, value),
      removeItem: (key) => void stored.delete(key),
    },
    fetch: async (input) => {
      requests.push(String(input));
      return respond();
    },
  });
  auth.onAuthStateChange((event) => void events.push(event));
  return { auth, stored, requests, events };
}

describe('[ACC-026] signing out ends the session on this device even when Supabase cannot revoke it', () => {
  it.each([
    ['a 500', failure(500)],
    ['a 503', failure(503)],
    ['a rate limit', failure(429)],
    [
      'no connection',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ],
  ])('removes the stored session after %s', async (_name, respond) => {
    const browser = signedInBrowser(respond);

    await endSession(browser.auth);

    expect(browser.stored.has(STORAGE_KEY)).toBe(false);
    expect(browser.events).toContain('SIGNED_OUT');
    expect((await browser.auth.getSession()).data.session).toBeNull();
    expect(browser.requests[0]).toBe('https://auth.test/logout?scope=global');
  });

  it.each([
    ['revoked', async () => new Response(null, { status: 204 })],
    ['already gone', failure(403, 'session_not_found')],
  ])('asks once when the session is %s', async (_name, respond) => {
    const browser = signedInBrowser(respond);

    await endSession(browser.auth);

    expect(browser.stored.has(STORAGE_KEY)).toBe(false);
    expect(browser.requests).toEqual(['https://auth.test/logout?scope=global']);
  });

  it('falls back to this device when a failed revoke keeps the session', async () => {
    const signOut = vi
      .fn()
      .mockResolvedValueOnce({ error: new Error('HTTP 503') })
      .mockResolvedValueOnce({ error: null });

    await endSession({ signOut });

    expect(signOut.mock.calls).toEqual([[], [{ scope: 'local' }]]);
  });

  it('leaves a completed sign-out alone', async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });

    await endSession({ signOut });

    expect(signOut.mock.calls).toEqual([[]]);
  });
});
