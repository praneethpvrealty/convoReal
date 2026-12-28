import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';
import { withPlanChangeClaim } from './plan-change-claim';
import { RazorpayUnconfirmedError } from './razorpay-subscription';

type Admin = Parameters<typeof withPlanChangeClaim>[0];
let tables: Record<string, Record<string, unknown>[]>;
const admin = () => memorySupabase(tables) as unknown as Admin;
const unanswered = async () => {
  throw new RazorpayUnconfirmedError();
};
const age = (minutes: number) => {
  tables.subscription_events[0].created_at = new Date(
    Date.now() - minutes * 60_000
  ).toISOString();
};

beforeEach(() => {
  tables = { subscription_events: [] };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[BIL-005] the claim on a plan change', () => {
  it('leaves nothing behind once the change is settled', async () => {
    await expect(
      withPlanChangeClaim(admin(), 'acc-1', 'team', async () => 'done')
    ).resolves.toBe('done');
    await expect(
      withPlanChangeClaim(admin(), 'acc-1', 'team', async () => {
        throw new Error('refused');
      })
    ).rejects.toThrow('refused');
    expect(tables.subscription_events).toEqual([]);
  });

  it('holds back only the account it belongs to', async () => {
    await withPlanChangeClaim(admin(), 'acc-1', 'team', unanswered).catch(
      () => undefined
    );
    const change = vi.fn(async () => 'done');
    await expect(
      withPlanChangeClaim(admin(), 'acc-1', 'team', change)
    ).rejects.toMatchObject({ status: 409 });
    expect(change).not.toHaveBeenCalled();
    await expect(
      withPlanChangeClaim(admin(), 'acc-2', 'team', change)
    ).resolves.toBe('done');
  });

  it('expires after five minutes, also when its request died', async () => {
    await withPlanChangeClaim(admin(), 'acc-1', 'team', unanswered).catch(
      () => undefined
    );
    const again = () =>
      withPlanChangeClaim(admin(), 'acc-1', 'team', async () => 'done');
    age(4);
    await expect(again()).rejects.toMatchObject({ status: 409 });
    age(6);
    await expect(again()).resolves.toBe('done');
  });

  it('changes nothing when the claim cannot be written', async () => {
    const change = vi.fn(async () => 'done');
    const broken = {
      from: () => {
        const failed = { data: null, error: { message: 'down' } };
        const builder = {
          update: () => builder,
          insert: () => builder,
          select: () => builder,
          eq: () => builder,
          lt: async () => failed,
          single: async () => failed,
        };
        return builder;
      },
    } as unknown as Admin;
    await expect(
      withPlanChangeClaim(broken, 'acc-1', 'team', change)
    ).rejects.toMatchObject({ status: 500 });
    expect(change).not.toHaveBeenCalled();
  });
});
