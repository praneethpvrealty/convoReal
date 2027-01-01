// ============================================================
// The follow-up radar — quiet HOT leads, delivered as a card.
//
// The Today page already lists hot leads gone quiet, but a panel only
// works on the day the agent opens it. A ₹5-10 Cr lead who said "we
// can talk whenever" went six days unanswered that way. The daily cron
// (/api/cron/follow-up-nudges) now sends the assigned agent a WhatsApp
// card per quiet lead with its actions as reply buttons on the message
// itself — the same shape as the enquiry card, because that shape is
// what gets acted on:
//
//   💬 Check in        — the bot nudges the lead: free-form inside their
//                        24-hour window, the approved enquiry_checkin
//                        template outside it.
//   🤔 Still considering — keep the lead HOT and check again in a week.
//   ❄️ Mark cold        — closes the enquiry on the carded listing only.
//                        The lead stays HOT while any other enquiry is
//                        open; it goes COLD only when that was the last.
//
// follow_up_nudges (migration 272) is the per-lead state that keeps
// this from becoming spam: never more than one card per lead per
// FOLLOWUP_RENUDGE_DAYS, and snoozes are honoured. Cards no longer
// offer Snooze 3 days; fup_snooze taps from older cards still work.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays } from 'date-fns';

import type { Property } from '@/types';
import { isListingHidden } from '@/lib/moderation/listing-hold';
import type { InteractiveButton } from '@/lib/whatsapp/meta-api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { resolveOwnerWhatsAppContact } from '@/lib/inventory/location-requests';
import { resolveConversation } from '@/lib/conversations/resolve';
import { isWithinCustomerWindow } from '@/lib/whatsapp/customer-window';
import { leadFirstName } from '@/lib/contacts/lead-placeholder';
import {
  collapseToParties,
  loadContactParties,
  partyDisplayName,
  partyLastTouch,
} from '@/lib/contacts/parties';
import { loadPastEnquiryContacts } from '@/lib/journey/past-enquiry';
import { PAST_ENQUIRY_STAGE_KINDS } from '@/components/journey/shared';
import { describeEnquiredProperty } from '@/lib/whatsapp/enquiry-notice-template';
import {
  buildJourneyCheckinParams,
  JOURNEY_CHECKIN_TEMPLATE_NAMES,
  journeyCheckinUrlSuffix,
  pickJourneyCheckinTemplate,
} from '@/lib/whatsapp/journey-checkin-template';
import {
  buildRequirementReviewParams,
  pickRequirementReviewTemplate,
  REQUIREMENT_REVIEW_TEMPLATE_NAMES,
} from '@/lib/whatsapp/requirement-review-template';
import {
  narrowToLanguage,
  resolveSendLanguage,
} from '@/lib/whatsapp/template-language';
import {
  closePropertyEnquiry,
  enquiryLabel,
  loadOpenEnquiries,
  type OpenEnquiry,
} from '@/lib/whatsapp/enquiry-review';

export const FOLLOWUP_CHECKIN_PREFIX = 'fup_checkin:';
export const FOLLOWUP_CONSIDERING_PREFIX = 'fup_considering:';
export const FOLLOWUP_SNOOZE_PREFIX = 'fup_snooze:';
export const FOLLOWUP_COLD_PREFIX = 'fup_cold:';
export const FOLLOWUP_NO_LISTING = 'none';

export const FOLLOWUP_SILENCE_HOURS = 48;
export const FOLLOWUP_SNOOZE_DAYS = 3;
export const FOLLOWUP_CONSIDERING_DAYS = 7;
/** A check-in or an untouched card both hold the lead out of the radar
 *  this long, so the same person is never nudged about twice a week. */
export const FOLLOWUP_RENUDGE_DAYS = 7;
/** Cards per account per run — past this the agent should be working
 *  the inbox, not archiving cards. */
export const FOLLOWUP_MAX_PER_RUN = 3;
/** Check-in templates a lead may be sent without answering before the
 *  radar stops carding them. */
export const FOLLOWUP_MAX_UNANSWERED_CHECKINS = 3;

const FOLLOWUP_BUYER_CLASSIFICATIONS = ['Buyer', 'Owner & Buyer'];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface FollowUpAction {
  action: 'checkin' | 'considering' | 'snooze' | 'cold';
  contactId: string;
  /** The listing the card named, so the tap acts on that listing even
   *  if the lead's latest enquiry moves elsewhere before the tap. Null
   *  when the card named no listing; absent on a card sent before cards
   *  carried it. */
  propertyId?: string | null;
}

export function parseFollowUpReply(
  replyId: string | null | undefined
): FollowUpAction | null {
  const id = (replyId || '').trim();
  const prefixes = [
    [FOLLOWUP_CHECKIN_PREFIX, 'checkin'],
    [FOLLOWUP_CONSIDERING_PREFIX, 'considering'],
    [FOLLOWUP_SNOOZE_PREFIX, 'snooze'],
    [FOLLOWUP_COLD_PREFIX, 'cold'],
  ] as const;
  for (const [prefix, action] of prefixes) {
    if (!id.startsWith(prefix)) continue;
    const [contactId, propertyId] = id.slice(prefix.length).split(':');
    if (!contactId) return null;
    if (propertyId === FOLLOWUP_NO_LISTING) {
      return { action, contactId, propertyId: null };
    }
    return propertyId
      ? { action, contactId, propertyId }
      : { action, contactId };
  }
  return null;
}

