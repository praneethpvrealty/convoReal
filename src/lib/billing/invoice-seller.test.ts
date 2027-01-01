import { describe, expect, it } from 'vitest';

import { readInvoiceSeller } from './invoice-seller';

const SELLER = {
  legal_name: ' Example  Seller ',
  address_lines: ['2 Residency Road', ' ', 'Bengaluru 560025'],
  gstin: '29abcde1234f1zw',
  sac: '9984',
  number_prefix: 'cr',
  issuing: true,
};

describe('[BIL-015] who issues our invoices', () => {
  it('tidies what was typed', () => {
    expect(readInvoiceSeller(SELLER)).toEqual({
      seller: {
        legal_name: 'Example Seller',
        address_lines: ['2 Residency Road', 'Bengaluru 560025'],
        gstin: '29ABCDE1234F1ZW',
        sac: '9984',
        number_prefix: 'CR',
        issuing: true,
      },
    });
  });

  it('stays off unless switched on', () => {
    expect(readInvoiceSeller({ ...SELLER, issuing: 'yes' })).toMatchObject({
      seller: { issuing: false },
    });
  });

  it.each([
    ['name', { legal_name: ' ' }],
    ['address', { address_lines: [] }],
    ['GSTIN', { gstin: '29ABCDE1234F1ZX' }],
    ['SAC', { sac: '99' }],
    ['number', { number_prefix: 'CONVO' }],
  ])('refuses a wrong %s', (word, change) => {
    expect(readInvoiceSeller({ ...SELLER, ...change })).toEqual({
      error: expect.stringContaining(word),
    });
  });
});
