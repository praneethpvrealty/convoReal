import type { SupabaseClient } from '@supabase/supabase-js';

import { MAX_MERGE_HOPS } from './merge-chain';

const COLUMNS =
  'id, name, email, buyer_alerts_consent, pref_areas, is_dead, dead_reason, do_not_contact, stop_asked_at, is_merged, merged_into_id';

export interface EnquiryContact {
  id: string;
  name: string | null;
  email: string | null;
  buyer_alerts_consent: string | null;
  pref_areas: string[] | null;
  is_dead: boolean | null;
  dead_reason: string | null;
  do_not_contact: boolean | null;
  stop_asked_at: string | null;
  is_merged: boolean | null;
  merged_into_id: string | null;
}

/**
 * The contact a portal enquiry belongs to. A merge leaves the losing row
 * on the same number, so several rows can match: the surviving one is
 * used, and among several survivors one that must not be messaged wins.
 * Throws when the lookup fails, because reading that as "no such
 * contact" would create and greet a second copy of someone who opted out.
 */
export async function findEnquiryContact(
  db: SupabaseClient,
  accountId: string,
  phones: string[]
): Promise<EnquiryContact | null> {
  const { data, error } = await db
    .from('contacts')
    .select(COLUMNS)
    .eq('account_id', accountId)
    .or(phones.map((phone) => `phone.eq.${phone}`).join(','))
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Contact lookup failed: ${error.message}`);

  const rows = (data ?? []) as EnquiryContact[];
  const surviving = rows.filter((row) => !row.is_merged);
  if (surviving.length > 0) {
    return (
      surviving.find((row) => row.do_not_contact) ??
      surviving.find((row) => row.is_dead) ??
      surviving[0]
    );
  }

  let nextId = rows.find((row) => row.merged_into_id)?.merged_into_id ?? null;
  for (let hop = 0; nextId && hop < MAX_MERGE_HOPS; hop += 1) {
    const { data: next, error: nextError } = await db
      .from('contacts')
      .select(COLUMNS)
      .eq('id', nextId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (nextError) {
      throw new Error(`Contact lookup failed: ${nextError.message}`);
    }
    const winner = next as EnquiryContact | null;
    if (!winner?.is_merged) return winner;
    nextId = winner.merged_into_id;
  }
  return null;
}
