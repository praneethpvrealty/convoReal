'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import type { PostgrestError } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { ContactPhoto } from '@/components/contacts/contact-photo';
import { useAuth } from '@/hooks/useAuth';
import {
  needsReply,
  needsReplyLabel,
  unanswered,
} from '@/lib/whatsapp/reply-state';
import type { OrgRole } from '@/lib/auth/roles';
import type { Conversation, ConversationStatus, Team } from '@/types';
import {
  Search,
  ChevronDown,
  MoreVertical,
  Archive,
  ArchiveRestore,
  Users,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from 'sonner';
import { FavoriteButton } from '@/components/layout/favorite-button';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import { ConversationListSkeleton } from '@/components/inbox/conversation-list-skeleton';
import { conversationCloseReasonLabel } from '@/lib/conversations/closure';
import {
  inboxMessageHitMap,
  inboxRowsSettled,
  inboxSearchTerm,
  inboxSearchPreview,
  type InboxMessageHit,
} from '@/lib/conversations/inbox-search';
import { conversationPreview } from '@/lib/conversations/text-format';
import { listTime } from '@/lib/format/list-time';
import { firstLetter } from '@/lib/format/first-letter';
import {
  INBOX_FILTERS,
  isInboxFilterValue,
  type InboxFilterValue,
} from '@/lib/conversations/inbox-filters';
import {
  INBOX_ID_CAP,
  INBOX_PAGE_SIZE,
  activeConversationIds,
  inboxContactSearchFilter,
  inboxDeepLinkId,
  inboxFilterPlan,
  inboxAfterCursor,
  inboxNextCursor,
  inboxSearchCapped,
  type InboxCursor,
  inboxRows,
  inboxSearchFilter,
} from '@/lib/conversations/inbox-page';

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  onArchiveChange?: (conversationId: string, isArchived: boolean) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
}

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: 'bg-primary',
  pending: 'bg-amber-500',
  closed: 'bg-slate-500',
};

// ============================================================
// Assignment-scope filter (migration 082/083 org hierarchy) — a
// SECOND, independent filter dimension alongside status/search
// above. RLS already restricts which rows this component ever
// receives (an Org Agent's fetch physically cannot return another
// agent's conversations), so these are convenience tabs on top of
// an already-safe result set, not the security boundary itself —
// same split as everywhere else in this codebase: RLS enforces,
// the UI just narrows what's shown.
// ============================================================

/** "team:<id>" for a specific team (Manager only); otherwise a fixed tab. */
type ScopeFilterValue = 'all' | 'unassigned' | 'mine' | `team:${string}`;

function scopeOptionsFor(
  orgRole: OrgRole | null,
  teams: Team[]
): { label: string; value: ScopeFilterValue; icon?: boolean }[] {
  if (orgRole === 'org_manager') {
    return [
      { label: 'All', value: 'all' },
      { label: 'Unassigned', value: 'unassigned' },
      { label: 'Mine', value: 'mine' },
      ...teams.map((t) => ({
        label: t.name,
        value: `team:${t.id}` as ScopeFilterValue,
        icon: true,
      })),
    ];
  }
  // Coordinator sees the whole account (RLS grants account-wide
  // visibility) but doesn't manage teams — so All / Unassigned / Mine
  // without the per-team dropdown a Manager gets.
  if (orgRole === 'org_coordinator') {
    return [
      { label: 'All', value: 'all' },
      { label: 'Unassigned', value: 'unassigned' },
      { label: 'Mine', value: 'mine' },
    ];
  }
  if (orgRole === 'org_leader') {
    return [
      { label: 'My Team', value: 'all' },
      { label: 'Unassigned', value: 'unassigned' },
      { label: 'Mine', value: 'mine' },
    ];
  }
  // org_agent, or role not yet loaded — RLS already scopes them to
  // their own conversations, so "Mine" is the only meaningful tab.
  return [{ label: 'Mine', value: 'mine' }];
}

interface InboxPageScope {
  userId: string | null;
  archived: boolean;
  filter: InboxFilterValue;
  scope: ScopeFilterValue;
  searchTerm: string;
  searchFilter: string | null;
  activeIds: string[] | null;
}

const CONVERSATION_COLUMNS = '*, contact:contacts(*)';

