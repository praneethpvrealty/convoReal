import { mirrorSharedListingsToPortfolio } from '@/lib/buyer/shared-listings';
import { buyerAdmin } from '@/lib/buyer/auth';
import type { AccountContext } from '@/lib/auth/account';
import { DO_NOT_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/do-not-contact';
import { findLivePeople } from '@/lib/copilot/live/people-query';
import { hasRealName } from '@/lib/inventory/share-recipients';
import { dialableAudiencePhone } from '@/lib/inventory/listing-audience';
import {
  shareableListings,
  trackedListingLinks,
} from '@/lib/inventory/tracked-listing-links';
import {
  messageSenderLabel,
  resolveMessageSender,
} from '@/lib/whatsapp/message-sender';
import { logPropertyShare } from '@/lib/whatsapp/share-property-send';
import {
  cutText,
  personalFollowUpNote,
  personalFollowUpText,
  undeliveredReason,
} from './personal-follow-up';

type SendContext = Pick<AccountContext, 'supabase' | 'accountId' | 'userId'>;

interface PersonalSend {
  broadcastId: string;
  contactId: string;
  propertyId: string | null;
}

export class PersonalSendError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409
  ) {
    super(message);
  }
}

const UNREACHED = ['failed', 'rate_limited'];
const ANY_STATUS = [
  ...UNREACHED,
  'pending',
  'sending',
  'sent',
  'delivered',
  'read',
  'replied',
];

