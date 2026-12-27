import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountContext } from '@/lib/auth/account';

const h = vi.hoisted(() => ({
  cap: 3,
  recipients: [] as Array<Record<string, unknown>>,
  broadcasts: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/billing/gates', async (original) => ({
  ...(await original<object>()),
  checkPlanLimit: async (_ctx: unknown, _feature: string, adding: number) =>
    h.recipients.filter((r) => r.status !== 'failed').length + adding <= h.cap
      ? { allowed: true }
      : { allowed: false, reason: 'Used up' },
}));

import {
  failUnsentBroadcast,
  OVERLAPPING_SEND_REASON,
  withdrawIfOverPlanLimit,
} from './plan-limit';

const ctx = { accountId: 'acc-1' } as AccountContext;
const admin = {
  from: (table: 'broadcasts' | 'broadcast_recipients') => ({
    update: (change: Record<string, unknown>) => {
      const tests: Array<[string, unknown]> = [];
      const builder = {
        eq: (key: string, value: unknown) => {
          tests.push([key, value]);
          return builder;
        },
        then: (resolve: (value: unknown) => unknown) => {
          const rows = table === 'broadcasts' ? h.broadcasts : h.recipients;
          rows
            .filter((row) => tests.every(([key, value]) => row[key] === value))
            .forEach((row) => Object.assign(row, change));
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return builder;
    },
  }),
} as unknown as SupabaseClient;

const save = (id: string, people: number) => {
  h.broadcasts.push({ id, account_id: 'acc-1', status: 'sending' });
  for (let i = 0; i < people; i++) {
    h.recipients.push({ broadcast_id: id, status: 'pending' });
  }
};
const statuses = (id: string) =>
  h.recipients.filter((r) => r.broadcast_id === id).map((r) => r.status);

beforeEach(() => {
  h.recipients = [];
  h.broadcasts = [];
});

describe('[BIL-004] withdrawIfOverPlanLimit', () => {
  it('leaves a send within the limit alone', async () => {
    save('a', 3);
    expect(await withdrawIfOverPlanLimit(ctx, admin, 'a', 2)).toBeNull();
    expect(statuses('a')).toEqual(['pending', 'pending', 'pending']);
  });

  it('withdraws the send that took the account over, and only that one', async () => {
    save('a', 2);
    save('b', 2);
    const refused = await withdrawIfOverPlanLimit(ctx, admin, 'b', 2);
    expect(refused?.status).toBe(402);
    expect(await refused?.json()).toMatchObject({
      error: OVERLAPPING_SEND_REASON,
    });
    expect(h.broadcasts.map((b) => b.status)).toEqual(['sending', 'failed']);
    expect(statuses('b')).toEqual(['failed', 'failed']);
    expect(await withdrawIfOverPlanLimit(ctx, admin, 'a', 2)).toBeNull();
    expect(statuses('a')).toEqual(['pending', 'pending']);
  });

  it('never lets two sends that finish saving together both through', async () => {
    save('a', 2);
    save('b', 2);
    const replies = await Promise.all([
      withdrawIfOverPlanLimit(ctx, admin, 'a', 2),
      withdrawIfOverPlanLimit(ctx, admin, 'b', 2),
    ]);
    expect(replies.filter((reply) => reply === null).length).toBeLessThan(2);
  });

  it('takes a half-saved broadcast out of the count', async () => {
    save('a', 2);
    h.recipients[0].status = 'sent';
    await failUnsentBroadcast(admin, 'acc-1', 'a', 5, 'Not saved');
    expect(statuses('a')).toEqual(['sent', 'failed']);
    expect(h.broadcasts[0]).toMatchObject({
      status: 'failed',
      failed_count: 5,
    });
  });
});