async function fetchConversationPage(
  scope: InboxPageScope,
  cursor: InboxCursor | null
): Promise<Conversation[]> {
  if (scope.searchTerm && !scope.searchFilter) return [];
  if (scope.activeIds && scope.activeIds.length === 0) return [];
  const plan = inboxFilterPlan(scope.filter);
  let query = createClient()
    .from('conversations')
    .select(CONVERSATION_COLUMNS)
    .eq('is_archived', scope.archived)
    // Message-less conversation rows (opened by a flow whose send was
    // blocked, e.g. outside the 24-hour window) have nothing to show.
    .not('last_message_at', 'is', null);
  if (plan.status) query = query.eq('status', plan.status);
  if (plan.excludeClosed) query = query.neq('status', 'closed');
  if (plan.unreadOnly) query = query.gt('unread_count', 0);
  if (plan.or) query = query.or(plan.or);
  if (plan.neverAnswered) query = query.is('last_customer_message_at', null);
  if (plan.notAwaiting) {
    query = query.not('awaiting_reply', 'is', true).neq('status', 'pending');
  }
  if (plan.lastMessageBefore) {
    query = query.lt('last_message_at', plan.lastMessageBefore);
  }
  if (scope.scope === 'unassigned') {
    query = query.is('assigned_agent_id', null).is('assigned_team_id', null);
  } else if (scope.scope === 'mine' && scope.userId) {
    query = query.eq('assigned_agent_id', scope.userId);
  } else if (scope.scope.startsWith('team:')) {
    query = query.eq('assigned_team_id', scope.scope.slice('team:'.length));
  }
  if (scope.activeIds) query = query.in('id', scope.activeIds);
  if (scope.searchFilter) query = query.or(scope.searchFilter);
  if (cursor && !scope.activeIds) {
    query = query.or(inboxAfterCursor(cursor, plan.order));
  }
  const ordered = query
    .order(plan.order.column, {
      ascending: plan.order.ascending,
      nullsFirst: false,
    })
    .order('id', { ascending: false });
  const { data, error } = await (scope.activeIds
    ? ordered
    : ordered.limit(INBOX_PAGE_SIZE));
  if (error) throw error;
  return (data ?? []) as Conversation[];
}

async function fetchContactThreadIds(
  search: string,
  archived: boolean
): Promise<string[]> {
  const filter = inboxContactSearchFilter(search);
  if (!filter) return [];
  const { data, error } = await createClient()
    .from('conversations')
    .select('id, contacts!inner(id)')
    .eq('is_archived', archived)
    .not('last_message_at', 'is', null)
    .or(filter, { referencedTable: 'contacts' })
    .order('last_message_at', { ascending: false })
    .limit(INBOX_ID_CAP);
  if (error) throw error;
  return (data ?? []).map((row: { id: string }) => row.id);
}

async function fetchPinnedConversation(
  id: string
): Promise<Conversation | null> {
  const { data, error } = await createClient()
    .from('conversations')
    .select(CONVERSATION_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as Conversation | null) ?? null;
}

