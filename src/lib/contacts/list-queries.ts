import type { TypedSupabaseClient } from '@/lib/supabase/database';
import type { Contact, ShowcaseSettings, Tag } from '@/types';
import { CONTACT_LIST_COLUMNS } from '@/lib/contacts/list-columns';
import {
  AREA_FILTER_COLUMNS,
  areaOverlapFilter,
  areaSearchVariants,
  type AreaOption,
} from '@/lib/contacts/area-variants';
import { projectOptions } from '@/lib/contacts/contact-interest';
import { contactTextSearchFilters } from '@/lib/contacts/search-filter';
import { parsePropertyQuery } from '@/lib/search-parser';
import {
  INTEREST_CONTACT_CAP,
  interestCountRequest,
  toInterestCounts,
  type InterestCounts,
} from '@/lib/contacts/interest-counts';
import { NARROWED_TALLY_CAP } from '@/lib/contacts/narrowed-tally';
import { STARRED_PROPERTY_CAP } from '@/lib/starred-properties';

type DB = TypedSupabaseClient;

export const CONTACTS_PAGE_SIZE = 25;

// One project's units are scanned to a ceiling comfortably past any
// real tower, as on the mobile port (mobile/app/(app)/(tabs)/contacts.tsx).
const PROJECT_UNIT_CAP = 200;
const PROJECT_SCAN_LIMIT = 400;

export type ContactListTab =
  | 'active'
  | 'pending_review'
  | 'favorites'
  | 'transacted'
  | 'market_active'
  | 'archived';

export interface ContactListParams {
  accountId: string;
  page: number;
  tab: ContactListTab;
  sort: string;
  search: string;
  classification: string;
  tag: string;
  minBudget: string;
  maxBudget: string;
  areas: string[];
  areaVariants: string[];
  interestProperty: string;
  interestProject: string;
}

export interface ContactTabCounts {
  activeCount: number;
  reviewCount: number;
  favoritesCount: number;
  transactedCount: number;
  marketActiveCount: number;
  archivedCount: number;
}

export interface ContactListPage {
  contacts: Contact[];
  totalCount: number;
  contactTagsByContact: Record<string, string[]>;
}

// A set-returning function is projected to the selected columns before
// PostgREST orders it, so every column the list can sort by has to be
// in CONTACT_LIST_COLUMNS. Each row's tag ids ride along as an embed.
export const CONTACT_LIST_SELECT = `${CONTACT_LIST_COLUMNS}, contact_tags(tag_id)`;

