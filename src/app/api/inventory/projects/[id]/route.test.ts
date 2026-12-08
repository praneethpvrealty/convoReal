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

import { PATCH } from './route';

const PROJECT_ID = '22222222-2222-4222-8222-222222222222';

function fakeDb(found = true, stored: unknown[] = []) {
  const update = {
    values: null as Record<string, unknown> | null,
    filters: {} as Record<string, unknown>,
  };
  const builder = {
    update: (values: Record<string, unknown>) => {
      update.values = values;
      return builder;
    },
    eq: (column: string, value: unknown) => {
      update.filters[column] = value;
      return builder;
    },
    select: (columns: string) => {
      if (columns !== 'rera_registrations') {
        return Promise.resolve({
          data: found ? [{ id: PROJECT_ID, ...update.values }] : [],
          error: null,
        });
      }
      const read = {
        eq: () => read,
        maybeSingle: async () => ({
          data: found ? { rera_registrations: stored } : null,
          error: null,
        }),
      };
      return read;
    },
  };
  const from = vi.fn(() => builder);
  return { db: { from }, update, from };
}

function patch(body: unknown, id = PROJECT_ID) {
  return PATCH(
    new Request(`https://app.test/api/inventory/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

describe('[PRP-078] PATCH /api/inventory/projects/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkRateLimit.mockResolvedValue({ success: true });
  });

  it('saves the edited details on the project in the caller account only', async () => {
    const { db, update, from } = fakeDb();
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    const res = await patch({
      name: ' Lakeshore Greens ',
      towers: '6',
      builder: '',
      highlights: ['80% open space'],
      account_id: 'acc-other',
      slug: 'hijacked',
      images: ['https://x.test/a.jpg'],
    });

    expect(res.status).toBe(200);
    expect(requireWriteRole).toHaveBeenCalledWith('agent');
    expect(from).toHaveBeenCalledWith('projects');
    expect(update.filters).toEqual({ account_id: 'acc-1', id: PROJECT_ID });
    expect(update.values).toEqual({
      name: 'Lakeshore Greens',
      towers: 6,
      builder: null,
      highlights: ['80% open space'],
    });
    expect(update.values).not.toHaveProperty('account_id');
    expect(update.values).not.toHaveProperty('slug');
    expect(update.values).not.toHaveProperty('images');
    expect((await res.json()).data.project.id).toBe(PROJECT_ID);
  });

  it('answers 404 for a project outside the account or a malformed id', async () => {
    const { db, from } = fakeDb(false);
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    expect((await patch({ name: 'Lakeshore Greens' })).status).toBe(404);
    from.mockClear();
    expect((await patch({ name: 'Lakeshore Greens' }, 'nope')).status).toBe(
      404
    );
    expect(from).not.toHaveBeenCalled();
  });

  it('writes only the fields that were sent, leaving the rest as stored', async () => {
    const { db, update } = fakeDb();
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    expect((await patch({ builder: 'Lakeshore Homes' })).status).toBe(200);
    expect(update.values).toEqual({ builder: 'Lakeshore Homes' });
    expect((await patch({ images: [] })).status).toBe(400);
  });

  it('[PRP-079] keeps rera_number and the registration list in step whichever is sent', async () => {
    const { db, update } = fakeDb();
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    await patch({
      rera_registrations: [
        { number: 'PRM/KA/1', covers: 'Phase 1' },
        { number: 'PRM/KA/2', covers: 'Phase 2' },
      ],
    });
    expect(update.values).toEqual({
      rera_number: 'PRM/KA/1',
      rera_registrations: [
        { number: 'PRM/KA/1', covers: 'Phase 1' },
        { number: 'PRM/KA/2', covers: 'Phase 2' },
      ],
    });

    await patch({ rera_number: 'PRM/KA/9' });
    expect(update.values).toEqual({
      rera_number: 'PRM/KA/9',
      rera_registrations: [{ number: 'PRM/KA/9', covers: '' }],
    });

    await patch({ rera_registrations: [] });
    expect(update.values).toEqual({
      rera_number: null,
      rera_registrations: [],
    });
  });

  it('[PRP-079] keeps the other registrations when only rera_number is sent', async () => {
    const stored = [
      { number: 'PRM/KA/1', covers: 'Phase 1' },
      { number: 'PRM/KA/2', covers: 'Phase 2' },
    ];
    const { db, update } = fakeDb(true, stored);
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    await patch({ rera_number: 'PRM/KA/9' });
    expect(update.values).toEqual({
      rera_number: 'PRM/KA/9',
      rera_registrations: [
        { number: 'PRM/KA/9', covers: 'Phase 1' },
        { number: 'PRM/KA/2', covers: 'Phase 2' },
      ],
    });

    await patch({ rera_number: 'prm/ka/2' });
    expect(update.values).toEqual({
      rera_number: 'PRM/KA/2',
      rera_registrations: [
        { number: 'PRM/KA/2', covers: 'Phase 2' },
        { number: 'PRM/KA/1', covers: 'Phase 1' },
      ],
    });

    await patch({ rera_number: '' });
    expect(update.values).toEqual({
      rera_number: null,
      rera_registrations: [],
    });

    const missing = fakeDb(false);
    requireWriteRole.mockResolvedValue({
      supabase: missing.db,
      accountId: 'acc-1',
      userId: 'user-1',
    });
    expect((await patch({ rera_number: 'X' })).status).toBe(404);
    expect(missing.update.values).toBeNull();
  });

  it('refuses a blank name and a bad possession date without writing', async () => {
    const { db, from } = fakeDb();
    requireWriteRole.mockResolvedValue({
      supabase: db,
      accountId: 'acc-1',
      userId: 'user-1',
    });

    expect((await patch({ name: ' ' })).status).toBe(400);
    expect((await patch('x')).status).toBe(400);
    expect((await patch([1])).status).toBe(400);
    expect((await patch({ possession_date: '2027-02-30' })).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses a read-only member', async () => {
    requireWriteRole.mockRejectedValue(new Error('forbidden'));
    expect((await patch({ name: 'Lakeshore Greens' })).status).toBe(403);
  });
});
