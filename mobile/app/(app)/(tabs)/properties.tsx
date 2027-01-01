import { Ionicons } from '@expo/vector-icons';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import {
  Link,
  router,
  useFocusEffect,
  useLocalSearchParams,
} from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TAB_BAR_CLEARANCE } from '@/app/(app)/(tabs)/_layout';
import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { LoadErrorState } from '@/components/load-error';
import { GateRequestsSheet } from '@/components/gate-requests-sheet';
import { EnterRow, PressScale } from '@/components/motion';
import { PortalDriftPanel } from '@/components/portal-drift-panel';
import { listingCardStatus } from '@shared/lib/inventory/card-badges';
import { PropertyApprovals } from '@/components/property-approvals';
import { PropertyImportsSheet } from '@/components/property-imports-sheet';
import { useAuthStore } from '@/lib/auth-store';
import { supabase } from '@/lib/supabase';
import { PropertyFiltersSheet } from '@/components/property-filters-sheet';
import { ShowcaseShareSheet } from '@/components/showcase-share-sheet';
import {
  EmptyState,
  FilterChip,
  PropertyCardSkeleton,
  SearchBar,
} from '@/components/ui';
import { gateSummary, type GateStatsMap } from '@/lib/gate-stats';
import { importCountLabel, type ImportCountMap } from '@/lib/import-counts';
import { emptyPhotoLabel, internalPhotoSources } from '@/lib/photo-sources';
import { usePhotoSources } from '@/lib/use-photo-source';
import {
  apiFetch,
  placeDetails,
  placesAutocomplete,
  sessionToken,
  type PlaceSuggestion,
} from '@/lib/api';
import { listingPrice } from '@/lib/listing-price';
import { isLandType } from '@/lib/property-options';
import { useDebounced } from '@/lib/use-debounced';
import { BulkTagBar } from '@/components/bulk-tag-bar';
import { haptic } from '@/lib/haptics';
import {
  activePropertyFilterCount,
  applyPropertyFilterParams,
  EMPTY_PROPERTY_FILTERS,
  propertyFiltersKey,
  statusParam,
  sumAttentionListings,
  type PropertyFilters,
} from '@/lib/property-filters';
import { isStructuredQuery } from '@/lib/search-intent';
import {
  nearFromLocality,
  usePropertySearch,
  type ListingFilter,
  type NearAnchor,
} from '@/lib/property-search-store';
import {
  mapPin,
  onGradient,
  radius,
  spacing,
  useBrandGradient,
  useTheme,
  fonts,
} from '@/lib/theme';
import type { PropertiesResponse, Property } from '@/lib/types';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { appendLocationFilters } from '@/lib/property-location-query';
import {
  cardListRequest,
  listRequest,
  nearSearchCacheOptions,
  syncImportedListings,
} from '@/lib/property-card-request';
import { queryClient } from '@/lib/query';

const LISTING_FILTERS: ListingFilter[] = [
  'All',
  'Sale',
  'Rent',
  'JV/JD',
  'Built to Suit',
];
const RADIUS_OPTIONS = [2, 5, 10, 25];
const PAGE_SIZE = 20;
const EMPTY_PROPERTIES: Property[] = [];

/**
 * List served by the web's GET /api/properties. With a near anchor we
 * send the same tiered geo params the web inventory uses (near_lat /
 * near_lng / radius_km, optional near_place_id / near_label) — rows
 * come back with distance_km + location_tier injected.
 */
export function buildPropertyParams(
  page: number,
  search: string,
  listing: ListingFilter,
  near: NearAnchor | null,
  includeUnavailable: boolean,
  filters: PropertyFilters = EMPTY_PROPERTY_FILTERS,
  locations: readonly string[] = []
): URLSearchParams {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(PAGE_SIZE),
  });
  // The route rejects status + exclude_archived together, so exactly one
  // of them is sent — Archived stays out either way.
  const [statusName, statusValue] = statusParam(filters, includeUnavailable);
  params.set(statusName, statusValue);
  if (search) params.set('search', search);
  if (listing !== 'All') params.set('listing_type', listing);
  if (near) {
    params.set('near_lat', String(near.latitude));
    params.set('near_lng', String(near.longitude));
    params.set('radius_km', String(near.radiusKm));
    if (near.place_id) {
      params.set('near_place_id', near.place_id);
      params.set('near_label', near.label);
    }
  }
  return appendLocationFilters(
    applyPropertyFilterParams(params, filters, Boolean(near)),
    locations
  );
}

