import type { SupabaseClient } from '@supabase/supabase-js';

import { UserFacingError } from '@/lib/auth/account';

/**
 * The agency contacts a login is linked to as a property owner. Read
 * before the login is deleted: the links cascade with it.
 */
export async function linkedOwnerContactIds(
  db: SupabaseClient,
  authUserId: string
): Promise<string[]> {
  const { data: denUser, error: denError } = await db
    .from('den_users')
    .select('id')
    .eq('auth_user_id', authUserId)
    .maybeSingle();
  const { data: links, error: linkError } = denUser
    ? await db
        .from('den_contact_links')
        .select('contact_id')
        .eq('den_user_id', denUser.id)
        .eq('status', 'active')
    : { data: [], error: null };
  const error = denError ?? linkError;
  if (error) {
    console.error('[linkedOwnerContactIds] lookup failed:', error);
    throw new UserFacingError('Could not delete your account', 500);
  }
  return (links ?? []).map((link) => link.contact_id as string);
}

/**
 * The contacts are the agency's records and stay, but an owner whose
 * portal identity is gone stops receiving its WhatsApp digests.
 */
export async function stopOwnerDigests(
  db: SupabaseClient,
  contactIds: string[]
): Promise<void> {
  if (contactIds.length === 0) return;
  const { error } = await db
    .from('contacts')
    .update({
      owner_digest_consent: 'declined',
      updated_at: new Date().toISOString(),
    })
    .in('id', contactIds);
  if (error) {
    console.error(
      '[stopOwnerDigests] consent revoke failed (non-fatal):',
      error
    );
  }
}
