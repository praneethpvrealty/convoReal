// The requirement, played back — with one-tap corrections.
//
// "Nothing fits that yet" is a dead end when the lead cannot see what
// *that* is: the brief may be months old, and a wrong field silently
// filters every future alert. So the no-match ending shows the full
// saved requirement and hands each piece back as a tap — change type
// (type list), change budget (band list), change areas (typed), or
// the full form. "All correct" is itself an answer worth having: it
// converts a stale extraction into a confirmed brief.

import { unitPreferenceLabels } from '@/lib/ai/unit-preferences';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { sendPropertyTypePrompt } from '@/lib/whatsapp/property-type-prompt';
import { sendBudgetBandPrompt } from '@/lib/whatsapp/budget-band';
import { isPlaceholderLeadName } from '@/lib/contacts/lead-placeholder';
import {
  accountPropertyShowcaseUrl,
  accountShowcaseBrowseUrl,
} from '@/lib/showcase/account-showcase-url';
import { buildPropertyAlertParams } from '@/lib/whatsapp/property-alert-template';
import { MATCH_FEED_FLOOR, statedTypeSignature } from '@/lib/matching';
import { sendableMatches } from '@/lib/moderation/listing-hold';
import { resolveRequirementSource } from '@/lib/requirements/profiles';
import { areaNearMissLine } from '@/lib/buyer/area-near-misses';
import type { Contact, Property } from '@/types';
import { formatInrCompact } from '@/lib/format/currency';

/** Every id this module owns starts with this. */
export const REQUIREMENT_TWEAK_ID_PREFIX = 'tw_';

const MAX_STANDING_LISTINGS = 2;

function budgetLabel(contact: Contact): string | null {
  contact = resolveRequirementSource(contact);

  if (contact.no_budget) return 'no fixed budget';
  const min = contact.pref_budget_min ?? contact.min_budget ?? null;
  const max = contact.pref_budget_max ?? contact.max_budget ?? null;
  if (min != null && max != null && Number(min) === Number(max))
    return formatInrCompact(min);
  if (min != null && max != null)
    return `${formatInrCompact(min)}–${formatInrCompact(max)}`;
  if (max != null) return `up to ${formatInrCompact(max)}`;
  if (min != null) return `above ${formatInrCompact(min)}`;
  return null;
}

/**
 * One line the lead recognises as their own brief, or null when there
 * is nothing on file worth playing back.
 */
