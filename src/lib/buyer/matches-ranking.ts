// ============================================================
// Buyer portal — match ranking. Pure module (no I/O), unit tested.
//
// The Match Radar engine (src/lib/matching.ts) answers "which of my
// contacts want this property"; the buyer's own portal asks the
// transpose, "which properties fit me". Rather than write a second
// scoring model that could drift from the agent-facing one, this runs
// the SAME engine per property with a single-contact list and inverts
// the result. One source of truth for what counts as a match, so what
// a buyer sees can never disagree with what their agent sees.
// ============================================================

import type { Contact, Property } from '@/types';
import { propertyEarnsRent } from '@/lib/inventory/earns-rent';
import { isTeaserGated } from '@/lib/inventory/showcase-visibility';
import {
  compareForBuyer,
  getMatchingContacts,
  type MatchDetails,
} from '@/lib/matching';
import { resolveRequirementSource } from '@/lib/requirements/profiles';

/**
 * Whether this contact has told anyone what they're looking for.
 * Nothing buyer-facing should run without it: ranking a pool against
 * an empty brief produces noise, not matches.
 */
export function hasBuyerBrief(contact: Contact): boolean {
  const source = resolveRequirementSource(contact);

  return Boolean(
    source.min_budget ||
    source.max_budget ||
    source.pref_budget_min ||
    source.pref_budget_max ||
    source.no_budget ||
    source.areas_of_interest?.length ||
    source.pref_areas?.length ||
    source.projects_of_interest?.length ||
    source.property_interests?.length ||
    source.pref_property_types?.length ||
    source.pref_property_categories?.length ||
    source.pref_bhk_min ||
    source.pref_bhk_max ||
    source.min_roi ||
    source.requires_tenanted === true ||
    source.pref_requires_tenanted === true ||
    source.requirements?.trim()
  );
}

export interface CuratedMatch {
  property: Property;
  score: number;
  details: MatchDetails;
  reasons: string[];
}

/** Score below which a listing isn't worth putting in front of a
 *  buyer — the same floor the Deal Mode sweep uses. */
export const MIN_BUYER_MATCH_SCORE = 60;

/** A match pushed to a buyer unprompted needs the place to fit (or the
 *  buyer waived it) or the price inside a budget they stated: type and
 *  size alone sent a Rajankunte site to a Huskur villa-plot buyer. */
export function isAlertWorthyMatch(details: MatchDetails): boolean {
  return (
    details.location === 'match' ||
    details.location === 'partial' ||
    details.project === 'match' ||
    details.named_area === 'match' ||
    details.location_waived === true ||
    details.budget === 'match'
  );
}

export function matchReasons(details: MatchDetails): string[] {
  const reasons: string[] = [];
  // Leads, and takes the place of the location line: a named-project
  // hit forces location to 'match' in the engine whether or not the
  // buyer's stated areas cover the property, so "In your area" would be
  // a claim nothing actually checked.
  if (details.project === 'match') reasons.push('Project you asked for');
  if (details.type === 'match') reasons.push('Type you asked for');
  else if (details.type === 'partial') reasons.push('Same category');
  if (details.project !== 'match') {
    if (details.location === 'match') reasons.push('In your area');
    else if (details.location === 'partial') reasons.push('Same city');
  }
  if (details.budget === 'match') reasons.push('Within budget');
  else if (details.budget === 'partial') reasons.push('Just off budget');
  if (details.bhk === 'match') reasons.push('BHK fits');
  if (details.facing === 'match') reasons.push('Facing you asked for');
  if (details.tower === 'match') reasons.push('Tower you asked for');
  if (details.floor === 'match') reasons.push('Floor you asked for');
  if (details.roi === 'match') reasons.push('Meets your yield');
  return reasons;
}

/**
 * Ranks a pool of listings for one buyer, best first: the locality the
 * buyer named leads, ordered by type fit, then score. Ties break on
 * price ascending so the cheapest equally-good option leads.
 */
export function curateForBuyer(
  properties: Property[],
  contact: Contact,
  opts: { limit?: number; minScore?: number; rentalIncomeOnly?: boolean } = {}
): CuratedMatch[] {
  const minScore = opts.minScore ?? MIN_BUYER_MATCH_SCORE;
  const matches: CuratedMatch[] = [];

  for (const property of properties) {
    if (
      opts.rentalIncomeOnly &&
      (isTeaserGated(property) || !propertyEarnsRent(property))
    )
      continue;
    let result;
    try {
      result = getMatchingContacts(property, [contact])[0];
    } catch {
      continue;
    }
    if (
      !result ||
      (result.score < minScore && result.details.named_area !== 'match')
    )
      continue;
    matches.push({
      property,
      score: result.score,
      details: result.details,
      reasons: matchReasons(result.details),
    });
  }

  matches.sort((a, b) => {
    const order = compareForBuyer(a, b);
    if (order !== 0) return order;
    return priceOf(a.property) - priceOf(b.property);
  });

  return opts.limit ? matches.slice(0, opts.limit) : matches;
}

function priceOf(property: Property): number {
  if (property.listing_type === 'Rent')
    return Number(property.rent_per_month || 0);
  return Number(property.price || 0);
}

/**
 * Merges curated lists from several agencies into one feed. A buyer
 * registered with two brokerages that both list the same property
 * should see it once, at its best score.
 */
export function mergeCuratedFeeds(
  feeds: CuratedMatch[][],
  limit: number
): CuratedMatch[] {
  const best = new Map<string, CuratedMatch>();
  for (const feed of feeds) {
    for (const match of feed) {
      const existing = best.get(match.property.id);
      if (!existing || match.score > existing.score)
        best.set(match.property.id, match);
    }
  }
  return [...best.values()]
    .sort((a, b) => {
      const order = compareForBuyer(a, b);
      if (order !== 0) return order;
      return priceOf(a.property) - priceOf(b.property);
    })
    .slice(0, limit);
}
