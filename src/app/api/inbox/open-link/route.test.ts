import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';
import { isMemberView } from '@/lib/pulse/member-view';

const getCurrentAccount = vi.fn();
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: () => getCurrentAccount(),
  toErrorResponse: () => NextResponse.json({}, { status: 401 }),
}));

import { GET } from './route';

const open = (url: string, extra = '') =>
  GET(
    new Request(
      `https://www.convoreal.com/api/inbox/open-link?url=${encodeURIComponent(url)}${extra}`
    )
  );

beforeEach(() => {
  getCurrentAccount.mockReset().mockResolvedValue({ accountId: 'account-1' });
});

describe('[INB-075] GET /api/inbox/open-link', () => {
  it('opens our link as the member, never as the contact', async () => {
    const res = await open(
      'https://acme.convoreal.com/?property_id=P1&v=contact-1&g=key'
    );
    const target = new URL(res.headers.get('location')!);
    expect(target.origin).toBe('https://acme.convoreal.com');
    expect(target.searchParams.get('property_id')).toBe('P1');
    expect(target.searchParams.get('g')).toBe('key');
    expect(target.searchParams.get('internal')).toBe('1');
    expect(target.searchParams.has('v')).toBe(false);
    const token = target.searchParams.get('member');
    expect(isMemberView('account-1', token)).toBe(true);
    expect(isMemberView('account-2', token)).toBe(false);
  });

  it('answers the mobile app with the link', async () => {
    const res = await open('https://www.convoreal.com/docs/t', '&format=json');
    expect(res.status).toBe(200);
    expect((await res.json()).data.url).toContain('/docs/t?internal=1&member=');
  });

  it.each([
    'https://evil.com/',
    'https://help.app.convoreal.com/x',
    'https://convoreal.com:8443/x',
    'https://convoreal.com.evil.com/',
    'https://www.convoreal.com@evil.com/',
    'javascript:alert(1)',
    '',
  ])('never redirects to %s', async (url) => {
    const res = await open(url);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('NOT_OWN_LINK');
    expect(res.headers.get('location')).toBeNull();
  });

  it('gives a signed-out caller no token', async () => {
    getCurrentAccount.mockRejectedValue(new Error('no session'));
    const res = await open('https://www.convoreal.com/docs/t');
    expect(res.status).toBe(401);
    expect(res.headers.get('location')).toBeNull();
  });
});
