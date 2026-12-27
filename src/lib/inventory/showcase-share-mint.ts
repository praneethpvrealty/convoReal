import type { SupabaseClient } from '@supabase/supabase-js';

export const SHOWCASE_SHARE_LABEL_MAX_CHARS = 120;

/**
 * Records one share of the showcase and returns its token. The link
 * carries it as `?s=`, and Pulse dates and names each visit by it.
 */
export async function mintShowcaseShareLink(
  db: SupabaseClient,
  input: {
    accountId: string;
    userId: string;
    pinnedIds: readonly string[];
    label?: string | null;
    contactId?: string | null;
  }
): Promise<string> {
  const label = input.label?.replace(/\s+/g, ' ').trim() ?? '';
  const { data, error } = await db
    .from('showcase_share_links')
    .insert({
      account_id: input.accountId,
      user_id: input.userId,
      pinned_ids: input.pinnedIds.length > 0 ? [...input.pinnedIds] : null,
      ...(label
        ? { label: label.slice(0, SHOWCASE_SHARE_LABEL_MAX_CHARS) }
        : {}),
      ...(input.contactId ? { contact_id: input.contactId } : {}),
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}
