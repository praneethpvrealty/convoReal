import type { SupabaseClient } from '@supabase/supabase-js';
import { checkIsAccountOwner } from '@/lib/ai/chatbot-engine';
import {
  AGENT_REPLY_BOT_PAUSE_MS,
  isBotPausedRow,
  type BotPauseRow,
} from '@/lib/conversations/bot-pause';
import type { ConversationRow } from '@/lib/conversations/resolve';
import { offerFollowUpCall } from '@/lib/journey/client-response';
import { createNotification } from '@/lib/notifications/create';
import { resolveQuietPeriod } from '@/lib/notifications/quiet-hours';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { handleInboundChain } from '@/lib/whatsapp/inbound/chain/run';
import type { InboundChainPayload } from '@/lib/whatsapp/inbound/chain/context';
import { heldFollowUp } from '@/lib/whatsapp/inbound/held-follow-up';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import { isDirectPropertyInterest } from '@/lib/whatsapp/property-interest';
import { runSerializedInbound } from '@/lib/whatsapp/serialized-inbound';
import {
  qualifyDeferredLine,
  type ContactRow,
} from '@/lib/whatsapp/webhook-handler';

// A customer who writes while the bot is paused is answered when it
// comes back on, the way they would have been had it been on. Only
// what nobody has answered since counts, only inside WhatsApp's
// 24-hour reply window, and only the last few lines, so a long
// exchange the agent let lie is not answered line by line.
export const HELD_REPLAY_MAX_MESSAGES = 3;
export const HELD_REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PAUSE_EXPIRY_SWEEP_WINDOW_MS = 60 * 60 * 1000;
const PAUSE_EXPIRY_SWEEP_LIMIT = 50;

export interface HeldThreadRow {
  sender_type: string;
  content_type: string;
  content_text: string | null;
  created_at: string;
  message_id: string | null;
  reply_to_message_id?: string | null;
}

export function pauseStartedAt(row: BotPauseRow): Date | null {
  const starts: number[] = [];
  if (row.bot_paused_at) starts.push(new Date(row.bot_paused_at).getTime());
  if (row.bot_paused_until) {
    starts.push(
      new Date(row.bot_paused_until).getTime() - AGENT_REPLY_BOT_PAUSE_MS
    );
  }
  const valid = starts.filter((at) => Number.isFinite(at));
  return valid.length ? new Date(Math.min(...valid)) : null;
}

export function heldCustomerMessages(
  rows: HeldThreadRow[],
  pausedSince: Date,
  now: Date,
  max = HELD_REPLAY_MAX_MESSAGES,
  pausedUntil: Date | null = null
): HeldThreadRow[] {
  const earliest = Math.max(
    pausedSince.getTime(),
    now.getTime() - HELD_REPLAY_WINDOW_MS
  );
  const latest = pausedUntil ? pausedUntil.getTime() : Infinity;
  const ordered = rows
    .filter((row) => new Date(row.created_at).getTime() < latest)
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );
  let lastAnswer = -1;
  ordered.forEach((row, index) => {
    if (row.sender_type !== 'customer') lastAnswer = index;
  });
  return ordered
    .slice(lastAnswer + 1)
    .filter(
      (row) =>
        row.sender_type === 'customer' &&
        row.content_type === 'text' &&
        Boolean(row.message_id) &&
        Boolean(row.content_text?.trim()) &&
        new Date(row.created_at).getTime() >= earliest
    )
    .slice(-max);
}

