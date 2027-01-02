import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state: { request: Record<string, unknown>; views: number } = {
  request: {},
  views: 0,
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: state.request, error: null }),
    };
    return { from: () => query };
  },
}));

vi.mock('@/lib/documents/track-view', () => ({
  trackDocumentView: async () => {
    state.views += 1;
  },
}));

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const open = (password = 'secret', ip = '10.0.0.1') =>
  POST(
    new Request('http://test/api/public/documents/verify', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify({ token: 'k'.repeat(48), password }),
    })
  );

beforeEach(() => {
  vi.stubEnv('REDIS_URL', '');
  __resetRateLimitForTests();
  state.views = 0;
  state.request = {
    id: 'req-1',
    account_id: 'account-1',
    status: 'approved',
    share_token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    access_password: 'secret',
    property: {
      id: 'prop-1',
      account_id: 'account-1',
      type: 'Villa',
      documents: [
        JSON.stringify({
          url: 'property-documents/account-1/deed.pdf',
          title: 'Sale deed',
        }),
      ],
      floor_plans: [],
    },
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('[DOC-004] POST /api/public/documents/verify', () => {
  it('returns the documents of the listing the link was made for', async () => {
    const res = await open();
    expect(res.status).toBe(200);
    expect((await res.json()).documents).toEqual([
      expect.objectContaining({
        url: expect.stringMatching(/^\/api\/public\/documents\/\w+\/0\?k=/),
      }),
    ]);
    expect(state.views).toBe(1);
  });

  it('returns nothing for a listing in another workspace', async () => {
    (state.request.property as Record<string, unknown>).account_id =
      'account-2';
    const res = await open();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Invalid share link' });
    expect(state.views).toBe(0);
  });

  it('[SAF-005] returns nothing for a listing ConvoReal has hidden', async () => {
    (state.request.property as Record<string, unknown>).moderation_hold_at =
      '2026-12-29';
    expect((await open()).status).toBe(404);
    expect(state.views).toBe(0);
  });

  it('does not open a link that has no expiry', async () => {
    state.request.share_token_expires_at = null;
    expect((await open()).status).toBe(410);
    expect(state.views).toBe(0);
  });
});

describe('[DOC-006] password attempts on a document link', () => {
  const HOUR = 3_600_000;

  beforeEach(() => {
    vi.useFakeTimers();
    state.request.access_password = '483926';
    state.request.share_token_expires_at = new Date(
      Date.now() + 48 * HOUR
    ).toISOString();
  });

  const refusedOf = async (tries: number, from: (n: number) => string) => {
    let refused = 0;
    for (let n = 0; n < tries; n += 1) {
      const { status } = await open('wrong', from(n));
      if (status === 401) refused += 1;
      else expect(status).toBe(429);
    }
    return refused;
  };

  it('are 50 for one address, however long it waits between them', async () => {
    const refused = await refusedOf(200, (n) => {
      if (n > 0 && n % 5 === 0) vi.advanceTimersByTime(HOUR);
      return '10.0.0.1';
    });
    expect(refused).toBe(50);
  });

  it('are 50 for all addresses together', async () => {
    expect(await refusedOf(200, (n) => `10.0.0.${n}`)).toBe(50);
  });

  it('do not open it once used up, and leave other links alone', async () => {
    await refusedOf(50, (n) => `10.0.0.${n}`);
    const res = await open('483926', '10.0.1.1');
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/ask .* new link/i);
    expect(state.views).toBe(0);

    state.request.id = 'req-2';
    expect((await open('483926', '10.0.1.1')).status).toBe(200);
  });

  it('leave room for a recipient who mistypes and comes back', async () => {
    expect(await refusedOf(3, () => '10.0.0.1')).toBe(3);
    for (let visit = 0; visit < 20; visit += 1) {
      vi.advanceTimersByTime(HOUR);
      expect((await open(' 483926 ')).status).toBe(200);
    }
  });
});
