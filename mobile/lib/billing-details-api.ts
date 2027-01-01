import type { BillingDetails } from '@shared/lib/invoices/billing-details';

import { apiFetch } from './api';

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
