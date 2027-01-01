import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION = '20261228121500_payment_refunds.sql';
const STRIPE_REFUNDS = [
  '20261230182500_billing_payments.sql',
  '20261230182600_refunded_credits_gateway.sql',
];

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA auth TO service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE subscriptions (
  account_id uuid PRIMARY KEY, plan text, current_period_end timestamptz
);
CREATE TABLE subscription_events (
  account_id uuid, event_type text, to_plan text, razorpay_event_id text,
  metadata jsonb, created_at timestamptz
);
CREATE TABLE razorpay_orders (
  account_id uuid, order_id text UNIQUE, amount int, status text
);
CREATE TABLE credit_wallets (
  account_id uuid PRIMARY KEY,
  monthly_credits int NOT NULL DEFAULT 0 CHECK (monthly_credits >= 0),
  bonus_credits int NOT NULL DEFAULT 0 CHECK (bonus_credits >= 0),
  referral_credits int NOT NULL DEFAULT 0 CHECK (referral_credits >= 0),
  purchased_credits int NOT NULL DEFAULT 0 CHECK (purchased_credits >= 0),
  promo_credits int NOT NULL DEFAULT 0 CHECK (promo_credits >= 0),
  total_credits int NOT NULL DEFAULT 0 CHECK (total_credits =
    monthly_credits + bonus_credits + referral_credits + purchased_credits + promo_credits),
  monthly_reset_at timestamptz, updated_at timestamptz
);
CREATE TABLE credit_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid, type text,
  bucket text, amount int, balance_after int, description text,
  payment_gateway text, gateway_payment_id text, gateway_order_id text,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated;
${latestFunction('update_updated_at_column')}
${latestFunction('grant_subscription_credits_tx')}
`;

type Buckets = Partial<
  Record<'monthly' | 'bonus' | 'referral' | 'purchased' | 'promo', number>
>;

const DAY = 24 * 60;
const minutesAgo = (minutes: number) => `NOW() - INTERVAL '${minutes} minutes'`;

function wallet(account: string, buckets: Buckets) {
  const { monthly = 0, bonus = 0, referral = 0, purchased = 0 } = buckets;
  const promo = buckets.promo ?? 0;
  return `
INSERT INTO accounts VALUES (${key(account)}, ${quote(account)});
INSERT INTO credit_wallets VALUES (${key(account)}, ${monthly}, ${bonus},
  ${referral}, ${purchased}, ${promo},
  ${monthly + bonus + referral + purchased + promo});`;
}

/** What a grant made `granted` minutes ago leaves behind, on a term that
 *  ends `endsIn` minutes from now. */
const term = (account: string, endsIn: number, granted = 3 * DAY) => `
INSERT INTO subscriptions VALUES (${key(account)}, 'team', ${minutesAgo(-endsIn)});
UPDATE credit_wallets w SET monthly_reset_at = LEAST(s.current_period_end,
  ${minutesAgo(granted)} + INTERVAL '1 month')
FROM subscriptions s
WHERE s.account_id = w.account_id AND w.account_id = ${key(account)};`;

/** The free refill src/lib/credits/wallet.ts makes on Starter. */
const starterRefill = (account: string) =>
  `SELECT grant_subscription_credits_tx(${key(account)}, 100, 0,
     NOW() + INTERVAL '1 month');`;

const event = (
  account: string,
  type: string,
  ago: number,
  { id = '', toPlan = 'team', metadata = {} } = {}
) => `
INSERT INTO subscription_events VALUES (${key(account)}, ${quote(type)},
  ${quote(toPlan)}, ${quote(id || null)}, ${quote(JSON.stringify(metadata))},
  ${minutesAgo(ago)});`;

const ledger = (
  account: string,
  type: string,
  bucket: string,
  amount: number,
  ago: number,
  paymentId: string | null = null
) => `
INSERT INTO credit_transactions
  (account_id, type, bucket, amount, gateway_payment_id, created_at)
VALUES (${key(account)}, ${quote(type)}, ${quote(bucket)}, ${amount},
  ${quote(paymentId)}, ${minutesAgo(ago)});`;

function refund(
  account: string | null,
  paymentId: string,
  kind: string,
  {
    status = 'processed',
    amount = 100_00,
    orderId = null as string | null,
    at = 'NOW()',
  } = {}
) {
  return `
