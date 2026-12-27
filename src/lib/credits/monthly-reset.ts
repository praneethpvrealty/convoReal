import { addDays, addMonths } from 'date-fns';
import { MONTHLY_GRANT, type SubscriptionPlanForCredits } from './types';

export interface PaidTerm {
  plan: string;
  billing_cycle: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
}

/** When a grant made now is due to refill: a month on, or at the end of
 *  the paid period when that comes first. */
export function monthlyResetAfterGrant(
  periodEnd: string,
  now = new Date()
): string {
  const end = new Date(periodEnd);
  const month = addMonths(now, 1);
  return (end < month ? end : month).toISOString();
}

/** Grants were once dated to the end of the paid term. Every date set now is
 *  within a month, so one further away is left from then. */
export function isDatedToTermEnd(resetAt: string, now = new Date()): boolean {
  return new Date(resetAt) > addDays(now, 32);
}

/** The refill due inside a quarterly or annual term that is already paid
 *  for. Null for a monthly plan, whose renewal charge is its refill, and
 *  once the term has run out. With `overdue` false the wallet's own date has
 *  not come, so the grant that opened the term still covers its first month. */
export function refillWithinPaidTerm(
  term: PaidTerm | null,
  now = new Date(),
  overdue = true
): { amount: number; resetAt: string } | null {
  if (!term?.current_period_start || !term.current_period_end) return null;
  if (term.billing_cycle !== 'quarterly' && term.billing_cycle !== 'annual') {
    return null;
  }
  const amount = MONTHLY_GRANT[term.plan as SubscriptionPlanForCredits];
  const start = new Date(term.current_period_start);
  const end = new Date(term.current_period_end);
  if (!amount || now < start || now >= end) return null;

  let months = 1;
  while (addMonths(start, months) <= now) months++;
  if (!overdue && months === 1) return null;
  const next = addMonths(start, months);
  return { amount, resetAt: (end < next ? end : next).toISOString() };
}