export interface FollowUpLead {
  contactId: string;
  name: string | null;
  phone: string;
  assignedAgentUserId: string | null;
  daysSilent: number;
  propertyId?: string | null;
  propertyTitle: string | null;
  /** Set when this lead buys with others — a couple, or colleagues from
   *  one firm. The card names the party and the actions still operate on
   *  the contact we address. */
  partyName?: string | null;
  /** Every member of the party, including the addressed contact. Empty
   *  for a lead who buys alone. */
  partyContactIds?: string[];
}

export function buildFollowUpCardBody(lead: FollowUpLead): string {
  // With a party the headline is the deal, and the line below says who
  // the check-in would actually reach — an agent must never tap Check
  // in wondering which of the two people gets the message.
  const who = lead.partyName
    ? [
        `👥 ${lead.partyName}`,
        `↳ we'd message ${lead.name || lead.phone} · ${lead.phone}`,
      ]
    : [`👤 ${lead.name || lead.phone} · ${lead.phone}`];
  return [
    '⏰ *Follow-up due*',
    ...who,
    ...(lead.propertyTitle ? [`🏠 ${lead.propertyTitle}`] : []),
    `Hot lead — quiet for ${lead.daysSilent} day${lead.daysSilent === 1 ? '' : 's'}.`,
    '',
    `Check in messages the client. Still considering keeps the lead hot and checks again in ${FOLLOWUP_CONSIDERING_DAYS} days.`,
  ].join('\n');
}

export function buildFollowUpActionButtons(
  lead: FollowUpLead
): InteractiveButton[] {
  return [
    {
      id: `${FOLLOWUP_CHECKIN_PREFIX}${lead.contactId}:${lead.propertyId || FOLLOWUP_NO_LISTING}`,
      title: '💬 Check in',
    },
    {
      id: `${FOLLOWUP_CONSIDERING_PREFIX}${lead.contactId}:${lead.propertyId || FOLLOWUP_NO_LISTING}`,
      title: '🤔 Still considering',
    },
    ...(lead.propertyId && !lead.propertyTitle
      ? []
      : [
          {
            id: `${FOLLOWUP_COLD_PREFIX}${lead.contactId}:${lead.propertyId || FOLLOWUP_NO_LISTING}`,
            title: '❄️ Mark cold',
          },
        ]),
  ];
}

/** What the bot says to the lead when the agent taps Check in inside
 *  the 24-hour window. Outside it, the approved template asks the same
 *  question. */
export function buildFollowUpCheckinText(
  leadName: string | null | undefined,
  propertyTitle: string | null | undefined
): string {
  const first = leadFirstName(leadName);
  const greeting = first ? `Hi ${first}!` : 'Hi!';
  const subject = propertyTitle ? `*${propertyTitle}*` : 'your property search';
  return `${greeting} Just checking in on ${subject} — where do you stand? If you'd like to talk it over or plan a visit, reply here and we'll set it up.`;
}

export interface ClosedWindowFollowUpTemplateRow {
  name: string;
  language?: string | null;
  status?: string | null;
  category?: string | null;
  body_text: string;
}

export type ClosedWindowFollowUpTemplate = {
  kind: 'journey_checkin' | 'requirement_review';
  template: ClosedWindowFollowUpTemplateRow;
};

export function pickClosedWindowFollowUpTemplate(
  rows: ClosedWindowFollowUpTemplateRow[],
  hasProperty: boolean
): ClosedWindowFollowUpTemplate | null {
  if (hasProperty) {
    const template = pickJourneyCheckinTemplate(rows);
    if (template?.category === 'Utility') {
      return { kind: 'journey_checkin', template };
    }
    return null;
  }

  const template = pickRequirementReviewTemplate(rows);
  if (template?.category === 'Utility') {
    return { kind: 'requirement_review', template };
  }
  return null;
}

export function buildClosedWindowFollowUpTemplateSend(
  choice: ClosedWindowFollowUpTemplate,
  args: {
    contactName: string | null;
    accountName: string | null;
    contactId: string;
    property: Property | null;
  }
): {
  templateName: string;
  templateLanguage: string;
  templateParams: string[];
  messageParams: { body: string[]; buttonParams?: Record<number, string> };
  text: string;
} {
  if (choice.kind === 'journey_checkin') {
    if (!args.property) {
      throw new Error(
        'A listing is required for the journey check-in template'
      );
    }
    const templateParams = buildJourneyCheckinParams(
      args.contactName,
      args.accountName,
      describeEnquiredProperty(args.property)
    );
    return {
      templateName: choice.template.name,
      templateLanguage: choice.template.language || 'en_US',
      templateParams,
      messageParams: {
        body: templateParams,
        buttonParams: {
          2: journeyCheckinUrlSuffix(args.property, args.contactId),
        },
      },
      text: resolveBodyText(choice.template.body_text, templateParams),
    };
  }

  const templateParams = buildRequirementReviewParams(
    args.contactName,
    args.accountName
  );
  return {
    templateName: choice.template.name,
    templateLanguage: choice.template.language || 'en_US',
    templateParams,
    messageParams: { body: templateParams },
    text: resolveBodyText(choice.template.body_text, templateParams),
  };
}

