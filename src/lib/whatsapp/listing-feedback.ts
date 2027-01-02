// Interested / Not-for-me capture on listings the bot sends.
//
// A listings message asks for a typed reply; most leads never type.
// This follows each shortlist with one tap-to-expand list — interested
// in a specific listing, or none of them fit — and every tap is filed
// on listing_feedback, where rankings read it back: a rejected
// property never reaches that contact again, an interested one pings
// the agent while the lead is still in the chat.
//
// A rejection is worth more with a reason, so "none of these fit" is
// answered with a second one-tap list (budget / location / type /
// size). Each reason ends with a pointed question the qualification
// ladder can parse from a bare reply — the checkbox form, rebuilt out
// of the two interactive shapes WhatsApp actually has.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isListingHidden,
  listingForBuyer,
  sendableListingIds,
} from '@/lib/moderation/listing-hold';
import { replyListingUnavailableOnce } from '@/lib/whatsapp/inbound/unavailable-listing-reply';
import { truncate } from '@/lib/format/text';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import type { InteractiveListSection } from '@/lib/whatsapp/meta-api';
import { sendPreferenceFlowToContact } from '@/lib/whatsapp/meta-flow-service';
import { sendBudgetBandPrompt } from '@/lib/whatsapp/budget-band';
import { createNotification } from '@/lib/notifications/create';
import { isPlaceholderLeadName } from '@/lib/contacts/lead-placeholder';
import { clearAgentMarkReasons } from '@/lib/inventory/listing-feedback-writes';
import {
  clearJourneyLeadInterest,
  recordJourneyLeadInterest,
} from '@/lib/journey/lead-interest';
import { dropRejectedJourneyBranches } from '@/lib/journey/rejection-drop';
import { greetingName } from '@/lib/contacts/greeting-name';
import { listingTitleForMessage } from '@/lib/inventory/listing-title';
import type { Property } from '@/types';

/** Every id this module owns starts with this. */
export const LISTING_FEEDBACK_ID_PREFIX = 'lfb';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REASONS = ['budget', 'location', 'type', 'size', 'other'] as const;
type RejectReason = (typeof REASONS)[number];

const REASON_ROWS: { reason: RejectReason; title: string }[] = [
  { reason: 'budget', title: 'Budget too high' },
  { reason: 'location', title: 'Wrong location' },
  { reason: 'type', title: 'Wrong property type' },
  { reason: 'size', title: "Size didn't work" },
  { reason: 'other', title: 'Something else' },
];

/** The follow-up each reason earns — a pointed question answerable by
 *  replying, which the qualification ladder files as an answer. */
const REASON_QUESTION: Record<RejectReason, string> = {
  budget:
    "Got it — I'll stay inside your budget. What's the most you'd want to spend?",
  location:
    'Got it — which areas should I focus on instead? Name one or two localities.',
  type: 'Got it — what should I look for instead: plot, apartment, villa or commercial?',
  size: 'Got it — what size works for you? Sq.ft or number of bedrooms, either is fine.',
  other:
    "Tell me what to change — budget, area, type, anything — and I'll tune your matches.",
};

/**
 * The one-tap list that follows a shortlist. One row per listing shown,
 * one for "none of these fit", and optionally one that opens the full
 * preference form — so the form stays reachable without being its own
 * message.
 */
export function buildListingFeedbackSections(
  matches: Array<{
    property: Pick<Property, 'id' | 'title'>;
    position?: number;
  }>,
  opts: {
    includeFormRow?: boolean;
    includeExploreRows?: boolean;
    sourcePropertyId?: string;
  } = {}
): InteractiveListSection[] {
  const shown = matches.slice(0, 3);
  const ids = shown.map((m) => m.property.id);
  const rows = shown.map((m, i) => ({
    id: `lfb_y_${m.property.id}`,
    title: `Interested in ${m.position ?? i + 1}`,
    description: truncate(m.property.title || '', 72),
  }));
  rows.push({
    id: `lfb_n_${ids.join('.')}`,
    title: 'None of these fit',
    description: "One tap and I'll tune what reaches you",
  });
  if (opts.includeFormRow) {
    rows.push({
      id: 'lfb_form',
      title: 'Update preferences',
      description: 'Full form — takes under a minute',
    });
  }
  if (opts.includeExploreRows && opts.sourcePropertyId) {
    rows.push(
      {
        id: `show_more_properties:${opts.sourcePropertyId}`,
        title: 'Show more properties',
        description: 'See another shortlist in this chat',
      },
      {
        id: 'browse_all_properties',
        title: 'Browse all properties',
        description: 'Open the complete property showcase',
      }
    );
  }
  return [{ rows }];
}

/**
 * Sends the feedback list after a shortlist went out. Never throws —
 * the listings message already landed, and this must not undo that.
 * A listing hidden or deleted since that message is left out, and the
 * others keep the numbers they had in it.
 */
