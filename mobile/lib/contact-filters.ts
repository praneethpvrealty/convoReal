/**
 * The Contacts tab's attribute filters — classification, tag, budget
 * band, area of interest and sort order.
 *
 * Ported from the web Contacts page's Filters dialog
 * (src/app/(dashboard)/contacts/contacts-content.tsx), which is the
 * source of truth for the semantics: a min budget admits contacts with
 * no budget set, a max budget does not, and the areas are spelling
 * groups from /api/contacts/area-options — any number at once, matched
 * by overlap against both area columns (lib/contact-area-options.ts).
 * Kept in step by src/lib/mobile-parity.test.ts.
 */
export { BUDGET_STEPS, budgetStepLabel } from '@/lib/money-ladder';

export type ContactSort =
  | 'created_desc'
  | 'updated_desc'
  | 'name_asc'
  | 'name_desc'
  | 'last_contacted_desc'
  | 'max_budget_desc'
  | 'max_budget_asc';

export interface ContactFilters {
  classification: string | null;
  tagId: string | null;
  minBudget: number | null;
  maxBudget: number | null;
  areas: string[];
  sort: ContactSort;
}

export const EMPTY_FILTERS: ContactFilters = {
  classification: null,
  tagId: null,
  minBudget: null,
  maxBudget: null,
  areas: [],
  sort: 'created_desc',
};

/** The orders the web Filters drawer offers. */
export const SORT_OPTIONS: { key: ContactSort; label: string }[] = [
  { key: 'created_desc', label: 'Newest' },
  { key: 'updated_desc', label: 'Recently modified' },
  { key: 'name_asc', label: 'Name A–Z' },
  { key: 'name_desc', label: 'Name Z–A' },
  { key: 'last_contacted_desc', label: 'Last contacted' },
  { key: 'max_budget_desc', label: 'Budget high' },
  { key: 'max_budget_asc', label: 'Budget low' },
];

/** Column and direction for a sort key. `created_desc` is the default
 *  the list has always used. */
export function sortColumn(sort: ContactSort): {
  column: string;
  ascending: boolean;
} {
  switch (sort) {
    case 'name_asc':
      return { column: 'name', ascending: true };
    case 'name_desc':
      return { column: 'name', ascending: false };
    case 'last_contacted_desc':
      return { column: 'last_contacted_at', ascending: false };
    case 'max_budget_desc':
      return { column: 'max_budget', ascending: false };
    case 'max_budget_asc':
      return { column: 'max_budget', ascending: true };
    case 'updated_desc':
      return { column: 'updated_at', ascending: false };
    default:
      return { column: 'created_at', ascending: false };
  }
}

/** How many narrowing filters are on. Sort is an ordering, not a
 *  narrowing, so it stays out of the badge — same as the web chip. Any
 *  number of areas is one filter, as on web. */
export function activeFilterCount(filters: ContactFilters): number {
  return (
    [
      filters.classification,
      filters.tagId,
      filters.minBudget,
      filters.maxBudget,
    ].filter((v) => v !== null).length + (filters.areas.length > 0 ? 1 : 0)
  );
}

/** True once anything at all differs from the defaults, sort included —
 *  what "Clear all" acts on. */
export function isDirty(filters: ContactFilters): boolean {
  return activeFilterCount(filters) > 0 || filters.sort !== 'created_desc';
}

/** Stable identity for the react-query key. */
export function filtersKey(filters: ContactFilters): string {
  return [
    filters.classification ?? '',
    filters.tagId ?? '',
    filters.minBudget ?? '',
    filters.maxBudget ?? '',
    filters.areas.join('+'),
    filters.sort,
  ].join('|');
}

/** Whether the list is narrowed past its segment — by a search, the
 *  "Enquired for" filter or any attribute filter. */
export function isNarrowed(state: {
  search: string;
  interest: boolean;
  filterCount: number;
}): boolean {
  return (
    state.search.trim().length > 0 || state.interest || state.filterCount > 0
  );
}

export type SegmentCounts = Record<
  | 'active'
  | 'pending_review'
  | 'favorites'
  | 'transacted'
  | 'market_active'
  | 'archived',
  number
>;

/** The columns the segment rules read, and nothing else. */
export const SEGMENT_TALLY_COLUMNS =
  'id, status, is_archived, is_favorite, lead_temp, last_inquired_property_id';

export type SegmentTallyRow = {
  id: string;
  status: string | null;
  is_archived: boolean | null;
  is_favorite: boolean | null;
  lead_temp: string | null;
  last_inquired_property_id: string | null;
};

/** Most contacts a narrowed list is tallied over. Past it the pills
 *  fall back to the open segment's own count, so the read stays bounded
 *  however large the account grows. */
export const NARROWED_TALLY_CAP = 500;

/**
 * How many of a narrowed list's contacts sit in each segment, by the
 * rules the list query and contacts_tab_counts apply: every segment but
 * Archived is over unarchived contacts, Favourites ignores status,
 * Transacted is an active contact with a won deal, and Active Buyers an
 * active contact that is HOT or has enquired about a listing.
 */
export function narrowedSegmentCounts(
  rows: readonly SegmentTallyRow[],
  wonContactIds: ReadonlySet<string>
): SegmentCounts {
  const counts: SegmentCounts = {
    active: 0,
    pending_review: 0,
    favorites: 0,
    transacted: 0,
    market_active: 0,
    archived: 0,
  };
  for (const row of rows) {
    if (row.is_archived) {
      counts.archived += 1;
      continue;
    }
    if (row.is_favorite) counts.favorites += 1;
    if (row.status === 'pending_review') counts.pending_review += 1;
    if (row.status !== 'active') continue;
    counts.active += 1;
    if (wonContactIds.has(row.id)) counts.transacted += 1;
    if (row.lead_temp === 'HOT' || row.last_inquired_property_id)
      counts.market_active += 1;
  }
  return counts;
}

/**
 * The number a segment pill carries. Unnarrowed, every pill shows its
 * account-wide count. Narrowed, those would contradict the list, so each
 * pill carries how many contacts the narrowed list holds in its segment.
 * Undefined means the pill shows its label alone.
 */
export function segmentChipCount(state: {
  narrowed: boolean;
  accountCount: number | undefined;
  resultCount: number | null | undefined;
}): number | undefined {
  if (!state.narrowed) return state.accountCount;
  return state.resultCount ?? undefined;
}
