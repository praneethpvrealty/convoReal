import { supabaseAdmin } from '@/lib/supabase/admin';

/** Erases payment records past their retention date that no hold covers.
 *  The database decides which: see deleted_workspace_payment_holds. */
export async function sweepExpiredPaymentRecords(): Promise<number> {
  const { data, error } = await supabaseAdmin().rpc(
    'erase_expired_deleted_workspace_payments'
  );
  if (error) throw error;
  return data ?? 0;
}