export async function sendListingFeedbackPrompt(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  matches: Array<{ property: Pick<Property, 'id' | 'title'> }>;
  includeFormRow?: boolean;
  includeExploreRows?: boolean;
  sourcePropertyId?: string;
}): Promise<boolean> {
  if (args.matches.length === 0) return false;
  try {
    const shown = args.matches.slice(0, 3);
    const sendable = await sendableListingIds(
      args.db,
      args.accountId,
      shown.map((m) => m.property.id)
    );
    const matches = shown
      .map((m, i) => ({ property: m.property, position: i + 1 }))
      .filter((m) => sendable.has(m.property.id));
    if (matches.length === 0) return false;
    const result = await sendWhatsAppMessageAndPersist({
      accountId: args.accountId,
      userId: args.userId,
      contactId: args.contactId,
      conversationId: args.conversationId,
      kind: 'interactive',
      senderType: 'bot',
      interactiveType: 'list',
      interactiveBody:
        matches.length === 1
          ? 'Quick check — does this one work for you? One tap trains your matches.'
          : 'Quick check — do any of these work for you? One tap trains your matches.',
      interactiveButtonLabel: 'Pick one',
      interactiveSections: buildListingFeedbackSections(matches, {
        includeFormRow: args.includeFormRow,
        includeExploreRows: args.includeExploreRows,
        sourcePropertyId: args.sourcePropertyId,
      }),
      customDbClient: args.db,
    });
    return result.success;
  } catch (err) {
    console.error('[listing-feedback] prompt send failed:', err);
    return false;
  }
}

function firstName(name: string | null | undefined): string {
  return isPlaceholderLeadName(name) ? 'there' : greetingName(name);
}

/** Ids arrive from the webhook, so nothing embedded in them is
 *  trusted: parse strictly and keep only well-formed UUIDs. */
function parsePropertyIds(raw: string): string[] {
  return raw
    .split('.')
    .filter((id) => UUID_RE.test(id))
    .slice(0, 3);
}

/**
 * Routes a tapped lfb_* reply id. Returns true when the tap was
 * consumed (reply sent, feedback recorded); false for ids this module
 * does not own, letting the webhook fall through to other handlers.
 */
