import { describe, expect, it } from 'vitest';

import {
  buildInvoiceResult,
  isLiveInvoice,
  isLiveInvoiceCard,
  LIVE_INVOICE_FAILED,
  LIVE_INVOICE_NOTE,
  readGst,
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
    'Issue an invoice to Ravi for his purchase',
    'Issue his invoice at 2 percent',
    'Issue his invoice for 5 lakh',
    'Issue the invoice for Ravi at 1.5%',
    'Raise an invoice for Anand and issue it',
    'Create an invoice for Ravi, then issue it to him',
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

  it.each([
    'Issue the invoice for Anand',
    'Please issue that invoice',
    'Issue the invoice INV-2026-014',
    'Issue the invoice for Anand raised on 5 Jan',
    'Issue the invoice for plot 27',
    'Issue it',
  ])(
    '[CPL-062] reads "%s" as an invoice that exists, not a new draft',
    (message) => {
      expect(isLiveInvoice(message)).toBe(false);
    }
  );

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

  it.each([
    [18, 18],
    ['18%', 18],
    ['18 percent', 18],
    [0, 0],
    ['none', 0],
    ['no GST', 0],
    [false, 0],
    [true, 18],
    ['with GST', 18],
    [undefined, null],
    ['', null],
    [400, null],
    [-5, null],
  ])('[CPL-052] reads GST said as %s', (said, rate) => {
    expect(readGst(said)).toBe(rate);
  });

  it('[CPL-052] keeps the GST asked for, and no GST apart from unsaid', () => {
    expect(readLiveInvoice({ contactId: CONTACT, gst: 18 })).toEqual({
      contactId: CONTACT,
      gst: 18,
    });
    expect(readLiveInvoice({ contactId: CONTACT, gst: 0 })).toEqual({
      contactId: CONTACT,
      gst: 0,
    });
    expect(readLiveInvoice({ contactId: CONTACT, gst: 900 })).toEqual({
      contactId: CONTACT,
    });
  });

  it('[CPL-052] says how to add GST when the settings charge none', () => {
    const noGst = { ...PLAN, cgst: 0, sgst: 0, total: 790000 };
    const amounts = (plan: LiveInvoicePlan) =>
      buildInvoiceResult(plan).groups.find(
        ({ heading }) => heading === 'Amount'
      )?.items;
    expect(amounts(noGst)).toContainEqual({
      label: 'No GST',
      subtitle:
        'As set in your invoice settings. Say "add 18% GST" to charge it on this invoice.',
    });
    expect(
      amounts({ ...noGst, invoice: { ...PLAN.invoice, gst: 0 } })
    ).toContainEqual({
      label: 'No GST',
      subtitle: 'As you asked, for this invoice only',
    });
    expect(amounts(PLAN)).toContainEqual({
      label: 'GST ₹1,42,200',
      subtitle: 'CGST and SGST at 9% each',
    });
  });

  it('[CPL-052] knows its own card, so a correction carries on', () => {
    expect(isLiveInvoiceCard(buildInvoiceResult(PLAN).title)).toBe(true);
    expect(isLiveInvoiceCard('16 contacts match Meridian Park')).toBe(false);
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
