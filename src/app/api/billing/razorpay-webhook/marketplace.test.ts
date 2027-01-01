import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
type Write = { table: string; row: Row };

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as { table: string; row: Record<string, unknown> }[],
  copies: 0,
  copyError: null as { message: string } | null,
  failWrite: null as ((write: Write) => boolean) | null,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.store);
    return {
      ...db,
      rpc: async (
        name: string,
        args: { p_marketplace_item_id: string; p_account_id: string }
      ) => {
        if (
          name.endsWith('_billing_payment') ||
          name.endsWith('_billing_invoice')
        ) {
          return db.rpc(name, args);
        }
        expect(name).toBe('provision_marketplace_item_for_account');
        if (state.copyError) return { data: null, error: state.copyError };
        const row = state.store.account_marketplace_items.find(
          (r) =>
            r.account_id === args.p_account_id &&
            r.marketplace_item_id === args.p_marketplace_item_id
        )!;
        if (!row.flow_id) {
          state.copies += 1;
          row.flow_id = `copy-${state.copies}`;
          state.store.flows.push({ id: row.flow_id, status: 'draft' });
        }
        return { data: row.id, error: null };
      },
      from(table: string) {
        const builder = db.from(table);
        return {
          ...builder,
          update: (row: Row) => {
            if (state.failWrite?.({ table, row })) {
              return { eq: async () => ({ error: { message: 'down' } }) };
            }
            state.writes.push({ table, row });
            return builder.update(row);
          },
        };
      },
    };
  },
}));

const { POST } = await import('./route');

const item = () => state.store.account_marketplace_items[0];

function pay(event = 'payment.captured', orderId = 'order_1') {
  const rawBody = JSON.stringify({
    event,
    payload: {
      payment: {
        entity: {
          id: 'pay_1',
          order_id: orderId,
          notes: { type: 'marketplace_purchase' },
        },
      },
    },
  });
  return POST(
    new Request('http://localhost/api/billing/razorpay-webhook', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': crypto
          .createHmac('sha256', 'whsec_test')
          .update(rawBody)
          .digest('hex'),
      },
      body: rawBody,
    }) as never
  );
}

beforeEach(() => {
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'whsec_test');
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  state.writes = [];
  state.copies = 0;
  state.copyError = null;
  state.failWrite = null;
  state.store = {
    account_marketplace_items: [
      {
        id: 'row-1',
        account_id: 'acct-1',
        marketplace_item_id: 'item-1',
        status: 'provisioned',
        flow_id: null,
        purchased_at: null,
        razorpay_order_id: 'order_1',
        razorpay_payment_id: null,
      },
    ],
    flows: [],
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[MKT-005] a Marketplace payment delivers the flow', () => {
  it('makes the copy and turns it on for a workspace that had none', async () => {
    const res = await pay();

    expect(res.status).toBe(200);
    expect(item()).toMatchObject({
      status: 'enabled',
      flow_id: 'copy-1',
      razorpay_payment_id: 'pay_1',
    });
    expect(item().purchased_at).toBeTruthy();
    expect(state.store.flows).toEqual([{ id: 'copy-1', status: 'active' }]);
  });

  it('turns on the draft a workspace already had instead of adding another', async () => {
    item().flow_id = 'old-draft';
    state.store.flows.push({ id: 'old-draft', status: 'draft' });

    await pay();

    expect(state.copies).toBe(0);
    expect(state.store.flows).toEqual([{ id: 'old-draft', status: 'active' }]);
  });

  it('does nothing more when the same payment is reported again', async () => {
    await pay('payment.captured');
    state.store.flows[0].status = 'draft';
    item().flow_id = null;
    state.writes = [];

    const res = await pay('order.paid');

    expect(res.status).toBe(200);
    expect(state.copies).toBe(1);
    expect(state.writes).toEqual([]);
    expect(state.store.flows[0].status).toBe('draft');
  });

  it('keeps the purchase when the copy fails, and finishes on the retry', async () => {
    state.copyError = { message: 'down' };
    const first = await pay();

    expect(first.status).toBe(500);
    expect(item()).toMatchObject({ status: 'purchased', flow_id: null });

    state.copyError = null;
    const retry = await pay();

    expect(retry.status).toBe(200);
    expect(item()).toMatchObject({ status: 'enabled', flow_id: 'copy-1' });
    expect(state.copies).toBe(1);
  });

  it('never says enabled when the flow could not be turned on', async () => {
    state.failWrite = ({ table }) => table === 'flows';
    const res = await pay();

    expect(res.status).toBe(500);
    expect(item().status).toBe('purchased');
  });

  it('asks Razorpay to retry when the purchase itself could not be saved', async () => {
    state.failWrite = ({ row }) => row.status === 'purchased';
    const res = await pay();

    expect(res.status).toBe(500);
    expect(state.copies).toBe(0);
    expect(state.store.flows).toEqual([]);
  });

  it('acknowledges an order no workspace has', async () => {
    const res = await pay('payment.captured', 'order_unknown');

    expect(res.status).toBe(200);
    expect(state.writes).toEqual([]);
  });
});
