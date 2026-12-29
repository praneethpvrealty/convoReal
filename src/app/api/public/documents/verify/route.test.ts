import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { POST } from './route';

const open = () =>
  POST(
    new Request('http://test/api/public/documents/verify', {
      method: 'POST',
      body: JSON.stringify({ token: 'k'.repeat(48), password: 'secret' }),
    })
  );

beforeEach(() => {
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
