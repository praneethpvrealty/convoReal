import { describe, expect, it } from 'vitest';
import {
  monthlyResetAfterGrant,
  refillWithinPaidTerm,
  type PaidTerm,
} from './monthly-reset';

const annual: PaidTerm = {
  plan: 'solo_pro',
  billing_cycle: 'annual',
  current_period_start: '2026-01-31T06:00:00.000Z',
  current_period_end: '2027-01-31T06:00:00.000Z',
};
const at = (iso: string) => new Date(iso);

describe('[CRD-007] monthlyResetAfterGrant', () => {
  it('refills a year paid upfront after a month, not after the year', () => {
    expect(
      monthlyResetAfterGrant(
        '2027-01-10T00:00:00.000Z',
        at('2026-01-10T00:00:00.000Z')
      )
    ).toBe('2026-02-10T00:00:00.000Z');
  });

  it('never runs past the end of the paid period', () => {
    expect(
      monthlyResetAfterGrant(
        '2026-01-20T00:00:00.000Z',
        at('2026-01-10T00:00:00.000Z')
      )
    ).toBe('2026-01-20T00:00:00.000Z');
  });
});

describe('[CRD-007] refillWithinPaidTerm', () => {
  it('gives a year exactly twelve months of credits, counting the purchase', () => {
    let resetAt = monthlyResetAfterGrant(
      annual.current_period_end!,
      at(annual.current_period_start!)
    );
    let grants = 1;
    for (;;) {
      const refill = refillWithinPaidTerm(annual, at(resetAt));
      if (!refill) break;
      expect(refill.amount).toBe(500);
      grants++;
      resetAt = refill.resetAt;
    }
    expect(grants).toBe(12);
    expect(resetAt).toBe(annual.current_period_end);
  });

  it('gives a quarter three', () => {
    const quarterly = {
      ...annual,
      plan: 'agency',
      billing_cycle: 'quarterly',
      current_period_end: '2026-04-30T06:00:00.000Z',
    };
    const second = refillWithinPaidTerm(
      quarterly,
      at('2026-02-28T06:00:00.000Z')
    );
    expect(second).toEqual({
      amount: 8000,
      resetAt: '2026-03-31T06:00:00.000Z',
    });
    const third = refillWithinPaidTerm(quarterly, at(second!.resetAt));
    expect(third!.resetAt).toBe('2026-04-30T06:00:00.000Z');
    expect(refillWithinPaidTerm(quarterly, at(third!.resetAt))).toBeNull();
  });

  it('gives one refill, not one per month missed, to a wallet left unread', () => {
    expect(
      refillWithinPaidTerm(annual, at('2026-07-15T00:00:00.000Z'))
    ).toEqual({ amount: 500, resetAt: '2026-07-31T06:00:00.000Z' });
  });

  it.each([
    [
      'a monthly plan, which its renewal charge refills',
      { billing_cycle: 'monthly' },
    ],
    ['a plan set by hand with no billing cycle', { billing_cycle: null }],
    ['a term with no end recorded', { current_period_end: null }],
    [
      'a term that has run out',
      { current_period_end: '2026-06-01T00:00:00.000Z' },
    ],
    ['a plan with no subscription credits', { plan: 'starter' }],
  ])('leaves alone %s', (_name, change) => {
    expect(
      refillWithinPaidTerm(
        { ...annual, ...change },
        at('2026-07-15T00:00:00.000Z')
      )
    ).toBeNull();
  });
});
