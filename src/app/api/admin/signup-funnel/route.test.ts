import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { admin: true };

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => {
    if (!state.admin) throw new Error('forbidden');
    return { userId: 'admin-1' };
  },
}));

const totalsRow = {
  landed: '26',
  submitted: '6',
  failed: '1',
  succeeded: '5',
  sources: '2',
};

const rpc = vi.fn(async (fn: string) => ({
  data:
    fn === 'admin_signup_funnel_totals'
      ? [totalsRow]
      : [
          {
            source: 'direct',
            medium: null,
            campaign: null,
            landed: '20',
            submitted: '3',
            failed: '1',
            succeeded: '2',
          },
          {
            source: 'showcase',
            medium: 'portal_footer',
            campaign: 'own_portal',
            landed: '6',
            submitted: '3',
            failed: '0',
            succeeded: '3',
          },
        ],
  error: null,
}));

const filters: Array<[string, unknown]> = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc,
    from: () => {
      const result = {
        data: [
          {
            id: 'a1',
            session_key: 's1',
            stage: 'failed',
            gate: 'no_invite',
            email: 'x@example.com',
            error_message: 'User already registered',
            utm_source: null,
            source_host: 'l.instagram.com',
            created_at: '2026-12-13T10:00:00Z',
          },
          {
            id: 'a0',
            session_key: 's1',
            stage: 'submitted',
            gate: 'no_invite',
            email: 'x@example.com',
            error_message: null,
            utm_source: null,
            source_host: 'l.instagram.com',
            created_at: '2026-12-13T09:59:59Z',
          },
        ],
        error: null,
      };
      const query = {
        select: () => query,
        in: (col: string, v: unknown) => (filters.push([col, v]), query),
        order: () => query,
        limit: () => query,
        gte: (col: string, v: unknown) => (filters.push([col, v]), query),
        then: (resolve: (v: typeof result) => unknown) => resolve(result),
      };
      return query;
    },
  }),
}));

const { GET } = await import('./route');

const { NextRequest } = await import('next/server');
const get = (days?: string) =>
  GET(
    new NextRequest(
      `http://localhost/api/admin/signup-funnel${days ? `?days=${days}` : ''}`
    )
  );

beforeEach(() => {
  state.admin = true;
  rpc.mockClear();
  filters.length = 0;
});

describe('[ORG-003] GET /api/admin/signup-funnel', () => {
  it('refuses anyone who is not a platform admin', async () => {
    state.admin = false;
    const res = await get();
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('counts in SQL and ranks the sources by sign-ups', async () => {
    const res = await get('7');
    const body = await res.json();
    expect(rpc).toHaveBeenCalledWith('admin_signup_funnel', {
      p_since: expect.any(String),
    });
    expect(body.data.window).toBe('7');
    expect(
      body.data.sources.map((s: { source: string; succeeded: number }) => [
        s.source,
        s.succeeded,
      ])
    ).toEqual([
      ['showcase', 3],
      ['direct', 2],
    ]);
    expect(filters.some(([col]) => col === 'created_at')).toBe(true);
  });

  it('takes the headline totals from SQL, not from the source rows', async () => {
    const body = await (await get('30')).json();
    expect(rpc).toHaveBeenCalledWith('admin_signup_funnel_totals', {
      p_since: expect.any(String),
    });
    expect(body.data.totals).toEqual({
      landed: 26,
      submitted: 6,
      failed: 1,
      succeeded: 5,
      sources: 2,
    });
  });

  it('lists the latest submissions with their source', async () => {
    const body = await (await get()).json();
    expect(body.data.attempts).toHaveLength(1);
    expect(body.data.attempts[0]).toMatchObject({
      stage: 'failed',
      email: 'x@example.com',
      errorMessage: 'User already registered',
      source: 'l.instagram.com',
    });
  });

  it('applies no start time for all time', async () => {
    await get('all');
    expect(rpc).toHaveBeenCalledWith('admin_signup_funnel', { p_since: null });
    expect(filters.some(([col]) => col === 'created_at')).toBe(false);
  });
});
