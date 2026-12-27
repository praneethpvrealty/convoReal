import {
  INTEREST_SELECTION_CAP,
  type InterestSelection,
} from '@shared/lib/contacts/interest-selection';

/**
 * The Contacts tab's "Enquired for" filter — narrow the list to the
 * people who showed interest in one property, or in anything inside one
 * project.
 *
 * Web (contacts-content.tsx) has the same two axes: starred-property
 * chips plus a project picker (projectOptions is ported from
 * src/lib/contacts/contact-interest.ts, kept in step by the web repo's
 * mobile-parity test). Mobile additionally lets any listing be chosen
 * by search: a tower's buyers are spread across its units, so a
 * per-unit chip finds a fraction of them.
 *
 * `value` is a property id for `property` and a project NAME for
 * `project` — properties.project (TEXT) stays authoritative for units
 * that predate the projects table (migration 227), so matching on the
 * name catches linked and unlinked units alike.
 */
export type InterestFilter = {
  kind: 'property' | 'project';
  value: string;
  label: string;
};

export function withoutInterestedProperty<T extends { id: string }>(
  properties: T[] | undefined,
  propertyId: string
): T[] | undefined {
  return properties?.filter((property) => property.id !== propertyId);
}

export function withoutLastInquiredProperty<
  T extends { last_inquired_property_id?: string | null },
>(contact: T | null | undefined, propertyId: string): T | null | undefined {
  if (!contact || contact.last_inquired_property_id !== propertyId) {
    return contact;
  }
  return { ...contact, last_inquired_property_id: null };
}

const LISTING_SEARCH_COLUMNS = [
  'property_code',
  'title',
  'project',
  'location',
  'sublocality',
  'city',
];

/**
 * PostgREST `or` filter for the picker's listing search. A flat is often
 * titled after its builder while the tower the agent knows it by sits in
 * the address ("Meridian Park, Tower 3"), so the address columns are
 * searched alongside code, title and project. The term travels quoted
 * with its punctuation intact: PostgREST splits an or() on commas, and
 * "Meridian Park, Tower 3" has to match the stored address comma and
 * all. Null when the search has nothing left to match on.
 */
export function interestListingSearchFilter(search: string): string | null {
  const term = search.replace(/[*%]/g, '').replace(/\s+/g, ' ').trim();
  if (!term) return null;
  const like = `"%${term.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}%"`;
  return LISTING_SEARCH_COLUMNS.map((col) => `${col}.ilike.${like}`).join(',');
}

/** Second line of a listing row: title (when the code is the headline),
 *  project, then the address a search may have matched on. */
export function interestListingSubtitle(listing: {
  property_code?: string | null;
  title?: string | null;
  project?: string | null;
  location?: string | null;
  sublocality?: string | null;
}): string | undefined {
  const parts = [
    listing.property_code ? listing.title : null,
    listing.project,
    listing.location || listing.sublocality,
  ]
    .map((part) => part?.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** Chip text for the active filter. Property codes are short; project
 *  names are not, and the chip sits in a scrolling row beside five
 *  segment pills. */
export function interestChipLabel(filter: InterestFilter, max = 18): string {
  const label = filter.label.trim();
  return label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;
}

/**
 * Distinct projects across a bounded page of inventory rows, with how
 * many units of each this account holds. Deduped case-insensitively —
 * "Prestige Lakeside" and "prestige lakeside" are one tower typed twice
 * — keeping the first spelling seen. Ordered by unit count so the
 * projects worth filtering by are at the top.
 */
export function projectOptions(
  rows: { project?: string | null }[],
  search = ''
): { name: string; count: number }[] {
  const term = search.trim().toLowerCase();
  const byKey = new Map<string, { name: string; count: number }>();
  for (const row of rows) {
    const name = row.project?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = byKey.get(key);
    if (existing) existing.count += 1;
    else byKey.set(key, { name, count: 1 });
  }
  return Array.from(byKey.values())
    .filter((p) => !term || p.name.toLowerCase().includes(term))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function isInterestChosen(
  chosen: InterestFilter[],
  option: Pick<InterestFilter, 'kind' | 'value'>
): boolean {
  return chosen.some((c) => c.kind === option.kind && c.value === option.value);
}

/** The multi-select "Enquired for" filter: tapping a chosen option drops
 *  it, tapping another adds it, up to the shared selection cap. */
export function toggleInterestFilter(
  chosen: InterestFilter[],
  option: InterestFilter
): InterestFilter[] {
  if (isInterestChosen(chosen, option)) {
    return chosen.filter(
      (c) => !(c.kind === option.kind && c.value === option.value)
    );
  }
  if (chosen.length >= INTEREST_SELECTION_CAP) return chosen;
  return [...chosen, option];
}

export function toInterestSelection(
  chosen: InterestFilter[]
): InterestSelection {
  return {
    propertyIds: chosen
      .filter((c) => c.kind === 'property')
      .map((c) => c.value),
    projects: chosen.filter((c) => c.kind === 'project').map((c) => c.value),
  };
}

/** Pill text for a selection: the one label, or the first and how many
 *  more. */
export function interestSelectionLabel(chosen: InterestFilter[]): string {
  if (chosen.length === 0) return '';
  if (chosen.length === 1) return interestChipLabel(chosen[0]);
  return `${interestChipLabel(chosen[0], 12)} +${chosen.length - 1}`;
}
