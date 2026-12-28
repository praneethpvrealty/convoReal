import { PLAN_CONFIG, PLAN_ORDER } from './plan-config';
import { formatInrPlain } from '@/lib/format/currency';
import type {
  BillingCycle,
  Plan,
  RefundKind,
  RefundStatus,
  SubscriptionStatus,
} from './types';

export interface PlanBreakdownRow {
  plan: Plan;
  billing_cycle: BillingCycle | null;
  status: SubscriptionStatus;
  accounts: number;
}

export interface MonthlyBillingRow {
  month: string;
  new_accounts: number;
  upgrades: number;
  downgrades: number;
  cancellations: number;
  payments: number;
  subscription_revenue_paise: number;
  topup_revenue_paise: number;
  credits_purchased: number;
  ai_credits_burned: number;
}

export interface RecentSubscriptionEvent {
  id: string;
  account_name: string | null;
  event_type: string;
  from_plan: Plan | null;
  to_plan: Plan | null;
  created_at: string;
}

export interface BillingAnalyticsRaw {
  plans: PlanBreakdownRow[];
  monthly: MonthlyBillingRow[];
  recent_events: RecentSubscriptionEvent[];
}

export interface PaymentRefundRow {
  id: string;
  razorpay_refund_id: string;
  razorpay_payment_id: string;
  kind: RefundKind;
  status: RefundStatus;
  amount: number;
  payment_amount: number | null;
  currency: string;
  refunded_at: string;
  credits_removed: number;
  unused_credits: number;
  account_name: string | null;
  plan: Plan;
}

export interface MonthlyRefundRow {
  month: string;
  refunds_paise: number;
}

export interface PaymentRefundsRaw {
  monthly: MonthlyRefundRow[];
  recent: PaymentRefundRow[];
}

export interface MonthlyBillingPoint {
  month: string;
  newAccounts: number;
  upgrades: number;
  downgrades: number;
  cancellations: number;
  payments: number;
  subscriptionRevenue: number;
  topupRevenue: number;
  refunds: number;
  creditsPurchased: number;
  aiCreditsBurned: number;
}

export interface BillingSummary {
  mrr: number;
  paidAccounts: number;
  totalAccounts: number;
  planCounts: Record<Plan, number>;
  mrrByPlan: Record<Plan, number>;
}

const PAYING_STATUSES: SubscriptionStatus[] = [
  'active',
  'past_due',
  'grace_period',
];

export function monthlyEquivalent(
  plan: Plan,
  cycle: BillingCycle | null
): number {
  const config = PLAN_CONFIG[plan];
  if (cycle === 'annual') return config.annualPrice / 12;
  if (cycle === 'quarterly') return config.quarterlyPrice / 3;
  return config.monthlyPrice;
}

export function computeBillingSummary(
  plans: PlanBreakdownRow[]
): BillingSummary {
  const planCounts = Object.fromEntries(
    PLAN_ORDER.map((p) => [p, 0])
  ) as Record<Plan, number>;
  const mrrByPlanExact = Object.fromEntries(
    PLAN_ORDER.map((p) => [p, 0])
  ) as Record<Plan, number>;
  let totalAccounts = 0;
  let paidAccounts = 0;
  let mrrExact = 0;

  for (const row of plans) {
    totalAccounts += row.accounts;
    planCounts[row.plan] = (planCounts[row.plan] ?? 0) + row.accounts;
    if (row.plan === 'starter' || !PAYING_STATUSES.includes(row.status))
      continue;
    paidAccounts += row.accounts;
    const contribution =
      row.accounts * monthlyEquivalent(row.plan, row.billing_cycle);
    mrrByPlanExact[row.plan] += contribution;
    mrrExact += contribution;
  }

  const mrrByPlan = Object.fromEntries(
    PLAN_ORDER.map((p) => [p, Math.round(mrrByPlanExact[p])])
  ) as Record<Plan, number>;

  return {
    mrr: Math.round(mrrExact),
    paidAccounts,
    totalAccounts,
    planCounts,
    mrrByPlan,
  };
}

export function toMonthlyPoints(
  monthly: MonthlyBillingRow[],
  refunds: MonthlyRefundRow[] = []
): MonthlyBillingPoint[] {
  const refundedPaise = new Map(refunds.map((r) => [r.month, r.refunds_paise]));
  return monthly.map((row) => ({
    month: row.month,
    newAccounts: row.new_accounts,
    upgrades: row.upgrades,
    downgrades: row.downgrades,
    cancellations: row.cancellations,
    payments: row.payments,
    subscriptionRevenue: Math.round(row.subscription_revenue_paise) / 100,
    topupRevenue: Math.round(row.topup_revenue_paise) / 100,
    refunds: Math.round(refundedPaise.get(row.month) ?? 0) / 100,
    creditsPurchased: row.credits_purchased,
    aiCreditsBurned: row.ai_credits_burned,
  }));
}

/** `amount` is in the currency's smallest unit, as Razorpay sends it. */
export function refundAmount(amount: number, currency: string): string {
  return currency === 'INR'
    ? formatInrPlain(amount / 100, 2)
    : `${currency} ${(amount / 100).toLocaleString('en-IN')}`;
}