export async function replayHeldInbound(
  accountId: string,
  conversationId: string,
  pausedSince: Date,
  now: Date = new Date(),
  pausedUntil: Date | null = null
): Promise<number> {
  const db = supabaseAdmin();
  const { data: conversation, error: conversationError } = await db
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (conversationError || !conversation) return 0;
  const row = conversation as ConversationRow &
    BotPauseRow & { group_id?: string | null };
  if (
    row.group_id ||
    !row.contact_id ||
    row.status === 'closed' ||
    isBotPausedRow(row, now)
  ) {
    return 0;
  }

  const since = new Date(now.getTime() - HELD_REPLAY_WINDOW_MS);
  const { data: rows, error: rowsError } = await db
    .from('messages')
    .select(
      'sender_type, content_type, content_text, created_at, message_id, reply_to_message_id'
    )
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
    .eq('private', false)
    .is('deleted_at', null)
    .neq('status', 'failed')
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false })
    .limit(200);
  if (rowsError) {
    console.error('[held-replay] thread lookup failed:', rowsError);
    return 0;
  }
  let held = heldCustomerMessages(
    (rows ?? []) as HeldThreadRow[],
    pausedSince,
    now,
    HELD_REPLAY_MAX_MESSAGES,
    pausedUntil
  );
  const { data: contact } = await db
    .from('contacts')
    .select('*')
    .eq('id', row.contact_id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!contact) return 0;
  const followUp =
    held.length === 0
      ? heldFollowUp((rows ?? []) as HeldThreadRow[], now, contact.name ?? '')
      : null;
  if (held.length === 0 && !followUp) return 0;

  const credentials = await sendCredentials(db, accountId);
  if (!credentials) return 0;
  const contactRecord = contact as ContactRow;
  const senderPhone = normalizePhone(contactRecord.phone);
  const ownerCheck = await checkIsAccountOwner(senderPhone, accountId);
  if (ownerCheck.isOwner) return 0;

  if (
    followUp &&
    (contact.do_not_contact ||
      contact.is_dead ||
      contact.is_archived ||
      contact.stop_asked_at ||
      (await hasUpcomingEvent(db, accountId, contactRecord.id, now)))
  ) {
    return 0;
  }
  if (followUp?.kind === 'replay') {
    if ((await resolveQuietPeriod(accountId, 'client', now)).isQuiet) {
      await createNotification({
        accountId,
        userId: contact.assigned_agent_id ?? credentials.userId,
        type: 'new_message',
        title: `${contactRecord.name || 'A client'} is waiting for a reply`,
        body: `They wrote: "${(followUp.row.content_text ?? '').trim().slice(0, 200)}". The bot did not answer because it is outside your sending hours.`,
        entityType: 'conversation',
        entityId: conversationId,
        link: `/inbox?c=${conversationId}`,
      });
      return 0;
    }
    held = [followUp.row];
  }
  if (followUp?.kind === 'call') {
    if (coversDate(contact.pitch_quiet_until, followUp.due)) return 0;
    const asked = await offerFollowUpCall({
      db,
      accountId,
      ownerUserId: credentials.userId,
      agentUserId: contact.assigned_agent_id ?? credentials.userId,
      contact: { id: contactRecord.id, name: contactRecord.name },
      conversationId,
      text: followUp.text,
      due: followUp.due,
      now,
    });
    console.log(
      `[held-replay] follow-up filed for ${conversationId}, client asked=${asked}`
    );
    return 0;
  }

  const quoted = await quotedMetaIds(db, accountId, conversationId, held);
  let replayed = 0;
  for (const line of held) {
    const messageId = line.message_id as string;
    const contentText = (line.content_text ?? '').trim();
    const payload: InboundChainPayload = {
      message: {
        id: messageId,
        from: senderPhone,
        timestamp: String(
          Math.floor(new Date(line.created_at).getTime() / 1000)
        ),
        type: 'text',
        text: { body: contentText },
        ...(line.reply_to_message_id && quoted.get(line.reply_to_message_id)
          ? { context: { id: quoted.get(line.reply_to_message_id) as string } }
          : {}),
      },
      configOwnerUserId: credentials.userId,
      phoneNumberId: credentials.phoneNumberId,
      senderPhone,
      contactWasCreated: false,
      contactRecord,
      conversation: row,
      contentText,
      interactiveReplyId: null,
      nfmResponseJson: null,
      routingUpdate: {},
      enquiryPropertyId: null,
      enquiryIsDeliberate: false,
      enquiryPropertyTitle: null,
      specificPropertyInterest: isDirectPropertyInterest(contentText),
      propertyReferenceNeedsAgent: false,
      isFirstInboundMessage: false,
      ownerCheck,
      replay: true,
    };
    try {
      await runSerializedInbound<InboundChainPayload>({
        accountId,
        conversationId,
        messageId,
        payload,
        handle: (next, info) =>
          handleInboundChain(next, info, accountId, credentials.accessToken),
        handleWithoutPayload: (deferredId) =>
          qualifyDeferredLine(
            deferredId,
            contactRecord,
            row,
            accountId,
            credentials.accessToken,
            credentials.phoneNumberId,
            credentials.userId
          ),
      });
      replayed += 1;
    } catch (err) {
      console.error(
        `[held-replay] replaying ${messageId} on ${conversationId} failed:`,
        err
      );
      break;
    }
  }
  console.log(
    `[held-replay] answered ${replayed}/${held.length} held message(s) on ${conversationId}`
  );
  return replayed;
}

