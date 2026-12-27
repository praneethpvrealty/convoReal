import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  gate: { allowed: true } as Record<string, unknown>,
  recount: { allowed: true } as Record<string, unknown>,
  registered: 0,
  gateCalls: [] as unknown[][],
  inserts: [] as string[],
  after: [] as Array<() => unknown>,
}));

vi.mock('next/server', async (original) => ({
  ...(await original<object>()),
  after: (callback: () => unknown) => h.after.push(callback),
}));

function db() {
  const from = (table: string) => {
    const builder: Record<string, unknown> = {
      insert: () => {
        h.inserts.push(table);
        return builder;
      },
      maybeSingle: async () => ({
        data: { id: 'g-1', occasion_label: 'Diwali', message_text: 'Hello' },
        error: null,
      }),
      single: async () => ({ data: { id: 'b-1' }, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [{ id: 'g-1' }], error: null }).then(resolve),
    };
    for (const step of ['select', 'eq', 'update'])
      builder[step] = () => builder;
    return builder;
  };
  return { from };
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: db(),
    accountId: 'acc-1',
    userId: 'user-1',
    account: { name: 'Skyline Realty' },
  }),
  toErrorResponse: (err: unknown) => {
    throw err;
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { broadcast: {} },
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db() }));
vi.mock('@/lib/billing/gates', async (original) => ({
  ...(await original<object>()),
  checkPlanLimit: async (_ctx: unknown, ...args: unknown[]) => {
    h.gateCalls.push(args);
    return args[1] === 0 ? h.recount : h.gate;
  },
}));
vi.mock('@/lib/broadcasts/sender', () => ({
  resolveAudienceOnServer: async () => [{ id: 'c-1' }, { id: 'c-2' }],
  dispatchBroadcast: async () => 0,
}));
vi.mock('@/lib/greetings/audience', () => ({
  parseGreetingAudience: () => ({ audience: { type: 'all' } }),
}));
vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountBrandImage: async () => null,
}));
vi.mock('@/lib/whatsapp/occasion-greeting-template', () => ({
  ensureOccasionGreetingTemplate: async () => {
    h.registered++;
    return {
      status: 'APPROVED',
      template: { name: 'occasion_greeting', language: 'en' },
    };
  },
  buildOccasionGreetingVariables: () => ({}),
}));

import { POST } from './route';

const send = () =>
  POST(
    new Request('http://localhost/api', {
      method: 'POST',
      body: JSON.stringify({ audience: { type: 'all' } }),
    }) as never,
    { params: Promise.resolve({ id: 'g-1' }) }
  );

beforeEach(() => {
  h.gate = { allowed: true };
  h.recount = { allowed: true };
  h.registered = 0;
  h.gateCalls = [];
  h.inserts = [];
  h.after = [];
});

describe('[BIL-004] POST /api/greetings/[id]/send', () => {
  it('sends no greeting past the plan limit', async () => {
    h.gate = { allowed: false, reason: 'Only 1 left' };
    const res = await send();
    expect(res.status).toBe(402);
    expect((await res.json()).error).toBe('Only 1 left');
    expect(h.gateCalls).toEqual([['broadcasts', 2]]);
    expect(h.registered).toBe(0);
    expect(h.inserts).toEqual([]);
    expect(h.after).toEqual([]);
  });

  it('sends nothing when another send used the room meanwhile', async () => {
    h.recount = { allowed: false, reason: 'Used up' };
    const res = await send();
    expect(res.status).toBe(402);
    expect(h.after).toEqual([]);
  });

  it('sends within it', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(h.inserts).toEqual(['broadcasts', 'broadcast_recipients']);
    expect(h.after).toHaveLength(1);
  });
});
