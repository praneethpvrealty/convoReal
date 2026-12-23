import { apiFetch } from '@/lib/api';
import type {
  BuyerQuote,
  OwnerListingReport,
} from '@shared/lib/owners/listing-report';

export type { BuyerQuote, OwnerListingReport };

export async function fetchOwnerReport(
  propertyId: string
): Promise<OwnerListingReport> {
  const { data } = await apiFetch<{ data: OwnerListingReport }>(
    `/api/properties/${propertyId}/owner-report`
  );
  return data;
}

export async function fetchBuyerQuotes(
  propertyId: string
): Promise<BuyerQuote[]> {
  const { data } = await apiFetch<{ data: BuyerQuote[] }>(
    `/api/properties/${propertyId}/quotes`
  );
  return data ?? [];
}

export async function saveBuyerQuote(
  propertyId: string,
  contactId: string,
  amount: number | null
): Promise<void> {
  await apiFetch(`/api/properties/${propertyId}/quotes`, {
    method: 'PUT',
    body: JSON.stringify({ contact_id: contactId, amount }),
  });
}
