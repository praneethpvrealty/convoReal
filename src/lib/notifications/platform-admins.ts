import { supabaseAdmin } from '@/lib/supabase/admin';
import { createNotification, type CreateNotificationInput } from './create';

/** Alerts everyone who runs the platform. Never throws. Returns how many
 *  people it was sent to. */
export async function notifyPlatformAdmins(
  notice: Omit<CreateNotificationInput, 'accountId' | 'userId'>
): Promise<number> {
  const { data, error } = await supabaseAdmin()
    .from('profiles')
    .select('user_id, account_id')
    .eq('role', 'super_admin');
  if (error) console.error('[notify] platform admins not read:', error);
  let sent = 0;
  for (const admin of (data ?? []) as {
    user_id: string;
    account_id: string | null;
  }[]) {
    if (!admin.account_id) continue;
    await createNotification({
      ...notice,
      accountId: admin.account_id,
      userId: admin.user_id,
    });
    sent += 1;
  }
  return sent;
}
