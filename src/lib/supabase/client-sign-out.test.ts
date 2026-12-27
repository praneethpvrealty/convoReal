// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from '@/lib/auth/end-session';

const STORAGE_KEY = 'sb-project-auth-token';
const CHUNK_SIZE = 3_000;

function storeChunkedSession() {
  const value =
    'base64-' +
    Buffer.from(
      JSON.stringify({
        access_token: `header.${'payload'.repeat(500)}.signature`,
        refresh_token: 'refresh',
        token_type: 'bearer',
        expires_in: 3_600,
        expires_at: Math.floor(Date.now() / 1000) + 3_600,
        user: { id: 'user-1' },
      })
    ).toString('base64url');
  for (let i = 0; i * CHUNK_SIZE < value.length; i++) {
    const chunk = value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    document.cookie = `${STORAGE_KEY}.${i}=${chunk}; path=/`;
  }
}

const sessionCookies = () =>
  document.cookie
    .split('; ')
    .map((cookie) => cookie.split('=')[0])
    .filter((name) => name.startsWith(STORAGE_KEY));

describe('[ACC-026] signing out of the web client', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (
          name: string,
          _options: unknown,
          run: (lock: { name: string }) => Promise<unknown>
        ) => run({ name }),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('clears every session cookie when the revoke never answers', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      requests.push(String(input));
      return new Promise(() => {});
    });
    storeChunkedSession();
    expect(sessionCookies()).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`]);
    const { createClient } = await import('./client');

    const ended = endSession(createClient().auth);
    await vi.advanceTimersByTimeAsync(2_001);
    await ended;

    expect(requests).toEqual([
      'https://project.supabase.co/auth/v1/logout?scope=global',
    ]);
    expect(sessionCookies()).toEqual([]);
  });
});
