import { beforeEach, describe, expect, it, vi } from 'vitest';

const replay = vi.fn();
const deferred: Array<() => Promise<void>> = [];
let current: Record<string, unknown> | null;
let written: unknown[];
const updates: Array<{ payload: unknown; filters: unknown[] }> = [];

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => deferred.push(fn),
}));

vi.mock('@/lib/whatsapp/inbound/held-replay', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/whatsapp/inbound/held-replay')
  >()),
  replayHeldInbound: (...args: unknown[]) => replay(...args),
}));

vi.mock('@/lib/auth/account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/account')>();
  return {
    ...actual,
    requireWriteRole: async () => ({
      accountId: 'acc-1',
      supabase: {
        from: () => {
          const filters: unknown[] = [];
          let payload: unknown = null;
          const builder: Record<string, unknown> = {};
          Object.assign(builder, {
            select: () => builder,
            update: (p: unknown) => {
              payload = p;
              return builder;
            },
            eq: (c: string, v: unknown) => {
              filters.push(['eq', c, v]);
              return builder;
            },
            filter: (c: string, op: string, v: unknown) => {
              filters.push([op, c, v]);
              return builder;
            },
            maybeSingle: async () => ({ data: current, error: null }),
            then: (ok: (v: unknown) => unknown) => {
              updates.push({ payload, filters });
              return Promise.resolve({ data: written, error: null }).then(ok);
            },
          });
          return builder;
        },
      },
    }),
  };
});

import { POST } from './route';

function call(paused: unknown) {
  return POST(
    new Request('http://localhost/api/conversations/conv-1/bot', {
      method: 'POST',
      body: JSON.stringify({ paused }),
    }),
    { params: Promise.resolve({ id: 'conv-1' }) }
  );
}

beforeEach(() => {
  replay.mockReset();
  deferred.length = 0;
  updates.length = 0;
  written = [{ id: 'conv-1' }];
  current = {
    id: 'conv-1',
    bot_paused_at: null,
    bot_paused_until: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
});

describe('[INB-063] switching the bot back on answers what it held back', () => {
  it('clears the pause it read and answers the held messages after responding', async () => {
    const res = await call(false);
    expect(res.status).toBe(200);
    expect(updates[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'account_id', 'acc-1'],
        ['is', 'bot_paused_at', null],
        ['eq', 'bot_paused_until', current!.bot_paused_until],
      ])
    );
    expect(replay).not.toHaveBeenCalled();
    await deferred[0]();
    expect(replay).toHaveBeenCalledWith('acc-1', 'conv-1', expect.any(Date));
  });

  it('answers nothing when another switch changed the pause first', async () => {
    written = [];
    expect((await call(false)).status).toBe(409);
    expect(deferred).toHaveLength(0);
  });

  it('answers nothing when the bot was already on or is being switched off', async () => {
    current = { id: 'conv-1', bot_paused_at: null, bot_paused_until: null };
    await call(false);
    current = { id: 'conv-1', bot_paused_at: null, bot_paused_until: null };
    await call(true);
    expect(deferred).toHaveLength(0);
  });

  it('refuses a body without a boolean', async () => {
    expect((await call('yes')).status).toBe(400);
  });
});
