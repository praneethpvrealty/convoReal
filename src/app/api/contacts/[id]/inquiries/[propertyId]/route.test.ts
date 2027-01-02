import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * DELETE /api/contacts/[id]/inquiries/[propertyId] — the correction an
 * agent reaches for when a portal lead was filed against the wrong
 * listing. Dropping the junction row and clearing the contact's headline
 * pointer are one action: leaving the pointer behind is what made a
 * "removed" interest keep showing up as the listing they contacted about.
 */

interface QueuedResponse {
  data?: unknown;
  error?: unknown;
}

let queues: Record<string, QueuedResponse[]>;
let updates: Array<{ table: string; row: unknown }>;
let deletes: string[];

function next(table: string): QueuedResponse {
  return (queues[table] ?? []).shift() ?? { data: null, error: null };
}

function makeDb() {
  return {
    from(table: string) {
      const builder: { [k: string]: (...args: unknown[]) => unknown } = {
        select: () => builder,
        eq: () => builder,
        update: (row: unknown) => {
          updates.push({ table, row });
          return builder;
        },
        delete: () => {
          deletes.push(table);
          return builder;
        },
        maybeSingle: () => Promise.resolve(next(table)),
        then: (resolve: unknown, reject: unknown) =>
          Promise.resolve(next(table)).then(
            resolve as (v: unknown) => unknown,
            reject as (v: unknown) => unknown
          ),
      };
      return builder;
    },
  };
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: makeDb(),
    accountId: 'acc-1',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/whatsapp/property-interest-followup', () => ({
  buildPropertyInterestFollowUpMessage: async (args: {
    target: { property: { title: string } };
  }) => `Still keen on ${args.target.property.title}?`,
  sendPropertyInterestFollowUp: vi.fn(),
}));

import { DELETE, GET } from './route';

const params = Promise.resolve({ id: 'c-1', propertyId: 'p-1' });
const request = new Request('http://test/api/contacts/c-1/inquiries/p-1', {
  method: 'DELETE',
});

beforeEach(() => {
  queues = {};
  updates = [];
  deletes = [];
});

describe('DELETE /api/contacts/[id]/inquiries/[propertyId]', () => {
  it('clears the pointer along with the junction row', async () => {
    queues['contacts'] = [
      { data: { id: 'c-1', last_inquired_property_id: 'p-1' } },
      { data: [{ id: 'c-1' }] },
    ];
    queues['contact_property_inquiries'] = [{ data: [{ contact_id: 'c-1' }] }];

    const res = await DELETE(request as never, { params });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      removed: true,
      pointerCleared: true,
      alreadyAbsent: false,
    });
    expect(deletes).toEqual(['contact_property_inquiries']);
    expect(updates[0]).toMatchObject({
      table: 'contacts',
      row: { last_inquired_property_id: null },
    });
  });

  it('clears a pointer-only tag, which the lead webhook can set without a row', async () => {
    queues['contacts'] = [
      { data: { id: 'c-1', last_inquired_property_id: 'p-1' } },
      { data: [{ id: 'c-1' }] },
    ];
    queues['contact_property_inquiries'] = [{ data: [] }];

    const res = await DELETE(request as never, { params });
    expect(res.status).toBe(200);
    expect((await res.json()).data.pointerCleared).toBe(true);
  });

  it('leaves a pointer that names a different listing alone', async () => {
    queues['contacts'] = [
      { data: { id: 'c-1', last_inquired_property_id: 'p-other' } },
    ];
    queues['contact_property_inquiries'] = [{ data: [{ contact_id: 'c-1' }] }];

    const res = await DELETE(request as never, { params });
    expect(res.status).toBe(200);
    expect((await res.json()).data.pointerCleared).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it('[CTM-003] treats an already-removed interest as a successful idempotent delete', async () => {
    queues['contacts'] = [
      { data: { id: 'c-1', last_inquired_property_id: null } },
    ];
    queues['contact_property_inquiries'] = [{ data: [] }];

    const res = await DELETE(request as never, { params });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      removed: false,
      pointerCleared: false,
      alreadyAbsent: true,
    });
    expect(updates).toHaveLength(0);
  });

  it('refuses a contact from another account', async () => {
    queues['contacts'] = [{ data: null }];

    const res = await DELETE(request as never, { params });
    expect(res.status).toBe(404);
    expect(deletes).toHaveLength(0);
  });
});

describe('[SAF-005] GET, the check-in wording for the personal WhatsApp button', () => {
  const preview = async (moderation_hold_at: string | null) => {
    queues['contacts'] = [
      {
        data: {
          id: 'c-1',
          name: 'Asha Rao',
          phone: '+919811111111',
          last_inquired_property_id: 'p-1',
        },
      },
    ];
    queues['properties'] = [
      { data: { id: 'p-1', title: 'Lotus Court Villa', moderation_hold_at } },
    ];
    const res = await GET(request as never, { params });
    return res.json();
  };

  it('is written for a listing that is not hidden', async () => {
    expect((await preview(null)).data.message).toBe(
      'Still keen on Lotus Court Villa?'
    );
  });

  it('is refused with the reason for a hidden one', async () => {
    const body = await preview('2026-12-30T05:00:00.000Z');
    expect(body.data).toBeUndefined();
    expect(body.error).toContain('ConvoReal has hidden this listing');
  });
});
