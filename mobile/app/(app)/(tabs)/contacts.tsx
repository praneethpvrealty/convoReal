import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';

import { TAB_BAR_CLEARANCE } from '@/app/(app)/(tabs)/_layout';
import { AppDialog, useAppDialog } from '@/components/app-dialog';
import {
  ApproveCelebration,
  type ApproveCelebrationState,
} from '@/components/approve-celebration';
import { useApproveListingPrompt } from '@/components/approve-listing-prompt';
import { EnterRow, PressScale, PulseRing } from '@/components/motion';
import { ContextMenu } from '@/components/context-menu';
import { ContactFiltersSheet } from '@/components/contact-filters-sheet';
import { ContactPeekCard } from '@/components/contact-peek-card';
import { InterestFilterSheet } from '@/components/interest-filter-sheet';
import { OwnerDetailsRequestSheet } from '@/components/owner-details-request-sheet';
import { ContactRequirementsSheet } from '@/components/contact-requirements-sheet';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { TourTarget } from '@/components/copilot-tour';
import { InlineLoadError, LoadErrorState } from '@/components/load-error';
import {
  Avatar,
  Banner,
  ConversationSkeleton,
  EmptyState,
  FilterChip,
  IconButton,
  PrimaryButton,
  SearchBar,
  SectionLabel,
  Tag,
  TextField,
  listCard,
  nameTagCap,
} from '@/components/ui';
import { UnmappedPortalAds } from '@/components/unmapped-portal-ads';
import { apiFetch, ApiError, isCancelled, isTimeout } from '@/lib/api';
import { contactHandle, hasPhone } from '@/lib/reachability';
import { approveAndSendDetails } from '@/lib/approve-contact';
import { useAuthStore } from '@/lib/auth-store';
import {
  AREA_FILTER_COLUMNS,
  AREA_OPTIONS_QUERY_KEY,
  areaFilterVariants,
  areaOverlapFilter,
  areaSearchVariants,
  type AreaOption,
} from '@/lib/contact-area-options';
import {
  activeFilterCount,
  EMPTY_FILTERS,
  filtersKey,
  isNarrowed,
  NARROWED_TALLY_CAP,
  narrowedLiveTotal,
  ZERO_SEGMENT_COUNTS,
  segmentChipCount,
  sortColumn,
  type SegmentCounts,
  type ContactFilters,
} from '@/lib/contact-filters';
import { interestChipLabel, type InterestFilter } from '@/lib/contact-interest';
import { quickAddContactPayload } from '@/lib/contact-form';
import { useAccountCountryCode } from '@/lib/use-account-currency';
import { friendlyError } from '@/lib/errors';
import {
  DEVICE_CONTACTS_DENIED,
  DEVICE_CONTACTS_UNAVAILABLE,
  filterDeviceContacts,
  loadDeviceContacts,
} from '@/lib/device-contacts';
import { splitImportedName } from '@/lib/name-tag-split';
import {
  existingContactIdFrom,
  importSummary,
  isDuplicatePhone,
} from '@/lib/duplicate-phone';
import { chatListTime, cleanPhoneInput } from '@/lib/format';
import { uniqueById } from '@/lib/list-paging';
import { phoneHints } from '@/lib/phone-hints';
import { haptic } from '@/lib/haptics';
import { openContactChat } from '@/lib/open-chat';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';
import {
  classificationColors,
  leadTempColors,
  radius,
  spacing,
  useTheme,
  fonts,
  vipColors,
} from '@/lib/theme';
import { useCallLog } from '@/lib/use-call-log';
import { useDebounced } from '@/lib/use-debounced';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { openWelcomeWhatsApp } from '@/lib/welcome-message';
import {
  CLASSIFICATIONS,
  DEFAULT_CONTACT_CLASSIFICATION,
  type Classification,
  type Contact,
} from '@/lib/types';
import { CONTACT_LIST_COLUMNS } from '@shared/lib/contacts/list-columns';
import { contactTextSearchFilters } from '@shared/lib/contacts/search-filter';
import {
  isVipTag,
  leadTempLabel,
  VIP_BADGE_LABEL,
} from '@shared/lib/contacts/lead-temp';

/** Web parity quick filters (contacts-content.tsx). */
const SEGMENTS = [
  { key: 'active', label: 'Active' },
  { key: 'pending_review', label: 'Needs Review' },
  { key: 'favorites', label: 'Favourites' },
  { key: 'transacted', label: 'Transacted' },
  { key: 'market_active', label: 'Active Buyers' },
  { key: 'archived', label: 'Archived' },
] as const;
type SegmentKey = (typeof SEGMENTS)[number]['key'];

export interface ContactsPage {
  contacts: Contact[];
  /** contact_id → tag names (first few). */
  tags: Record<string, string[]>;
  /** property_id → property_code, for "Interested in" chips. */
  propertyCodes: Record<string, string>;
  /** property_id → title, for the "Contacted about" line on review rows. */
  propertyTitles: Record<string, string>;
  /** contact_id → the property_id that satisfied the "Enquired for"
   *  filter. Only interesting under a project filter, where each row
   *  matched a different unit of the tower. */
  interestMatches: Record<string, string>;
  /** How many contacts the narrowed list holds in all, counted by the
   *  first page's own request. Null on an unnarrowed list, whose
   *  numbers are the account-wide segment counts, and on later pages. */
  total: number | null;
  /** The narrowed list's size in every segment, so each pill can carry
   *  its own number. Null on an unnarrowed list, on later pages, and
   *  when the narrowed set is too large to tally (NARROWED_TALLY_CAP). */
  segmentTotals: SegmentCounts | null;
}

type ContactListRow = Contact & {
  contact_tags: { tag: { name: string } | { name: string }[] | null }[] | null;
};

const CONTACTS_PAGE_SIZE = 50;

const EMPTY_PAGE: ContactsPage = {
  contacts: [],
  tags: {},
  propertyCodes: {},
  propertyTitles: {},
  interestMatches: {},
  total: 0,
  segmentTotals: ZERO_SEGMENT_COUNTS,
};

/** Ceiling on the contact ids an interest filter feeds into `.in()` —
 *  the same bound the tag/note search above uses, and the same order as
 *  the list's own limit, so the filter never builds an unbounded URL. */
const INTEREST_CONTACT_CAP = 150;
/** Units of one project scanned for enquiries. Comfortably past any
 *  real tower; a bound, not a product decision. */
const PROJECT_UNIT_CAP = 200;

/** Contacts who named this project in their stated preferences — the
 *  agent-entered list and the AI-extracted one. A tower's buyers mostly
 *  live here rather than on a per-unit enquiry, which is what makes the
 *  project axis worth having. */
async function statedProjectContactIds(project: string): Promise<string[]> {
  const [entered, extracted] = await Promise.all([
    supabase
      .from('contacts')
      .select('id')
      .contains('projects_of_interest', [project])
      .limit(INTEREST_CONTACT_CAP),
    supabase
      .from('contacts')
      .select('id')
      .contains('pref_projects', [project])
      .limit(INTEREST_CONTACT_CAP),
  ]);
  return [...(entered.data ?? []), ...(extracted.data ?? [])].map(
    (r: { id: string }) => r.id
  );
}

