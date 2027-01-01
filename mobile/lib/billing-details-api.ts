import type { BillingInvoiceSummary } from '@shared/lib/invoices/billing-invoice';
import type { BillingDetails } from '@shared/lib/invoices/billing-details';

import { apiBase, apiFetch } from './api';

export async function fetchBillingDetails(): Promise<BillingDetails | null> {
  const { data } = await apiFetch<{ data: BillingDetails | null }>(
    '/api/billing/details'
  );
  return data;
}

export async function saveBillingDetails(
  details: BillingDetails
): Promise<BillingDetails> {
  const { data } = await apiFetch<{ data: BillingDetails }>(
    '/api/billing/details',
    { method: 'PUT', body: JSON.stringify(details) }
  );
  return data;
}

export async function fetchGstInvoices(): Promise<BillingInvoiceSummary[]> {
  const { data } = await apiFetch<{ data: BillingInvoiceSummary[] }>(
    '/api/billing/gst-invoices'
  );
  return data;
}

export const gstInvoicePdfUrl = (id: string) =>
  `${apiBase()}/api/billing/gst-invoices/${id}/pdf?download=1`;
