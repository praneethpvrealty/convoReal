// ============================================================
// The closing card — a deal at legal that has stopped moving.
//
// Migration 286 took deals at Token & Legal and Registration out of the
// follow-up radar, because silence there means the work moved to
// lawyers and the sub-registrar rather than that the lead went cold.
// That fixed the wrong message, but it left the deal watched by
// nothing — and a registration slips as often as a lead goes cold.
//
// So the closing card is the radar's sibling, with three deliberate
// differences:
//
//   * It clocks the JOURNEY ITEM's own stage movement, not WhatsApp
//     silence. A buyer who is on the phone to their lawyer daily is
//     silent on WhatsApp and not stalled at all; an item that has not
//     changed stage in a fortnight is stalled whatever the thread says.
//   * Its actions are the next stage, an update request, and a snooze.
//     There is no "mark cold" — a buyer mid-registration is not a cold
//     lead, and recording them as one corrupts the book.
//   * Its wording never calls the deal an enquiry and never offers to
//     close one. The enquiry check-in template does both, which is what
//     made it the wrong message to send here in the first place.
//
// The update request is free-form inside the buyer's 24-hour window
// and purchase_progress_notice outside it. It is never any of the
// enquiry templates: those assert an open enquiry awaiting a decision
// and offer "Close my enquiry", which is false once a token is paid
// and drops the listing's journey branch when tapped. Until that template is
// approved on the account the agent is told to call — a wrong message
// is worse than no message, which is the whole lesson here.
//
// closing_deal_nudges (migration 287) is the per-item state that keeps
// this from becoming spam.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays } from 'date-fns';

import { CLOSING_STAGE_KINDS } from '@/components/journey/shared';
import { isListingHidden } from '@/lib/moderation/listing-hold';
import { leadFirstName } from '@/lib/contacts/lead-placeholder';
import {
  collapseToParties,
  loadContactParties,
  partyDisplayName,
} from '@/lib/contacts/parties';
import { resolveConversation } from '@/lib/conversations/resolve';
import { resolveOwnerWhatsAppContact } from '@/lib/inventory/location-requests';
import { moveJourneyItem } from '@/lib/journey/move';
import { loadPastEnquiryContacts } from '@/lib/journey/past-enquiry';
import { createNotification } from '@/lib/notifications/create';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isWithinCustomerWindow } from '@/lib/whatsapp/customer-window';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { phonesMatch } from '@/lib/whatsapp/phone-utils';
import {
  buildPurchaseProgressParams,
  pickPurchaseProgressTemplate,
  PURCHASE_PROGRESS_TEMPLATE_NAME,
} from '@/lib/whatsapp/purchase-progress-template';
import {
  narrowToLanguage,
  resolveSendLanguage,
} from '@/lib/whatsapp/template-language';

export const CLOSING_ADVANCE_PREFIX = 'cls_next:';
export const CLOSING_ASK_PREFIX = 'cls_ask:';
export const CLOSING_SNOOZE_PREFIX = 'cls_snooze:';
export const CLOSING_CARD_HEADER = '🧾 *Closing in progress*';

/** No stage movement for this long and the deal is worth a card. Two
 *  weeks, not the radar's 48 hours: legal and registration move in
 *  weeks, and a card every other day would train the agent to ignore
 *  it. */
export const CLOSING_STALL_DAYS = 14;
export const CLOSING_SNOOZE_DAYS = 7;
/** A carded or asked-about deal is held out this long, so one stuck
 *  registration cannot occupy the run every day. */
export const CLOSING_RENUDGE_DAYS = 14;
export const CLOSING_MAX_PER_RUN = 3;

/** Meta's cap on a reply button's title. */
const BUTTON_TITLE_MAX = 20;

const DAY_MS = 24 * 3_600_000;

export interface ClosingAction {
  action: 'advance' | 'ask' | 'snooze';
  itemId: string;
}