type ContactListRow = Contact & {
  contact_tags: { tag_id: string }[] | null;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StarredProperty {
  id: string;
  property_code: string | null;
  title: string;
}

export async function loadContactsShowcaseSettings(
  db: DB,
  accountId: string
): Promise<ShowcaseSettings | null> {
  const { data } = await db
    .from('showcase_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  return (data as ShowcaseSettings | null) ?? null;
}

export async function loadTagsMap(db: DB): Promise<Record<string, Tag>> {
  const { data } = await db.from('tags').select('*');
  const map: Record<string, Tag> = {};
  ((data ?? []) as Tag[]).forEach((t) => (map[t.id] = t));
  return map;
}

// The "Area" filter chips and the search box's locality expansion:
// every stored locality, distinct-counted in SQL and grouped by
// spelling by /api/contacts/area-options. Cached for 5 minutes and —
// unlike fetchTags/fetchContacts — only loaded when the Filters panel
// opens or a search runs, not on every Contacts page mount.
export async function loadAreaOptions(): Promise<AreaOption[]> {
  try {
    const res = await fetch('/api/contacts/area-options');
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: AreaOption[] };
    return Array.isArray(body.data) ? body.data : [];
  } catch {
    return [];
  }
}

// Load the account's starred properties for the quick-filter chips.
// Errors (e.g. migration 120 not applied yet) just hide the chips.
export async function loadStarredProperties(
  db: DB,
  accountId: string
): Promise<StarredProperty[]> {
  const { data } = await db
    .from('properties')
    .select('id, property_code, title')
    .eq('account_id', accountId)
    .eq('is_starred', true)
    .order('updated_at', { ascending: false })
    .limit(STARRED_PROPERTY_CAP);
  return data || [];
}

// Distinct project names for the project filter — read off inventory
// rows, not the projects table, so unlinked units still count.
export async function loadProjectChoices(
  db: DB,
  accountId: string
): Promise<{ name: string; count: number }[]> {
  const { data } = await db
    .from('properties')
    .select('project')
    .eq('account_id', accountId)
    .not('project', 'is', null)
    .limit(PROJECT_SCAN_LIMIT);
  return projectOptions(data ?? []);
}

/** The search box's area clause: a typed locality stands for every
 *  stored spelling of it, so "Brookfield" finds "Brookefield" too. */
const areaSearchClause = (term: string, options: AreaOption[]) => {
  const variants = areaSearchVariants(term, options);
  return variants.length > 0
    ? areaOverlapFilter(AREA_FILTER_COLUMNS, variants)
    : '';
};

export type ContactNarrowingParams = Omit<
  ContactListParams,
  'page' | 'tab' | 'sort'
>;

/** What a search, the interest filter and the attribute filters reduce
 *  the list to, apart from its tab: resolved once, then applied to the
 *  page request and to the read that feeds the narrowed tab counts. */
export interface ContactNarrowing {
  classification: string | null;
  maxBudget: number | null;
  anyOf: string[];
  contactIds: string[] | null;
}

export function isContactListNarrowed(params: ContactNarrowingParams): boolean {
  return (
    params.search.trim().length > 0 ||
    params.classification !== 'All' ||
    params.tag !== 'All' ||
    params.minBudget !== 'All' ||
    params.maxBudget !== 'All' ||
    params.areas.length > 0 ||
    params.interestProperty !== 'All' ||
    params.interestProject !== 'All'
  );
}

/** Null when the filters can match nobody. */
export async function resolveContactNarrowing(
  db: DB,
  params: ContactNarrowingParams,
  areaOptions: () => Promise<AreaOption[]>
): Promise<ContactNarrowing | null> {
  const {
    accountId,
    search,
    classification,
    tag,
    minBudget,
    maxBudget,
    areas,
    areaVariants,
    interestProperty,
    interestProject,
  } = params;

  if (tag !== 'All' && !UUID_PATTERN.test(tag)) return null;

  const anyOf: string[] = [];
  let contactIds: string[] | null = null;

  if (interestProperty !== 'All' || interestProject !== 'All') {
    // First-choice interest only: the contact's primary inquiry
    // (last_inquired_property_id — set by the property form's
    // interested-contacts link and by the portal-email webhook's
    // top-scored match) OR a manual log from the contact detail view.
    // Non-Manual junction rows are excluded — the webhook historically
    // recorded every fuzzy match (score >= 2), so a type-only near-miss
    // could drag unrelated contacts into the chip.
    //
    // Under a project filter the same sources run across every unit
    // of the tower, plus contacts who NAMED the project in their
    // stated preferences — the agent-entered list and the
    // AI-extracted one — which is where most of a tower's buyers
    // actually live.
    let interestPropertyIds: string[] = [interestProperty];
    if (interestProject !== 'All') {
      const { data: unitRows } = await db
        .from('properties')
        .select('id')
        .eq('account_id', accountId)
        .eq('project', interestProject)
        .limit(PROJECT_UNIT_CAP);
      interestPropertyIds = (unitRows || []).map((r) => r.id);
    }
    const noRows = Promise.resolve({ data: [] as { id: string }[] });
    const [inquiryRes, lastInquiredRes, enteredRes, extractedRes] =
      await Promise.all([
        interestPropertyIds.length
          ? db
              .from('contact_property_inquiries')
              .select('contact_id')
              .in('property_id', interestPropertyIds)
              .eq('inquiry_source', 'Manual')
              .limit(INTEREST_CONTACT_CAP)
          : Promise.resolve({ data: [] as { contact_id: string }[] }),
        interestPropertyIds.length
          ? db
              .from('contacts')
              .select('id')
              .eq('account_id', accountId)
              .in('last_inquired_property_id', interestPropertyIds)
              .order('is_archived', { ascending: true })
              .limit(INTEREST_CONTACT_CAP)
          : noRows,
        interestProject !== 'All'
          ? db
              .from('contacts')
              .select('id')
              .eq('account_id', accountId)
              .contains('projects_of_interest', [interestProject])
              .order('is_archived', { ascending: true })
              .limit(INTEREST_CONTACT_CAP)
          : noRows,
        interestProject !== 'All'
          ? db
              .from('contacts')
              .select('id')
              .eq('account_id', accountId)
              .contains('pref_projects', [interestProject])
              .order('is_archived', { ascending: true })
              .limit(INTEREST_CONTACT_CAP)
          : noRows,
      ]);
    const interestedIds = Array.from(
      new Set(
        [
          ...(inquiryRes.data?.map((r) => r.contact_id) || []),
          ...(lastInquiredRes.data?.map((r) => r.id) || []),
          ...(enteredRes.data?.map((r) => r.id) || []),
          ...(extractedRes.data?.map((r) => r.id) || []),
        ].filter(Boolean)
      )
    ).slice(0, INTEREST_CONTACT_CAP);
    if (interestedIds.length === 0) return null;
    contactIds = interestedIds;
  }

  if (minBudget !== 'All') {
    const minVal = Number(minBudget);
    anyOf.push(`max_budget.gte.${minVal},no_budget.eq.true`);
  }

  if (areas.length > 0) {
    // Every spelling of every selected area group, against both
    // the explicit (areas_of_interest) and the profile-extracted
    // (pref_areas) preferences.
    if (areaVariants.length === 0) return null;
    anyOf.push(areaOverlapFilter(AREA_FILTER_COLUMNS, areaVariants));
  }

  if (search.trim()) {
    const parsed = parsePropertyQuery(search.trim());
    const areaOptionsForSearch = await areaOptions();
    const isNlpQuery =
      parsed.locations.length > 0 ||
      parsed.types.length > 0 ||
      parsed.bedrooms !== null ||
      parsed.minPrice !== null ||
      parsed.maxPrice !== null;

    if (isNlpQuery) {
      // 1. Fetch contact IDs from notes matching locations, types, and bedrooms in parallel
      const getLocNotes = async (): Promise<{ contact_id: string }[]> => {
        if (parsed.locations.length === 0) return [];
        const locFilters = parsed.locations
          .map((loc) => `note_text.ilike.%${loc}%`)
          .join(',');
        const { data } = await db
          .from('contact_notes')
          .select('contact_id')
          .eq('account_id', accountId)
          .or(locFilters);
        return data || [];
      };

      const getTypeNotes = async (): Promise<{ contact_id: string }[]> => {
        if (parsed.types.length === 0) return [];
        const typeFilters = parsed.types
          .map((type) => `note_text.ilike.%${type}%`)
          .join(',');
        const { data } = await db
          .from('contact_notes')
          .select('contact_id')
          .eq('account_id', accountId)
          .or(typeFilters);
        return data || [];
      };

      const getBedNotes = async (): Promise<{ contact_id: string }[]> => {
        if (parsed.bedrooms === null) return [];
        const b = parsed.bedrooms;
        const bedFilters = `note_text.ilike.%${b}%bhk%,note_text.ilike.%${b}%bedroom%,note_text.ilike.%${b}%bed%`;
        const { data } = await db
          .from('contact_notes')
          .select('contact_id')
          .eq('account_id', accountId)
          .or(bedFilters);
        return data || [];
      };

      // 2. Fetch contact IDs from tags matching types
      const getTagContactIds = async (): Promise<string[]> => {
        if (parsed.types.length === 0) return [];
        const tagFilters = parsed.types.map((t) => `name.ilike.${t}`).join(',');
        const { data: tags } = await db
          .from('tags')
          .select('id')
          .or(tagFilters);

        const tagIds = (tags || []).map((t) => t.id);
        if (tagIds.length === 0) return [];
        const { data: ctData } = await db
          .from('contact_tags')
          .select('contact_id')
          .in('tag_id', tagIds);
        return (ctData || []).map((ct) => ct.contact_id).filter(Boolean);
      };

      const [locNotes, typeNotes, bedNotes, tagContactIds] = await Promise.all([
        getLocNotes(),
        getTypeNotes(),
        getBedNotes(),
        getTagContactIds(),
      ]);

      const locNoteContactIds = Array.from(
        new Set(locNotes.map((n) => n.contact_id).filter(Boolean))
      );
      const typeNoteContactIds = Array.from(
        new Set(typeNotes.map((n) => n.contact_id).filter(Boolean))
      );
      const bedNoteContactIds = Array.from(
        new Set(bedNotes.map((n) => n.contact_id).filter(Boolean))
      );

      // Combine type note and tag IDs
      const typeContactIds = Array.from(
        new Set([...typeNoteContactIds, ...tagContactIds])
      );

      // Limit lists to prevent URL length limits (HTTP 414)
      const safeLocIds = locNoteContactIds.slice(0, 150);
      const safeTypeIds = typeContactIds.slice(0, 150);
      const safeBedIds = bedNoteContactIds.slice(0, 150);

      // 3. Apply location filters
      if (parsed.locations.length > 0) {
        let locOrs = parsed.locations
          .map(
            (loc) =>
              `requirements.ilike.%${loc}%,` +
              (areaSearchClause(loc, areaOptionsForSearch) ||
                `areas_of_interest.cs.{"${loc}"},pref_areas.cs.{"${loc}"}`)
          )
          .join(',');
        if (safeLocIds.length > 0) {
          locOrs += `,id.in.(${safeLocIds.join(',')})`;
        }
        anyOf.push(locOrs);
      }

      // 4. Apply type filters
      if (parsed.types.length > 0) {
        let typeOrs = parsed.types
          .map(
            (t) => `requirements.ilike.%${t}%,property_interests.cs.{"${t}"}`
          )
          .join(',');
        if (safeTypeIds.length > 0) {
          typeOrs += `,id.in.(${safeTypeIds.join(',')})`;
        }
        anyOf.push(typeOrs);
      }

      // 5. Apply bedroom filters
      if (parsed.bedrooms !== null) {
        const b = parsed.bedrooms;
        let bedOrs = `requirements.ilike.%${b}%bhk%,requirements.ilike.%${b}%bedroom%,requirements.ilike.%${b}%bed%`;
        if (safeBedIds.length > 0) {
          bedOrs += `,id.in.(${safeBedIds.join(',')})`;
        }
        anyOf.push(bedOrs);
      }

      // 6. Apply budget filters (overlap logic)
      if (parsed.maxPrice !== null) {
        anyOf.push(`min_budget.lte.${parsed.maxPrice},min_budget.is.null`);
      }
      if (parsed.minPrice !== null) {
        anyOf.push(
          `max_budget.gte.${parsed.minPrice},max_budget.is.null,no_budget.eq.true`
        );
      }

      // 7. Fallback for remaining search text
      if (parsed.remainingSearch) {
        const term = `%${parsed.remainingSearch}%`;
        const { data: matchedNotes } = await db
          .from('contact_notes')
          .select('contact_id')
          .eq('account_id', accountId)
          .ilike('note_text', term);

        const remainingNoteContactIds = matchedNotes
          ? Array.from(
              new Set(matchedNotes.map((n) => n.contact_id).filter(Boolean))
            )
          : [];
        const safeRemainingIds = remainingNoteContactIds.slice(0, 150);

        const orParts = contactTextSearchFilters(parsed.remainingSearch);
        const remainingAreas = areaSearchClause(
          parsed.remainingSearch,
          areaOptionsForSearch
        );
        if (remainingAreas) orParts.push(remainingAreas);
        if (safeRemainingIds.length > 0) {
          orParts.push(`id.in.(${safeRemainingIds.join(',')})`);
        }
        if (orParts.length > 0) anyOf.push(orParts.join(','));
      }
    } else {
      // Simple text-search query fallback
      const term = `%${search.trim()}%`;
      const { data: matchedNotes } = await db
        .from('contact_notes')
        .select('contact_id')
        .eq('account_id', accountId)
        .ilike('note_text', term);

      const noteContactIds = matchedNotes
        ? Array.from(
            new Set(matchedNotes.map((n) => n.contact_id).filter(Boolean))
          )
        : [];
      const safeNoteIds = noteContactIds.slice(0, 150);

      const orParts = contactTextSearchFilters(search);
      const searchAreas = areaSearchClause(search, areaOptionsForSearch);
      if (searchAreas) orParts.push(searchAreas);
      if (safeNoteIds.length > 0) {
        orParts.push(`id.in.(${safeNoteIds.join(',')})`);
      }
      if (orParts.length > 0) anyOf.push(orParts.join(','));
    }
  }

  return {
    classification: classification === 'All' ? null : classification,
    maxBudget: maxBudget === 'All' ? null : Number(maxBudget),
    anyOf,
    contactIds,
  };
}

const NO_CONTACT_ID = '00000000-0000-0000-0000-000000000000';

function narrowedContacts(
  db: DB,
  accountId: string,
  tag: string,
  narrowing: ContactNarrowing | null,
  counted: boolean
) {
  const options = counted ? ({ count: 'exact' } as const) : undefined;
  let query =
    tag !== 'All' && UUID_PATTERN.test(tag)
      ? db.rpc(
          'contacts_listable_tagged',
          { p_account_id: accountId, p_tag_id: tag },
          options
        )
      : db.rpc('contacts_listable', { p_account_id: accountId }, options);
  if (!narrowing) return query.eq('id', NO_CONTACT_ID);
  if (narrowing.classification) {
    query = query.eq('classification', narrowing.classification);
  }
  if (narrowing.maxBudget !== null) {
    query = query.lte('max_budget', narrowing.maxBudget);
  }
  if (narrowing.contactIds) query = query.in('id', narrowing.contactIds);
  for (const filter of narrowing.anyOf) query = query.or(filter);
  return query;
}

export const CONTACTS_LOAD_TIMEOUT_MS = 20_000;

export async function withContactsDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('contacts fetch timed out after 20s')),
      CONTACTS_LOAD_TIMEOUT_MS
    );
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function loadContactsPage(
  db: DB,
  params: ContactListParams,
  areaOptions: () => Promise<AreaOption[]>,
  narrowing: () => Promise<ContactNarrowing | null> = () =>
    resolveContactNarrowing(db, params, areaOptions)
): Promise<ContactListPage> {
  return withContactsDeadline(runContactsPage(db, params, narrowing));
}

