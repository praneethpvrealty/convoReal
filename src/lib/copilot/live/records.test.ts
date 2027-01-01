import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LIVE_ENTITIES, describeLiveEntities } from './catalog';
import { bengaluruZoneLocalities } from '../../bengaluru-zones';
import {
  findLiveRecords,
  liveSearchTerms,
  liveAreaText,
  liveSearchZones,
  liveZoneRowMatches,
} from './records';

function fakeSupabase(rows: Record<string, unknown>[], count = rows.length) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of [
    'select',
    'eq',
    'is',
    'or',
    'ilike',
    'gte',
    'lte',
    'in',
    'order',
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.limit = (...args: unknown[]) => {
    calls.push(['limit', ...args]);
    return Promise.resolve({ data: rows, error: null, count });
  };
  const rpc = vi.fn(async () => ({
    data: rows.map((row) => ({
      id: row.id,
      matched: ['tag'],
      total: rows.length,
    })),
    error: null,
  }));
  return {
    calls,
    rpc,
    client: { from: vi.fn(() => builder), rpc } as never,
  };
}

describe('Helper Live records', () => {
  it('[CPL-020] keeps distinctive words and drops filler from a search', () => {
    expect(
      liveSearchTerms('buyers of the Meridian Park, a project in Whitefield')
    ).toEqual(['buyers', 'meridian', 'park', 'project', 'whitefield']);
    expect(liveSearchTerms(undefined)).toEqual([]);
  });

  it('[CPL-020] scopes every read to the account and never selects a phone number or email', async () => {
    for (const entity of LIVE_ENTITIES) {
      expect(entity.select).not.toMatch(
        /phone|email|whatsapp_number|access_token/i
      );
    }
    const fake = fakeSupabase([
      { id: 'c1', name: 'Asha', classification: 'Buyer' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'contacts', text: 'Meridian Park', filters: { nonsense: 'x' } }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.rpc).toHaveBeenCalledWith(
      'copilot_live_text_search',
      expect.objectContaining({
        p_account_id: 'acct-1',
        p_entity: 'contacts',
        p_terms: ['meridian', 'park'],
      })
    );
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'id', ['c1']]);
    expect(result.records[0]).toMatchObject({
      id: 'c1',
      title: 'Asha',
      navigateTo: '/contacts?contactId=c1',
      matched: ['tag'],
    });
    expect(result.ignored).toEqual(['nonsense']);
  });

  it('[CPL-062] reads invoices by status, with unpaid meaning issued or sent', async () => {
    const invoices = LIVE_ENTITIES.find(({ key }) => key === 'invoices')!;
    expect(invoices.select).toContain('customer:bill_to->>name');
    expect(`${invoices.select} ${invoices.words}`).not.toMatch(
      /phone|email|bill_to(?!->>name)|issuer|signature|pdf_path/i
    );
    expect(describeLiveEntities()).toContain(
      'status (text: unpaid | draft | issued | sent | paid | cancelled)'
    );

    const fake = fakeSupabase([
      {
        id: 'i1',
        deal_id: 'd1',
        invoice_number: 'INV/26-27/004',
        invoice_date: '2026-12-12',
        status: 'sent',
        grand_total: 420000,
        customer: 'Anand Rao',
      },
      {
        id: 'i2',
        deal_id: 'd2',
        invoice_number: null,
        invoice_date: '2026-12-26',
        status: 'draft',
        grand_total: 180000,
        customer: null,
        contact: { name: 'Kiran', second_name: 'Shetty' },
      },
      {
        id: 'i3',
        deal_id: null,
        invoice_number: 'INV/26-27/001',
        status: 'paid',
      },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      {
        entity: 'invoices',
        filters: { status: 'Unpaid', amount: { min: 100000 } },
      }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'status', ['issued', 'sent']]);
    expect(fake.calls).toContainEqual(['gte', 'grand_total', 100000]);
    expect(result.ignored).toEqual([]);
    expect(result.records).toEqual([
      {
        id: 'i1',
        title: 'INV/26-27/004 · Anand Rao',
        subtitle: 'Unpaid · sent · ₹4.2 L · 12 Dec',
        navigateTo: '/deals/d1?tab=invoices',
        matched: [],
      },
      {
        id: 'i2',
        title: 'Draft invoice · Kiran Shetty',
        subtitle: 'Draft · ₹1.8 L · 26 Dec',
        navigateTo: '/deals/d2?tab=invoices&invoice=i2',
        matched: [],
      },
      {
        id: 'i3',
        title: 'INV/26-27/001',
        subtitle: 'Paid',
        navigateTo: '/pipelines',
        matched: [],
      },
    ]);

    const one = fakeSupabase([{ id: 'i1', status: 'paid' }]);
    await findLiveRecords(
      { supabase: one.client, accountId: 'acct-1' },
      { entity: 'invoices', filters: { status: 'paid' } }
    );
    expect(one.calls).toContainEqual(['ilike', 'status', '%paid%']);
  });

  it('[CPL-062] finds an invoice by the words on it, inside the account', async () => {
    const rows = [
      {
        id: 'i1',
        invoice_number: 'INV/26-27/004',
        customer: 'Anand Rao',
        deal: { title: 'Prestige villa' },
      },
      { id: 'i2', invoice_number: 'INV/26-27/005', customer: 'Kiran Shetty' },
    ];
    const fake = fakeSupabase(rows);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'invoices', text: 'the invoice for Anand villa' }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.calls.filter(([method]) => method === 'eq')).toEqual([
      ['eq', 'account_id', 'acct-1'],
      ['eq', 'account_id', 'acct-1'],
    ]);
    expect(fake.calls).toContainEqual(['in', 'id', ['i1']]);

    const none = fakeSupabase(rows);
    expect(
      await findLiveRecords(
        { supabase: none.client, accountId: 'acct-1' },
        { entity: 'invoices', text: 'i2 Whitefield' }
      )
    ).toMatchObject({ records: [], total: 0 });
    expect(none.calls.filter(([method]) => method === 'select')).toHaveLength(
      1
    );
  });

  it('[CPL-062] matches an invoice by its values only and says when the search was cut', async () => {
    const keys = fakeSupabase([
      { id: 'i1', invoice_number: 'B-004', customer: 'Anand Rao' },
    ]);
    expect(
      await findLiveRecords(
        { supabase: keys.client, accountId: 'acct-1' },
        { entity: 'invoices', text: 'customer deal' }
      )
    ).toMatchObject({ records: [], total: 0, partial: false });

    const many = fakeSupabase(
      Array.from({ length: 500 }, (_, index) => ({
        id: `i${index}`,
        invoice_number: `B-${index}`,
        customer: 'Kiran Shetty',
      }))
    );
    expect(
      await findLiveRecords(
        { supabase: many.client, accountId: 'acct-1' },
        { entity: 'invoices', text: 'Anand' }
      )
    ).toMatchObject({ records: [], total: 0, partial: true });

    const cut = fakeSupabase(
      Array.from({ length: 120 }, (_, index) => ({
        id: `i${index}`,
        invoice_number: `B-${index}`,
        customer: 'Kiran Shetty',
      }))
    );
    const result = await findLiveRecords(
      { supabase: cut.client, accountId: 'acct-1' },
      { entity: 'invoices', text: 'Kiran' }
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.partial).toBe(true);
  });

  it('[CPL-060] narrows a part of the city by its localities and lets the matching engine confirm each row', async () => {
    const fake = fakeSupabase([
      { id: 'p1', title: 'Shop in Hebbal', status: 'available' },
      { id: 'p3', title: 'Plot', status: 'available' },
    ]);
    fake.rpc.mockResolvedValueOnce({
      data: [
        { id: 'p1', matched: ['', '', 'Hebbal', '', 'Shop'], total: 4 },
        {
          id: 'p2',
          matched: ['', '', 'Whitefield', '', 'Hall near the station'],
          total: 4,
        },
        {
          id: 'p3',
          matched: ['', 'R T Nagar Post', '', '', 'Plot in North Bangalore'],
          total: 4,
        },
        {
          id: 'p4',
          matched: ['', '', 'Kalyan Nagar 2nd Block', '', ''],
          total: 4,
        },
      ],
      error: null,
    } as never);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      {
        entity: 'properties',
        text: 'commercial North Bangalore',
        filters: { listing_type: 'sale' },
      }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = fake.rpc.mock.calls[0] as unknown as [
      string,
      { p_places: string[]; p_terms: string[]; p_limit: number },
    ];
    expect(name).toBe('copilot_live_area_search');
    expect(args).toMatchObject({
      p_account_id: 'acct-1',
      p_entity: 'properties',
      p_terms: ['commercial'],
      p_limit: 300,
    });
    expect(args.p_places).toEqual(
      expect.arrayContaining([
        '|hebbal|',
        '|yelahanka|',
        '|rt|',
        '|kalyan|',
        'airport road||old airport road',
        'north bangalore||',
        'northeast bengaluru||',
        'northwest bangalore||',
      ])
    );
    expect(args.p_places.join(' ')).not.toContain('whitefield');
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'id', ['p1', 'p3', 'p4']]);
    expect(result.zones).toEqual(['North Bengaluru']);
    expect(result.partial).toBe(false);
    expect(result.records.map((row) => row.matched)).toEqual([
      ['area'],
      ['area'],
    ]);
  });

  it('[CPL-060] reads a locality by the matching engine’s stems, as whole stems', () => {
    const east = liveSearchZones('properties', 'east bangalore')!;
    const south = liveSearchZones('properties', 'south bengaluru')!;
    const listing = (sublocality: string, title = '') => [
      '',
      sublocality,
      '',
      '',
      title,
    ];
    expect(bengaluruZoneLocalities('East Bengaluru')).toContain('HAL');
    expect(liveZoneRowMatches(east, listing('Indira Nagar'))).toBe(true);
    expect(liveZoneRowMatches(east, listing('HAL 2nd Stage'))).toBe(true);
    expect(liveZoneRowMatches(south, listing('Electronics City Phase 1'))).toBe(
      true
    );
    expect(
      liveZoneRowMatches(south, listing('', 'Flat in East Bangalore'))
    ).toBe(false);
    expect(
      liveZoneRowMatches(east, listing('', 'Flat in East Bangalore'))
    ).toBe(true);
    for (const outside of [
      'Yelahanka New Town',
      'Uttarahalli',
      'Dasarahalli',
      'Nayandahalli',
    ]) {
      expect(liveZoneRowMatches(east, listing(outside))).toBe(false);
    }
    expect(
      liveZoneRowMatches(east, listing('', 'East facing villa, Bengaluru'))
    ).toBe(false);

    expect(liveZoneRowMatches(east, ['Koramangala', 'Indira Nagar'])).toBe(
      true
    );
    expect(liveZoneRowMatches(east, ['Yelahanka', 'Bommanahalli'])).toBe(false);
    expect(liveZoneRowMatches(east, ['', 'anywhere in east Bengaluru'])).toBe(
      true
    );

    expect(east.places).toEqual(
      expect.arrayContaining(['|hal|', '|indira|', 'east bangalore||'])
    );
    expect(east.places.every((place) => place.split('|').length === 3)).toBe(
      true
    );
  });

  it('[CPL-060] does not read Vijayanagar into Vijaya Bank Layout or Vijaya College', () => {
    const zoned = (text: string) => liveSearchZones('properties', text)!;
    const west = zoned('west bangalore');
    const south = zoned('south bangalore');
    expect(liveZoneRowMatches(west, ['Vijaya Bank Layout'])).toBe(false);
    expect(
      liveZoneRowMatches(west, [
        '#330, 2400 sqft Vacant Plot in Vijaya Bank Layout, Bannerghatta Road',
      ])
    ).toBe(false);
    expect(
      liveZoneRowMatches(west, ['Adjacent to Vijaya College, Jayanagar'])
    ).toBe(false);
    expect(liveZoneRowMatches(west, ['Vijaya Nagar 2nd Stage'])).toBe(true);
    expect(liveZoneRowMatches(west, ['Vijayanagar'])).toBe(true);
    expect(liveZoneRowMatches(south, ['Vijaya Bank Layout'])).toBe(true);
    expect(liveZoneRowMatches(south, ['Vijayanagar'])).toBe(false);
  });

  it('[CPL-060] keeps a part of the city apart from the parts beside it', () => {
    const zoned = (text: string) => liveSearchZones('contacts', text)!;
    const east = zoned('east bangalore');
    const west = zoned('west bengaluru');
    const north = zoned('north bangalore');
    expect(liveZoneRowMatches(east, ['East Bengaluru'])).toBe(true);
    expect(liveZoneRowMatches(east, ['South-East Bangalore'])).toBe(false);
    expect(liveZoneRowMatches(east, ['North East Bengaluru'])).toBe(false);
    expect(liveZoneRowMatches(west, ['South West Bangalore'])).toBe(false);
    expect(liveZoneRowMatches(north, ['North-East Bangalore'])).toBe(true);
    expect(liveZoneRowMatches(north, ['North West Bengaluru'])).toBe(true);
    expect(liveZoneRowMatches(north, ['South Bangalore'])).toBe(false);
    expect(liveZoneRowMatches(zoned('cbd'), ['Off-CBD'])).toBe(true);
    expect(liveZoneRowMatches(zoned('orr'), ['Outer Ring Rd'])).toBe(true);
    expect(liveAreaText('North - East, M.G. Rd & Hosur Main Road')).toBe(
      ' northeast mg road hosur road '
    );
  });

  it('[CPL-060] leaves a ruled-out part out of the part it is inside', () => {
    const south = liveSearchZones(
      'contacts',
      'buyers in South Bangalore but not South-East Bangalore'
    )!;
    expect(south.zones).toEqual([
      'South Bengaluru without South-East Bengaluru',
    ]);
    expect(south.rest).toBe('buyers in');
    expect(south.places).toEqual(
      expect.arrayContaining(['|jaya|', 'southwest bengaluru||'])
    );
    expect(south.places.join(' ')).not.toMatch(/sarjapur|southeast/);
    expect(liveZoneRowMatches(south, ['Jayanagar'])).toBe(true);
    expect(liveZoneRowMatches(south, ['South-West Bangalore'])).toBe(true);
    expect(liveZoneRowMatches(south, ['Sarjapur Road'])).toBe(false);
    expect(liveZoneRowMatches(south, ['South East Bengaluru'])).toBe(false);

    const north = liveSearchZones(
      'properties',
      'offices in North Bangalore not North-West Bangalore'
    )!;
    expect(liveZoneRowMatches(north, ['', 'Hebbal', '', '', ''])).toBe(true);
    expect(liveZoneRowMatches(north, ['', 'Peenya', '', '', ''])).toBe(false);

    expect(
      liveSearchZones('contacts', 'East Bangalore, not East Bengaluru')
    ).toBeNull();
  });

  it('[CPL-060] reads a road only with the word road, and never inside a longer road', () => {
    const zoned = (text: string) => liveSearchZones('properties', text)!;
    const listing = (sublocality: string, project = '', title = '') => [
      '',
      sublocality,
      '',
      project,
      title,
    ];
    const north = zoned('north bangalore');
    const cbd = zoned('cbd');
    const south = zoned('south bangalore');
    expect(liveZoneRowMatches(north, listing('Airport Road'))).toBe(true);
    expect(liveZoneRowMatches(north, listing('Old Airport Road'))).toBe(false);
    expect(liveZoneRowMatches(zoned('sbd'), listing('Old Airport Rd'))).toBe(
      true
    );
    expect(liveZoneRowMatches(cbd, listing('Brigade Road'))).toBe(true);
    expect(liveZoneRowMatches(cbd, listing('M G Road'))).toBe(true);
    expect(
      liveZoneRowMatches(cbd, listing('Varthur', 'Brigade Cornerstone Utopia'))
    ).toBe(false);
    expect(liveZoneRowMatches(cbd, listing('MG Layout'))).toBe(false);
    expect(liveZoneRowMatches(south, listing('Kanakapura Main Road'))).toBe(
      true
    );
    expect(liveZoneRowMatches(south, listing('Kanakapura'))).toBe(false);
  });

  it('[CPL-060] says the count is a minimum when more rows than it can confirm were found', async () => {
    const fake = fakeSupabase([{ id: 'p1', title: 'Shop in Hebbal' }]);
    fake.rpc.mockResolvedValueOnce({
      data: [{ id: 'p1', matched: ['', 'Hebbal', '', '', ''], total: 900 }],
      error: null,
    } as never);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'properties', text: 'north bangalore' }
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.partial).toBe(true);

    const none = fakeSupabase([]);
    none.rpc.mockResolvedValueOnce({
      data: [{ id: 'p9', matched: ['', 'Whitefield', '', '', ''], total: 900 }],
      error: null,
    } as never);
    expect(
      await findLiveRecords(
        { supabase: none.client, accountId: 'acct-1' },
        { entity: 'properties', text: 'north bangalore' }
      )
    ).toMatchObject({
      records: [],
      total: 0,
      partial: true,
      zones: ['North Bengaluru'],
    });
  });

  it('[CPL-060] says which part was searched when nothing is there, and leaves other searches as they were', async () => {
    const none = fakeSupabase([]);
    expect(
      await findLiveRecords(
        { supabase: none.client, accountId: 'a' },
        { entity: 'contacts', text: 'east bangalore' }
      )
    ).toMatchObject({ records: [], total: 0, zones: ['East Bengaluru'] });
    expect(none.rpc).toHaveBeenCalledWith(
      'copilot_live_area_search',
      expect.objectContaining({ p_entity: 'contacts', p_terms: [] })
    );

    const ruledOut = fakeSupabase([]);
    await findLiveRecords(
      { supabase: ruledOut.client, accountId: 'a' },
      { entity: 'contacts', text: 'buyers East Bengaluru, not South Bangalore' }
    );
    expect(ruledOut.rpc).toHaveBeenCalledWith(
      'copilot_live_area_search',
      expect.objectContaining({ p_terms: ['buyers'] })
    );
    expect(
      liveSearchZones(
        'contacts',
        'East Bengaluru, not South Bangalore'
      )!.places.join(' ')
    ).not.toContain('jayanagar');

    const onlyRuledOut = fakeSupabase([]);
    await findLiveRecords(
      { supabase: onlyRuledOut.client, accountId: 'a' },
      { entity: 'properties', text: 'flats not in South Bangalore' }
    );
    expect(onlyRuledOut.rpc).toHaveBeenCalledWith(
      'copilot_live_text_search',
      expect.objectContaining({ p_terms: ['flats'] })
    );

    expect(liveSearchZones('properties', 'Whitefield')).toBeNull();
    expect(liveSearchZones('deals', 'north bangalore')).toBeNull();
    expect(liveSearchZones('properties', undefined)).toBeNull();
    const deals = fakeSupabase([{ id: 'd1', title: 'Deal' }]);
    const found = await findLiveRecords(
      { supabase: deals.client, accountId: 'a' },
      { entity: 'deals', text: 'north bangalore' }
    );
    if ('error' in found) throw new Error(found.error);
    expect(deals.rpc).toHaveBeenCalledWith(
      'copilot_live_text_search',
      expect.objectContaining({ p_terms: ['north', 'bangalore'] })
    );
    expect(found.zones).toBeUndefined();
  });

  it('[CPL-060] the area search reads under the member’s own access and looks for the other words where the text search does', () => {
    const migrations = readdirSync(join(process.cwd(), 'supabase/migrations'))
      .filter((file) => file.includes('copilot_live_area_search'))
      .sort();
    expect(migrations).toHaveLength(2);
    for (const file of migrations) {
      const sql = readFileSync(
        join(process.cwd(), 'supabase/migrations', file),
        'utf8'
      );
      expect(sql).toContain('SECURITY INVOKER');
      expect(sql).not.toContain('SECURITY DEFINER');
      expect(sql).toContain('c.account_id = p_account_id');
      expect(sql).toContain('p.account_id = p_account_id');
      expect(sql).toContain(
        'REVOKE ALL ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) FROM PUBLIC, anon;'
      );
    }
    const latest = readFileSync(
      join(process.cwd(), 'supabase/migrations', migrations[1]),
      'utf8'
    );
    expect(latest).toContain('SELECT h.id, h.texts, COUNT(*) OVER ()::BIGINT');
    expect(latest).toContain(
      'p.location, p.sublocality, p.locality_canonical, p.city,'
    );
    expect(latest).toContain("ARRAY_TO_STRING(c.areas_of_interest, ' '),");
    expect(latest).toContain('FROM contact_notes n');
    expect(latest).toContain("WHERE POSITION(' ' || stem IN a.area) = 0");
    expect(latest).toContain("POSITION(' ' || n.phrase || ' ' IN CASE");
    expect(latest).toContain(
      String.raw`'\m(north|south) (east|west)\M', '\1\2', 'g'`
    );
    expect(latest).toContain("' main road ', ' road ', 'g'");
    expect(latest).toContain('FROM UNNEST(h.texts) AS t');
    expect(latest).toContain("profile.body -> 'areas'");
    expect(latest).not.toContain('excluded_areas');
    const texts = latest.slice(
      latest.indexOf('c.updated_at AS at'),
      latest.indexOf('AS texts')
    );
    expect(texts).not.toContain('requirement_profiles::TEXT');
  });

  it('[CPL-020] refuses a record kind outside the catalogue and caps the list at 25', async () => {
    const fake = fakeSupabase([]);
    expect(
      await findLiveRecords(
        { supabase: fake.client, accountId: 'a' },
        { entity: 'profiles' }
      )
    ).toEqual({ error: 'There is no record kind "profiles".' });
    await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'deals', limit: 500 }
    );
    expect(fake.calls).toContainEqual(['limit', 25]);
  });

  it('[CPL-020] keeps a calendar-day filter on a date column free of a time zone shift', async () => {
    const fake = fakeSupabase([]);
    await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      {
        entity: 'deals',
        filters: {
          expected_close: { from: '2026-12-21', to: '2026-12-31' },
          created: { from: '2026-12-21' },
        },
      }
    );
    expect(fake.calls).toContainEqual([
      'gte',
      'expected_close_date',
      '2026-12-21',
    ]);
    expect(fake.calls).toContainEqual([
      'lte',
      'expected_close_date',
      '2026-12-31',
    ]);
    expect(fake.calls).toContainEqual([
      'gte',
      'created_at',
      '2026-12-20T18:30:00.000Z',
    ]);
  });

  it('[CPL-020] says so when a filter ran over only the newest 100 text matches', async () => {
    const fake = fakeSupabase([{ id: 'c1', name: 'Asha' }]);
    fake.rpc.mockResolvedValueOnce({
      data: [{ id: 'c1', matched: ['area'], total: 240 }],
      error: null,
    });
    const filtered = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      {
        entity: 'contacts',
        text: 'whitefield',
        filters: { temperature: 'hot' },
      }
    );
    expect('error' in filtered ? null : filtered.partial).toBe(true);

    fake.rpc.mockResolvedValueOnce({
      data: [{ id: 'c1', matched: ['area'], total: 240 }],
      error: null,
    });
    const plain = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'contacts', text: 'whitefield' }
    );
    expect('error' in plain ? null : [plain.partial, plain.total]).toEqual([
      false,
      240,
    ]);
  });

  it('[CPL-020] does not count records the list hides when the search matched more than it read', async () => {
    const fake = fakeSupabase([{ id: 'v1' }], 60);
    fake.rpc.mockResolvedValueOnce({
      data: Array.from({ length: 100 }, (_, index) => ({
        id: `v${index + 1}`,
        matched: ['last message'],
        total: 240,
      })),
      error: null,
    });
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'conversations', text: '3bhk' }
    );
    expect('error' in result ? null : [result.total, result.partial]).toEqual([
      200,
      true,
    ]);
  });

  it('[CPL-020] describes every record kind to the model', () => {
    const text = describeLiveEntities();
    for (const entity of LIVE_ENTITIES)
      expect(text).toContain(`- ${entity.key}:`);
    expect(LIVE_ENTITIES.map((entity) => entity.key)).toEqual([
      'contacts',
      'properties',
      'deals',
      'events',
      'tasks',
      'conversations',
      'broadcasts',
      'liaisons',
      'automations',
      'invoices',
    ]);
  });

  it('[CPL-027] re-reads the list on screen by id inside the account, in its order', async () => {
    const fake = fakeSupabase([
      { id: 'c2', name: 'Bala' },
      { id: 'c1', name: 'Asha' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'contacts', ids: ['c1', 'c2', 'gone'] }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'id', ['c1', 'c2', 'gone']]);
    expect(result.records.map((record) => record.title)).toEqual([
      'Asha',
      'Bala',
    ]);
  });

  it('[CPL-053] finds a listing by its site number and area', async () => {
    const fake = fakeSupabase([
      {
        id: 'p1',
        title: 'Corner plot',
        unit_no: '27',
        location: 'H.B.R. Layout',
      },
      { id: 'p2', title: 'Site No. 27', location: 'Whitefield' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'properties', text: 'site number 27 HBR Layout' }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.calls).toContainEqual(['in', 'id', ['p1']]);
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(result.missingUnit).toBeUndefined();
  });

  it('[CPL-053] says when no listing has that number', async () => {
    const fake = fakeSupabase([
      { id: 'p2', title: 'Site No. 28', location: 'Whitefield' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'properties', text: 'site number 27 HBR Layout' }
    );
    expect('error' in result ? null : result.missingUnit).toBe('27');
    expect(fake.rpc).toHaveBeenCalled();
  });
});
