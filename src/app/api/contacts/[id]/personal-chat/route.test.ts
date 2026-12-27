import { beforeEach, describe, expect, it, vi } from 'vitest';

const CONTACT = '11111111-1111-4111-8111-111111111111';

let filters: [string, unknown][];
let writes: number;
let result: { data: unknown; error: unknown };
let role: 'agent' | 'viewer';

function makeDb() {
  const builder = {
    select: () => builder,
    eq(column: string, value: unknown) {
      filters.push([column, value]);
      return builder;
    },
    maybeSingle: async () => result,
    insert: () => (writes++, builder),
    update: () => (writes++, builder),
    upsert: () => (writes++, builder),
  };
  return { from: () => builder };
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (min: string) => {
    if (role !== min) throw new Error('forbidden');
    return { supabase: makeDb(), accountId: 'acc-1', userId: 'user-1' };
  },
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : 'Failed' },
      {
        status: err instanceof Error && err.message === 'forbidden' ? 403 : 500,
      }
    ),
}));

import { GET } from './route';

const ask = (id = CONTACT) =>
  GET(new Request(`http://test/api/contacts/${id}/personal-chat`) as never, {
    params: Promise.resolve({ id }),
  });

const inHours = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

beforeEach(() => {
  filters = [];
  writes = 0;
  role = 'agent';
  result = {
    data: { id: CONTACT, whatsapp_marketing_suppressed_until: null },
    error: null,
  };
});

describe('GET /api/contacts/[id]/personal-chat', () => {
  it('[PRP-103] refuses the chat while Meta is holding marketing messages back', async () => {
    result.data = {
      id: CONTACT,
      whatsapp_marketing_suppressed_until: inHours(20),
    };
    const res = await ask();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('MARKETING_PAUSED');
    expect(body.error).toMatch(/limiting marketing messages to them until/);
    expect(body.error).toMatch(/another number must not be used/);
    expect(body.data).toBeUndefined();
  });

  it('[PRP-103] allows it with no pause or once the pause has passed, and writes nothing', async () => {
    expect((await ask()).status).toBe(200);
    result.data = {
      id: CONTACT,
      whatsapp_marketing_suppressed_until: inHours(-1),
    };
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { allowed: true } });
    expect(writes).toBe(0);
  });

  it('[PRP-103] answers only for a contact of the caller’s own account', async () => {
    await ask();
    expect(filters).toEqual([
      ['account_id', 'acc-1'],
      ['id', CONTACT],
    ]);
    result.data = null;
    expect((await ask()).status).toBe(404);
    filters = [];
    expect((await ask('not-a-uuid')).status).toBe(404);
    expect(filters).toEqual([]);
  });

  it('[PRP-103] never answers allowed when the pause could not be read', async () => {
    result = { data: null, error: new Error('timeout') };
    expect((await ask()).status).toBe(500);
    role = 'viewer';
    expect((await ask()).status).toBe(403);
  });
});