async function runContactsPage(
  db: DB,
  params: ContactListParams,
  narrowing: () => Promise<ContactNarrowing | null>
): Promise<ContactListPage> {
  const { accountId, page, tab, sort, tag } = params;

  const from = page * CONTACTS_PAGE_SIZE;
  const to = from + CONTACTS_PAGE_SIZE - 1;

  // contacts_listable returns the account's contacts already less the
  // three kinds that are never listed: a merged contact (folded into
  // another and kept only so its history resolves — listing it shows
  // the same person twice), a chain-only contact (a re-share
  // intermediary's attribution, not a lead of this account — listing
  // them turns the consent chain into a poachable contact list) and
  // the team's own numbers. One request carries the page, its exact
  // count and each row's tag ids. The tag filter is a join inside
  // contacts_listable_tagged, not an id list in the request URL.
  let query = narrowedContacts(
    db,
    accountId,
    tag,
    await narrowing(),
    true
  ).select(CONTACT_LIST_SELECT);

  // Archived contacts are filed away on purpose: they leave every
  // other view rather than being sprinkled through it, which is
  // the point of archiving a list you can no longer read.
  query =
    tab === 'archived'
      ? query.eq('is_archived', true)
      : query.eq('is_archived', false);

  if (tab === 'archived') {
    // Deliberately unscoped by status — an archived contact is
    // filed regardless of where it sat before.
  } else if (tab === 'active' || tab === 'pending_review') {
    query = query.eq('status', tab);
  } else if (tab === 'favorites') {
    // Intentionally unscoped by status — a contact parked in
    // pending_review is exactly the kind an agent stars to return to.
    query = query.eq('is_favorite', true);
  } else {
    // transacted and market_active are active contacts
    query = query.eq('status', 'active');

    if (tab === 'transacted') {
      const { data: wonDeals } = await db
        .from('deals')
        .select('contact_id')
        .eq('status', 'won');
      const transactedContactIds = Array.from(
        new Set(
          wonDeals
            ?.map((d) => d.contact_id)
            .filter((id): id is string => Boolean(id)) || []
        )
      );
      if (transactedContactIds.length > 0) {
        query = query.in('id', transactedContactIds);
      } else {
        query = query.eq('id', NO_CONTACT_ID);
      }
    } else if (tab === 'market_active') {
      query = query.or(
        'lead_temp.eq.HOT,last_inquired_property_id.not.is.null'
      );
    }
  }

  // Apply sorting logic
  if (sort === 'name_asc') {
    query = query.order('name', { ascending: true, nullsFirst: false });
  } else if (sort === 'name_desc') {
    query = query.order('name', {
      ascending: false,
      nullsFirst: false,
    });
  } else if (sort === 'last_contacted_desc') {
    query = query.order('last_contacted_at', {
      ascending: false,
      nullsFirst: false,
    });
  } else if (sort === 'last_contacted_asc') {
    query = query.order('last_contacted_at', {
      ascending: true,
      nullsFirst: false,
    });
  } else if (sort === 'max_budget_desc') {
    query = query.order('max_budget', {
      ascending: false,
      nullsFirst: false,
    });
  } else if (sort === 'max_budget_asc') {
    query = query.order('max_budget', {
      ascending: true,
      nullsFirst: false,
    });
  } else if (sort === 'updated_desc') {
    query = query.order('updated_at', { ascending: false });
  } else {
    query = query.order('created_at', { ascending: false });
  }

  query = query.range(from, to);

  const { data, count, error } = await query;

  if (error) throw error;

  const tagsByContact: Record<string, string[]> = {};
  const contacts = ((data ?? []) as unknown as ContactListRow[]).map(
    ({ contact_tags: contactTags, ...contact }) => {
      if (contactTags && contactTags.length > 0) {
        tagsByContact[contact.id] = contactTags.map((ct) => ct.tag_id);
      }
      return contact as Contact;
    }
  );

  return {
    contacts,
    totalCount: count ?? 0,
    contactTagsByContact: tagsByContact,
  };
}