/**
 * The quiet HOT leads this account should be nudged about right now:
 * lead_temp HOT, silent past the threshold, not already closing, not
 * snoozed, not nudged within the re-nudge window. Longest silent first,
 * capped.
 */
export async function gatherFollowUpLeads(
  db: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<FollowUpLead[]> {
  const { data: contacts } = await db
    .from('contacts')
    .select(
      'id, name, phone, last_contacted_at, created_at, assigned_agent_id, last_inquired_property_id'
    )
    .eq('account_id', accountId)
    .eq('is_merged', false)
    .eq('lead_temp', 'HOT')
    .in('classification', FOLLOWUP_BUYER_CLASSIFICATIONS)
    .in('status', ['active', 'pending_review']);
  if (!contacts?.length) return [];

  const cutoff = now.getTime() - FOLLOWUP_SILENCE_HOURS * HOUR_MS;
  type Row = {
    id: string;
    name: string | null;
    phone: string | null;
    last_contacted_at: string | null;
    created_at: string;
    assigned_agent_id: string | null;
    last_inquired_property_id: string | null;
  };
  // Silence is per WhatsApp thread, which is wrong for people buying
  // together: a reply from the wife never reset the husband's clock, so
  // both were carded as quiet on one listing while the deal was in
  // active contact. The party's clock is its most recently contacted
  // member, and every member reads from it.
  const parties = await loadContactParties(db, accountId);
  const touchOf = (c: Row) => c.last_contacted_at ?? c.created_at;
  const touchByContactId = new Map(
    (contacts as Row[]).map((c) => [c.id, touchOf(c)])
  );
  // Members outside the HOT/active filter above still count: the wife
  // may be filed COLD and still be the one who replied. Bounded by the
  // account's party membership, which is a handful of rows.
  const memberIds = [
    ...new Set([...parties.values()].flatMap((p) => p.memberIds)),
  ].filter((id) => !touchByContactId.has(id));
  if (memberIds.length) {
    const { data: memberRows } = await db
      .from('contacts')
      .select('id, last_contacted_at, created_at')
      .eq('account_id', accountId)
      .in('id', memberIds);
    for (const m of (memberRows ?? []) as {
      id: string;
      last_contacted_at: string | null;
      created_at: string;
    }[]) {
      touchByContactId.set(m.id, m.last_contacted_at ?? m.created_at);
    }
  }
  const lastTouchFor = (c: Row): number => {
    const party = parties.get(c.id);
    if (!party) return new Date(touchOf(c)).getTime();
    const touches = party.memberIds.map(
      (id) => touchByContactId.get(id) ?? null
    );
    return partyLastTouch(touches) ?? new Date(touchOf(c)).getTime();
  };

  const quiet = (contacts as Row[]).filter((c) => {
    if (!c.phone) return false;
    return lastTouchFor(c) <= cutoff;
  });
  if (!quiet.length) return [];

  // Silence on a deal already at legal or registration means the work
  // moved offline, not that the lead went cold. Applied before the cap
  // so a closing deal never spends one of the run's three cards.
  const pastEnquiry = await loadPastEnquiryContacts(db, accountId);

  const { data: nudges } = await db
    .from('follow_up_nudges')
    .select('contact_id, last_nudged_at, snoozed_until')
    .eq('account_id', accountId)
    .in(
      'contact_id',
      quiet.map((c) => c.id)
    );
  const held = new Set<string>();
  const renudgeCutoff = now.getTime() - FOLLOWUP_RENUDGE_DAYS * DAY_MS;
  for (const n of nudges ?? []) {
    const snoozed =
      n.snoozed_until && new Date(n.snoozed_until).getTime() > now.getTime();
    const recent =
      n.last_nudged_at && new Date(n.last_nudged_at).getTime() > renudgeCutoff;
    if (snoozed || recent) held.add(n.contact_id);
  }

  const quietIds = quiet.map((c) => c.id);
  const closeCheckIds = [
    ...new Set(quiet.flatMap((c) => parties.get(c.id)?.memberIds ?? [c.id])),
  ];
  const [closedRes, unansweredRes] = await Promise.all([
    db.rpc('followup_closed_listing_contacts', {
      p_account_id: accountId,
      p_contact_ids: closeCheckIds,
    }),
    db.rpc('followup_unanswered_checkins', {
      p_account_id: accountId,
      p_contact_ids: quietIds,
      p_template_names: [
        ...JOURNEY_CHECKIN_TEMPLATE_NAMES,
        ...REQUIREMENT_REVIEW_TEMPLATE_NAMES,
      ],
    }),
  ]);
  if (closedRes.error || unansweredRes.error) return [];
  const closedListing = new Set(
    ((closedRes.data ?? []) as { contact_id: string }[]).map(
      (r) => r.contact_id
    )
  );
  const exhausted = new Set(
    ((unansweredRes.data ?? []) as { contact_id: string; unanswered: number }[])
      .filter((r) => r.unanswered >= FOLLOWUP_MAX_UNANSWERED_CHECKINS)
      .map((r) => r.contact_id)
  );
  const settled = (c: Row) => exhausted.has(c.id);

  // A hold or a closing deal on ANY member covers the whole party: one
  // agent snoozing the husband must not leave the wife's card to fire
  // tomorrow, which is the duplicate this feature exists to stop.
  const heldParty = (c: Row) => {
    const party = parties.get(c.id);
    const ids = party ? party.memberIds : [c.id];
    return ids.some(
      (id) => held.has(id) || pastEnquiry.has(id) || closedListing.has(id)
    );
  };

  const due = collapseToParties(
    quiet.filter((c) => !heldParty(c) && !settled(c)),
    (c) => c.id,
    parties
  )
    .map(({ row: c, party, alsoInvolved }) => {
      const names = party
        ? [c.name ?? '', ...alsoInvolved.map((m) => m.name ?? '')]
        : [];
      return {
        contactId: c.id,
        name: c.name,
        phone: c.phone as string,
        assignedAgentUserId: c.assigned_agent_id,
        daysSilent: Math.max(
          1,
          Math.floor((now.getTime() - lastTouchFor(c)) / DAY_MS)
        ),
        propertyId: c.last_inquired_property_id,
        propertyTitle: null as string | null,
        partyName: partyDisplayName(party, names),
        partyContactIds: party ? party.memberIds : [],
      };
    })
    .sort((a, b) => b.daysSilent - a.daysSilent)
    .slice(0, FOLLOWUP_MAX_PER_RUN);

  const propertyIds = due.map((l) => l.propertyId).filter(Boolean) as string[];
  if (propertyIds.length) {
    const { data: properties } = await db
      .from('properties')
      .select('id, title')
      .eq('account_id', accountId)
      .in('id', propertyIds);
    const titles = new Map(
      (properties ?? []).map((p: { id: string; title: string }) => [
        p.id,
        p.title,
      ])
    );
    for (const lead of due) {
      lead.propertyTitle = lead.propertyId
        ? (titles.get(lead.propertyId) ?? null)
        : null;
    }
  }

  return due.map(
    ({
      contactId,
      name,
      phone,
      assignedAgentUserId,
      daysSilent,
      propertyId,
      propertyTitle,
      partyName,
      partyContactIds,
    }) => ({
      partyName,
      partyContactIds,
      contactId,
      name,
      phone,
      assignedAgentUserId,
      daysSilent,
      propertyId,
      propertyTitle,
    })
  );
}

/**
 * Stamps the hold on every member of the lead's party, not just the
 * contact we addressed. Snoozing the husband and being shown the wife's
 * card the next morning is precisely the duplicate parties exist to
 * stop, and the state table is keyed by contact.
 */
async function stampNudgeState(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  patch: {
    last_nudged_at?: string;
    snoozed_until?: string | null;
    agent_disposition?: 'checkin_sent' | 'considering' | 'snoozed' | 'cold';
    disposition_updated_at?: string;
  },
  alsoContactIds: string[] = []
): Promise<void> {
  const ids = [...new Set([contactId, ...alsoContactIds])];
  await db.from('follow_up_nudges').upsert(
    ids.map((id) => ({
      account_id: accountId,
      contact_id: id,
      ...patch,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: 'account_id,contact_id' }
  );
}

/**
 * The cron's whole job: for every connected Official-API account, card
 * the routed agent about each quiet hot lead. Idempotent day to day —
 * the last_nudged_at stamp holds a carded lead out for a week.
 */
export async function sendFollowUpNudges(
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
      const leads = await gatherFollowUpLeads(admin, accountId, now);
      if (!leads.length) continue;
      accounts += 1;

      for (const lead of leads) {
        const agentUserId =
          lead.assignedAgentUserId || (config.user_id as string);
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
          interactiveBody: buildFollowUpCardBody(lead),
          interactiveButtons: buildFollowUpActionButtons(lead),
        });
        if (!result.success) continue;
        nudges += 1;
        await stampNudgeState(
          admin,
          accountId,
          lead.contactId,
          { last_nudged_at: now.toISOString() },
          lead.partyContactIds ?? []
        );
      }
    } catch (err) {
      console.error(`[follow-up-nudges] account ${accountId} failed:`, err);
    }
  }
  return { accounts, nudges };
}

