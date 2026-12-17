import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Row {
  id: string;
  title: string;
  status: string;
  listing_source: string | null;
  owner_contact_id: string | null;
}

const rows: Row[] = [
  {
    id: 'direct-unassigned',
    title: 'Corner plot',
    status: 'Available',
    listing_source: 'owner',
    owner_contact_id: null,
  },
  {
    id: 'default-unassigned',
    title: 'Villa by the lake',
    status: 'Available',
    listing_source: null,
    owner_contact_id: null,
  },
  {
    id: 'direct-assigned',
    title: 'Corner shop',
    status: 'Available',
    listing_source: 'owner',
    owner_contact_id: 'contact-owner',
  },
  {
    id: 'agent-assigned',
    title: 'Corner flat',
    status: 'Available',
    listing_source: 'agent',
    owner_contact_id: 'contact-agent',
  },
  {
    id: 'agent-unassigned',
    title: 'Warehouse',
    status: 'Available',
    listing_source: 'agent',
    owner_contact_id: null,
  },
  {
    id: 'archived-unassigned',
    title: 'Old corner site',
    status: 'Archived',
    listing_source: 'owner',
    owner_contact_id: null,
  },
];

const writes: string[] = [];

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
    is: (column: string, expected: unknown) => {
      tests.push((row) => (value(row, column) ?? null) === expected);
      return query;
    },
    or: (filter: string) => {
      const term = /title\.ilike\."%(.*?)%"/.exec(filter)?.[1];
      if (term)
        tests.push((row) =>
          row.title.toLowerCase().includes(term.toLowerCase())
        );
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
});

describe('GET /api/properties no_owner_contact filter', () => {
  it('[PRP-090] lists every listing with no contact linked and none with one', async () => {
    expect(await listedIds('no_owner_contact=true')).toEqual([
      'agent-unassigned',
      'archived-unassigned',
      'default-unassigned',
      'direct-unassigned',
    ]);
  });

  it('[PRP-090] the Direct tab alone still mixes assigned and unassigned listings', async () => {
    expect(await listedIds('listing_source=owner')).toEqual([
      'archived-unassigned',
      'default-unassigned',
      'direct-assigned',
      'direct-unassigned',
    ]);
  });

  it('[PRP-090] finds a listing that defaulted to Direct with no contact, and drops a Direct listing that has one', async () => {
    const ids = await listedIds('listing_source=owner&no_owner_contact=true');
    expect(ids).toEqual([
      'archived-unassigned',
      'default-unassigned',
      'direct-unassigned',
    ]);
    expect(ids).not.toContain('direct-assigned');
  });

  it('[PRP-090] finds an agent-referred listing whose agent card is missing', async () => {
    expect(
      await listedIds('listing_source=agent&no_owner_contact=true')
    ).toEqual(['agent-unassigned']);
  });

  it('[PRP-090] narrows together with search and the status filters', async () => {
    expect(
      await listedIds(
        'no_owner_contact=true&search=corner&exclude_archived=true'
      )
    ).toEqual(['direct-unassigned']);
    expect(await listedIds('no_owner_contact=true&status=Archived')).toEqual([
      'archived-unassigned',
    ]);
  });

  it('[PRP-090] leaves the list unfiltered without the param or with any other value', async () => {
    expect(await listedIds('')).toHaveLength(rows.length);
    expect(await listedIds('no_owner_contact=false')).toHaveLength(rows.length);
  });

  it('[PRP-090] writes nothing', async () => {
    await listedIds('no_owner_contact=true');
    expect(writes).toEqual([]);
  });
});
