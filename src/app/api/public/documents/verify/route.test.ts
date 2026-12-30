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

describe('[DOC-006] guessing the password of a document link', () => {
  const HOUR = 3_600_000;

  beforeEach(() => {
    vi.useFakeTimers();
    state.request.access_password = '8391';
    state.request.share_token_expires_at = new Date(
      Date.now() + 48 * HOUR
    ).toISOString();
  });

  const tryEveryPassword = async (beforeEachGuess: (n: number) => string) => {
    const answers = { refused: 0, blocked: 0, opened: 0 };
    for (let n = 0; n < 9_000 && !answers.opened; n += 1) {
      const { status } = await open(String(1_000 + n), beforeEachGuess(n));
      if (status === 401) answers.refused += 1;
      else if (status === 429) answers.blocked += 1;
      else if (status === 200) answers.opened += 1;
    }
    return answers;
  };

  it('stops one address that keeps to eight a minute until the link expires', async () => {
    const answers = await tryEveryPassword((n) => {
      if (n > 0 && n % 8 === 0) vi.advanceTimersByTime(60_000);
      return '10.0.0.1';
    });
    expect(answers).toEqual({ refused: 50, blocked: 8_950, opened: 0 });
  });

  it('stops guesses that each come from a new address', async () => {
    const answers = await tryEveryPassword(
      (n) => `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}`
    );
    expect(answers).toEqual({ refused: 50, blocked: 8_950, opened: 0 });
  });

  it('refuses the right password too by then, and says what to do', async () => {
    for (let n = 0; n < 50; n += 1) await open('0000', `10.0.1.${n}`);
    const res = await open('8391', '10.0.2.1');
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/ask .* new link/i);

    state.request.id = 'req-2';
    expect((await open('8391', '10.0.2.1')).status).toBe(200);
  });

  it('lets the recipient mistype and come back', async () => {
    for (const wrong of ['8319', '839', '83910']) {
      expect((await open(wrong)).status).toBe(401);
    }
    for (let visit = 0; visit < 20; visit += 1) {
      vi.advanceTimersByTime(HOUR);
      expect((await open(' 8391 ')).status).toBe(200);
    }
  });
});
