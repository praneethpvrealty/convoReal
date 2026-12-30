import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { postgrestStandIn, type SentRequest } from '@/test/postgrest-stand-in';

const state = vi.hoisted(() => ({
  accountId: 'account-1',
  role: 'agent',
  signedIn: true,
  supabase: null as unknown,
  afterTasks: [] as Array<() => unknown>,
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => state.afterTasks.push(task),
}));
vi.mock('@/lib/maps/google-places', () => ({
  hasGoogleMapsKey: () => false,
  geocodeAddress: vi.fn(),
}));
vi.mock('@/lib/agents/source-inventory-sync', () => ({
  syncAgentSourceInventory: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    if (!state.signedIn) throw new Error('Unauthorized');
    return {
      accountId: state.accountId,
      role: state.role,
      userId: 'user-1',
      supabase: state.supabase,
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: (error as Error).message },
      { status: (error as Error).message === 'Unauthorized' ? 401 : 500 }
    ),
}));

import { haversineKm } from '@/lib/geo';
import {
  nearSearchParams,
  propertyListRequest,
} from '@/lib/inventory/near-search-request';
import { GET } from '../route';
import { POST } from './route';

const LAT = 10.1234567;
const LNG = 20.7654321;
const POSITION = /10\.1|20\.7|1234567|7654321|near_l/;

const TYPES = ['Villa', 'Apartment', 'Plot'];
const ROWS = Array.from({ length: 90 }, (_, n) => ({
  id: `listing-${String(n).padStart(3, '0')}`,
  account_id: n % 5 === 4 ? 'account-2' : 'account-1',
  title: n % 4 === 0 ? `Lakeside home ${n}` : `Home ${n}`,
  type: TYPES[n % 3],
  status: n % 7 === 0 ? 'Sold' : n % 11 === 0 ? 'Archived' : 'Available',
  listing_type: n % 6 === 0 ? 'Rent' : 'Sale',
  listing_source: n % 8 === 0 ? 'agent' : 'owner',
  owner_contact_id: n % 9 === 0 ? null : `contact-${n}`,
  is_published: n % 2 === 0,
  price: 1_000_000 * (n + 1),
  bedrooms: (n % 4) + 1,
  sublocality: n % 10 === 0 ? 'Testnagar' : 'Sampleton',
  latitude: n === 50 ? null : LAT + ((n % 13) - 6) * 0.009,
  longitude: n === 50 ? null : LNG + ((n % 17) - 8) * 0.008,
  created_at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
}));

