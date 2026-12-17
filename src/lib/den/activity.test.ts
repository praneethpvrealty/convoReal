import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { DenContext } from './auth';

const loadOwnedProperty = vi.fn();
let accountRow: Record<string, unknown> | null;
let rpcCalls: Array<[string, Record<string, unknown>]>;
let countFilters: Array<[string, string, unknown]>;
let rpcRows: Record<string, unknown>[];
let appointmentRanges: Array<[number, number]>;
let contactRows: {
  id: string;
  classification: string | null;
  is_merged: boolean | null;
}[];
let appointmentRows: {
  contact_id: string | null;
  contact_ids: string[] | null;
}[];

function buyer(name: string): Record<string, unknown> {
  return {
    contact_name: name,
    contact_phone: '919845011122',
    shared_at: '2026-12-01T00:00:00Z',
    views: 2,
    view_seconds: 120,
    gallery_opens: 1,
    shortlisted: false,
    enquired: true,
    interested: false,
    journey_status: 'active',
    drop_reason: null,
    visits_done: 1,
    next_visit_at: null,
    first_seen_at: '2026-12-01T00:00:00Z',
    last_activity_at: '2026-12-03T00:00:00Z',
    total_buyers: 1,
  };
}

vi.mock('./properties', () => ({
  loadOwnedProperty: (...args: unknown[]) => loadOwnedProperty(...args),
}));

vi.mock('./auth', () => ({
  denAdmin: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (c: string, v: unknown) => (
          table === 'showcase_events' && countFilters.push(['eq', c, v]),
          builder
        ),
        is: (c: string, v: unknown) =>
          table === 'showcase_events'
            ? (countFilters.push(['is', c, v]),
              Promise.resolve({ count: 2, error: null }))
            : builder,
        in: (c: string, v: unknown) =>
          table === 'contacts'
            ? Promise.resolve({
                data: contactRows.filter((r) => (v as string[]).includes(r.id)),
                error: null,
              })
            : builder,
        order: () => builder,
        range: (from: number, to: number) => {
          appointmentRanges.push([from, to]);
          return Promise.resolve({
            data: appointmentRows.slice(from, to + 1),
            error: null,
          });
        },
        maybeSingle: () => Promise.resolve({ data: accountRow, error: null }),
      };
      return builder;
    },
    rpc: (fn: string, args: Record<string, unknown>) => ({
      range: (from: number, to: number) => {
        rpcCalls.push([fn, { ...args, from, to }]);
        return Promise.resolve({
          data: rpcRows.slice(from, to + 1),
          error: null,
        });
      },
    }),
  }),
}));

const { loadOwnerBuyerActivity, countCompletedVisits } =
  await import('./activity');

const ctx: DenContext = {
  userId: 'u1',
  denUserId: 'd1',
  phone: '919800000000',
  displayName: null,
  notifyMatches: true,
  notifyBids: true,
  digestFrequency: 'weekly',
  links: [
    { linkId: 'l1', accountId: 'acc-1', contactId: 'c1', agencyName: 'Acme' },
  ],
};

beforeEach(() => {
  loadOwnedProperty.mockReset();
  accountRow = { owner_activity_report: true };
  rpcCalls = [];
  countFilters = [];
  appointmentRanges = [];
  rpcRows = [buyer('Meera Iyer')];
  appointmentRows = [{ contact_id: 'buyer-1', contact_ids: ['buyer-2'] }];
  contactRows = [
    { id: 'buyer-1', classification: 'Buyer', is_merged: false },
    { id: 'buyer-2', classification: null, is_merged: false },
    { id: 'agent-1', classification: 'Agent', is_merged: false },
    { id: 'merged-1', classification: 'Buyer', is_merged: true },
  ];
});

