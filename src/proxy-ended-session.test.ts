import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ENDED_SESSION_COOKIE } from '@/lib/auth/ended-session-cookie';

import { proxy } from './proxy';

const STORAGE_KEY = 'sb-project-auth-token';
const HOUR = 3_600;

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

function session(id: string, expiresIn = HOUR) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: [
      encode({ alg: 'HS256', typ: 'JWT' }),
      encode({
        session_id: id,
        sub: 'user-1',
        exp: now + expiresIn,
        pad: 'x'.repeat(2_500),
      }),
      encode('signature'),
    ].join('.'),
    refresh_token: `refresh-${id}`,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: now + expiresIn,
    user: { id: 'user-1' },
  };
}

type Jar = Map<string, string>;

function jarHolding(id: string, expiresIn?: number): Jar {
  const value = `base64-${encode(session(id, expiresIn))}`;
  return new Map([
    [`${STORAGE_KEY}.0`, value.slice(0, 3_000)],
    [`${STORAGE_KEY}.1`, value.slice(3_000)],
  ]);
}

async function visit(jar: Jar, path: string) {
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  const response = await proxy(
    new NextRequest(`https://example.com${path}`, { headers: { cookie } })
  );
  for (const { name, value, maxAge } of response.cookies.getAll()) {
    if (maxAge === 0) jar.delete(name);
    else jar.set(name, value);
  }
  return response;
}

const sentTo = (response: Response) => {
  const location = response.headers.get('location');
  return location && location.replace('https://example.com', '');
};

describe('[ACC-026] the proxy drops a session this browser signed out of', () => {
  const requests: string[] = [];

  beforeEach(() => {
    requests.length = 0;
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      requests.push(url.replace('https://project.supabase.co/auth/v1', ''));
      return Response.json(
        url.includes('/token') ? session('ended') : { id: 'user-1' }
      );
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function jarWithLateRefresh() {
    const jar = jarHolding('ended', -60);
    const late = visit(new Map(jar), '/api/contacts');
    jar.clear();
    jar.set(ENDED_SESSION_COOKIE, 'ended');
    for (const { name, value } of (await late).cookies.getAll()) {
      if (value) jar.set(name, value);
    }
    expect(requests[0]).toBe('/token?grant_type=refresh_token');
    expect(jar.has(`${STORAGE_KEY}.0`)).toBe(true);
    requests.length = 0;
    return jar;
  }

  it.each([
    ['/login', null],
    ['/', null],
    ['/dashboard', '/login'],
    ['/den/properties', '/den/login'],
    ['/buyer/matches', '/buyer/login'],
  ])(
    'after a refresh that answered late, opens %s signed out',
    async (path, destination) => {
      const jar = await jarWithLateRefresh();

      const response = await visit(jar, path);

      expect(sentTo(response)).toBe(destination);
      expect([...jar.keys()]).toEqual([ENDED_SESSION_COOKIE]);
      expect(requests).toEqual([]);
    }
  );

  it('keeps it from the route the request goes on to', async () => {
    const jar = await jarWithLateRefresh();

    const response = await visit(jar, '/api/contacts');

    expect(
      response.headers.get('x-middleware-override-headers')?.split(',')
    ).toContain('cookie');
    expect(response.headers.get('x-middleware-request-cookie')).toBe(
      `${ENDED_SESSION_COOKIE}=ended`
    );
  });

  it('refuses it an expired token without refreshing it', async () => {
    const jar = jarHolding('ended', -60);
    jar.set(ENDED_SESSION_COOKIE, 'ended');

    const response = await visit(jar, '/api/whatsapp/config');

    expect(response.status).toBe(401);
    expect(requests).toEqual([]);
  });

  it('lets the next sign-in through', async () => {
    const jar = jarHolding('next');
    jar.set(ENDED_SESSION_COOKIE, 'ended');

    const response = await visit(jar, '/login');

    expect(sentTo(response)).toBe('/dashboard');
    expect(jar.has(`${STORAGE_KEY}.0`)).toBe(true);
  });

  it('keeps a Google sign-in that has begun', async () => {
    const jar = await jarWithLateRefresh();
    jar.set(`${STORAGE_KEY}-code-verifier`, 'verifier');

    await visit(jar, '/login');

    expect([...jar.keys()].sort()).toEqual([
      ENDED_SESSION_COOKIE,
      `${STORAGE_KEY}-code-verifier`,
    ]);
  });

  it.each(['', 'base64-', 'base64-@@@', '{}', 'null'])(
    'serves the page when the session cookie is %j',
    async (value) => {
      const jar: Jar = new Map([
        [STORAGE_KEY, value],
        [ENDED_SESSION_COOKIE, 'ended'],
      ]);

      const response = await visit(jar, '/login');

      expect(sentTo(response)).toBeNull();
    }
  );
});
