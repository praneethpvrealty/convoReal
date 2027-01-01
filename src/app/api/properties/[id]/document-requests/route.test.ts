import { beforeEach, describe, expect, it, vi } from 'vitest';

const HOUR = 60 * 60 * 1000;
const state: {
  accountId: string;
  roles: string[];
  refused: boolean;
  requests: Record<string, unknown>[];
  hiddenAt: string | null;
} = {
  accountId: 'account-1',
  roles: [],
  refused: false,
  requests: [],
  hiddenAt: null,
};

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    state.roles.push(role);
    if (state.refused) throw new Error('forbidden');
    return {
      accountId: state.accountId,
      userId: 'user-1',
      supabase: {
        from: () => {
          throw new Error('the request must be created by the server');
        },
      },
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 403 }),
}));

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async () => {},
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        update: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        },
        insert: (values: Record<string, unknown>) => {
          state.requests.push({ table, ...values });
          return query;
        },
        maybeSingle: async () => ({
          data:
            filters.id === 'prop-1' && filters.account_id === 'account-1'
              ? {
                  id: 'prop-1',
                  title: 'Quiet Villa',
                  documents: [],
                  moderation_hold_at: state.hiddenAt,
                }
              : null,
          error: null,
        }),
        single: async () => ({ data: { id: 'req-1' }, error: null }),
      };
      return query;
    },
  }),
}));

import { POST } from './route';

const send = (body: Record<string, unknown> = {}) =>
  POST(
    new Request('http://test/api/properties/prop-1/document-requests', {
      method: 'POST',
      body: JSON.stringify({
        requester_name: 'Test Buyer',
        requester_phone: '9800000000',
        ...body,
      }),
    }),
    { params: Promise.resolve({ id: 'prop-1' }) }
  );

beforeEach(() => {
  state.accountId = 'account-1';
  state.roles = [];
  state.refused = false;
  state.requests = [];
  state.hiddenAt = null;
});

describe('[DOC-005] POST /api/properties/[id]/document-requests', () => {
  it('creates an approved 48-hour link through the server', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(state.roles).toEqual(['agent']);
    expect(state.requests).toHaveLength(1);
    const [created] = state.requests;
    expect(created).toMatchObject({
      table: 'property_document_requests',
      property_id: 'prop-1',
      account_id: 'account-1',
      status: 'approved',
    });
    expect(created.share_token).toMatch(/^[0-9a-f]{48}$/);
    const life =
      new Date(String(created.share_token_expires_at)).getTime() - Date.now();
    expect(life).toBeGreaterThan(47 * HOUR);
    expect(life).toBeLessThanOrEqual(48 * HOUR);
    expect((await res.json()).share_link).toContain(
      `/docs/${created.share_token}`
    );
  });

  it('takes the workspace and the link from the server, not the body', async () => {
    await send({ account_id: 'account-2', share_token: 'chosen' });
    expect(state.requests[0].account_id).toBe('account-1');
    expect(state.requests[0].share_token).not.toBe('chosen');
  });

  it("refuses another workspace's listing", async () => {
    state.accountId = 'account-2';
    const res = await send();
    expect(res.status).toBe(404);
    expect(state.requests).toEqual([]);
  });

  it('[SAF-005] makes no link for a listing ConvoReal has hidden', async () => {
    state.hiddenAt = '2026-12-30T05:00:00.000Z';
    const res = await send();
    expect((await res.json()).error).toContain(
      'ConvoReal has hidden this listing'
    );
    expect(state.requests).toEqual([]);
  });

  it('refuses someone who may not send documents', async () => {
    state.refused = true;
    const res = await send();
    expect(res.status).toBe(403);
    expect(state.requests).toEqual([]);
  });
});
