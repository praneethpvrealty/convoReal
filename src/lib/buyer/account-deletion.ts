import type { SupabaseClient } from '@supabase/supabase-js';

import { UserFacingError } from '@/lib/auth/account';

/**
 * The agency contacts a buyer is linked to. Read before the portal
 * identity is deleted: the links cascade with it.
 */
export async function linkedBuyerContactIds(
  db: SupabaseClient,
  buyerUserId: string
): Promise<string[]> {
  const { data, error } = await db
    .from('buyer_contact_links')
    .select('contact_id')
    .eq('buyer_user_id', buyerUserId)
    .eq('status', 'active');
  if (error) {
    console.error('[linkedBuyerContactIds] lookup failed:', error);
    throw new UserFacingError('Could not delete your account', 500);
  }
  return (data ?? []).map((link) => link.contact_id as string);
}

/**
 * The contacts are the agency's records and stay, but the switch that
 * turned WhatsApp alerts off went with the portal, so they stop here.
 */
export async function stopBuyerAlerts(
  db: SupabaseClient,
  contactIds: string[]
): Promise<void> {
  if (contactIds.length === 0) return;
  const { error } = await db
    .from('contacts')
    .update({
      buyer_alerts_consent: 'declined',
      updated_at: new Date().toISOString(),
    })
    .in('id', contactIds);
  if (error) {
    console.error(
      '[stopBuyerAlerts] consent revoke failed (non-fatal):',
      error
    );
  }
}