INSERT INTO payment_refunds (id, account_id, razorpay_refund_id,
  razorpay_payment_id, razorpay_order_id, kind, status, status_at, amount,
  refunded_at)
VALUES (${key(paymentId)}, ${key(account)}, ${quote(`rfnd_${paymentId}`)},
  ${quote(paymentId)}, ${quote(orderId)}, ${quote(kind)}, ${quote(status)},
  ${at}, ${amount}, ${at});`;
}

describe.skipIf(!canRunPostgres)('[BIL-009] payment refunds, in SQL', () => {
  const { start, stop, sql } = scratchPostgres('payment-refunds');
  const admin = 'an admin';
  let databases = 0;

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    sql('postgres', readMigration(MIGRATION));
    for (const file of STRIPE_REFUNDS) sql('postgres', readMigration(file));
    sql('postgres', `INSERT INTO auth.users VALUES (${key(admin)});`);
    sql('postgres', 'CREATE DATABASE clean TEMPLATE postgres;');
  }, 60_000);

  afterAll(stop);

  function fresh(setup: string) {
    const database = `test_${(databases += 1)}`;
    sql('postgres', `CREATE DATABASE ${database} TEMPLATE clean;`);
    sql(database, setup);
    const asService = (query: string) =>
      sql(database, `SET ROLE service_role; ${query}`);
    return {
      run: (query: string) => sql(database, query),
      asService,
      unused: (paymentId: string) =>
        JSON.parse(
          asService(
            `SELECT COALESCE(json_object_agg(bucket, credits), '{}')
             FROM refund_unused_credits(${key(paymentId)});`
          )
        ) as Buckets,
      takeBack: (paymentId: string) =>
        asService(
          `SELECT remove_refunded_credits(${key(paymentId)}, ${key(admin)});`
        ),
      wallet: (account: string) =>
        JSON.parse(
          asService(
            `SELECT json_build_object('monthly', monthly_credits,
               'bonus', bonus_credits, 'referral', referral_credits,
               'purchased', purchased_credits, 'promo', promo_credits,
               'total', total_credits)
             FROM credit_wallets WHERE account_id = ${key(account)};`
          )
        ) as Record<string, number>,
    };
  }

  describe('a top-up', () => {
    it('gives back what is left of it, once, and says so in the ledger', () => {
      const db = fresh(
        wallet('Acme', { monthly: 50, promo: 5, purchased: 400 }) +
          ledger('Acme', 'purchase', 'purchased', 1000, 3 * DAY, 'pay_a') +
          refund('Acme', 'pay_a', 'credit_topup')
      );
      expect(db.unused('pay_a')).toEqual({ purchased: 400 });
      expect(db.takeBack('pay_a')).toBe('400');
      expect(db.wallet('Acme')).toEqual({
        monthly: 50,
        bonus: 0,
        referral: 0,
        purchased: 0,
        promo: 5,
        total: 55,
      });
      expect(
        db.run(
          `SELECT type, bucket, amount, balance_after, payment_gateway,
             gateway_payment_id, gateway_order_id IS NULL, description
           FROM credit_transactions WHERE amount < 0;`
        )
      ).toBe(
        'refund|purchased|-400|55|razorpay|pay_a|t|Unused credits taken back after a payment refund'
      );
      expect(
        db.run(
          `SELECT credits_removed, credits_removed_at IS NOT NULL,
             credits_removed_by = ${key(admin)} FROM payment_refunds;`
        )
      ).toBe('400|t|t');
      expect(db.takeBack('pay_a')).toBe('0');
      expect(db.wallet('Acme').total).toBe(55);
    });

    it('names Stripe on the credits taken back after its refund', () => {
      const db = fresh(
        wallet('Acme', { purchased: 400 }) +
          ledger('Acme', 'purchase', 'purchased', 1000, 3 * DAY, 'pi_a') +
          refund('Acme', 'pi_a', 'credit_topup') +
          `UPDATE payment_refunds SET gateway = 'stripe', currency = 'USD';`
      );
      expect(db.unused('pi_a')).toEqual({ purchased: 400 });
      expect(db.takeBack('pi_a')).toBe('400');
      expect(
        db.run(
          `SELECT payment_gateway, gateway_payment_id, amount
           FROM credit_transactions WHERE amount < 0;`
        )
      ).toBe('stripe|pi_a|-400');
      const { monthly, recent } = JSON.parse(
        db.asService('SELECT admin_payment_refunds(12);')
      );
      expect(monthly).toEqual([]);
      expect(recent).toHaveLength(1);
    });

    it('never takes credits a later top-up bought', () => {
      const db = fresh(
        wallet('Acme', { purchased: 1200 }) +
          ledger('Acme', 'purchase', 'purchased', 1000, 9 * DAY, 'pay_a') +
          ledger('Acme', 'purchase', 'purchased', 1000, 2 * DAY, 'pay_b') +
          refund('Acme', 'pay_a', 'credit_topup') +
          refund('Acme', 'pay_b', 'credit_topup')
      );
      expect(db.unused('pay_a')).toEqual({ purchased: 200 });
      expect(db.unused('pay_b')).toEqual({ purchased: 1000 });
      expect(db.takeBack('pay_a')).toBe('200');
      expect(db.unused('pay_a')).toEqual({});
      expect(db.unused('pay_b')).toEqual({ purchased: 1000 });
      expect(db.takeBack('pay_b')).toBe('1000');
      expect(db.wallet('Acme').total).toBe(0);
    });

    it('takes the later one back without touching the earlier one', () => {
      const db = fresh(
        wallet('Acme', { purchased: 1200 }) +
          ledger('Acme', 'purchase', 'purchased', 1000, 9 * DAY, 'pay_a') +
          ledger('Acme', 'purchase', 'purchased', 1000, 2 * DAY, 'pay_b') +
          refund('Acme', 'pay_a', 'credit_topup') +
          refund('Acme', 'pay_b', 'credit_topup')
      );
      expect(db.takeBack('pay_b')).toBe('1000');
      expect(db.unused('pay_b')).toEqual({});
      expect(db.unused('pay_a')).toEqual({ purchased: 200 });
    });

    it('takes nothing from a top-up bought after the credits were taken back', () => {
      const db = fresh(
        wallet('Acme', { purchased: 400 }) +
          ledger('Acme', 'purchase', 'purchased', 1000, 9 * DAY, 'pay_a') +
          refund('Acme', 'pay_a', 'credit_topup')
      );
      expect(db.takeBack('pay_a')).toBe('400');
      db.run(
        ledger('Acme', 'purchase', 'purchased', 1000, -1, 'pay_b') +
          `UPDATE credit_wallets SET purchased_credits = 1000,
             total_credits = total_credits + 1000;`
      );
      expect(db.unused('pay_a')).toEqual({});
      expect(db.takeBack('pay_a')).toBe('0');
    });

    it.each(['pending', 'failed'])(
      'offers nothing while the refund is %s',
      (status) => {
        const db = fresh(
          wallet('Acme', { purchased: 400 }) +
            ledger('Acme', 'purchase', 'purchased', 1000, DAY, 'pay_a') +
            refund('Acme', 'pay_a', 'credit_topup', { status })
        );
        expect(db.unused('pay_a')).toEqual({});
        expect(db.takeBack('pay_a')).toBe('0');
        expect(db.wallet('Acme').total).toBe(400);
      }
    );
  });

  describe('a plan payment', () => {
    const paid = (metadata = {}) =>
      event('Acme', 'payment_succeeded', 3 * DAY, { id: 'pay_p', metadata });

    it('gives back the monthly credits and the bonus of that term only', () => {
      const db = fresh(
        wallet('Acme', { monthly: 1500, bonus: 700, purchased: 90 }) +
          term('Acme', 87 * DAY) +
          ledger('Acme', 'commitment_bonus', 'bonus', 600, 100 * DAY) +
          ledger('Acme', 'commitment_bonus', 'bonus', 500, 3 * DAY + 1) +
          ledger('Acme', 'admin_grant', 'bonus', 100, DAY) +
          paid() +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({ monthly: 1500, bonus: 500 });
      expect(db.takeBack('pay_p')).toBe('2000');
      expect(db.wallet('Acme')).toMatchObject({
        monthly: 0,
        bonus: 200,
        purchased: 90,
        total: 290,
      });
      expect(db.unused('pay_p')).toEqual({});
    });

    it('leaves what an admin granted afterwards', () => {
      const db = fresh(
        wallet('Acme', { bonus: 300 }) +
          ledger('Acme', 'commitment_bonus', 'bonus', 500, 3 * DAY) +
          ledger('Acme', 'admin_grant', 'bonus', 250, DAY) +
          paid() +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({ bonus: 50 });
    });

    it.each([
      [
        'a later payment granted its own',
        event('Acme', 'payment_succeeded', DAY, { id: 'pay_q' }),
      ],
      [
        'an admin upgrade granted its own',
        event('Acme', 'admin_override', DAY, {
          metadata: { direction: 'upgrade' },
        }),
      ],
      [
        "the workspace's own upgrade granted its own",
        event('Acme', 'upgraded', DAY, { toPlan: 'agency' }),
      ],
    ])('offers nothing once %s', (_, later) => {
      const db = fresh(
        wallet('Acme', { monthly: 1500, bonus: 50 }) +
          ledger('Acme', 'commitment_bonus', 'bonus', 50, 3 * DAY) +
          term('Acme', 27 * DAY) +
          paid() +
          later +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({});
    });

    it('offers nothing for a duplicate payment, which granted none', () => {
      const db = fresh(
        wallet('Acme', { monthly: 1500 }) +
          term('Acme', 25 * DAY, 5 * DAY) +
          event('Acme', 'payment_succeeded', 5 * DAY, { id: 'pay_o' }) +
          paid({ duplicate_subscription: 'sub_2' }) +
          refund('Acme', 'pay_p', 'subscription') +
          refund('Acme', 'pay_o', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({});
      expect(db.unused('pay_o')).toEqual({ monthly: 1500 });
    });

    it("offers what an upgrade's own charge bought, recorded just before it", () => {
      const db = fresh(
        wallet('Acme', { monthly: 1500 }) +
          term('Acme', 27 * DAY) +
          paid() +
          event('Acme', 'upgraded', 3 * DAY - 1, { toPlan: 'agency' }) +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({ monthly: 1500 });
    });

    const toStarter = (type: string, metadata = {}) =>
      event('Acme', type, DAY, { toPlan: 'starter', metadata });
    const byAdmin = toStarter('admin_override', { direction: 'downgrade' });

    it.each([
      ['a renewal failed', -2 * DAY, 33 * DAY, toStarter('payment_failed')],
      ['a cancelled plan ran out, with no event', -2 * DAY, 33 * DAY, ''],
      ['an admin moved it there', 27 * DAY, 3 * DAY, byAdmin],
      ['an admin did so within a long term', 300 * DAY, 3 * DAY, byAdmin],
    ])(
      "offers them until Starter's free refill, when %s",
      (_, endsIn, granted, moved) => {
        for (const monthly of [1500, 100]) {
          const db = fresh(
            wallet('Acme', { monthly }) +
              term('Acme', endsIn, granted) +
              event('Acme', 'payment_succeeded', granted, { id: 'pay_p' }) +
              moved +
              refund('Acme', 'pay_p', 'subscription')
          );
          expect(db.unused('pay_p')).toEqual({ monthly });
          db.asService(starterRefill('Acme'));
          expect(db.wallet('Acme').monthly).toBe(100);
          expect(db.unused('pay_p')).toEqual({});
          expect(db.takeBack('pay_p')).toBe('0');
        }
      }
    );

    it('is not held back by a move to Starter before the payment', () => {
      const db = fresh(
        wallet('Acme', { monthly: 1500 }) +
          term('Acme', 87 * DAY) +
          event('Acme', 'admin_override', 40 * DAY, { toPlan: 'starter' }) +
          paid() +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({ monthly: 1500 });
    });

    it('still offers a refill made within the paid term, cancelled or not', () => {
      const db = fresh(
        wallet('Acme', { monthly: 1500 }) +
          term('Acme', 300 * DAY, 5) +
          event('Acme', 'payment_succeeded', 33 * DAY, { id: 'pay_p' }) +
          toStarter('canceled') +
          refund('Acme', 'pay_p', 'subscription')
      );
      expect(db.unused('pay_p')).toEqual({ monthly: 1500 });
    });
  });

  it('offers nothing for an add-on or a payment no workspace here made', () => {
    const db = fresh(
      wallet('Acme', { monthly: 10, purchased: 10 }) +
        refund('Acme', 'pay_m', 'marketplace') +
        refund(null, 'pay_x', 'unmatched')
    );
    expect(db.unused('pay_m')).toEqual({});
    expect(db.takeBack('pay_x')).toBe('0');
    expect(db.takeBack('pay_unknown')).toBe('');
    expect(db.wallet('Acme').total).toBe(20);
  });

  it('adds up processed refunds of counted revenue by month', () => {
    const lastMonth = "date_trunc('month', NOW()) - INTERVAL '1 day'";
    const db = fresh(
      wallet('Acme', { purchased: 30 }) +
        `INSERT INTO subscriptions VALUES (${key('Acme')}, 'team', NOW());
         INSERT INTO razorpay_orders VALUES
           (${key('Acme')}, 'order_paid', 1, 'paid'),
           (${key('Acme')}, 'order_open', 1, 'created');` +
        ledger('Acme', 'purchase', 'purchased', 100, 1, 'pay_4') +
        refund('Acme', 'pay_1', 'subscription', { amount: 1000 }) +
        refund('Acme', 'pay_2', 'subscription', {
          amount: 200,
          at: lastMonth,
        }) +
        refund('Acme', 'pay_3', 'subscription', { status: 'failed' }) +
        refund('Acme', 'pay_4', 'credit_topup', {
          amount: 30,
          orderId: 'order_paid',
        }) +
        refund('Acme', 'pay_5', 'credit_topup', { orderId: 'order_open' }) +
        refund('Acme', 'pay_6', 'marketplace') +
        refund(null, 'pay_7', 'unmatched') +
        refund('Acme', 'pay_8', 'subscription', {
          at: "NOW() - INTERVAL '3 years'",
        })
    );
    const { monthly, recent } = JSON.parse(
      db.asService('SELECT admin_payment_refunds(12);')
    );
    expect(
      monthly
        .map((row: { refunds_paise: number }) => row.refunds_paise)
        .sort((a: number, b: number) => a - b)
    ).toEqual([200, 1030]);
    expect(recent).toHaveLength(8);
    expect(recent.at(-1).razorpay_payment_id).toBe('pay_8');
    const byPayment = Object.fromEntries(
      recent.map((row: { razorpay_payment_id: string }) => [
        row.razorpay_payment_id,
        row,
      ])
    );
    expect(byPayment.pay_4).toMatchObject({
      account_name: 'Acme',
      plan: 'team',
      unused_credits: 30,
      credits_removed: 0,
    });
    expect(byPayment.pay_7).toMatchObject({
      account_name: null,
      unused_credits: 0,
    });
  });

  it('is empty, not null, before the first refund', () => {
    expect(
      JSON.parse(fresh('').asService('SELECT admin_payment_refunds();'))
    ).toEqual({ monthly: [], recent: [] });
  });

  it('is out of reach of signed-in people and visitors', () => {
    const db = fresh(refund(null, 'pay_x', 'unmatched'));
    for (const role of ['anon', 'authenticated']) {
      expect(
        db.run(
          `SELECT proname FROM pg_proc
           WHERE proname ~ '^(refund_unused_credits|remove_refunded_credits|admin_payment_refunds)$'
             AND has_function_privilege('${role}', oid, 'EXECUTE');`
        )
      ).toBe('');
      for (const query of [
        'SELECT 1 FROM payment_refunds',
        `SELECT * FROM refund_unused_credits(${key('pay_x')})`,
        `SELECT remove_refunded_credits(${key('pay_x')}, NULL)`,
        'SELECT admin_payment_refunds()',
      ]) {
        expect(() => db.run(`SET ROLE ${role}; ${query};`)).toThrow(
          /permission denied/
        );
      }
    }
  });

  it('goes with its workspace, outlives the admin, and can be applied twice', () => {
    const db = fresh(
      wallet('Acme', { purchased: 40 }) +
        ledger('Acme', 'purchase', 'purchased', 40, DAY, 'pay_a') +
        refund('Acme', 'pay_a', 'credit_topup') +
        refund(null, 'pay_x', 'unmatched')
    );
    db.takeBack('pay_a');
    db.run(readMigration(MIGRATION));
    db.run('DELETE FROM auth.users;');
    expect(
      db.run(
        `SELECT credits_removed, credits_removed_by IS NULL
         FROM payment_refunds WHERE razorpay_payment_id = 'pay_a';`
      )
    ).toBe('40|t');
    db.run('DELETE FROM accounts;');
    expect(db.run('SELECT razorpay_payment_id FROM payment_refunds;')).toBe(
      'pay_x'
    );
  });
});