export function parseClosingReply(
  replyId: string | null | undefined
): ClosingAction | null {
  const id = (replyId || '').trim();
  const prefixes = [
    [CLOSING_ADVANCE_PREFIX, 'advance'],
    [CLOSING_ASK_PREFIX, 'ask'],
    [CLOSING_SNOOZE_PREFIX, 'snooze'],
  ] as const;
  for (const [prefix, action] of prefixes) {
    if (!id.startsWith(prefix)) continue;
    const itemId = id.slice(prefix.length);
    if (!itemId) return null;
    return { action, itemId };
  }
  return null;
}

export interface ClosingDeal {
  itemId: string;
  contactId: string;
  name: string | null;
  phone: string;
  assignedAgentUserId: string | null;
  propertyTitle: string | null;
  stageName: string;
  /** The stage this item would move to. Null at the end of the board. */
  nextStageName: string | null;
  daysStalled: number;
  /** Set when the property is being bought by several people together.
   *  One card covers the deal; the addressed contact is still `name`. */
  partyName?: string | null;
}

/** The advance button is labelled with the stage it moves to, so the
 *  agent reads "✅ Registration" rather than a generic verb. Sliced by
 *  code point — a custom stage name may carry an emoji of its own. */
export function closingAdvanceButtonTitle(nextStageName: string): string {
  const label = `✅ ${nextStageName}`;
  const chars = [...label];
  if (chars.length <= BUTTON_TITLE_MAX) return label;
  return `${chars.slice(0, BUTTON_TITLE_MAX - 1).join('')}…`;
}

export function buildClosingCardBody(deal: ClosingDeal): string {
  const stalled = `${deal.daysStalled} day${deal.daysStalled === 1 ? '' : 's'}`;
  return [
    CLOSING_CARD_HEADER,
    ...(deal.partyName
      ? [
          `👥 ${deal.partyName}`,
          `↳ we'd message ${deal.name || deal.phone} · ${deal.phone}`,
        ]
      : [`👤 ${deal.name || deal.phone} · ${deal.phone}`]),
    ...(deal.propertyTitle ? [`🏠 ${deal.propertyTitle}`] : []),
    `At *${deal.stageName}* — no movement for ${stalled}.`,
    '',
    [
      deal.nextStageName
        ? `Tap *${deal.nextStageName}* once that step is done.`
        : null,
      'Ask for update messages them if their 24-hour window is open.',
      `Snooze brings this back in ${CLOSING_SNOOZE_DAYS} days.`,
    ]
      .filter(Boolean)
      .join(' '),
  ].join('\n');
}

/** What the bot asks the buyer. Never calls the deal an enquiry, never
 *  asks whether they are still interested, and never offers to close
 *  anything — they are buying it, the question is only where the
 *  paperwork stands. */
export function buildClosingAskText(
  leadName: string | null | undefined,
  propertyTitle: string | null | undefined
): string {
  const first = leadFirstName(leadName);
  const greeting = first ? `Hi ${first}!` : 'Hi!';
  const subject = propertyTitle ? `*${propertyTitle}*` : 'your purchase';
  return `${greeting} Checking in on ${subject} — how is the paperwork going at your end? If anything is waiting on us, tell us here and we'll chase it up.`;
}

interface StageRow {
  id: string;
  name: string;
  position: number;
  stage_kind: string;
}

interface ItemRow {
  id: string;
  contact_id: string;
  property_id: string;
  stage_id: string;
  updated_at: string;
}

async function loadStages(
  db: SupabaseClient,
  accountId: string
): Promise<StageRow[]> {
  const { data } = await db
    .from('journey_stages')
    .select('id, name, position, stage_kind')
    .eq('account_id', accountId)
    .not('pipeline_stage_id', 'is', null)
    .order('position');
  return (data ?? []) as StageRow[];
}

/**
 * The stalled closing deals this account should be carded about right
 * now: an active journey item on a closing stage, no stage movement
 * past the threshold, not snoozed, not carded within the re-nudge
 * window. Longest stalled first, capped.
 */
