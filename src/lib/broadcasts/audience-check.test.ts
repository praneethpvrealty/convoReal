import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const audienceIdsOnServer = vi.fn();
const marketingLimitedIds = vi.fn();
const findLiveDelivery = vi.fn();
const findLiveSent = vi.fn();

vi.mock('./sender', () => ({
  audienceIdsOnServer,
  marketingLimitedIds,
  readPages: async (
    page: (from: number, to: number) => PromiseLike<{ data: unknown[] }>
  ) => (await page(0, 999)).data,
}));
vi.mock('@/lib/copilot/live/broadcast-history', () => ({
  findLiveDelivery,
  findLiveSent,
}));

const { checkBroadcastAudience } = await import('./audience-check');

const filters: unknown[][] = [];
function client(tables: Record<string, unknown[]>) {
  return {
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: tables[table] ?? [], error: null }),
      };
      for (const method of [
        'select',
        'eq',
        'in',
        'is',
        'not',
        'order',
        'limit',
        'range',
      ]) {
        builder[method] = (...args: unknown[]) => {
          filters.push([table, method, ...args]);
          return builder;
        };
      }
      return builder;
    },
  } as unknown as SupabaseClient;
}

describe('checkBroadcastAudience', () => {
  beforeEach(() => {
    filters.length = 0;
    vi.clearAllMocks();
    audienceIdsOnServer.mockResolvedValue(['c1', 'c2', 'c3']);
    marketingLimitedIds.mockResolvedValue(['c1', 'other']);
    findLiveDelivery.mockResolvedValue(new Map([['c2', { missedLast: true }]]));
    findLiveSent.mockResolvedValue({
      broadcasts: [],
      people: [
        { contactId: 'c2', outcome: 'failed' },
        { contactId: 'c3', outcome: 'arrived' },
        { contactId: 'other', outcome: 'arrived' },
      ],
      partial: false,
    });
  });

  it('[BRC-005] counts only people in this audience, and a limited person once', async () => {
    const ctx = {
      supabase: client({
        broadcasts: [{ id: 'b1' }],
        broadcast_recipients: [
          { contact_id: 'c1' },
          { contact_id: 'c2' },
          { contact_id: 'other' },
          { contact_id: null },
        ],
        properties: [{ project: 'Meridian Park' }],
      }),
      accountId: 'acct-1',
    };
    expect(
      await checkBroadcastAudience(
        ctx,
        { type: 'all' },
        { optedInOnly: true, message: 'Meridian Park is open on Sunday' }
      )
    ).toEqual({
      limited: 1,
      missedLast: 1,
      alreadySent: {
        about: 'Meridian Park',
        people: 2,
        arrived: 1,
        partial: false,
      },
    });
    expect(findLiveDelivery).toHaveBeenCalledWith(ctx, ['c2']);
    expect(findLiveSent).toHaveBeenCalledWith(ctx, 'Meridian Park');
    for (const table of ['broadcasts', 'properties']) {
      expect(filters).toContainEqual([table, 'eq', 'account_id', 'acct-1']);
    }
  });

  it('[BRC-005] looks up no past message when the message names no project', async () => {
    const found = await checkBroadcastAudience(
      {
        supabase: client({ properties: [{ project: 'Meridian Park' }] }),
        accountId: 'acct-1',
      },
      { type: 'all' },
      { optedInOnly: false, message: 'Happy new year' }
    );
    expect(found).toEqual({ limited: 1, missedLast: 0, alreadySent: null });
    expect(findLiveSent).not.toHaveBeenCalled();
  });
});
