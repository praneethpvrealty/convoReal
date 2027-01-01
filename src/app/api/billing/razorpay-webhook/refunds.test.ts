import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
let store: Record<string, Row[]>;
let failTable: string | null = null;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(store);
    return {
      ...db,
      from: (table: string) => {
        const builder = db.from(table);
        if (table !== failTable) return builder;
        const down = { data: null, error: { message: 'connection lost' } };
        const failed = {
          select: () => failed,
          upsert: () => failed,
          eq: () => failed,
          limit: () => failed,
          maybeSingle: async () => down,
          then: (resolve: (value: typeof down) => unknown) => resolve(down),
        };
        return failed;
      },
    };
  },
}));

const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));

const { POST } = await import('./route');

const SECRET = 'whsec_test';
const REFUNDED_AT = 1_798_000_000;

function refundEvent(
  type: string,
  {
    status = 'pending',
    paymentId = 'pay_plan',
    orderId = 'order_of_a_plan',
    at = REFUNDED_AT + 60,
    id = 'rfnd_1',
    amount = 79900,
  } = {}
) {
  return {
    event: type,
    created_at: at,
    payload: {
      refund: {
        entity: {
          id,
          payment_id: paymentId,
          amount,
          currency: 'INR',
          status,
          created_at: REFUNDED_AT,
        },
      },
      payment: { entity: { id: paymentId, order_id: orderId, amount: 79900 } },
    },
  };
}

function post(event: unknown) {
  const rawBody = JSON.stringify(event);
  const signature = crypto
    .createHmac('sha256', SECRET)
    .update(rawBody)
    .digest('hex');
  return POST(
    new Request('http://localhost/api/billing/razorpay-webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body: rawBody,
    }) as never
  );
}

const notices = () =>
  notify.mock.calls.map(
    (call) =>
      (call as unknown[])[0] as {
        title: string;
        body: string;
        userId: string;
        channels: Record<string, boolean>;
      }
  );