export async function gatherClosingDeals(
  db: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<ClosingDeal[]> {
  const stages = await loadStages(db, accountId);
  const closingIds = stages
    .filter((s) => CLOSING_STAGE_KINDS.includes(s.stage_kind as never))
    .map((s) => s.id);
  if (!closingIds.length) return [];

  const { data: itemRows } = await db
    .from('journey_items')
    .select('id, contact_id, property_id, stage_id, updated_at')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .in('stage_id', closingIds);
  const items = (itemRows ?? []) as ItemRow[];
  if (!items.length) return [];

  const cutoff = now.getTime() - CLOSING_STALL_DAYS * DAY_MS;
  const stalled = items.filter(
    (i) => new Date(i.updated_at).getTime() <= cutoff
  );
  if (!stalled.length) return [];

  // Every `.in()` below is bounded by the account's in-flight deals —
  // items sitting on a closing stage, which is a handful even for a
  // busy brokerage, not a list that grows with account history.
  const { data: nudges } = await db
    .from('closing_deal_nudges')
    .select('item_id, last_nudged_at, snoozed_until')
    .eq('account_id', accountId)
    .in(
      'item_id',
      stalled.map((i) => i.id)
    );
  const held = new Set<string>();
  const renudgeCutoff = now.getTime() - CLOSING_RENUDGE_DAYS * DAY_MS;
  for (const n of nudges ?? []) {
    const snoozed =
      n.snoozed_until && new Date(n.snoozed_until).getTime() > now.getTime();
    const recent =
      n.last_nudged_at && new Date(n.last_nudged_at).getTime() > renudgeCutoff;
    if (snoozed || recent) held.add(n.item_id);
  }
  const candidates = stalled.filter((i) => !held.has(i.id));
  if (!candidates.length) return [];

  const { data: contactRows } = await db
    .from('contacts')
    .select('id, name, phone, assigned_agent_id')
    .eq('account_id', accountId)
    .in('id', [...new Set(candidates.map((c) => c.contact_id))]);
  const contacts = new Map(
    (
      (contactRows ?? []) as {
        id: string;
        name: string | null;
        phone: string | null;
        assigned_agent_id: string | null;
      }[]
    ).map((c) => [c.id, c])
  );

  // A couple buying one property has two journey items on it, so two
  // stalled deals that are really one. Collapse to the party before the
  // cap, or a single stuck registration eats two of the three cards.
  const parties = await loadContactParties(db, accountId);
  const due = collapseToParties(
    candidates.filter((i) => contacts.get(i.contact_id)?.phone),
    (i) => i.contact_id,
    parties,
    // Scoped by property: a couple can be closing on one flat and still
    // buying another, and those are two deals however many people sign.
    (i) => i.property_id
  )
    // Oldest stage movement first — the deal that has been still the
    // longest is the one most likely to have quietly died.
    .sort((a, b) => a.row.updated_at.localeCompare(b.row.updated_at))
    .slice(0, CLOSING_MAX_PER_RUN);
  if (!due.length) return [];

  const { data: propertyRows } = await db
    .from('properties')
    .select('id, title')
    .eq('account_id', accountId)
    .in(
      'id',
      due.map(({ row }) => row.property_id)
    );
  const titles = new Map(
    ((propertyRows ?? []) as { id: string; title: string }[]).map((p) => [
      p.id,
      p.title,
    ])
  );

  return due.map(({ row: item, party, alsoInvolved }) => {
    const contact = contacts.get(item.contact_id);
    const idx = stages.findIndex((s) => s.id === item.stage_id);
    const memberNames = party
      ? [
          contact?.name ?? '',
          ...alsoInvolved.map((o) => contacts.get(o.contact_id)?.name ?? ''),
        ]
      : [];
    return {
      itemId: item.id,
      contactId: item.contact_id,
      name: contact?.name ?? null,
      phone: contact?.phone as string,
      assignedAgentUserId: contact?.assigned_agent_id ?? null,
      partyName: partyDisplayName(party, memberNames),
      propertyTitle: titles.get(item.property_id) ?? null,
      stageName: stages[idx]?.name ?? 'closing',
      nextStageName: idx >= 0 ? (stages[idx + 1]?.name ?? null) : null,
      daysStalled: Math.max(
        1,
        Math.floor(
          (now.getTime() - new Date(item.updated_at).getTime()) / DAY_MS
        )
      ),
    };
  });
}

async function stampNudgeState(
  db: SupabaseClient,
  accountId: string,
  itemId: string,
  patch: { last_nudged_at?: string; snoozed_until?: string | null }
): Promise<void> {
  await db.from('closing_deal_nudges').upsert(
    {
      account_id: accountId,
      item_id: itemId,
      ...patch,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'account_id,item_id' }
  );
}

/**
 * The cron's other half: for every connected Official-API account, card
 * the routed agent about each stalled closing deal. Idempotent day to
 * day — the last_nudged_at stamp holds a carded deal out for a
 * fortnight.
 */
export async function sendClosingDealNudges(
  now: Date = new Date()
): Promise<{ accounts: number; nudges: number }> {
  const admin = supabaseAdmin();
  const { data: configs } = await admin
    .from('whatsapp_config')
    .select('account_id, user_id')
    .eq('integration_type', 'official_api')
    .eq('status', 'connected');

  let accounts = 0;
  let nudges = 0;
  for (const config of configs ?? []) {
    const accountId = config.account_id as string;
    try {
      const deals = await gatherClosingDeals(admin, accountId, now);
      if (!deals.length) continue;
      accounts += 1;

      for (const deal of deals) {
        const agentUserId =
          deal.assignedAgentUserId || (config.user_id as string);
        const agent = await resolveOwnerWhatsAppContact(
          admin,
          accountId,
          agentUserId
        );
        if (!agent) continue;

        const result = await sendWhatsAppMessageAndPersist({
          accountId,
          userId: agentUserId,
          ...(agent.contactId
            ? { contactId: agent.contactId }
            : { toPhone: agent.phone }),
          kind: 'interactive',
          senderType: 'bot',
          interactiveType: 'buttons',
          interactiveBody: buildClosingCardBody(deal),
          interactiveButtons: [
            ...(deal.nextStageName
              ? [
                  {
                    id: `${CLOSING_ADVANCE_PREFIX}${deal.itemId}`,
                    title: closingAdvanceButtonTitle(deal.nextStageName),
                  },
                ]
              : []),
            {
              id: `${CLOSING_ASK_PREFIX}${deal.itemId}`,
              title: '📄 Ask for update',
            },
            {
              id: `${CLOSING_SNOOZE_PREFIX}${deal.itemId}`,
              title: `⏰ Snooze ${CLOSING_SNOOZE_DAYS} days`,
            },
          ],
        });
        if (!result.success) continue;
        nudges += 1;
        await stampNudgeState(admin, accountId, deal.itemId, {
          last_nudged_at: now.toISOString(),
        });
      }
    } catch (err) {
      console.error(`[closing-nudges] account ${accountId} failed:`, err);
    }
  }
  return { accounts, nudges };
}

/**
 * Acts on a closing-card tap. Same contract as the radar's handler: the
 * tap arrives in the AGENT's thread, every action operates on the
 * journey item, and true means consumed — the tap must never fall
 * through to the owner chatbot underneath it.
 */
export async function handleClosingReply(
  action: ClosingAction,
  accountId: string,
  configOwnerUserId: string,
  agentThread: { contactId: string; conversationId: string }
): Promise<boolean> {
  const admin = supabaseAdmin();

  const { data: itemData } = await admin
    .from('journey_items')
    .select('id, contact_id, property_id, stage_id, status')
    .eq('id', action.itemId)
    .eq('account_id', accountId)
    .maybeSingle();
  const item = itemData as (ItemRow & { status: string }) | null;
  if (!item) return false;

  const confirmToAgent = async (text: string) => {
    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId: agentThread.contactId,
      conversationId: agentThread.conversationId,
      kind: 'text',
      senderType: 'bot',
      text,
    });
  };

  if (item.status !== 'active') {
    await confirmToAgent(
      '🗂 That deal is no longer on the journey board, so nothing was changed.'
    );
    return true;
  }

  if (action.action === 'snooze') {
    await stampNudgeState(admin, accountId, action.itemId, {
      snoozed_until: addDays(new Date(), CLOSING_SNOOZE_DAYS).toISOString(),
    });
    await confirmToAgent(
      `⏰ Snoozed — this deal comes back in ${CLOSING_SNOOZE_DAYS} days.`
    );
    return true;
  }

  const { data: contact } = await admin
    .from('contacts')
    .select('id, name, phone')
    .eq('id', item.contact_id)
    .eq('account_id', accountId)
    .maybeSingle();
  const lead = contact as {
    id: string;
    name: string | null;
    phone: string | null;
  } | null;
  const who = lead?.name || lead?.phone || 'this buyer';

  if (action.action === 'advance') {
    const stages = await loadStages(admin, accountId);
    const idx = stages.findIndex((s) => s.id === item.stage_id);
    const next = idx >= 0 ? stages[idx + 1] : undefined;
    if (!next) {
      await confirmToAgent(
        `🏁 ${who} is already on the last stage of the board — nothing further to move to.`
      );
      return true;
    }
    // The same move the journey page makes: the deal follows, the
    // closing record opens, the listing's status follows. A WhatsApp
    // reply cannot price the brokerage, so the record opens unpriced.
    const moved = await moveJourneyItem(
      { supabase: admin, accountId, userId: configOwnerUserId },
      {
        itemId: item.id,
        stageId: next.id,
        eventType: 'advanced',
        brokerage: null,
        requireBrokerage: false,
        reason: 'Agent advanced the deal from the closing card',
        source: 'web',
      }
    );
    if (!moved.ok) {
      console.error('[closing-nudges] advance failed:', moved.error);
      await confirmToAgent(
        `⚠️ Could not move ${who} to *${next.name}*: ${moved.error}`
      );
      return true;
    }
    await confirmToAgent(
      `✅ Moved ${who} to *${next.name}*. The stall clock restarts from today.`
    );
    return true;
  }

  if (!lead?.phone) {
    await confirmToAgent(
      `⚠️ ${who} has no WhatsApp number on file — open the contact to add one.`
    );
    return true;
  }

  const { conversation } = await resolveConversation<{ id: string }>(admin, {
    accountId,
    contactId: lead.id,
    userId: configOwnerUserId,
    columns: 'id',
  });
  if (!conversation) return false;

  const { data: lastCustomer } = await admin
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: property } = await admin
    .from('properties')
    .select('id, title, moderation_hold_at')
    .eq('id', item.property_id)
    .eq('account_id', accountId)
    .maybeSingle();
  const propertyTitle = isListingHidden(property)
    ? null
    : ((property as { title?: string | null } | null)?.title ?? null);

  // Outside the window this needs purchase_progress_notice, and NOT
  // any of the enquiry templates: those assert an open enquiry awaiting
  // a decision and offer to close it, which is false once a token is
  // paid and destructive when tapped. Until the account has that
  // template approved there is no honest send, so the agent is told to
  // call rather than handed a wrong message.
  if (!isWithinCustomerWindow(lastCustomer?.created_at)) {
    const stageName = await currentStageName(admin, accountId, item.stage_id);
    const sentTemplate = await sendPurchaseProgressTemplate({
      db: admin,
      accountId,
      userId: configOwnerUserId,
      contactId: lead.id,
      conversationId: conversation.id,
      contactName: lead.name,
      propertyTitle,
      stageName,
    });
    if (!sentTemplate) {
      await confirmToAgent(
        `📵 ${who}'s 24-hour window is closed and the *Purchase progress* template isn't approved on this account yet — give them a call instead. Settings → Templates submits it.`
      );
      return true;
    }
    await stampNudgeState(admin, accountId, action.itemId, {
      snoozed_until: addDays(new Date(), CLOSING_RENUDGE_DAYS).toISOString(),
    });
    await confirmToAgent(`✅ Asked ${who} where the paperwork stands.`);
    return true;
  }

  const result = await sendWhatsAppMessageAndPersist({
    accountId,
    userId: configOwnerUserId,
    contactId: lead.id,
    conversationId: conversation.id,
    kind: 'text',
    senderType: 'bot',
    text: buildClosingAskText(lead.name, propertyTitle),
  });

  if (result.success) {
    await stampNudgeState(admin, accountId, action.itemId, {
      snoozed_until: addDays(new Date(), CLOSING_RENUDGE_DAYS).toISOString(),
    });
    await confirmToAgent(`✅ Asked ${who} where the paperwork stands.`);
  } else {
    await confirmToAgent(
      `⚠️ Couldn't reach ${who} on WhatsApp — open the thread to follow up by hand.`
    );
  }
  return true;
}

