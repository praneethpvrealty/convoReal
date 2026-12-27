import {
  budgetToRupees,
  rupeesToBudgetAmount,
  type BudgetUnit,
} from '../contacts/budget-amount';
import {
  isDoNotContact,
  type DoNotContactFields,
} from '../contacts/do-not-contact';

export function canReportToOwner(
  listingSource: string | null | undefined,
  owner: (DoNotContactFields & { phone?: string | null }) | null | undefined
): boolean {
  return (
    listingSource !== 'agent' && Boolean(owner?.phone) && !isDoNotContact(owner)
  );
}

export function quoteInput(amount: number | null): {
  amount: string;
  unit: BudgetUnit;
} {
  const scaled = rupeesToBudgetAmount(amount);
  if (amount === null || budgetToRupees(scaled.amount, scaled.unit) === amount)
    return scaled;
  return { amount: String(amount), unit: 'rupee' };
}