async function loadRecipient(ctx: SendContext, send: PersonalSend) {
  const { data: broadcast, error } = await ctx.supabase
    .from('broadcasts')
    .select('id, name')
    .eq('account_id', ctx.accountId)
    .eq('id', send.broadcastId)
    .maybeSingle();
  if (error) throw error;
  if (!broadcast) throw new PersonalSendError('Broadcast not found', 404);
  const { data, error: recipientError } = await ctx.supabase
    .from('broadcast_recipients')
    .select('id, status, personal_sent_at, error_message, retry_after')
    .eq('broadcast_id', send.broadcastId)
    .eq('contact_id', send.contactId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (recipientError) throw recipientError;
  if (!data) {
    throw new PersonalSendError('This broadcast was not for them.', 404);
  }
  return {
    broadcast: broadcast as { id: string; name: string | null },
    recipient: data as {
      id: string;
      status: string;
      personal_sent_at: string | null;
      error_message: string | null;
      retry_after: string | null;
    },
  };
}

/**
 * The chat for one person a broadcast did not reach. A rate-limited row is
 * still owned by the automatic retry, so it is taken out of that queue before
 * the chat is handed over: otherwise both numbers could message them. That is
 * the last step, so a failure on the way leaves the retry in place.
 */
export async function preparePersonalSend(
  ctx: SendContext,
  send: PersonalSend & { message: string }
): Promise<{ name: string; url: string; linked: boolean }> {
  const { broadcast, recipient } = await loadRecipient(ctx, send);
  if (recipient.personal_sent_at) {
    throw new PersonalSendError(
      'They were already messaged from a personal WhatsApp.',
      409
    );
  }
  if (!UNREACHED.includes(recipient.status)) {
    throw new PersonalSendError(
      'The business number reached them, or is trying again now.',
      409
    );
  }
  const [person] = await findLivePeople(ctx, {
    contactIds: [send.contactId],
    propertyIds: send.propertyId ? [send.propertyId] : [],
    phrases: [],
  });
  if (!person) {
    throw new PersonalSendError('That contact is no longer available.', 404);
  }
  if (person.doNotContact) {
    throw new PersonalSendError(DO_NOT_CONTACT_BLOCKED_MESSAGE, 409);
  }
  const undelivered = undeliveredReason(recipient);
  if (person.saidStop || person.updatesOff || undelivered.blocked === 'stop') {
    throw new PersonalSendError('They asked to stop messages.', 409);
  }
  if (person.turnedDown) {
    throw new PersonalSendError(
      'They said they are not interested in this listing.',
      409
    );
  }
  if (person.closed) {
    throw new PersonalSendError('That contact is closed or archived.', 409);
  }
  if (undelivered.blocked) {
    throw new PersonalSendError(`${undelivered.reason}.`, 409);
  }
  const phone = dialableAudiencePhone(person.phone).replace(/\D/g, '');
  if (!phone) {
    throw new PersonalSendError('They have no phone number to message.', 409);
  }

  const listings = send.propertyId
    ? await shareableListings(ctx, [send.propertyId], {
        classification: person.role,
      })
    : null;
  const sender = await resolveMessageSender(ctx.supabase, ctx.accountId, [
    ctx.userId,
  ]);
  const listing = listings?.listed[0];
  const link = listing
    ? (
        await trackedListingLinks(ctx, {
          listed: [listing],
          label: cutText(broadcast.name ?? '', 120),
          contactId: person.id,
        })
      ).links[listing.id]
    : null;
  const text = personalFollowUpText({
    name: hasRealName(person) ? person.name : null,
    sender: messageSenderLabel(sender, 'en'),
    message: send.message,
    link,
  });
  if (recipient.status === 'rate_limited') {
    const { data: held, error } = await ctx.supabase
      .from('broadcast_recipients')
      .update({ status: 'failed' })
      .eq('id', recipient.id)
      .eq('status', 'rate_limited')
      .select('id');
    if (error) throw error;
    if (!held?.length) {
      throw new PersonalSendError(
        'The business number is trying them again now.',
        409
      );
    }
  }
  return {
    name: person.name,
    url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
    linked: Boolean(link),
  };
}

/**
 * Null when it was recorded already. A `pending` row belongs to a running
 * retry: it is taken out of it, but its message may already be on the way.
 */
async function markPersonallySent(
  ctx: SendContext,
  recipientId: string
): Promise<'missed' | 'maybe_both' | null> {
  const sent = { personal_sent_at: new Date().toISOString() };
  const mark = async (statuses: string[], change: { status?: string }) => {
    const { data, error } = await ctx.supabase
      .from('broadcast_recipients')
      .update({ ...sent, ...change })
      .eq('id', recipientId)
      .is('personal_sent_at', null)
      .in('status', statuses)
      .select('id');
    if (error) throw error;
    return Boolean(data?.length);
  };
  if (await mark(UNREACHED, { status: 'failed' })) return 'missed';
  if (await mark(['pending'], { status: 'failed' })) return 'maybe_both';
  return (await mark(ANY_STATUS, {})) ? 'maybe_both' : null;
}

/** Written once the member says the message went out, and only once. */
export async function recordPersonalSend(
  ctx: SendContext,
  send: PersonalSend
): Promise<{ recorded: boolean; logged: boolean }> {
  const { broadcast, recipient } = await loadRecipient(ctx, send);
  if (recipient.personal_sent_at) return { recorded: true, logged: true };
  const { data: contact, error: contactError } = await ctx.supabase
    .from('contacts')
    .select('id, classification')
    .eq('account_id', ctx.accountId)
    .eq('id', send.contactId)
    .maybeSingle();
  if (contactError) throw contactError;
  if (!contact) {
    throw new PersonalSendError('That contact is no longer available.', 404);
  }
  const marked = await markPersonallySent(ctx, recipient.id);
  if (!marked) return { recorded: true, logged: true };

  const { data: note, error: noteError } = await ctx.supabase
    .from('contact_notes')
    .insert({
      account_id: ctx.accountId,
      contact_id: contact.id,
      user_id: ctx.userId,
      note_text: personalFollowUpNote(
        broadcast.name ?? '',
        marked === 'maybe_both'
      ),
    })
    .select('id');
  if (noteError) {
    console.error('[personal-send] note failed:', noteError.message);
  }
  let logged = Boolean(note?.length);
  if (send.propertyId) {
    const { listed } = await shareableListings(
      ctx,
      [send.propertyId],
      contact as { classification: string | null }
    );
    if (listed.length) {
      const shared = await logPropertyShare(
        ctx.supabase,
        ctx.accountId,
        ctx.userId,
        listed[0].id,
        contact.id,
        contact.classification,
        { journeyVisible: true }
      );
      logged &&= shared;
      try {
        await mirrorSharedListingsToPortfolio(buyerAdmin(), {
          accountId: ctx.accountId,
          contactId: contact.id,
          propertyIds: [listed[0].id],
        });
      } catch (err) {
        console.error('[personal-send] portfolio mirror failed:', err);
      }
    }
  }
  return { recorded: true, logged };
}
