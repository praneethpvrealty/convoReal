import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isDealMemberView, mintMemberViewToken } from '@/lib/pulse/member-view';

const TOKEN = 't'.repeat(43);
const link = {
  id: 'link-1',
  account_id: 'account-1',
  deal_id: 'deal-1',
  otp_required: false,
  revoked_at: null as string | null,
  expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
};
let logged: Record<string, unknown>[];
let counted: string[];
let updated: Record<string, unknown>[];

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { publicDealShare: {} },
}));

vi.mock('@/lib/deals/events', () => ({
  writeDealEvent: async () => ({ ok: true }),
}));

vi.mock('@/lib/deals/external-view', () => ({
  buildExternalPortalView: () => ({ deal: { id: 'deal-1' } }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (name: string) => {
      counted.push(name);
      return { error: null };
    },
    from: (table: string) => {
      const single = {
        deal_share_links: {
          ...link,
          stakeholder: { id: 'st-1', name: 'Asha' },
        },
        deals: { id: 'deal-1', title: 'Synthetic deal', status: 'open' },
        deal_update_recipients: { id: 'rec-1', acknowledged_at: null },
      }[table];
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        update: (row: Record<string, unknown>) => {
          updated.push(row);
          return query;
        },
        insert: async (row: Record<string, unknown>) => {
          logged.push(row);
          return { error: null };
        },
        maybeSingle: async () => ({ data: single, error: null }),
        then: (done: (value: unknown) => unknown) =>
          Promise.resolve({ data: [{ id: 'rec-1' }], error: null }).then(done),
      };
      return query;
    },
  }),
}));

import { GET } from './route';
import { POST as acknowledge } from './updates/[updateId]/ack/route';

const url = `http://test/api/public/deal-share/${TOKEN}?u=update-1`;
const headers = (member?: string): Record<string, string> =>
  member ? { 'X-Deal-Member': member } : {};
const open = async (member?: string) => {
  const response = await GET(new Request(url, { headers: headers(member) }), {
    params: Promise.resolve({ token: TOKEN }),
  });
  return (await response.json()).data;
};
const ack = (member?: string) =>
  acknowledge(new Request(url, { method: 'POST', headers: headers(member) }), {
    params: Promise.resolve({ token: TOKEN, updateId: 'update-1' }),
  });

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_KEY', '0'.repeat(64));
  logged = [];
  counted = [];
  updated = [];
  link.otp_required = false;
  link.revoked_at = null;
});

describe('deal link opened from a chat [INB-075]', () => {
  it("logs a member's open as the team's without counting it", async () => {
    const data = await open(mintMemberViewToken('account-1'));
    expect(logged).toMatchObject([{ event: 'view', by_member: true }]);
    expect(counted).toEqual([]);
    expect(updated).toEqual([]);
    expect(isDealMemberView(link, data.member)).toBe(true);
    expect(
      isDealMemberView({ id: 'link-2', account_id: 'account-1' }, data.member)
    ).toBe(false);
  });

  it('keeps later opens the team’s after the chat token has expired', async () => {
    const { member } = await open(mintMemberViewToken('account-1'));
    vi.useFakeTimers({ now: Date.now() + 60 * 60 * 1000 });
    try {
      await open(member);
    } finally {
      vi.useRealTimers();
    }
    expect(logged[1]).toMatchObject({ event: 'view', by_member: true });
    expect(counted).toEqual([]);
  });

  it.each([
    ['no marker', () => undefined],
    ['a made-up marker', () => '1'],
    ["another workspace's token", () => mintMemberViewToken('account-2')],
  ])('records the stakeholder’s open with %s', async (_, token) => {
    const data = await open(token());
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toHaveProperty('by_member');
    expect(counted).toEqual(['bump_deal_share_view']);
    expect(updated).toEqual([{ opened_at: expect.any(String) }]);
    expect(data.member).toBeNull();
  });

  it('keeps the one-time code for a member', async () => {
    link.otp_required = true;
    const data = await open(mintMemberViewToken('account-1'));
    expect(data.locked).toBe(true);
    expect(data.deal).toBeUndefined();
    expect(isDealMemberView(link, data.member)).toBe(true);
  });

  it("marks a member's open of a withdrawn link", async () => {
    link.revoked_at = new Date().toISOString();
    await open(mintMemberViewToken('account-1'));
    expect(logged).toMatchObject([{ event: 'denied', by_member: true }]);
  });

  it('lets only the stakeholder acknowledge', async () => {
    expect((await ack(mintMemberViewToken('account-1'))).status).toBe(403);
    expect(updated).toEqual([]);
    expect((await ack()).status).toBe(200);
    expect(updated).toMatchObject([{ acknowledged_via: 'portal' }]);
  });
});