interface Listed {
  data: Array<(typeof ROWS)[number] & { distance_km: number }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function connect(memberOf = [state.accountId]): SentRequest[] {
  const standIn = postgrestStandIn(ROWS, memberOf);
  state.supabase = createClient('http://db.test', 'test-key', {
    global: { fetch: standIn.fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return standIn.sent;
}

const near = (extra: Record<string, string> = {}) =>
  new URLSearchParams({
    page: '0',
    limit: '20',
    near_lat: String(LAT),
    near_lng: String(LNG),
    radius_km: '5',
    ...extra,
  });

const viaGet = (params: URLSearchParams) =>
  GET(new Request(`http://test/api/properties?${params}`));

const viaPost = (params: URLSearchParams) => {
  const { path, init } = propertyListRequest(params);
  return POST(new Request(`http://test${path}`, init));
};

const wire = (sent: SentRequest[]) =>
  sent.map(({ method, url, body }) => ({ method, url, body }));

beforeEach(() => {
  state.accountId = 'account-1';
  state.role = 'agent';
  state.signedIn = true;
  state.afterTasks.length = 0;
});

describe('[PRP-105] a near search keeps the position out of URLs', () => {
  it('sends it to the database in a request body, in full', async () => {
    const sent = connect();
    const response = await viaPost(near());

    expect(response.status).toBe(200);
    expect(sent.length).toBeGreaterThan(0);
    for (const { url } of sent) {
      expect(decodeURIComponent(url)).not.toMatch(POSITION);
      expect(url).not.toMatch(/latitude=[gl]te|longitude=[gl]te/);
    }
    const [call] = sent.filter(({ path }) => path.startsWith('/rpc/'));
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/rpc/properties_in_bounds');
    expect(call.query.get('account_id')).toBe('eq.account-1');
    const box = call.body as Record<string, number>;
    expect(box.p_account_id).toBe('account-1');
    expect((box.p_min_lat + box.p_max_lat) / 2).toBeCloseTo(LAT, 9);
    expect((box.p_min_lng + box.p_max_lng) / 2).toBeCloseTo(LNG, 9);
  });

  it('still answers an installed app that sends the position in the URL, and keeps it out of the database URL', async () => {
    const sent = connect();
    const response = await viaGet(near());

    expect(response.status).toBe(200);
    expect(((await response.json()) as Listed).data.length).toBeGreaterThan(0);
    for (const { url } of sent) {
      expect(decodeURIComponent(url)).not.toMatch(POSITION);
    }
  });

  it('refuses a body without a valid position, saying and logging nothing about it', async () => {
    const logs = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    );
    const sent = connect();
    for (const body of [
      `{"params":{"near_lat":"${LAT}","near_lng":"${LNG}"`,
      JSON.stringify({ params: { near_lat: String(LAT) } }),
      JSON.stringify({ params: { near_lat: '95', near_lng: String(LNG) } }),
      JSON.stringify({ params: { near_lat: LAT, near_lng: LNG } }),
      JSON.stringify({ near_lat: String(LAT), near_lng: String(LNG) }),
      'null',
    ]) {
      const response = await POST(
        new Request('http://test/api/properties/search', {
          method: 'POST',
          body,
        })
      );
      expect(response.status).toBe(400);
      expect(await response.text()).not.toMatch(POSITION);
    }
    expect(sent).toHaveLength(0);
    for (const spy of logs) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it('logs no position when the database call fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.supabase = createClient('http://db.test', 'test-key', {
      global: {
        fetch: async () =>
          Response.json(
            { code: 'PGRST202', message: 'no such function' },
            { status: 404 }
          ),
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const response = await viaPost(near());

    expect(response.status).toBe(500);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(POSITION);
    spy.mockRestore();
  });
});

describe('[PRP-105] the POST answers exactly as the GET does', () => {
  const cases: Array<[string, Record<string, string>]> = [
    ['no filter', {}],
    ['a status', { status: 'Available' }],
    ['several statuses', { status: 'Available,Sold' }],
    ['no archived', { exclude_archived: 'true' }],
    ['a type', { type: 'Villa' }],
    ['a listing type', { listing_type: 'Rent' }],
    ['a price band', { min_price: '10000000', max_price: '60000000' }],
    ['a source', { listing_source: 'owner' }],
    ['no owner contact', { no_owner_contact: 'true' }],
    ['published only', { is_published: 'true' }],
    ['search text', { search: 'lakeside' }],
    ['a sentence', { search: '3 BHK villa under 5 Cr' }],
    ['a small radius', { radius_km: '2' }],
    ['a picked place', { near_place_id: 'place-1', near_label: 'Testnagar' }],
    ['card columns', { fields: 'card' }],
    ['a later page', { page: '1', limit: '7' }],
  ];

  it.each(cases)('with %s', async (_what, extra) => {
    const getSent = connect();
    const fromGet = (await (await viaGet(near(extra))).json()) as Listed;
    const postSent = connect();
    const fromPost = (await (await viaPost(near(extra))).json()) as Listed;

    expect(fromPost).toEqual(fromGet);
    expect(wire(postSent)).toEqual(wire(getSent));
  });

  it('keeps every selected area', async () => {
    const params = near();
    params.append('location', 'Testnagar');
    params.append('location', 'Sampleton');
    const { init } = propertyListRequest(params);
    expect(
      nearSearchParams(JSON.parse(init.body!))!.getAll('location')
    ).toEqual(['Testnagar', 'Sampleton']);
  });

  it('applies the filters to the box as well', async () => {
    const sent = connect();
    await viaPost(
      near({ status: 'Available', type: 'Villa', max_price: '60000000' })
    );
    const { query } = sent.find(({ path }) => path.startsWith('/rpc/'))!;
    expect(query.get('status')).toBe('eq.Available');
    expect(query.get('price')).toBeTruthy();
    expect(query.get('limit')).toBe('500');
  });
});

describe('[PRP-105] ranking and paging', () => {
  const expected = ROWS.filter(
    (row) =>
      row.account_id === 'account-1' &&
      row.status === 'Available' &&
      row.latitude !== null &&
      haversineKm(LAT, LNG, row.latitude, row.longitude!) <= 5
  )
    .map((row) => ({
      id: row.id,
      km:
        Math.round(haversineKm(LAT, LNG, row.latitude!, row.longitude!) * 10) /
        10,
      created: row.created_at,
    }))
    .sort((a, b) => a.km - b.km || b.created.localeCompare(a.created));

  it('pages through the nearest first, once each, with a steady total', async () => {
    expect(expected.length).toBeGreaterThan(14);
    connect();
    const seen: Array<{ id: string; km: number }> = [];
    let pages = 1;
    for (let page = 0; page < pages; page += 1) {
      const body = (await (
        await viaPost(
          near({ status: 'Available', page: String(page), limit: '7' })
        )
      ).json()) as Listed;
      pages = body.pagination.totalPages;
      expect(body.pagination).toEqual({
        page,
        limit: 7,
        total: expected.length,
        totalPages: Math.ceil(expected.length / 7),
      });
      seen.push(
        ...body.data.map((row) => ({ id: row.id, km: row.distance_km }))
      );
    }
    expect(seen).toEqual(expected.map(({ id, km }) => ({ id, km })));
  });

  it('ranks a named area ahead of nearer listings elsewhere', async () => {
    connect();
    const { data } = (await (
      await viaPost(
        near({ near_place_id: 'p', near_label: 'Testnagar', limit: '100' })
      )
    ).json()) as Listed;
    const named = data.map((row) => row.sublocality === 'Testnagar');
    expect(named.lastIndexOf(true)).toBeLessThan(named.indexOf(false));
  });
});

describe('[PRP-105] who may search', () => {
  it.each([
    ['search', 'lakeside\\",id.not.is.null,title.ilike."'],
    ['location', 'Testnagar\\" id.not.is.null "'],
  ])('keeps %s text inside its quotes', async (name, text) => {
    const sent = connect();
    await viaGet(new URLSearchParams({ [name]: text }));
    const filters = sent.flatMap(({ query }) => query.getAll('or'));
    expect(filters.length).toBeGreaterThan(0);
    for (const filter of filters) {
      const outsideQuotes = filter.replace(/"(?:\\.|[^"\\])*"/g, 'TEXT');
      expect(outsideQuotes).toMatch(/^\((?:\w+\.ilike\.TEXT,?)+\)$/);
    }
  });

  it('reads a backslash in the search text as it always has', async () => {
    const plain = connect();
    await viaGet(new URLSearchParams({ search: 'lakeside home' }));
    const slashed = connect();
    await viaGet(new URLSearchParams({ search: 'lake\\side home\\' }));
    expect(wire(slashed)).toEqual(wire(plain));
  });

  it('returns only the caller account, even to a member of two', async () => {
    connect(['account-1', 'account-2']);
    const { data } = (await (
      await viaPost(near({ limit: '100' }))
    ).json()) as Listed;
    expect(data.length).toBeGreaterThan(0);
    expect(new Set(data.map((row) => row.account_id))).toEqual(
      new Set(['account-1'])
    );
  });

  it('ignores an account named in the body', async () => {
    const sent = connect(['account-1', 'account-2']);
    const { data } = (await (
      await viaPost(near({ limit: '100', account_id: 'account-2' }))
    ).json()) as Listed;
    expect(data.some((row) => row.account_id === 'account-2')).toBe(false);
    expect(sent.some(({ url }) => url.includes('account-2'))).toBe(false);
  });

  it('refuses a signed-out caller before reading anything', async () => {
    state.signedIn = false;
    const sent = connect();
    expect((await viaPost(near())).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it('runs the source sync for a caller that does not, as the GET does', async () => {
    connect();
    await viaPost(near());
    expect(state.afterTasks).toHaveLength(1);
    const { path, init } = propertyListRequest(near(), {
      'x-inventory-sync': 'client',
    });
    await POST(new Request(`http://test${path}`, init));
    expect(state.afterTasks).toHaveLength(1);
  });
});