/**
 * Resolve the "Enquired for" chip to the contacts it admits.
 *
 * First-choice interest only, matching the web chip: the contact's
 * primary inquiry (`last_inquired_property_id`, set by the property
 * form's interested-contacts link and by the portal-email webhook's
 * top-scored match) or a Manual junction row. Non-Manual junction rows
 * stay out — the webhook historically logged every fuzzy match, so a
 * type-only near-miss would drag unrelated contacts in.
 */
async function resolveInterest(interest: InterestFilter): Promise<{
  contactIds: string[];
  matches: Record<string, string>;
}> {
  let propertyIds: string[] = [interest.value];
  if (interest.kind === 'project') {
    // properties.project is the authoritative name even for units that
    // were never linked to a project row (migration 227), so the string
    // is what sees the whole tower.
    const { data } = await supabase
      .from('properties')
      .select('id')
      .eq('project', interest.value)
      .limit(PROJECT_UNIT_CAP);
    propertyIds = (data ?? []).map((p: { id: string }) => p.id);
  }

  const noRows = Promise.resolve({ data: [] as never[] });
  const [inquiryRes, lastRes, stated] = await Promise.all([
    propertyIds.length
      ? supabase
          .from('contact_property_inquiries')
          .select('contact_id, property_id')
          .in('property_id', propertyIds)
          .eq('inquiry_source', 'Manual')
          .limit(INTEREST_CONTACT_CAP)
      : noRows,
    propertyIds.length
      ? supabase
          .from('contacts')
          .select('id, last_inquired_property_id')
          .in('last_inquired_property_id', propertyIds)
          .limit(INTEREST_CONTACT_CAP)
      : noRows,
    interest.kind === 'project'
      ? statedProjectContactIds(interest.value)
      : Promise.resolve([] as string[]),
  ]);

  const matches: Record<string, string> = {};
  const ids = new Set<string>();
  for (const row of (inquiryRes.data ?? []) as {
    contact_id: string;
    property_id: string;
  }[]) {
    ids.add(row.contact_id);
    matches[row.contact_id] ??= row.property_id;
  }
  for (const row of (lastRes.data ?? []) as {
    id: string;
    last_inquired_property_id: string;
  }[]) {
    ids.add(row.id);
    matches[row.id] ??= row.last_inquired_property_id;
  }
  for (const id of stated) ids.add(id);

  return {
    contactIds: Array.from(ids).slice(0, INTEREST_CONTACT_CAP),
    matches,
  };
}

/**
 * Search parity with the web contacts page (contacts-content.tsx):
 * plain terms match name, name_tag, phone, email, company, requirements
 * and classification — PLUS contacts whose TAGS or NOTES match, resolved
 * to ids first (same technique the web uses for notes). Segments follow
 * the web's quick-filter tabs exactly.
 */
/** The grouped area options the filters sheet shows; the list needs
 *  them too, to turn a selected group back into its stored spellings. */