function coversDate(until: string | null | undefined, due: Date): boolean {
  return Boolean(until) && new Date(until as string) >= due;
}

/** An event already on the calendar means somebody has arranged the next
 *  step. A failed lookup counts as one: asking twice is the worse miss. */
async function hasUpcomingEvent(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  now: Date
): Promise<boolean> {
  const { data, error } = await db
    .from('appointments')
    .select('id')
    .eq('account_id', accountId)
    .contains('contact_ids', [contactId])
    .eq('status', 'scheduled')
    .gte('start_time', now.toISOString())
    .limit(1);
  if (error) {
    console.error('[held-replay] calendar lookup failed:', error);
    return true;
  }
  return (data?.length ?? 0) > 0;
}

async function quotedMetaIds(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  held: HeldThreadRow[]
): Promise<Map<string, string>> {
  const parents = held
    .map((row) => row.reply_to_message_id)
    .filter((id): id is string => Boolean(id));
  const found = new Map<string, string>();
  if (parents.length === 0) return found;
  const { data, error } = await db
    .from('messages')
    .select('id, message_id')
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
    .in('id', parents);
  if (error) {
    console.error('[held-replay] quoted message lookup failed:', error);
    return found;
  }
  for (const row of data ?? []) {
    if (row.message_id) found.set(row.id as string, row.message_id as string);
  }
  return found;
}

async function sendCredentials(
  db: SupabaseClient,
  accountId: string
): Promise<{
  userId: string;
  phoneNumberId: string;
  accessToken: string;
} | null> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('user_id, phone_number_id, access_token')
    .eq('account_id', accountId)
    .limit(1)
    .maybeSingle();
  if (error || !data?.access_token || !data.phone_number_id) return null;
  try {
    return {
      userId: data.user_id as string,
      phoneNumberId: data.phone_number_id as string,
      accessToken: decrypt(data.access_token as string),
    };
  } catch (err) {
    console.error('[held-replay] access token unreadable:', err);
    return null;
  }
}

export async function resumeExpiredBotPauses(
  now: Date = new Date()
): Promise<{ resumed: number; replayed: number }> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('conversations')
    .select('id, account_id, bot_paused_until')
    .is('bot_paused_at', null)
    .lte('bot_paused_until', now.toISOString())
    .gt(
      'bot_paused_until',
      new Date(now.getTime() - PAUSE_EXPIRY_SWEEP_WINDOW_MS).toISOString()
    )
    .order('bot_paused_until', { ascending: true })
    .limit(PAUSE_EXPIRY_SWEEP_LIMIT);
  if (error) throw new Error(error.message);

  let resumed = 0;
  let replayed = 0;
  for (const expired of data ?? []) {
    const until = expired.bot_paused_until as string;
    const { data: claimed, error: claimError } = await db
      .from('conversations')
      .update({ bot_paused_until: null })
      .eq('id', expired.id)
      .eq('account_id', expired.account_id)
      .eq('bot_paused_until', until)
      .is('bot_paused_at', null)
      .select('id');
    if (claimError || !claimed?.length) continue;
    resumed += 1;
    const pausedSince = pauseStartedAt({ bot_paused_until: until });
    if (!pausedSince) continue;
    try {
      replayed += await replayHeldInbound(
        expired.account_id as string,
        expired.id as string,
        pausedSince,
        now,
        new Date(until)
      );
    } catch (err) {
      console.error(
        `[held-replay] resuming ${expired.id as string} failed:`,
        err
      );
    }
  }
  return { resumed, replayed };
}