// Six tab counters from one scan of the account's contacts
// (migration 20261003174500); the staff and won-deal rules
// live in SQL, shared with the mobile tab. Its own query, so the
// list never waits on it and a page turn does not recount.
export async function loadContactTabCounts(
  db: DB,
  accountId: string
): Promise<ContactTabCounts> {
  const { data: tabCountsRow, error } = await db
    .rpc('contacts_tab_counts', { p_account_id: accountId })
    .maybeSingle();
  if (error) throw error;
  return toTabCounts(tabCountsRow);
}

type TabCountsRow = Record<
  | 'active'
  | 'pending_review'
  | 'favorites'
  | 'transacted'
  | 'market_active'
  | 'archived',
  number
>;

function toTabCounts(row: TabCountsRow | null): ContactTabCounts {
  return {
    activeCount: row?.active ?? 0,
    reviewCount: row?.pending_review ?? 0,
    favoritesCount: row?.favorites ?? 0,
    transactedCount: row?.transacted ?? 0,
    marketActiveCount: row?.market_active ?? 0,
    archivedCount: row?.archived ?? 0,
  };
}

// The same six counters over a narrowed list: its contact ids are read
// once, bounded, and tallied by contacts_tab_counts_for under the rules
// of contacts_tab_counts. Null past the bound, so the tabs fall back to
// the open tab's own total.
export async function loadNarrowedTabCounts(
  db: DB,
  params: ContactNarrowingParams,
  narrowing: () => Promise<ContactNarrowing | null>
): Promise<ContactTabCounts | null> {
  const { accountId, tag } = params;
  const resolved = await narrowing();
  if (!resolved) return toTabCounts(null);
  const { data: rows, error: idsError } = await narrowedContacts(
    db,
    accountId,
    tag,
    resolved,
    false
  )
    .select('id')
    .range(0, NARROWED_TALLY_CAP);
  if (idsError) throw idsError;
  const ids = (rows ?? []).map((row) => row.id);
  if (ids.length > NARROWED_TALLY_CAP) return null;
  if (ids.length === 0) return toTabCounts(null);
  const { data, error } = await db
    .rpc('contacts_tab_counts_for', {
      p_account_id: accountId,
      p_contact_ids: ids,
    })
    .maybeSingle();
  if (error) throw error;
  return toTabCounts(data ?? null);
}

// What each Enquired-for option would list, counted in SQL by the
// filter's own rules (migration 20261212104650) for the options on
// screen: the starred listings and the project choices.
export async function loadInterestCounts(
  db: DB,
  accountId: string,
  propertyIds: string[],
  projects: string[]
): Promise<InterestCounts> {
  const asked = interestCountRequest(propertyIds, projects);
  const { data, error } = await db.rpc('contacts_interest_counts', {
    p_account_id: accountId,
    p_property_ids: asked.propertyIds,
    p_projects: asked.projects,
  });
  if (error) throw error;
  return toInterestCounts(data, asked);
}