export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  onArchiveChange,
  resyncToken = 0,
}: ConversationListProps) {
  const searchParams = useSearchParams();
  const initialFilter = searchParams.get('filter') as InboxFilterValue;
  const initialSearch = searchParams.get('search') || '';
  const { orgRole, accountId, user, profile } = useAuth();

  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState<InboxFilterValue>(
    INBOX_FILTERS.some((o) => o.value === initialFilter) ? initialFilter : 'all'
  );
  const [scopeFilter, setScopeFilter] = useState<ScopeFilterValue>('all');
  const [teams, setTeams] = useState<Team[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const filterParam = searchParams.get('filter');
    const searchParam = searchParams.get('search');

    const timer = setTimeout(() => {
      if (isInboxFilterValue(filterParam)) {
        setFilter(filterParam);
      }
      if (searchParam !== null) {
        setSearch(searchParam);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [searchParams]);

  // Manager-only: fetch teams for the "by team" scope tabs. Cheap and
  // RLS-scoped like everything else here; skipped entirely for
  // Leader/Agent since they never see this dropdown option.
  useEffect(() => {
    if (orgRole !== 'org_manager' || !accountId) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from('teams')
        .select('*')
        .eq('account_id', accountId)
        .order('name', { ascending: true });
      if (!cancelled) setTeams((data as Team[] | null) ?? []);
    })();
    return () => {
      cancelled = true;
    };
  }, [orgRole, accountId]);

  // Derived (not stored) — Org Agents only have one meaningful scope
  // tab ("Mine"), and a Leader/Manager's stored selection could point
  // at a team dropdown option that no longer applies if their role
  // changes mid-session. Falling back to the first valid option here
  // (render time) avoids an effect just to keep state "in sync" with
  // itself — see https://react.dev/learn/you-might-not-need-an-effect.
  const scopeOptions = useMemo(
    () => scopeOptionsFor(orgRole, teams),
    [orgRole, teams]
  );
  const effectiveScope: ScopeFilterValue = scopeOptions.some(
    (o) => o.value === scopeFilter
  )
    ? scopeFilter
    : scopeOptions[0].value;

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  const typedTerm = inboxSearchTerm(search);
  const [debouncedTerm, setDebouncedTerm] = useState(typedTerm);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedTerm(typedTerm), 250);
    return () => clearTimeout(timer);
  }, [typedTerm]);
  const searchTerm = typedTerm ? debouncedTerm : '';

  const archived = filter === 'archived';
  const messageSearch = useQuery({
    queryKey: ['inbox-message-search', accountId ?? null, searchTerm, archived],
    enabled: Boolean(accountId) && searchTerm !== '',
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await createClient().rpc(
        'search_inbox_messages',
        {
          p_account_id: accountId,
          p_query: searchTerm,
          p_archived: archived,
        }
      );
      if (error) throw error;
      return inboxMessageHitMap(data as InboxMessageHit[] | null);
    },
  });
  const messageHits = messageSearch.data;
  const contactSearch = useQuery({
    queryKey: ['inbox-contact-search', accountId ?? null, searchTerm, archived],
    enabled: Boolean(accountId) && searchTerm !== '',
    staleTime: 30_000,
    queryFn: () => fetchContactThreadIds(searchTerm, archived),
  });
  const searchFailed =
    searchTerm !== '' && (messageSearch.isError || contactSearch.isError);
  const searchReady =
    searchTerm === '' || (messageSearch.isSuccess && contactSearch.isSuccess);
  const searchCapped =
    searchTerm !== '' &&
    inboxSearchCapped(
      contactSearch.data ?? [],
      Array.from(messageHits?.keys() ?? [])
    );
  const searchFilter = useMemo(
    () =>
      searchTerm
        ? inboxSearchFilter(
            searchTerm,
            contactSearch.data ?? [],
            Array.from(messageHits?.keys() ?? [])
          )
        : null,
    [searchTerm, contactSearch.data, messageHits]
  );

  // Busiest threads over the last 24 hours, counted in SQL by the
  // conversation_activity RPC — fetched only while the Active filter is on.
  const activityQuery = useQuery({
    queryKey: ['conversation-activity', accountId ?? null],
    enabled: filter === 'active' && Boolean(accountId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await createClient().rpc(
        'conversation_activity',
        { p_account_id: accountId, p_hours: 24 }
      );
      if (error) throw error;
      return (data ?? []) as {
        conversation_id: string;
        message_count: number;
      }[];
    },
  });
  const activityById = useMemo(
    () =>
      activityQuery.data
        ? new Map(
            activityQuery.data.map((r) => [
              r.conversation_id,
              Number(r.message_count),
            ])
          )
        : null,
    [activityQuery.data]
  );
  const activeIds = useMemo(
    () =>
      filter === 'active' && activityQuery.data
        ? activeConversationIds(activityQuery.data)
        : null,
    [filter, activityQuery.data]
  );

  const pageScope: InboxPageScope = {
    userId: user?.id ?? null,
    archived,
    filter,
    scope: effectiveScope,
    searchTerm,
    searchFilter,
    activeIds,
  };
  const conversationsQuery = useInfiniteQuery({
    queryKey: [
      'inbox-conversations',
      user?.id ?? null,
      archived,
      filter,
      effectiveScope,
      searchTerm,
      searchFilter,
      activeIds,
    ],
    queryFn: ({ pageParam }) => fetchConversationPage(pageScope, pageParam),
    initialPageParam: null as InboxCursor | null,
    getNextPageParam: (_last, all) =>
      activeIds
        ? undefined
        : inboxNextCursor(all, inboxFilterPlan(filter).order.column),
    enabled:
      searchReady &&
      !searchFailed &&
      (filter !== 'active' || activityQuery.data !== undefined),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const {
    data: pages,
    error: fetchError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
  } = conversationsQuery;
  const rowsSettled = inboxRowsSettled(search, searchTerm, isPlaceholderData);

  const pagedRows = useMemo(
    () => (pages ? inboxRows(pages.pages) : null),
    [pages]
  );
  const pinnedId = inboxDeepLinkId(searchParams);
  const pinnedMissing =
    Boolean(pinnedId) &&
    pagedRows !== null &&
    !pagedRows.some((c) => c.id === pinnedId);
  const pinnedQuery = useQuery({
    queryKey: ['inbox-pinned-conversation', pinnedId],
    enabled: pinnedMissing,
    queryFn: () => fetchPinnedConversation(pinnedId!),
  });
  const pinned = pinnedMissing ? (pinnedQuery.data ?? null) : null;
  const loadedRows = useMemo(
    () => (pages ? inboxRows(pages.pages, pinned) : null),
    [pages, pinned]
  );
  const serverMatchIds = useMemo(
    () =>
      typedTerm && typedTerm === searchTerm
        ? new Set([
            ...(contactSearch.data ?? []),
            ...(messageHits?.keys() ?? []),
            ...(rowsSettled ? (pagedRows ?? []).map((c) => c.id) : []),
          ])
        : null,
    [
      typedTerm,
      searchTerm,
      contactSearch.data,
      messageHits,
      rowsSettled,
      pagedRows,
    ]
  );

  useEffect(() => {
    if (!loadedRows) return;
    onConversationsLoadedRef.current(loadedRows);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, [loadedRows]);

  // A link followed while the inbox is already open (the notification
  // bell) changes only the URL: nothing refetches, so select the thread
  // here when it is already loaded.
  const deepLinkTargetRef = useRef({
    conversations,
    activeConversationId,
    onSelect,
  });
  useEffect(() => {
    deepLinkTargetRef.current = {
      conversations,
      activeConversationId,
      onSelect,
    };
  });
  useEffect(() => {
    const target = deepLinkTargetRef.current;
    if (!pinnedId || pinnedId === target.activeConversationId) return;
    const linked = target.conversations.find((c) => c.id === pinnedId);
    if (linked) target.onSelect(linked);
  }, [pinnedId]);

  useEffect(() => {
    if (!fetchError) return;
    const err = fetchError as PostgrestError;
    // Supabase errors have non-enumerable properties — log fields explicitly
    console.error('Failed to fetch conversations:', {
      message: err.message,
      details: err.details,
      hint: err.hint,
      code: err.code,
    });
  }, [fetchError]);

  useEffect(() => {
    if (resyncToken === 0) return;
    void refetch();
  }, [resyncToken, refetch]);

  const loadFailed =
    (Boolean(fetchError) && !isFetchNextPageError) ||
    (pinnedMissing && pinnedQuery.isError) ||
    searchFailed ||
    (filter === 'active' && activityQuery.isError);
  const loading = !ready && !loadFailed;
  const retryLoad = useCallback(() => {
    if (messageSearch.isError) void messageSearch.refetch();
    if (contactSearch.isError) void contactSearch.refetch();
    if (activityQuery.isError) void activityQuery.refetch();
    if (pinnedQuery.isError) void pinnedQuery.refetch();
    void refetch();
  }, [messageSearch, contactSearch, activityQuery, pinnedQuery, refetch]);

  const searchMatches = useMemo(() => {
    const matches = new Map<string, string>();
    for (const [id, hit] of messageHits ?? []) {
      matches.set(id, inboxSearchPreview(hit.content_text, searchTerm));
    }
    return matches;
  }, [messageHits, searchTerm]);

  const userPhoneDigits = profile?.phone
    ? profile.phone.replace(/\D/g, '')
    : '';

  const filtered = useMemo(() => {
    let result = conversations;

    if (userPhoneDigits) {
      result = result.filter(
        (c) =>
          !c.contact?.phone ||
          c.contact.phone.replace(/\D/g, '') !== userPhoneDigits
      );
    }

    if (filter === 'archived') {
      result = result.filter((c) => c.is_archived);
    } else {
      // Hide archived conversations from all non-archived views
      result = result.filter((c) => !c.is_archived);
      if (filter === 'unread') {
        result = result.filter((c) => c.unread_count > 0);
      } else if (filter === 'needs_reply') {
        // Longest-waiting first: the closer a thread is to losing its
        // 24-hour window, the higher it sits.
        result = result
          .filter((c) => needsReply(c) !== null)
          .sort(
            (a, b) =>
              new Date(
                a.last_customer_message_at ?? a.last_message_at ?? 0
              ).getTime() -
              new Date(
                b.last_customer_message_at ?? b.last_message_at ?? 0
              ).getTime()
          );
      } else if (filter === 'unanswered') {
        // Longest silence first: the lead who has ignored us for a week
        // is the one worth another approach.
        result = result
          .filter((c) => unanswered(c) !== null)
          .sort(
            (a, b) =>
              new Date(a.last_message_at ?? 0).getTime() -
              new Date(b.last_message_at ?? 0).getTime()
          );
      } else if (filter === 'active') {
        result = result
          .filter((c) => activityById?.has(c.id))
          .sort(
            (a, b) =>
              (activityById?.get(b.id) ?? 0) - (activityById?.get(a.id) ?? 0)
          );
      } else if (filter !== 'all') {
        result = result.filter((c) => c.status === filter);
      }
    }

    // Assignment-scope tab — convenience narrowing on top of the
    // already-RLS-restricted result set (see scopeOptionsFor above).
    if (effectiveScope === 'unassigned') {
      result = result.filter(
        (c) => !c.assigned_agent_id && !c.assigned_team_id
      );
    } else if (effectiveScope === 'mine') {
      result = result.filter((c) => c.assigned_agent_id === user?.id);
    } else if (effectiveScope.startsWith('team:')) {
      const scopedTeamId = effectiveScope.slice('team:'.length);
      result = result.filter((c) => c.assigned_team_id === scopedTeamId);
    }
    // effectiveScope === "all": no extra filter. For a Leader this is
    // their "My Team" tab — RLS already excludes other teams'
    // conversations, so "all [I can see]" IS "my team" for them.

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? '';
        const phone = c.contact?.phone?.toLowerCase() ?? '';
        const lastMsg = c.last_message_text?.toLowerCase() ?? '';
        const closeReason =
          conversationCloseReasonLabel(c.close_reason)?.toLowerCase() ?? '';
        const closeNote = c.close_note?.toLowerCase() ?? '';
        return (
          name.includes(q) ||
          phone.includes(q) ||
          lastMsg.includes(q) ||
          closeReason.includes(q) ||
          closeNote.includes(q) ||
          Boolean(serverMatchIds?.has(c.id))
        );
      });
    } else if (pinnedId && !result.some((c) => c.id === pinnedId)) {
      const pinnedRow = conversations.find((c) => c.id === pinnedId);
      if (pinnedRow) result = [pinnedRow, ...result];
    }

    return result;
  }, [
    conversations,
    filter,
    search,
    effectiveScope,
    user?.id,
    userPhoneDigits,
    activityById,
    serverMatchIds,
    pinnedId,
  ]);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const handleArchiveToggle = useCallback(
    async (conv: Conversation, e: React.MouseEvent) => {
      e.stopPropagation();
      const newArchived = !conv.is_archived;
      const supabase = createClient();
      const { data, error } = await supabase
        .from('conversations')
        .update({ is_archived: newArchived })
        .eq('id', conv.id)
        .select('id');

      if (error || !data?.length) {
        toast.error('Failed to update conversation');
        return;
      }

      onArchiveChange?.(conv.id, newArchived);
      toast.success(
        newArchived ? 'Conversation archived' : 'Conversation unarchived',
        {
          action: {
            label: 'Undo',
            onClick: async () => {
              const { data: restored, error: undoError } = await createClient()
                .from('conversations')
                .update({ is_archived: !newArchived })
                .eq('id', conv.id)
                .select('id');
              if (undoError || !restored?.length) {
                toast.error(
                  newArchived
                    ? 'Couldn’t undo — the conversation is still archived'
                    : 'Couldn’t undo — the conversation is still unarchived'
                );
                return;
              }
              onArchiveChange?.(conv.id, !newArchived);
            },
          },
        }
      );
    },
    [onArchiveChange]
  );

  const activeFilter = INBOX_FILTERS.find((o) => o.value === filter);
  const activeScope =
    scopeOptions.find((o) => o.value === effectiveScope) ?? scopeOptions[0];

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden border-r border-slate-900/60 bg-slate-950/45 backdrop-blur-xl lg:w-80">
      {/* Search + Filter */}
      <div className="space-y-2.5 border-b border-slate-900/60 p-3.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              clearable={false}
              value={search}
              onChange={handleSearchChange}
              placeholder="Search conversations..."
              className="border-slate-850 placeholder-slate-550 focus:border-primary/50 rounded-xl bg-slate-950/40 pr-9 pl-9 text-sm text-white transition-all"
            />
            <ClearInputButton value={search} onClear={() => setSearch('')} />
          </div>
          <FavoriteButton label="Inbox" href="/inbox" icon="MessageSquare" />
        </div>

        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger className="text-slate-350 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-900 bg-slate-950/20 px-3 py-1.5 text-xs font-bold transition-all hover:bg-slate-900/50 hover:text-white">
              {activeFilter?.label ?? 'All'}
              <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-slate-900 bg-slate-950/95 backdrop-blur-xl"
            >
              {INBOX_FILTERS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(
                    'text-sm',
                    filter === opt.value
                      ? 'text-primary'
                      : opt.value === 'archived'
                        ? 'text-slate-400'
                        : 'text-slate-300'
                  )}
                >
                  {opt.value === 'archived' && (
                    <Archive className="mr-2 h-3 w-3" />
                  )}
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Assignment-scope tab (org hierarchy) — only rendered once
              orgRole has loaded and offers more than the single "Mine"
              option every role trivially has. */}
          {scopeOptions.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger className="text-slate-350 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-900 bg-slate-950/20 px-3 py-1.5 text-xs font-bold transition-all hover:bg-slate-900/50 hover:text-white">
                <Users className="h-3 w-3" />
                {activeScope?.label ?? 'All'}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-slate-900 bg-slate-950/95 backdrop-blur-xl"
              >
                {scopeOptions.map((opt) => (
                  <DropdownMenuItem
                    key={opt.value}
                    onClick={() => setScopeFilter(opt.value)}
                    className={cn(
                      'text-sm',
                      effectiveScope === opt.value
                        ? 'text-primary'
                        : 'text-slate-300'
                    )}
                  >
                    {opt.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Conversation Items */}
      <ScrollArea className="min-h-0 flex-1">
        {loadFailed ? (
          <div className="p-3">
            <LoadError
              what={searchFailed ? 'search results' : 'conversations'}
              onRetry={retryLoad}
              retrying={conversationsQuery.isFetching}
            />
          </div>
        ) : loading || (!rowsSettled && filtered.length === 0) ? (
          <ConversationListSkeleton />
        ) : filtered.length === 0 && !hasNextPage ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm text-slate-500">
              {filter === 'archived'
                ? 'No archived conversations'
                : 'No conversations found'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {searchCapped && (
              <p
                role="status"
                className="border-b border-slate-800 px-4 py-2 text-xs text-amber-300"
              >
                Showing the most recent matches — refine your search to find
                older threads.
              </p>
            )}
            {filtered.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                isActive={conv.id === activeConversationId}
                activityCount={
                  filter === 'active' ? activityById?.get(conv.id) : undefined
                }
                onSelect={handleSelect}
                searchMatch={searchMatches.get(conv.id)}
                onArchiveToggle={handleArchiveToggle}
              />
            ))}
            {hasNextPage && (
              <div className="flex flex-col items-center gap-1 p-3">
                {isFetchNextPageError && (
                  <p role="alert" className="text-xs text-red-300">
                    Couldn&apos;t load more conversations.
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                  className="border-slate-700 text-slate-300"
                >
                  {isFetchingNextPage ? (
                    <Loader2 className="animate-spin" />
                  ) : isFetchNextPageError ? (
                    <RefreshCw />
                  ) : null}
                  {isFetchNextPageError ? 'Retry' : 'Load more'}
                </Button>
              </div>
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  /** Messages in the last 24h — set only while the Active filter is on. */
  activityCount?: number;
  onSelect: (conversation: Conversation) => void;
  onArchiveToggle: (conv: Conversation, e: React.MouseEvent) => void;
  searchMatch?: string;
}

function ConversationItem({
  conversation,
  isActive,
  activityCount,
  searchMatch,
  onSelect,
  onArchiveToggle,
}: ConversationItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || 'Unknown';
  const initials = firstLetter(displayName);
  const reply = needsReply(conversation);
  const closeReasonLabel = conversationCloseReasonLabel(
    conversation.close_reason
  );

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);

  const timeAgo = listTime(conversation.last_message_at);

  const isUnread = conversation.unread_count > 0;

  return (
    <div
      className={cn(
        'group relative flex w-full cursor-pointer items-start gap-3 border-l-2 px-3.5 py-3.5 text-left transition-all duration-200 select-none hover:pl-4.5',
        isActive
          ? 'border-l-primary bg-primary/10 text-white hover:pl-3.5'
          : isUnread
            ? 'border-l-primary bg-slate-900/60 text-white hover:bg-slate-900/85 hover:pl-4.5'
            : 'border-l-transparent text-slate-400 hover:bg-slate-900/30 hover:pl-4.5'
      )}
    >
      <button
        onClick={handleClick}
        className="flex min-w-0 flex-1 items-start gap-3 text-left"
      >
        {/* Avatar */}
        <div
          className={cn(
            'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border bg-slate-800 text-sm font-bold transition-all',
            isActive
              ? 'border-primary text-primary-foreground'
              : isUnread
                ? 'border-primary/60 text-white shadow-[0_0_8px_hsl(var(--primary)/0.25)]'
                : 'border-slate-750 text-slate-400'
          )}
        >
          {initials}
          <ContactPhoto contact={contact} />
          {/* Unread pulse dot on avatar */}
          {isUnread && !isActive && (
            <span className="bg-primary absolute -top-0.5 -right-0.5 h-3 w-3 animate-pulse rounded-full border-2 border-slate-950" />
          )}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  'truncate text-sm transition-all',
                  isActive
                    ? 'font-semibold text-white'
                    : isUnread
                      ? 'text-md font-bold tracking-wide text-white'
                      : 'font-normal text-slate-400'
                )}
              >
                {displayName}
              </span>
              {contact?.name && <NameTagBadge tag={contact?.name_tag} />}
            </span>
            <span
              className={cn(
                'shrink-0 text-[10px] transition-all',
                isActive
                  ? 'text-primary-foreground/70'
                  : isUnread
                    ? 'text-primary font-bold'
                    : 'text-slate-500'
              )}
            >
              {timeAgo}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p
              className={cn(
                'truncate text-xs transition-all',
                isActive
                  ? 'text-slate-200'
                  : isUnread
                    ? 'font-semibold text-slate-100'
                    : 'font-normal text-slate-500'
              )}
            >
              {searchMatch ??
                (conversationPreview(conversation.last_message_text) ||
                  'No messages yet')}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              {isUnread && (
                <span className="bg-primary text-primary-foreground flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 text-[9px] font-black shadow-[0_0_8px_hsl(var(--primary)/0.6)]">
                  {conversation.unread_count}
                </span>
              )}
              {(conversation.is_archived || conversation.status !== 'open') && (
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    conversation.is_archived
                      ? 'bg-slate-600'
                      : STATUS_COLORS[conversation.status]
                  )}
                  title={
                    conversation.is_archived ? 'archived' : conversation.status
                  }
                />
              )}
            </div>
          </div>
          {(reply || closeReasonLabel || activityCount != null) && (
            <div className="mt-1 flex items-center gap-1.5">
              {reply && (
                <span
                  className={cn(
                    'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold',
                    reply.windowExpired
                      ? 'bg-red-500/15 text-red-400'
                      : 'bg-amber-500/15 text-amber-400'
                  )}
                >
                  {needsReplyLabel(reply)}
                </span>
              )}
              {closeReasonLabel && (
                <span
                  title={conversation.close_note ?? closeReasonLabel}
                  className="inline-flex max-w-44 truncate rounded-full bg-slate-500/15 px-2 py-0.5 text-[10px] font-bold text-slate-400"
                >
                  {closeReasonLabel}
                </span>
              )}
              {activityCount != null && (
                <span className="bg-primary/15 text-primary inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold">
                  {activityCount} in 24h
                </span>
              )}
            </div>
          )}
        </div>
      </button>

      {/* Context menu — archive / unarchive */}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          onClick={(e) => {
            e.stopPropagation();
          }}
          className={cn(
            'absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition-opacity hover:bg-slate-700 hover:text-white',
            menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          )}
          aria-label="Conversation options"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-36 border-slate-900 bg-slate-950/95 backdrop-blur-xl"
        >
          <DropdownMenuItem
            onClick={(e) => {
              setMenuOpen(false);
              onArchiveToggle(conversation, e);
            }}
            className="gap-2 text-sm text-slate-300"
          >
            {conversation.is_archived ? (
              <>
                <ArchiveRestore className="h-3.5 w-3.5 text-slate-400" />{' '}
                Unarchive
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5 text-slate-400" /> Archive
              </>
            )}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
