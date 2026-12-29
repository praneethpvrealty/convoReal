import type { SupabaseClient } from '@supabase/supabase-js';

import { normalizePhone } from '@/lib/whatsapp/phone-utils';

export const BLOCKED_PHONE_MESSAGE = 'This request could not be sent.';

export async function isBlockedPhone(
  admin: SupabaseClient,
  accountId: string,
  phone: string
): Promise<boolean> {
  const last10 = normalizePhone(phone).slice(-10);
  if (last10.length < 8) return false;
  const { data, error } = await admin
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .not('blocked_at', 'is', null)
    .like('phone', `%${last10}`)
    .limit(1);
  if (error) {
    console.error('[blocked-phone] lookup failed:', error.message);
    return false;
  }
  return (data ?? []).length > 0;
}
