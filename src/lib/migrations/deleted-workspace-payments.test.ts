import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION = '20270101100000_deleted_workspace_payments.sql';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE subscriptions (
  account_id uuid PRIMARY KEY, plan text, current_period_end timestamptz
);
CREATE TABLE subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  event_type text, to_plan text, razorpay_event_id text UNIQUE,
  metadata jsonb, created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE razorpay_orders (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_id text UNIQUE, amount int, currency text, status text,
  package_key text, payment_id text,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE credit_wallets (
  account_id uuid PRIMARY KEY, monthly_credits int, bonus_credits int,
  purchased_credits int, total_credits int, monthly_reset_at timestamptz
);
CREATE TABLE credit_transactions (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type text, bucket text, amount int, balance_after int, description text,
  payment_gateway text, gateway_payment_id text, gateway_order_id text,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE marketplace_items (id uuid PRIMARY KEY, name text);
CREATE TABLE account_marketplace_items (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  marketplace_item_id uuid REFERENCES marketplace_items(id),
  razorpay_order_id text, razorpay_payment_id text,
  purchased_at timestamptz, updated_at timestamptz NOT NULL DEFAULT NOW()
);
INSERT INTO marketplace_items VALUES (${key('Welcome flow')}, 'Welcome flow');
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
${latestFunction('update_updated_at_column')}
`;

type Value = string | number | null | undefined;

const insert = (table: string, facts: Record<string, Value>) => {
  const given = Object.entries(facts).filter(([, v]) => v !== undefined);
  return `INSERT INTO ${table} (${given.map(([name]) => name).join(', ')})
VALUES (${given
    .map(([name, value]) =>
      name === 'account_id' || name === 'marketplace_item_id'
        ? key(String(value))
        : typeof value === 'number'
          ? value
          : quote(value as string | null)
    )
    .join(', ')});`;
};

interface Facts {
  account?: string;
  [fact: string]: Value;
}

const paid = (payment_id: string, { account = 'Acme', ...facts }: Facts = {}) =>
  insert('billing_payments', {
    account_id: account,
    kind: 'subscription',
    gateway: 'razorpay',
    payment_id,
    amount: 79900,
    currency: 'INR',
    paid_at: '2027-01-10 10:00+05:30',
    ...facts,
  });

/** A plan payment as the app logged it, before and since billing_payments. */
const notice = (
  razorpay_event_id: string | null,
  { account = 'Acme', ...facts }: Facts = {},
  metadata: Record<string, unknown> = {}
) =>
  insert('subscription_events', {
    account_id: account,
    event_type: 'payment_succeeded',
    to_plan: 'team',
    razorpay_event_id,
    metadata: JSON.stringify(metadata),
    created_at: '2027-01-10 10:01+05:30',
    ...facts,
  });

const order = (order_id: string, facts: Facts = {}) =>
  insert('razorpay_orders', {
    account_id: 'Acme',
    order_id,
    amount: 49900,
    currency: 'INR',
    status: 'paid',
    package_key: 'pack_500',
    updated_at: '2027-01-10 10:01+05:30',
    ...facts,
  });

const purchase = (
  gateway_payment_id: string,
  gateway_order_id: string,
  facts: Facts = {}
) =>
  insert('credit_transactions', {
    account_id: 'Acme',
    type: 'purchase',
    bucket: 'purchased',
    amount: 500,
    description: 'Starter top-up (500 cr)',
    payment_gateway: 'razorpay',
    gateway_payment_id,
    gateway_order_id,
    created_at: '2027-01-10 10:01+05:30',
    ...facts,
  });

const item = (
  razorpay_payment_id: string,
  razorpay_order_id: string,
  facts: Facts = {}
) =>
  insert('account_marketplace_items', {
    account_id: 'Acme',
    marketplace_item_id: 'Welcome flow',
    razorpay_payment_id,
    razorpay_order_id,
    purchased_at: '2027-01-10 10:01+05:30',
    ...facts,
  });

const refund = (razorpay_refund_id: string, facts: Facts = {}) =>
  insert('payment_refunds', {
    account_id: 'Acme',
    razorpay_refund_id,
    razorpay_payment_id: 'pay_1',
    kind: 'subscription',
    status: 'processed',
    status_at: '2027-02-01 10:00+05:30',
    amount: 79900,
    refunded_at: '2027-02-01 09:00+05:30',
    ...facts,
  });

const DELETE_ACME = `DELETE FROM accounts WHERE id = ${key('Acme')};`;

describe('[BIL-011] the kept payments migration', () => {
  it('has no statement the Supabase connector holds back', () => {
    expect(readMigration(MIGRATION)).not.toMatch(/\bDROP\b/i);
  });
});

describe.skipIf(!canRunPostgres)('[BIL-011] deleting a workspace', () => {
  const { start, stop, sql, session } = scratchPostgres('kept-payments');

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    for (const file of [
      '20261228121500_payment_refunds.sql',
      '20261230182500_billing_payments.sql',
      MIGRATION,
      MIGRATION,
    ]) {
      sql('postgres', readMigration(file));
    }
  }, 60_000);

  afterAll(stop);

  beforeEach(() => {
    sql(
      'postgres',
      `TRUNCATE accounts, payment_refunds CASCADE;
       TRUNCATE deleted_workspace_payments, deleted_workspace_payment_holds;
       INSERT INTO accounts VALUES (${key('Acme')}, 'Acme'), (${key('Beta')}, 'Beta');`
    );
  });

  const KEPT = `SELECT concat_ws(' | ', entry, kind, COALESCE(product, '-'),
      COALESCE(amount_minor::text, '-'), COALESCE(currency, '-'), gateway,
      COALESCE(gateway_payment_ref, '-'), COALESCE(gateway_order_ref, '-'),
      to_char(paid_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'))
    FROM deleted_workspace_payments ORDER BY entry, paid_at, 1;`;

  const keptAfter = (...rows: string[]) => {
    sql('postgres', rows.join('\n'));
    sql('postgres', DELETE_ACME);
    return sql('postgres', KEPT).split('\n').filter(Boolean);
  };

  describe('a payment in billing_payments', () => {
    it('keeps a plan payment once, as the gateway reported it, with its plan', () => {
      expect(
        keptAfter(
          paid('pay_1', { subscription_id: 'sub_1', invoice_id: 'inv_1' }),
          notice('pay_1', {}, { amount: 79900 })
        )
      ).toEqual([
        'payment | subscription | team | 79900 | INR | razorpay | pay_1 | sub_1 | 2027-01-10 10:00',
      ]);
    });

    it.each([
      [
        'a bare activation of the same subscription',
        [notice('subscription.activated:sub_1:2027-02-10')],
      ],
      [
        'a check of the checkout page',
        [
          notice(
            null,
            { event_type: 'subscription_activated' },
            { razorpay_subscription_id: 'sub_1' }
          ),
        ],
      ],
      [
        'an event id that hides the payment id, with the amount',
        [notice('evt_1'), notice('evt_2', {}, { amount: 79900 })],
      ],
    ])('counts a payment once beside %s', (_, notices) => {
      expect(
        keptAfter(paid('pay_1', { subscription_id: 'sub_1' }), ...notices)
      ).toEqual([
        'payment | subscription | team | 79900 | INR | razorpay | pay_1 | sub_1 | 2027-01-10 10:00',
      ]);
    });

    it('names each plan when a workspace upgrades the next day', () => {
      expect(
        keptAfter(
          paid('pay_1', { subscription_id: 'sub_1', amount: 29900 }),
          notice('pay_1', { to_plan: 'solo_pro' }, { amount: 29900 }),
          paid('pay_2', {
            subscription_id: 'sub_2',
            paid_at: '2027-01-11 10:00+05:30',
          }),
          notice('subscription.activated:sub_2:2027-02-11', {
            created_at: '2027-01-11 10:01+05:30',
          })
        )
      ).toEqual([
        'payment | subscription | solo_pro | 29900 | INR | razorpay | pay_1 | sub_1 | 2027-01-10 10:00',
        'payment | subscription | team | 79900 | INR | razorpay | pay_2 | sub_2 | 2027-01-11 10:00',
      ]);
    });

    it('keeps a top-up once from each gateway, with its pack', () => {
      expect(
        keptAfter(
          paid('pay_1', {
            kind: 'credit_topup',
            order_id: 'order_1',
            amount: 49900,
          }),
          order('order_1', { payment_id: 'pay_1' }),
          purchase('pay_1', 'order_1'),
          paid('pi_1', {
            kind: 'credit_topup',
            gateway: 'stripe',
            order_id: 'cs_1',
            amount: 1900,
            currency: 'USD',
          }),
          purchase('pi_1', 'cs_1', { payment_gateway: 'stripe' })
        )
      ).toEqual([
        'payment | credits | Starter top-up (500 cr) | 1900 | USD | stripe | pi_1 | cs_1 | 2027-01-10 10:00',
        'payment | credits | pack_500 | 49900 | INR | razorpay | pay_1 | order_1 | 2027-01-10 10:00',
      ]);
    });

    it('keeps one whose order never said it was paid', () => {
      expect(
        keptAfter(
          paid('pay_1', { kind: 'credit_topup', order_id: 'order_1' }),
          order('order_1', { status: 'created' })
        )
      ).toEqual([
        'payment | credits | pack_500 | 79900 | INR | razorpay | pay_1 | order_1 | 2027-01-10 10:00',
      ]);
    });

    it('keeps one whose credits were never logged', () => {
      expect(
        keptAfter(
          paid('pay_1', { kind: 'credit_topup', order_id: 'order_1' }),
          order('order_1', { payment_id: 'pay_1' })
        )
      ).toEqual([
        'payment | credits | pack_500 | 79900 | INR | razorpay | pay_1 | order_1 | 2027-01-10 10:00',
      ]);
    });

    it('keeps an add-on once, now with its amount', () => {
      expect(
        keptAfter(
          paid('pay_1', { kind: 'marketplace', order_id: 'order_1' }),
          item('pay_1', 'order_1')
        )
      ).toEqual([
        'payment | marketplace | Welcome flow | 79900 | INR | razorpay | pay_1 | order_1 | 2027-01-10 10:00',
      ]);
    });

    it('leaves what the gateway did not report empty, and dates it by our record', () => {
      expect(
        keptAfter(
          paid('pay_1', {
            amount: null,
            currency: null,
            paid_at: null,
            created_at: '2027-03-31 23:59+05:30',
          })
        )
      ).toEqual([
        'payment | subscription | - | - | - | razorpay | pay_1 | - | 2027-03-31 23:59',
      ]);
      expect(
        sql('postgres', 'SELECT retain_until FROM deleted_workspace_payments;')
      ).toBe('2034-03-31');
    });

    it('never names a plan from another payment', () => {
      expect(
        keptAfter(
          paid('pay_2', { subscription_id: 'sub_2' }),
          notice('pay_1', { to_plan: 'solo_pro' }, { amount: 79900 })
        )
      ).toEqual([
        'payment | subscription | - | 79900 | INR | razorpay | pay_2 | sub_2 | 2027-01-10 10:00',
        'payment | subscription | solo_pro | 79900 | INR | razorpay | pay_1 | - | 2027-01-10 10:01',
      ]);
    });
  });

  describe('a payment made before billing_payments, or missing from it', () => {
    it('is still kept from the older tables', () => {
      expect(
        keptAfter(
          notice('pay_1', {}, { amount: 79900 }),
          order('order_2', { payment_id: 'pay_2' }),
          purchase('pay_2', 'order_2'),
          order('order_3', { payment_id: 'pay_3' }),
          purchase('pi_4', 'cs_4', { payment_gateway: 'stripe' }),
          item('pay_5', 'order_5')
        )
      ).toEqual([
        'payment | credits | Starter top-up (500 cr) | - | - | stripe | pi_4 | cs_4 | 2027-01-10 10:01',
        'payment | credits | pack_500 | 49900 | INR | razorpay | pay_2 | order_2 | 2027-01-10 10:01',
        'payment | credits | pack_500 | 49900 | INR | razorpay | pay_3 | order_3 | 2027-01-10 10:01',
        'payment | marketplace | Welcome flow | - | - | razorpay | pay_5 | order_5 | 2027-01-10 10:01',
        'payment | subscription | team | 79900 | INR | razorpay | pay_1 | - | 2027-01-10 10:01',
      ]);
    });

    it('is kept beside a later payment of the same subscription', () => {
      expect(
        keptAfter(
          notice('subscription.activated:sub_1:2027-01-10', {
            created_at: '2026-12-10 10:00+05:30',
          }),
          paid('pay_2', { subscription_id: 'sub_1' }),
          notice('pay_2', {}, { amount: 79900 })
        )
      ).toEqual([
        'payment | subscription | team | - | - | razorpay | - | sub_1 | 2026-12-10 10:00',
        'payment | subscription | team | 79900 | INR | razorpay | pay_2 | sub_1 | 2027-01-10 10:00',
      ]);
    });

    it('is kept beside another subscription charged the same that day', () => {
      expect(
        keptAfter(
          paid('pay_1', { subscription_id: 'sub_1' }),
          notice('pay_1', {}, { amount: 79900 }),
          notice(
            'evt_2',
            {},
            { amount: 79900, duplicate_subscription: 'sub_2' }
          )
        )
      ).toEqual([
        'payment | subscription | team | 79900 | INR | razorpay | pay_1 | sub_1 | 2027-01-10 10:00',
        'payment | subscription | team | 79900 | INR | razorpay | evt_2 | sub_2 | 2027-01-10 10:01',
      ]);
    });

    it('is kept once when activation and charge were both logged', () => {
      expect(
        keptAfter(
          notice('subscription.activated:sub_1:2027-02-10'),
          notice('pay_1', {}, { amount: 79900 })
        )
      ).toEqual([
        'payment | subscription | team | 79900 | INR | razorpay | pay_1 | - | 2027-01-10 10:01',
      ]);
    });

    it("is kept when the saved record is another workspace's", () => {
      expect(
        keptAfter(
          paid('pay_1', {
            account: 'Beta',
            kind: 'credit_topup',
            order_id: 'order_1',
          }),
          order('order_1', { status: 'created' }),
          purchase('pay_1', 'order_1')
        )
      ).toEqual([
        'payment | credits | pack_500 | 49900 | INR | razorpay | pay_1 | order_1 | 2027-01-10 10:01',
      ]);
    });
  });

  it('keeps a processed refund from either gateway beside its payment', () => {
    expect(
      keptAfter(
        paid('pay_1'),
        refund('rfnd_1', { razorpay_order_id: 'order_1' }),
        refund('re_1', {
          gateway: 'stripe',
          kind: 'credit_topup',
          razorpay_payment_id: 'pi_1',
          razorpay_order_id: 'cs_1',
          amount: 1900,
          currency: 'USD',
        }),
        refund('rfnd_2', { status: 'pending' }),
        refund('rfnd_3', { status: 'failed' }),
        refund('rfnd_4', { kind: 'unmatched' })
      )
    ).toEqual([
      'payment | subscription | - | 79900 | INR | razorpay | pay_1 | - | 2027-01-10 10:00',
      'refund | credits | - | 1900 | USD | stripe | pi_1 | cs_1 | 2027-02-01 09:00',
      'refund | subscription | - | 79900 | INR | razorpay | pay_1 | order_1 | 2027-02-01 09:00',
    ]);
    expect(
      sql(
        'postgres',
        `SELECT string_agg(gateway_refund_ref, ',' ORDER BY gateway_refund_ref)
         FROM deleted_workspace_payments;`
      )
    ).toBe('re_1,rfnd_1');
  });

  it('keeps nothing for a workspace that never paid', () => {
    expect(
      keptAfter(
        notice('sub_1', { event_type: 'subscription_created' }),
        order('order_1', { status: 'created' }),
        purchase('', '', { type: 'admin_grant', payment_gateway: null })
      )
    ).toEqual([]);
  });

  it("leaves the workspace's own rows deleted, and another workspace's alone", () => {
    expect(
      keptAfter(paid('pay_1'), paid('pay_2', { account: 'Beta' }))
    ).toHaveLength(1);
    expect(sql('postgres', 'SELECT payment_id FROM billing_payments;')).toBe(
      'pay_2'
    );
    expect(
      sql(
        'postgres',
        `SELECT account_id = ${key('Acme')} FROM deleted_workspace_payments;`
      )
    ).toBe('t');
  });

  it('keeps nothing when the delete does not go through', () => {
    sql('postgres', paid('pay_1'));
    sql('postgres', `BEGIN; ${DELETE_ACME} ROLLBACK;`);
    expect(sql('postgres', KEPT)).toBe('');
    expect(sql('postgres', 'SELECT count(*) FROM billing_payments;')).toBe('1');
  });

  it('waits for a payment being saved at that moment, and keeps it', async () => {
    const saving = session(
      'postgres',
      `BEGIN; ${paid('pay_1')} SELECT pg_sleep(1); COMMIT;`
    );
    await expect
      .poll(() =>
        sql(
          'postgres',
          `SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep';`
        )
      )
      .toBe('1');
    await Promise.all([saving, session('postgres', DELETE_ACME)]);
    expect(sql('postgres', KEPT)).toContain('| pay_1 |');
  });

  it('refuses a payment reported while the workspace is being deleted', async () => {
    const deleting = session(
      'postgres',
      `BEGIN; ${DELETE_ACME} SELECT pg_sleep(1); COMMIT;`
    );
    await expect
      .poll(() =>
        sql(
          'postgres',
          `SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep';`
        )
      )
      .toBe('1');
    await expect(session('postgres', paid('pay_1'))).rejects.toThrow(
      /violates foreign key constraint/
    );
    await deleting;
    expect(sql('postgres', KEPT)).toBe('');
  });

  it('is out of reach of signed-in people, and read-only to the server', () => {
    keptAfter(paid('pay_1'));
    for (const role of ['anon', 'authenticated']) {
      expect(() =>
        sql(
          'postgres',
          `SET ROLE ${role}; SELECT 1 FROM deleted_workspace_payments;`
        )
      ).toThrow(/permission denied/);
      expect(() =>
        sql(
          'postgres',
          `SET ROLE ${role}; SELECT erase_expired_deleted_workspace_payments();`
        )
      ).toThrow(/permission denied/);
    }
    for (const statement of [
      'UPDATE deleted_workspace_payments SET amount_minor = 1',
      'DELETE FROM deleted_workspace_payments',
      'DELETE FROM deleted_workspace_payment_holds',
      "UPDATE deleted_workspace_payment_holds SET reason = 'x'",
    ]) {
      expect(() =>
        sql('postgres', `SET ROLE service_role; ${statement};`)
      ).toThrow(/permission denied/);
    }
  });

  describe('erasing what has expired', () => {
    const ERASE =
      'SET ROLE service_role; SELECT erase_expired_deleted_workspace_payments();';
    const old = { paid_at: '2018-06-01 10:00+05:30' };
    const hold = (facts: Record<string, Value>) =>
      insert('deleted_workspace_payment_holds', { reason: 'Audit', ...facts });

    it('erases only rows past 31 March, seven years after their financial year', () => {
      keptAfter(
        paid('pay_old', old),
        paid('pay_last_day', { paid_at: '2026-03-31 23:59+05:30' }),
        paid('pay_next_year', { paid_at: '2026-04-01 00:00+05:30' })
      );
      expect(
        sql(
          'postgres',
          `SELECT gateway_payment_ref, retain_until
           FROM deleted_workspace_payments ORDER BY paid_at;`
        )
      ).toBe(
        'pay_old|2026-03-31\npay_last_day|2033-03-31\npay_next_year|2034-03-31'
      );
      expect(sql('postgres', ERASE)).toBe('1');
      expect(
        sql('postgres', 'SELECT count(*) FROM deleted_workspace_payments;')
      ).toBe('2');
    });

    it.each([
      ['everything', {}, '0'],
      ['its workspace', { account_id: 'Acme' }, '0'],
      ['its date', { paid_from: '2018-06-01', paid_to: '2018-06-01' }, '0'],
      ['another workspace', { account_id: 'Beta' }, '1'],
      ['later dates', { paid_from: '2018-06-02' }, '1'],
      ['it until a date that has passed', { keep_until: '2020-01-01' }, '1'],
    ])('with a hold over %s', (_, facts, erased) => {
      keptAfter(paid('pay_old', old));
      sql('postgres', hold(facts));
      expect(sql('postgres', ERASE)).toBe(erased);
    });

    it('waits for a hold being saved, and keeps its rows', async () => {
      keptAfter(paid('pay_old', old));
      const holding = session(
        'postgres',
        `BEGIN; ${hold({})} SELECT pg_sleep(1); COMMIT;`
      );
      await expect
        .poll(() =>
          sql(
            'postgres',
            `SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep';`
          )
        )
        .toBe('1');
      const [, erased] = await Promise.all([
        holding,
        session('postgres', ERASE),
      ]);
      expect(erased).toBe('0');
    });
  });

  it('starts with a hold over everything, which is not put back once ended', () => {
    sql('postgres', readMigration(MIGRATION));
    const holds =
      'SELECT reason, account_id, paid_from, paid_to, keep_until FROM deleted_workspace_payment_holds;';
    expect(sql('postgres', holds)).toBe('Retention period not confirmed||||');
    sql(
      'postgres',
      `SET ROLE service_role;
       UPDATE deleted_workspace_payment_holds SET keep_until = '2020-01-01';`
    );
    sql('postgres', readMigration(MIGRATION));
    expect(sql('postgres', holds)).toBe(
      'Retention period not confirmed||||2020-01-01'
    );
  });
});
