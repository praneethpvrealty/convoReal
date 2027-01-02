import { Ionicons } from '@expo/vector-icons';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { showAppDialog } from '@/components/app-dialog';
import { TourTarget } from '@/components/copilot-tour';
import { EnterRow, PressScale } from '@/components/motion';
import { PropertyViewersSheet } from '@/components/property-viewers-sheet';
import { PulseSharedLinkCard } from '@/components/pulse-shared-link';
import {
  PulseShortlistSheet,
  type PulseShortlistVisitor,
} from '@/components/pulse-shortlist-sheet';
import {
  Avatar,
  EmptyState,
  FilterChip,
  SectionLabel,
  Tag,
  fullName,
  nameRow,
  nameTagCap,
} from '@/components/ui';
import { retryAnalyticsRequest } from '@/lib/analytics-request';
import { useAuthStore } from '@/lib/auth-store';
import { formatInr } from '@/lib/format';
import {
  fetchPulseFeed,
  fetchPulseSharedLinks,
  fetchPulseStats,
  fetchPulseViewedListings,
} from '@/lib/pulse';
import {
  GATE_FUNNEL_COLUMNS,
  GATE_SURFACES,
  GATE_SURFACE_LABELS,
  gateConversion,
} from '@shared/lib/pulse/enquiries';
import {
  ENQUIRY_KIND_ICONS,
  archiveOldPulseEnquiries,
  fetchPulseEnquiries,
  fetchGateFunnel,
  fetchPulseEnquiryCounts,
  setPulseEnquiryArchived,
} from '@/lib/pulse-enquiries';
import {
  PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS,
  PULSE_ENQUIRY_COUNT_DAYS,
  PULSE_ENQUIRY_FILTERS,
  PULSE_ENQUIRY_KINDS,
  PULSE_ENQUIRY_KIND_LABELS,
  filterPulseEnquiries,
  nextPulseEnquiryCursor,
  pulseEnquiryArchiveOldPrompt,
  pulseEnquiryArchivedText,
  pulseEnquiryEmptyText,
  pulseEnquiryIsHot,
  pulseEnquiryVisitor,
  type PulseEnquiryCursor,
  type PulseEnquiryFilter,
} from '@shared/lib/pulse/enquiries';
import {
  describePulseEnquiryGroup,
  groupPulseShortlists,
  pulseEnquiryGroupCode,
  pulseEnquiryGroupRows,
  pulseShortlistTarget,
  settlePulseArchive,
  type PulseEnquiryGroup,
} from '@shared/lib/pulse/shortlists';
import { usePulseListingsHidden } from '@/lib/pulse-listings-preference';
import {
  DEFAULT_PULSE_LISTING_PERIOD,
  DEFAULT_PULSE_LISTING_SORT,
  PULSE_LISTING_PERIODS,
  PULSE_LISTING_SORTS,
  pulseListingCounts,
  pulseListingsEmptyText,
  type PulseListingPeriod,
  type PulseListingSort,
  type PulseViewedListing,
} from '@shared/lib/pulse/viewed-listings';
import {
  nextPulseSharedLinkCursor,
  type PulseSharedLinkCursor,
  type PulseSharedLinkRow,
} from '@shared/lib/pulse/shared-links';
import {
  dedupeConsecutiveEvents,
  formatDwellTime,
  formatTimeAgo,
  activityPropertyRoute,
  contactScreenRoute,
  pulseActivityAction,
  pulseVisitorLabel,
  pulseVisitorLabelParts,
  groupEventsByVisitor,
  nextPulseFeedCursor,
  nextRenderedListingCount,
  PULSE_LISTINGS_RENDER_STEP,
  visitorContactRoute,
  type DedupedPulseEvent,
  type PulseFeedCursor,
  type VisitorActivityGroup,
} from '@/lib/pulse-feed';
import { radius, spacing, useTheme } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';

/**
 * Web parity: the Showcase Pulse page. Live visitor analytics for the
 * links shared over WhatsApp — opens, searches, property views, gallery
 * swipes, map taps and dwell times. Desktop lays the timeline and the top
 * listings side by side; on a phone they stack, with the timeline as
 * the virtualized list underneath.
 */

type FeedFilter = 'all' | 'property_views' | 'identified';
type PulseView = 'activity' | 'shares' | 'enquiries';

const PULSE_VIEWS: { key: PulseView; label: string }[] = [
  { key: 'enquiries', label: 'Enquiries & requests' },
  { key: 'activity', label: 'Visitor activity' },
  { key: 'shares', label: 'Shared links' },
];

const FEED_FILTERS: { key: FeedFilter; label: string }[] = [
  { key: 'all', label: 'All activity' },
  { key: 'property_views', label: 'Property views' },
  { key: 'identified', label: 'Identified' },
];

// Below this share of anonymous events (and this minimum feed size), the
// timeline nudges the agent toward per-contact tracked links instead.
const ANONYMOUS_NUDGE_THRESHOLD = 0.6;
const ANONYMOUS_NUDGE_MIN_EVENTS = 5;

