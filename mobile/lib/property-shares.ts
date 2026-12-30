import { apiFetch } from '@/lib/api';
import type { SharedContact } from '@shared/lib/inventory/shared-contacts';

export type { SharedContact };
export { sharedContactSummary } from '@shared/lib/inventory/shared-contacts';

export async function fetchPropertyShares(
  propertyId: string
): Promise<SharedContact[]> {
  const { data } = await apiFetch<{ data: SharedContact[] }>(
    `/api/properties/${propertyId}/shares`
  );
  return data ?? [];
}
