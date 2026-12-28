import { supabaseAdmin } from '@/lib/supabase/admin';

/** Best-effort audit row in account_lifecycle_log — never blocks the action
 *  it's recording. The row outlives the workspace; `actor_user_id` is blanked
 *  when that login is deleted, so a self-deletion says who in `snapshot`. */
export async function logLifecycleEvent(
  accountId: string,
  actorUserId: string,
  action: 'archived' | 'reactivated' | 'deleted',
  snapshot: Record<string, unknown>
) {
  const { error } = await supabaseAdmin().from('account_lifecycle_log').insert({
    account_id: accountId,
    actor_user_id: actorUserId,
    action,
    snapshot,
  });
  if (error) {
    console.error(`[lifecycle-log] insert failed (${action}):`, error);
  }
}
