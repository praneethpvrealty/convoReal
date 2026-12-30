import type { SupabaseClient } from '@supabase/supabase-js';

import { readPages } from '@/lib/broadcasts/sender';
import {
  mergedIntoIds,
  toSharedContacts,
  type SharedContact,
  type SharedContactRecord,
  type SharedContactRow,
} from '@/lib/inventory/shared-contacts';

const CONTACT_COLUMNS =
  'id, name, phone, classification, name_tag, is_merged, merged_into_id';
const ID_CHUNK = 100;

/** `db` must be the caller's own session: contacts row-level security
 *  decides whose names and numbers they may see. */
export async function loadSharedContacts(
  db: SupabaseClient,
  accountId: string,
  propertyId: string
): Promise<SharedContact[]> {
  const rows = await readPages<SharedContactRow>(
    (from, to) =>
      db
        .from('property_shares')
        .select(
          `channel, created_at, last_shared_at, contact:contacts(${CONTACT_COLUMNS})`
        )
        .eq('account_id', accountId)
        .eq('property_id', propertyId)
        .eq('contact.account_id', accountId)
        .order('id')
        .range(from, to),
    'property shares'
  );

  const keptIds = mergedIntoIds(rows);
  const kept: SharedContactRecord[] = [];
  for (let i = 0; i < keptIds.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('contacts')
      .select(CONTACT_COLUMNS)
      .eq('account_id', accountId)
      .in('id', keptIds.slice(i, i + ID_CHUNK));
    if (error)
      throw new Error(`Failed to fetch merged contacts: ${error.message}`);
    kept.push(...((data ?? []) as SharedContactRecord[]));
  }
  return toSharedContacts(rows, kept);
}
