import { supabaseAdmin } from '@/lib/supabase/admin';

/** Erases payment records past their retention date; run from a daily cron. */
export async function sweepExpiredPaymentRecords(): Promise<number> {
  const today = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const { data, error } = await supabaseAdmin()
    .from('deleted_workspace_payments')
    .delete()
    .lt('retain_until', today)
    .select('id');
  if (error) throw error;
  return data?.length ?? 0;
}
