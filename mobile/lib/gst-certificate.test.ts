import { describe, expect, it } from 'vitest';

import {
  agencyTaxFormFrom,
  agencyTaxPatch,
  fillAgencyTaxForm,
  gstinStateName,
  isAgencyTaxFormChanged,
} from './gst-certificate';

const SETTINGS = {
  legal_name: 'Lakeview Property Consultants',
  address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru - 560001'],
  gstin: '29ABCDE1234F1ZW',
  pan: 'ABCDE1234F',
  state_name: 'Karnataka',
};

describe('agency tax details form', () => {
  it('starts from the saved invoice settings', () => {
    expect(agencyTaxFormFrom(SETTINGS)).toEqual({
      legalName: 'Lakeview Property Consultants',
      address: '12, 4th Cross\nExample Layout, Bengaluru - 560001',
      gstin: '29ABCDE1234F1ZW',
      pan: 'ABCDE1234F',
    });
    expect(agencyTaxFormFrom(null)).toEqual({
      legalName: '',
      address: '',
      gstin: '',
      pan: '',
    });
  });

  it('[INV-012] fills in only what the certificate gave, keeping the rest', () => {
    const form = {
      legalName: 'Old Name',
      address: 'Old address',
      gstin: '',
      pan: 'ZZZZZ9999Z',
    };
    expect(
      fillAgencyTaxForm(form, {
        legal_name: 'Lakeview Property Consultants',
        gstin: '29ABCDE1234F1ZW',
        pan: 'ABCDE1234F',
      })
    ).toEqual({
      legalName: 'Lakeview Property Consultants',
      address: 'Old address',
      gstin: '29ABCDE1234F1ZW',
      pan: 'ABCDE1234F',
    });
    expect(fillAgencyTaxForm(form, null)).toEqual(form);
  });

  it('names the state only for a GSTIN that checks out', () => {
    expect(gstinStateName('29abcde1234f1zw')).toBe('Karnataka');
    expect(gstinStateName('29ABCDE1234F1ZX')).toBeNull();
    expect(gstinStateName('')).toBeNull();
  });

  it('saves the state with a valid GSTIN and leaves it alone otherwise', () => {
    expect(
      agencyTaxPatch({
        legalName: ' Lakeview Property Consultants ',
        address: '12, 4th Cross\n\n Example Layout ',
        gstin: '29 abcde 1234 f1zw',
        pan: 'abcde1234f',
      })
    ).toEqual({
      legal_name: 'Lakeview Property Consultants',
      address_lines: ['12, 4th Cross', 'Example Layout'],
      gstin: '29ABCDE1234F1ZW',
      pan: 'ABCDE1234F',
      state_code: '29',
    });
    expect(
      agencyTaxPatch({ legalName: 'A', address: '', gstin: '', pan: '' })
    ).toEqual({ legal_name: 'A', address_lines: [], gstin: '', pan: '' });
  });

  it('knows when there is something to save', () => {
    const form = agencyTaxFormFrom(SETTINGS);
    expect(isAgencyTaxFormChanged(form, SETTINGS)).toBe(false);
    expect(
      isAgencyTaxFormChanged({ ...form, gstin: '29abcde1234f1zw ' }, SETTINGS)
    ).toBe(false);
    expect(
      isAgencyTaxFormChanged({ ...form, legalName: 'Lakeview Homes' }, SETTINGS)
    ).toBe(true);
  });
});
