import { describe, expect, it, vi } from 'vitest';
import { hashDealShareToken } from '@/lib/deals/share-links';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));

import { GET } from './route';

const TOKEN = 'synthetic-deal-link-token-0001';
const HELD_AT = '2026-12-30T05:00:00.000Z';

const buyer = (dealId: string) => ({
  id: `st-${dealId}`,
  deal_id: dealId,
  contact_id: 'c-1',
  name: 'Asha Rao',
  phone: '+919811111111',
  email: null,
  side: 'buyer',
  role: 'buyer',
});

function deal(
  id: string,
  property: { title: string; unit_no: string | null; hidden: boolean }
): Row {
  const label = property.unit_no
    ? `Property No. ${property.unit_no}`
    : property.title;
  return {
    id,
    account_id: 'acc-1',
    deal_group_id: 'group-1',
    title: `Asha Rao, ${property.title}`,
    status: 'open',
    property: {
      title: property.title,
      unit_no: property.unit_no,
      moderation_hold_at: property.hidden ? HELD_AT : null,
    },
    stakeholders: [buyer(id)],
    milestones: [
      {
        id: `m-${id}`,
        title: 'Token paid',
        status: 'completed',
        position: 0,
        target_date: null,
        completed_at: '2026-12-20T05:00:00.000Z',
        visibility: 'buyer_side',
      },
    ],
    events: [],
    documents: [],
    updates: [
      {
        id: `u-${id}`,
        headline: 'Token received',
        body: null,
        snapshot: {
          property_label: label,
          stage: 'Registration',
          progress: { total: 1, done: 1 },
          milestones: [],
          events: [],
        },
        supersedes_update_id: null,
        published_by_name: 'Meera Iyer',
        created_at: '2026-12-21T05:00:00.000Z',
        visibility: 'buyer_side',
      },
    ],
  };
}

/** The in-memory client returns every column whatever was asked for, so
 *  a deal read that leaves the hold out loses it here, as it would from
 *  PostgREST. */
function honouringTheHold(client: ReturnType<typeof memorySupabase>) {
  return {
    ...client,
    from: (table: string) => {
      const query = client.from(table);
      if (table !== 'deals') return query;
      const { select, then, maybeSingle } = query;
      let asked = '';
      const strip = (row: unknown) => {
        if (!row || asked.includes('moderation_hold_at')) return row;
        const source = row as Row;
        return {
          ...source,
          property: { ...(source.property as Row), moderation_hold_at: null },
        };
      };
      query.select = ((columns?: string, options?: { head?: boolean }) => {
        asked = columns ?? '';
        select.call(query, columns, options);
        return query;
      }) as typeof query.select;
      query.maybeSingle = (async () => {
        const result = await maybeSingle.call(query);
        return { ...result, data: strip(result.data) };
      }) as typeof query.maybeSingle;
      query.then = ((resolve: (value: unknown) => unknown) =>
        then.call(query, ((result: { data: unknown }) =>
          resolve({
            ...result,
            data: Array.isArray(result.data)
              ? result.data.map(strip)
              : result.data,
          })) as never)) as typeof query.then;
      return query;
    },
  };
}

async function open(hidden: { first: boolean; linked: boolean }) {
  h.db = honouringTheHold(
    memorySupabase(
      {
        deal_share_links: [
          {
            id: 'link-1',
            account_id: 'acc-1',
            deal_id: 'deal-1',
            token_hash: hashDealShareToken(TOKEN),
            otp_required: false,
            revoked_at: null,
            expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            stakeholder: buyer('deal-1'),
          },
        ],
        deals: [
          deal('deal-1', {
            title: 'Lotus Court Villa',
            unit_no: null,
            hidden: hidden.first,
          }),
          deal('deal-2', {
            title: 'Maple Row House',
            unit_no: '77B',
            hidden: hidden.linked,
          }),
        ],
        deal_share_access_log: [],
        deal_update_recipients: [],
      },
      { bump_deal_share_view: () => null }
    )
  );
  const res = await GET(
    new Request(`https://app.test/api/public/deal-share/${TOKEN}`),
    { params: Promise.resolve({ token: TOKEN }) }
  );
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

describe('[SAF-005] the private deal page', () => {
  it('names the listings of a deal and the one linked to it while neither is hidden', async () => {
    const view = await open({ first: false, linked: false });
    expect(view.deal).toMatchObject({
      title: 'Asha Rao, Lotus Court Villa',
      property_label: 'Lotus Court Villa',
    });
    expect(view.deal.updates[0].snapshot.property_label).toBe(
      'Lotus Court Villa'
    );
    expect(view.bundle[0]).toMatchObject({
      title: 'Asha Rao, Maple Row House',
      property_label: 'Property No. 77B',
    });
  });

  it('keeps the progress and updates of a hidden listing without naming it', async () => {
    const view = await open({ first: true, linked: false });
    expect(view.deal).toMatchObject({
      title: 'Your property',
      property_label: null,
      progress: { total: 1, done: 1 },
    });
    expect(view.deal.updates[0]).toMatchObject({
      headline: 'Token received',
      snapshot: { property_label: null, stage: 'Registration' },
    });
    expect(JSON.stringify(view)).not.toContain('Lotus Court');
    expect(view.bundle[0].title).toBe('Asha Rao, Maple Row House');
  });

  it('does the same for a linked deal, its unit number included', async () => {
    const view = await open({ first: false, linked: true });
    expect(view.deal.title).toBe('Asha Rao, Lotus Court Villa');
    expect(view.bundle[0]).toMatchObject({
      title: 'Your property',
      property_label: null,
    });
    expect(JSON.stringify(view)).not.toMatch(/Maple Row|77B/);
  });
});
