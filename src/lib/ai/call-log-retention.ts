import type { SupabaseClient } from '@supabase/supabase-js';
import { subDays } from 'date-fns';

/** The privacy page states this period. */
export const AI_CALL_LOG_DAYS = 30;

/** Deletes AI request log entries past their period. Returns how many. */
export async function deleteOldAiCallLogs(
  db: SupabaseClient,
  now: Date = new Date()
): Promise<number> {
  const { count, error } = await db
    .from('ai_call_log')
    .delete({ count: 'exact' })
    .lt('created_at', subDays(now, AI_CALL_LOG_DAYS).toISOString());
  if (error) throw new Error(`ai_call_log: ${error.message}`);
  return count ?? 0;
}
