import { describe, expect, it } from 'vitest';

import {
  GST_CERTIFICATE_MAX_BYTES,
  GST_CERTIFICATE_SIZE_ERROR,
  GST_CERTIFICATE_TYPE_ERROR,
  gstCertificateDetailRows,
  gstCertificateRejection,
  hasGstCertificateDetails,
  isValidGstin,
  letterheadFromCertificate,
  sanitiseGstCertificate,
} from './gst-certificate';

const GSTIN = '29ABCDE1234F1ZW';

describe('GST certificate rules', () => {
  it('[INV-012] accepts a GSTIN only when its check character agrees', () => {
    expect(isValidGstin(GSTIN)).toBe(true);
    expect(isValidGstin('29 abcde 1234 f1zw')).toBe(true);
    expect(isValidGstin('29ABCDE1234F1ZX')).toBe(false);
    expect(isValidGstin('29ABCDE1284F1ZW')).toBe(false);
    expect(isValidGstin('29ABCDE1234F1Z')).toBe(false);
    expect(isValidGstin('')).toBe(false);
    expect(isValidGstin(null)).toBe(false);
  });

  it('[INV-012] takes the PAN and the state from the GSTIN, never from the model', () => {
    expect(
      sanitiseGstCertificate({
        is_gst_certificate: true,
        gstin: '29abcde1234f1zw',
        legal_name: '  Lakeview   Property Consultants ',
        trade_name: 'Lakeview Homes',
        address_lines: ['12, 4th Cross', '', 'Example Layout, Bengaluru', 7],
        pincode: 'PIN 560001',
        pan: 'ZZZZZ9999Z',
        state_code: '07',
        state_name: 'Delhi',
      })
    ).toEqual({
      gstin: GSTIN,
      pan: 'ABCDE1234F',
      state_code: '29',
      state_name: 'Karnataka',
      legal_name: 'Lakeview Property Consultants',
      trade_name: 'Lakeview Homes',
      address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru'],
      pincode: '560001',
    });
  });

  it('[INV-012] drops a misread GSTIN, and the PAN and state with it', () => {
    expect(
      sanitiseGstCertificate({
        gstin: '29ABCDE1234F1ZX',
        legal_name: 'Lakeview Property Consultants',
        pincode: '56001',
      })
    ).toEqual({ legal_name: 'Lakeview Property Consultants' });
  });

  it('[INV-012] reads nothing from a file that is not a GST certificate', () => {
    expect(
      sanitiseGstCertificate({
        is_gst_certificate: false,
        gstin: GSTIN,
        legal_name: 'Lakeview Property Consultants',
      })
    ).toEqual({});
    expect(sanitiseGstCertificate(null)).toEqual({});
    expect(sanitiseGstCertificate('nothing')).toEqual({});
  });

  it('leaves out a trade name that only repeats the legal name', () => {
    expect(
      sanitiseGstCertificate({
        legal_name: 'Lakeview Property Consultants',
        trade_name: 'LAKEVIEW PROPERTY CONSULTANTS',
      })
    ).toEqual({ legal_name: 'Lakeview Property Consultants' });
  });

  it('knows when a read produced something worth showing', () => {
    expect(hasGstCertificateDetails(null)).toBe(false);
    expect(hasGstCertificateDetails({})).toBe(false);
    expect(hasGstCertificateDetails({ pincode: '560001' })).toBe(false);
    expect(hasGstCertificateDetails({ gstin: GSTIN })).toBe(true);
    expect(hasGstCertificateDetails({ address_lines: ['12, 4th Cross'] })).toBe(
      true
    );
  });

  it('turns the details into letterhead fields, PIN code on the last line', () => {
    expect(
      letterheadFromCertificate({
        gstin: GSTIN,
        pan: 'ABCDE1234F',
        state_code: '29',
        state_name: 'Karnataka',
        legal_name: 'Lakeview Property Consultants',
        trade_name: 'Lakeview Homes',
        address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru'],
        pincode: '560001',
      })
    ).toEqual({
      legal_name: 'Lakeview Property Consultants',
      address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru - 560001'],
      gstin: GSTIN,
      pan: 'ABCDE1234F',
      state_code: '29',
    });
    expect(
      letterheadFromCertificate({
        address_lines: ['12, 4th Cross, Bengaluru 560001'],
        pincode: '560001',
      })
    ).toEqual({ address_lines: ['12, 4th Cross, Bengaluru 560001'] });
    expect(letterheadFromCertificate(null)).toEqual({});
  });

  it('lists only the details that were read, in the order they are shown', () => {
    expect(
      gstCertificateDetailRows({
        gstin: GSTIN,
        state_name: 'Karnataka',
        legal_name: 'Lakeview Property Consultants',
        address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru'],
        pincode: '560001',
      })
    ).toEqual([
      { label: 'Legal name', value: 'Lakeview Property Consultants' },
      {
        label: 'Address',
        value: '12, 4th Cross, Example Layout, Bengaluru, 560001',
      },
      { label: 'GSTIN', value: GSTIN },
      { label: 'State', value: 'Karnataka' },
    ]);
    expect(gstCertificateDetailRows({})).toEqual([]);
  });

  it('refuses a file of the wrong kind or over 4 MB', () => {
    expect(gstCertificateRejection('application/pdf', 1024)).toBeNull();
    expect(gstCertificateRejection('IMAGE/JPEG', 1024)).toBeNull();
    expect(gstCertificateRejection('image/heic', 1024)).toBe(
      GST_CERTIFICATE_TYPE_ERROR
    );
    expect(gstCertificateRejection(null, 1024)).toBe(
      GST_CERTIFICATE_TYPE_ERROR
    );
    expect(
      gstCertificateRejection('application/pdf', GST_CERTIFICATE_MAX_BYTES + 1)
    ).toBe(GST_CERTIFICATE_SIZE_ERROR);
  });
});
