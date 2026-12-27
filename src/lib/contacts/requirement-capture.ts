import type { SupabaseClient } from '@supabase/supabase-js';
import { appendRequirement } from '@/lib/ai/buyer-qualification';
import { carriesRequirementSignal } from '@/lib/ai/requirement-signal';
import { syncContactPreferences } from '@/lib/contacts/preference-sync';

/**
 * Appends a requirement the contact stated to their brief (never
 * replacing it: earlier criteria stand until they say otherwise) and
 * re-extracts the pref_ columns the matcher reads. Best-effort: a
 * failure leaves the message handled and returns null.
 */
export async function captureStatedRequirement(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  requirement: string | null | undefined
): Promise<string | null> {
  const stated = (requirement || '').trim();
  if (!stated || !carriesRequirementSignal(stated)) return null;

  try {
    const { data: row } = await db
      .from('contacts')
      .select('requirements')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle();

    const merged = appendRequirement(
      (row?.requirements as string | null) ?? null,
      stated
    );
    if (merged === ((row?.requirements as string | null) ?? '').trim()) {
      return null;
    }

    const { error } = await db
      .from('contacts')
      .update({ requirements: merged })
      .eq('id', contactId)
      .eq('account_id', accountId);
    if (error) throw error;

    await syncContactPreferences(db, accountId, contactId);
    return stated;
  } catch (err) {
    console.error(
      '[requirement-capture] failed:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}
