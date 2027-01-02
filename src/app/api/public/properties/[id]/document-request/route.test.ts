import { beforeEach, describe, expect, it, vi } from 'vitest';

const LISTING = { id: 'prop-1', account_id: 'account-1', title: 'Quiet Villa' };

const state: {
  pending: number;
  insertError: unknown;
  requests: Record<string, unknown>[];
  notified: Record<string, unknown>[];
} = { pending: 0, insertError: null, requests: [], notified: [] };

vi.mock('@/lib/showcase/archived-workspace', () => ({
  archivedWorkspaceResponse: async () => null,
}));
vi.mock('@/lib/contacts/blocked-phone', () => ({
  blockedPhoneResponse: async () => null,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

vi.mock('@/lib/inventory/document-requests', () => ({
  notifyDocumentRequestOwner: async (
    _db: unknown,
    request: Record<string, unknown>
  ) => {
    state.notified.push(request);
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let inserted = false;
      const query = {
        select: () => query,
        update: () => query,
        or: () => query,
        order: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        },
        insert: (values: Record<string, unknown>) => {
          inserted = true;
          if (table === 'property_document_requests') {
            state.requests.push(values);
          }
          return query;
        },
        maybeSingle: async () => ({
          data:
            table === 'properties' &&
            filters.id === LISTING.id &&
            filters.account_id === LISTING.account_id
              ? LISTING
              : null,
          error: null,
        }),
        single: async () =>
          table === 'property_document_requests' && state.insertError
            ? { data: null, error: state.insertError }
            : { data: { id: `${table}-1` }, error: null },
        then: (resolve: (value: unknown) => void) =>
          resolve({
            data: inserted ? null : [],
            count: state.pending,
            error: null,
          }),
      };
      return query;
    },
  }),
}));

import { POST } from './route';

const ask = (body: Record<string, unknown> = {}) =>
  POST(
    new Request('http://test/api/public/properties/prop-1/document-request', {
      method: 'POST',
      body: JSON.stringify({
        requester_name: ' Test Buyer ',
        requester_phone: '9800000000',
        account_id: 'account-1',
        ...body,
      }),
    }),
    { params: Promise.resolve({ id: 'prop-1' }) }
  );

beforeEach(() => {
  state.pending = 0;
  state.insertError = null;
  state.requests = [];
  state.notified = [];
});

describe('[DOC-005] POST /api/public/properties/[id]/document-request', () => {
  it('creates a pending request through the server and tells the agent', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(state.requests).toEqual([
      {
        property_id: 'prop-1',
        account_id: 'account-1',
        requester_name: 'Test Buyer',
        requester_phone: expect.stringContaining('9800000000'),
        requester_email: null,
        status: 'pending',
      },
    ]);
    expect(state.notified).toHaveLength(1);
  });

  it('never lets the visitor choose the status or the link', async () => {
    await ask({
      status: 'approved',
      share_token: 'k'.repeat(48),
      share_token_expires_at: '2099-01-01T00:00:00Z',
    });
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0].status).toBe('pending');
    expect(state.requests[0]).not.toHaveProperty('share_token');
    expect(state.requests[0]).not.toHaveProperty('share_token_expires_at');
  });

  it('refuses a listing that is not in the named workspace', async () => {
    const res = await ask({ account_id: 'account-2' });
    expect(res.status).toBe(404);
    expect(state.requests).toEqual([]);
  });

  it('refuses a fourth pending request from one phone', async () => {
    state.pending = 3;
    const res = await ask();
    expect(res.status).toBe(429);
    expect(state.requests).toEqual([]);
  });

  it('reports a refused insert and tells nobody', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.insertError = { code: '42501' };
    const res = await ask();
    expect(res.status).toBe(500);
    expect(state.notified).toEqual([]);
    log.mockRestore();
  });
});
