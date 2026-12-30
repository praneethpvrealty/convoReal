import { brokerageShare } from '../pipelines/brokerage';
import type { InvoiceBasis, InvoiceLineItem } from './types';

export const INVOICE_DISCOUNT_LABEL = 'Agreed discount';
export const INVOICE_DISCOUNT_TOO_BIG =
  'The discount has to be smaller than the brokerage.';

type PricedLine = Pick<InvoiceLineItem, 'taxable_value' | 'discount'>;

const paise = (value: number) => Math.round(value * 100) / 100;

export function chargedLines<T extends PricedLine>(lines: readonly T[]): T[] {
  return lines.filter((line) => !line.discount);
}

export function invoiceGross(lines: readonly PricedLine[]): number {
  return paise(
    chargedLines(lines).reduce(
      (sum, line) => sum + (Number(line.taxable_value) || 0),
      0
    )
  );
}

export function invoiceDiscount(
  lines: readonly PricedLine[] | null | undefined
): number {
  return paise(
    (lines ?? [])
      .filter((line) => line.discount)
      .reduce((sum, line) => sum + Math.abs(Number(line.taxable_value) || 0), 0)
  );
}

export function withInvoiceDiscount(
  lines: readonly InvoiceLineItem[],
  discount: number
): InvoiceLineItem[] {
  const charged = chargedLines(lines);
  const amount = paise(Math.min(Math.max(discount, 0), invoiceGross(charged)));
  if (!(amount > 0)) return charged;
  return [
    ...charged,
    {
      sl_no: charged.length + 1,
      sac: '',
      particulars: [INVOICE_DISCOUNT_LABEL],
      taxable_value: -amount,
      discount: true,
    },
  ];
}

export function basisAmount(basis: InvoiceBasis, sharePercent: number): number {
  return brokerageShare(
    { dealValue: basis.deal_value, type: basis.type, value: basis.brokerage },
    sharePercent
  );
}

export function printedBasis(
  line: Pick<InvoiceLineItem, 'taxable_value' | 'basis'> | undefined,
  sharePercent: number
): InvoiceBasis | null {
  const basis = line?.basis;
  if (!basis || basis.type !== 'percentage' || !(basis.deal_value > 0)) {
    return null;
  }
  return basisAmount(basis, sharePercent) === Number(line.taxable_value)
    ? basis
    : null;
}
