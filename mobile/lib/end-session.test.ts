import { AuthClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from '@shared/lib/auth/end-session';

const STORAGE_KEY = 'sb-test-auth-token';
const STORAGE_DELAY_MS = 50;

const session = (name: string, expiresIn = 3_600) => ({
  access_token: `${name}.payload.signature`,
  refresh_token: name,
  token_type: 'bearer',
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id: name },
});

function signedInPhone(respond: () => Promise<Response>, expiresIn?: number) {
  const stored = new Map([
    [STORAGE_KEY, JSON.stringify(session('first', expiresIn))],
  ]);
  const requests: string[] = [];
  const slow = async <T>(run: () => T): Promise<T> => {
    await new Promise((resolve) => setTimeout(resolve, STORAGE_DELAY_MS));
    return run();
  };
  const auth = new AuthClient({
    url: 'https://auth.test',
    storageKey: STORAGE_KEY,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storage: {
      getItem: (key) => slow(() => stored.get(key) ?? null),
      setItem: (key, value) => slow(() => void stored.set(key, value)),
      removeItem: (key) => slow(() => void stored.delete(key)),
    },
    fetch: async (input) => {
      requests.push(String(input));
      return respond();
    },
  });
  return { auth, stored, requests };
}

describe('[ACC-026] signing out of the phone while Supabase hangs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function endPromptly(auth: InstanceType<typeof AuthClient>) {
    let ended = false;
    void endSession(auth).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(ended).toBe(true);
  }

  it.each([
    ['the revoke never answers', 3_600, '/logout?scope=global'],
    ['an expired token cannot refresh', -60, '/token?grant_type=refresh_token'],
  ])('removes the stored session when %s', async (_name, expiresIn, path) => {
    const phone = signedInPhone(() => new Promise(() => {}), expiresIn);

    await endPromptly(phone.auth);

    expect(phone.requests).toEqual([`https://auth.test${path}`]);
    expect(phone.stored.size).toBe(0);
  });

  it('undoes a refresh that was being stored as the session went', async () => {
    const phone = signedInPhone(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(Response.json(session('second'))), 1_840)
        ),
      -60
    );
    const write = vi.spyOn(phone.stored, 'set');

    await endPromptly(phone.auth);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(write).toHaveBeenCalledTimes(1);
    expect(phone.stored.size).toBe(0);
  });

  it('keeps the next sign-in when the hung revoke fails later', async () => {
    let fail: (error: Error) => void = () => {};
    const phone = signedInPhone(
      () => new Promise((_resolve, reject) => (fail = reject))
    );

    await endPromptly(phone.auth);
    phone.stored.set(STORAGE_KEY, JSON.stringify(session('next')));
    fail(new TypeError('Network request timed out'));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(phone.requests).toHaveLength(1);
    expect(phone.stored.get(STORAGE_KEY)).toContain('next');
  });
});
