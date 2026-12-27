import { describe, expect, it } from 'vitest';
import { budgetToRupees } from '../contacts/budget-amount';
import { canReportToOwner, quoteInput } from './report-rules';

describe('owner report rules', () => {
  it('[OLR-003] reopening and saving a quote keeps every rupee', () => {
    for (const amount of [14_250_678, 12_345_678, 14_200_000, 4_512_345, 95]) {
      const input = quoteInput(amount);
      expect(budgetToRupees(input.amount, input.unit)).toBe(amount);
    }
    expect(quoteInput(14_200_000)).toEqual({ amount: '1.42', unit: 'crore' });
    expect(quoteInput(null).amount).toBe('');
  });

  it('[OLR-004] needs an owner with a phone who may be contacted', () => {
    const owner = { phone: '+614', do_not_contact: false };
    expect(canReportToOwner('owner', owner)).toBe(true);
    expect(canReportToOwner('agent', owner)).toBe(false);
    expect(canReportToOwner('owner', { phone: null })).toBe(false);
    expect(canReportToOwner('owner', null)).toBe(false);
    expect(canReportToOwner('owner', { ...owner, do_not_contact: true })).toBe(
      false
    );
  });
});