describe('loadOwnerBuyerActivity', () => {
  it('[OBA-001] returns nothing for a listing the owner does not own', async () => {
    loadOwnedProperty.mockResolvedValue(null);
    expect(await loadOwnerBuyerActivity(ctx, 'p-other')).toBeNull();
    expect(rpcCalls).toEqual([]);
  });

  it('[OBA-001] scopes the activity read to the owned listing and its agency', async () => {
    loadOwnedProperty.mockResolvedValue({ id: 'p1', account_id: 'acc-1' });
    const report = await loadOwnerBuyerActivity(ctx, 'p1');
    expect(loadOwnedProperty).toHaveBeenCalledWith(ctx, 'p1');
    expect(rpcCalls).toEqual([
      [
        'den_property_buyer_activity',
        { p_account_id: 'acc-1', p_property_id: 'p1', from: 0, to: 999 },
      ],
    ]);
    expect(countFilters).toEqual([
      ['eq', 'account_id', 'acc-1'],
      ['eq', 'property_id', 'p1'],
      ['eq', 'event_type', 'view_property'],
      ['is', 'contact_id', null],
    ]);
    expect(report).toMatchObject({
      enabled: true,
      totals: { buyers: 1, interested: 1, anonymous_views: 2 },
      buyers: [{ name: 'M•••a', phone: '••••••122' }],
    });
    expect(JSON.stringify(report)).not.toContain('Meera');
  });

  it('[OBA-004] pages through every buyer and totals them all', async () => {
    loadOwnedProperty.mockResolvedValue({ id: 'p1', account_id: 'acc-1' });
    rpcRows = Array.from({ length: 2300 }, (_, i) => ({
      ...buyer(`Buyer ${i}`),
      total_buyers: 2300,
      enquired: i >= 2000,
    }));
    const report = await loadOwnerBuyerActivity(ctx, 'p1');
    expect(rpcCalls.map(([, a]) => [a.from, a.to])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    expect(report).toMatchObject({
      totals: { buyers: 2300, covered_buyers: 2300, interested: 2300 },
      truncated: true,
    });
  });

  it('[OBA-004] counts a completed visit with two buyers once', async () => {
    loadOwnedProperty.mockResolvedValue({
      id: 'p1',
      account_id: 'acc-1',
      owner_contact_id: 'owner-1',
    });
    rpcRows = [buyer('Asha'), buyer('Vikram')];
    appointmentRows = [
      { contact_id: 'buyer-1', contact_ids: ['buyer-2'] },
      { contact_id: 'owner-1', contact_ids: null },
    ];
    const report = await loadOwnerBuyerActivity(ctx, 'p1');
    expect(report).toMatchObject({ totals: { visits_done: 1 } });
  });

  it('[OBA-004] leaves visits with only the owner, agents or merged contacts out of visits done', async () => {
    loadOwnedProperty.mockResolvedValue({
      id: 'p1',
      account_id: 'acc-1',
      owner_contact_id: 'owner-1',
    });
    appointmentRows = [
      { contact_id: 'agent-1', contact_ids: ['owner-1'] },
      { contact_id: 'merged-1', contact_ids: null },
      { contact_id: 'owner-1', contact_ids: ['agent-1', 'buyer-2'] },
      { contact_id: null, contact_ids: null },
    ];
    const report = await loadOwnerBuyerActivity(ctx, 'p1');
    expect(report).toMatchObject({ totals: { visits_done: 1 } });
    expect(
      countCompletedVisits(
        [
          { contact_id: null, contact_ids: ['owner-1', 'buyer-3'] },
          { contact_id: 'agent-1', contact_ids: null },
        ],
        new Set(['buyer-3'])
      )
    ).toBe(1);
  });

  it('[OBA-004] pages completed visits past 1,000 appointments', async () => {
    loadOwnedProperty.mockResolvedValue({
      id: 'p1',
      account_id: 'acc-1',
      owner_contact_id: 'owner-1',
    });
    appointmentRows = Array.from({ length: 1500 }, () => ({
      contact_id: 'buyer-1',
      contact_ids: null,
    }));
    const report = await loadOwnerBuyerActivity(ctx, 'p1');
    expect(appointmentRanges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(report).toMatchObject({ totals: { visits_done: 1500 } });
  });

  it('[OBA-005] returns no activity when the agency has switched the report off', async () => {
    loadOwnedProperty.mockResolvedValue({ id: 'p1', account_id: 'acc-1' });
    accountRow = { owner_activity_report: false };
    expect(await loadOwnerBuyerActivity(ctx, 'p1')).toEqual({
      enabled: false,
      agency_name: 'Acme',
    });
    expect(rpcCalls).toEqual([]);
  });

  it.each([
    '20261217054651_owner_buyer_activity.sql',
    '20261217061208_owner_buyer_activity_full_totals.sql',
  ])(
    '[OBA-006] %s reads no message tables and only the service role may run it',
    (file) => {
      const sql = readFileSync(
        join(process.cwd(), 'supabase/migrations', file),
        'utf8'
      );
      const body = sql.slice(sql.indexOf('AS $$'), sql.lastIndexOf('$$;'));
      expect(body).not.toMatch(
        /\b(messages|conversations|contact_notes|contact_call_logs)\b/
      );
      expect(body).toContain("COALESCE(c.classification, '') <> 'Agent'");
      expect(body).toContain('IS DISTINCT FROM prop.owner_contact_id');
      expect(body).toContain("s.recipient_kind = 'buyer'");
      expect(sql).toMatch(
        /REVOKE ALL ON FUNCTION public\.den_property_buyer_activity\(UUID, UUID\)\s+FROM PUBLIC, anon, authenticated;/
      );
      expect(sql).toMatch(
        /GRANT EXECUTE ON FUNCTION public\.den_property_buyer_activity\(UUID, UUID\)\s+TO service_role;/
      );
      expect(sql).not.toMatch(/SECURITY DEFINER/);
    }
  );

  it('[OBA-004] returns every buyer in a stable order for paging', () => {
    const sql = readFileSync(
      join(
        process.cwd(),
        'supabase/migrations/20261217061208_owner_buyer_activity_full_totals.sql'
      ),
      'utf8'
    );
    expect(sql).toMatch(
      /ORDER BY GREATEST\(b\.last_at, ji\.updated_at\) DESC NULLS LAST, b\.contact_id;\s*\$\$;/
    );
  });
});
