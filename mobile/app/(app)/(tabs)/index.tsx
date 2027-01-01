import { Ionicons } from '@expo/vector-icons';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { Link, Stack, router } from 'expo-router';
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

import {
  AppDialog,
  useAppDialog,
  type DialogSpec,
} from '@/components/app-dialog';
import { EnterRow, PressScale } from '@/components/motion';
import { NotificationBell } from '@/components/notification-bell';
import { SetupChecklist } from '@/components/setup-checklist';
import { SwipeRow, type SwipeRowHandle } from '@/components/swipe-row';
import { TourTarget } from '@/components/copilot-tour';
import { InlineLoadError, LoadErrorState } from '@/components/load-error';
import {
  Avatar,
  ConversationSkeleton,
  EmptyState,
  FilterChip,
  SearchBar,
  Tag,
  UnreadBadge,
  listCard,
  fullName,
  nameRow,
  nameTagCap,
} from '@/components/ui';
import { TAB_BAR_CLEARANCE } from '@/app/(app)/(tabs)/_layout';
import { useUndoBar, type UndoBarHandle } from '@/components/undo-bar';
import {
  inboxMessageHitMap,
  inboxRowsSettled,
  inboxSearchTerm,
  inboxSearchPreview,
  type InboxMessageHit,
} from '@shared/lib/conversations/inbox-search';
import { conversationPreview } from '@shared/lib/conversations/text-format';
import { useAuthStore } from '@/lib/auth-store';
import { setConversationArchived } from '@/lib/conversation-actions';
import { conversationCloseReasonLabel } from '@/lib/conversation-closure';
import { resolveGreetingName } from '@/lib/display-name';
import { haptic } from '@/lib/haptics';
import type {
  Contact,
  Conversation,
  MessageStatus,
  SenderType,
} from '@/lib/types';
import { createBatchLoader } from '@shared/lib/batch-loader';
import { chatListTime } from '@/lib/format';
import {
  lastMsgStatusInvalidationKey,
  lastMsgStatusKey,
  outgoingTickStatus,
} from '@/lib/inbox-ticks';
import {
  INBOX_ID_CAP,
  INBOX_PAGE_SIZE,
  activeConversationIds,
  inboxContactSearchFilter,
  inboxFilterPlan,
  inboxSearchFilter,
  inboxSearchRows,
  nextActiveOffset,
  activeIdsPage,
} from '@/lib/inbox-query';
import { nextOffset, uniqueById } from '@/lib/list-paging';
import { needsReply, needsReplyLabel, unanswered } from '@/lib/reply-state';
import { queryClient } from '@/lib/query';
import { supabase, uniqueChannel } from '@/lib/supabase';
import {
  radius,
  spacing,
  useTheme,
  fonts,
  type ThemeColors,
} from '@/lib/theme';
import { useCredits } from '@/lib/use-credits';
import { useDebounced } from '@/lib/use-debounced';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { contactHandle, hasPhone } from '@/lib/reachability';
import {
  INBOX_FILTERS,
  PRIMARY_INBOX_FILTERS,
  inboxFilterTestId,
  type InboxFilterValue,
} from '@shared/lib/conversations/inbox-filters';

interface ActivityRow {
  conversation_id: string;
  message_count: number;
  inbound_count: number;
}

interface InboxPageScope {
  archived: boolean;
  filter: InboxFilterValue;
  searchTerm: string;
  searchFilter: string | null;
  activeIds: string[] | null;
}