/**
 * Acts on a card tap. Same contract as the enquiry card's handler: the
 * tap arrives in the AGENT's thread, every action operates on the
 * LEAD's, and true means consumed — the tap must never fall through to
 * the owner chatbot underneath it.
 */
export async function handleFollowUpReply(
  action: FollowUpAction,
  accountId: string,
  configOwnerUserId: string,
  agentThread: { contactId: string; conversationId: string }
): Promise<boolean> {
  const admin = supabaseAdmin();

  const { data: lead } = await admin
    .from('contacts')
    .select('id, name, phone, classification, last_inquired_property_id')
    .eq('id', action.contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!lead?.phone) return false;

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
  if (!FOLLOWUP_BUYER_CLASSIFICATIONS.includes(lead.classification || '')) {
    await confirmToAgent(
      `🛑 Nothing was sent — ${lead.name || lead.phone} is classified as ${lead.classification || 'a non-buyer'}, so this buyer follow-up is no longer valid.`
    );
    return true;
  }
  // The tap acts on the deal, so it acts on everyone buying together.
  // Anything less and the other half of the couple keeps their own
  // radar state — snoozed here, carded tomorrow.
  const parties = await loadContactParties(admin, accountId);
  const party = parties.get(action.contactId);
  const partyIds = party ? party.memberIds : [action.contactId];

  const { data: memberRows } = party
    ? await admin
        .from('contacts')
        .select('id, name')
        .eq('account_id', accountId)
        .in('id', party.memberIds)
    : { data: null };
  const who =
    partyDisplayName(
      party ?? null,
      ((memberRows ?? []) as { name: string | null }[]).map((m) => m.name ?? '')
    ) ||
    lead.name ||
    lead.phone;

  // Re-checked here and not only in the gather step: a card is a
  // WhatsApp button that can be tapped days later, by which time the
  // lead may have moved to legal. Every action is refused rather than
  // just the check-in — marking a buyer mid-registration COLD corrupts
  // the record as surely as telling them their enquiry is still open.
  const pastEnquiry = await loadPastEnquiryContacts(admin, accountId);
  const closingStage = partyIds
    .map((id) => pastEnquiry.get(id))
    .find((stage): stage is string => Boolean(stage));
  if (closingStage) {
    await confirmToAgent(
      `🧾 ${who} is at *${closingStage}* — this deal is already in progress, so nothing was sent. Update the journey instead if the paperwork has moved.`
    );
    return true;
  }

  if (action.action !== 'cold') {
    const closedBy = await readLeadClosedListing(admin, {
      accountId,
      partyIds,
      propertyId:
        action.propertyId === undefined
          ? lead.last_inquired_property_id
          : action.propertyId,
    });
    if (closedBy) {
      await confirmToAgent(buildLeadClosedMessage(who, closedBy));
      return true;
    }
  }

  if (action.action === 'cold') {
    if (action.propertyId === undefined) {
      await confirmToAgent(buildColdConfirmation(who, { scope: 'unresolved' }));
      return true;
    }
    const outcome = await markFollowUpCold(admin, {
      accountId,
      partyIds,
      propertyId: action.propertyId,
    });
    if (
      outcome.scope === 'unresolved' ||
      outcome.scope === 'incomplete' ||
      outcome.scope === 'unmoved'
    ) {
      await confirmToAgent(buildColdConfirmation(who, outcome));
      return true;
    }
    await stampNudgeState(
      admin,
      accountId,
      action.contactId,
      {
        agent_disposition: 'cold',
        disposition_updated_at: new Date().toISOString(),
        snoozed_until: null,
      },
      partyIds
    );
    await confirmToAgent(buildColdConfirmation(who, outcome));
    return true;
  }

  if (action.action === 'considering') {
    const now = new Date();
    await stampNudgeState(
      admin,
      accountId,
      action.contactId,
      {
        agent_disposition: 'considering',
        disposition_updated_at: now.toISOString(),
        snoozed_until: addDays(now, FOLLOWUP_CONSIDERING_DAYS).toISOString(),
      },
      partyIds
    );
    await admin.from('contact_notes').insert({
      contact_id: action.contactId,
      account_id: accountId,
      user_id: configOwnerUserId,
      note_text: lead.last_inquired_property_id
        ? `🤔 Still considering the last enquired property. Follow-up held for ${FOLLOWUP_CONSIDERING_DAYS} days.`
        : `🤔 Still considering. Follow-up held for ${FOLLOWUP_CONSIDERING_DAYS} days.`,
    });
    await confirmToAgent(
      `🤔 Marked ${who} as still considering — kept HOT, no message sent, and the follow-up will return in ${FOLLOWUP_CONSIDERING_DAYS} days.`
    );
    return true;
  }

  if (action.action === 'snooze') {
    const now = new Date();
    await stampNudgeState(
      admin,
      accountId,
      action.contactId,
      {
        agent_disposition: 'snoozed',
        disposition_updated_at: now.toISOString(),
        snoozed_until: addDays(now, FOLLOWUP_SNOOZE_DAYS).toISOString(),
      },
      partyIds
    );
    await confirmToAgent(
      `⏰ Snoozed — ${who} comes back in ${FOLLOWUP_SNOOZE_DAYS} days.`
    );
    return true;
  }

  const { conversation } = await resolveConversation<{ id: string }>(admin, {
    accountId,
    contactId: action.contactId,
    userId: configOwnerUserId,
    columns: 'id',
  });
  if (!conversation) return false;

  const cardedPropertyId =
    action.propertyId === undefined
      ? lead.last_inquired_property_id
      : action.propertyId;
  const property = cardedPropertyId
    ? ((
        await admin
          .from('properties')
          .select(
            'id, title, property_code, bedrooms, sublocality, city, location, status, moderation_hold_at'
          )
          .eq('id', cardedPropertyId)
          .eq('account_id', accountId)
          .maybeSingle()
      ).data as Property | null)
    : null;

  if (cardedPropertyId && !property) {
    await confirmToAgent(
      `🛑 Nothing was sent — the listing on this card could not be found, so the check-in to ${who} could not be confirmed against it. Open their thread to follow up by hand.`
    );
    return true;
  }

  const hold = await readCheckinHold(admin, {
    conversationId: conversation.id,
    property,
  });
  if (hold) {
    await confirmToAgent(buildCheckinHoldMessage(who, hold));
    return true;
  }

  const { data: lastCustomer } = await admin
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let sent = false;
  if (isWithinCustomerWindow(lastCustomer?.created_at)) {
    const result = await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId: action.contactId,
      conversationId: conversation.id,
      kind: 'text',
      senderType: 'bot',
      text: buildFollowUpCheckinText(lead.name, property?.title),
    });
    sent = result.success;
  } else {
    const templateResult = await sendCheckinTemplate({
      db: admin,
      accountId,
      userId: configOwnerUserId,
      contactId: action.contactId,
      conversationId: conversation.id,
      contactName: lead.name,
      property,
    });
    if (templateResult !== 'sent') {
      await confirmToAgent(
        templateResult === 'no_template'
          ? `⚠️ Couldn't check in with ${who} — their 24-hour window is closed and no approved Utility follow-up template is available.`
          : `⚠️ Couldn't check in with ${who} on WhatsApp. The approved template could not be delivered, so nothing was sent.`
      );
      return true;
    }
    sent = true;
  }

  if (sent) {
    const now = new Date();
    await stampNudgeState(
      admin,
      accountId,
      action.contactId,
      {
        agent_disposition: 'checkin_sent',
        disposition_updated_at: now.toISOString(),
        snoozed_until: addDays(now, FOLLOWUP_RENUDGE_DAYS).toISOString(),
      },
      partyIds
    );
    await confirmToAgent(
      party
        ? `✅ Check-in sent to ${lead.name || lead.phone} on WhatsApp, for ${who}.`
        : `✅ Check-in sent to ${who} on WhatsApp.`
    );
  } else {
    await confirmToAgent(
      `⚠️ Couldn't reach ${who} on WhatsApp — open the thread to follow up by hand.`
    );
  }
  return true;
}

