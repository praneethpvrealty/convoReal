// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from '@/lib/auth/end-session';
import { ENDED_SESSION_COOKIE } from '@/lib/auth/ended-session-cookie';

const STORAGE_KEY = 'sb-project-auth-token';
const CHUNK_SIZE = 3_000;
const SESSION_ID = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';

function storeChunkedSession() {
  const value =
    'base64-' +
    Buffer.from(
      JSON.stringify({
        access_token: `header.${Buffer.from(
          JSON.stringify({ session_id: SESSION_ID, pad: 'x'.repeat(2_500) })
        ).toString('base64url')}.signature`,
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

const cookies = () => document.cookie.split('; ');

const sessionCookies = () =>
  cookies()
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

  it('names the session at once and clears every cookie when the revoke never answers', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      requests.push(String(input));
      return new Promise(() => {});
    });
    storeChunkedSession();
    expect(sessionCookies()).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`]);
    const { createClient } = await import('./client');

    document.cookie = 'broken=%E0%A4%A; path=/';

    const ended = endSession(createClient().auth);
    await vi.advanceTimersByTimeAsync(1);
    expect(cookies()).toContain(`${ENDED_SESSION_COOKIE}=${SESSION_ID}`);
    await vi.advanceTimersByTimeAsync(2_001);
    await ended;

    expect(requests).toEqual([
      'https://project.supabase.co/auth/v1/logout?scope=global',
      'https://project.supabase.co/auth/v1/logout?scope=local',
    ]);
    expect(sessionCookies()).toEqual([]);
  });
});