async function fetchConversations(
  scope: InboxPageScope,
  offset: number
): Promise<Conversation[]> {
  if (scope.searchTerm && !scope.searchFilter) return [];
  if (scope.activeIds && scope.activeIds.length === 0) return [];
  const plan = inboxFilterPlan(scope.filter);
  let query = supabase
    .from('conversations')
    .select(
      '*, contact:contacts(*), group:whatsapp_groups(id, subject, status)'
    )
    .eq('is_archived', scope.archived)
    // A conversation row can exist with no messages yet (e.g. an approve
    // flow opened it but the send was blocked by the 24-hour window) —
    // those have nothing to show, so keep them out of the inbox.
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
  if (scope.activeIds) {
    query = query.in('id', activeIdsPage(scope.activeIds, offset));
  }
  if (scope.searchFilter) query = query.or(scope.searchFilter);
  const ordered = query
    .order(plan.order.column, {
      ascending: plan.order.ascending,
      nullsFirst: false,
    })
    .order('id', { ascending: false });
  const { data, error } = await (scope.activeIds
    ? ordered
    : ordered.range(offset, offset + INBOX_PAGE_SIZE - 1));
  if (error) throw error;
  return (data ?? []) as Conversation[];
}

async function fetchSearchContactThreadIds(
  search: string,
  archived: boolean
): Promise<string[]> {
  const filter = inboxContactSearchFilter(search);
  if (!filter) return [];
  const { data, error } = await supabase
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

export default function InboxScreen() {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const userId = useAuthStore((s) => s.session?.user.id);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilterValue>('all');
  const [showAllFilters, setShowAllFilters] = useState(false);
  const archived = filter === 'archived';
  const { show, dialogProps } = useAppDialog();
  const undo = useUndoBar({ bottomOffset: TAB_BAR_CLEARANCE });

  // Busiest threads over the last 24 hours, counted in SQL — one RPC
  // instead of shipping a day of message rows to the phone.
  const {
    data: activity,
    isError: activityFailed,
    refetch: refetchActivity,
  } = useQuery({
    queryKey: ['conversation-activity', accountId],
    enabled: Boolean(accountId) && filter === 'active',
    staleTime: 60_000,
    queryFn: async () => {
      const { data: rows, error } = await supabase.rpc(
        'conversation_activity',
        {
          p_account_id: accountId,
          p_hours: 24,
        }
      );
      if (error) throw error;
      return (rows ?? []) as ActivityRow[];
    },
  });

  useEffect(() => {
    if (!accountId || !userId) return;
    const channel = supabase
      .channel(uniqueChannel(`conversations:${accountId}:${userId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        () => queryClient.invalidateQueries({ queryKey: ['conversations'] })
      )
      // Delivery ticks live on the message, not the conversation: a
      // status webhook moves messages.status sent → delivered → read and
      // touches nothing else, so without this the row keeps whatever it
      // first read — usually a single tick — while the thread shows the
      // message as read.
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages' },
        (payload) => {
          const conversationId = (
            payload.new as { conversation_id?: string } | null
          )?.conversation_id;
          queryClient.invalidateQueries({
            queryKey: lastMsgStatusInvalidationKey(conversationId),
          });
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, userId]);

  const debouncedTerm = inboxSearchTerm(useDebounced(search));
  const searchTerm = inboxSearchTerm(search) ? debouncedTerm : '';
  const {
    data: messageHits,
    isPending: messageHitsPending,
    isError: messageSearchFailed,
    refetch: refetchMessageSearch,
  } = useQuery({
    queryKey: ['inbox-message-search', accountId, searchTerm, archived],
    enabled: Boolean(accountId) && searchTerm !== '',
    staleTime: 30_000,
    queryFn: async () => {
      const { data: rows, error } = await supabase.rpc(
        'search_inbox_messages',
        { p_account_id: accountId, p_query: searchTerm, p_archived: archived }
      );
      if (error) throw error;
      return inboxMessageHitMap(rows as InboxMessageHit[] | null);
    },
  });

  const searchMatches = useMemo(() => {
    const matches = new Map<string, string>();
    for (const [id, hit] of messageHits ?? []) {
      matches.set(id, inboxSearchPreview(hit.content_text, searchTerm));
    }
    return matches;
  }, [messageHits, searchTerm]);

  const activityById = useMemo(
    () =>
      new Map(
        (activity ?? []).map((r) => [r.conversation_id, r.message_count])
      ),
    [activity]
  );

  const {
    data: searchContactIds,
    isPending: searchContactsPending,
    isError: contactSearchFailed,
    refetch: refetchContactSearch,
  } = useQuery({
    queryKey: ['inbox-contact-search', accountId, searchTerm, archived],
    enabled: Boolean(accountId) && searchTerm !== '',
    staleTime: 30_000,
    queryFn: () => fetchSearchContactThreadIds(searchTerm, archived),
  });
  const searchFailed =
    searchTerm !== '' && (messageSearchFailed || contactSearchFailed);

  const searchReady =
    searchTerm === '' || (!messageHitsPending && !searchContactsPending);
  const searchFilter = useMemo(
    () =>
      searchTerm
        ? inboxSearchFilter(
            searchTerm,
            searchContactIds ?? [],
            Array.from(messageHits?.keys() ?? [])
          )
        : null,
    [searchTerm, searchContactIds, messageHits]
  );
  const lookupIds = useMemo(
    () =>
      new Set([...(searchContactIds ?? []), ...(messageHits?.keys() ?? [])]),
    [searchContactIds, messageHits]
  );
  const activeIds = useMemo(
    () => (filter === 'active' ? activeConversationIds(activity ?? []) : null),
    [filter, activity]
  );
  const scope: InboxPageScope = {
    archived,
    filter,
    searchTerm,
    searchFilter,
    activeIds,
  };

  const {
    data: pages,
    isLoading: pagesLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
  } = useInfiniteQuery({
    queryKey: [
      'conversations',
      archived,
      filter,
      searchTerm,
      searchFilter,
      activeIds,
    ],
    queryFn: ({ pageParam }) => fetchConversations(scope, pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, all) =>
      activeIds
        ? nextActiveOffset(activeIds, all.length)
        : nextOffset(all, INBOX_PAGE_SIZE),
    enabled:
      searchReady &&
      !searchFailed &&
      (filter !== 'active' || activity !== undefined),
    placeholderData: keepPreviousData,
  });
  const data = useMemo(
    () => (pages ? uniqueById(pages.pages) : undefined),
    [pages]
  );
  const loadFailed =
    isError || searchFailed || (filter === 'active' && activityFailed);
  const rowsSettled = inboxRowsSettled(search, searchTerm, isPlaceholderData);
  const pull = usePullRefresh(() =>
    Promise.all([
      searchTerm ? refetchMessageSearch() : null,
      searchTerm ? refetchContactSearch() : null,
      refetch(),
      filter === 'active' ? refetchActivity() : null,
    ])
  );

  const filtered = useMemo(() => {
    if (searchFailed) return [];
    let list = inboxSearchRows(data ?? [], {
      typed: search,
      searchTerm,
      settled: rowsSettled,
      lookupIds,
    });
    if (filter === 'unread') list = list.filter((c) => c.unread_count > 0);
    else if (filter === 'needs_reply')
      // Longest-waiting first: the closer a thread is to losing its
      // 24-hour window, the higher it sits.
      list = list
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
    else if (filter === 'unanswered')
      // Longest silence first: the lead who has ignored us for a week
      // is the one worth another approach.
      list = list
        .filter((c) => unanswered(c) !== null)
        .sort(
          (a, b) =>
            new Date(a.last_message_at ?? 0).getTime() -
            new Date(b.last_message_at ?? 0).getTime()
        );
    else if (filter === 'active')
      list = list
        .filter((c) => activityById.has(c.id))
        .sort(
          (a, b) =>
            (activityById.get(b.id) ?? 0) - (activityById.get(a.id) ?? 0)
        );
    else if (filter === 'open' || filter === 'pending' || filter === 'closed')
      list = list.filter((c) => c.status === filter);
    return list;
  }, [
    data,
    filter,
    activityById,
    searchFailed,
    search,
    searchTerm,
    rowsSettled,
    lookupIds,
  ]);
  const isLoading =
    pagesLoading ||
    (!loadFailed && (!data || (!rowsSettled && filtered.length === 0)));

  const loadMore = () => {
    if (rowsSettled && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  };
  useEffect(() => {
    if (
      data &&
      rowsSettled &&
      filtered.length < INBOX_PAGE_SIZE / 2 &&
      hasNextPage &&
      !isFetchingNextPage &&
      !isFetchNextPageError
    ) {
      void fetchNextPage();
    }
  }, [
    data,
    rowsSettled,
    filtered.length,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  ]);

  const visibleFilters = useMemo(() => {
    if (wide || showAllFilters) return INBOX_FILTERS;
    return INBOX_FILTERS.filter(
      (item) =>
        PRIMARY_INBOX_FILTERS.includes(item.value) || item.value === filter
    );
  }, [filter, showAllFilters, wide]);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: false }} />
      <InboxHeader search={search} onSearch={setSearch} />

      <SetupChecklist />

      <HotLeadsStrip />

      <TourTarget
        id="inbox-filters"
        style={[styles.filtersRow, styles.contentFrame]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
        >
          {visibleFilters.map((f) => (
            <FilterChip
              key={f.value}
              testID={inboxFilterTestId(f.value)}
              label={f.label}
              active={filter === f.value}
              onPress={() => setFilter(f.value)}
            />
          ))}
          {!wide ? (
            <Pressable
              onPress={() => setShowAllFilters((current) => !current)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAllFilters }}
              accessibilityLabel={
                showAllFilters
                  ? 'Show fewer inbox filters'
                  : 'Show all inbox filters'
              }
              style={[
                styles.moreFilters,
                {
                  backgroundColor: colors.surfaceWell,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Text
                style={[styles.moreFiltersText, { color: colors.textMuted }]}
              >
                {showAllFilters ? 'Less' : 'More'}
              </Text>
              <Ionicons
                name={showAllFilters ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={colors.textMuted}
              />
            </Pressable>
          ) : null}
        </ScrollView>
      </TourTarget>

      {isLoading ? (
        <View style={styles.contentFrame}>
          {Array.from({ length: 8 }, (_, i) => (
            <ConversationSkeleton key={i} />
          ))}
        </View>
      ) : (
        <FlatList
          style={styles.listFrame}
          data={filtered}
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
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator
                color={colors.primary}
                style={{ marginVertical: spacing.lg }}
              />
            ) : isFetchNextPageError ? (
              <InlineLoadError
                label="Couldn’t load more conversations"
                onRetry={() => void fetchNextPage()}
              />
            ) : undefined
          }
          ListEmptyComponent={
            loadFailed ? (
              <LoadErrorState
                title="Could not load your inbox"
                onRetry={() => void pull.onRefresh()}
              />
            ) : search || filter !== 'all' ? (
              <EmptyState
                icon="search-outline"
                title="No matches"
                subtitle="Try a different search or filter."
              />
            ) : (
              <EmptyState
                icon="chatbubbles-outline"
                title="No conversations yet"
                subtitle="Incoming WhatsApp messages to your business number will appear here in real time."
              />
            )
          }
          renderItem={({ item, index }) => (
            <EnterRow index={index}>
              <ConversationRow
                conversation={item}
                archived={archived}
                activityCount={
                  filter === 'active' ? activityById.get(item.id) : undefined
                }
                showDialog={show}
                showUndo={undo.show}
                searchMatch={searchMatches.get(item.id)}
              />
            </EnterRow>
          )}
        />
      )}

      <AppDialog {...dialogProps} />
      {undo.element}
    </View>
  );
}

/** Instagram-style ring strip of HOT leads — tap to open the contact. */
function HotLeadsStrip() {
  const { colors, fonts: f } = useTheme();
  const { data } = useQuery({
    queryKey: ['hot-leads'],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('contacts')
        .select('id, name, phone, avatar_url')
        .eq('is_merged', false)
        .eq('lead_temp', 'HOT')
        .order('updated_at', { ascending: false })
        .limit(12);
      if (error) throw error;
      return (rows ?? []) as Contact[];
    },
  });

  if (!data?.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[styles.contentFrame, { flexGrow: 0, marginTop: spacing.sm }]}
      contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.md }}
    >
      {data.map((c) => {
        const name = c.name || contactHandle(c);
        return (
          <Link key={c.id} href={`/(app)/contact/${c.id}`} asChild>
            <Pressable style={{ alignItems: 'center', gap: 4, minWidth: 62 }}>
              <Avatar name={name} size={50} ring contact={c} />
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: f.semibold,
                  color: colors.textMuted,
                }}
              >
                {name.split(/\s+/)[0]}
              </Text>
            </Pressable>
          </Link>
        );
      })}
    </ScrollView>
  );
}

function InboxHeader({
  search,
  onSearch,
}: {
  search: string;
  onSearch: (v: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const insets = useSafeAreaInsets();
  const credits = useCredits();
  const session = useAuthStore((s) => s.session);
  const profile = useAuthStore((s) => s.profile);
  const displayName = resolveGreetingName(
    profile?.full_name,
    session?.user.email
  );

  return (
    <View
      style={[
        styles.header,
        styles.contentFrame,
        { paddingTop: insets.top + spacing.sm },
      ]}
    >
      <View style={styles.headerRow}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            flex: 1,
          }}
        >
          <Avatar name={displayName} size={42} />
          {/* Without flex the greeting kept its natural width and ran
              under the bell; flex lets it shrink and ellipsize instead. */}
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.headerTitle,
                { color: colors.text, fontFamily: f.extrabold },
              ]}
            >
              Hi, {displayName}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 12.5,
                fontFamily: f.medium,
                color: colors.textMuted,
              }}
            >
              Your WhatsApp inbox
            </Text>
          </View>
        </View>
        <NotificationBell />
        <Pressable
          onPress={() => router.push('/(app)/credits')}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={
            credits.isLoading
              ? 'AI credits and usage'
              : `${credits.total} AI credits. See usage`
          }
          style={[
            styles.creditsChip,
            {
              backgroundColor:
                credits.total === 0 ? colors.dangerSoft : colors.mint,
            },
          ]}
        >
          <Ionicons
            name={credits.total === 0 ? 'lock-closed' : 'flash'}
            size={13}
            color={credits.total === 0 ? colors.danger : colors.mintText}
          />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: credits.total === 0 ? colors.danger : colors.mintText,
            }}
          >
            {credits.isLoading ? '…' : `${credits.total}`}
          </Text>
        </Pressable>
      </View>
      <TourTarget id="inbox-search">
        <SearchBar
          testID="inbox-search"
          value={search}
          onChangeText={onSearch}
          placeholder="Search name, phone or message"
        />
      </TourTarget>
    </View>
  );
}

/** WhatsApp-style delivery ticks for the last outgoing message. */
function MessageTicks({
  status,
  colors,
}: {
  status: MessageStatus;
  colors: ThemeColors;
}) {
  if (status === 'sending') {
    return (
      <Ionicons
        name="time-outline"
        size={14}
        color={colors.textFaint}
        style={styles.tick}
      />
    );
  }
  if (status === 'failed') {
    return (
      <Ionicons
        name="alert-circle"
        size={14}
        color={colors.danger}
        style={styles.tick}
      />
    );
  }
  const read = status === 'read';
  const double = read || status === 'delivered';
  return (
    <Ionicons
      name={double ? 'checkmark-done' : 'checkmark'}
      size={15}
      color={read ? colors.readTick : colors.textFaint}
      style={styles.tick}
    />
  );
}

const loadLastMessageStatus = createBatchLoader<{
  sender_type: SenderType;
  status: MessageStatus;
}>(async (conversationIds) => {
  const { data, error } = await supabase.rpc(
    'conversation_last_message_statuses',
    { p_conversation_ids: conversationIds }
  );
  if (error) throw error;
  return new Map(
    (
      (data ?? []) as {
        conversation_id: string;
        sender_type: SenderType;
        status: MessageStatus;
      }[]
    ).map((row) => [
      row.conversation_id,
      { sender_type: row.sender_type, status: row.status },
    ])
  );
});

function ConversationRow({
  conversation,
  archived,
  activityCount,
  showDialog,
  showUndo,
  searchMatch,
}: {
  conversation: Conversation;
  archived: boolean;
  showUndo: UndoBarHandle['show'];
  searchMatch?: string;
  /** Messages in the last 24h — set only while the Active filter is on. */
  activityCount?: number;
  /** The list owns the dialog: one per screen, not one per row. */
  showDialog: (spec: DialogSpec) => void;
}) {
  const { colors, fonts: f } = useTheme();
  // A group thread has no contact — its subject is the name.
  const name = conversation.group
    ? conversation.group.subject
    : conversation.contact?.name || conversation.contact?.phone || 'Unknown';
  const unread = conversation.unread_count > 0;
  const reply = needsReply(conversation);
  const closeReasonLabel = conversationCloseReasonLabel(
    conversation.close_reason
  );
  const swipeRef = useRef<SwipeRowHandle>(null);

  // Delivery ticks for the last message, WhatsApp-style — only when we
  // sent it. Keyed on last_message_at so a new message refreshes it; the
  // conversations row carries no status, so each visible row asks for the
  // latest message's meta and the loader answers a screenful in one call.
  const { data: lastMsg } = useQuery({
    queryKey: lastMsgStatusKey(conversation.id, conversation.last_message_at),
    enabled: Boolean(conversation.last_message_at),
    staleTime: 60_000,
    queryFn: () => loadLastMessageStatus(conversation.id),
  });
  const outgoingTicks = outgoingTickStatus(lastMsg);

  async function toggleArchive() {
    haptic.tap();
    swipeRef.current?.close();
    try {
      await setConversationArchived(conversation.id, !archived);
      showUndo(
        archived ? 'Conversation unarchived' : 'Conversation archived',
        () => setConversationArchived(conversation.id, archived)
      );
    } catch (e) {
      haptic.warn();
      showDialog({
        title: 'Could not update',
        message: e instanceof Error ? e.message : 'Please try again.',
      });
    }
  }

  return (
    <SwipeRow
      ref={swipeRef}
      actionWidth={SWIPE_ACTION_WIDTH + spacing.lg}
      action={
        <Pressable
          onPress={toggleArchive}
          accessibilityRole="button"
          accessibilityLabel={
            archived ? 'Unarchive conversation' : 'Archive conversation'
          }
          style={[
            styles.swipeAction,
            { backgroundColor: archived ? colors.primary : colors.warning },
          ]}
        >
          <Ionicons
            name={archived ? 'arrow-undo' : 'archive'}
            size={20}
            color={archived ? colors.onPrimary : colors.onWarning}
          />
          <Text
            style={[
              styles.swipeActionText,
              { color: archived ? colors.onPrimary : colors.onWarning },
            ]}
          >
            {archived ? 'Unarchive' : 'Archive'}
          </Text>
        </Pressable>
      }
    >
      {/* PressScale + router.push instead of Link asChild: gives iOS
          press feedback (scale) and avoids the Slot flat-style rule. */}
      <PressScale
        testID="conversation-row"
        onPress={() => router.push(`/(app)/conversation/${conversation.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Open conversation with ${name}`}
        contentStyle={StyleSheet.flatten([
          listCard,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ])}
      >
        <Avatar name={name} size={50} contact={conversation.contact} />
        <View style={styles.rowBody}>
          <View style={styles.rowTop}>
            <View style={styles.nameWrap}>
              <Text
                style={[
                  styles.name,
                  { color: colors.text, fontFamily: f.extrabold },
                ]}
              >
                {name}
              </Text>
              {conversation.contact?.name_tag ? (
                <View style={nameTagCap}>
                  <Tag label={conversation.contact.name_tag} />
                </View>
              ) : null}
            </View>
            <Text
              style={{
                fontSize: 12,
                fontFamily: unread ? fonts.bold : fonts.medium,
                color: unread ? colors.primary : colors.textFaint,
              }}
            >
              {chatListTime(conversation.last_message_at)}
            </Text>
          </View>
          <View style={styles.rowTop}>
            <View style={styles.previewWrap}>
              {outgoingTicks && searchMatch === undefined ? (
                <MessageTicks status={outgoingTicks} colors={colors} />
              ) : null}
              <Text
                style={{
                  flex: 1,
                  fontSize: 14,
                  color: unread ? colors.text : colors.textMuted,
                  fontFamily: unread ? fonts.bold : fonts.medium,
                }}
                numberOfLines={1}
              >
                {searchMatch ??
                  conversationPreview(conversation.last_message_text)}
              </Text>
            </View>
            <UnreadBadge count={conversation.unread_count} />
          </View>
          {reply || closeReasonLabel || activityCount != null ? (
            <View style={styles.pillRow}>
              {reply ? (
                <View
                  style={[
                    styles.pill,
                    {
                      backgroundColor: reply.windowExpired
                        ? colors.dangerSoft
                        : colors.warningSoft,
                    },
                  ]}
                >
                  <Ionicons
                    name="arrow-undo"
                    size={11}
                    color={reply.windowExpired ? colors.danger : colors.warning}
                  />
                  <Text
                    style={[
                      styles.pillText,
                      {
                        fontFamily: f.bold,
                        color: reply.windowExpired
                          ? colors.danger
                          : colors.warning,
                      },
                    ]}
                  >
                    {needsReplyLabel(reply)}
                  </Text>
                </View>
              ) : null}
              {closeReasonLabel ? (
                <View
                  style={[styles.pill, { backgroundColor: colors.surfaceWell }]}
                >
                  <Ionicons
                    name="checkmark-done"
                    size={11}
                    color={colors.textMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.pillText,
                      {
                        maxWidth: 180,
                        fontFamily: f.bold,
                        color: colors.textMuted,
                      },
                    ]}
                  >
                    {closeReasonLabel}
                  </Text>
                </View>
              ) : null}
              {activityCount != null ? (
                <View
                  style={[styles.pill, { backgroundColor: colors.primarySoft }]}
                >
                  <Ionicons name="flame" size={11} color={colors.primary} />
                  <Text
                    style={[
                      styles.pillText,
                      { fontFamily: f.bold, color: colors.primary },
                    ]}
                  >
                    {activityCount} in 24h
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </PressScale>
    </SwipeRow>
  );
}

const SWIPE_ACTION_WIDTH = 96;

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
  header: { paddingHorizontal: spacing.lg, gap: spacing.md },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTitle: {
    fontSize: 23,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.5,
  },
  creditsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
    // Keep clear of Expo Go's floating dev-menu bubble in the corner.
    marginRight: spacing.sm,
  },
  filtersRow: { height: 52, justifyContent: 'center' },
  filters: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  moreFilters: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  moreFiltersText: { fontSize: 13, fontFamily: fonts.semibold },
  rowBody: { flex: 1, gap: 4 },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  nameWrap: { ...nameRow, flex: 1 },
  name: {
    fontSize: 16.5,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.2,
    ...fullName,
  },
  previewWrap: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  pillRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  pillText: { fontSize: 11 },
  tick: { marginRight: 3 },
  swipeAction: {
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    width: SWIPE_ACTION_WIDTH,
    marginRight: spacing.lg,
    marginBottom: spacing.md - 2,
    borderRadius: radius.lg,
  },
  swipeActionText: { fontSize: 12, fontFamily: fonts.bold },
});
