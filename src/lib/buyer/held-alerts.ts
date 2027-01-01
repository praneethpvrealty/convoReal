import type { SupabaseClient } from '@supabase/supabase-js';

export type HeldAlertKind = 'deal_mode' | 'listing_status' | 'bid_outcome';

export interface HeldAlert {
  accountId: string;
  contactId: string;
  kind: HeldAlertKind;
  /** The property, or the bid for `bid_outcome`. */
  subjectId: string;
  /** What is being told: the listing status, the bid outcome, or 'match'. */
  variant: string;
  payload?: Record<string, unknown>;
}

/** Keeps an alert raised outside the sending hours for the drain in
 *  `held-alerts-drain.ts`. The same news held twice in one night is one
 *  row. */
export async function holdBuyerAlert(
  db: SupabaseClient,
  alert: HeldAlert,
  deliverAt: Date
): Promise<boolean> {
  const { error } = await db.from('held_buyer_alerts').upsert(
    {
      account_id: alert.accountId,
      contact_id: alert.contactId,
      kind: alert.kind,
      subject_id: alert.subjectId,
      variant: alert.variant,
      payload: alert.payload ?? {},
      due_at: deliverAt.toISOString(),
    },
    {
      onConflict: 'contact_id,kind,subject_id,variant,due_at',
      ignoreDuplicates: true,
    }
  );
  if (error) {
    console.error(
      `[held-alerts] ${alert.kind} alert could not be held:`,
      error.message
    );
  }
  return !error;
}