export const FOLLOWUP_AGENT_RECENT_HOURS = FOLLOWUP_SILENCE_HOURS;

export type CheckinHold =
  | { reason: 'listing_unavailable'; title: string; status: string }
  | { reason: 'listing_hidden'; title: string }
  | { reason: 'agent_spoke'; hoursAgo: number }
  | { reason: 'unverified' };

export type LeadClosedListing =
  { reason: 'closed'; title: string } | { reason: 'unverified' };

export async function readLeadClosedListing(
  db: SupabaseClient,
  args: {
    accountId: string;
    partyIds: string[];
    propertyId: string | null | undefined;
  }
): Promise<LeadClosedListing | null> {
  if (!args.propertyId || !args.partyIds.length) return null;
  const { data, error } = await db
    .from('listing_feedback')
    .select('contact_id')
    .eq('account_id', args.accountId)
    .eq('property_id', args.propertyId)
    .eq('verdict', 'rejected')
    .eq('source', 'contact')
    .in('contact_id', args.partyIds)
    .limit(1);
  if (error) return { reason: 'unverified' };
  if (!data?.length) return null;
  const { data: property } = await db
    .from('properties')
    .select('title, property_code')
    .eq('id', args.propertyId)
    .eq('account_id', args.accountId)
    .maybeSingle();
  const row = property as {
    title?: string | null;
    property_code?: string | null;
  } | null;
  return {
    reason: 'closed',
    title:
      (row?.title || '').trim() ||
      (row?.property_code || '').trim() ||
      'this listing',
  };
}