/**
 * A buyer's tap on purchase_progress_notice. Logs what they said
 * against their closing journey item and tells the agent, rather than
 * routing them into the enquiry timeline flow the other check-in
 * buttons feed — this reader is not deciding anything, they are
 * reporting where the paperwork stands.
 *
 * Returns false when the contact has no closing deal, so an old tap
 * falls through to the normal inbound handling rather than being
 * silently swallowed.
 */
export async function handlePurchaseProgressReply(args: {
  accountId: string;
  ownerUserId: string;
  contact: { id: string; name: string | null };
  conversationId: string;
  onTrack: boolean;
}): Promise<boolean> {
  const admin = supabaseAdmin();
  const pastEnquiry = await loadPastEnquiryContacts(admin, args.accountId);
  const stageName = pastEnquiry.get(args.contact.id);
  if (!stageName) return false;

  const { data: itemRows } = await admin
    .from('journey_items')
    .select('id, property_id')
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contact.id)
    .eq('status', 'active');
  const item = ((itemRows ?? []) as { id: string }[])[0];
  if (!item) return false;

  const answer = args.onTrack
    ? 'Buyer says the paperwork is on track'
    : 'Buyer says something is pending';
  const { error: evError } = await admin.from('journey_events').insert({
    account_id: args.accountId,
    item_id: item.id,
    event_type: 'client_response',
    reason: `${answer} (tapped on the purchase-progress check-in)`,
  });
  if (evError)
    console.error('[closing-nudges] progress event failed:', evError.message);

  const { data: contactRow } = await admin
    .from('contacts')
    .select('assigned_agent_id')
    .eq('id', args.contact.id)
    .eq('account_id', args.accountId)
    .maybeSingle();
  const agentUserId =
    (contactRow as { assigned_agent_id?: string | null } | null)
      ?.assigned_agent_id || args.ownerUserId;
  const who = args.contact.name || 'A buyer';
  await createNotification({
    accountId: args.accountId,
    userId: agentUserId,
    type: 'new_message',
    title: args.onTrack
      ? `🧾 ${who}: paperwork on track`
      : `🧾 ${who}: something is pending`,
    body: `${stageName} — ${answer.toLowerCase()}.`,
    entityType: 'contact',
    entityId: args.contact.id,
    link: `/journey?contact=${args.contact.id}`,
    channels: { inApp: true, push: true, whatsapp: false },
  });

  await sendWhatsAppMessageAndPersist({
    accountId: args.accountId,
    userId: args.ownerUserId,
    contactId: args.contact.id,
    conversationId: args.conversationId,
    kind: 'text',
    senderType: 'bot',
    text: args.onTrack
      ? '👍 Thank you — noted. We will keep an eye on it from our side too.'
      : "👍 Thank you for telling us. We're on it — someone from the team will call you shortly.",
  });
  return true;
}

