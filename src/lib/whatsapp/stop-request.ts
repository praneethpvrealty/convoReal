// ============================================================
// A buyer who sends only "STOP".
//
// STOP under a follow-up about one plot can mean that plot or
// everything, and the words do not say which. So the bot asks, holds
// every automated send until the buyer writes again
// (contacts.stop_asked_at, enforced in the dispatcher), and then does
// what they chose. With no listing in the thread, on a second STOP, or
// for a lead already off automated sending, there is nothing to ask:
// everything stops.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { markContactDead } from '@/lib/contacts/lifecycle';
import { leadFirstName } from '@/lib/contacts/lead-placeholder';
import { createNotification } from '@/lib/notifications/create';
import { isBareOptOut } from '@/lib/owners/owner-digest';
import { buildPropertyCloseAck } from '@/lib/whatsapp/enquiry-close';
import {
  resolveDroppedProperty,
  type DroppedProperty,
} from '@/lib/whatsapp/enquiry-dropoff';
import {
  closePropertyEnquiry,
  enquiryLabel,
  loadOpenEnquiries,
} from '@/lib/whatsapp/enquiry-review';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';

export const STOP_REPLY_PREFIX = 'stopask_';
const STOP_ALL_ID = `${STOP_REPLY_PREFIX}all`;
const STOP_PROPERTY_PREFIX = `${STOP_REPLY_PREFIX}property_`;

export const STOP_ALL_ACK =
  "Understood. You won't get any more automated messages from us. Reply START ALERTS anytime if you change your mind.";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StopIntent =
  | { kind: 'ask' }
  | { kind: 'all' }
  | { kind: 'property'; propertyId: string | null };

/** What the message asks for, or null when it is not about stopping. */
export function readStopIntent(args: {
  text: string | null | undefined;
  replyId: string | null;
  pending: boolean;
}): StopIntent | null {
  const { replyId, pending } = args;
  if (replyId === STOP_ALL_ID) return { kind: 'all' };
  if (replyId?.startsWith(STOP_PROPERTY_PREFIX)) {
    const propertyId = replyId.slice(STOP_PROPERTY_PREFIX.length);
    return UUID_RE.test(propertyId) ? { kind: 'property', propertyId } : null;
  }
  const text = (args.text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.!\s]+$/, '');
  if (isBareOptOut(text)) {
    return pending || /^(stop all|stop messages|unsubscribe)$/.test(text)
      ? { kind: 'all' }
      : { kind: 'ask' };
  }
  if (!pending) return null;
  if (/^(stop )?(all|all messages|everything|both)$/.test(text)) {
    return { kind: 'all' };
  }
  if (/^(only |just )?(this|this one|this property|property)$/.test(text)) {
    return { kind: 'property', propertyId: null };
  }
  return null;
}

export function buildStopQuestion(property: DroppedProperty): string {
  return `Understood. Should I stop updates on *${enquiryLabel(property)}* only, or stop all messages from us?`;
}

export interface StopRequestArgs {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  agentUserId: string;
  contact: {
    id: string;
    name?: string | null;
    last_inquired_property_id?: string | null;
    buyer_alerts_consent?: string | null;
    is_dead?: boolean | null;
    dead_reason?: string | null;
  };
  conversationId: string;
  contextMessageId: string | null;
  intent: StopIntent;
}

