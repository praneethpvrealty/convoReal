export const DEAL_HAS_INVOICE = 'DEAL_HAS_INVOICE';

export const PIPELINE_HAS_INVOICE_MESSAGE =
  "A deal in this pipeline has an invoice on record, so the pipeline can't be deleted: the invoice can only be opened from its deal.";

/** Why a deal stays: its page is the only place the app lists its
 *  invoices, and the database refuses the delete for the same reason. */
export function dealHasInvoiceMessage(numbers: (string | null)[]): string {
  const named = numbers.filter(Boolean).join(', ');
  return `This deal has an invoice on record${named ? ` (${named})` : ''}, so it can't be deleted: the invoice can only be opened from the deal's page. If the deal fell through, mark it lost instead.`;
}

/** The same, for a Journey removal whose deals outlive their branch.
 *  Null when no invoice was involved. */
export function keptDealsMessage(
  kept: number,
  otherFailures: number
): string | null {
  if (kept === 0) return null;
  const reason =
    kept === 1
      ? "One deal was kept because it has an invoice on record, which can only be opened from the deal's page. If the deal fell through, mark it lost instead."
      : `${kept} deals were kept because they have invoices on record, which can only be opened from each deal's page. If a deal fell through, mark it lost instead.`;
  if (otherFailures === 0) return reason;
  return `${reason} ${otherFailures} more could not be deleted. Open ${otherFailures === 1 ? 'that deal' : 'those deals'} to try again.`;
}