async function currentStageName(
  db: SupabaseClient,
  accountId: string,
  stageId: string
): Promise<string | null> {
  const { data } = await db
    .from('journey_stages')
    .select('name')
    .eq('id', stageId)
    .eq('account_id', accountId)
    .maybeSingle();
  return (data as { name?: string | null } | null)?.name ?? null;
}

/** The closed-window path: the approved purchase-progress template.
 *  False when no approved row exists or the send fails — the caller
 *  tells the agent to call rather than substituting another template. */
async function sendPurchaseProgressTemplate(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  contactName: string | null;
  propertyTitle: string | null;
  stageName: string | null;
}): Promise<boolean> {
  const { db, accountId } = args;
  type Row = {
    name: string;
    language?: string | null;
    status?: string | null;
    category?: string | null;
    body_text: string;
  };
  const language = await resolveSendLanguage(db, accountId, args.contactId);
  const { data: rows } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', PURCHASE_PROGRESS_TEMPLATE_NAME);
  const template = pickPurchaseProgressTemplate(
    narrowToLanguage((rows ?? []) as Row[], language)
  );
  if (!template) return false;

  const { data: account } = await db
    .from('accounts')
    .select('name')
    .eq('id', accountId)
    .maybeSingle();

  const params = buildPurchaseProgressParams(
    args.contactName,
    (account as { name?: string | null } | null)?.name ?? null,
    args.propertyTitle || 'your purchase',
    args.stageName
  );

  const result = await sendWhatsAppMessageAndPersist({
    accountId,
    userId: args.userId,
    contactId: args.contactId,
    conversationId: args.conversationId,
    kind: 'template',
    senderType: 'bot',
    templateName: template.name,
    templateLanguage: (template as Row).language || 'en_US',
    templateParams: [...params],
    messageParams: { body: [...params] },
    templateRow: template,
    text: resolveBodyText((template as Row).body_text, [...params]),
  });
  return result.success;
}