beforeEach(() => {
  failTable = null;
  notify.mockClear();
  store = {
    accounts: [{ id: 'acc-1', name: 'Acme Homes' }],
    profiles: [
      { user_id: 'boss', account_id: 'acc-boss', role: 'super_admin' },
      { user_id: 'owner', account_id: 'acc-1', role: 'admin' },
    ],
    subscriptions: [
      { account_id: 'acc-1', plan: 'team', status: 'active', id: 's1' },
    ],
    subscription_events: [
      {
        account_id: 'acc-1',
        event_type: 'payment_succeeded',
        razorpay_event_id: 'pay_plan',
      },
    ],
    credit_transactions: [
      { account_id: 'acc-1', gateway_order_id: 'order_credited' },
    ],
    razorpay_orders: [{ account_id: 'acc-1', order_id: 'order_topup' }],
    account_marketplace_items: [
      { account_id: 'acc-1', razorpay_order_id: 'order_addon' },
    ],
    billing_payments: [],
    payment_refunds: [],
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
});
afterEach(() => {
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  vi.restoreAllMocks();
});

describe('[BIL-009] Razorpay refund events', () => {
  it('records the refund against its workspace and changes nothing else', async () => {
    const before = structuredClone(store);
    expect((await post(refundEvent('refund.created'))).status).toBe(200);

    expect(store.payment_refunds).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        gateway: 'razorpay',
        razorpay_refund_id: 'rfnd_1',
        razorpay_payment_id: 'pay_plan',
        razorpay_order_id: 'order_of_a_plan',
        kind: 'subscription',
        status: 'pending',
        status_at: new Date((REFUNDED_AT + 60) * 1000).toISOString(),
        amount: 79900,
        payment_amount: 79900,
        currency: 'INR',
        refunded_at: new Date(REFUNDED_AT * 1000).toISOString(),
      }),
    ]);
    expect({ ...store, payment_refunds: [] }).toEqual(before);
    expect(notify).not.toHaveBeenCalled();
  });

  it('tells the platform admins once when it completes', async () => {
    await post(refundEvent('refund.created'));
    await post(refundEvent('refund.processed', { status: 'processed' }));
    await post(refundEvent('refund.processed', { status: 'processed' }));
    await post(refundEvent('refund.speed_changed', { status: 'processed' }));

    expect(store.payment_refunds).toHaveLength(1);
    expect(store.payment_refunds[0].status).toBe('processed');
    expect(notices()).toEqual([
      expect.objectContaining({
        userId: 'boss',
        type: 'payment_refund',
        title: '₹799 refunded to Acme Homes',
        body: expect.stringContaining('does not end their plan'),
        channels: { inApp: true, whatsapp: false, push: true },
      }),
    ]);
    expect(store.subscriptions[0]).toMatchObject({
      plan: 'team',
      status: 'active',
    });
  });

  it('tells them when a refund is complete from its first event', async () => {
    await post(refundEvent('refund.created', { status: 'processed' }));
    expect(store.payment_refunds[0].status).toBe('processed');
    expect(notices()).toHaveLength(1);
  });

  it('sends a failed refund to WhatsApp too', async () => {
    await post(refundEvent('refund.created'));
    await post(refundEvent('refund.failed'));

    expect(store.payment_refunds[0].status).toBe('failed');
    expect(notices()).toEqual([
      expect.objectContaining({
        title: 'A refund of ₹799 to Acme Homes failed',
        body: expect.stringContaining('rfnd_1'),
        channels: { inApp: true, whatsapp: true, push: true },
      }),
    ]);
  });

  it('keeps the result when the events arrive in the wrong order', async () => {
    await post(refundEvent('refund.processed', { at: REFUNDED_AT + 300 }));
    await post(refundEvent('refund.created', { at: REFUNDED_AT + 1 }));
    await post(refundEvent('refund.failed', { at: REFUNDED_AT + 200 }));
    expect(store.payment_refunds).toHaveLength(1);
    expect(store.payment_refunds[0].status).toBe('processed');
    expect(notices()).toHaveLength(1);
  });

  it('follows a later result', async () => {
    await post(refundEvent('refund.processed', { at: REFUNDED_AT + 200 }));
    await post(refundEvent('refund.failed', { at: REFUNDED_AT + 300 }));
    expect(store.payment_refunds[0].status).toBe('failed');
    expect(notices()).toHaveLength(2);
  });

  it('completes a refund whose pending event carries a later time', async () => {
    await post(refundEvent('refund.created', { at: REFUNDED_AT + 300 }));
    await post(refundEvent('refund.processed', { at: REFUNDED_AT + 200 }));
    expect(store.payment_refunds[0].status).toBe('processed');
  });

  it('keeps two part refunds of one payment apart', async () => {
    await post(refundEvent('refund.processed', { amount: 10000 }));
    await post(refundEvent('refund.processed', { amount: 5000, id: 'rfnd_2' }));
    expect(store.payment_refunds.map((row) => row.amount)).toEqual([
      10000, 5000,
    ]);
    expect(notices()).toHaveLength(2);
  });

  it.each([
    ['order_topup', 'credit_topup', 'can be taken back'],
    ['order_credited', 'credit_topup', 'can be taken back'],
    ['order_addon', 'marketplace', 'add-on'],
  ])('matches %s as %s', async (orderId, kind, says) => {
    await post(
      refundEvent('refund.processed', { orderId, paymentId: 'pay_other' })
    );
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: 'acc-1',
      kind,
    });
    expect(notices()[0].body).toContain(says);
  });

  it('finds a plan payment whose event was saved under another id', async () => {
    store.billing_payments = [
      {
        account_id: 'acc-1',
        kind: 'subscription',
        gateway: 'razorpay',
        payment_id: 'pay_other',
      },
      {
        account_id: 'acc-2',
        kind: 'credit_topup',
        gateway: 'stripe',
        payment_id: 'pay_other',
      },
    ];
    await post(refundEvent('refund.processed', { paymentId: 'pay_other' }));
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: 'acc-1',
      kind: 'subscription',
    });
  });

  it('keeps a refund no workspace here is known for, and says so', async () => {
    await post(refundEvent('refund.processed', { paymentId: 'pay_gone' }));
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: null,
      kind: 'unmatched',
    });
    expect(notices()[0].title).toBe('₹799 refunded');
    expect(notices()[0].body).toContain('not recorded for any workspace');
  });

  it('fills in the workspace when the payment is recorded later', async () => {
    const event = { paymentId: 'pay_late' };
    await post(refundEvent('refund.created', event));
    store.subscription_events.push({
      account_id: 'acc-1',
      razorpay_event_id: 'pay_late',
    });
    await post(refundEvent('refund.processed', event));
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: 'acc-1',
      kind: 'subscription',
      status: 'processed',
    });
  });

  it.each([
    ['subscription_events', 'refund.processed', 1],
    ['payment_refunds', 'refund.processed', 1],
    ['payment_refunds', 'refund.created', 0],
  ])(
    'answers 500 while %s cannot be reached on %s, so Razorpay sends it again',
    async (table, type, told) => {
      failTable = table;
      expect((await post(refundEvent(type))).status).toBe(500);
      expect(notify).not.toHaveBeenCalled();

      failTable = null;
      expect((await post(refundEvent(type))).status).toBe(200);
      expect(store.payment_refunds).toHaveLength(1);
      expect(notices()).toHaveLength(told);
    }
  );

  it('acknowledges an event that names no refund', async () => {
    const res = await post({ event: 'refund.created', payload: {} });
    expect(res.status).toBe(200);
    expect(store.payment_refunds).toEqual([]);
  });
});
