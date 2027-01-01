import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  role: 'owner',
  rows: [] as Record<string, unknown>[],
  columns: [] as string[],
  conflict: undefined as string | undefined,
  fails: false,
  limited: false,
}));

const ACCOUNT_ROLES = ['viewer', 'agent', 'coordinator', 'admin', 'owner'];

vi.mock('@/lib/auth/account', async (original) => {
  const actual = await original<typeof import('@/lib/auth/account')>();
  return {
    ...actual,
    requireRole: async (min: string) => {
      if (ACCOUNT_ROLES.indexOf(h.role) < ACCOUNT_ROLES.indexOf(min)) {
        throw new actual.ForbiddenError(`This action requires ${min}`);
      }
      return {
        accountId: 'acc-1',
        userId: 'user-1',
        role: h.role,
        supabase: {
          from: () => {
            throw new Error('billing details are read by the server');
          },
        },
      };
    },
  };
});
vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: {},
  checkRateLimit: async () => ({ success: !h.limited }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      expect(table).toBe('billing_details');
      let account: unknown;
      const answer = () => {
        if (h.fails) return { data: null, error: { message: 'down' } };
        const row = h.rows.find((r) => r.account_id === account);
        return {
          data: row
            ? Object.fromEntries(h.columns.map((name) => [name, row[name]]))
            : null,
          error: null,
        };
      };
      const query = {
        select: (columns: string) => {
          h.columns = columns.split(', ');
          return query;
        },
        eq: (column: string, value: unknown) => {
          expect(column).toBe('account_id');
          account = value;
          return query;
        },
        upsert: (row: Row, options: { onConflict: string }) => {
          h.conflict = options.onConflict;
          account = row.account_id;
          if (!h.fails) {
            h.rows = [...h.rows.filter((r) => r.account_id !== account), row];
          }
          return query;
        },
        maybeSingle: async () => answer(),
        single: async () => answer(),
      };
      return query;
    },
  }),
}));

const { GET, PUT } = await import('./route');

const details = {
  billing_name: 'Acme Realty',
  address_lines: ['12 MG Road', 'Bengaluru 560001'],
  country: 'India',
  state_code: '29',
  gstin: '29ABCDE1234F1ZW',
};
const other = { ...details, account_id: 'acc-2', billing_name: 'Beta Homes' };

const put = (body: unknown) =>
  PUT(
    new Request('http://localhost/api/billing/details', {
      method: 'PUT',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );

beforeEach(() => {
  h.role = 'owner';
  h.rows = [other];
  h.fails = false;
  h.limited = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[BIL-013] /api/billing/details', () => {
  it('has nothing to show until the owner enters them', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: null });
  });

  it('saves and returns only this workspace’s details', async () => {
    const res = await put(details);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: details });
    expect(h.conflict).toBe('account_id');
    expect(h.rows).toEqual([other, { account_id: 'acc-1', ...details }]);
    expect(await (await GET()).json()).toEqual({ data: details });
  });

  it('replaces them as a whole, so a removed GSTIN is gone', async () => {
    await put(details);
    await put({ ...details, gstin: '' });
    expect(h.rows).toEqual([
      other,
      { account_id: 'acc-1', ...details, gstin: null },
    ]);
  });

  it('saves to the caller’s workspace whatever the request names', async () => {
    await put({ ...details, account_id: 'acc-2', id: 'x' });
    expect(h.rows).toEqual([other, { account_id: 'acc-1', ...details }]);
  });

  it.each(['viewer', 'agent', 'coordinator', 'admin'])(
    'refuses %s both ways',
    async (role) => {
      h.role = role;
      expect((await GET()).status).toBe(403);
      expect((await put(details)).status).toBe(403);
      expect(h.rows).toEqual([other]);
    }
  );

  it.each([
    ['an incomplete form', { ...details, address_lines: [] }],
    ['a request that is not JSON', '{'],
  ])('refuses %s with a reason and saves nothing', async (_, body) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^Enter the billing/);
    expect(h.rows).toEqual([other]);
  });

  it('limits how often they can be changed', async () => {
    h.limited = true;
    expect((await put(details)).status).toBe(429);
    expect(h.rows).toEqual([other]);
  });

  it('says so when the database fails, and never that there are none', async () => {
    h.fails = true;
    for (const res of [await GET(), await put(details)]) {
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).not.toHaveProperty('data');
      expect(body.error).not.toContain('down');
    }
  });
});
