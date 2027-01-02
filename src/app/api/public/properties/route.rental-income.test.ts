import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FloorTenancy } from '@/lib/inventory/floor-tenancies';
import { propertyEarnsRent } from '@/lib/inventory/earns-rent';

interface Row {
  id: string;
  showcase_visibility?: string | null;
  title: string;
  type: string;
  listing_type: string;
  rental_income: number | null;
  roi: number | null;
  floor_tenancies: Partial<FloorTenancy>[];
}

const rows: Row[] = [
  {
    id: 'leased-office',
    title: 'Leased office floor',
    type: 'Office Space',
    listing_type: 'Sale',
    rental_income: 250000,
    roi: null,
    floor_tenancies: [],
  },
  {
    id: 'roi-only-shop',
    title: 'High street shop',
    type: 'Shop',
    listing_type: 'Sale',
    rental_income: null,
    roi: 6.5,
    floor_tenancies: [],
  },
  {
    id: 'vacant-villa',
    title: 'Lake villa',
    type: 'Villa',
    listing_type: 'Sale',
    rental_income: null,
    roi: null,
    floor_tenancies: [],
  },
  {
    id: 'rent-roll-building',
    title: 'Pre-leased building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    rental_income: null,
    roi: null,
    floor_tenancies: [
      { floor: 'Ground Floor', tenant_name: 'Acme Bank', monthly_rent: 180000 },
    ],
  },
  {
    id: 'teaser-leased-building',
    title: 'Confidential leased building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    showcase_visibility: 'teaser',
    rental_income: null,
    roi: null,
    floor_tenancies: [{ floor: 'Ground', tenant_name: 'Acme Bank' }],
  },
  {
    id: 'vacant-roll-building',
    title: 'Vacant building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    rental_income: null,
    roi: null,
    floor_tenancies: [{ floor: 'First Floor', monthly_rent: 0 }],
  },
];

const calls: { selected: string; filters: [string, string, unknown][] } = {
  selected: '',
  filters: [],
};

function serve(selected: string) {
  const columns = selected.split(',').map((column) => column.trim());
  let result = rows.map((row) => ({
    ...row,
    status: 'Available',
    is_published: true,
    account_id: 'acct',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    earns_rent: propertyEarnsRent(
      row as unknown as Parameters<typeof propertyEarnsRent>[0]
    ),
  }));
  for (const [op, column, value] of calls.filters) {
    if (op === 'is')
      result = result.filter(
        (row) => row[column as keyof typeof row] === value
      );
    if (
      op === 'or' &&
      column === 'showcase_visibility.is.null,showcase_visibility.neq.teaser'
    )
      result = result.filter((row) => row.showcase_visibility !== 'teaser');
    if (op === 'eq' && column === 'listing_type')
      result = result.filter((row) => row.listing_type === value);
  }
  return result.map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(([key]) => columns.includes(key))
    )
  );
}

vi.mock('@/lib/showcase/archived-workspace', () => ({
  archivedWorkspaceResponse: async () => null,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from() {
      const builder: Record<string, (...args: unknown[]) => unknown> = {
        select: (columns: unknown) => {
          calls.selected = String(columns);
          return builder;
        },
        eq: (column: unknown, value: unknown) => {
          calls.filters.push(['eq', String(column), value]);
          return builder;
        },
        is: (column: unknown, value: unknown) => {
          calls.filters.push(['is', String(column), value]);
          return builder;
        },
        or: (expr: unknown) => {
          calls.filters.push(['or', String(expr), null]);
          return builder;
        },
        in: () => builder,
        gte: () => builder,
        lte: () => builder,
        ilike: () => builder,
        order: () => builder,
        range: () => builder,
        then: (resolve: unknown) => {
          const data = serve(calls.selected);
          return Promise.resolve({
            data,
            error: null,
            count: data.length,
          }).then(resolve as (value: unknown) => unknown);
        },
      };
      return builder;
    },
  }),
}));

const { getPublicProperties } = await import('./route');
const { __resetRateLimitForTests } = await import('@/lib/rate-limit');

let ip = 0;
async function list(query: string) {
  calls.selected = '';
  calls.filters = [];
  const response = await getPublicProperties(
    new Request(
      `http://localhost/api/public/properties?account_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&${query}`,
      { headers: { 'x-forwarded-for': `10.9.0.${++ip}` } }
    ),
    { requireConfiguredApiKey: false }
  );
  const body = (await response.json()) as {
    data: Record<string, unknown>[];
  };
  return body.data;
}

beforeEach(() => {
  __resetRateLimitForTests();
});

describe('public showcase rental income filter', () => {
  it('[PRP-094] rental_income_only keeps every listing that earns rent, rent roll included', async () => {
    const data = await list('rental_income_only=true');
    expect(data.map((row) => row.id).sort()).toEqual([
      'leased-office',
      'rent-roll-building',
      'roi-only-shop',
    ]);
  });

  it('[PRP-094] the payload carries earns_rent but never the rent roll', async () => {
    const data = await list('rental_income_only=true');
    expect(calls.selected).not.toContain('floor_tenancies');
    const building = data.find((row) => row.id === 'rent-roll-building');
    expect(building?.earns_rent).toBe(true);
    expect(building).not.toHaveProperty('floor_tenancies');
    const everything = await list('');
    expect(
      everything.find((row) => row.id === 'vacant-villa')?.earns_rent
    ).toBe(false);
  });

  it('[PRP-094] a pre-leased search uses the same rule and applies it once', async () => {
    const data = await list('search=pre-leased&rental_income_only=true');
    expect(data.map((row) => row.id)).toContain('rent-roll-building');
    expect(
      calls.filters.filter(
        ([op, column]) => op === 'is' && column === 'earns_rent'
      )
    ).toHaveLength(1);
  });

  it('[PRP-094] a rent filter never matches a teaser-gated listing', async () => {
    const all = await list('');
    expect(all.map((row) => row.id)).toContain('teaser-leased-building');
    const filtered = await list('rental_income_only=true');
    expect(filtered.map((row) => row.id)).not.toContain(
      'teaser-leased-building'
    );
    const searched = await list('search=pre-leased');
    expect(searched.map((row) => row.id)).not.toContain(
      'teaser-leased-building'
    );
  });

  it('[PRP-094] without the toggle every listing comes back', async () => {
    const data = await list('');
    expect(data).toHaveLength(rows.length);
  });
});
