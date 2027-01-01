import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
type Step = 'lookup' | 'credits' | 'payment' | 'order';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  down: null as string | null,
}));

const DOWN = { data: null, error: { message: 'connection lost' } };

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.store, {
      purchase_credits_tx: (args) => {
        state.store.credit_transactions.push({
          account_id: args.p_account_id,
          type: 'purchase',
          amount: args.p_amount,
          gateway_order_id: args.p_gateway_order_id,
          gateway_payment_id: args.p_gateway_payment_id,
        });
        return [{ balance_after: 0, success: true }];
      },
    });
    return {
      rpc: async (name: string, args: Row) =>
        (state.down === 'credits' && name === 'purchase_credits_tx') ||
        (state.down === 'payment' && name === 'save_billing_payment')
          ? DOWN
          : db.rpc(name, args),
      from(table: string) {
        const builder = db.from(table);
        if (table !== 'razorpay_orders') return builder;
        const failed = {
          eq: () => failed,
          select: async () => DOWN,
          maybeSingle: async () => DOWN,
        };
        return {
          ...builder,
          select: () =>
            state.down === 'lookup' ? failed : builder.select('*'),
          update: (row: Row) =>
            state.down === 'order' ? failed : builder.update(row),
        };
      },
    };
  },
}));
vi.mock('@/lib/credits/notify', () => ({ notifyManagerCreditsAdded: vi.fn() }));

const { POST } = await import('./route');

function pay(
  event: 'payment.captured' | 'order.paid' = 'payment.captured',
  payment: Row = {}
) {
  const rawBody = JSON.stringify({
    event,
    payload: {
      payment: {
        entity: { id: 'pay_1', order_id: 'order_1', notes: [], ...payment },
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

const order = () => state.store.razorpay_orders[0];
const credited = () =>
  state.store.credit_transactions.map((t) => [t.account_id, t.amount]);
const errors = () => vi.mocked(console.error).mock.calls.flat().join(' ');

beforeEach(() => {
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'whsec_test');
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  state.down = null;
  state.store = {
    razorpay_orders: [
      {
        id: 'row-1',
        account_id: 'acc-1',
        order_id: 'order_1',
        package_key: 'small',
        currency: 'INR',
        status: 'created',
        payment_id: null,
      },
    ],
    credit_packages: [
      { key: 'small', name: 'Small', credits: 500 },
      { key: 'large', name: 'Large', credits: 9000 },
    ],
    credit_wallets: [
      {
        account_id: 'acc-1',
        monthly_reset_at: new Date(Date.now() + 864e5).toISOString(),
      },
    ],
    credit_transactions: [],
    account_marketplace_items: [],
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[BIL-010] a paid credit top-up', () => {
  it('adds the credits and marks the order paid, with no notes to go by', async () => {
    expect((await pay()).status).toBe(200);

    expect(credited()).toEqual([['acc-1', 500]]);
    expect(order()).toMatchObject({ status: 'paid', payment_id: 'pay_1' });
  });

  it('goes by the order it saved, whatever the payment says', async () => {
    await pay('payment.captured', {
      notes: {
        type: 'credit_topup',
        account_id: 'acc-2',
        package_key: 'large',
      },
    });

    expect(credited()).toEqual([['acc-1', 500]]);
  });

  it('adds them once when Razorpay reports the payment twice', async () => {
    await pay('payment.captured');
    expect((await pay('order.paid')).status).toBe(200);

    expect(credited()).toHaveLength(1);
    expect(order().status).toBe('paid');
  });

  it.each<[Step, number]>([
    ['lookup', 0],
    ['credits', 0],
    ['payment', 1],
    ['order', 1],
  ])(
    'answers 500 when the %s step fails, and finishes once on the retry',
    async (step, creditedBefore) => {
      state.down = step;
      expect((await pay()).status).toBe(500);
      expect(credited()).toHaveLength(creditedBefore);
      expect(order().status).toBe('created');

      state.down = null;
      expect((await pay()).status).toBe(200);
      expect(credited()).toEqual([['acc-1', 500]]);
      expect(order().status).toBe('paid');
    }
  );

  it('acknowledges a payment for no order here, naming it so it can be refunded', async () => {
    const res = await pay('payment.captured', { order_id: 'order_gone' });

    expect(res.status).toBe(200);
    expect(credited()).toEqual([]);
    expect(errors()).toContain('pay_1');
  });

  it('says nothing about the payment behind a subscription charge', async () => {
    const res = await pay('payment.captured', {
      order_id: 'order_of_a_plan',
      invoice_id: 'inv_1',
    });

    expect(res.status).toBe(200);
    expect(errors()).toBe('');
  });
});