export default function PulseScreen() {
  const { colors, fonts: f } = useTheme();
  const { width } = useWindowDimensions();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [view, setView] = useState<PulseView>('enquiries');
  const listRef = useRef<FlatList>(null);
  const [shortlistFor, setShortlistFor] =
    useState<PulseShortlistVisitor | null>(null);
  const canArchive = useAuthStore(
    (s) =>
      Boolean(s.profile) &&
      s.profile?.account_role !== 'viewer' &&
      !s.profile?.is_read_only
  );
  const queryClient = useQueryClient();
  const [enquiryFilter, setEnquiryFilter] = useState<PulseEnquiryFilter>('all');
  const [enquiriesArchived, setEnquiriesArchived] = useState(false);
  const [expandedVisitors, setExpandedVisitors] = useState<Set<string>>(
    new Set()
  );
  const [renderedListings, setRenderedListings] = useState(
    PULSE_LISTINGS_RENDER_STEP
  );
  const [listingSort, setListingSort] = useState<PulseListingSort>(
    DEFAULT_PULSE_LISTING_SORT
  );
  const [viewersFor, setViewersFor] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const stats = useQuery({
    queryKey: ['pulse-stats'],
    enabled: Boolean(accountId) && view === 'activity',
    queryFn: () => fetchPulseStats(accountId!),
    retry: retryAnalyticsRequest,
  });
  const [listingPeriod, setListingPeriod] = useState<PulseListingPeriod>(
    DEFAULT_PULSE_LISTING_PERIOD
  );
  const [listingsHidden, setListingsHidden] = usePulseListingsHidden();
  const listingsShown = listingsHidden === false;
  const top = useQuery({
    queryKey: ['pulse-viewed-listings', listingSort, listingPeriod],
    enabled: Boolean(accountId) && listingsShown && view === 'activity',
    queryFn: () =>
      fetchPulseViewedListings(accountId!, listingSort, listingPeriod),
    placeholderData: keepPreviousData,
    retry: retryAnalyticsRequest,
  });
  const feed = useInfiniteQuery({
    queryKey: ['pulse-feed-pages'],
    enabled: Boolean(accountId) && view === 'activity',
    queryFn: ({ pageParam }) => fetchPulseFeed(pageParam),
    initialPageParam: null as PulseFeedCursor | null,
    getNextPageParam: (last) => nextPulseFeedCursor(last) ?? undefined,
    retry: retryAnalyticsRequest,
  });
  const feedRows = useMemo(() => feed.data?.pages.flat() ?? [], [feed.data]);
  const gateFunnel = useQuery({
    queryKey: ['pulse-gate-funnel', accountId],
    enabled: Boolean(accountId) && view === 'enquiries',
    queryFn: () => fetchGateFunnel(accountId!),
  });
  const enquiryCounts = useQuery({
    queryKey: ['pulse-enquiry-counts'],
    enabled: Boolean(accountId) && view === 'enquiries',
    queryFn: () => fetchPulseEnquiryCounts(accountId!),
    retry: retryAnalyticsRequest,
  });
  const enquiryKind = enquiryFilter === 'all' ? null : enquiryFilter;
  const enquiries = useInfiniteQuery({
    queryKey: ['pulse-enquiries-pages', enquiryKind, enquiriesArchived],
    enabled: Boolean(accountId) && view === 'enquiries',
    queryFn: ({ pageParam }) =>
      fetchPulseEnquiries(
        accountId!,
        pageParam,
        enquiryKind,
        enquiriesArchived
      ),
    initialPageParam: null as PulseEnquiryCursor | null,
    getNextPageParam: (last) => nextPulseEnquiryCursor(last) ?? undefined,
    retry: retryAnalyticsRequest,
  });
  const refreshEnquiries = () =>
    queryClient.invalidateQueries({ queryKey: ['pulse-enquiries-pages'] });
  const archiveOne = useMutation({
    mutationFn: async ({
      group,
      archive,
    }: {
      group: PulseEnquiryGroup;
      archive: boolean;
    }) => {
      const rows = await pulseEnquiryGroupRows(group, (cursor) =>
        fetchPulseEnquiries(accountId!, cursor, 'shortlist', !archive)
      );
      await settlePulseArchive(
        rows.map((row) => setPulseEnquiryArchived(accountId!, row, archive))
      );
    },
    onSuccess: refreshEnquiries,
    onError: () => {
      void refreshEnquiries();
      showAppDialog({
        title: 'Could not update the enquiry',
        message: 'Check your connection and try again.',
      });
    },
  });
  const archiveOld = useMutation({
    mutationFn: () => archiveOldPulseEnquiries(accountId!, enquiryKind),
    onSuccess: async (count) => {
      await refreshEnquiries();
      showAppDialog({ title: pulseEnquiryArchivedText(count) });
    },
    onError: () => {
      void refreshEnquiries();
      showAppDialog({
        title: 'Could not archive old enquiries',
        message: 'Check your connection and try again.',
      });
    },
  });
  const archiving = archiveOne.isPending || archiveOld.isPending;
  const confirmArchiveOld = () =>
    showAppDialog({
      title: 'Archive old enquiries?',
      message: pulseEnquiryArchiveOldPrompt(enquiryFilter),
      actions: [
        {
          label: 'Archive',
          variant: 'primary',
          onPress: () => archiveOld.mutate(),
        },
        { label: 'Cancel', variant: 'muted', onPress: () => {} },
      ],
    });
  const enquiryRows = useMemo(
    () =>
      groupPulseShortlists(
        filterPulseEnquiries(enquiries.data?.pages.flat() ?? [], enquiryFilter)
      ),
    [enquiries.data, enquiryFilter]
  );

  const shares = useInfiniteQuery({
    queryKey: ['pulse-shared-links', accountId],
    enabled: Boolean(accountId) && view === 'shares',
    queryFn: ({ pageParam }) => fetchPulseSharedLinks(accountId!, pageParam),
    initialPageParam: null as PulseSharedLinkCursor | null,
    getNextPageParam: (last) => nextPulseSharedLinkCursor(last) ?? undefined,
    retry: retryAnalyticsRequest,
  });
  const shareRows = useMemo(
    () => shares.data?.pages.flat() ?? [],
    [shares.data]
  );

  const events = useMemo(() => {
    const rows = feedRows.filter((evt) => {
      if (filter === 'identified') return Boolean(evt.contact);
      if (filter === 'property_views')
        return evt.event_type === 'view_property';
      return true;
    });
    return groupEventsByVisitor(dedupeConsecutiveEvents(rows));
  }, [feedRows, filter]);

  const total = feedRows.length;
  const anonymous = feedRows.filter((evt) => !evt.contact).length;
  const showNudge =
    total >= ANONYMOUS_NUDGE_MIN_EVENTS &&
    anonymous / total >= ANONYMOUS_NUDGE_THRESHOLD;

  const pull = usePullRefresh(() =>
    view === 'enquiries'
      ? Promise.all([
          enquiryCounts.refetch(),
          gateFunnel.refetch(),
          enquiries.refetch(),
        ])
      : view === 'shares'
        ? shares.refetch()
        : Promise.all([
            stats.refetch(),
            listingsShown ? top.refetch() : null,
            feed.refetch(),
          ])
  );
  const statWidth = width < 500 ? '47%' : '30%';
  const anyLoading =
    Boolean(accountId) && (stats.isLoading || top.isLoading || feed.isLoading);
  const anyError = stats.isError || top.isError || feed.isError;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'Showcase Pulse' }} />

      <FlatList<VisitorActivityGroup | PulseEnquiryGroup | PulseSharedLinkRow>
        ref={listRef}
        data={
          view === 'enquiries'
            ? enquiryRows
            : view === 'shares'
              ? shareRows
              : events
        }
        keyExtractor={(item) => ('rows' in item ? item.key : item.id)}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
            <TourTarget id="pulse-feed">
              <View style={styles.filters} accessibilityRole="tablist">
                {PULSE_VIEWS.map((opt) => (
                  <FilterChip
                    key={opt.key}
                    label={opt.label}
                    active={view === opt.key}
                    onPress={() => setView(opt.key)}
                  />
                ))}
              </View>
            </TourTarget>

            {view === 'enquiries' ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  accessibilityLabel="Filter enquiries"
                  style={styles.filterStrip}
                  contentContainerStyle={styles.filterStripContent}
                >
                  {PULSE_ENQUIRY_FILTERS.map((opt) => (
                    <FilterChip
                      key={opt.key}
                      label={opt.label}
                      active={enquiryFilter === opt.key}
                      onPress={() => setEnquiryFilter(opt.key)}
                    />
                  ))}
                </ScrollView>
                <View style={styles.filters}>
                  <FilterChip
                    label="Active"
                    active={!enquiriesArchived}
                    onPress={() => setEnquiriesArchived(false)}
                  />
                  <FilterChip
                    label="Archived"
                    active={enquiriesArchived}
                    onPress={() => setEnquiriesArchived(true)}
                  />
                </View>
                {canArchive && !enquiriesArchived ? (
                  <Pressable
                    onPress={confirmArchiveOld}
                    disabled={archiving}
                    accessibilityRole="button"
                    hitSlop={8}
                    style={styles.archiveOld}
                  >
                    <Ionicons
                      name="archive-outline"
                      size={15}
                      color={colors.primary}
                    />
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontFamily: f.bold,
                        color: colors.primary,
                      }}
                    >
                      Archive older than {PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS} days
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : view === 'shares' ? (
              <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                Who you shared a list with, whether they opened it, and how long
                they looked at each listing. A link made for a person counts as
                opened when their own phone or computer opens it.
              </Text>
            ) : (
              <>
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 19,
                    color: colors.textMuted,
                  }}
                >
                  Live visitor analytics for the showcase links you share over
                  WhatsApp — opens, searches, image swipes, map taps and dwell
                  times.
                </Text>
                <View style={styles.grid}>
                  <StatCard
                    icon="link-outline"
                    label="Link opens"
                    value={stats.data ? String(stats.data.totalViews) : '…'}
                    width={statWidth}
                  />
                  <StatCard
                    icon="phone-portrait-outline"
                    label="Unique sessions"
                    value={stats.data ? String(stats.data.uniqueSessions) : '…'}
                    width={statWidth}
                  />
                  <StatCard
                    icon="time-outline"
                    label="Avg dwell"
                    value={stats.data ? `${stats.data.avgDwellTimeSec}s` : '…'}
                    width={statWidth}
                  />
                </View>
                {anyLoading ? (
                  <InlineStatus text="Loading engagement data…" loading />
                ) : anyError ? (
                  <InlineStatus text="Some engagement data could not be loaded. Pull to retry." />
                ) : null}

                <View style={styles.sectionHead}>
                  <SectionLabel
                    text={
                      listingsShown && top.data && top.data.length > 0
                        ? `Viewed listings (${top.data.length})`
                        : 'Viewed listings'
                    }
                  />
                  {listingsHidden === null ? null : (
                    <Pressable
                      onPress={() => setListingsHidden(!listingsHidden)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={
                        listingsHidden
                          ? 'Show viewed listings'
                          : 'Hide viewed listings'
                      }
                      accessibilityState={{ expanded: !listingsHidden }}
                      style={styles.sectionToggle}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontFamily: f.bold,
                          color: colors.primary,
                        }}
                      >
                        {listingsHidden ? 'Show' : 'Hide'}
                      </Text>
                      <Ionicons
                        name={listingsHidden ? 'chevron-down' : 'chevron-up'}
                        size={14}
                        color={colors.primary}
                      />
                    </Pressable>
                  )}
                </View>
                {listingsShown ? (
                  <>
                    <View style={styles.filters}>
                      {PULSE_LISTING_PERIODS.map((option) => (
                        <FilterChip
                          key={option.key}
                          label={option.label}
                          active={listingPeriod === option.key}
                          onPress={() => {
                            setListingPeriod(option.key);
                            setRenderedListings(PULSE_LISTINGS_RENDER_STEP);
                          }}
                        />
                      ))}
                    </View>
                    <View style={styles.filters}>
                      {PULSE_LISTING_SORTS.map((option) => (
                        <FilterChip
                          key={option.key}
                          label={option.label}
                          active={listingSort === option.key}
                          onPress={() => {
                            setListingSort(option.key);
                            setRenderedListings(PULSE_LISTINGS_RENDER_STEP);
                          }}
                        />
                      ))}
                    </View>
                    {top.isLoading ? (
                      <InlineStatus text="Loading viewed listings…" loading />
                    ) : top.isError ? (
                      <InlineStatus text="Viewed listings unavailable. Pull to retry." />
                    ) : !top.data || top.data.length === 0 ? (
                      <Text
                        style={[
                          styles.quiet,
                          {
                            color: colors.textFaint,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        {pulseListingsEmptyText(listingPeriod)}
                      </Text>
                    ) : (
                      <ScrollView
                        nestedScrollEnabled
                        key={`${listingSort}:${listingPeriod}`}
                        style={[
                          styles.listingScroller,
                          top.isPlaceholderData && { opacity: 0.6 },
                        ]}
                        contentContainerStyle={{ gap: spacing.sm }}
                        accessibilityLabel="Viewed listings"
                        scrollEventThrottle={100}
                        onScroll={({ nativeEvent }) => {
                          const total = top.data.length;
                          setRenderedListings((rendered) =>
                            nextRenderedListingCount(rendered, total, {
                              offsetY: nativeEvent.contentOffset.y,
                              viewportHeight:
                                nativeEvent.layoutMeasurement.height,
                              contentHeight: nativeEvent.contentSize.height,
                            })
                          );
                        }}
                      >
                        {top.data.slice(0, renderedListings).map((p) => (
                          <TopListingCard
                            key={p.propertyId}
                            listing={p}
                            sort={listingSort}
                            onPress={() =>
                              setViewersFor({
                                id: p.propertyId,
                                title: p.title,
                              })
                            }
                            onOpenProperty={() =>
                              router.push(`/(app)/property/${p.propertyId}`)
                            }
                          />
                        ))}
                      </ScrollView>
                    )}
                  </>
                ) : null}

                <SectionLabel
                  text="Visitor activity"
                  style={{ marginTop: spacing.sm }}
                />
                <View style={styles.filters}>
                  {FEED_FILTERS.map((opt) => (
                    <FilterChip
                      key={opt.key}
                      label={opt.label}
                      active={filter === opt.key}
                      onPress={() => setFilter(opt.key)}
                    />
                  ))}
                </View>

                {showNudge ? (
                  <Pressable
                    onPress={() => router.push('/(app)/(tabs)/properties')}
                    accessibilityRole="button"
                    accessibilityLabel="Share tracked links from Properties"
                    style={[
                      styles.nudge,
                      {
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    <Ionicons
                      name="person-add-outline"
                      size={17}
                      color={colors.primary}
                    />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 12.5,
                        lineHeight: 18,
                        color: colors.text,
                      }}
                    >
                      Most of this activity is anonymous. Share a property with{' '}
                      <Text style={{ fontFamily: f.bold }}>
                        Send personally (tracked)
                      </Text>{' '}
                      to see visitors by name here.
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.primary}
                    />
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          view === 'enquiries' ? (
            enquiries.isLoading ? (
              <InlineStatus text="Loading enquiries…" loading />
            ) : enquiries.isError ? (
              <InlineStatus text="Enquiries unavailable. Pull to retry." />
            ) : (
              <EmptyState
                icon="mail-open-outline"
                title={pulseEnquiryEmptyText(enquiryFilter, enquiriesArchived)}
                subtitle={
                  !enquiriesArchived && enquiryFilter === 'all'
                    ? 'Enquiries, exact-location and document requests, ratings, shortlists and WhatsApp taps from your showcase land here.'
                    : undefined
                }
              />
            )
          ) : view === 'shares' ? (
            shares.isLoading ? (
              <InlineStatus text="Loading shared links…" loading />
            ) : shares.isError ? (
              <InlineStatus text="Shared links unavailable. Pull to retry." />
            ) : (
              <EmptyState
                icon="share-social-outline"
                title="Nothing shared yet"
                subtitle="Ask Helper Live for a list and tap Share."
              />
            )
          ) : feed.isLoading ? (
            <InlineStatus text="Loading visitor activity…" loading />
          ) : feed.isError ? (
            <InlineStatus text="Visitor activity unavailable. Pull to retry." />
          ) : (
            <EmptyState
              icon="pulse-outline"
              title={
                total === 0
                  ? 'No engagement yet'
                  : 'No events match this filter'
              }
              subtitle={
                total === 0
                  ? 'Share a showcase link over WhatsApp and every open, swipe and map tap lands here.'
                  : undefined
              }
            />
          )
        }
        ListFooterComponent={
          view === 'enquiries' ? (
            <View style={{ gap: spacing.md }}>
              {enquiries.hasNextPage ? (
                <Pressable
                  onPress={() => enquiries.fetchNextPage()}
                  disabled={enquiries.isFetchingNextPage}
                  accessibilityRole="button"
                  accessibilityLabel="Load older enquiries"
                  style={[styles.loadOlder, { borderColor: colors.border }]}
                >
                  {enquiries.isFetchingNextPage ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Text
                      style={{
                        fontSize: 13.5,
                        fontFamily: f.bold,
                        color: colors.primary,
                      }}
                    >
                      Load older enquiries
                    </Text>
                  )}
                </Pressable>
              ) : null}
              <SectionLabel
                text={`Last ${PULSE_ENQUIRY_COUNT_DAYS} days`}
                style={{ marginTop: spacing.lg }}
              />
              <View style={styles.grid}>
                {PULSE_ENQUIRY_KINDS.map((kind) => (
                  <Pressable
                    key={kind}
                    onPress={() => {
                      setEnquiryFilter(enquiryFilter === kind ? 'all' : kind);
                      listRef.current?.scrollToOffset({
                        offset: 0,
                        animated: true,
                      });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={PULSE_ENQUIRY_KIND_LABELS[kind]}
                    accessibilityState={{ selected: enquiryFilter === kind }}
                    style={[
                      styles.countTile,
                      {
                        width: statWidth,
                        borderColor:
                          enquiryFilter === kind
                            ? colors.primary
                            : colors.border,
                        backgroundColor: colors.surface,
                      },
                    ]}
                  >
                    <Ionicons
                      name={ENQUIRY_KIND_ICONS[kind]}
                      size={15}
                      color={colors.primary}
                    />
                    <Text
                      style={{
                        fontSize: 18,
                        fontFamily: f.extrabold,
                        color: colors.text,
                      }}
                    >
                      {enquiryCounts.data
                        ? String(enquiryCounts.data[kind])
                        : '…'}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.textMuted }}>
                      {PULSE_ENQUIRY_KIND_LABELS[kind]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                Archived ones included. Tap a count to filter the list. Form and
                portal enquiries reach the Inbox and Today as well; everything
                else is only here.
              </Text>
              <SectionLabel
                text="Popup funnel"
                style={{ marginTop: spacing.sm }}
              />
              {GATE_SURFACES.map((surface) => (
                <View key={surface} style={{ gap: 4 }}>
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '700',
                      color: colors.text,
                    }}
                  >
                    {GATE_SURFACE_LABELS[surface]}
                    {gateFunnel.data
                      ? ` · ${gateConversion(gateFunnel.data[surface])} submitted`
                      : ''}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>
                    {GATE_FUNNEL_COLUMNS.map(
                      (column) =>
                        `${column.label} ${gateFunnel.data ? gateFunnel.data[surface][column.key] : '…'}`
                    ).join(' · ')}
                  </Text>
                </View>
              ))}
            </View>
          ) : view === 'shares' ? (
            shares.hasNextPage ? (
              <Pressable
                onPress={() => shares.fetchNextPage()}
                disabled={shares.isFetchingNextPage}
                accessibilityRole="button"
                accessibilityLabel="Load older shares"
                style={[styles.loadOlder, { borderColor: colors.border }]}
              >
                {shares.isFetchingNextPage ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontFamily: f.bold,
                      color: colors.primary,
                    }}
                  >
                    Load older shares
                  </Text>
                )}
              </Pressable>
            ) : undefined
          ) : feed.hasNextPage ? (
            <Pressable
              onPress={() => feed.fetchNextPage()}
              disabled={feed.isFetchingNextPage}
              accessibilityRole="button"
              accessibilityLabel="Load older activity"
              style={[styles.loadOlder, { borderColor: colors.border }]}
            >
              {feed.isFetchingNextPage ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.bold,
                    color: colors.primary,
                  }}
                >
                  Load older activity
                </Text>
              )}
            </Pressable>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <EnterRow index={index}>
            {'rows' in item ? (
              <EnquiryRow
                group={item}
                onOpenShortlist={setShortlistFor}
                archived={enquiriesArchived}
                disabled={archiving}
                onToggleArchive={
                  canArchive
                    ? () =>
                        archiveOne.mutate({
                          group: item,
                          archive: !enquiriesArchived,
                        })
                    : undefined
                }
              />
            ) : 'opened_by_recipient' in item ? (
              <PulseSharedLinkCard row={item} />
            ) : (
              <VisitorActivityCard
                visitor={item}
                expanded={expandedVisitors.has(item.id)}
                onToggle={() =>
                  setExpandedVisitors((current) => {
                    const next = new Set(current);
                    if (next.has(item.id)) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  })
                }
              />
            )}
          </EnterRow>
        )}
      />

      <PropertyViewersSheet
        propertyId={viewersFor?.id ?? null}
        propertyTitle={viewersFor?.title ?? ''}
        onClose={() => setViewersFor(null)}
      />
      <PulseShortlistSheet
        visitor={shortlistFor}
        onClose={() => setShortlistFor(null)}
      />
    </View>
  );
}