export async function handleListingFeedbackReply(args: {
  db: SupabaseClient;
  accountId: string;
  configOwnerUserId: string;
  contact: { id: string; name?: string | null };
  conversationId: string;
  replyId: string;
}): Promise<boolean> {
  const { db, accountId, configOwnerUserId, contact, conversationId, replyId } =
    args;

  const send = (text: string) =>
    sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId: contact.id,
      conversationId,
      kind: 'text',
      senderType: 'bot',
      text,
      customDbClient: db,
    });

  try {
    if (replyId === 'lfb_form') {
      const result = await sendPreferenceFlowToContact({
        accountId,
        contactId: contact.id,
        senderType: 'bot',
        db,
      });
      if (!result.success) {
        console.error(`[listing-feedback] form send failed: ${result.error}`);
        await send(
          "Just tell me what changed — budget, areas, property type — and I'll update your preferences right here."
        );
      }
      return true;
    }

    if (replyId.startsWith('lfb_y_')) {
      const propertyId = replyId.slice('lfb_y_'.length);
      if (!UUID_RE.test(propertyId)) return false;

      // Account-scoped read: the id came over the wire, so a property
      // outside this account records nothing.
      const { data: property } = await db
        .from('properties')
        .select('id, title, user_id, status, moderation_hold_at')
        .eq('id', propertyId)
        .eq('account_id', accountId)
        .maybeSingle();
      if (!property) return false;
      if (isListingHidden(property)) {
        const told = await replyListingUnavailableOnce({
          db,
          accountId,
          userId: configOwnerUserId,
          contactId: contact.id,
          conversationId,
          property: listingForBuyer(property),
        });
        return told !== 'failed';
      }

      const { error: feedbackError } = await db.from('listing_feedback').upsert(
        {
          account_id: accountId,
          contact_id: contact.id,
          property_id: propertyId,
          verdict: 'interested',
          reason: null,
        },
        { onConflict: 'contact_id,property_id' }
      );
      if (feedbackError) {
        console.error(
          `[listing-feedback] recording interest in ${propertyId} for contact ${contact.id} failed:`,
          feedbackError
        );
      } else {
        await recordJourneyLeadInterest(db, {
          accountId,
          userId: configOwnerUserId,
          contactId: contact.id,
          propertyId,
          source: 'whatsapp_interested',
        });
      }

      const { data: contactRow } = await db
        .from('contacts')
        .select('assigned_agent_id, status')
        .eq('id', contact.id)
        .eq('account_id', accountId)
        .maybeSingle();

      // The thread is now about this listing: the questions that follow
      // ("dimensions of the plot?") and any size the lead gives relative
      // to it are answered against it, not against an older enquiry.
      // A lead still awaiting approval keeps their enquiry pointer: the
      // approval sends the details of the listing they enquired about.
      if (contactRow?.status !== 'pending_review') {
        const { error: pinError } = await db
          .from('contacts')
          .update({
            last_inquired_property_id: propertyId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', contact.id)
          .eq('account_id', accountId);
        if (pinError) {
          console.error(
            `[listing-feedback] pinning ${propertyId} on contact ${contact.id} failed:`,
            pinError
          );
        }
      }

      await send(
        `Great choice 👌 I've flagged your interest in *${property.title}* — our team will reach out shortly with photos and next steps. Want a site visit? Just say when.`
      );

      // Interest is perishable — ping the human while the lead is
      // still in the chat.
      await createNotification({
        accountId,
        userId:
          (contactRow?.assigned_agent_id as string | null) ??
          (property.user_id as string | null) ??
          configOwnerUserId,
        type: 'listing_interest',
        title: `${firstName(contact.name)} is interested in a listing`,
        body: `${contact.name || 'A lead'} tapped "Interested" on ${property.title}. They're expecting photos and next steps.`,
        entityType: 'conversation',
        entityId: conversationId,
        link: '/inbox',
      });
      return true;
    }

    if (replyId.startsWith('lfb_n_')) {
      const ids = parsePropertyIds(replyId.slice('lfb_n_'.length));
      if (ids.length === 0) return false;

      const { data: owned } = await db
        .from('properties')
        .select('id, title')
        .eq('account_id', accountId)
        .in('id', ids);
      const ownedIds = (owned ?? []).map((p) => p.id as string);
      const onlyTitle =
        owned?.length === 1
          ? listingTitleForMessage(owned[0].title as string | null)
          : '';

      if (ownedIds.length > 0) {
        await clearAgentMarkReasons(db, accountId, contact.id, ownedIds);
        const { error: rejectError } = await db.from('listing_feedback').upsert(
          ownedIds.map((propertyId) => ({
            account_id: accountId,
            contact_id: contact.id,
            property_id: propertyId,
            verdict: 'rejected',
          })),
          { onConflict: 'contact_id,property_id' }
        );
        if (rejectError) {
          console.error(
            `[listing-feedback] recording rejections for contact ${contact.id} failed:`,
            rejectError
          );
        } else {
          await clearJourneyLeadInterest(db, {
            accountId,
            contactId: contact.id,
            propertyIds: ownedIds,
          });
          await dropRejectedJourneyBranches(db, {
            accountId,
            contactId: contact.id,
            propertyIds: ownedIds,
          });
        }
      }

      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId: contact.id,
        conversationId,
        kind: 'interactive',
        senderType: 'bot',
        interactiveType: 'list',
        interactiveBody: `No problem — ${
          onlyTitle
            ? `*${onlyTitle}* is off your list`
            : ownedIds.length > 1
              ? `those ${ownedIds.length} are off your list`
              : 'that one is off your list'
        } and won't come back. What didn't fit? One tap helps me tune your matches.`,
        interactiveButtonLabel: 'Tell me',
        interactiveSections: [
          {
            rows: REASON_ROWS.map((r) => ({
              id: `lfbr_${r.reason}_${ownedIds.join('.')}`,
              title: r.title,
            })),
          },
        ],
        customDbClient: db,
      });
      return true;
    }

    if (replyId.startsWith('lfbr_')) {
      const rest = replyId.slice('lfbr_'.length);
      const sep = rest.indexOf('_');
      const reason = (sep === -1 ? rest : rest.slice(0, sep)) as RejectReason;
      if (!REASONS.includes(reason)) return false;

      const ids = sep === -1 ? [] : parsePropertyIds(rest.slice(sep + 1));
      if (ids.length > 0) {
        await db
          .from('listing_feedback')
          .update({ reason })
          .eq('account_id', accountId)
          .eq('contact_id', contact.id)
          .eq('verdict', 'rejected')
          .in('property_id', ids);
      }

      if (reason === 'budget') {
        // A band is a tap; the free-text question was homework. The
        // tap's handler re-ranks and answers with a fresh shortlist.
        await sendBudgetBandPrompt({
          db,
          accountId,
          userId: configOwnerUserId,
          contactId: contact.id,
          conversationId,
          bodyText:
            "Got it — I'll stay inside your budget. Pick your range and I'll re-match right away.",
        });
      } else {
        await send(REASON_QUESTION[reason]);
      }
      return true;
    }

    return false;
  } catch (err) {
    console.error('[listing-feedback] reply handling failed:', err);
    // The tap was ours even if recording failed; a fall-through would
    // hand a feedback tap to handlers that cannot make sense of it.
    return true;
  }
}
