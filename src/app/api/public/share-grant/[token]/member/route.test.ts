import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  grantMemberCookie,
  isGrantMemberSession,
  mintGrantMemberSession,
  mintMemberViewToken,
} from '@/lib/pulse/member-view';

const TOKEN = 'g'.repeat(48);
const state = vi.hoisted(() => ({
  grant: null as Record<string, unknown> | null,
  error: null as { message: string } | null,
  cookie: undefined as string | undefined,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (state.cookie ? { value: state.cookie } : undefined),
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      from: () => query,
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: state.grant, error: state.error }),
    };
    return query;
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
}));

import { GET, POST } from './route';

const post = (member: unknown) =>
  POST(
    new Request(`https://x.test/api/public/share-grant/${TOKEN}/member`, {
      method: 'POST',
      body: JSON.stringify({ member }),
    }),
    { params: Promise.resolve({ token: TOKEN }) }
  );

beforeEach(() => {
  state.error = null;
  state.cookie = undefined;
  state.grant = {
    id: 'grant-1',
    account_id: 'account-1',
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    revoked_at: null,
  };
});

describe('[INB-075] share grant member session', () => {
  it('gives a member of the workspace a hidden session for this grant only', async () => {
    const response = await post(mintMemberViewToken('account-1'));
    expect(response.status).toBe(204);
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toContain('Max-Age=43200');
    expect(cookie).not.toMatch(/Domain=/i);
    const [name, value] = cookie.split(';')[0].split('=');
    expect(name).toBe(grantMemberCookie('grant-1'));
    expect(isGrantMemberSession('grant-1', value)).toBe(true);
    expect(isGrantMemberSession('grant-2', value)).toBe(false);
  });

  it('refuses a marker that is not a token of the workspace', async () => {
    for (const member of ['1', undefined, mintMemberViewToken('account-2')]) {
      const response = await post(member);
      expect(response.status).toBe(403);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  });

  it('answers as unknown for a missing, expired or revoked grant', async () => {
    const live = state.grant;
    for (const grant of [
      null,
      { ...live, expires_at: '2020-01-01T00:00:00Z' },
      { ...live, revoked_at: '2020-01-01T00:00:00Z' },
    ]) {
      state.grant = grant;
      const response = await post(mintMemberViewToken('account-1'));
      expect(response.status).toBe(404);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  });

  it('reports a failed lookup as a failure, so the page keeps its token', async () => {
    state.error = { message: 'down' };
    expect((await post(mintMemberViewToken('account-1'))).status).toBe(500);
  });

  it('says whether the browser sent the session back', async () => {
    const check = async () => {
      const response = await GET(new Request('https://x.test/'), {
        params: Promise.resolve({ token: TOKEN }),
      });
      return (await response.json()).data.remembered;
    };
    expect(await check()).toBe(false);
    state.cookie = mintGrantMemberSession('grant-2');
    expect(await check()).toBe(false);
    state.cookie = mintGrantMemberSession('grant-1');
    expect(await check()).toBe(true);
  });
});