function StatCard({
  icon,
  label,
  value,
  width,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
  width: `${number}%`;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View
      style={[
        styles.stat,
        { width },
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text
        style={{ fontSize: 21, fontFamily: f.extrabold, color: colors.text }}
      >
        {value}
      </Text>
      <Text style={{ fontSize: 12, color: colors.textMuted }}>{label}</Text>
    </View>
  );
}

function InlineStatus({
  text,
  loading = false,
}: {
  text: string;
  loading?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.status, { borderColor: colors.border }]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : null}
      <Text style={{ flex: 1, fontSize: 12, color: colors.textMuted }}>
        {text}
      </Text>
    </View>
  );
}

function TopListingCard({
  listing,
  sort,
  onPress,
  onOpenProperty,
}: {
  listing: PulseViewedListing;
  sort: PulseListingSort;
  onPress: () => void;
  onOpenProperty: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`See viewers of ${listing.title}`}
      accessibilityActions={[{ name: 'openProperty', label: 'Open property' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'openProperty') onOpenProperty();
      }}
      contentStyle={[
        styles.listing,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <View style={styles.listingHead}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{ fontSize: 14.5, fontFamily: f.bold, color: colors.text }}
            numberOfLines={1}
          >
            {listing.title}
          </Text>
          <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
            {listing.propertyCode ?? 'No code'}
          </Text>
        </View>
        <Text
          style={{ fontSize: 14, fontFamily: f.semibold, color: colors.text }}
        >
          {formatInr(listing.price)}
        </Text>
      </View>
      <View style={[styles.listingFoot, { borderTopColor: colors.border }]}>
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          {pulseListingCounts(listing, sort)
            .map((count) => count.text)
            .join(' · ')}
        </Text>
        <Text
          style={{ fontSize: 12, fontFamily: f.bold, color: colors.primary }}
        >
          See viewers
        </Text>
      </View>
      <View style={styles.listingLast}>
        <Text style={{ fontSize: 11, color: colors.textFaint }}>
          Last viewed {formatTimeAgo(listing.lastViewedAt)}
        </Text>
        <Pressable
          onPress={onOpenProperty}
          hitSlop={10}
          accessibilityRole="link"
          accessibilityLabel={`Open ${listing.title}`}
        >
          <Text
            style={{ fontSize: 12, fontFamily: f.bold, color: colors.primary }}
          >
            Open property
          </Text>
        </Pressable>
      </View>
    </PressScale>
  );
}

