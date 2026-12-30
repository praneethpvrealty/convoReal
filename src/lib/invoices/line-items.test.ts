import { describe, expect, it } from 'vitest';

import {
  invoiceDiscount,
  invoiceGross,
  printedBasis,
  withInvoiceDiscount,
} from './line-items';
import { buildPrefill, recalculate, type PrefillInput } from './prefill';
import type { InvoiceLineItem, InvoiceSettings } from './types';

const LINE: InvoiceLineItem = {
  sl_no: 1,
  sac: '997212',
  particulars: ['Brokerage'],
  taxable_value: 500000,
};

const INPUT: PrefillInput = {
  deal: {
    id: 'd1',
    title: 'Deal',
    value: 1000000,
    currency: 'INR',
    brokerage_type: 'percentage',
    brokerage_value: 2,
  },
  property: null,
  contact: { salutation: null, name: 'Ravi' },
  settings: {
    legal_name: 'Sample Realty',
    default_sac: '997212',
    default_particulars: 'Real Estate Brokerage Services',
    default_share_percent: 50,
    gst_mode: 'intra',
    gst_rate: 18,
    state_code: '29',
    state_name: 'Karnataka',
    address_lines: [],
  } as unknown as InvoiceSettings,
  invoiceDate: '2026-12-30',
};

describe('invoice discount', () => {
  it('[INV-011] keeps one discount line, last, and never below zero', () => {
    const once = withInvoiceDiscount([LINE], 1000);
    expect(once).toHaveLength(2);
    expect(once[1]).toMatchObject({ taxable_value: -1000, discount: true });
    expect(invoiceGross(once)).toBe(500000);
    expect(invoiceDiscount(once)).toBe(1000);
    expect(invoiceDiscount(withInvoiceDiscount(once, 250))).toBe(250);
    expect(withInvoiceDiscount(once, 0)).toEqual([LINE]);
    expect(invoiceDiscount(withInvoiceDiscount([LINE], 9e9))).toBe(500000);
  });

  it('[INV-011] charges GST on the amount after the discount', () => {
    const totals = recalculate({
      line_items: withInvoiceDiscount([LINE], 100000),
      gst_mode: 'intra',
      gst_rate: 18,
      issuer: INPUT.settings as never,
      place_of_supply_code: '29',
    });
    expect(totals).toMatchObject({
      taxable_total: 400000,
      cgst: 36000,
      sgst: 36000,
      grand_total: 472000,
    });
  });
});

describe('figures stated for one invoice', () => {
  it('[INV-004] bills the stated value and rate in place of the deal’s', () => {
    const draft = buildPrefill({
      ...INPUT,
      basis: {
        type: 'percentage',
        deal_value: 80000000,
        brokerage: 1,
        stated: true,
      },
      sharePercent: 100,
      subject: 'Site No. 7, Lake Road',
      discount: 10000,
    });
    expect(invoiceGross(draft.line_items)).toBe(800000);
    expect(draft.taxable_total).toBe(790000);
    expect(draft.line_items[0].particulars.join(' ')).toContain(
      'Site No. 7, Lake Road'
    );
    expect(printedBasis(draft.line_items[0], 100)).toMatchObject({
      deal_value: 80000000,
      brokerage: 1,
    });
  });

  it('[INV-004] stops printing the rate once the amount is edited by hand', () => {
    const [line] = buildPrefill(INPUT).line_items;
    expect(printedBasis(line, 50)).not.toBeNull();
    expect(printedBasis({ ...line, taxable_value: 12345 }, 50)).toBeNull();
  });
});
