import { describe, expect, it } from 'vitest';

import {
  buildInvoiceResult,
  isLiveInvoice,
  LIVE_INVOICE_FAILED,
  LIVE_INVOICE_NOTE,
  readLiveInvoice,
  readLiveInvoiceReply,
  readRupees,
  type LiveInvoicePlan,
} from './invoice';

const CONTACT = '11111111-1111-4111-8111-111111111111';

const PLAN: LiveInvoicePlan = {
  invoice: { contactId: CONTACT, property: 'Site No. 7', percent: 1 },
  customer: { label: 'Ravi', ref: { entity: 'contacts', id: CONTACT } },
  listing: null,
  deal: null,
  brokerage: 800000,
  basis: { value: 80000000, percent: 1 },
  sharePercent: 100,
  discount: 10000,
  taxable: 790000,
  cgst: 71100,
  sgst: 71100,
  igst: 0,
  gstRate: 18,
  total: 932200,
  notes: [],
};

describe('Helper Live invoice requests', () => {
  it.each([
    ['7.25 Cr', 72500000],
    ['Rs. 5 lakh', 500000],
    ['1 crore 20 lakhs', 12000000],
    ['7,25,00,000', 72500000],
    ['50k', 50000],
    [750, 750],
    ['', null],
    [-1, null],
  ])('[CPL-052] reads %s as rupees', (said, rupees) => {
    expect(readRupees(said)).toBe(rupees);
  });

  it.each([
    'Can you raise the invoice to Ravi for his purchase of site number 7 for full 1%?',
    'Create a brokerage invoice for Ravi',
    'I want to raise an invoice for Ravi',
    'I need an invoice for Ravi, 5 lakh',
    'Invoice for Ravi, 2% of 80 lakh',
  ])('[CPL-052] takes "%s" as a request', (message) => {
    expect(isLiveInvoice(message)).toBe(true);
  });

  it.each([
    'How do I create an invoice?',
    'Where can I raise an invoice',
    'Show my unpaid invoices',
    'I want to know how to send an invoice on WhatsApp',
    'I need the list of invoices issued this month',
    'Do you have my invoices for December',
    'Open the draft invoice for Ravi',
    'Can I create an invoice here?',
  ])('[CPL-052] leaves "%s" to the Helper', (message) => {
    expect(isLiveInvoice(message)).toBe(false);
  });

  it('[CPL-052] accepts only ids and sane figures from the app', () => {
    expect(readLiveInvoice({ contactId: 'x' })).toBeNull();
    expect(readLiveInvoice(null)).toBeNull();
    expect(
      readLiveInvoice({
        contactId: CONTACT,
        propertyId: 'nope',
        percent: 400,
        value: '8 cr',
        side: 'both',
        property: '  Site   7 ',
      })
    ).toEqual({ contactId: CONTACT, property: 'Site 7', value: 80000000 });
  });

  it('[CPL-052] shows the figures and says nothing exists yet', () => {
    const result = buildInvoiceResult(PLAN);
    const text = JSON.stringify(result);
    for (const shown of ['8,00,000', '10,000', '1,42,200', '9,32,200'])
      expect(text).toContain(shown);
    expect(result.notes).toContain(LIVE_INVOICE_NOTE);
    expect(result.invoice).toEqual(PLAN.invoice);
  });

  it('[CPL-052] opens the draft or shows the reason', () => {
    expect(
      readLiveInvoiceReply(true, { data: { navigateTo: '/deals/d' } })
    ).toEqual({ navigateTo: '/deals/d' });
    expect(readLiveInvoiceReply(false, { error: 'Why' })).toEqual({
      error: 'Why',
    });
    expect(readLiveInvoiceReply(false, null)).toEqual({
      error: LIVE_INVOICE_FAILED,
    });
  });
});