function VisitorActivityCard({
  visitor,
  expanded,
  onToggle,
}: {
  visitor: VisitorActivityGroup;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const event = visitor.latestEvent;
  const who = pulseVisitorLabel(event, formatTimeAgo);
  const whoParts = pulseVisitorLabelParts(event, formatTimeAgo);
  const hasEarlierActivity = visitor.events.length > 1;
  const contactRoute = visitorContactRoute(event);

  return (
    <View
      style={[
        styles.event,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <View style={styles.visitorSummary}>
        <Pressable
          onPress={contactRoute ? () => router.push(contactRoute) : undefined}
          disabled={!contactRoute}
          accessible={false}
        >
          <Avatar name={who} size={38} contact={event.contact} />
        </Pressable>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.eventHead}>
            <View
              style={[styles.visitorName, event.contact && { columnGap: 6 }]}
            >
              {whoParts.before ? (
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.semibold,
                    color: colors.text,
                    flexShrink: 1,
                    marginRight: 4,
                  }}
                >
                  {whoParts.before.trimEnd()}
                </Text>
              ) : null}
              {whoParts.contact ? (
                <ContactCapsule
                  contactId={whoParts.contact.id}
                  label={whoParts.contact.label}
                />
              ) : null}
              {whoParts.after ? (
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.semibold,
                    color: colors.text,
                    flexShrink: 1,
                  }}
                >
                  {whoParts.after}
                </Text>
              ) : null}
              {event.contact?.name_tag ? (
                <View style={nameTagCap}>
                  <Tag label={event.contact.name_tag} />
                </View>
              ) : null}
            </View>
            <View
              style={[
                styles.activityCount,
                { backgroundColor: colors.primarySoft },
              ]}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontFamily: f.bold,
                  color: colors.primary,
                }}
              >
                {visitor.activityCount} activit
                {visitor.activityCount === 1 ? 'y' : 'ies'}
              </Text>
            </View>
          </View>
          <ActivityLine event={event} />
          <Text style={{ fontSize: 11, color: colors.textFaint }}>
            Last seen {formatTimeAgo(event.created_at)}
            {event.repeatCount > 1 ? ` · ×${event.repeatCount}` : ''}
          </Text>
          {hasEarlierActivity ? (
            <Pressable
              onPress={onToggle}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={`${expanded ? 'Hide' : 'View'} all ${visitor.activityCount} activities for ${who}`}
              style={styles.expandButton}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontFamily: f.bold,
                  color: colors.primary,
                }}
              >
                {expanded
                  ? 'Hide earlier activity'
                  : `View all ${visitor.activityCount} activities`}
              </Text>
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={colors.primary}
              />
            </Pressable>
          ) : null}
        </View>
      </View>
      {expanded && hasEarlierActivity ? (
        <View
          style={[styles.earlierActivity, { borderTopColor: colors.border }]}
        >
          {visitor.events.slice(1).map((earlierEvent) => (
            <View key={earlierEvent.id} style={styles.earlierRow}>
              <ActivityLine event={earlierEvent} />
              <Text style={{ fontSize: 10.5, color: colors.textFaint }}>
                {formatTimeAgo(earlierEvent.created_at)} ·{' '}
                {earlierEvent.session_key.slice(0, 8)}
                {earlierEvent.repeatCount > 1
                  ? ` · ×${earlierEvent.repeatCount}`
                  : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ContactCapsule({
  contactId,
  label,
}: {
  contactId: string;
  label: string;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={() => router.push(contactScreenRoute(contactId))}
      accessibilityRole="link"
      accessibilityLabel={`Open ${label}`}
      hitSlop={6}
      style={({ pressed }) => [
        styles.contactCapsule,
        {
          backgroundColor: colors.primarySoft,
          borderColor: colors.primary,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <Ionicons name="person" size={11} color={colors.primary} />
      <Text
        style={{
          flexShrink: 1,
          fontSize: 13,
          fontFamily: f.bold,
          color: colors.primary,
        }}
      >
        {label}
      </Text>
      <Ionicons name="chevron-forward" size={11} color={colors.primary} />
    </Pressable>
  );
}

function EnquiryRow({
  group,
  onOpenShortlist,
  archived,
  disabled,
  onToggleArchive,
}: {
  group: PulseEnquiryGroup;
  onOpenShortlist: (visitor: PulseShortlistVisitor) => void;
  archived: boolean;
  disabled: boolean;
  onToggleArchive?: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const { row } = group;
  const visitor = pulseEnquiryVisitor(row);
  const shortlist = pulseShortlistTarget(row);
  const code = pulseEnquiryGroupCode(group);
  const hot = !archived && pulseEnquiryIsHot(row);
  const body = (
    <View
      style={[
        styles.enquiryRow,
        { borderColor: colors.border, backgroundColor: colors.surface },
      ]}
    >
      <Ionicons
        name={ENQUIRY_KIND_ICONS[row.kind]}
        size={16}
        color={colors.primary}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={nameRow}>
          <Text
            style={{
              ...fullName,
              fontSize: 13.5,
              fontFamily: f.bold,
              color: colors.text,
            }}
          >
            {visitor.label}
          </Text>
          {hot ? <Tag label="Follow up" color={colors.warning} /> : null}
        </View>
        <Text
          style={{ fontSize: 12.5, lineHeight: 17, color: colors.textMuted }}
        >
          {describePulseEnquiryGroup(group)}
          {code ? ` · ${code}` : ''}
        </Text>
        <Text style={{ fontSize: 11, color: colors.textFaint }}>
          {formatTimeAgo(row.occurred_at)}
        </Text>
        {shortlist ? (
          <View style={styles.shortlistLink}>
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              See shortlist
            </Text>
            <Ionicons name="chevron-forward" size={14} color={colors.primary} />
          </View>
        ) : null}
      </View>
      {onToggleArchive ? (
        <Pressable
          onPress={onToggleArchive}
          disabled={disabled}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={`${archived ? 'Restore' : 'Archive'} enquiry from ${visitor.label}`}
          style={{ opacity: disabled ? 0.5 : 1 }}
        >
          <Ionicons
            name={archived ? 'arrow-undo-outline' : 'archive-outline'}
            size={18}
            color={colors.textMuted}
          />
        </Pressable>
      ) : null}
    </View>
  );
  if (shortlist)
    return (
      <PressScale
        onPress={() => onOpenShortlist({ ...shortlist, label: visitor.label })}
        accessibilityRole="button"
        accessibilityLabel={`See shortlist of ${visitor.label}`}
      >
        {body}
      </PressScale>
    );
  if (!row.contact_id) return body;
  return (
    <PressScale
      onPress={() => router.push(`/(app)/contact/${row.contact_id}`)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${visitor.label}`}
    >
      {body}
    </PressScale>
  );
}

function ActivityLine({ event }: { event: DedupedPulseEvent }) {
  const { colors, fonts: f } = useTheme();
  const propertyRoute = activityPropertyRoute(event);
  const what =
    propertyRoute && event.property ? (
      <Text
        onPress={() => router.push(propertyRoute)}
        accessibilityRole="link"
        accessibilityLabel={`Open ${event.property.title}`}
        style={{
          fontFamily: f.bold,
          color: colors.primary,
          textDecorationLine: 'underline',
        }}
      >
        {event.property.title}
      </Text>
    ) : (
      (event.property?.title ?? 'a property')
    );
  const searchQuery =
    event.event_type === 'search' && typeof event.metadata.query === 'string'
      ? event.metadata.query
      : '';
  const dwell =
    event.event_type === 'view_property'
      ? formatDwellTime(event.metadata.duration_ms)
      : '';
  const { icon, tint } = describe(event.event_type, colors);
  const action = pulseActivityAction(event.event_type);
  const shortlistRemoval =
    event.event_type === 'shortlist' && event.metadata.action === 'remove';

  return (
    <View style={styles.eventLine}>
      <Ionicons name={icon} size={13} color={tint} />
      <Text
        style={{
          flex: 1,
          fontSize: 12.5,
          lineHeight: 17,
          color: colors.textMuted,
        }}
      >
        {shortlistRemoval ? <>Removed {what} from their shortlist</> : action}
        {event.event_type === 'open' || shortlistRemoval ? (
          ''
        ) : event.event_type === 'search' ? (
          searchQuery ? (
            ` “${searchQuery}”`
          ) : (
            ''
          )
        ) : (
          <> {what}</>
        )}
        {dwell ? ` · ${dwell}` : ''}
      </Text>
    </View>
  );
}

function describe(
  type: DedupedPulseEvent['event_type'],
  colors: ReturnType<typeof useTheme>['colors']
): {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  tint: string;
} {
  switch (type) {
    case 'open':
      return {
        icon: 'open-outline',
        tint: colors.primary,
      };
    case 'view_property':
      return { icon: 'eye-outline', tint: colors.success };
    case 'gallery':
      return {
        icon: 'images-outline',
        tint: colors.mintText,
      };
    case 'map_click':
      return {
        icon: 'location-outline',
        tint: colors.warning,
      };
    case 'search':
      return {
        icon: 'search-outline',
        tint: colors.primary,
      };
    case 'shortlist':
      return {
        icon: 'bookmark-outline',
        tint: colors.success,
      };
    case 'whatsapp_click':
      return {
        icon: 'logo-whatsapp',
        tint: colors.success,
      };
    default:
      return {
        icon: 'hand-left-outline',
        tint: colors.textMuted,
      };
  }
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  loadOlder: {
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
  },
  stat: {
    borderWidth: 1,
    gap: 4,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  quiet: {
    fontSize: 12.5,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    textAlign: 'center',
  },
  listingScroller: { maxHeight: 440, flexGrow: 0 },
  listing: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  listingHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  listingFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
  },
  listingLast: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filterStrip: { marginHorizontal: -spacing.lg, flexGrow: 0 },
  filterStripContent: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  shortlistLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingTop: 2,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sectionToggle: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  countTile: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 4,
  },
  archiveOld: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 4,
  },
  enquiryRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  nudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  event: {
    borderWidth: 1,
    borderRadius: radius.lg,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  visitorName: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    rowGap: 4,
  },
  contactCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: '100%',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  visitorSummary: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
  },
  eventHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  eventLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  activityCount: {
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  expandButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingTop: 2,
  },
  earlierActivity: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    paddingLeft: 66,
    gap: spacing.md,
  },
  earlierRow: { gap: 3 },
});
