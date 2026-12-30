import type { SupabaseClient } from '@supabase/supabase-js';

export const MAX_MERGE_HOPS = 5;

export async function mergeWinnerId(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<string | null> {
  let id = contactId;
  for (let hop = 0; hop <= MAX_MERGE_HOPS; hop += 1) {
    const { data, error } = await db
      .from('contacts')
      .select('id, is_merged, merged_into_id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    const row = data as {
      id: string;
      is_merged: boolean | null;
      merged_into_id: string | null;
    } | null;
    if (error || !row) return null;
    if (!row.is_merged || !row.merged_into_id) return row.id;
    id = row.merged_into_id;
  }
  return null;
}

export interface MergedIdentity {
  id: string;
  name: string | null;
  phone: string | null;
  /** The kept contact and everyone merged into them. */
  ids: string[];
  phones: string[];
  isAgent: boolean;
}

/**
 * The kept contact behind `contactId`, with what the contacts merged into
 * them were. Consent rules read this: a guest of an agent stays that
 * agent's guest after the agent's contact is merged into one not marked as
 * an agent. When the merged contacts cannot be read it says agent, so the
 * guest is held rather than disclosed.
 */
export async function loadMergedIdentity(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<MergedIdentity | null> {
  const winnerId = await mergeWinnerId(db, accountId, contactId);
  if (!winnerId) return null;
  const { data: kept } = await db
    .from('contacts')
    .select('id, name, phone, classification')
    .eq('id', winnerId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!kept) return null;

  const people = [
    kept as {
      id: string;
      phone: string | null;
      classification: string | null;
    },
  ];
  let unreadable = false;
  let frontier = [winnerId];
  for (let hop = 0; hop < MAX_MERGE_HOPS && frontier.length > 0; hop += 1) {
    const { data, error } = await db
      .from('contacts')
      .select('id, phone, classification')
      .eq('account_id', accountId)
      .eq('is_merged', true)
      .in('merged_into_id', frontier);
    if (error) {
      console.error('[merge-chain] merged contacts unreadable:', error.message);
      unreadable = true;
      break;
    }
    const found = ((data ?? []) as typeof people).filter(
      (row) => !people.some((person) => person.id === row.id)
    );
    people.push(...found);
    frontier = found.map((row) => row.id);
  }
  return {
    id: winnerId,
    name: (kept.name as string | null) ?? null,
    phone: (kept.phone as string | null) ?? null,
    ids: people.map((person) => person.id),
    phones: people.flatMap((person) => (person.phone ? [person.phone] : [])),
    isAgent:
      unreadable || people.some((person) => person.classification === 'Agent'),
  };
}
