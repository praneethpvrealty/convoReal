import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBillingDetailsForm } from '@shared/lib/invoices/billing-details';

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'token-1' } },
      }),
    },
  },
}));
vi.mock('./auth-store', () => ({ signOut: async () => {} }));
vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://api.test' } }));

import {
  fetchBillingDetails,
  fetchGstInvoices,
  gstInvoicePdfUrl,
  saveBillingDetails,
} from './billing-details-api';

describe('[BIL-013] billing details from the phone', () => {
  const fetchMock = vi.fn();
  const read = readBillingDetailsForm({
    name: 'Acme Realty',
    address: '12 MG Road\nBengaluru 560001',
    state: '29',
    country: '',
    gstin: '29abcde1234f1zw',
  });
  if ('error' in read) throw new Error(read.error);

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads them, or null before the owner has entered any', async () => {
    fetchMock.mockResolvedValue(Response.json({ data: null }));
    await expect(fetchBillingDetails()).resolves.toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.test/api/billing/details'
    );
  });

  it('sends what the web sends, as the signed-in owner', async () => {
    fetchMock.mockResolvedValue(Response.json({ data: read.details }));
    await expect(saveBillingDetails(read.details)).resolves.toEqual(
      read.details
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.test/api/billing/details');
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Bearer token-1'
    );
    expect(JSON.parse(init.body)).toEqual({
      billing_name: 'Acme Realty',
      address_lines: ['12 MG Road', 'Bengaluru 560001'],
      country: 'India',
      state_code: '29',
      gstin: '29ABCDE1234F1ZW',
    });
  });

  it('shows the reason the server gives', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'Choose your State.' }, { status: 400 })
    );
    await expect(saveBillingDetails(read.details)).rejects.toThrow(
      'Choose your State.'
    );
  });

  it('[BIL-015] lists the GST invoices and says where each PDF is', async () => {
    const invoices = [{ id: 'inv-1', invoice_number: 'CR/26-27/00001' }];
    fetchMock.mockResolvedValue(Response.json({ data: invoices }));
    await expect(fetchGstInvoices()).resolves.toEqual(invoices);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.test/api/billing/gst-invoices'
    );
    expect(gstInvoicePdfUrl('inv-1')).toBe(
      'https://api.test/api/billing/gst-invoices/inv-1/pdf?download=1'
    );
  });
});
