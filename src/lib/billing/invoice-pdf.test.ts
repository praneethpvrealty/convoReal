import { describe, expect, it } from 'vitest';

import { renderBillingInvoicePdf } from './invoice-pdf';
import type { BillingInvoice } from '@/lib/invoices/billing-invoice';

const INVOICE: BillingInvoice = {
  id: 'inv-1',
  invoice_number: 'CR/26-27/00001',
  invoice_date: '2027-01-02',
  seller_name: 'Example Seller',
  seller_address_lines: ['2 Residency Road', 'Bengaluru 560025'],
  seller_gstin: '29ABCDE1234F1ZW',
  customer_name: 'Acme Realty',
  customer_address_lines: ['12 MG Road', 'Bengaluru 560001'],
  customer_gstin: '29AAAAA0000A1Z5',
  place_of_supply_code: '29',
  description: '500 AI credits',
  sac: '9984',
  currency: 'INR',
  taxable_amount: 49_900,
  gst_rate: 18,
  cgst: 4_491,
  sgst: 4_491,
  igst: 0,
  total: 58_882,
};

const text = (invoice: BillingInvoice) =>
  Buffer.from(renderBillingInvoicePdf(invoice)).toString('latin1');

describe('[BIL-015] the PDF of our invoice', () => {
  it('prints everything a GST invoice has to show', () => {
    const pdf = text(INVOICE);
    for (const printed of [
      'TAX INVOICE',
      'CR/26-27/00001',
      '02/01/2027',
      'Example Seller',
      '2 Residency Road',
      'GSTIN: 29ABCDE1234F1ZW',
      'Acme Realty',
      '12 MG Road',
      'GSTIN: 29AAAAA0000A1Z5',
      'REVERSE CHARGE',
      '9984',
      '500 AI credits',
      '499.00',
      'CGST at 9%',
      'SGST at 9%',
      '44.91',
      '588.82',
      'Rupees Five Hundred Eighty Eight and Eighty Two Paise Only',
    ]) {
      expect(pdf).toContain(printed);
    }
    expect(pdf).toMatch(/Karnataka \\\(29\\\)/);
    expect(pdf).not.toContain('IGST');
  });

  it('prints IGST alone for another State, and no GSTIN it was not given', () => {
    const pdf = text({
      ...INVOICE,
      customer_gstin: null,
      place_of_supply_code: '27',
      cgst: 0,
      sgst: 0,
      igst: 8_982,
    });
    expect(pdf).toContain('IGST at 18%');
    expect(pdf).toContain('89.82');
    expect(pdf).not.toMatch(/CGST|SGST/);
    expect(pdf).toMatch(/Maharashtra \\\(27\\\)/);
    expect(pdf.match(/GSTIN:/g)).toHaveLength(1);
  });
});