function resolveBodyText(body: string, params: string[]): string {
  return (body || '').replace(/\{\{(\d+)\}\}/g, (_, n) => {
    return params[Number(n) - 1] ?? '';
  });
}

const CONTACT_LINE = '👤 ';
const PARTY_CONTACT_LINE = '↳ ';
const PROPERTY_LINE = '🏠 ';
const NOTE_REASON_MAX = 500;

export interface ClosingCardSubject {
  phone: string;
  propertyTitle: string | null;
}

/** Who and what a closing card was about, read back from its own body.
 *  The card is the only thing a quote-reply names, and its buttons are
 *  not stored with the message, so the lines buildClosingCardBody
 *  writes are what identify the deal. */
export function parseClosingCardSubject(
  body: string | null | undefined
): ClosingCardSubject | null {
  if (!body || !body.includes(CLOSING_CARD_HEADER)) return null;
  const lines = body.split('\n').map((line) => line.trim());
  const contactLine =
    lines.find((line) => line.startsWith(PARTY_CONTACT_LINE)) ??
    lines.find((line) => line.startsWith(CONTACT_LINE));
  if (!contactLine) return null;
  const sep = contactLine.lastIndexOf(' · ');
  if (sep < 0) return null;
  const phone = contactLine.slice(sep + 3).trim();
  if (phone.replace(/\D/g, '').length < 7) return null;
  const titleLine = lines.find((line) => line.startsWith(PROPERTY_LINE));
  const propertyTitle = titleLine
    ? titleLine.slice(PROPERTY_LINE.length).trim() || null
    : null;
  return { phone, propertyTitle };
}