async function areaOptions(): Promise<AreaOption[]> {
  return queryClient.fetchQuery({
    queryKey: AREA_OPTIONS_QUERY_KEY,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await apiFetch<{ data?: AreaOption[] }>(
        '/api/contacts/area-options'
      );
      return Array.isArray(res.data) ? res.data : [];
    },
  });
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function paramNumber(value: string | string[] | undefined): number | null {
  const parsed = Number(firstParam(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** The filters that narrow the list past its segment, resolved to
 *  plain PostgREST terms so the list and the per-segment tally apply
 *  exactly the same ones. */
type Narrowing = {
  classification: string | null;
  maxBudget: number | null;
  anyOf: string[];
  contactIds: string[] | null;
  interestMatches: Record<string, string>;
};

/** Null when the narrowing can match nobody. */
async function resolveNarrowing(
  q: string,
  interest: InterestFilter | null,
  filters: ContactFilters
): Promise<Narrowing | null> {
  const narrowing: Narrowing = {
    classification: filters.classification,
    maxBudget: filters.maxBudget,
    anyOf: [],
    contactIds: null,
    interestMatches: {},
  };
  // A min budget admits the no-budget-set contacts; a max budget cannot,
  // since there is no ceiling to compare. Web does the same.
  if (filters.minBudget !== null)
    narrowing.anyOf.push(
      `max_budget.gte.${filters.minBudget},no_budget.eq.true`
    );
  if (filters.areas.length > 0) {
    // Every spelling of every selected area group, against both the
    // explicit and the profile-extracted area columns — web parity.
    const variants = areaFilterVariants(filters.areas, await areaOptions());
    if (variants.length === 0) return null;
    narrowing.anyOf.push(areaOverlapFilter(AREA_FILTER_COLUMNS, variants));
  }

  if (interest) {
    const scope = await resolveInterest(interest);
    if (scope.contactIds.length === 0) return null;
    narrowing.interestMatches = scope.matches;
    narrowing.contactIds = scope.contactIds;
  }

  if (q) {
    const term = `%${q}%`;

    const [tagResult, noteResult, options] = await Promise.all([
      supabase.from('tags').select('id').ilike('name', term).limit(25),
      supabase
        .from('contact_notes')
        .select('contact_id')
        .ilike('note_text', term)
        .limit(150),
      // Web parity: a typed locality stands for every stored spelling
      // of it. The options are a nice-to-have here, not a gate.
      areaOptions().catch(() => [] as AreaOption[]),
    ]);

    let tagContactIds: string[] = [];
    const tagIds = (tagResult.data ?? []).map((t: { id: string }) => t.id);
    if (tagIds.length > 0) {
      const { data: taggedRows } = await supabase
        .from('contact_tags')
        .select('contact_id')
        .in('tag_id', tagIds)
        .limit(150);
      tagContactIds = (taggedRows ?? []).map(
        (r: { contact_id: string }) => r.contact_id
      );
    }
    const noteContactIds = (noteResult.data ?? []).map(
      (r: { contact_id: string }) => r.contact_id
    );

    const matchedIds = Array.from(
      new Set([...tagContactIds, ...noteContactIds])
    ).slice(0, 150);

    const orParts = contactTextSearchFilters(q);
    const areaVariants = areaSearchVariants(q, options);
    if (areaVariants.length > 0) {
      orParts.push(areaOverlapFilter(AREA_FILTER_COLUMNS, areaVariants));
    }
    if (matchedIds.length > 0) {
      orParts.push(`id.in.(${matchedIds.join(',')})`);
    }
    if (orParts.length === 0) return null;
    narrowing.anyOf.push(orParts.join(','));
  }
  return narrowing;
}

/** Web parity, in one request: contacts_listable returns the account's
 *  contacts less chain-only attributions, merge losers and the team's
 *  own numbers — the rule the segment counts use. The tag filter is a
 *  join inside contacts_listable_tagged: a popular tag holds more
 *  contacts than an id list can travel in a URL. */
function narrowedContacts(
  accountId: string,
  tagId: string | null,
  narrowing: Narrowing,
  counted: boolean
) {
  const options = counted ? ({ count: 'exact' } as const) : undefined;
  let query = tagId
    ? supabase.rpc(
        'contacts_listable_tagged',
        { p_account_id: accountId, p_tag_id: tagId },
        options
      )
    : supabase.rpc('contacts_listable', { p_account_id: accountId }, options);
  if (narrowing.classification)
    query = query.eq('classification', narrowing.classification);
  if (narrowing.maxBudget !== null)
    query = query.lte('max_budget', narrowing.maxBudget);
  for (const filter of narrowing.anyOf) query = query.or(filter);
  if (narrowing.contactIds) query = query.in('id', narrowing.contactIds);
  return query;
}

async function wonContactIds(): Promise<string[]> {
  const { data } = await supabase
    .from('deals')
    .select('contact_id')
    .eq('status', 'won');
  return Array.from(
    new Set(
      (data ?? [])
        .map((d: { contact_id: string | null }) => d.contact_id)
        .filter((id): id is string => Boolean(id))
    )
  );
}

/** The narrowed list's size in every segment: one bounded read of the
 *  narrowed contact ids, tallied by contacts_tab_counts_for under the
 *  rules the account-wide counters use. The ids travel in the request
 *  body, not the URL. Null past the cap or on a failed read, where only
 *  the open segment's own count is shown. */
async function fetchNarrowedSegmentTotals(
  accountId: string,
  tagId: string | null,
  narrowing: Narrowing
): Promise<SegmentCounts | null> {
  const { data: rows, error: rowsError } = await narrowedContacts(
    accountId,
    tagId,
    narrowing,
    false
  )
    .select('id')
    .range(0, NARROWED_TALLY_CAP);
  if (rowsError) return null;
  const ids = ((rows ?? []) as unknown as { id: string }[]).map((r) => r.id);
  if (ids.length > NARROWED_TALLY_CAP) return null;
  if (ids.length === 0) return ZERO_SEGMENT_COUNTS;
  const { data, error } = await supabase
    .rpc('contacts_tab_counts_for', {
      p_account_id: accountId,
      p_contact_ids: ids,
    })
    .maybeSingle<SegmentCounts>();
  if (error || !data) return null;
  return segmentCountsFrom(data);
}

async function fetchContacts(
  accountId: string,
  search: string,
  segment: SegmentKey,
  interest: InterestFilter | null,
  filters: ContactFilters,
  offset: number
): Promise<ContactsPage> {
  const q = search.trim();
  const order = sortColumn(filters.sort);
  const counted =
    offset === 0 &&
    isNarrowed({
      search: q,
      interest: Boolean(interest),
      filterCount: activeFilterCount(filters),
    });
  const narrowing = await resolveNarrowing(q, interest, filters);
  if (!narrowing) return EMPTY_PAGE;
  const { interestMatches } = narrowing;
  const segmentTotals = counted
    ? fetchNarrowedSegmentTotals(accountId, filters.tagId, narrowing)
    : Promise.resolve(null);

  // Each row's tag names ride along as an embed. A set-returning
  // function is projected to the selected columns before it is ordered,
  // so every sort column has to be in CONTACT_LIST_COLUMNS.
  let query = narrowedContacts(accountId, filters.tagId, narrowing, counted)
    .select(CONTACT_LIST_COLUMNS + ', contact_tags(tag:tags(name))')
    .eq('is_archived', segment === 'archived')
    .order(order.column, { ascending: order.ascending, nullsFirst: false })
    .order('id', { ascending: true })
    .range(offset, offset + CONTACTS_PAGE_SIZE - 1);

  if (segment === 'active' || segment === 'pending_review') {
    query = query.eq('status', segment);
  } else if (segment === 'favorites') {
    // Unscoped by status, matching the web tab — a starred contact in
    // pending_review is the main thing this segment exists to hold.
    query = query.eq('is_favorite', true);
  } else if (segment !== 'archived') {
    query = query.eq('status', 'active');
    if (segment === 'transacted') {
      const ids = await wonContactIds();
      if (ids.length === 0)
        return { ...EMPTY_PAGE, segmentTotals: await segmentTotals };
      query = query.in('id', ids);
    } else if (segment === 'market_active') {
      query = query.or(
        'lead_temp.eq.HOT,last_inquired_property_id.not.is.null'
      );
    }
  }

  const { data, error, count } = await query;
  if (error) throw error;
  const tags: Record<string, string[]> = {};
  const contacts = ((data ?? []) as unknown as ContactListRow[]).map(
    ({ contact_tags: contactTags, ...contact }) => {
      for (const row of contactTags ?? []) {
        const tag = Array.isArray(row.tag) ? row.tag[0] : row.tag;
        if (tag?.name) (tags[contact.id] ??= []).push(tag.name);
      }
      return contact as Contact;
    }
  );

  // The interested-property codes are the one decoration left to
  // fetch. Only last_inquired_property_id is a property id —
  // property_interests holds category strings ("Flat/ Apartment"),
  // which Postgres rejects outright when they reach an id filter.
  const interestIds = Array.from(
    new Set(
      contacts
        .flatMap((c) => [c.last_inquired_property_id, interestMatches[c.id]])
        .filter((v): v is string => Boolean(v))
    )
  ).slice(0, 100);

  const propRows = interestIds.length
    ? await supabase
        .from('properties')
        .select('id, property_code, title')
        .in('id', interestIds)
    : { data: [], error: null };

  if (propRows.error) {
    console.error('[contacts] property decoration failed:', propRows.error);
  }
  const propertyCodes: Record<string, string> = {};
  const propertyTitles: Record<string, string> = {};
  for (const row of (propRows.data ?? []) as {
    id: string;
    property_code: string | null;
    title: string | null;
  }[]) {
    if (row.property_code) propertyCodes[row.id] = row.property_code;
    if (row.title) propertyTitles[row.id] = row.title;
  }

  return {
    contacts,
    tags,
    propertyCodes,
    propertyTitles,
    interestMatches,
    total: counted ? (count ?? null) : null,
    segmentTotals: await segmentTotals,
  };
}

/** Segment counts from the same SQL aggregate the web tabs read
 *  (contacts_tab_counts): one scan, one staff rule, one Transacted rule. */
function segmentCountsFrom(data: Partial<SegmentCounts> | null): SegmentCounts {
  return {
    active: data?.active ?? 0,
    pending_review: data?.pending_review ?? 0,
    favorites: data?.favorites ?? 0,
    transacted: data?.transacted ?? 0,
    market_active: data?.market_active ?? 0,
    archived: data?.archived ?? 0,
  };
}

async function fetchSegmentCounts(accountId: string): Promise<SegmentCounts> {
  const { data, error } = await supabase
    .rpc('contacts_tab_counts', { p_account_id: accountId })
    .maybeSingle<SegmentCounts>();
  if (error) throw error;
  return segmentCountsFrom(data);
}

export default function ContactsScreen() {
  const { colors, dark, fonts: f } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const insets = useSafeAreaInsets();
  const accountId = useAuthStore((state) => state.profile?.account_id);
  const params = useLocalSearchParams<{
    search?: string | string[];
    budgetMin?: string | string[];
    budgetMax?: string | string[];
  }>();
  const searchParam = firstParam(params.search);
  const budgetMinParam = paramNumber(params.budgetMin);
  const budgetMaxParam = paramNumber(params.budgetMax);
  const seedKey = `${searchParam ?? ''}|${budgetMinParam ?? ''}|${budgetMaxParam ?? ''}`;
  const [search, setSearch] = useState(searchParam ?? '');
  const [segment, setSegment] = useState<SegmentKey>('active');
  const [interest, setInterest] = useState<InterestFilter | null>(null);
  const [interestOpen, setInterestOpen] = useState(false);
  const [filters, setFilters] = useState<ContactFilters>(() => ({
    ...EMPTY_FILTERS,
    minBudget: budgetMinParam,
    maxBudget: budgetMaxParam,
  }));
  const [seeded, setSeeded] = useState(seedKey);
  if (seedKey !== seeded) {
    setSeeded(seedKey);
    if (searchParam?.trim()) setSearch(searchParam);
    if (budgetMinParam !== null || budgetMaxParam !== null) {
      setFilters((prev) => ({
        ...prev,
        minBudget: budgetMinParam,
        maxBudget: budgetMaxParam,
      }));
    }
  }
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [favoritingIds, setFavoritingIds] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [waMenu, setWaMenu] = useState<{
    contact: Contact;
    x: number;
    y: number;
  } | null>(null);
  // The first ask, straight off the row — web parity with the contacts
  // table's row menu, so the list is workable without opening each
  // contact.
  const [detailsRequestContact, setDetailsRequestContact] =
    useState<Contact | null>(null);
  const [requirementsContact, setRequirementsContact] =
    useState<Contact | null>(null);
  // Approving flips the contact, drafts the details and sends them over
  // WhatsApp — several round-trips. The row confirms the tap straight
  // away and the send finishes in the background, so a queue of leads can
  // be worked through without waiting on each one.
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  const inFlight = useRef<Set<string>>(new Set());
  // Completed approvals waiting for their follow-up funnel. Held back
  // while anything is still sending: a sheet appearing mid-tap would
  // land on the row the user was aiming at.
  const [celebrations, setCelebrations] = useState<ApproveCelebrationState[]>(
    []
  );
  const celebration =
    approvingIds.size === 0 ? (celebrations[0] ?? null) : null;
  const { show, dialogProps } = useAppDialog();
  const { startCall, callLogProps } = useCallLog();
  // Debounce so multi-step tag/note lookups don't fire per keystroke.
  const debounced = useDebounced(search);

  const {
    data: pages,
    isPending: isLoading,
    isFetching,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
  } = useInfiniteQuery({
    queryKey: [
      'contacts',
      debounced,
      segment,
      interest?.kind,
      interest?.value,
      filtersKey(filters),
    ],
    enabled: Boolean(accountId),
    queryFn: ({ pageParam }) =>
      fetchContacts(
        accountId!,
        debounced,
        segment,
        interest,
        filters,
        pageParam
      ),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.contacts.length < CONTACTS_PAGE_SIZE
        ? undefined
        : all.reduce((sum, page) => sum + page.contacts.length, 0),
    // Don't wipe the list to skeletons on every keystroke.
    placeholderData: keepPreviousData,
  });
  const data = useMemo(
    () => (pages ? mergeContactPages(pages.pages) : undefined),
    [pages]
  );
  const counts = useQuery({
    queryKey: ['contact-counts', accountId],
    enabled: Boolean(accountId),
    queryFn: () => fetchSegmentCounts(accountId!),
  });
  const pull = usePullRefresh(() => Promise.all([refetch(), counts.refetch()]));

  /** Desktop-parity approve: no confirmation dialog — flip active and
   *  auto-send the inquired property's details via WhatsApp, then
   *  celebrate with the follow-up funnel (falling back to the thread's
   *  template picker outside the 24-hour window). */
  async function handleApprove(contact: Contact, propertyId?: string) {
    // Only the same lead twice is refused — approving the next one while
    // this is still sending is the point.
    if (inFlight.current.has(contact.id)) return;
    haptic.tap();
    inFlight.current.add(contact.id);
    setApprovingIds(new Set(inFlight.current));

    let result;
    try {
      result = await approveAndSendDetails(contact, propertyId);
    } finally {
      inFlight.current.delete(contact.id);
      setApprovingIds(new Set(inFlight.current));
    }

    if (!result.ok) {
      haptic.warn();
      show({
        title: 'Could not approve',
        message: friendlyError(result.error ?? 'Try again.'),
      });
      return;
    }
    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
    queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
    queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
    setCelebrations((queue) => [...queue, { contact, outcome: result }]);
  }
  const approval = useApproveListingPrompt(handleApprove);

  async function handleToggleFavorite(contact: Contact) {
    if (favoritingIds.has(contact.id)) return;
    const next = !contact.is_favorite;
    haptic.tap();
    setFavoritingIds((prev) => new Set(prev).add(contact.id));

    try {
      await apiFetch(`/api/contacts/${contact.id}/favorite`, {
        method: 'PATCH',
        body: JSON.stringify({ is_favorite: next }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
    } catch (err) {
      haptic.warn();
      show({
        title: 'Could not update favourite',
        message: friendlyError(
          err instanceof Error ? err.message : 'Try again.'
        ),
      });
    } finally {
      setFavoritingIds((prev) => {
        const nextSet = new Set(prev);
        nextSet.delete(contact.id);
        return nextSet;
      });
    }
  }

  // Segment counts are account-wide. Under a search or any narrowing
  // filter they would contradict the list right below them, so every
  // pill shows how many contacts the narrowed list holds in its own
  // segment. The search term is the debounced one, and the numbers are
  // dropped while a changed query is still loading, so they always
  // belong to the list on screen.
  const narrowed = isNarrowed({
    search: debounced,
    interest: Boolean(interest),
    filterCount: activeFilterCount(filters),
  });
  const narrowedTotals = isPlaceholderData ? null : data?.segmentTotals;
  const interestCount = narrowedLiveTotal(
    narrowedTotals && {
      active: narrowedTotals.active,
      pendingReview: narrowedTotals.pending_review,
    }
  );
  const segmentChips = SEGMENTS.map((seg) => {
    const n = segmentChipCount({
      narrowed,
      accountCount: counts.data?.[seg.key],
      resultCount: isPlaceholderData
        ? null
        : (data?.segmentTotals?.[seg.key] ??
          (segment === seg.key ? data?.total : null)),
    });
    return (
      <FilterChip
        key={seg.key}
        label={n === undefined ? seg.label : `${seg.label} (${n})`}
        active={segment === seg.key}
        onPress={() => setSegment(seg.key)}
      />
    );
  });

  return (
    <View style={{ flex: 1 }}>
      <View
        style={[
          styles.header,
          styles.contentFrame,
          { paddingTop: insets.top + spacing.sm },
        ]}
      >
        <View style={styles.titleRow}>
          <Text
            style={[
              styles.title,
              { color: colors.text, fontFamily: f.extrabold },
            ]}
          >
            Contacts
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.xs }}>
            {/* User-picked hybrid: the person-with-tie glyph with a tiny
                "Ag" caption — reads as Agents without a full text label. */}
            <Pressable
              hitSlop={8}
              onPress={() => router.push('/(app)/agents')}
              accessibilityRole="button"
              accessibilityLabel="Agents directory"
              style={styles.agentsButton}
            >
              <MaterialCommunityIcons
                name="account-tie-outline"
                size={18}
                color={colors.primary}
              />
              <Text
                style={{
                  fontSize: 9,
                  fontFamily: f.extrabold,
                  color: colors.primary,
                  letterSpacing: 0.2,
                  lineHeight: 10,
                }}
              >
                Ag
              </Text>
            </Pressable>
            <IconButton
              icon="phone-portrait-outline"
              label="Import from phone"
              size={20}
              color={colors.primary}
              onPress={() => setImporting(true)}
            />
            <TourTarget id="add-contact">
              <IconButton
                icon="person-add"
                label="Add contact"
                size={22}
                color={colors.primary}
                onPress={() => setAdding(true)}
              />
            </TourTarget>
          </View>
        </View>
        <SearchBar
          testID="contacts-search"
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, phone, tag, company…"
        />
        <View style={styles.filterStack}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={wide}
            indicatorStyle={dark ? 'white' : 'black'}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.filterStrip}
          >
            {/* A different axis from the segment pills beside them —
              which stage a contact is at, versus what they want — so
              the two narrowing chips lead the row, ruled off from the
              segments. */}
            <InterestChip
              filter={interest}
              count={interestCount}
              onPress={() => {
                haptic.tap();
                setInterestOpen(true);
              }}
              onClear={() => {
                haptic.tap();
                setInterest(null);
              }}
            />
            <AttributeChip
              count={activeFilterCount(filters)}
              onPress={() => {
                haptic.tap();
                setFiltersOpen(true);
              }}
            />
            {wide ? (
              <View
                style={[
                  styles.chipRule,
                  { backgroundColor: colors.glassBorder },
                ]}
              />
            ) : null}
            {wide ? segmentChips : null}
          </ScrollView>
          {!wide ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.segmentStrip}
            >
              {segmentChips}
            </ScrollView>
          ) : null}
        </View>
      </View>

      {isLoading ? (
        <View style={styles.contentFrame}>
          {Array.from({ length: 8 }, (_, i) => (
            <ConversationSkeleton key={i} />
          ))}
        </View>
      ) : (
        <FlatList
          style={styles.listFrame}
          data={data?.contacts ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{
            paddingTop: spacing.xs,
            paddingBottom: TAB_BAR_CLEARANCE,
          }}
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              tintColor={colors.primary}
            />
          }
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator
                color={colors.primary}
                style={{ marginVertical: spacing.lg }}
              />
            ) : isFetchNextPageError ? (
              <InlineLoadError
                label="Couldn’t load more contacts"
                onRetry={() => void fetchNextPage()}
              />
            ) : null
          }
          // Renders nothing when every ad is mapped, so a clean account
          // pays no space for it — and it sits above the queue of leads
          // that the missing mappings are what filled.
          ListHeaderComponent={<UnmappedPortalAds />}
          ListEmptyComponent={
            isError ? (
              <LoadErrorState
                title="Could not load contacts"
                onRetry={() => {
                  void refetch();
                  void counts.refetch();
                }}
              />
            ) : (
              <EmptyState
                icon="people-outline"
                title={debounced ? 'No matches' : 'Nothing here yet'}
                subtitle={
                  interest
                    ? `Nobody has enquired about ${interest.label} yet — link interested contacts from the listing, or clear the filter.`
                    : activeFilterCount(filters) > 0
                      ? 'No contact matches every filter. Loosen one from the Filters chip.'
                      : debounced
                        ? 'Searched names, phones, tags, notes, company and requirements.'
                        : segment === 'active'
                          ? 'Contacts arrive automatically from WhatsApp conversations and portal leads — or add one with the + button.'
                          : segment === 'archived'
                            ? 'No archived contacts.'
                            : 'No contacts in this segment yet.'
                }
              />
            )
          }
          renderItem={({ item, index }) => (
            <EnterRow index={index}>
              <ContactRow
                contact={item}
                dark={dark}
                contactedProperty={
                  item.status === 'pending_review' &&
                  item.last_inquired_property_id
                    ? data?.propertyTitles?.[item.last_inquired_property_id]
                    : undefined
                }
                // Under a project filter every row matched a different
                // unit, so the row says which one. Under a property
                // filter they all matched the same one and the chip
                // above already says so.
                enquiredProperty={
                  interest?.kind === 'project'
                    ? matchedPropertyLabel(data, item.id)
                    : undefined
                }
                tags={data?.tags[item.id] ?? []}
                onApprove={() => approval.requestApprove(item)}
                approving={approvingIds.has(item.id)}
                onToggleFavorite={() => handleToggleFavorite(item)}
                favoriting={favoritingIds.has(item.id)}
                onPeekStart={() => setPeekId(item.id)}
                onPeekEnd={() =>
                  setPeekId((cur) => (cur === item.id ? null : cur))
                }
                onWhatsAppMenu={(at) => setWaMenu({ contact: item, ...at })}
                onCall={() => hasPhone(item) && startCall(item)}
              />
              {peekId === item.id ? (
                <ContactPeekCard
                  contact={item}
                  tags={data?.tags[item.id] ?? []}
                  propertyCodes={data?.propertyCodes ?? {}}
                />
              ) : null}
            </EnterRow>
          )}
        />
      )}

      <InterestFilterSheet
        visible={interestOpen}
        onClose={() => setInterestOpen(false)}
        active={interest}
        onApply={setInterest}
      />
      <ContactFiltersSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={filters}
        onChange={setFilters}
        resultCount={data?.contacts.length ?? 0}
        loading={isFetching}
      />
      <QuickAddContact visible={adding} onClose={() => setAdding(false)} />
      <DeviceImportSheet
        visible={importing}
        onClose={() => setImporting(false)}
      />
      <ApproveCelebration
        celebration={celebration}
        onClose={() => setCelebrations((queue) => queue.slice(1))}
      />
      <ContextMenu
        anchor={waMenu ? { x: waMenu.x, y: waMenu.y } : null}
        onClose={() => setWaMenu(null)}
        actions={
          waMenu
            ? [
                {
                  icon: 'logo-whatsapp',
                  label: 'Blank WhatsApp chat',
                  onPress: () =>
                    Linking.openURL(
                      `https://wa.me/${(waMenu.contact.phone ?? '').replace(/\D/g, '')}`
                    ),
                },
                {
                  icon: 'chatbubbles-outline',
                  label: 'Internal message (Inbox)',
                  onPress: async () => {
                    const outcome = await openContactChat(waMenu.contact);
                    if (!outcome.ok && outcome.error) {
                      show({
                        title: 'Could not open thread',
                        message: outcome.error,
                      });
                    }
                  },
                },
                {
                  icon: 'clipboard-outline',
                  label: ['Buyer', 'Owner & Buyer'].includes(
                    waMenu.contact.classification ?? ''
                  )
                    ? 'Requirements'
                    : 'Ask for property details',
                  onPress: () =>
                    ['Buyer', 'Owner & Buyer'].includes(
                      waMenu.contact.classification ?? ''
                    )
                      ? setRequirementsContact(waMenu.contact)
                      : setDetailsRequestContact(waMenu.contact),
                },
              ]
            : []
        }
      />
      {detailsRequestContact ? (
        <OwnerDetailsRequestSheet
          visible
          onClose={() => setDetailsRequestContact(null)}
          contact={detailsRequestContact}
        />
      ) : null}
      {requirementsContact ? (
        <ContactRequirementsSheet
          visible
          onClose={() => setRequirementsContact(null)}
          contact={requirementsContact}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['contacts'] });
            void queryClient.invalidateQueries({
              queryKey: ['contact-counts'],
            });
          }}
        />
      ) : null}
      <AppDialog {...dialogProps} />
      <AppDialog {...callLogProps} />
      {approval.element}
    </View>
  );
}