export function buildLeadClosedMessage(
  who: string,
  closed: LeadClosedListing
): string {
  if (closed.reason === 'unverified') {
    return `🛑 Nothing was sent — could not confirm whether ${who} has closed their enquiry. Try again shortly, or open their thread.`;
  }
  return `🚪 Nothing was sent — ${who} closed their enquiry on *${closed.title}* and was told they would get no further updates on it. No more follow-up reminders will come for it.`;
}

export async function readCheckinHold(
  db: SupabaseClient,
  args: {
    conversationId: string;
    property: {
      title?: string | null;
      status?: string | null;
      moderation_hold_at?: string | null;
    } | null;
    now?: Date;
  }
): Promise<CheckinHold | null> {
  if (isListingHidden(args.property)) {
    return {
      reason: 'listing_hidden',
      title: args.property?.title || 'this listing',
    };
  }
  const status = args.property?.status ?? 'Available';
  if (args.property && status !== 'Available') {
    return {
      reason: 'listing_unavailable',
      title: args.property.title || 'this listing',
      status,
    };
  }
  const now = args.now ?? new Date();
  const { data: lastAgent, error } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', args.conversationId)
    .in('sender_type', ['agent', 'bot'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { reason: 'unverified' };
  const at = (lastAgent as { created_at?: string } | null)?.created_at;
  if (!at) return null;
  const hoursAgo = (now.getTime() - new Date(at).getTime()) / HOUR_MS;
  if (hoursAgo >= FOLLOWUP_AGENT_RECENT_HOURS) return null;
  return { reason: 'agent_spoke', hoursAgo: Math.max(0, Math.floor(hoursAgo)) };
}

export function buildCheckinHoldMessage(
  who: string,
  hold: CheckinHold
): string {
  if (hold.reason === 'listing_unavailable') {
    return `🛑 Nothing was sent — *${hold.title}* is marked ${hold.status}, so a check-in would tell ${who} their enquiry on it is still open. Tap Mark cold to close it instead.`;
  }
  if (hold.reason === 'listing_hidden') {
    return `🛑 Nothing was sent — ConvoReal has hidden *${hold.title}* after a report, so ${who} cannot be messaged about it. Contact support to ask for a review.`;
  }
  if (hold.reason === 'unverified') {
    return `🛑 Nothing was sent — the thread with ${who} could not be read to confirm your team has been quiet. Try again shortly, or reply in their thread.`;
  }
  const when =
    hold.hoursAgo < 1
      ? 'within the last hour'
      : `${hold.hoursAgo} hour${hold.hoursAgo === 1 ? '' : 's'} ago`;
  return `🛑 Nothing was sent — ${who} was messaged by your team or the bot ${when}, so an automatic check-in would talk over that conversation. Reply in their thread instead.`;
}

export const COLD_FROM_FOLLOWUP_REASON =
  'Agent marked the lead cold on this listing from the follow-up card';

export type FollowUpColdOutcome =
  | { scope: 'unresolved' }
  | { scope: 'incomplete'; property: OpenEnquiry['property'] | null }
  | {
      scope: 'unmoved';
      property: OpenEnquiry['property'];
      next: OpenEnquiry['property'];
    }
  | { scope: 'lead'; property: OpenEnquiry['property'] | null }
  | {
      scope: 'property';
      property: OpenEnquiry['property'];
      stillOpen: OpenEnquiry['property'][];
    };

/**
 * Mark cold is about the listing the card named, not the buyer. The
 * enquiry on that listing is closed for everyone buying together, and
 * the lead stays HOT while any other enquiry is still open — so the
 * radar keeps following them on those, naming the next one. Only when
 * that listing was the last open enquiry, or the card named none, does
 * the lead itself go COLD. A named listing that can no longer be read
 * changes nothing, and neither does a failed read of the open
 * enquiries: guessing lead-wide would drop every other enquiry. The
 * last check for an open enquiry and the COLD update run as one locked
 * step in the database, so an enquiry arriving meanwhile keeps the lead
 * hot. A close
 * that left the branch active cannot be undone here, so the lead keeps
 * its temperature and the agent is told the close did not finish.
 */
export async function markFollowUpCold(
  db: SupabaseClient,
  args: { accountId: string; partyIds: string[]; propertyId: string | null }
): Promise<FollowUpColdOutcome> {
  const { accountId, partyIds } = args;
  const now = new Date().toISOString();

  let property: OpenEnquiry['property'] | null = null;
  if (args.propertyId) {
    const { data, error } = await db
      .from('properties')
      .select('id, title, property_code')
      .eq('id', args.propertyId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error || !data) return { scope: 'unresolved' };
    property = data as OpenEnquiry['property'];
  }

  if (property) {
    const otherOpen = async (): Promise<OpenEnquiry['property'][]> => {
      const found: OpenEnquiry['property'][] = [];
      for (const id of partyIds) {
        const open = await loadOpenEnquiries(db, accountId, id, {
          strict: true,
          excludePropertyId: property.id,
        });
        for (const { property: p } of open) {
          if (!found.some((f) => f.id === p.id)) found.push(p);
        }
      }
      return found;
    };

    let stillOpen: OpenEnquiry['property'][];
    try {
      stillOpen = await otherOpen();
    } catch {
      return { scope: 'unresolved' };
    }

    const label = enquiryLabel(property);
    let closedAll = true;
    for (const id of partyIds) {
      const closed = await closePropertyEnquiry({
        db,
        accountId,
        contact: { id },
        property,
        reason: COLD_FROM_FOLLOWUP_REASON,
        note: `❄️ Marked cold on ${label} from the follow-up card.`,
      });
      if (!closed) closedAll = false;
    }
    if (!closedAll) return { scope: 'incomplete', property };

    for (const id of partyIds) {
      const { data: lingering, error: lingeringError } = await db
        .from('journey_items')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', id)
        .eq('property_id', property.id)
        .eq('status', 'active')
        .limit(1);
      if (lingeringError || (lingering ?? []).length > 0) {
        return { scope: 'incomplete', property };
      }
    }

    const before = stillOpen;
    stillOpen = await otherOpen().catch(() => before);

    if (!stillOpen.length) {
      const { data, error: coolError } = await db.rpc(
        'mark_party_cold_unless_open',
        {
          p_account_id: accountId,
          p_contact_ids: partyIds,
          p_past_stage_kinds: PAST_ENQUIRY_STAGE_KINDS,
        }
      );
      const cooled = data as { cooled: number } | null;
      if (coolError || !cooled) return { scope: 'incomplete', property };
      if (cooled.cooled > 0) return { scope: 'lead', property };
      stillOpen = await otherOpen().catch(() => []);
      if (!stillOpen.length) return { scope: 'incomplete', property };
    }

    const { error: repointError } = await db
      .from('contacts')
      .update({ last_inquired_property_id: stillOpen[0].id, updated_at: now })
      .in('id', partyIds)
      .eq('account_id', accountId)
      .eq('last_inquired_property_id', property.id);
    if (repointError) {
      return { scope: 'unmoved', property, next: stillOpen[0] };
    }
    return { scope: 'property', property, stillOpen };
  }

  const { data: cooled, error: coolError } = await db
    .from('contacts')
    .update({ lead_temp: 'COLD', updated_at: now })
    .in('id', partyIds)
    .eq('account_id', accountId)
    .select('id');
  if (coolError || (cooled ?? []).length === 0) {
    return { scope: 'incomplete', property };
  }
  return { scope: 'lead', property };
}

const MAX_NAMED_OPEN_ENQUIRIES = 3;

function closedLabel(p: OpenEnquiry['property']): string {
  const code = (p.property_code || '').trim();
  return code || enquiryLabel(p);
}

export function buildColdConfirmation(
  who: string,
  outcome: FollowUpColdOutcome
): string {
  if (outcome.scope === 'unmoved') {
    return `⚠️ Closed ${enquiryLabel(outcome.property)} for ${who}, but the lead could not be moved onto ${enquiryLabel(outcome.next)}, so the next follow-up may still name the closed listing. Open the lead to update its enquiry by hand.`;
  }
  if (outcome.scope === 'incomplete') {
    return outcome.property
      ? `⚠️ ${who} was not marked cold — closing the enquiry on ${enquiryLabel(outcome.property)} did not finish, so it may be closed for only part of the party. Open the lead to check it and update it by hand.`
      : `⚠️ ${who} was not marked cold — the update did not go through. Open the lead to update it by hand.`;
  }
  if (outcome.scope === 'unresolved') {
    return `⚠️ ${who} was not marked cold — this card's enquiry could not be matched or closed. Open the lead to update it by hand.`;
  }
  if (outcome.scope === 'property') {
    const named = outcome.stillOpen
      .slice(0, MAX_NAMED_OPEN_ENQUIRIES)
      .map(enquiryLabel);
    const more = outcome.stillOpen.length - named.length;
    const via = `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
    return `❄️ ${closedLabel(outcome.property)} closed for ${who}. Still hot via ${via}.`;
  }
  if (outcome.property) {
    return `❄️ Marked ${who} cold on ${enquiryLabel(outcome.property)}. That was their only open enquiry, so the follow-up radar will leave them alone.`;
  }
  return `❄️ Marked ${who} cold — the follow-up radar will leave them alone.`;
}

/** The closed-window path: the approved enquiry check-in template, the
 *  same row the journey sheet sends. */
async function sendCheckinTemplate(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  contactName: string | null;
  property: Property | null;
}): Promise<'sent' | 'no_template' | 'failed'> {
  const { db, accountId } = args;
  const language = await resolveSendLanguage(db, accountId, args.contactId);
  const { data: rows } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .in('name', [
      ...JOURNEY_CHECKIN_TEMPLATE_NAMES,
      ...REQUIREMENT_REVIEW_TEMPLATE_NAMES,
    ]);
  const choice = pickClosedWindowFollowUpTemplate(
    narrowToLanguage(
      (rows ?? []) as ClosedWindowFollowUpTemplateRow[],
      language
    ),
    Boolean(args.property)
  );
  if (!choice) return 'no_template';

  const { data: account } = await db
    .from('accounts')
    .select('name')
    .eq('id', accountId)
    .maybeSingle();

  const templateSend = buildClosedWindowFollowUpTemplateSend(choice, {
    contactName: args.contactName,
    accountName: (account as { name?: string | null } | null)?.name ?? null,
    contactId: args.contactId,
    property: args.property,
  });

  const result = await sendWhatsAppMessageAndPersist({
    accountId,
    userId: args.userId,
    contactId: args.contactId,
    conversationId: args.conversationId,
    kind: 'template',
    senderType: 'bot',
    ...templateSend,
    templateRow: choice.template,
  });
  return result.success ? 'sent' : 'failed';
}

function resolveBodyText(body: string, params: string[]): string {
  return (body || '').replace(/\{\{(\d+)\}\}/g, (_, n) => {
    return params[Number(n) - 1] ?? '';
  });
}
