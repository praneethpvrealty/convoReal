import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Dead and archived contacts — the states that keep a contact list
 * worth reading.
 *
 * A lead who has said they are done is not an alerts preference:
 * `buyer_alerts_consent = 'declined'` excludes a contact from broadcast
 * audiences and nothing else, while dead (migration 230) is enforced
 * where sends and matches actually happen — automations, digests,
 * Match Radar, property shares and the matching engine. What marks a
 * lead dead from WhatsApp is ending the search, not closing one
 * listing: "bought elsewhere" on the drop-off list, or "Close my
 * enquiry" when nothing names a listing and nothing is on their
 * journey (src/lib/whatsapp/enquiry-close.ts). START ALERTS in the
 * lead's own words revives them.
 *
 * Dead is not a silent delete. Agents still see the contact and can
 * still reply by hand if the lead calls back — the inbox composer warns
 * them first. Only automated sending is refused.
 */

export type DeadReason =
  'closed_enquiry' | 'stop_alerts' | 'manual' | 'bulk_cleanup';

/** Closing a search is undone by enquiring again. STOP to every message
 *  is not: only the lead's START ALERTS or an agent undoes it. A manual
 *  or bulk cleanup is an agent's decision, which only an agent undoes. */
export function isReopenedByNewEnquiry(
  reason: string | null | undefined
): boolean {
  return reason === 'closed_enquiry';
}

/** Thrown by the dispatcher when an automated send targets a dead contact. */
export const DEAD_CONTACT_BLOCKED_MESSAGE =
  'This lead closed their enquiry — automated messages are blocked. Reply from the inbox if you need to reach them.';

/** What an agent sees above the composer on a dead contact's thread. */
export const DEAD_CONTACT_NOTICE =
  'This lead closed their enquiry. They are excluded from campaigns, digests and matching. Anything you send here goes out as a personal reply.';

export interface MarkContactDeadArgs {
  db: SupabaseClient;
  accountId: string;
  contactId: string;
  reason: DeadReason;
  /** Written to contact_notes as the audit trail. Falls back to the reason. */
  note?: string;
  /** Author of the note; omitted for lead-initiated closes. */
  userId?: string | null;
}

/**
 * Mark one contact dead and take the three consequences with it: the
 * requirement stops matching, alerts stop, and a note records why.
 *
 * `requirement_active` is what `src/lib/matching.ts` already reads to
 * park a brief, so closing an enquiry reuses it rather than teaching
 * the matcher a second way to say the same thing.
 *
 * Closing an enquiry never overwrites a recorded STOP, which a new
 * portal enquiry must not undo.
 */
export async function markContactDead(
  args: MarkContactDeadArgs
): Promise<boolean> {
  const now = new Date().toISOString();
  const update = args.db
    .from('contacts')
    .update({
      is_dead: true,
      dead_at: now,
      dead_reason: args.reason,
      requirement_active: false,
      buyer_alerts_consent: 'declined',
      updated_at: now,
    })
    .eq('id', args.contactId)
    .eq('account_id', args.accountId);
  const { error } = await (args.reason === 'closed_enquiry'
    ? update.or('dead_reason.is.null,dead_reason.neq.stop_alerts')
    : update);

  if (error) {
    console.error('[contact-lifecycle] mark dead failed:', error.message);
    return false;
  }

  await args.db.from('contact_notes').insert({
    contact_id: args.contactId,
    account_id: args.accountId,
    user_id: args.userId ?? null,
    note_text: args.note ?? `Lead marked dead (${args.reason})`,
  });

  return true;
}

/**
 * Undo a closed search when the lead enquires again on a portal. Alerts
 * stay declined: a new enquiry is not consent to those. The lead webhook
 * passes the enquiry as the anchor, or null when it matched nothing, so
 * the listing they dropped is never what "Show Properties" pins next.
 * Returns false, changing nothing, when the contact is no longer dead by
 * a closed search, such as a STOP that landed in the meantime.
 */
export async function reviveContact(args: {
  db: SupabaseClient;
  accountId: string;
  contactId: string;
  /** Written to contact_notes as the audit trail; omitted when the
   *  caller records the revival itself. */
  note?: string;
  /** The enquiry the revival is about; null drops the anchor of the
   *  closed search. Omitted keeps whatever is stored. */
  lastInquiredPropertyId?: string | null;
}): Promise<boolean> {
  const { data, error } = await args.db
    .from('contacts')
    .update({
      is_dead: false,
      dead_at: null,
      dead_reason: null,
      requirement_active: true,
      ...(args.lastInquiredPropertyId !== undefined
        ? { last_inquired_property_id: args.lastInquiredPropertyId }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
    .eq('dead_reason', 'closed_enquiry')
    .select('id');

  if (error || !data?.length) {
    console.error('[contact-lifecycle] revive failed:', error?.message);
    return false;
  }
  if (args.note) {
    const { error: noteError } = await args.db.from('contact_notes').insert({
      contact_id: args.contactId,
      account_id: args.accountId,
      user_id: null,
      note_text: args.note,
    });
    if (noteError) {
      console.error(
        '[contact-lifecycle] revive note failed:',
        noteError.message
      );
    }
  }
  return true;
}

/**
 * Whether a contact is excluded from automated sending, matching and
 * audiences. One predicate so every caller agrees on what "live" means.
 */
export function isContactReachable(contact: {
  is_dead?: boolean | null;
  is_archived?: boolean | null;
}): boolean {
  return !contact.is_dead && !contact.is_archived;
}
