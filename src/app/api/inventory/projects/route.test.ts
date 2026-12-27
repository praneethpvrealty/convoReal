import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireWriteRole, checkRateLimit } = vi.hoisted(() => ({
  requireWriteRole: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole,
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : 'error' },
      {
        status: err instanceof Error && err.message === 'forbidden' ? 403 : 500,
      }
    ),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () => Response.json({ error: 'slow' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

import { POST } from './route';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';

interface Call {
  table: string;
  op: string;
  values?: Record<string, unknown>;
  filters: Record<string, unknown>;
}

function fakeDb(
  opts: { listing?: Record<string, unknown> | null; attachFails?: boolean } = {}
) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, op: 'select', filters: {} };
    calls.push(call);
    const builder = {
      select: () => builder,
      insert: (values: Record<string, unknown>) => {
        call.op = 'insert';
        call.values = values;
        return builder;
      },
      update: (values: Record<string, unknown>) => {
        call.op = 'update';
        call.values = values;
        return builder;
      },
      eq: (column: string, value: unknown) => {
        call.filters[column] = value;
        return builder;
      },
      like: () => builder,
      maybeSingle: async () => ({
        data: opts.listing === undefined ? null : opts.listing,
        error: null,
      }),
      single: async () => ({
        data: { id: 'proj-new', ...call.values },
        error: null,
      }),
      then: (resolve: (value: unknown) => void) =>
        resolve(
          call.op === 'update' && opts.attachFails
            ? { data: null, error: { message: 'boom' } }
            : {
                data:
                  call.op === 'update'
                    ? [{ id: PROPERTY_ID }]
                    : ([] as unknown[]),
                error: null,
              }
        ),
    };
    return builder;
  };
  return { db: { from }, calls };
}

function post(body: unknown) {
  return POST(
    new Request('https://app.test/api/inventory/projects', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

describe('[PRP-077] POST /api/inventory/projects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkRateLimit.mockResolvedValue({ success: true });
  });

  it('creates the project in the caller account and attaches the listing', async () => {
    const { db, calls } = fakeDb({
      listing: { id: PROPERTY_ID, latitude: 12.9, longitude: 77.7 },
    });
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    const res = await post({
      name: 'Lakeshore Greens',
      total_units: '480',
      rera_number: 'PRM/KA/1',
      account_id: 'acc-other',
      property_id: PROPERTY_ID,
    });

    expect(res.status).toBe(201);
    expect(requireWriteRole).toHaveBeenCalledWith('agent');
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert?.table).toBe('projects');
    expect(insert?.values).toMatchObject({
      name: 'Lakeshore Greens',
      slug: 'lakeshore-greens',
      account_id: 'acc-1',
      created_by: 'user-1',
      total_units: 480,
      rera_number: 'PRM/KA/1',
      latitude: 12.9,
      longitude: 77.7,
    });
    const attach = calls.find((c) => c.op === 'update');
    expect(attach?.table).toBe('properties');
    expect(attach?.values).toEqual({ project_id: 'proj-new' });
    expect(attach?.filters).toEqual({ account_id: 'acc-1', id: PROPERTY_ID });
    expect((await res.json()).data.attached).toBe(true);
  });

  it('keeps the project and says the listing was not attached when the attach fails', async () => {
    const { db } = fakeDb({
      listing: { id: PROPERTY_ID, latitude: null, longitude: null },
      attachFails: true,
    });
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await post({
      name: 'Lakeshore Greens',
      property_id: PROPERTY_ID,
    });

    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data.project.id).toBe('proj-new');
    expect(data.attached).toBe(false);
  });

  it('refuses a listing outside the account before creating anything', async () => {
    const { db, calls } = fakeDb({ listing: null });
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    const res = await post({
      name: 'Lakeshore Greens',
      property_id: PROPERTY_ID,
    });

    expect(res.status).toBe(404);
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('refuses a project with no name and a malformed listing id', async () => {
    const { db, calls } = fakeDb();
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    expect((await post({ name: '  ' })).status).toBe(400);
    expect(
      (await post({ name: 'Lakeshore Greens', property_id: 'nope' })).status
    ).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('refuses a read-only member', async () => {
    requireWriteRole.mockRejectedValue(new Error('forbidden'));
    expect((await post({ name: 'Lakeshore Greens' })).status).toBe(403);
  });
});