interface QuotedClosingDeal {
  itemId: string;
  contactId: string;
  contactName: string | null;
  propertyTitle: string | null;
  nextStageName: string | null;
}

async function findQuotedClosingDeal(
  db: SupabaseClient,
  accountId: string,
  subject: ClosingCardSubject
): Promise<QuotedClosingDeal | null> {
  const stages = await loadStages(db, accountId);
  const closingIds = stages
    .filter((s) => CLOSING_STAGE_KINDS.includes(s.stage_kind as never))
    .map((s) => s.id);
  if (!closingIds.length) return null;

  const digits = subject.phone.replace(/\D/g, '');
  const { data: contactRows } = await db
    .from('contacts')
    .select('id, name, phone')
    .eq('account_id', accountId)
    .like('phone', `%${digits.slice(-8)}`);
  const contacts = (
    (contactRows ?? []) as { id: string; name: string | null; phone: string }[]
  ).filter((c) => c.phone && phonesMatch(c.phone, digits));
  if (!contacts.length) return null;

  const { data: itemRows } = await db
    .from('journey_items')
    .select('id, contact_id, property_id, stage_id')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .in('stage_id', closingIds)
    .in(
      'contact_id',
      contacts.map((c) => c.id)
    );
  const items = (itemRows ?? []) as Omit<ItemRow, 'updated_at'>[];
  if (!items.length) return null;

  const { data: propertyRows } = await db
    .from('properties')
    .select('id, title')
    .eq('account_id', accountId)
    .in('id', [...new Set(items.map((i) => i.property_id))]);
  const titles = new Map(
    ((propertyRows ?? []) as { id: string; title: string | null }[]).map(
      (p) => [p.id, p.title]
    )
  );
  const matching =
    items.length > 1 && subject.propertyTitle
      ? items.filter(
          (i) =>
            (titles.get(i.property_id) || '').trim() === subject.propertyTitle
        )
      : items;
  if (matching.length !== 1) return null;

  const item = matching[0];
  const idx = stages.findIndex((s) => s.id === item.stage_id);
  return {
    itemId: item.id,
    contactId: item.contact_id,
    contactName: contacts.find((c) => c.id === item.contact_id)?.name ?? null,
    propertyTitle: titles.get(item.property_id) ?? null,
    nextStageName: idx >= 0 ? (stages[idx + 1]?.name ?? null) : null,
  };
}