function mergeContactPages(pages: readonly ContactsPage[]): ContactsPage {
  return {
    contacts: uniqueById(pages.map((page) => page.contacts)),
    tags: Object.assign({}, ...pages.map((page) => page.tags)),
    propertyCodes: Object.assign(
      {},
      ...pages.map((page) => page.propertyCodes)
    ),
    propertyTitles: Object.assign(
      {},
      ...pages.map((page) => page.propertyTitles)
    ),
    interestMatches: Object.assign(
      {},
      ...pages.map((page) => page.interestMatches)
    ),
    total: pages[0]?.total ?? null,
    segmentTotals: pages[0]?.segmentTotals ?? null,
  };
}

/** The unit a row matched under a project filter, by code if it has one. */
function matchedPropertyLabel(
  page: ContactsPage | undefined,
  contactId: string
): string | undefined {
  const propertyId = page?.interestMatches[contactId];
  if (!propertyId) return undefined;
  return page?.propertyCodes[propertyId] ?? page?.propertyTitles[propertyId];
}

/**
 * The "Enquired for" pill. Dormant it is an invitation with a caret;
 * active it carries the property code or project name and its own
 * clear button, so the filter can be dropped without reopening the
 * sheet to find it.
 */
function InterestChip({
  filter,
  count,
  onPress,
  onClear,
}: {
  filter: InterestFilter | null;
  count: number | undefined;
  onPress: () => void;
  onClear: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const active = Boolean(filter);
  return (
    <View
      style={[
        styles.interestChip,
        {
          backgroundColor: active ? colors.primary : colors.glass,
          borderColor: active ? colors.primary : colors.glassBorder,
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={
          filter
            ? `Enquired for ${filter.label}${count === undefined ? '' : `, ${count} ${count === 1 ? 'contact' : 'contacts'}`}. Change the filter.`
            : 'Filter by the property or project a contact enquired for'
        }
        accessibilityState={{ selected: active }}
        style={styles.interestChipBody}
      >
        <Ionicons
          name={filter?.kind === 'project' ? 'business' : 'home'}
          size={13}
          color={active ? colors.onPrimary : colors.textMuted}
        />
        <Text
          style={{
            fontSize: 13,
            fontFamily: f.bold,
            color: active ? colors.onPrimary : colors.text,
          }}
          numberOfLines={1}
        >
          {filter
            ? `${interestChipLabel(filter)}${count === undefined ? '' : ` (${count})`}`
            : 'Enquired for'}
        </Text>
        {active ? null : (
          <Ionicons name="chevron-down" size={13} color={colors.textMuted} />
        )}
      </Pressable>
      {active ? (
        <Pressable
          onPress={onClear}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Clear the enquired-for filter"
        >
          <Ionicons name="close-circle" size={16} color={colors.onPrimary} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The rest of the web Filters dialog — classification, tag, budget,
 *  area, sort — behind one chip that carries how many are on. */
function AttributeChip({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const active = count > 0;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={
        active
          ? `Filters, ${count} on. Classification, tag, budget, area and sort.`
          : 'Filters — classification, tag, budget, area and sort'
      }
      accessibilityState={{ selected: active }}
      style={[
        styles.attributeChip,
        {
          backgroundColor: active ? colors.primary : colors.glass,
          borderColor: active ? colors.primary : colors.glassBorder,
        },
      ]}
    >
      <Ionicons
        name="options-outline"
        size={14}
        color={active ? colors.onPrimary : colors.textMuted}
      />
      <Text
        style={{
          fontSize: 13,
          fontFamily: f.bold,
          color: active ? colors.onPrimary : colors.text,
        }}
      >
        {active ? `Filters · ${count}` : 'Filters'}
      </Text>
    </Pressable>
  );
}

/**
 * C3 fix: field agents can capture a walk-in without the web app.
 * Uses POST /api/contacts — the same transactional route the web
 * form calls, so plan limits, rate limits and RLS all apply.
 */
function QuickAddContact({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors, dark, fonts: f } = useTheme();
  const [name, setName] = useState('');
  const [nameTag, setNameTag] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [classification, setClassification] = useState<Classification>(
    DEFAULT_CONTACT_CLASSIFICATION
  );
  const countryCode = useAccountCountryCode();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function reset() {
    setName('');
    setNameTag('');
    setPhone('');
    setEmail('');
    setClassification(DEFAULT_CONTACT_CLASSIFICATION);
    setError(null);
  }

  async function save() {
    const result = quickAddContactPayload(
      {
        name,
        nameTag,
        phone,
        email,
        classification,
      },
      countryCode
    );
    if ('error' in result) {
      haptic.warn();
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { id } = await apiFetch<{ id: string }>('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(result.payload),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
      reset();
      onClose();
      router.push(`/(app)/contact/${id}`);
    } catch (e) {
      haptic.warn();
      const existingId = existingContactIdFrom(e);
      if (existingId) {
        onClose();
        router.push(`/(app)/contact/${existingId}`);
        return;
      }
      setError(
        friendlyError(
          e instanceof ApiError ? e.message : 'Could not add the contact'
        )
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={() => {
        setError(null);
        onClose();
      }}
    >
      <ScrollView
        style={sheetScrollArea}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
        }}
      >
        <Text
          style={{ fontSize: 17, fontFamily: f.extrabold, color: colors.text }}
        >
          New contact
        </Text>
        {error ? <Banner kind="error" text={error} /> : null}
        <TextField
          placeholder="Name"
          autoCapitalize="words"
          value={name}
          onChangeText={setName}
        />
        <TextField
          placeholder='Name tag · e.g. "Bank DSA"'
          autoCapitalize="words"
          value={nameTag}
          onChangeText={setNameTag}
        />
        <TextField
          placeholder={phoneHints(countryCode).quickAdd}
          keyboardType="phone-pad"
          autoComplete="tel"
          value={phone}
          onChangeText={setPhone}
        />
        <TextField
          placeholder="Email · for a company with no number"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          value={email}
          onChangeText={setEmail}
        />
        <View style={{ gap: spacing.sm }}>
          <SectionLabel
            text="Classification"
            style={{ color: colors.textMuted }}
          />
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {CLASSIFICATIONS.map((c) => {
              const active = classification === c;
              const hue = classificationColors[c]?.[dark ? 'dark' : 'light'];
              return (
                <Pressable
                  key={c}
                  onPress={() => setClassification(c)}
                  hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                  accessibilityRole="radio"
                  accessibilityLabel={c}
                  accessibilityState={{ selected: active, checked: active }}
                  style={{
                    minHeight: 36,
                    justifyContent: 'center',
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: radius.full,
                    backgroundColor: active
                      ? colors.primarySoft
                      : colors.surface,
                    borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    borderColor: active ? colors.primary : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.semibold,
                      color: active
                        ? colors.primary
                        : (hue ?? colors.textMuted),
                    }}
                  >
                    {c}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <PrimaryButton
          label="Add contact"
          busy={saving}
          disabled={!phone.trim() && !email.trim()}
          onPress={save}
        />
        <Text
          style={{
            fontSize: 11.5,
            color: colors.textFaint,
            textAlign: 'center',
          }}
        >
          Budgets, notes, tags and more can be added from the contact card.
        </Text>
      </ScrollView>
    </BottomSheet>
  );
}

function ContactRow({
  contact,
  dark,
  tags,
  contactedProperty,
  enquiredProperty,
  onApprove,
  approving,
  onToggleFavorite,
  favoriting,
  onPeekStart,
  onPeekEnd,
  onWhatsAppMenu,
  onCall,
}: {
  contact: Contact;
  dark: boolean;
  tags: string[];
  contactedProperty?: string;
  enquiredProperty?: string;
  onApprove: () => void;
  approving?: boolean;
  onToggleFavorite: () => void;
  favoriting?: boolean;
  onPeekStart: () => void;
  onPeekEnd: () => void;
  onWhatsAppMenu: (at: { x: number; y: number }) => void;
  onCall: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const name = contact.name || contactHandle(contact);
  const clsColor = contact.classification
    ? classificationColors[contact.classification]?.[dark ? 'dark' : 'light']
    : undefined;
  const leadTemp = leadTempLabel(contact.lead_temp);
  const vip = tags.some(isVipTag);
  const otherTags = tags.filter((t) => !isVipTag(t));

  return (
    <PressScale
      testID="contact-row"
      onPress={() => router.push(`/(app)/contact/${contact.id}`)}
      // Hold-to-peek: the detail card expands below while the finger
      // is down and collapses on release.
      onLongPress={() => {
        haptic.tap();
        onPeekStart();
      }}
      onPressOut={onPeekEnd}
      accessibilityRole="button"
      accessibilityLabel={`Open contact ${name}. Long press and hold for a quick preview.`}
      contentStyle={StyleSheet.flatten([
        listCard,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ])}
    >
      <Avatar name={name} size={42} />
      <View style={styles.rowBody}>
        <View style={styles.nameRow}>
          <Text
            style={[
              styles.name,
              { color: colors.text, fontFamily: f.extrabold },
            ]}
            numberOfLines={1}
          >
            {name}
          </Text>
          {contact.name_tag ? (
            <View style={nameTagCap}>
              <Tag label={contact.name_tag} />
            </View>
          ) : null}
          {hasPhone(contact) ? (
            <Pressable
              hitSlop={10}
              onPress={onCall}
              accessibilityRole="button"
              accessibilityLabel={`Call ${name}`}
              style={[
                styles.inlineCall,
                { backgroundColor: colors.primarySoft },
              ]}
            >
              <Ionicons name="call" size={13} color={colors.primary} />
            </Pressable>
          ) : null}
          <Text
            style={{
              fontSize: 11,
              color: colors.textFaint,
              marginLeft: 'auto',
              flexShrink: 0,
            }}
          >
            {contact.last_contacted_at
              ? chatListTime(contact.last_contacted_at)
              : 'Never'}
          </Text>
        </View>
        <View style={styles.metaRow}>
          {contact.classification ? (
            <Tag label={contact.classification} color={clsColor} />
          ) : null}
          {vip ? (
            <Tag
              label={VIP_BADGE_LABEL}
              color={vipColors[dark ? 'dark' : 'light']}
            />
          ) : null}
          {leadTemp ? (
            <Tag
              label={leadTemp}
              color={
                leadTempColors[contact.lead_temp ?? '']?.[
                  dark ? 'dark' : 'light'
                ]
              }
            />
          ) : null}
          {otherTags.slice(0, 2).map((t) => (
            <Tag key={t} label={t} />
          ))}
          {contact.name ? (
            <Text
              style={{ fontSize: 12.5, color: colors.textFaint, flexShrink: 1 }}
              numberOfLines={1}
            >
              {contactHandle(contact)}
            </Text>
          ) : null}
        </View>
        {contactedProperty ? (
          <View style={styles.contactedRow}>
            <Ionicons name="home" size={11} color={colors.warning} />
            <Text
              style={{ flex: 1, fontSize: 11.5, color: colors.textMuted }}
              numberOfLines={1}
            >
              Contacted about {contactedProperty}
            </Text>
          </View>
        ) : enquiredProperty ? (
          <View style={styles.contactedRow}>
            <Ionicons name="home" size={11} color={colors.primary} />
            <Text
              style={{ flex: 1, fontSize: 11.5, color: colors.textMuted }}
              numberOfLines={1}
            >
              Enquired about {enquiredProperty}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Pressable
          hitSlop={8}
          onPress={onToggleFavorite}
          disabled={favoriting}
          accessibilityRole="button"
          accessibilityLabel={
            contact.is_favorite
              ? `Remove ${name} from favourites`
              : `Add ${name} to favourites`
          }
          accessibilityState={{ disabled: favoriting, busy: favoriting }}
          style={[
            styles.action,
            {
              backgroundColor: contact.is_favorite
                ? colors.warningSoft
                : 'transparent',
            },
          ]}
        >
          <Ionicons
            name={contact.is_favorite ? 'star' : 'star-outline'}
            size={18}
            color={contact.is_favorite ? colors.warning : colors.textFaint}
          />
        </Pressable>
        {contact.status === 'pending_review' ? (
          // Approved reads as done the instant it is tapped: the amber
          // "needs review" pulse becomes a green tick with the send
          // still running behind it, and the next lead stays tappable.
          <PulseRing
            size={38}
            color={approving ? colors.success : colors.warning}
          >
            <Pressable
              hitSlop={8}
              onPress={onApprove}
              disabled={approving}
              accessibilityRole="button"
              accessibilityLabel={
                approving
                  ? `${name} approved, sending details`
                  : `Approve ${name}`
              }
              accessibilityState={{ disabled: approving, busy: approving }}
              style={[
                styles.action,
                {
                  backgroundColor: approving
                    ? colors.successSoft
                    : colors.warningSoft,
                },
              ]}
            >
              {approving ? (
                <Animated.View entering={FadeIn.duration(180)}>
                  <Ionicons
                    name="checkmark-circle"
                    size={18}
                    color={colors.success}
                  />
                </Animated.View>
              ) : (
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color={colors.warning}
                />
              )}
            </Pressable>
          </PulseRing>
        ) : null}
        <Pressable
          hitSlop={8}
          onPress={() => {
            haptic.tap();
            openWelcomeWhatsApp(contact);
          }}
          onLongPress={(e) => {
            haptic.tap();
            onWhatsAppMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
          }}
          accessibilityRole="button"
          accessibilityLabel={`WhatsApp ${name} — long press for more send options`}
          style={[styles.action, { backgroundColor: colors.successSoft }]}
        >
          <Ionicons name="logo-whatsapp" size={18} color={colors.success} />
        </Pressable>
      </View>
    </PressScale>
  );
}

/**
 * "Import from Phone": pick device contacts (expo-contacts) and
 * create them through POST /api/contacts — the same gated route as
 * the web import, so plan limits and RLS apply per contact.
 */
function DeviceImportSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [rows, setRows] = useState<
    { key: string; name: string; phone: string }[] | null
  >(null);
  const [denied, setDenied] = useState(false);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  // Imports run one contact at a time, so the sheet reports where it has
  // got to rather than showing one opaque spinner for the whole batch.
  const [done, setDone] = useState(0);
  const importAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!visible) return;
    setResult(null);
    (async () => {
      const loaded = await loadDeviceContacts();
      if (loaded.status === 'unavailable') {
        setResult(DEVICE_CONTACTS_UNAVAILABLE);
        return;
      }
      if (loaded.status === 'denied') {
        setDenied(true);
        return;
      }
      setRows(loaded.rows);
    })();
  }, [visible]);

  const shown = filterDeviceContacts(rows ?? [], filter);

  // Leaving the sheet mid-import abandons the calls rather than letting
  // them run on against a screen nobody is watching.
  useEffect(() => {
    if (!visible) importAbort.current?.abort();
  }, [visible]);

  function cancelImport() {
    haptic.tap();
    importAbort.current?.abort();
  }

  function toggle(key: string) {
    haptic.tap();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function importSelected() {
    const picked = (rows ?? []).filter((r) => selected.has(r.key));
    if (picked.length === 0) return;
    const abort = new AbortController();
    importAbort.current = abort;
    setResult(null);
    setDone(0);
    setBusy(true);
    let ok = 0;
    let existing = 0;
    let failed = 0;
    let timedOut = false;
    // Only meaningful for a single-contact import, where we hand the user
    // straight to the editor. A bulk import has no one contact to open.
    let onlyCreatedId: string | null = null;
    for (const r of picked) {
      if (abort.signal.aborted) break;
      const split = splitImportedName(r.name);
      try {
        const created = await apiFetch<{ id: string }>('/api/contacts', {
          method: 'POST',
          signal: abort.signal,
          body: JSON.stringify({
            phone: cleanPhoneInput(r.phone) ?? r.phone,
            name: split.name || null,
            second_name: null,
            name_tag: split.nameTag,
            classification: 'Buyer',
            source: 'phone_import',
          }),
        });
        ok++;
        onlyCreatedId = created?.id ?? null;
      } catch (err) {
        if (isCancelled(err)) break;
        if (isDuplicatePhone(err)) {
          existing++;
          onlyCreatedId = existingContactIdFrom(err);
          setDone((n) => n + 1);
          continue;
        }
        if (isTimeout(err)) timedOut = true;
        failed++;
      }
      setDone((n) => n + 1);
    }
    const cancelled = abort.signal.aborted;
    importAbort.current = null;
    setBusy(false);
    setDone(0);
    haptic.success();
    setSelected(new Set());
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
    queryClient.invalidateQueries({ queryKey: ['contact-counts'] });

    // A device contact arrives with only a name and number — split into
    // first name, second name and Name Tag — so a single import goes
    // straight to the editor to be filled in. Skip the banner
    // and the delay — the destination screen is the confirmation.
    if (picked.length === 1 && ok === 1 && onlyCreatedId) {
      onClose();
      router.push(`/(app)/contact/${onlyCreatedId}?edit=1`);
      return;
    }
    if (picked.length === 1 && existing === 1 && onlyCreatedId) {
      onClose();
      router.push(`/(app)/contact/${onlyCreatedId}`);
      return;
    }

    const failureReason = timedOut
      ? 'the server did not respond'
      : 'duplicates or limits';
    setResult(
      cancelled
        ? `Stopped — imported ${ok} contact${ok === 1 ? '' : 's'} before you cancelled.`
        : importSummary({ ok, existing, failed, failureReason })
    );
    // Success: give the banner a beat to register, then collapse the
    // sheet — the imported contacts are already in the list behind it.
    // All-failed imports keep the sheet open so the message is read.
    if (ok + existing > 0) {
      setTimeout(onClose, 1200);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Import from phone"
      contentStyle={{ paddingHorizontal: 0 }}
    >
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        {denied ? <Banner kind="error" text={DEVICE_CONTACTS_DENIED} /> : null}
        {result ? <Banner kind="success" text={result} /> : null}
        <TextField
          placeholder="Filter your phone contacts…"
          value={filter}
          onChangeText={setFilter}
        />
      </View>
      <ScrollView
        style={[sheetScrollArea, { maxHeight: 320 }]}
        contentContainerStyle={{ paddingVertical: spacing.sm }}
      >
        {rows === null && !denied ? (
          <Text
            style={{
              textAlign: 'center',
              padding: spacing.lg,
              color: colors.textMuted,
            }}
          >
            Loading phone contacts…
          </Text>
        ) : (
          shown.slice(0, 200).map((r) => {
            const isSel = selected.has(r.key);
            return (
              <Pressable
                key={r.key}
                onPress={() => toggle(r.key)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSel }}
                accessibilityLabel={r.name || r.phone}
                style={[
                  styles.importRow,
                  { borderTopColor: colors.glassBorder },
                ]}
              >
                <Ionicons
                  name={isSel ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={isSel ? colors.primary : colors.textFaint}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 14,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                    numberOfLines={1}
                  >
                    {r.name || r.phone}
                  </Text>
                  {r.name ? (
                    <Text style={{ fontSize: 12, color: colors.textFaint }}>
                      {r.phone}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })
        )}
      </ScrollView>
      <View
        style={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.sm,
          gap: spacing.sm,
        }}
      >
        {busy ? (
          <Text
            style={{
              textAlign: 'center',
              fontSize: 12,
              color: colors.textMuted,
            }}
          >
            Importing {Math.min(done + 1, selected.size)} of {selected.size}…
          </Text>
        ) : null}
        <PrimaryButton
          label={
            selected.size > 0
              ? `Import ${selected.size} selected`
              : 'Select contacts to import'
          }
          busy={busy}
          disabled={selected.size === 0}
          onPress={importSelected}
        />
        {busy ? (
          <Pressable
            onPress={cancelImport}
            accessibilityRole="button"
            accessibilityLabel="Cancel import"
            style={{ alignItems: 'center', paddingVertical: spacing.sm }}
          >
            <Text
              style={{
                fontSize: 13,
                fontFamily: f.semibold,
                color: colors.textMuted,
              }}
            >
              Cancel
            </Text>
          </Pressable>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  contentFrame: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  listFrame: {
    flex: 1,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  header: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { fontSize: 30, fontFamily: fonts.extrabold, letterSpacing: -0.5 },
  filterStack: { gap: spacing.xs },
  filterStrip: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
  },
  segmentStrip: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
  },
  agentsButton: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Clipped: a row that still runs long after its children have shrunk
  // must not paint over the favourite/approve/WhatsApp cluster beside it.
  rowBody: { flex: 1, gap: 3, overflow: 'hidden' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: {
    fontSize: 16.5,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  // Wraps like the other chip rows (properties specRow,
  // contact-picker metaRow): a classification plus two tags plus the
  // phone does not fit one line, and flex children default to
  // flexShrink: 0 in React Native, so without this they keep their full
  // width and spill over the actions beside them.
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  contactedRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  interestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 12,
    borderRadius: radius.full,
    borderWidth: 1,
    maxWidth: 220,
  },
  interestChipBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    paddingLeft: 13,
    paddingRight: 1,
    paddingVertical: 9,
  },
  attributeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  chipRule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
  inlineCall: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
