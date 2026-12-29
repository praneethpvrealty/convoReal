import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findLivePeople,
  findLiveUnreached,
} from '@/lib/copilot/live/people-query';
import type { LiveResult } from '@/lib/copilot/live/protocol';
import {
  buildUnreachedResult,
  LIVE_NOBODY_TITLE,
  nobodyUnreachedText,
} from '@/lib/copilot/live/unreached';
import { findListingPitchedIn } from '@/lib/learning/subject';

export const PERSONAL_LIST_NO_LINK =
  'No listing link is added, because the broadcast does not clearly name one of your available listings.';

/**
 * Who a broadcast did not reach, ready to message from the member's own
 * WhatsApp. Everyone here was picked for the broadcast, so no role is left
 * out. `followUp.message` is empty when the text differed per person and the
 * member has to write one. Null when the broadcast is not this account's.
 */
export async function listPersonalSends(
  ctx: { supabase: SupabaseClient; accountId: string },
  broadcastId: string
): Promise<LiveResult | null> {
  const missed = await findLiveUnreached(ctx, broadcastId);
  if (!missed) return null;
  if (!missed.people.length) {
    return {
      title: LIVE_NOBODY_TITLE,
      text: nobodyUnreachedText(missed),
      groups: [],
      notes: [],
    };
  }
  const message = missed.message ?? '';
  const listing = await findListingPitchedIn(
    ctx.supabase,
    ctx.accountId,
    message
  );
  const people = await findLivePeople(ctx, {
    contactIds: missed.people.map(({ contactId }) => contactId),
    propertyIds: listing ? [listing.id] : [],
    phrases: [],
  });
  return buildUnreachedResult({
    missed,
    people,
    message,
    listing: listing ?? undefined,
    audience: null,
    noLinkNote: PERSONAL_LIST_NO_LINK,
  });
}
