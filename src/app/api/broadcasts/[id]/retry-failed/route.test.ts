import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Recipient {
  id: string;
  contact_id: string;
  status: string;
  retry_count: number;
  personal_sent_at: string | null;
  contact: { id: string; phone: string };
}

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  afterRead: null as (() => void) | null,
  afterQueue: null as (() => void) | null,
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
    single: async () => ({
      data: {
        id: 'b1',
        template_name: 'agency_update_notice',
        template_language: 'en',
        template_variables: {},
        account_id: 'acct-1',
      },
      error: null,
    }),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [{ id: 'b1' }], error: null }).then(resolve),
  };
  for (const step of ['select', 'eq', 'update']) builder[step] = () => builder;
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

import { POST } from './route';

const row = (id: string, over: Partial<Recipient> = {}): Recipient => ({
  id,
  contact_id: `c-${id}`,
  status: 'failed',
  retry_count: 0,
  personal_sent_at: null,
  contact: { id: `c-${id}`, phone: `+9198000000${id}` },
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

async function retry() {
  const phones: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as {
        recipients: Array<{ phone: string }>;
      };
      phones.push(...body.recipients.map((entry) => entry.phone));
      return Response.json({
        results: body.recipients.map((entry) => ({
          phone: entry.phone,
          status: 'sent',
        })),
      });
    })
  );
  const response = await POST(
    new Request('https://app.test/api', {
      method: 'POST',
    }) as unknown as NextRequest,
    { params: Promise.resolve({ id: 'b1' }) }
  );
  return { phones, body: await response.json() };
}

describe('POST /api/broadcasts/[id]/retry-failed', () => {
  beforeEach(() => {
    state.afterRead = null;
    state.afterQueue = null;
    gate.reply = { allowed: true };
    gate.recount = { allowed: true };
    gate.calls = [];
    state.rows = [
      row('01'),
      row('02'),
      row('03', { personal_sent_at: '2026-12-25T05:00:00Z' }),
    ] as unknown as typeof state.rows;
  });

  it('[CPL-044] never retries someone messaged from a personal WhatsApp', async () => {
    const { phones, body } = await retry();
    expect(phones).toEqual(['+919800000001', '+919800000002']);
    expect(body).toMatchObject({ retried: 2, succeeded: 2 });
  });

  it.each(['afterRead', 'afterQueue'] as const)(
    '[CPL-044] leaves out someone messaged personally while the retry runs (%s)',
    async (moment) => {
      state[moment] = sentPersonally('02');
      const { phones } = await retry();
      expect(phones).toEqual(['+919800000001']);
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
    const { phones, body } = await retry();
    expect(phones).toEqual([]);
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
    const { phones, body } = await retry();
    expect(gate.calls).toEqual([['broadcasts', 2]]);
    expect(phones).toEqual([]);
    expect(body).toMatchObject({ error: 'Only 1 left' });
    expect(state.rows.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'failed',
      'rate_limited',
    ]);
  });
});