export async function clearStopHold(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<void> {
  const { data, error } = await db
    .from('contacts')
    .update({ stop_asked_at: null })
    .eq('id', contactId)
    .eq('account_id', accountId)
    .select('id');
  if (error || !data?.length) {
    console.error('[stop-request] hold not released:', error?.message);
  }
}

/** Throws when the choice could not be saved, so the hold stays on and
 *  the buyer is never told something stopped that did not. */
export async function handleStopRequest(args: StopRequestArgs): Promise<void> {
  const { db, accountId, contact, intent } = args;
  if (intent.kind === 'all' || contact.is_dead) return stopAll(args);

  const property =
    intent.kind === 'property' && intent.propertyId
      ? await loadProperty(db, accountId, intent.propertyId)
      : await resolveDroppedProperty({
          db,
          accountId,
          contact,
          conversationId: args.conversationId,
          contextMessageId: args.contextMessageId,
        });
  if (!property) return stopAll(args);
  return intent.kind === 'property'
    ? stopProperty(args, property)
    : askWhatToStop(args, property);
}

async function loadProperty(
  db: SupabaseClient,
  accountId: string,
  propertyId: string
): Promise<DroppedProperty | null> {
  const { data, error } = await db
    .from('properties')
    .select('id, title, property_code, status, is_published')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new Error(`Stop request: ${error.message}`);
  return data as DroppedProperty | null;
}

async function askWhatToStop(
  args: StopRequestArgs,
  property: DroppedProperty
): Promise<void> {
  const { data, error } = await args.db
    .from('contacts')
    .update({ stop_asked_at: new Date().toISOString() })
    .eq('id', args.contact.id)
    .eq('account_id', args.accountId)
    .select('id');
  if (error || !data?.length) {
    throw new Error(
      `Stop request: hold not saved: ${error?.message ?? 'no such contact'}`
    );
  }
  const sent = await sendWhatsAppMessageAndPersist({
    ...recipient(args),
    kind: 'interactive',
    interactiveType: 'buttons',
    interactiveBody: buildStopQuestion(property),
    interactiveButtons: [
      { id: `${STOP_PROPERTY_PREFIX}${property.id}`, title: 'This property' },
      { id: STOP_ALL_ID, title: 'All messages' },
    ],
  });
  await notifyAgent(
    args,
    'replied STOP',
    sent.success
      ? `Asked whether they mean ${enquiryLabel(property)} or all messages. Automated messages are on hold until they reply; you can still write to them from the inbox.`
      : 'The bot could not ask what they meant. Automated messages are on hold until they write again; please reply from the inbox.'
  );
}

async function stopProperty(
  args: StopRequestArgs,
  property: DroppedProperty
): Promise<void> {
  const { db, accountId, contact } = args;
  const label = enquiryLabel(property);
  const closed = await closePropertyEnquiry({
    db,
    accountId,
    contact,
    property,
    reason: 'Lead replied STOP for this listing',
    note: `🛑 ${displayName(contact)} replied STOP and chose to stop updates on ${label} only`,
  });
  if (!closed) return choiceNotSaved(args, `stop updates on ${label}`);
  const open = await loadOpenEnquiries(db, accountId, contact.id);
  await acknowledge(
    args,
    buildPropertyCloseAck({
      property,
      openCount: open.length,
      alertsGranted: contact.buyer_alerts_consent === 'granted',
    })
  );
  await notifyAgent(
    args,
    `stopped updates on ${label}`,
    'Their enquiry on it is closed. Everything else stays as it was.'
  );
}

async function stopAll(args: StopRequestArgs): Promise<void> {
  const { db, accountId, contact } = args;
  if (!contact.is_dead || contact.dead_reason !== 'stop_alerts') {
    const stopped = await markContactDead({
      db,
      accountId,
      contactId: contact.id,
      reason: 'stop_alerts',
      note: `🛑 ${displayName(contact)} replied STOP: all automated messages stopped`,
    });
    if (!stopped) return choiceNotSaved(args, 'stop all messages');
  }
  await acknowledge(args, STOP_ALL_ACK);
  await notifyAgent(
    args,
    'stopped all messages',
    'Automated messages to them are off. You can still reply from the inbox, and START ALERTS from them turns messages back on.'
  );
}

async function choiceNotSaved(
  args: StopRequestArgs,
  choice: string
): Promise<never> {
  await notifyAgent(
    args,
    `asked to ${choice}`,
    'This could not be saved. Please set it on their contact and reply from the inbox.'
  );
  throw new Error(`Stop request: could not ${choice}`);
}

const displayName = (contact: { name?: string | null }) =>
  leadFirstName(contact.name) || 'The lead';

const recipient = (args: StopRequestArgs) =>
  ({
    accountId: args.accountId,
    userId: args.userId,
    contactId: args.contact.id,
    conversationId: args.conversationId,
    senderType: 'bot',
    allowDeadContact: true,
    bypassBotPause: true,
    customDbClient: args.db,
  }) as const;

async function acknowledge(args: StopRequestArgs, text: string): Promise<void> {
  const sent = await sendWhatsAppMessageAndPersist({
    ...recipient(args),
    kind: 'text',
    text,
  });
  if (!sent.success) {
    console.error('[stop-request] acknowledgement failed:', sent.error);
  }
}

async function notifyAgent(
  args: StopRequestArgs,
  what: string,
  body: string
): Promise<void> {
  try {
    await createNotification({
      accountId: args.accountId,
      userId: args.agentUserId,
      type: 'new_message',
      title: `🛑 ${displayName(args.contact)} ${what}`,
      body,
      entityType: 'contact',
      entityId: args.contact.id,
      link: `/inbox?conversation=${args.conversationId}`,
      channels: { inApp: true, push: true, whatsapp: false },
    });
  } catch (err) {
    console.error('[stop-request] agent notice failed:', err);
  }
}
