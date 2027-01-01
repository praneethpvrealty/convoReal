type Row = Record<string, unknown>;

const FACTS = {
  p_order_id: ['order_id', 'order'],
  p_subscription_id: ['subscription_id', 'subscription'],
  p_invoice_id: ['invoice_id', 'invoice'],
  p_amount: ['amount', 'amount'],
  p_currency: ['currency', 'currency'],
  p_paid_at: ['paid_at', 'date'],
} as const;

/** save_billing_payment in memory. PAYMENT_REPORTS is run against this and the
 *  SQL function, so the two cannot drift apart. */
export function saveBillingPayment(rows: Row[], args: Row): string[] {
  const facts = Object.entries(FACTS)
    .filter(([arg]) => (args[arg] ?? null) !== null)
    .map(([arg, [column, label]]) => ({ column, label, value: args[arg] }));
  const saved = rows.find(
    (row) =>
      row.gateway === args.p_gateway && row.payment_id === args.p_payment_id
  );
  if (!saved) {
    rows.push({
      id: `billing_payments-${rows.length + 1}`,
      created_at: new Date().toISOString(),
      account_id: args.p_account_id,
      kind: args.p_kind,
      gateway: args.p_gateway,
      payment_id: args.p_payment_id,
      ...Object.fromEntries(facts.map(({ column, value }) => [column, value])),
    });
    return [];
  }
  const conflicts = [
    ...(saved.account_id === args.p_account_id ? [] : ['workspace']),
    ...(saved.kind === args.p_kind ? [] : ['kind']),
    ...facts
      .filter(({ column, value }) => (saved[column] ?? value) !== value)
      .map(({ label }) => label),
  ];
  if (!conflicts.length) {
    for (const { column, value } of facts) saved[column] = value;
  }
  return conflicts;
}

const FULL = {
  p_account_id: 'Acme',
  p_kind: 'subscription',
  p_gateway: 'razorpay',
  p_payment_id: 'pay_1',
  p_order_id: 'order_1',
  p_subscription_id: 'sub_1',
  p_invoice_id: 'inv_1',
  p_amount: 79900,
  p_currency: 'INR',
  p_paid_at: '2026-12-22T10:00:00.000Z',
};

const BARE = {
  p_account_id: 'Acme',
  p_kind: 'subscription',
  p_gateway: 'razorpay',
  p_payment_id: 'pay_1',
};

export interface PaymentReport {
  first: Row;
  second: Row;
  conflicts: string[];
  /** The row after both reports: the first one, or both put together. */
  saved: Row;
}

export const PAYMENT_REPORTS: Record<string, PaymentReport> = {
  'the same report again': {
    first: FULL,
    second: FULL,
    conflicts: [],
    saved: FULL,
  },
  'a fuller report after a bare one': {
    first: BARE,
    second: FULL,
    conflicts: [],
    saved: FULL,
  },
  'a bare report after a full one': {
    first: FULL,
    second: BARE,
    conflicts: [],
    saved: FULL,
  },
  'another workspace': {
    first: FULL,
    second: { ...FULL, p_account_id: 'Beta' },
    conflicts: ['workspace'],
    saved: FULL,
  },
  'another workspace, before the facts are known': {
    first: BARE,
    second: { ...FULL, p_account_id: 'Beta' },
    conflicts: ['workspace'],
    saved: BARE,
  },
  'another kind': {
    first: FULL,
    second: { ...FULL, p_kind: 'credit_topup' },
    conflicts: ['kind'],
    saved: FULL,
  },
  'another order': {
    first: FULL,
    second: { ...FULL, p_order_id: 'order_2' },
    conflicts: ['order'],
    saved: FULL,
  },
  'another subscription': {
    first: FULL,
    second: { ...FULL, p_subscription_id: 'sub_2' },
    conflicts: ['subscription'],
    saved: FULL,
  },
  'another invoice': {
    first: FULL,
    second: { ...FULL, p_invoice_id: 'inv_2' },
    conflicts: ['invoice'],
    saved: FULL,
  },
  'another date': {
    first: FULL,
    second: { ...FULL, p_paid_at: '2026-12-23T10:00:00.000Z' },
    conflicts: ['date'],
    saved: FULL,
  },
  'another amount and currency': {
    first: FULL,
    second: { ...FULL, p_amount: 100, p_currency: 'USD' },
    conflicts: ['amount', 'currency'],
    saved: FULL,
  },
  'one fact it contradicts and one it could have filled': {
    first: { ...BARE, p_amount: 79900 },
    second: { ...BARE, p_amount: 100, p_invoice_id: 'inv_2' },
    conflicts: ['amount'],
    saved: { ...BARE, p_amount: 79900 },
  },
};