/**
 * The agent's own words typed against a closing card ("Legal done →
 * agreement next"). The card already names the deal, so the text is a
 * note on that journey item — never a forwarded client reply to be
 * matched against the book, which is what it used to be read as, and
 * never a message to the buyer. True means consumed.
 */
export async function handleQuotedClosingNote(args: {
  accountId: string;
  configOwnerUserId: string;
  agentThread: { contactId: string; conversationId: string };
  contextId: string;
  text: string;
}): Promise<boolean> {
  const note = args.text.trim();
  if (!note) return false;
  const admin = supabaseAdmin();

  const { data: quoted } = await admin
    .from('messages')
    .select('content_text')
    .eq('conversation_id', args.agentThread.conversationId)
    .eq('message_id', args.contextId)
    .eq('sender_type', 'bot')
    .maybeSingle();
  const subject = parseClosingCardSubject(
    (quoted as { content_text?: string | null } | null)?.content_text
  );
  if (!subject) return false;

  const replyToAgent = async (text: string) => {
    await sendWhatsAppMessageAndPersist({
      accountId: args.accountId,
      userId: args.configOwnerUserId,
      contactId: args.agentThread.contactId,
      conversationId: args.agentThread.conversationId,
      kind: 'text',
      senderType: 'bot',
      text,
    });
  };

  const deal = await findQuotedClosingDeal(admin, args.accountId, subject);
  if (!deal) {
    await replyToAgent(
      "🗂 I couldn't find that deal on the closing board any more, so the note wasn't saved. Add it from the contact in the app."
    );
    return true;
  }

  const { error: evError } = await admin.from('journey_events').insert({
    account_id: args.accountId,
    item_id: deal.itemId,
    event_type: 'client_response',
    reason: `Agent update: ${note}`.slice(0, NOTE_REASON_MAX),
    created_by: args.configOwnerUserId,
  });
  if (evError)
    console.error('[closing-nudges] note event failed:', evError.message);

  const { error: noteError } = await admin.from('contact_notes').insert({
    contact_id: deal.contactId,
    account_id: args.accountId,
    user_id: args.configOwnerUserId,
    note_text: `🧾 ${deal.propertyTitle || 'Closing'}: "${note}"`,
  });
  if (noteError)
    console.error('[closing-nudges] contact note failed:', noteError.message);

  await stampNudgeState(admin, args.accountId, deal.itemId, {
    last_nudged_at: new Date().toISOString(),
  });

  const who = deal.contactName || subject.phone;
  await replyToAgent(
    `📝 Noted on ${who}'s deal` +
      (deal.propertyTitle ? ` — ${deal.propertyTitle}` : '') +
      `:\n_"${note}"_` +
      (deal.nextStageName
        ? `\n\nTap ✅ ${deal.nextStageName} on the card once that step is done.`
        : '')
  );
  return true;
}
