import type { BillingInvoice } from '@/lib/invoices/billing-invoice';
import { formatInvoiceDate } from '@/lib/invoices/financial-year';
import { stateNameForCode } from '@/lib/invoices/gst';
import { wrapText } from '@/lib/invoices/pdf-fonts';
import { formatIndianDigits } from '@/lib/invoices/pdf-text';
import {
  A4_HEIGHT,
  A4_WIDTH,
  buildPdf,
  PdfPage,
  type PdfColor,
  type TextOptions,
} from '@/lib/invoices/pdf-writer';
import { amountInWordsIndian } from '@/lib/invoices/words';

const LEFT = 42;
const RIGHT = A4_WIDTH - LEFT;
const WIDTH = RIGHT - LEFT;
const DETAILS = LEFT + WIDTH * 0.58;
const TOTALS = LEFT + WIDTH * 0.52;
const INK: PdfColor = [0.12, 0.16, 0.22];
const MUTED: PdfColor = [0.39, 0.45, 0.53];
const RULE: PdfColor = [0.8, 0.84, 0.89];

const stateOf = (code: string) => `${stateNameForCode(code)} (${code})`;

const percent = (value: number) => String(Math.round(value * 1000) / 1000);

export function renderBillingInvoicePdf(invoice: BillingInvoice): Uint8Array {
  const page = new PdfPage();
  let y = A4_HEIGHT - 60;
  const write = (value: string, x: number, style: TextOptions = {}) =>
    page.text(value, x, y, { size: 9.5, color: INK, ...style });
  const label = (value: string, x: number) =>
    write(value, x, { font: 'bold', size: 8, color: MUTED });
  const money = (minor: number) => formatIndianDigits(minor / 100);
  const rule = () => {
    page.line(LEFT, y, RIGHT, y, 0.8, RULE);
  };
  const block = (lines: string[], x: number, width: number) => {
    lines.forEach((line, index) => {
      for (const part of wrapText(
        line,
        index ? 'regular' : 'bold',
        index ? 9.5 : 11,
        width
      )) {
        y -= 14;
        write(part, x, index ? {} : { font: 'bold', size: 11 });
      }
    });
  };

  write('TAX INVOICE', LEFT, { font: 'bold', size: 17 });
  y -= 18;
  rule();
  y -= 18;

  const top = y;
  label('FROM', LEFT);
  block(
    [
      invoice.seller_name,
      ...invoice.seller_address_lines,
      `State: ${stateOf(invoice.seller_gstin.slice(0, 2))}`,
      `GSTIN: ${invoice.seller_gstin}`,
    ],
    LEFT,
    DETAILS - LEFT - 20
  );
  const afterSeller = y;
  y = top;
  for (const [name, value] of [
    ['INVOICE NUMBER', invoice.invoice_number],
    ['INVOICE DATE', formatInvoiceDate(invoice.invoice_date)],
    ['PLACE OF SUPPLY', stateOf(invoice.place_of_supply_code)],
    ['REVERSE CHARGE', 'No'],
  ]) {
    label(name, DETAILS);
    block(['', value], DETAILS, RIGHT - DETAILS);
    y -= 17;
  }
  y = Math.min(y, afterSeller - 14);
  rule();
  y -= 18;

  label('BILLED TO', LEFT);
  block(
    [
      invoice.customer_name,
      ...invoice.customer_address_lines,
      `State: ${stateOf(invoice.place_of_supply_code)}`,
      ...(invoice.customer_gstin ? [`GSTIN: ${invoice.customer_gstin}`] : []),
    ],
    LEFT,
    WIDTH
  );
  y -= 26;

  label('SAC', LEFT);
  label('DESCRIPTION', LEFT + 70);
  write(`AMOUNT (${invoice.currency})`, RIGHT, {
    font: 'bold',
    size: 8,
    color: MUTED,
    align: 'right',
  });
  y -= 8;
  rule();
  y -= 17;
  write(invoice.sac, LEFT);
  write(money(invoice.taxable_amount), RIGHT, { align: 'right' });
  wrapText(invoice.description, 'regular', 9.5, WIDTH - 180).forEach(
    (line, index) => {
      if (index) y -= 13;
      write(line, LEFT + 70);
    }
  );
  y -= 12;
  rule();

  const rate = Number(invoice.gst_rate);
  const taxes: Array<[string, number]> = invoice.igst
    ? [[`IGST at ${percent(rate)}%`, invoice.igst]]
    : [
        [`CGST at ${percent(rate / 2)}%`, invoice.cgst],
        [`SGST at ${percent(rate / 2)}%`, invoice.sgst],
      ];
  for (const [name, amount] of [
    ['Taxable value', invoice.taxable_amount] as const,
    ...taxes,
  ]) {
    y -= 18;
    write(name, TOTALS);
    write(money(amount), RIGHT, { align: 'right' });
  }
  y -= 9;
  page.line(TOTALS, y, RIGHT, y, 0.8, RULE);
  y -= 18;
  write('Total', TOTALS, { font: 'bold', size: 11.5 });
  write(money(invoice.total), RIGHT, {
    font: 'bold',
    size: 11.5,
    align: 'right',
  });
  y -= 16;
  block(
    ['', `Amount in words: ${amountInWordsIndian(invoice.total / 100)}`],
    LEFT,
    WIDTH
  );
  y -= 22;
  write('Paid in full.', LEFT);
  y -= 30;
  rule();
  y -= 14;
  write('This is a computer-generated invoice.', LEFT, {
    size: 8,
    color: MUTED,
  });

  return buildPdf(page, {
    title: `Invoice ${invoice.invoice_number}`,
    author: invoice.seller_name,
    creationDate: new Date(`${invoice.invoice_date}T00:00:00Z`),
  });
}
