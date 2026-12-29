import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Recipient {
  id: string;
  contact_id: string;
  status: string;
  retry_count: number;
  personal_sent_at: string | null;
}

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  afterRead: null as (() => void) | null,
  afterQueue: null as (() => void) | null,
  broadcast: 'sent',
  reopens: true,
  idLists: [] as number[],
}));

function recipients() {
  const tests: Array<(row: Record<string, unknown>) => boolean> = [];
  let change: Record<string, unknown> | null = null;
  const builder: Record<string, unknown> = {
    select: () => builder,
    or: () => builder,
    lte: () => builder,
    update: (value: Record<string, unknown>) => {
      change = value;
      return builder;
    },
    eq: (key: string, value: unknown) => {
      if (key !== 'broadcast_id') tests.push((row) => row[key] === value);
      return builder;
    },
    is: (key: string, value: unknown) => {
      tests.push((row) => row[key] === value);
      return builder;
    },
    in: (key: string, values: unknown[]) => {
      if (key === 'id') state.idLists.push(values.length);
      tests.push((row) => values.includes(row[key]));
      return builder;
    },
    then: (resolve: (value: unknown) => unknown) => {
      const rows = state.rows.filter((row) => tests.every((ok) => ok(row)));
      const data = rows.map((row) => ({ ...row }));
      if (change) rows.forEach((row) => Object.assign(row, change));
      const hook =
        change?.status === 'pending'
          ? 'afterQueue'
          : change
            ? null
            : 'afterRead';
      if (hook) {
        const run = state[hook];
        state[hook] = null;
        run?.();
      }
      return Promise.resolve({ data, error: null }).then(resolve);
    },
  };
  return builder;
}

function broadcasts() {
  const builder: Record<string, unknown> = {
    single: async () => ({ data: { id: 'b1' }, error: null }),
    update: (value: { status: string }) => {
      if (state.reopens) state.broadcast = value.status;
      return builder;
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data: state.reopens ? [{ id: 'b1' }] : [],
        error: null,
      }).then(resolve),
  };
  for (const step of ['select', 'eq']) builder[step] = () => builder;
  return builder;
}

vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<object>()),
  requireRole: async () => ({
    accountId: 'acct-1',
    userId: 'user-1',
    supabase: {
      from: (name: string) =>
        name === 'broadcasts' ? broadcasts() : recipients(),
    },
  }),
}));

const gate = vi.hoisted(() => ({
  reply: { allowed: true } as Record<string, unknown>,
  recount: { allowed: true } as Record<string, unknown>,
  calls: [] as unknown[][],
}));
vi.mock('@/lib/billing/gates', async (original) => ({
  ...(await original<object>()),
  checkPlanLimit: async (_ctx: unknown, ...args: unknown[]) => {
    gate.calls.push(args);
    return gate.calls.length > 1 ? gate.recount : gate.reply;
  },
}));

const dispatch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/broadcasts/sender', () => ({ dispatchBroadcast: dispatch }));

const rate = vi.hoisted(() => ({ success: true }));
vi.mock('@/lib/rate-limit', async (original) => ({
  ...(await original<object>()),
  checkRateLimit: async () => ({
    success: rate.success,
    remaining: 0,
    reset: Date.now() + 1000,
    limit: 5,
  }),
}));

import { POST } from './route';

const row = (id: string, over: Partial<Recipient> = {}): Recipient => ({
  id,
  contact_id: `c-${id}`,
  status: 'failed',
  retry_count: 0,
  personal_sent_at: null,
  ...over,
});

const sentPersonally = (id: string) => () =>
  Object.assign(
    state.rows.find((entry) => entry.id === id)!,
    {
      personal_sent_at: '2026-12-25T06:00:00Z',
      status: 'failed',
    }
  );

async function retry(outcomes: Record<string, string> = {}) {
  const sent: string[] = [];
  dispatch.mockImplementation(async () => {
    if (state.broadcast !== 'sending') return 0;
    const queued = state.rows.filter((entry) => entry.status === 'pending');
    for (const entry of queued) {
      sent.push(entry.id as string);
      entry.status = outcomes[entry.id as string] ?? 'sent';
    }
    return queued.length;
  });
  const response = await POST(
    new Request('https://app.test/api', {
      method: 'POST',
    }) as unknown as NextRequest,
    { params: Promise.resolve({ id: 'b1' }) }
  );
  return { sent, status: response.status, body: await response.json() };
}

