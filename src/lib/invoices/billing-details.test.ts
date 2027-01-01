import { describe, expect, it } from 'vitest';

import {
  OUTSIDE_INDIA,
  billingDetailsFormFrom,
  billingPlace,
  readBillingDetails,
  readBillingDetailsForm,
  type BillingDetailsForm,
} from './billing-details';

const KARNATAKA_GSTIN = '29ABCDE1234F1ZW';

const form = (
  changes: Partial<BillingDetailsForm> = {}
): BillingDetailsForm => ({
  name: 'Acme Realty',
  address: '12 MG Road\nBengaluru 560001',
  state: '29',
  country: '',
  gstin: '',
  ...changes,
});

const saved = {
  billing_name: 'Acme Realty',
  address_lines: ['12 MG Road', 'Bengaluru 560001'],
  country: 'India',
  state_code: '29',
  gstin: null,
};

describe('[BIL-013] the billing details a workspace can save', () => {
  it('needs a name, an address and a State, and no GSTIN', () => {
    expect(readBillingDetailsForm(form())).toEqual({ details: saved });
  });

  it('tidies spaces and empty lines, and the GSTIN as people type it', () => {
    expect(
      readBillingDetailsForm(
        form({
          name: '  Acme   Realty ',
          address: '\n 12  MG Road \n\nBengaluru 560001\n',
          gstin: ' 29abcde 1234f1zw',
        })
      )
    ).toEqual({ details: { ...saved, gstin: KARNATAKA_GSTIN } });
  });

  it.each<[string, Partial<BillingDetailsForm>, string]>([
    ['no name', { name: '  ' }, 'Enter the billing name.'],
    ['a name too long to print', { name: 'a'.repeat(201) }, 'billing name to'],
    ['no address', { address: ' \n ' }, 'Enter the billing address.'],
    ['seven address lines', { address: 'a\n'.repeat(7) }, '6 lines'],
    ['an address line too long', { address: 'a'.repeat(201) }, '6 lines'],
    ['no State', { state: '' }, 'Choose your State.'],
    ['a State that does not exist', { state: '99' }, 'Choose your State.'],
    ['a mistyped GSTIN', { gstin: '29ABCDE1234F1ZX' }, 'not valid'],
    ['a GSTIN of symbols only', { gstin: '---' }, 'not valid'],
    [
      'a GSTIN of another State',
      { state: '27', gstin: KARNATAKA_GSTIN },
      'registered in Karnataka',
    ],
    ['no country abroad', { state: OUTSIDE_INDIA }, 'Enter your country.'],
    [
      'India typed as a country abroad',
      { state: OUTSIDE_INDIA, country: 'india' },
      'Choose your State.',
    ],
  ])('refuses %s', (_, changes, message) => {
    const read = readBillingDetailsForm(form(changes));
    expect(read).toEqual({ error: expect.stringContaining(message) });
  });

  it('takes a country instead of a State outside India, and no GSTIN', () => {
    const abroad = form({
      state: OUTSIDE_INDIA,
      country: 'Singapore',
      gstin: KARNATAKA_GSTIN,
    });
    expect(readBillingDetailsForm(abroad)).toEqual({
      details: {
        ...saved,
        country: 'Singapore',
        state_code: null,
        gstin: null,
      },
    });
    expect(
      readBillingDetails({
        ...saved,
        country: 'Singapore',
        state_code: null,
        gstin: KARNATAKA_GSTIN,
      })
    ).toEqual({ error: 'Choose the State your GSTIN is registered in.' });
  });

  it.each([null, undefined, 'text', 3, [], { billing_name: 7 }])(
    'refuses %j from a caller that is not our form',
    (input) => {
      expect(readBillingDetails(input)).toHaveProperty('error');
    }
  );

  it('keeps only its own fields', () => {
    expect(
      readBillingDetails({ ...saved, account_id: 'acc-2', id: 'x' })
    ).toEqual({ details: saved });
  });
});

describe('[BIL-013] showing saved billing details', () => {
  it.each([
    form({ gstin: KARNATAKA_GSTIN }),
    form({ state: OUTSIDE_INDIA, country: 'Singapore' }),
  ])('reads back into the same form', (filled) => {
    const read = readBillingDetailsForm(filled);
    if ('error' in read) throw new Error(read.error);
    expect(billingDetailsFormFrom(read.details)).toEqual(filled);
  });

  it('starts empty, with nothing filled in for the owner', () => {
    expect(billingDetailsFormFrom(null)).toEqual({
      name: '',
      address: '',
      state: '',
      country: '',
      gstin: '',
    });
  });

  it('names the State, or the country abroad', () => {
    expect(billingPlace({ ...saved })).toBe('Karnataka');
    expect(
      billingPlace({ ...saved, country: 'Singapore', state_code: null })
    ).toBe('Singapore');
  });
});
