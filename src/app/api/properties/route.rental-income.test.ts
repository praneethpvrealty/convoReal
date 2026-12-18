import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Row {
  id: string;
  title: string;
  type: string;
  status: string;
  listing_type: string;
  listing_source: string | null;
  rental_income: number | null;
  roi: number | null;
}

const rows: Row[] = [
  {
    id: 'leased-office',
    title: 'Leased office floor',
    type: 'Office Space',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 250000,
    roi: null,
  },
  {
    id: 'roi-only-shop',
    title: 'High street shop',
    type: 'Shop',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'agent',
    rental_income: null,
    roi: 6.5,
  },
  {
    id: 'vacant-villa',
    title: 'Lake villa',
    type: 'Villa',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: null,
    roi: null,
  },
  {
    id: 'zero-income-plot',
    title: 'Corner plot',
    type: 'Plot',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 0,
    roi: 0,
  },
  {
    id: 'archived-leased',
    title: 'Old leased warehouse',
    type: 'Warehouse',
    status: 'Archived',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 90000,
    roi: 5,
  },
];

const writes: string[] = [];
const orFilters: string[] = [];

function matchesOr(row: Row, filter: string): boolean {
  const term = /title\.ilike\."%(.*?)%"/.exec(filter)?.[1];
  if (term) return row.title.toLowerCase().includes(term.toLowerCase());
  return filter.split(',').some((clause) => {
    const [column, op, raw] = clause.split('.');
    const value = (row as unknown as Record<string, unknown>)[column];
    return op === 'gt' && typeof value === 'number' && value > Number(raw);
  });
}

function propertiesQuery() {
  const tests: Array<(row: Row) => boolean> = [];
  const value = (row: Row, column: string) =>
    (row as unknown as Record<string, unknown>)[column];
  const keep = () => query;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query: any = {
    select: keep,
    order: keep,
    range: keep,
    limit: keep,
    eq: (column: string, expected: unknown) => {
      if (column !== 'account_id')
        tests.push((row) => value(row, column) === expected);
      return query;
    },
    neq: (column: string, expected: unknown) => {
      tests.push((row) => value(row, column) !== expected);
      return query;
    },
    in: (column: string, expected: unknown[]) => {
      tests.push((row) => expected.includes(value(row, column)));
      return query;
    },
    is: (column: string, expected: unknown) => {
      tests.push((row) => (value(row, column) ?? null) === expected);
      return query;
    },
    or: (filter: string) => {
      orFilters.push(filter);
      tests.push((row) => matchesOr(row, filter));
      return query;
    },
    update: () => {
      writes.push('update');
      return query;
    },
    insert: () => {
      writes.push('insert');
      return query;
    },
    then: <T>(onfulfilled: (value: unknown) => T | PromiseLike<T>) => {
      const data = rows.filter((row) => tests.every((test) => test(row)));
      return Promise.resolve({ data, error: null, count: data.length }).then(
        onfulfilled
      );
    },
  };
  return query;
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'account-1',
    role: 'viewer',
    userId: 'user-1',
    supabase: { from: () => propertiesQuery() },
  }),
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/agents/source-inventory-sync', () => ({
  syncAgentSourceInventory: vi.fn(),
}));

import { GET } from './route';

async function listedIds(queryString: string): Promise<string[]> {
  const response = await GET(
    new Request(`http://test/api/properties?${queryString}`)
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: Row[] };
  return body.data.map((row) => row.id).sort();
}

beforeEach(() => {
  writes.length = 0;
  orFilters.length = 0;
});

describe('GET /api/properties rental_income_only filter', () => {
  it('[PRP-094] keeps listings with a rental income or an ROI and drops the rest', async () => {
    expect(await listedIds('rental_income_only=true')).toEqual([
      'archived-leased',
      'leased-office',
      'roi-only-shop',
    ]);
  });

  it('[PRP-094] narrows together with the party, status and search filters', async () => {
    expect(
      await listedIds(
        'rental_income_only=true&listing_source=owner&exclude_archived=true'
      )
    ).toEqual(['leased-office']);
    expect(await listedIds('rental_income_only=true&search=street')).toEqual([
      'roi-only-shop',
    ]);
  });

  it('[PRP-094] applies the same rule as a rent-yielding search, once', async () => {
    expect(await listedIds('search=pre-leased')).toEqual(
      await listedIds('rental_income_only=true')
    );
    orFilters.length = 0;
    await listedIds('rental_income_only=true&search=pre-leased');
    expect(
      orFilters.filter((f) => f === 'rental_income.gt.0,roi.gt.0')
    ).toHaveLength(1);
  });

  it('[PRP-094] leaves the list unfiltered without the param or with any other value', async () => {
    expect(await listedIds('')).toHaveLength(rows.length);
    expect(await listedIds('rental_income_only=false')).toHaveLength(
      rows.length
    );
  });

  it('[PRP-094] writes nothing', async () => {
    await listedIds('rental_income_only=true');
    expect(writes).toEqual([]);
  });
});