export function buildRequirementSummary(contact: Contact): string | null {
  const source = resolveRequirementSource(contact);
  const parts: string[] = [];

  const types = source.pref_property_types?.length
    ? source.pref_property_types
    : (source.pref_property_categories ?? []);
  if (types.length) parts.push(types.slice(0, 2).join(' / '));

  if (source.pref_bhk_min != null || source.pref_bhk_max != null) {
    const lo = source.pref_bhk_min ?? source.pref_bhk_max;
    const hi = source.pref_bhk_max ?? source.pref_bhk_min;
    parts.push(lo === hi ? `${lo} BHK` : `${lo}–${hi} BHK`);
  }

  const sqft = (n: number) => `${Math.round(n).toLocaleString('en-IN')} sq.ft`;
  const sizeMin = source.pref_land_area_min_sqft ?? null;
  const sizeMax = source.pref_land_area_max_sqft ?? null;
  if (sizeMin != null && sizeMax != null) {
    parts.push(
      sizeMin === sizeMax ? sqft(sizeMin) : `${sqft(sizeMin)}–${sqft(sizeMax)}`
    );
  } else if (sizeMax != null) {
    parts.push(`up to ${sqft(sizeMax)}`);
  } else if (sizeMin != null) {
    parts.push(`above ${sqft(sizeMin)}`);
  }

  const seen = new Set<string>();
  const areas = [
    ...(source.areas_of_interest ?? []),
    ...(source.pref_areas ?? []),
  ].filter((a) => {
    const key = a.trim().toLowerCase();
    if (!key || key === 'bangalore' || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (areas.length) parts.push(`near ${areas.slice(0, 3).join(', ')}`);

  const budget = budgetLabel(source);
  if (budget) parts.push(budget);

  parts.push(
    ...unitPreferenceLabels({
      facing: source.pref_facing,
      towers: source.pref_towers,
      floor_min: source.pref_floor_min,
      floor_max: source.pref_floor_max,
    })
  );

  if (
    source.pref_listing_types?.includes('Rent') &&
    !source.pref_listing_types.includes('Sale')
  ) {
    parts.push('to rent');
  }

  return parts.length ? parts.join(' · ') : null;
}

function firstName(name: string | null | undefined): string {
  return isPlaceholderLeadName(name) ? 'there' : name!.trim().split(/\s+/)[0];
}

/**
 * True when the thread's latest bot message is this card for this
 * same brief. A lead's "Interested in that" after one playback earned
 * the same card again; the caller acknowledges instead of repeating it.
 */
export function requirementReviewAlreadyShown(
  contact: Contact,
  previousBotTexts: (string | null | undefined)[]
): boolean {
  const summary = buildRequirementSummary(contact);
  if (!summary) return false;
  const shown = (previousBotTexts[0] ?? '')
    .split('\n')
    .find((line) => line.startsWith('📌 '));
  return shown?.trim() === `📌 ${summary}`;
}

function standingOpening(
  contactName: string | null | undefined,
  count: number
): string {
  const fits =
    count === 1
      ? 'the one I already shared still fits'
      : `the ${count} I already shared still fit`;
  return `Thanks ${firstName(contactName)} — nothing new to add right now, but ${fits} 👇`;
}

async function standingListingLines(args: {
  db: SupabaseClient;
  accountId: string;
  contact: Contact;
  contactId: string;
  listings: Property[];
}): Promise<string> {
  const blocks = await Promise.all(
    args.listings.map(async (property) => {
      const [, , title, specs, location] = buildPropertyAlertParams(
        args.contact.name,
        property
      );
      const url = await accountPropertyShowcaseUrl(
        args.db,
        args.accountId,
        property,
        args.contactId
      );
      return [`*${title}*`, specs, `📍 ${location}`, url].join('\n');
    })
  );
  return blocks.join('\n\n');
}

/**
 * The playback card: the saved brief in the body, each field a tap
 * away from correction. Returns false when there is nothing on file
 * to review — the caller falls back to its plain reply.
 */
export async function sendRequirementReview(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string | null | undefined;
  contact: Contact;
  opening?: string;
  closing?: string;
  standingMatches?: { property: Property; score: number }[];
}): Promise<boolean> {
  const summary = buildRequirementSummary(args.contact);
  if (!summary) return false;

  try {
    const standing = (
      await sendableMatches(
        args.db,
        args.accountId,
        (args.standingMatches ?? []).filter(
          (match) => match.score >= MATCH_FEED_FLOOR
        )
      )
    )
      .slice(0, MAX_STANDING_LISTINGS)
      .map((match) => match.property);
    if (standing.length > 0) {
      return await sendReviewCard(
        args,
        [
          standingOpening(args.contact.name, standing.length),
          '',
          await standingListingLines({ ...args, listings: standing }),
          '',
          "Want photos or a site visit? Just say the word and I'll set it up.",
          '',
          `📌 ${summary}`,
          '',
          "You'll hear from us the moment another match arrives. Spot something off? Tweak it below.",
        ].join('\n')
      );
    }

    const source = resolveRequirementSource(args.contact);
    const nearMiss = await areaNearMissLine({
      db: args.db,
      accountId: args.accountId,
      contactId: args.contactId,
      brief: {
        areas: [
          ...(source.areas_of_interest ?? []),
          ...(source.pref_areas ?? []),
        ],
        listingTypes: source.pref_listing_types ?? [],
        budgetMin: source.pref_budget_min ?? source.min_budget ?? null,
        budgetMax: source.pref_budget_max ?? source.max_budget ?? null,
        typeGroups: statedTypeSignature(args.contact)?.groups,
      },
    });
    const showcaseUrl = nearMiss
      ? null
      : await accountShowcaseBrowseUrl(args.db, args.accountId, args.contactId);
    return await sendReviewCard(
      args,
      [
        args.opening ??
          `Thanks ${firstName(args.contact.name)} — nothing live fits this yet, but our engine is watching. Here's what I'm matching against:`,
        '',
        `📌 ${summary}`,
        '',
        args.closing ??
          "You'll hear from us the moment a matching listing arrives. Spot something off? Tweak it below.",
        '',
        ...(nearMiss
          ? [nearMiss]
          : [
              '🔎 Meanwhile, explore all our live properties yourself:',
              showcaseUrl,
            ]),
      ].join('\n')
    );
  } catch (err) {
    console.error('[requirement-review] send failed:', err);
    return false;
  }
}

async function sendReviewCard(
  args: {
    db: SupabaseClient;
    accountId: string;
    userId: string;
    contactId: string;
    conversationId: string | null | undefined;
  },
  interactiveBody: string
): Promise<boolean> {
  const result = await sendWhatsAppMessageAndPersist({
    accountId: args.accountId,
    userId: args.userId,
    contactId: args.contactId,
    conversationId: args.conversationId,
    kind: 'interactive',
    senderType: 'bot',
    interactiveType: 'list',
    interactiveBody,
    interactiveButtonLabel: 'Review / tweak',
    interactiveSections: [
      {
        rows: [
          { id: 'tw_ok', title: 'All correct 👍' },
          { id: 'tw_type', title: 'Change property type' },
          { id: 'tw_budget', title: 'Change budget' },
          { id: 'tw_area', title: 'Change areas' },
          {
            id: 'lfb_form',
            title: 'Update full form',
            description: 'Everything in one place',
          },
        ],
      },
    ],
    customDbClient: args.db,
  });
  return result.success;
}

/**
 * Routes a tw_* tap. Type and budget re-open their tap lists (whose
 * own handlers re-run the ladder and land back on a fresh playback);
 * areas fall back to a typed answer the qualification ladder parses.
 */
export async function handleRequirementTweakReply(args: {
  db: SupabaseClient;
  accountId: string;
  configOwnerUserId: string;
  contactId: string;
  conversationId: string;
  replyId: string;
  onConfirm?: () => Promise<unknown>;
}): Promise<boolean> {
  const {
    db,
    accountId,
    configOwnerUserId,
    contactId,
    conversationId,
    replyId,
  } = args;

  const send = (text: string) =>
    sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      kind: 'text',
      senderType: 'bot',
      text,
      customDbClient: db,
    });

  try {
    switch (replyId) {
      case 'tw_ok':
        if (args.onConfirm) await args.onConfirm();
        else
          await send(
            "Perfect — locked in 👍 Our engine is watching the market for you; the moment a matching listing arrives, you'll see it here first."
          );
        return true;
      case 'tw_type':
        await sendPropertyTypePrompt({
          db,
          accountId,
          userId: configOwnerUserId,
          contactId,
          conversationId,
          bodyText: 'What should I look for instead?',
        });
        return true;
      case 'tw_budget':
        await sendBudgetBandPrompt({
          db,
          accountId,
          userId: configOwnerUserId,
          contactId,
          conversationId,
        });
        return true;
      case 'tw_area':
        await send(
          "Which areas should I focus on? Name one or two localities and I'll re-run the search."
        );
        return true;
      default:
        return false;
    }
  } catch (err) {
    console.error('[requirement-review] tweak handling failed:', err);
    // The tap was ours; falling through would hand it to handlers
    // that cannot make sense of it.
    return true;
  }
}