describe('POST /api/broadcasts/[id]/retry-failed', () => {
  beforeEach(() => {
    state.afterRead = null;
    state.afterQueue = null;
    state.broadcast = 'sent';
    state.reopens = true;
    state.idLists = [];
    rate.success = true;
    dispatch.mockReset();
    gate.reply = { allowed: true };
    gate.recount = { allowed: true };
    gate.calls = [];
    state.rows = [
      row('01'),
      row('02'),
      row('03', { personal_sent_at: '2026-12-25T05:00:00Z' }),
    ] as unknown as typeof state.rows;
  });

  it('[BRC-007] hands the failed people to the sender the broadcast first went out with', async () => {
    const { sent, body } = await retry({ '02': 'failed' });
    expect(dispatch.mock.calls).toEqual([['b1', 'acct-1', 'user-1']]);
    expect(sent).toEqual(['01', '02']);
    expect(body).toEqual({
      retried: 2,
      succeeded: 1,
      failed: 1,
      rateLimited: 0,
    });
  });

  it('[BRC-007] counts a message that is still waiting as one that will be tried again', async () => {
    const { body } = await retry({ '01': 'rate_limited', '02': 'pending' });
    expect(body).toMatchObject({ succeeded: 0, failed: 0, rateLimited: 2 });
  });

  it('[BRC-007] puts everyone back when the broadcast cannot be reopened', async () => {
    state.reopens = false;
    const { status } = await retry();
    expect(status).toBe(500);
    expect(dispatch).not.toHaveBeenCalled();
    expect(state.rows.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
  });

  it('[BRC-007] leaves the broadcast closed when no one is left to retry', async () => {
    state.afterRead = () => {
      sentPersonally('01')();
      sentPersonally('02')();
    };
    const { body } = await retry();
    expect(body).toMatchObject({ retried: 0 });
    expect(state.broadcast).toBe('sent');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('[BRC-007] looks up a long list a hundred people at a time', async () => {
    state.rows = Array.from({ length: 250 }, (_, i) =>
      row(`r${i}`)
    ) as unknown as typeof state.rows;
    const { body } = await retry();
    expect(body).toMatchObject({ retried: 250, succeeded: 250 });
    expect(Math.max(...state.idLists)).toBe(100);
  });

  it('[BRC-007] queues no one when the member is sending too often', async () => {
    rate.success = false;
    const { status } = await retry();
    expect(status).toBe(429);
    expect(dispatch).not.toHaveBeenCalled();
    expect(state.rows[0].status).toBe('failed');
  });

  it('[CPL-044] never retries someone messaged from a personal WhatsApp', async () => {
    const { sent, body } = await retry();
    expect(sent).toEqual(['01', '02']);
    expect(body).toMatchObject({ retried: 2, succeeded: 2 });
  });

  it.each(['afterRead', 'afterQueue'] as const)(
    '[CPL-044] leaves out someone messaged personally while the retry runs (%s)',
    async (moment) => {
      state[moment] = sentPersonally('02');
      const { sent } = await retry();
      expect(sent).toEqual(['01']);
      expect(state.rows[1].status).toBe('failed');
    }
  );

  it('[BIL-004] checks a message left over from an earlier month against this one', async () => {
    state.rows = [
      row('01', { status: 'rate_limited' }),
      row('02', { status: 'rate_limited' }),
    ].map((r, i) => ({
      ...r,
      created_at: i ? new Date().toISOString() : '2026-01-05T06:00:00Z',
    }));
    await retry();
    expect(gate.calls).toEqual([
      ['broadcasts', 1],
      ['broadcasts', 1],
    ]);
  });

  it('[BIL-004] puts everyone back when another send used the room meanwhile', async () => {
    state.rows.push(row('04', { status: 'rate_limited' }) as never);
    gate.recount = { allowed: false, reason: 'Used up' };
    const { sent, body } = await retry();
    expect(sent).toEqual([]);
    expect(body.error).toMatch(/at the same moment/);
    expect(state.rows.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'failed',
      'rate_limited',
    ]);
  });

  it('[BIL-004] retries no one when the failed messages would pass the plan limit', async () => {
    state.rows.push(row('04', { status: 'rate_limited' }) as never);
    gate.reply = { allowed: false, reason: 'Only 1 left' };
    const { sent, body } = await retry();
    expect(gate.calls).toEqual([['broadcasts', 2]]);
    expect(sent).toEqual([]);
    expect(body).toMatchObject({ error: 'Only 1 left' });
    expect(state.rows.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'failed',
      'rate_limited',
    ]);
  });
});