export async function fetchPropertyPage(
  page: number,
  search: string,
  listing: ListingFilter,
  near: NearAnchor | null,
  includeUnavailable: boolean,
  filters: PropertyFilters = EMPTY_PROPERTY_FILTERS,
  locations: readonly string[] = []
): Promise<PropertiesResponse> {
  const { path, init } = listRequest(
    buildPropertyParams(
      page,
      search,
      listing,
      near,
      includeUnavailable,
      filters,
      locations
    )
  );
  return apiFetch<PropertiesResponse>(path, init);
}

export async function fetchPropertyCardPage(
  page: number,
  search: string,
  listing: ListingFilter,
  near: NearAnchor | null,
  includeUnavailable: boolean,
  filters: PropertyFilters = EMPTY_PROPERTY_FILTERS,
  locations: readonly string[] = []
): Promise<PropertiesResponse> {
  const { path, init } = cardListRequest(
    buildPropertyParams(
      page,
      search,
      listing,
      near,
      includeUnavailable,
      filters,
      locations
    )
  );
  return apiFetch<PropertiesResponse>(path, init);
}

export default function PropertiesScreen() {
  const { colors, fonts: f } = useTheme();
  const { width } = useWindowDimensions();
  const columnCount = width >= 960 ? 3 : width >= 640 ? 2 : 1;
  const compactCardWidth =
    columnCount > 1
      ? (width - spacing.lg * (columnCount + 1)) / columnCount
      : undefined;
  // Confidential-gate rollup for the account: one call for the whole
  // list, same endpoint the web inventory uses.
  const { data: gateStats } = useQuery({
    queryKey: ['properties', 'gate-stats'],
    queryFn: () =>
      apiFetch<{ data: GateStatsMap }>('/api/properties/gate-stats'),
    select: (r) => r.data ?? {},
    staleTime: 60_000,
  });
  const { data: importCounts } = useQuery({
    queryKey: ['properties', 'import-counts'],
    queryFn: () =>
      apiFetch<{ data: ImportCountMap }>('/api/properties/import-counts'),
    select: (r) => r.data ?? {},
    staleTime: 60_000,
  });
  const accountId = useAuthStore((state) => state.profile?.account_id);
  const accountRole = useAuthStore((state) => state.profile?.account_role);
  // Listings another brokerage shared with this agent are copied in
  // beside the list, not ahead of it; the list reloads only when the
  // sync brought something new. It runs each time the tab comes into
  // focus and on pull-to-refresh, since the list request no longer
  // does it.
  const syncSharedListings = useCallback(async () => {
    if (!accountId || !accountRole || accountRole === 'viewer') return;
    try {
      const body = await apiFetch<unknown>('/api/agents/inventory-sync', {
        method: 'POST',
      });
      if (!syncImportedListings(body)) return;
      await queryClient.cancelQueries({ queryKey: ['properties'] });
      await queryClient.invalidateQueries({ queryKey: ['properties'] });
    } catch {}
  }, [accountId, accountRole]);
  useFocusEffect(
    useCallback(() => {
      void syncSharedListings();
    }, [syncSharedListings])
  );
  const { data: attentionCount } = useQuery({
    queryKey: ['properties', 'attention-count', accountId],
    enabled: Boolean(accountId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('inventory_attention_counts', {
        p_account_id: accountId,
      });
      if (error) throw error;
      return sumAttentionListings(data);
    },
    staleTime: 60_000,
  });
  const insets = useSafeAreaInsets();
  const {
    search,
    listing,
    near,
    locations,
    includeUnavailable,
    filters,
    setSearch,
    openSearch,
    setListing,
    setNear,
    setRadius,
    setIncludeUnavailable,
    setFilters,
  } = usePropertySearch();
  const { search: searchParam, list: listParam } = useLocalSearchParams<{
    search?: string;
    list?: string;
  }>();
  useEffect(() => {
    if (!searchParam?.trim() && listParam !== 'all') return;
    openSearch(searchParam ?? '');
    router.setParams({ search: undefined, list: undefined });
  }, [searchParam, listParam, openSearch]);
  const [locating, setLocating] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Bulk tagging. Long-press a card to start; a tag applies to the whole
  // selection in one call, which is what a project-wide label actually
  // is (src/app/api/properties/bulk-tags).
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selecting = selectedIds.length > 0;

  function toggleSelected(id: string) {
    haptic.tap();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }
  const [sharePicker, setSharePicker] = useState(false);
  const [importsProperty, setImportsProperty] = useState<Property | null>(null);
  const { show, dialogProps } = useAppDialog();
  const [geoError, setGeoError] = useState<string | null>(null);
  const debounced = useDebounced(search.trim());

  const {
    data,
    isLoading,
    isPlaceholderData,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: [
      'properties',
      debounced,
      listing,
      near,
      locations,
      includeUnavailable,
      propertyFiltersKey(filters),
    ],
    queryFn: ({ pageParam }) =>
      fetchPropertyCardPage(
        pageParam,
        debounced,
        listing,
        near,
        includeUnavailable,
        filters,
        locations
      ),
    // The properties API is 0-INDEXED (`from = page * limit` in
    // route.ts) — page 1 means "skip the first 20 rows".
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.pagination.page + 1;
      return next < last.pagination.totalPages ? next : undefined;
    },
    // Keep showing the previous results while a new search loads —
    // otherwise every keystroke wipes the list to skeletons.
    placeholderData: keepPreviousData,
    ...nearSearchCacheOptions(near),
  });
  const pull = usePullRefresh(() => {
    void syncSharedListings();
    return refetch();
  });

  const properties = useMemo(
    () => data?.pages.flatMap((page) => page.data) ?? EMPTY_PROPERTIES,
    [data]
  );
  const selectedProperties = useMemo(
    () => properties.filter((property) => selectedIds.includes(property.id)),
    [properties, selectedIds]
  );
  const showcaseSearch = useMemo(() => {
    const hasSearch = Boolean(
      debounced ||
      listing !== 'All' ||
      near ||
      locations.length > 0 ||
      activePropertyFilterCount(filters) > 0
    );
    if (!hasSearch) return { params: '', label: '' };

    const params = buildPropertyParams(
      0,
      debounced,
      listing,
      near,
      false,
      filters,
      locations
    );
    params.delete('page');
    params.delete('limit');
    params.delete('exclude_archived');
    params.set('status', 'Available');
    params.set('is_published', 'true');

    const labels = [
      debounced,
      near ? `${near.label} within ${near.radiusKm} km` : '',
      locations.length > 0 ? locations.join(', ') : '',
    ].filter(Boolean);
    return {
      params: params.toString(),
      label: labels.join(' · ') || 'Filtered inventory',
    };
  }, [debounced, filters, listing, locations, near]);
  // While a new search resolves, `data` is the PREVIOUS result — don't
  // present its total as if it belonged to the current filters.
  const total = isPlaceholderData
    ? undefined
    : data?.pages[0]?.pagination.total;

  async function nearMe() {
    haptic.tap();
    setGeoError(null);
    if (near && !near.place_id) {
      setNear(null); // toggle off
      return;
    }
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGeoError(
          'Location permission denied — enable it in system settings to search near you.'
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setNear({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        label: 'Near me',
        radiusKm: 5,
      });
      setSearch('');
    } catch {
      setGeoError('Could not get your location — check GPS and try again.');
    } finally {
      setLocating(false);
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.headerRow}>
          <Text
            style={[
              styles.title,
              { color: colors.text, fontFamily: f.extrabold },
            ]}
          >
            Properties
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
            }}
          >
            {typeof total === 'number' ? (
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                {total} listings
              </Text>
            ) : null}
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Share showcase link"
              onPress={() => {
                haptic.tap();
                setSharePicker(true);
              }}
              style={StyleSheet.flatten([
                styles.mapButton,
                { backgroundColor: colors.primarySoft },
              ])}
            >
              <Ionicons
                name="share-social-outline"
                size={17}
                color={colors.primary}
              />
            </Pressable>
            <Link href="/(app)/projects" asChild>
              <Pressable
                testID="properties-projects"
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Projects"
                style={StyleSheet.flatten([
                  styles.mapButton,
                  { backgroundColor: colors.primarySoft },
                ])}
              >
                <Ionicons
                  name="business-outline"
                  size={17}
                  color={colors.primary}
                />
              </Pressable>
            </Link>
            <Link href="/(app)/properties-map" asChild>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="View results on map"
                style={StyleSheet.flatten([
                  styles.mapButton,
                  { backgroundColor: colors.primarySoft },
                ])}
              >
                <Ionicons name="map" size={17} color={colors.primary} />
              </Pressable>
            </Link>
          </View>
        </View>

        <LocalitySearchBox />
      </View>

      <View style={styles.filtersRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
        >
          <NearMeChip
            active={Boolean(near && !near.place_id)}
            locating={locating}
            onPress={nearMe}
          />
          {/* Everything the listing-type pills beside it don't cover —
              type, status, price, source, showcase, sort. */}
          <AttributeChip
            count={activePropertyFilterCount(filters)}
            onPress={() => {
              haptic.tap();
              setFiltersOpen(true);
            }}
          />
          {LISTING_FILTERS.map((f) => (
            <FilterChip
              key={f}
              label={f}
              active={listing === f}
              onPress={() => setListing(f)}
            />
          ))}
          <FilterChip
            label="Include unavailable"
            active={includeUnavailable}
            onPress={() => {
              haptic.tap();
              setIncludeUnavailable(!includeUnavailable);
            }}
          />
        </ScrollView>
      </View>

      {near ? (
        <View style={styles.nearBar}>
          <Ionicons name="location" size={13} color={colors.primary} />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            {near.label}
          </Text>
          <View
            style={{ flexDirection: 'row', gap: 4, marginLeft: spacing.xs }}
          >
            {RADIUS_OPTIONS.map((km) => (
              <Pressable
                key={km}
                onPress={() => setRadius(km)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Search within ${km} kilometres`}
                accessibilityState={{ selected: near.radiusKm === km }}
                style={{ paddingHorizontal: 4, paddingVertical: 8 }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontFamily: f.bold,
                    color:
                      near.radiusKm === km ? colors.primary : colors.textFaint,
                    textDecorationLine:
                      near.radiusKm === km ? 'underline' : 'none',
                  }}
                >
                  {km}km
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flex: 1 }} />
          <Pressable
            onPress={() => setNear(null)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear location filter"
          >
            <Ionicons name="close-circle" size={16} color={colors.textFaint} />
          </Pressable>
        </View>
      ) : null}
      {geoError ? (
        <Text
          style={{
            fontSize: 12,
            color: colors.danger,
            paddingHorizontal: spacing.lg,
            paddingBottom: 4,
          }}
        >
          {geoError}
        </Text>
      ) : null}
      {error && properties.length > 0 ? (
        <Text
          style={{
            fontSize: 12,
            color: colors.danger,
            paddingHorizontal: spacing.lg,
            paddingBottom: 4,
          }}
        >
          Search failed: {error instanceof Error ? error.message : 'try again'}
        </Text>
      ) : null}

      {error && properties.length === 0 && !isLoading ? (
        <LoadErrorState
          title="Couldn’t load properties"
          subtitle={error instanceof Error ? error.message : undefined}
          onRetry={() => void refetch()}
        />
      ) : isLoading ? (
        <View style={columnCount > 1 ? styles.loadingGrid : undefined}>
          {Array.from({ length: 4 }, (_, i) => (
            <View
              key={i}
              style={compactCardWidth ? { width: compactCardWidth } : undefined}
            >
              <PropertyCardSkeleton compact={columnCount > 1} />
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          key={`properties-${columnCount}`}
          style={{ flex: 1 }}
          data={properties}
          numColumns={columnCount}
          columnWrapperStyle={columnCount > 1 ? styles.gridRow : undefined}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ paddingBottom: TAB_BAR_CLEARANCE + 48 }}
          keyboardDismissMode="on-drag"
          // Listings awaiting review are filtered out of the list below
          // (it asks for Available), so without this they are invisible
          // on the tab that owns them. Renders nothing when there are
          // none to review.
          ListHeaderComponent={
            <>
              <PortalDriftPanel
                style={{
                  marginHorizontal: spacing.lg,
                  marginBottom: spacing.sm,
                }}
              />
              <PropertyApprovals
                style={{
                  paddingHorizontal: spacing.lg,
                  paddingBottom: spacing.sm,
                }}
              />
            </>
          }
          onEndReached={() =>
            hasNextPage && !isFetchingNextPage && fetchNextPage()
          }
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator
                color={colors.primary}
                style={{ paddingVertical: spacing.lg }}
                accessibilityLabel="Loading more properties"
              />
            ) : undefined
          }
          onEndReachedThreshold={0.4}
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="home-outline"
              title={
                debounced ||
                listing !== 'All' ||
                near ||
                locations.length > 0 ||
                activePropertyFilterCount(filters) > 0
                  ? 'No matches'
                  : 'No properties yet'
              }
              subtitle={
                near
                  ? `None of your listings are within ${near.radiusKm} km of ${near.label}.`
                  : locations.length > 0
                    ? `No listings match ${locations.join(', ')}. Remove the location chip or include unavailable listings.`
                    : activePropertyFilterCount(filters) > 0
                      ? 'No listing matches every filter. Loosen one from the Filters chip.'
                      : debounced || listing !== 'All'
                        ? 'No listings match this search and filter. Same engine as the web inventory — areas, budgets and BHK counts only match what you actually have.'
                        : 'Add properties from the web app or by messaging your WhatsApp lister.'
              }
              action={
                near && near.radiusKm < 25 ? (
                  <Pressable
                    onPress={() => setRadius(25)}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: colors.primary,
                      borderRadius: radius.full,
                      paddingHorizontal: 18,
                      paddingVertical: 11,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.onPrimary,
                        fontSize: 13.5,
                        fontFamily: f.bold,
                      }}
                    >
                      Search within 25 km
                    </Text>
                  </Pressable>
                ) : !includeUnavailable ? (
                  <Pressable
                    onPress={() => {
                      haptic.tap();
                      setIncludeUnavailable(true);
                    }}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: colors.primary,
                      borderRadius: radius.full,
                      paddingHorizontal: 18,
                      paddingVertical: 11,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.onPrimary,
                        fontSize: 13.5,
                        fontFamily: f.bold,
                      }}
                    >
                      Include unavailable
                    </Text>
                  </Pressable>
                ) : null
              }
            />
          }
          renderItem={({ item, index }) => (
            <View
              style={compactCardWidth ? { width: compactCardWidth } : undefined}
            >
              <EnterRow index={index}>
                <PropertyCard
                  property={item}
                  onViewImports={() => setImportsProperty(item)}
                  gateStats={gateStats}
                  importCount={importCounts?.[item.id] ?? 0}
                  compact={columnCount > 1}
                  selecting={selecting}
                  selected={selectedIds.includes(item.id)}
                  onToggle={() => toggleSelected(item.id)}
                  onStartSelecting={() => {
                    haptic.tap();
                    setSelectedIds([item.id]);
                  }}
                />
              </EnterRow>
            </View>
          )}
        />
      )}
      <BulkTagBar
        selectedIds={selectedIds}
        onClear={() => setSelectedIds([])}
        onTagged={() => setSelectedIds([])}
        onShare={() => {
          if (selectedIds.length > 25) {
            show({
              title: 'Choose up to 25 properties',
              message: 'One shortlist can contain a maximum of 25 listings.',
            });
            return;
          }
          setSharePicker(true);
        }}
      />
      <AppDialog {...dialogProps} />
      {importsProperty && (
        <PropertyImportsSheet
          key={importsProperty.id}
          propertyId={importsProperty.id}
          propertyTitle={importsProperty.title}
          onClose={() => setImportsProperty(null)}
        />
      )}
      <PropertyFiltersSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={filters}
        onChange={setFilters}
        resultCount={total}
        loading={isPlaceholderData}
        hasNear={Boolean(near)}
        attentionCount={attentionCount}
      />
      <ShowcaseShareSheet
        key={sharePicker ? selectedIds.join(',') || 'showcase' : 'closed'}
        visible={sharePicker}
        onClose={() => setSharePicker(false)}
        activeSearch={debounced}
        activeSearchParams={showcaseSearch.params}
        activeSearchLabel={showcaseSearch.label}
        initialPicked={selectedProperties}
      />
    </View>
  );
}

/** Type, status, price, source, showcase and sort behind one chip that
 *  carries how many are on. Twin of the Contacts tab's. */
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
          ? `Filters, ${count} on. Type, status, price, source, showcase and sort.`
          : 'Filters — type, status, price, source, showcase and sort'
      }
      accessibilityState={{ selected: active }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: radius.full,
        backgroundColor: active ? colors.primary : colors.surfaceRaised,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: active ? colors.primary : colors.border,
      }}
    >
      <Ionicons
        name="options-outline"
        size={13}
        color={active ? colors.onPrimary : colors.primary}
      />
      <Text
        style={{
          fontSize: 13,
          fontFamily: f.semibold,
          color: active ? colors.onPrimary : colors.textMuted,
        }}
      >
        {active ? `Filters · ${count}` : 'Filters'}
      </Text>
    </Pressable>
  );
}

function NearMeChip({
  active,
  locating,
  onPress,
}: {
  active: boolean;
  locating: boolean;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={locating ? 'Locating you' : 'Search near my location'}
      accessibilityState={{ selected: active, busy: locating }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: radius.full,
        backgroundColor: active ? colors.primary : colors.surfaceRaised,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: active ? colors.primary : colors.border,
      }}
    >
      <Ionicons
        name={locating ? 'navigate' : 'navigate-outline'}
        size={13}
        color={active ? colors.onPrimary : colors.primary}
      />
      <Text
        style={{
          fontSize: 13,
          fontFamily: f.semibold,
          color: active ? colors.onPrimary : colors.textMuted,
        }}
      >
        {locating ? 'Locating…' : 'Near me'}
      </Text>
    </Pressable>
  );
}

/**
 * Search box that doubles as the web's LocalityAutocomplete: typing
 * queries /api/maps/autocomplete; tapping a suggestion resolves
 * place-details and anchors a radius search. The trailing add button
 * keeps the separate exact multi-location filter available.
 *
 * The panel floats over the results, so it closes whenever the keyboard
 * does — submit, a drag on the list, the Android back button — and it
 * never opens for a query the search parser owns rather than Places.
 */
function LocalitySearchBox() {
  const { colors, fonts: f } = useTheme();
  const { search, locations, setSearch, setNear, addLocation, removeLocation } =
    usePropertySearch();
  const [focused, setFocused] = useState(false);
  const session = useRef(sessionToken());

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () =>
      setFocused(false)
    );
    return () => sub.remove();
  }, []);

  const enabled =
    focused && search.trim().length >= 2 && !isStructuredQuery(search);
  const { data: suggestions } = useQuery({
    queryKey: ['locality-suggest', search.trim()],
    enabled,
    queryFn: async () => {
      try {
        const res = await placesAutocomplete(search.trim(), session.current);
        return res.suggestions.slice(0, 4);
      } catch {
        // 501 = no Google key configured; degrade to plain text search.
        return [] as PlaceSuggestion[];
      }
    },
    staleTime: 60_000,
  });

  async function pick(s: PlaceSuggestion) {
    haptic.tap();
    setFocused(false);
    Keyboard.dismiss();
    try {
      const { place } = await placeDetails(s.place_id, session.current);
      session.current = sessionToken(); // sessions are single-purchase
      setNear(
        nearFromLocality({
          place_id: place.place_id,
          label: place.name || s.main_text,
          latitude: place.latitude,
          longitude: place.longitude,
        })
      );
      setSearch('');
    } catch {
      // Details failed — fall back to plain text search of the name.
      setSearch(s.main_text);
    }
  }

  function add(s: PlaceSuggestion) {
    haptic.tap();
    addLocation(s.main_text);
    setSearch('');
    setFocused(false);
    Keyboard.dismiss();
  }

  return (
    <View>
      <SearchBar
        testID="properties-search"
        value={search}
        onChangeText={setSearch}
        placeholder='Area, project, or "2bhk under 80L"'
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 150)}
        returnKeyType="search"
        onSubmitEditing={() => {
          setFocused(false);
          Keyboard.dismiss();
        }}
      />

      {locations.length > 0 ? (
        <View style={styles.locationChips}>
          {locations.map((location) => (
            <Pressable
              key={location}
              onPress={() => removeLocation(location)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${location} location filter`}
              style={[
                styles.locationChip,
                { backgroundColor: colors.primarySoft },
              ]}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.semibold,
                  color: colors.primary,
                }}
              >
                {location}
              </Text>
              <Ionicons name="close" size={14} color={colors.primary} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {enabled && suggestions && suggestions.length > 0 ? (
        <View
          style={[
            styles.suggestions,
            {
              // Solid panel: the dropdown floats OVER chips and cards,
              // so a translucent glass fill lets them read through it.
              backgroundColor: colors.surfaceWell,
              borderColor: colors.glassBorder,
            },
          ]}
        >
          {suggestions.map((s) => (
            <View
              key={s.place_id}
              style={[styles.suggestionRow, { borderTopColor: colors.border }]}
            >
              <Pressable
                onPress={() => pick(s)}
                accessibilityRole="button"
                accessibilityLabel={`Search near ${s.main_text}`}
                style={styles.suggestionLocation}
              >
                <Ionicons
                  name="location-outline"
                  size={15}
                  color={colors.primary}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 14,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                  >
                    {s.main_text}
                  </Text>
                  {s.secondary_text ? (
                    <Text
                      style={{ fontSize: 11.5, color: colors.textFaint }}
                      numberOfLines={1}
                    >
                      {s.secondary_text}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
              <Pressable
                onPress={() => add(s)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Add ${s.main_text} as an exact area filter`}
                style={styles.suggestionAdd}
              >
                <Ionicons
                  name="add-circle-outline"
                  size={18}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 11.5,
                    fontFamily: f.semibold,
                    color: colors.primary,
                  }}
                >
                  Add
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Reference-style card: photo framed inside a white card, floating
 * mint status chip + star on the photo, title/price row, location,
 * then bordered spec pills (beds / area / type).
 */
function PropertyCard({
  property,
  onViewImports,
  gateStats,
  importCount,
  compact,
  selecting,
  selected,
  onToggle,
  onStartSelecting,
}: {
  property: Property;
  onViewImports: () => void;
  gateStats?: GateStatsMap;
  importCount: number;
  compact: boolean;
  selecting: boolean;
  selected: boolean;
  onToggle: () => void;
  onStartSelecting: () => void;
}) {
  const { colors } = useTheme();
  const gated = property.showcase_visibility === 'teaser';
  const buyersOnly = property.showcase_audience === 'buyers_only';
  const gateLine = gateSummary(gateStats?.[property.id]);
  // Mounted only while open: the inventory renders dozens of cards, and
  // a sheet is a Modal each.
  const [gateOpen, setGateOpen] = useState(false);
  const gradient = useBrandGradient();
  // Gating moves photos into the guarded bucket, so a confidential
  // listing's cover is not in `images` at all.
  const cover = usePhotoSources(
    internalPhotoSources({
      id: property.id,
      images: property.images,
      private_images: property.private_images,
    }).slice(0, 1)
  )?.[0];
  // Stripped by the mask for a viewer who may not see them — the count
  // is all that survives, and is what tells the empty tile apart from a
  // listing nobody photographed.
  const withheldPhotos = property.private_images_count ?? 0;
  const cardPrice = listingPrice(property, '/mo').value;
  const price = cardPrice === '—' ? null : cardPrice;
  const isLand = isLandType(property.type ?? '');
  const area = isLand
    ? property.land_area
      ? `${property.land_area.toLocaleString('en-IN')} ${property.land_area_unit || 'Sq.Ft.'}`
      : null
    : property.area_sqft
      ? `${property.area_sqft.toLocaleString('en-IN')} ${property.area_unit || 'Sq.Ft.'}`
      : null;
  const place = [property.sublocality, property.city]
    .filter(Boolean)
    .join(', ');

  return (
    <PressScale
      testID="property-card"
      onPress={() =>
        selecting ? onToggle() : router.push(`/(app)/property/${property.id}`)
      }
      onLongPress={onStartSelecting}
      accessibilityRole="button"
      accessibilityLabel={
        selecting
          ? `${selected ? 'Deselect' : 'Select'} ${property.title}`
          : `Open property ${property.title}`
      }
      accessibilityState={selecting ? { selected } : undefined}
      contentStyle={StyleSheet.flatten([
        styles.card,
        compact ? styles.cardCompact : null,
        {
          backgroundColor: selected ? colors.primarySoft : colors.glass,
          borderColor: selected ? colors.primary : colors.glassBorder,
        },
      ])}
    >
      {selecting ? (
        <View style={styles.selectTick}>
          <Ionicons
            name={selected ? 'checkmark-circle' : 'ellipse-outline'}
            size={24}
            color={selected ? colors.primary : colors.textFaint}
          />
        </View>
      ) : null}
      <View
        style={[styles.coverWrap, compact ? styles.coverWrapCompact : null]}
      >
        {cover ? (
          <Image
            source={cover}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
        ) : (
          <LinearGradient
            colors={gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.coverEmpty]}
          >
            <Ionicons
              name={withheldPhotos > 0 ? 'lock-closed-outline' : 'home-outline'}
              size={38}
              color={onGradient.faint}
            />
            {withheldPhotos > 0 ? (
              <Text
                style={[styles.coverEmptyText, { color: onGradient.faint }]}
              >
                {emptyPhotoLabel(property)}
              </Text>
            ) : null}
          </LinearGradient>
        )}
        {property.listing_type || typeof property.distance_km === 'number' ? (
          <View style={[styles.statusChip, { backgroundColor: mapPin.bg }]}>
            <View style={[styles.statusDot, { backgroundColor: mapPin.dot }]} />
            <Text style={[styles.statusText, { color: mapPin.text }]}>
              {typeof property.distance_km === 'number'
                ? property.location_tier === 'exact'
                  ? 'In area'
                  : `${property.distance_km} km`
                : property.listing_type}
            </Text>
          </View>
        ) : null}
        {listingCardStatus(property.status) ? (
          <View
            style={[
              styles.statusChip,
              styles.listingStatusChip,
              {
                backgroundColor:
                  property.status === 'Sold' ? colors.danger : colors.warning,
              },
            ]}
          >
            <Text
              style={[
                styles.statusText,
                {
                  color:
                    property.status === 'Sold'
                      ? colors.onDanger
                      : colors.onWarning,
                },
              ]}
            >
              {listingCardStatus(property.status, property.listing_type)}
            </Text>
          </View>
        ) : null}
        {property.is_starred ? (
          <View style={styles.starBadge}>
            <Ionicons name="star" size={13} color={colors.rating} />
          </View>
        ) : null}
        <Pressable
          onPress={(event) => {
            event.stopPropagation();
            if (selecting) onToggle();
            else onStartSelecting();
          }}
          accessibilityRole="checkbox"
          accessibilityLabel={`${selected ? 'Remove' : 'Add'} ${property.title} ${
            selected ? 'from' : 'to'
          } shortlist`}
          accessibilityState={{ checked: selected }}
          style={[
            styles.shortlistBadge,
            {
              backgroundColor: selected
                ? colors.primary
                : 'rgba(255,255,255,0.92)',
            },
          ]}
        >
          <Ionicons
            name={selected ? 'checkmark' : 'add'}
            size={16}
            color={selected ? colors.onPrimary : colors.primary}
          />
        </Pressable>
      </View>

      <View style={styles.cardBody}>
        <View style={styles.titleRow}>
          <Text
            style={[styles.cardTitle, { color: colors.text }]}
            numberOfLines={1}
          >
            {property.title}
          </Text>
          <Text style={[styles.cardPrice, { color: colors.primary }]}>
            {price ?? '—'}
          </Text>
        </View>
        {place ? (
          <Text
            style={{ fontSize: 12.5, color: colors.textMuted }}
            numberOfLines={1}
          >
            {place}
          </Text>
        ) : null}
        {gated ? (
          <Pressable
            onPress={() => {
              haptic.tap();
              setGateOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Access requests for ${property.title}${
              gateLine ? `, ${gateLine}` : ''
            }`}
            style={({ pressed }) => [
              styles.gateRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <View
              style={[
                styles.gateChip,
                {
                  backgroundColor: colors.primary + '1A',
                  borderColor: colors.primary + '40',
                },
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={11}
                color={colors.primary}
              />
              <Text style={[styles.gateChipText, { color: colors.primary }]}>
                Confidential
              </Text>
            </View>
            {gateLine ? (
              <Text style={{ fontSize: 11, color: colors.textMuted }}>
                {gateLine}
              </Text>
            ) : null}
            <Ionicons
              name="chevron-forward"
              size={13}
              color={colors.textMuted}
            />
          </Pressable>
        ) : null}
        {buyersOnly ? (
          <View
            style={styles.gateRow}
            accessibilityLabel={`${property.title} is buyers only, hidden from the portal's agent view`}
          >
            <View
              style={[
                styles.gateChip,
                {
                  backgroundColor: colors.primary + '1A',
                  borderColor: colors.primary + '40',
                },
              ]}
            >
              <Ionicons
                name="people-outline"
                size={11}
                color={colors.primary}
              />
              <Text style={[styles.gateChipText, { color: colors.primary }]}>
                Buyers only
              </Text>
            </View>
          </View>
        ) : null}
        {importCount > 0 ? (
          <Pressable
            onPress={(event) => {
              event.stopPropagation();
              onViewImports();
            }}
            disabled={selecting}
            accessibilityRole="button"
            accessibilityLabel={`See who added ${property.title} to their inventory`}
            style={{
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
              opacity: selecting ? 0.5 : 1,
            }}
          >
            <Ionicons name="people-outline" size={16} color={colors.primary} />
            <Text style={{ color: colors.primary, fontSize: 12 }}>
              {importCountLabel(importCount)}
            </Text>
          </Pressable>
        ) : null}
        <View style={styles.specRow}>
          {property.bedrooms ? (
            <SpecPill icon="bed-outline" label={`${property.bedrooms} Beds`} />
          ) : null}
          {area ? <SpecPill icon="resize-outline" label={area} /> : null}
          {property.type ? (
            <SpecPill icon="business-outline" label={property.type} />
          ) : null}
        </View>
      </View>
      {gateOpen ? (
        <GateRequestsSheet
          property={property}
          visible
          onClose={() => setGateOpen(false)}
        />
      ) : null}
    </PressScale>
  );
}

function SpecPill({
  icon,
  label,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
}) {
  const { colors, fonts: f } = useTheme();
  // Reference style: soft filled chips, no border.
  return (
    <View style={[styles.specPill, { backgroundColor: colors.surfaceSunken }]}>
      <Ionicons name={icon} size={13} color={colors.textMuted} />
      <Text
        style={{
          fontSize: 12,
          fontFamily: f.semibold,
          color: colors.textMuted,
        }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.lg, gap: spacing.md, zIndex: 10 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  title: { fontSize: 30, fontFamily: fonts.extrabold, letterSpacing: -0.5 },
  mapButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestions: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    marginTop: 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    zIndex: 20,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  suggestionLocation: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  suggestionAdd: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingLeft: spacing.sm,
  },
  locationChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  locationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  filtersRow: { height: 52, justifyContent: 'center' },
  filters: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  nearBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  card: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 10,
  },
  cardCompact: {
    marginHorizontal: 0,
  },
  gridRow: {
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  loadingGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  selectTick: {
    position: 'absolute',
    top: 8,
    left: 8,
    zIndex: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  coverWrap: { height: 175, borderRadius: radius.lg, overflow: 'hidden' },
  coverWrapCompact: { height: 160 },
  coverEmpty: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  coverEmptyText: { fontSize: 11, fontWeight: '600' },
  statusChip: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  listingStatusChip: { top: 42 },
  statusDot: { width: 5, height: 5, borderRadius: 2.5 },
  statusText: { fontSize: 11.5, fontFamily: fonts.bold },
  starBadge: {
    position: 'absolute',
    top: 48,
    right: 10,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: radius.full,
    padding: 6,
  },
  shortlistBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { paddingHorizontal: 6, paddingTop: 10, paddingBottom: 4, gap: 4 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  cardTitle: {
    flex: 1,
    fontSize: 16,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.2,
  },
  cardPrice: {
    fontSize: 16.5,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.3,
  },
  specRow: { flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' },
  gateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    flexWrap: 'wrap',
  },
  gateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  gateChipText: { fontSize: 10, fontWeight: '800' },
  specPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
});
