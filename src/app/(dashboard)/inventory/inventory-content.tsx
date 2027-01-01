'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { COPILOT_COMMAND_SAVED_EVENT } from '@/lib/copilot/actions';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GateStatsMap } from '@/lib/inventory/gate-stats';
import { useSearchParams, useRouter } from 'next/navigation';
import { pushUrl, replaceUrl } from '@/lib/navigation';
import { useCan } from '@/hooks/useCan';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Property, ShowcaseSettings } from '@/types';
import {
  EMPTY_INVENTORY_STATS,
  parseInventoryOverview,
} from '@/lib/inventory/overview';
import { propertyListRequest } from '@/lib/inventory/near-search-request';
import { INVENTORY_SYNC_HEADER } from '@/lib/inventory/card-columns';
import { showLiveOpenRecord } from '@/lib/copilot/live/open-record';
import { readShareContactIds } from '@/lib/inventory/share-prefill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Search,
  Plus,
  Building,
  CheckCircle,
  Eye,
  Loader2,
  Trash2,
  Tag,
  ChevronLeft,
  ChevronRight,
  Share2,
  Archive,
  RefreshCw,
  FolderInput,
  X,
  Map as MapIcon,
  LayoutGrid,
  Rows3,
  LocateFixed,
  Users,
  ChevronDown,
  CircleAlert,
} from 'lucide-react';
import { LoadError } from '@/components/ui/load-error';
import { useT } from '@/hooks/useLocale';
import { PropertyList } from '@/components/inventory/property-list';
import { PropertyTable } from '@/components/inventory/property-table';
import {
  DEFAULT_PROPERTY_SORT,
  PROPERTY_SORTS,
  nextColumnSort,
  propertySortByKey,
  type PropertySort,
} from '@/lib/inventory/property-sorts';
import type { ImportCountMap } from '@/lib/inventory/import-activity';
import {
  LocalityAutocomplete,
  type PickedLocality,
} from '@/components/ui/locality-autocomplete';

// Kill switch — the Promote button/dialog only exist where Meta Ads is
// configured on the deployment (see docs/meta-ads-integration-plan.md §2).
const META_ADS_ENABLED = !!process.env.NEXT_PUBLIC_META_ADS_APP_ID;
import { STARRED_PROPERTY_CAP } from '@/lib/starred-properties';
import { PortalDriftPanel } from '@/components/inventory/portal-drift-panel';
import { PORTALS, type PortalKey } from '@/lib/portals/post-kit';
import type { PortalBadge } from '@/components/inventory/property-list';
import { BulkTagBar } from '@/components/inventory/bulk-tag-bar';
import { AnimatedCounter } from '@/components/ui/animated-counter';
import { InfoHint } from '@/components/ui/info-hint';
import { InventoryEmptyState } from '@/components/inventory/inventory-empty-state';
import {
  inventoryEmptyState,
  partyCounts,
  tabCount,
  attentionHint,
  attentionSummary,
  NO_OWNER_CONTACT_LABEL,
  NO_OWNER_CONTACT_PARAM,
  RENTAL_INCOME_LABEL,
  RENTAL_INCOME_PARAM,
  type AttentionCountRow,
  type InventoryTile,
} from '@/lib/inventory/list-scope';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

// Dialogs, the form and the map are not needed to paint the list, so
// each loads as its own chunk after it.
const GateRequestsDrawer = dynamic(
  () =>
    import('@/components/inventory/gate-requests-drawer').then(
      (m) => m.GateRequestsDrawer
    ),
  { ssr: false }
);
const PropertyForm = dynamic(
  () =>
    import('@/components/inventory/property-form').then((m) => m.PropertyForm),
  { ssr: false }
);
const PropertyMapView = dynamic(
  () =>
    import('@/components/inventory/property-map-view').then(
      (m) => m.PropertyMapView
    ),
  { ssr: false }
);
const FlyerCreatorDialog = dynamic(
  () =>
    import('@/components/inventory/flyer-creator-dialog').then(
      (m) => m.FlyerCreatorDialog
    ),
  { ssr: false }
);
const PromotePropertyDialog = dynamic(
  () =>
    import('@/components/inventory/promote-property-dialog').then(
      (m) => m.PromotePropertyDialog
    ),
  { ssr: false }
);
const PropertyShareDialog = dynamic(
  () =>
    import('@/components/inventory/property-share-dialog').then(
      (m) => m.PropertyShareDialog
    ),
  { ssr: false }
);
const ImportSharedDialog = dynamic(
  () =>
    import('@/components/inventory/import-shared-dialog').then(
      (m) => m.ImportSharedDialog
    ),
  { ssr: false }
);
const PropertyEmailShareDialog = dynamic(
  () =>
    import('@/components/inventory/property-email-share-dialog').then(
      (m) => m.PropertyEmailShareDialog
    ),
  { ssr: false }
);
const ShowcaseShareDialog = dynamic(
  () =>
    import('@/components/inventory/showcase-share-dialog').then(
      (m) => m.ShowcaseShareDialog
    ),
  { ssr: false }
);
const PortalPostDialog = dynamic(
  () =>
    import('@/components/inventory/portal-post-dialog').then(
      (m) => m.PortalPostDialog
    ),
  { ssr: false }
);
const PortalSyncDialog = dynamic(
  () =>
    import('@/components/inventory/portal-sync-dialog').then(
      (m) => m.PortalSyncDialog
    ),
  { ssr: false }
);
const ImportOwnerLeadsDialog = dynamic(
  () =>
    import('@/components/inventory/import-owner-leads-dialog').then(
      (m) => m.ImportOwnerLeadsDialog
    ),
  { ssr: false }
);

// Counts across ALL properties, independent of the current page/filters
// so the summary cards always show accurate totals.
const EMPTY_BADGES: Record<string, PortalBadge[]> = {};
const EMPTY_AD_STATUSES: Record<string, 'ACTIVE' | 'PAUSED'> = {};
// Stable identity: a fresh {} each render would re-run the memo chain
// that feeds PropertyList, same reason EMPTY_BADGES exists.
const EMPTY_GATE_STATS: GateStatsMap = {};

const EMPTY_ATTENTION: AttentionCountRow[] = [];
const EMPTY_IMPORT_COUNTS: ImportCountMap = {};
const NEAREST_SORT_KEY = 'nearest';
const CLIENT_SYNC_HEADERS = { [INVENTORY_SYNC_HEADER]: 'client' };

type TileFilter = InventoryTile;
const DEFAULT_NEAR_ME_RADIUS_KM = 5;
const DEFAULT_LOCALITY_RADIUS_KM = 10;

async function fetchFullProperty(id: string): Promise<Property | null> {
  try {
    const response = await fetch(`/api/properties/${encodeURIComponent(id)}`, {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return (await response.json()) as Property;
  } catch {
    return null;
  }
}

const isNewer = (listed: Property, held: Property) =>
  Date.parse(listed.updated_at) > Date.parse(held.updated_at);

export default function InventoryPage() {
  const t = useT();
  const canEdit = useCan('send-messages'); // Agent or higher can write
  const searchParams = useSearchParams();
  const initialSearch = searchParams?.get('search') || '';
  const initialPage = parseInt(searchParams?.get('page') || '0', 10);

  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [page, setPage] = useState(initialPage);
  const [autoOpenedKey, setAutoOpenedKey] = useState<string | null>(null);

  // Tiered location search: picking a locality shows exact matches first,
  // then properties within radiusKm sorted by distance.
  const [locationText, setLocationText] = useState('');
  const [pickedPlace, setPickedPlace] = useState<PickedLocality | null>(null);
  const [radiusKm, setRadiusKm] = useState(5);
  const [nearMe, setNearMe] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locating, setLocating] = useState(false);
  const [view, setView] = useState<'grid' | 'table' | 'map'>('grid');
  // Mobile-only: search + locality live behind a floating lens button
  // (the two bars ate half the viewport and were unreachable once
  // scrolled into the list). Desktop keeps the inline bars.
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  // Debounce search to avoid per-keystroke NLP parse + Supabase round-trip.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  // Reset to first page when the debounced search or location filter changes.
  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, pickedPlace, radiusKm]);

  // Filters
  const [typeFilter] = useState('All');
  const [reviewTab, setReviewTab] = useState<'all' | 'review' | 'archived'>(
    'all'
  );
  const [tileFilter, setTileFilter] = useState<TileFilter>('all');
  const statusFilter =
    reviewTab === 'review'
      ? 'Pending Review'
      : reviewTab === 'archived'
        ? 'Archived'
        : tileFilter === 'available'
          ? 'Available'
          : tileFilter === 'closed'
            ? 'Sold,Under Contract'
            : 'All';
  const showcaseFilter = tileFilter === 'showcased' ? 'Showcased' : 'All';
  const [sourceFilter, setSourceFilter] = useState<'All' | 'Owner' | 'Agent'>(
    'All'
  );
  const [noOwnerContact, setNoOwnerContact] = useState(false);
  const [rentalIncome, setRentalIncome] = useState(false);
  const [sort, setSort] = useState<PropertySort>(DEFAULT_PROPERTY_SORT);
  const locationSortLocked = Boolean(pickedPlace || nearMe);

  function selectTile(tile: TileFilter) {
    setTileFilter((current) => (current === tile ? 'all' : tile));
    setReviewTab('all');
    setPage(0);
  }

  function selectReviewTab(tab: 'all' | 'review' | 'archived') {
    setReviewTab(tab);
    if (tab !== 'all') setTileFilter('all');
    setPage(0);
  }

  // Modals state
  const [formOpen, setFormOpen] = useState(false);
  const [importSharedOpen, setImportSharedOpen] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(
    null
  );
  const [formViewOnly, setFormViewOnly] = useState(false);
  const [formInitialTab, setFormInitialTab] = useState<'details' | 'matches'>(
    'details'
  );
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Property | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [flyerOpen, setFlyerOpen] = useState(false);
  const [flyerProperty, setFlyerProperty] = useState<Property | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteProperty, setPromoteProperty] = useState<Property | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const sharePickedKey = readShareContactIds(
    searchParams?.get('shareContactIds')
  ).join(',');
  const sharePickedContactIds = useMemo(
    () => (sharePickedKey ? sharePickedKey.split(',') : []),
    [sharePickedKey]
  );
  const [shareProperty, setShareProperty] = useState<Property | null>(null);
  const [emailShareOpen, setEmailShareOpen] = useState(false);
  const [emailShareProperty, setEmailShareProperty] = useState<Property | null>(
    null
  );
  const [showcaseShareOpen, setShowcaseShareOpen] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalSyncOpen, setPortalSyncOpen] = useState(false);
  const [importOwnerLeadsOpen, setImportOwnerLeadsOpen] = useState(false);
  const [portalProperty, setPortalProperty] = useState<Property | null>(null);

  const { accountId } = useAuth();
  const router = useRouter();

  const queryClient = useQueryClient();

  // Everything on this page that comes from the server hangs off the
  // 'inventory' key, so a write invalidates the lot with one call
  // instead of clearing a hand-rolled Map and re-running each fetcher.
  // Bulk tagging selection. Empty means the bar and the card
  // checkboxes are not rendered at all.
  const [selectedForTagging, setSelectedForTagging] = useState<string[]>([]);

  function clearSearchQuery() {
    setSearch('');
    setDebouncedSearch('');
    setPage(0);
  }

  function clearListFilters() {
    setSearch('');
    setDebouncedSearch('');
    setPickedPlace(null);
    setNearMe(null);
    setLocationText('');
    setSourceFilter('All');
    setNoOwnerContact(false);
    setRentalIncome(false);
    setTileFilter('all');
    setPage(0);
  }

  const [linkedSearch, setLinkedSearch] = useState(initialSearch);
  const wholeList = searchParams?.get('list') === 'all';
  const [listLinked, setListLinked] = useState(wholeList);
  if (linkedSearch !== initialSearch || listLinked !== wholeList) {
    setLinkedSearch(initialSearch);
    setListLinked(wholeList);
    if (wholeList || (initialSearch && linkedSearch !== initialSearch)) {
      clearListFilters();
      setReviewTab('all');
      setSearch(initialSearch);
      setDebouncedSearch(initialSearch);
    }
  }

  const refreshInventory = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  }, [queryClient]);

  useEffect(() => {
    window.addEventListener(COPILOT_COMMAND_SAVED_EVENT, refreshInventory);
    return () =>
      window.removeEventListener(COPILOT_COMMAND_SAVED_EVENT, refreshInventory);
  }, [refreshInventory]);

  const showcaseSettingsQuery = useQuery({
    queryKey: ['inventory', 'showcase-settings', accountId],
    queryFn: async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from('showcase_settings')
        .select('*')
        .eq('account_id', accountId)
        .maybeSingle();
      return (data as ShowcaseSettings | null) ?? null;
    },
    enabled: Boolean(accountId),
  });
  const showcaseSettings = showcaseSettingsQuery.data ?? null;
  const currency = showcaseSettings?.currency ?? 'INR';

  // The summary tiles, the Needs attention tile and the tab and
  // listing-party counts come from one call (inventory_overview), which
  // composes the three SQL functions that used to be three requests.
  const overviewQuery = useQuery({
    queryKey: ['inventory', 'overview', accountId],
    queryFn: async () => {
      const supabase = createClient();
      const { data, error } = await supabase.rpc('inventory_overview', {
        p_account_id: accountId!,
      });
      if (error) throw error;
      return parseInventoryOverview(data);
    },
    enabled: Boolean(accountId),
  });
  const globalStats = overviewQuery.data?.stats ?? EMPTY_INVENTORY_STATS;
  const attentionRows = overviewQuery.data?.attention ?? EMPTY_ATTENTION;
  const attention = attentionSummary(attentionRows);

  // Listings another brokerage shared with this agent are copied in by
  // their own request, beside the list rather than ahead of it, and the
  // list reloads only when the sync brought something new. It runs when
  // the page opens and each time the window regains focus, since the
  // list request no longer does it.
  useEffect(() => {
    if (!accountId || !canEdit) return;
    let cancelled = false;
    const syncSharedListings = () => {
      void fetch('/api/agents/inventory-sync', { method: 'POST' })
        .then((response) => (response.ok ? response.json() : null))
        .then(async (body) => {
          if (cancelled || !(Number(body?.data?.imported) > 0)) return;
          // A load still in flight began before the import landed and
          // would be reused by an invalidation, so it is dropped first.
          await queryClient.cancelQueries({ queryKey: ['inventory'] });
          await queryClient.invalidateQueries({ queryKey: ['inventory'] });
        })
        .catch(() => {});
    };
    syncSharedListings();
    window.addEventListener('focus', syncSharedListings);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncSharedListings);
    };
  }, [accountId, canEdit, queryClient]);

  const listParams = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      limit: '25',
      fields: 'card',
    });
    if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
    if (pickedPlace) {
      params.set('near_lat', String(pickedPlace.latitude));
      params.set('near_lng', String(pickedPlace.longitude));
      params.set('near_place_id', pickedPlace.place_id);
      params.set('near_label', pickedPlace.name);
      params.set('radius_km', String(radiusKm));
    } else if (nearMe) {
      // Pure radius search around the browser's GPS fix — no place id
      // or label, so the API skips the locality tier entirely.
      params.set('near_lat', String(nearMe.latitude));
      params.set('near_lng', String(nearMe.longitude));
      params.set('radius_km', String(radiusKm));
    }
    if (typeFilter !== 'All') params.set('type', typeFilter);
    if (statusFilter !== 'All') params.set('status', statusFilter);
    else if (reviewTab === 'all') params.set('exclude_archived', 'true');
    if (showcaseFilter !== 'All')
      params.set(
        'is_published',
        showcaseFilter === 'Showcased' ? 'true' : 'false'
      );
    if (sourceFilter !== 'All')
      params.set(
        'listing_source',
        sourceFilter === 'Owner' ? 'owner' : 'agent'
      );
    if (noOwnerContact) params.set(NO_OWNER_CONTACT_PARAM, 'true');
    if (rentalIncome) params.set(RENTAL_INCOME_PARAM, 'true');
    if (tileFilter === 'attention') params.set('needs_attention', 'true');
    params.set('sort', sort.field);
    params.set('order', sort.order);
    return params.toString();
  }, [
    page,
    debouncedSearch,
    pickedPlace,
    nearMe,
    radiusKm,
    typeFilter,
    statusFilter,
    showcaseFilter,
    sourceFilter,
    noOwnerContact,
    rentalIncome,
    sort,
    reviewTab,
    tileFilter,
  ]);

  // The querystring is the cache key, so paging back to a page already
  // seen reads the cache. The previous request appended `&_t=` with
  // `cache: 'no-store'` to defeat HTTP caching, then kept its own 30s
  // Map alongside; both are gone.
  const propertiesQuery = useQuery({
    queryKey: ['inventory', 'list', listParams],
    queryFn: async () => {
      const { path, init } = propertyListRequest(
        new URLSearchParams(listParams),
        CLIENT_SYNC_HEADERS
      );
      const response = await fetch(path, init);
      if (!response.ok) throw new Error('Failed to fetch properties');
      return (await response.json()) as {
        data: Property[];
        pagination?: { total: number; totalPages: number };
      };
    },
    placeholderData: (prev) => prev,
  });

  useEffect(() => {
    if (propertiesQuery.error && propertiesQuery.data) {
      const message =
        propertiesQuery.error instanceof Error
          ? propertiesQuery.error.message
          : 'Error loading properties';
      toast.error(message);
    }
  }, [propertiesQuery.error, propertiesQuery.data]);

  const properties = useMemo(
    () => propertiesQuery.data?.data ?? [],
    [propertiesQuery.data]
  );

  // Map view fetches its own wider page — 100 pins beats 25 — and only
  // while the map is showing. Same filters, so the two stay in step.
  const mapParams = useMemo(() => {
    const params = new URLSearchParams(listParams);
    params.set('page', '0');
    params.set('limit', '100');
    return params.toString();
  }, [listParams]);
  const mapQuery = useQuery({
    queryKey: ['inventory', 'map', mapParams],
    enabled: view === 'map',
    queryFn: async () => {
      const { path, init } = propertyListRequest(
        new URLSearchParams(mapParams),
        CLIENT_SYNC_HEADERS
      );
      const response = await fetch(path, init);
      if (!response.ok) throw new Error('Failed to fetch properties');
      return (await response.json()) as {
        data: Property[];
        pagination?: { total: number };
      };
    },
    placeholderData: (prev) => prev,
  });

  const showcaseSearch = useMemo(() => {
    const hasSearch = Boolean(
      debouncedSearch.trim() ||
      pickedPlace ||
      nearMe ||
      typeFilter !== 'All' ||
      sourceFilter !== 'All' ||
      noOwnerContact ||
      rentalIncome
    );
    if (!hasSearch) return { params: '', label: '' };

    const params = new URLSearchParams(listParams);
    params.delete('page');
    params.delete('limit');
    params.delete('exclude_archived');
    params.set('status', 'Available');
    params.set('is_published', 'true');

    const labels = [
      debouncedSearch.trim(),
      pickedPlace ? `${pickedPlace.name} within ${radiusKm} km` : '',
      nearMe ? `Near me within ${radiusKm} km` : '',
      rentalIncome ? RENTAL_INCOME_LABEL : '',
    ].filter(Boolean);
    return {
      params: params.toString(),
      label: labels.join(' · ') || 'Filtered inventory',
    };
  }, [
    debouncedSearch,
    listParams,
    nearMe,
    noOwnerContact,
    pickedPlace,
    radiusKm,
    rentalIncome,
    sourceFilter,
    typeFilter,
  ]);

  const totalCount = propertiesQuery.data?.pagination?.total ?? 0;
  const totalPages = propertiesQuery.data?.pagination?.totalPages ?? 0;
  const loading = propertiesQuery.isPending;

  // Dropped once applied, so opening the same link again resets again.
  useEffect(() => {
    if (!wholeList) return;
    const params = new URLSearchParams(searchParams?.toString());
    params.delete('list');
    params.delete('page');
    replaceUrl(router, `/inventory?${params.toString()}`);
  }, [wholeList, searchParams, router]);

  // Sync page with URL
  useEffect(() => {
    const urlPage = parseInt(searchParams?.get('page') || '0', 10);
    if (urlPage !== page) {
      const params = new URLSearchParams(searchParams?.toString());
      params.set('page', String(page));
      replaceUrl(router, `/inventory?${params.toString()}`);
    }
  }, [page, searchParams, router]);

  useEffect(() => {
    const liveParams =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : null;
    const sharePid =
      searchParams?.get('sharePropertyId') ||
      liveParams?.get('sharePropertyId');
    const portalPid =
      searchParams?.get('portalPropertyId') ||
      liveParams?.get('portalPropertyId');
    const viewPid =
      searchParams?.get('propertyId') || liveParams?.get('propertyId');
    const pid = sharePid || portalPid || viewPid;
    if (!pid) {
      if (autoOpenedKey) setAutoOpenedKey(null);
      return;
    }
    const mode = sharePid ? 'share' : portalPid ? 'portal' : 'view';
    const actionId =
      searchParams?.get('copilotAction') ||
      liveParams?.get('copilotAction') ||
      '';
    const audience =
      searchParams?.get('shareAudience') ||
      liveParams?.get('shareAudience') ||
      '';
    const people =
      searchParams?.get('shareContactIds') ||
      liveParams?.get('shareContactIds') ||
      '';
    const requestKey = `${mode}:${pid}:${actionId}:${audience}:${people}`;
    if (autoOpenedKey === requestKey) return;
    setAutoOpenedKey(requestKey);

    if ((mode === 'share' || mode === 'portal') && !canEdit) {
      toast.error(
        mode === 'share'
          ? 'You need agent access to share a property.'
          : 'You need agent access to update portal listings.'
      );
      return;
    }

    const loadAndOpen = async () => {
      const listed = properties.find(
        (p) => p.id === pid || p.property_code === pid
      );
      const prop = await fetchFullProperty(listed?.id ?? pid);
      if (prop) {
        if (mode === 'share') {
          setShareProperty(prop);
          setShareOpen(true);
        } else if (mode === 'portal') {
          setPortalProperty(prop);
          setPortalOpen(true);
        } else {
          setSelectedProperty(prop);
          setFormViewOnly(true);
          setFormOpen(true);
        }
      } else {
        toast.error('Could not open that property. It may have been removed.');
      }
    };

    void loadAndOpen();
  }, [searchParams, properties, autoOpenedKey, canEdit]);

  // Keep active modal property states in sync with the fetched properties list.
  // Compares by `updated_at`, not object identity — every fetchProperties()
  // call returns a brand-new array with brand-new object references even
  // when nothing about a given property actually changed, so a reference
  // check (`updated !== selectedProperty`) reassigned a new object on
  // every single refetch. That churned the `property` prop into
  // PropertyForm, whose effect depends on it — re-running fetchContacts()
  // and resetting the Matching Contacts tab's selection/active-tab state
  // out from under anyone using it, and re-triggering its loading spinner
  // over an already-loaded, otherwise-untouched contact list.
  useEffect(() => {
    const held: [Property | null, (full: Property) => void][] = [
      [
        selectedProperty,
        (full) =>
          setSelectedProperty((current) =>
            current?.id === full.id ? full : current
          ),
      ],
      [
        flyerProperty,
        (full) =>
          setFlyerProperty((current) =>
            current?.id === full.id ? full : current
          ),
      ],
      [
        shareProperty,
        (full) =>
          setShareProperty((current) =>
            current?.id === full.id ? full : current
          ),
      ],
    ];
    for (const [property, apply] of held) {
      if (!property) continue;
      const listed = properties.find((p) => p.id === property.id);
      if (!listed || !isNewer(listed, property)) continue;
      void fetchFullProperty(property.id).then((full) => {
        if (full) apply(full);
      });
    }
  }, [properties, selectedProperty, flyerProperty, shareProperty]);

  // Handle edit click - fetch full property with interested_contacts
  function handleNearMe() {
    if (nearMe) {
      setNearMe(null);
      return;
    }
    if (!navigator.geolocation) {
      toast.error(t('inventory.locationUnavailable'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setPickedPlace(null);
        setLocationText('');
        setRadiusKm(DEFAULT_NEAR_ME_RADIUS_KM);
        setNearMe({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
        setPage(0);
      },
      () => {
        setLocating(false);
        toast.error(
          'Could not get your location — allow location access and try again.'
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
    );
  }

  // The list carries card columns only, so anything that opens from a
  // row reads the whole listing first rather than a row with blanks.
  async function openFull(property: Property, open: (full: Property) => void) {
    const full = await fetchFullProperty(property.id);
    if (!full) {
      toast.error('Could not load that listing. Please try again.');
      return;
    }
    open(full);
  }

  const viewedPropertyId = formOpen ? selectedProperty?.id : undefined;
  useEffect(() => {
    if (!viewedPropertyId) return;
    return showLiveOpenRecord({ entity: 'properties', id: viewedPropertyId });
  }, [viewedPropertyId]);

  async function handleViewClick(
    property: Property,
    tab: 'details' | 'matches' = 'details'
  ) {
    setFormInitialTab(tab);
    await openFull(property, (full) => {
      setSelectedProperty(full);
      setFormViewOnly(true);
      setFormOpen(true);
    });
  }

  async function handleEditClick(property: Property) {
    setFormInitialTab('details');
    await openFull(property, (full) => {
      setSelectedProperty(full);
      setFormViewOnly(false);
      setFormOpen(true);
    });
  }

  async function handleDuplicateClick(property: Property) {
    if (
      !window.confirm(
        'Duplicate this listing? Creates an unpublished copy of the details — useful for another unit in the same society. Photos, documents and videos are not copied.'
      )
    )
      return;
    try {
      const response = await fetch(`/api/properties/${property.id}/duplicate`, {
        method: 'POST',
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to duplicate property');
      }
      toast.success('Listing duplicated — photos were not copied');
      refreshInventory();
      setSelectedProperty(payload);
      setFormViewOnly(false);
      setFormInitialTab('details');
      setFormOpen(true);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to duplicate property'
      );
    }
  }

  // Handle add click
  function handleAddClick() {
    setSelectedProperty(null);
    setFormViewOnly(false);
    setFormInitialTab('details');
    setFormOpen(true);
  }

  const handleFormOpenChange = (open: boolean) => {
    setFormOpen(open);
    if (!open) {
      const params = new URLSearchParams(searchParams?.toString() || '');
      params.delete('propertyId');
      const queryString = params.toString();
      pushUrl(router, `/inventory${queryString ? `?${queryString}` : ''}`);
      setSelectedProperty(null);
    }
  };

  // Handle flyer click
  function handleFlyerClick(property: Property) {
    void openFull(property, (full) => {
      setFlyerProperty(full);
      setFlyerOpen(true);
    });
  }

  function handlePromoteClick(property: Property) {
    void openFull(property, (full) => {
      setPromoteProperty(full);
      setPromoteOpen(true);
    });
  }

  // Handle share click
  function handleShareClick(property: Property) {
    void openFull(property, (full) => {
      setShareProperty(full);
      setShareOpen(true);
    });
  }

  function handlePortalsClick(property: Property) {
    void openFull(property, (full) => {
      setPortalProperty(full);
      setPortalOpen(true);
    });
  }

  function handleShareOpenChange(open: boolean) {
    setShareOpen(open);
    if (!open) {
      const params = new URLSearchParams(
        typeof window !== 'undefined'
          ? window.location.search
          : searchParams?.toString() || ''
      );
      const consumedCopilotHandoff =
        params.has('sharePropertyId') ||
        params.has('copilotAction') ||
        params.has('shareAudience') ||
        params.has('shareContactIds');
      if (consumedCopilotHandoff) {
        params.delete('sharePropertyId');
        params.delete('copilotAction');
        params.delete('shareAudience');
        params.delete('shareContactIds');
        const queryString = params.toString();
        replaceUrl(router, `/inventory${queryString ? `?${queryString}` : ''}`);
      }
      setShareProperty(null);
    }
  }

  function handlePortalOpenChange(open: boolean) {
    setPortalOpen(open);
    if (!open) {
      const params = new URLSearchParams(
        typeof window !== 'undefined'
          ? window.location.search
          : searchParams?.toString() || ''
      );
      if (params.has('portalPropertyId')) {
        params.delete('portalPropertyId');
        const queryString = params.toString();
        replaceUrl(router, `/inventory${queryString ? `?${queryString}` : ''}`);
      }
      setPortalProperty(null);
    }
  }

  // Handle email share click
  function handleEmailShareClick(property: Property) {
    void openFull(property, (full) => {
      setEmailShareProperty(full);
      setEmailShareOpen(true);
    });
  }

  // Handle delete confirmation click
  function handleDeleteClick(property: Property) {
    setDeleteTarget(property);
    setDeleteConfirmOpen(true);
  }

  // Perform delete request
  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/properties/${deleteTarget.id}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to delete property');
      }

      toast.success('Property listing deleted successfully');
      setDeleteConfirmOpen(false);
      setDeleteTarget(null);
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Error deleting property';
      toast.error(message);
    } finally {
      setDeleting(false);
    }
  }

  // Toggle publish status inline
  async function handleTogglePublish(property: Property) {
    try {
      const response = await fetch(`/api/properties/${property.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          is_published: !property.is_published,
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to update publication status');
      }

      toast.success(
        property.is_published
          ? 'Property hidden from showcase'
          : 'Property is now public on showcase'
      );
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to update status';
      toast.error(message);
    }
  }

  // Which portals each visible property is live on — feeds the tiny
  // "99 / MB / H" badges on the cards. A missing table (migration 121
  // not applied) just leaves the badges off.
  // Keyed by the ids actually on screen, so paging back to a page whose
  // badges are already cached costs nothing. The id list is bounded by
  // the page size (25), so it is safe in an `.in()` filter.
  const visiblePropertyIds = useMemo(
    () => properties.map((p) => p.id),
    [properties]
  );

  const portalBadgesQuery = useQuery({
    queryKey: ['inventory', 'portal-badges', accountId, visiblePropertyIds],
    queryFn: async () => {
      const supabaseClient = createClient();
      const { data } = await supabaseClient
        .from('property_portal_listings')
        .select('property_id, portal, portal_listing_id')
        .eq('account_id', accountId)
        .eq('status', 'active')
        .in('property_id', visiblePropertyIds);
      const map: Record<string, PortalBadge[]> = {};
      for (const row of data || []) {
        const code = PORTALS[row.portal as PortalKey]?.shortCode;
        if (!code) continue;
        if (!map[row.property_id]) map[row.property_id] = [];
        // The ad id rides along so the badge can say WHICH ad, and so a
        // listing posted without one reads as unmapped rather than as
        // fully wired up — an ad with no id resolves no lead.
        map[row.property_id].push({
          code,
          portal: row.portal as PortalKey,
          adId: (row.portal_listing_id as string | null) ?? null,
        });
      }
      return map;
    },
    enabled: Boolean(accountId) && visiblePropertyIds.length > 0,
  });
  const portalBadges = portalBadgesQuery.data ?? EMPTY_BADGES;

  const adStatusesQuery = useQuery({
    queryKey: ['inventory', 'ad-statuses', accountId, visiblePropertyIds],
    queryFn: async (): Promise<Record<string, 'ACTIVE' | 'PAUSED'>> => {
      const res = await fetch(
        `/api/meta-ads/statuses?property_ids=${visiblePropertyIds.join(',')}`
      );
      if (!res.ok) throw new Error('Could not load ad statuses');
      const body = await res.json();
      return body?.data ?? {};
    },
    enabled:
      META_ADS_ENABLED && Boolean(accountId) && visiblePropertyIds.length > 0,
  });
  const adStatuses = adStatusesQuery.data ?? EMPTY_AD_STATUSES;

  // Confidential-gate rollup. One RPC for the account rather than a
  // count per card, and it returns only gated listings or ones with
  // history, so this is cheap for an account that uses no gating at all.
  const gateStatsQuery = useQuery({
    queryKey: ['inventory', 'gate-stats', accountId],
    queryFn: async (): Promise<GateStatsMap> => {
      const res = await fetch('/api/properties/gate-stats');
      if (!res.ok) return {};
      const json = await res.json();
      return (json?.data ?? {}) as GateStatsMap;
    },
    enabled: Boolean(accountId),
    staleTime: 60_000,
  });
  const gateStats = gateStatsQuery.data ?? EMPTY_GATE_STATS;

  const importCountsQuery = useQuery({
    queryKey: ['inventory', 'import-counts', accountId],
    queryFn: async (): Promise<ImportCountMap> => {
      const res = await fetch('/api/properties/import-counts');
      if (!res.ok) return {};
      const json = await res.json();
      const data = json?.data;
      return data && typeof data === 'object' && !Array.isArray(data)
        ? (data as ImportCountMap)
        : {};
    },
    enabled: Boolean(accountId),
    staleTime: 60_000,
  });
  const importCounts = importCountsQuery.data ?? EMPTY_IMPORT_COUNTS;
  const [gateRequestsProperty, setGateRequestsProperty] =
    useState<Property | null>(null);

  // Per-card match counts are worked out on the server for the listings
  // on screen, so the buyer list never travels to the browser.
  const matchCountsQuery = useQuery({
    queryKey: ['inventory', 'match-counts', accountId, visiblePropertyIds],
    queryFn: async (): Promise<Record<string, number>> => {
      const res = await fetch(
        `/api/properties/match-counts?ids=${visiblePropertyIds.join(',')}`
      );
      if (!res.ok) throw new Error('Could not load match counts');
      const body = await res.json();
      return (body?.data ?? {}) as Record<string, number>;
    },
    enabled: Boolean(accountId) && visiblePropertyIds.length > 0,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
  const matchCounts = matchCountsQuery.data;

  // Toggle the Contacts-page interest-filter star. The server enforces
  // the cap too; this pre-check just gives a friendlier local error.
  async function handleToggleStar(property: Property) {
    try {
      if (!property.is_starred) {
        const supabaseClient = createClient();
        const { count } = await supabaseClient
          .from('properties')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', accountId)
          .eq('is_starred', true);
        if ((count ?? 0) >= STARRED_PROPERTY_CAP) {
          toast.error(
            `You can star up to ${STARRED_PROPERTY_CAP} properties. Unstar one from Inventory first.`
          );
          return;
        }
      }

      const response = await fetch(`/api/properties/${property.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          is_starred: !property.is_starred,
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to update star');
      }

      toast.success(
        property.is_starred
          ? 'Removed from Contacts quick filters'
          : `Starred — now a quick filter on the Contacts page (${property.property_code || property.title})`
      );
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to update star';
      toast.error(message);
    }
  }

  // Approve a "Pending Review" WhatsApp-submitted listing — publishes it,
  // syncs to the WhatsApp catalog, and sends a WhatsApp notification to
  // the tagged owner contact (if one is set on the property).
  async function handleApprove(property: Property) {
    try {
      const response = await fetch(`/api/properties/${property.id}/approve`, {
        method: 'POST',
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to approve listing');
      }
      const { notificationSent, ownerName } = (await response.json()) as {
        notificationSent: boolean;
        ownerName: string | null;
      };
      if (notificationSent && ownerName) {
        toast.success(
          `Listing approved — ${ownerName} has been notified via WhatsApp 📲`
        );
      } else {
        toast.success('Listing approved and published');
      }
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to approve listing';
      toast.error(message);
    }
  }

  // Reject a "Pending Review" listing — kept for audit rather than deleted.
  async function handleReject(property: Property) {
    try {
      const response = await fetch(`/api/properties/${property.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'Rejected' }),
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to reject listing');
      }
      toast.success('Listing rejected');
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to reject listing';
      toast.error(message);
    }
  }

  async function handleArchive(property: Property) {
    const newStatus = property.status === 'Archived' ? 'Available' : 'Archived';
    const label = newStatus === 'Archived' ? 'archived' : 'unarchived';
    if (
      !window.confirm(
        newStatus === 'Archived'
          ? 'Archive this property? Archived listings are hidden from searches and the showcase.'
          : 'Unarchive this property? It becomes Available and shows in searches again.'
      )
    )
      return;
    try {
      const response = await fetch(`/api/properties/${property.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!response.ok) throw new Error('Failed to update property status');
      toast.success(`Property ${label}`);
      refreshInventory();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : `Failed to ${label === 'archived' ? 'archive' : 'unarchive'} property`;
      toast.error(message);
    }
  }

  // stats is now sourced from the accurate global DB counts, not from the
  // current page slice. Aliased for minimal JSX diff below.
  const stats = globalStats;

  // The listing-party pills, rendered twice (tab row on sm+, own row on
  // mobile). Counts follow the active tab and tile, so each pill shows
  // the rows it yields there, and are held back until the breakdown
  // loads so the labels don't flash "(0)".
  const sourceBreakdown = overviewQuery.data?.sourceBreakdown;
  const statsReady = Boolean(overviewQuery.data);
  const pillCounts = partyCounts(
    sourceBreakdown ?? [],
    reviewTab,
    tileFilter,
    attentionRows
  );
  const archivedCount = tabCount(sourceBreakdown ?? [], 'archived');
  const emptyStateCopy = inventoryEmptyState({
    tab: reviewTab,
    tile: tileFilter,
    party: sourceFilter,
    noOwnerContact,
    rentalIncome,
    search: debouncedSearch,
    location: pickedPlace
      ? `${pickedPlace.name} within ${radiusKm} km`
      : nearMe
        ? `near you within ${radiusKm} km`
        : null,
  });
  const listEmptyState = (
    <InventoryEmptyState
      copy={emptyStateCopy}
      tab={reviewTab}
      onClearFilters={clearListFilters}
    />
  );

  const sortItems = useMemo(() => {
    const listed = PROPERTY_SORTS.map((s) => ({
      value: s.key,
      label: s.label,
    }));
    if (locationSortLocked)
      return [...listed, { value: NEAREST_SORT_KEY, label: 'Nearest first' }];
    return PROPERTY_SORTS.some((s) => s.key === sort.key)
      ? listed
      : [...listed, { value: sort.key, label: sort.label }];
  }, [sort, locationSortLocked]);
  const sourcePills = [
    { value: 'All', label: 'All', count: pillCounts.All },
    { value: 'Owner', label: 'Direct', count: pillCounts.Owner },
    { value: 'Agent', label: 'Agent referred', count: pillCounts.Agent },
  ] as const;
  const noOwnerContactPill = (
    <button
      type="button"
      aria-pressed={noOwnerContact}
      title="Listings with no owner or agent contact linked, whatever their source"
      onClick={() => {
        setNoOwnerContact((current) => !current);
        setPage(0);
      }}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
        noOwnerContact
          ? 'border-amber-500 bg-amber-500/10 text-amber-400'
          : 'border-slate-700 text-slate-400 hover:text-slate-200'
      }`}
    >
      {NO_OWNER_CONTACT_LABEL}
    </button>
  );
  const rentalIncomePill = (
    <button
      type="button"
      aria-pressed={rentalIncome}
      title="Listings that earn rent: a monthly rental income or an ROI is recorded, or a rent-roll floor has a rent or a tenant"
      onClick={() => {
        setRentalIncome((current) => !current);
        setPage(0);
      }}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
        rentalIncome
          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
          : 'border-slate-700 text-slate-400 hover:text-slate-200'
      }`}
    >
      {RENTAL_INCOME_LABEL}
    </button>
  );

  return (
    <div className="flex flex-1 flex-col space-y-6 px-6 pt-6 pb-32">
      {/* Page Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight text-white">
            <Building className="text-primary size-6" />
            Property Inventory
            <InfoHint text="Your central inventory of all properties, listings, and units available for sale or rent." />
          </h1>
          <p className="mt-0.5 text-sm text-slate-400">
            Manage your real estate listings and publish properties to showcase
            on the main portal.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            onClick={() => setShowcaseShareOpen(true)}
            variant="outline"
            className="flex items-center gap-2 border-slate-800 bg-slate-900 text-sm font-semibold text-slate-200 shadow hover:bg-slate-800"
          >
            <Share2 className="text-primary size-4" /> Share Showcase Portal
          </Button>
          {canEdit && (
            <div className="flex items-stretch rounded-md shadow">
              <Button
                onClick={handleAddClick}
                data-tour="add-property"
                className="bg-primary hover:bg-primary/90 text-primary-foreground flex items-center gap-2 rounded-r-none text-sm font-semibold"
              >
                <Plus className="size-4" /> Add Property
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="More ways to add listings"
                  className="bg-primary hover:bg-primary/90 text-primary-foreground data-popup-open:bg-primary/80 flex items-center rounded-r-md border-l border-white/20 px-2"
                >
                  <ChevronDown className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={6}
                  className="min-w-60 bg-slate-900 text-slate-100 ring-slate-700"
                >
                  <DropdownMenuItem
                    onClick={handleAddClick}
                    className="text-slate-200 focus:bg-slate-800 focus:text-white"
                  >
                    <Plus className="size-4" /> Add manually
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setImportSharedOpen(true)}
                    className="text-slate-200 focus:bg-slate-800 focus:text-white"
                  >
                    <FolderInput className="size-4" /> Import a shared link
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setPortalSyncOpen(true)}
                    className="text-slate-200 focus:bg-slate-800 focus:text-white"
                  >
                    <RefreshCw className="size-4" /> Sync from portals
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setImportOwnerLeadsOpen(true)}
                    className="text-slate-200 focus:bg-slate-800 focus:text-white"
                  >
                    <Users className="size-4" /> Import owner leads
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
      </div>

      {/* Stats Summary Panel */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {(
          [
            {
              key: 'all' as const,
              value: stats.activeTotal,
              label: 'Active Listings',
              icon: Building,
              iconClass: 'bg-slate-800 text-slate-400',
              hint:
                stats.total - stats.activeTotal > 0
                  ? `Listings not archived. ${stats.total - stats.activeTotal} archived ${stats.total - stats.activeTotal === 1 ? 'listing is' : 'listings are'} on the Archived tab.`
                  : 'Listings not archived.',
              pressed: tileFilter === 'all' && reviewTab === 'all',
              filterLabel: 'Show all active listings',
            },
            {
              key: 'showcased' as const,
              value: stats.published,
              label: 'Showcased Publicly',
              icon: Eye,
              iconClass: 'bg-primary/10 text-primary',
              hint: 'Properties currently visible to clients on your public Showcase portal. Click to show only these.',
              pressed: tileFilter === 'showcased',
              filterLabel: 'Show only showcased listings',
            },
            {
              key: 'available' as const,
              value: stats.available,
              label: 'Available Units',
              icon: CheckCircle,
              iconClass: 'bg-green-500/10 text-green-400',
              hint: 'Active property listings that are currently available for purchase or lease. Click to show only these.',
              pressed: tileFilter === 'available',
              filterLabel: 'Show only available listings',
            },
            {
              key: 'closed' as const,
              value: stats.soldOrContract,
              label: 'Sold / Under Contract',
              icon: Tag,
              iconClass: 'bg-amber-500/10 text-amber-400',
              hint: 'Properties that have been sold or are currently locked under a contract. Click to show only these.',
              pressed: tileFilter === 'closed',
              filterLabel: 'Show only sold or under-contract listings',
            },
            {
              key: 'attention' as const,
              value: attention.listings,
              label: 'Needs attention',
              icon: CircleAlert,
              iconClass:
                attention.listings > 0
                  ? 'bg-rose-500/10 text-rose-400'
                  : 'bg-slate-800 text-slate-400',
              hint: attentionHint(attention),
              pressed: tileFilter === 'attention',
              filterLabel: 'Show only listings that need attention',
            },
          ] as const
        ).map((tile) => (
          <div
            key={tile.key}
            className={`relative flex items-center rounded-xl border bg-slate-900 transition-colors ${
              tile.pressed
                ? 'border-primary/60 ring-primary/20 ring-1'
                : 'border-slate-800 hover:border-slate-700'
            }`}
          >
            <button
              type="button"
              onClick={() => selectTile(tile.key)}
              aria-pressed={tile.pressed}
              aria-label={tile.filterLabel}
              className="flex flex-1 cursor-pointer items-center gap-4 p-4 text-left"
            >
              <div
                className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${tile.iconClass}`}
              >
                <tile.icon className="size-5" />
              </div>
              <div>
                <div className="text-2xl font-bold text-white">
                  <AnimatedCounter value={tile.value} />
                </div>
                <div className="text-xs font-medium text-slate-400">
                  {tile.label}
                </div>
                {tile.pressed && tile.key !== 'all' && (
                  <div className="text-primary mt-0.5 text-[11px] font-semibold">
                    Filtering list · click to clear
                  </div>
                )}
              </div>
            </button>
            <div className="absolute top-2 right-2">
              <InfoHint text={tile.hint} />
            </div>
          </div>
        ))}
      </div>

      <PortalDriftPanel />

      {/* Filters */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/60">
        <div className="flex items-center gap-1 border-b border-slate-800 px-2">
          <button
            type="button"
            onClick={() => selectReviewTab('all')}
            className={`border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${
              reviewTab === 'all'
                ? 'border-primary text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            All Listings
          </button>
          <button
            type="button"
            onClick={() => selectReviewTab('review')}
            className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${
              reviewTab === 'review'
                ? 'border-primary text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Review
            {stats.pendingReview > 0 && (
              <span className="rounded-full bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-bold text-purple-300">
                {stats.pendingReview}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => selectReviewTab('archived')}
            className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${
              reviewTab === 'archived'
                ? 'border-primary text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Archive className="size-3.5" />
            Archived
            {archivedCount > 0 && (
              <span className="rounded-full bg-slate-700/60 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
                {archivedCount}
              </span>
            )}
          </button>

          {/* Listing party — who the listing belongs to. 'Owner' is
            owner-direct, WhatsApp and web self-listings included;
            'Agent' is co-broked stock referred by an outside agent
            (owner_contact_id holds the referring agent's card). */}
          <div className="ml-4 hidden items-center gap-1 pb-1.5 sm:flex">
            {sourcePills.map(({ value, label, count }) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setSourceFilter(value);
                  setPage(0);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  sourceFilter === value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
                {statsReady ? ` (${count})` : ''}
              </button>
            ))}
            {noOwnerContactPill}
            {rentalIncomePill}
          </div>

          <div className="ml-auto flex items-center gap-1 pb-1.5">
            {[
              {
                value: 'grid' as const,
                icon: LayoutGrid,
                label: t('inventory.listView'),
              },
              {
                value: 'table' as const,
                icon: Rows3,
                label: t('inventory.tableView'),
              },
              {
                value: 'map' as const,
                icon: MapIcon,
                label: t('inventory.mapView'),
              },
            ].map(({ value, icon: Icon, label }) => (
              <button
                key={value}
                type="button"
                aria-label={label}
                title={label}
                onClick={() => setView(value)}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  view === value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="size-4" />
              </button>
            ))}
          </div>
        </div>

        {/* Search Bar — inline on md+; on mobile it lives behind the
          floating lens button below so it costs no vertical space. */}
        <div className="hidden space-y-3 p-4 md:block">
          <div className="flex flex-col gap-3 md:flex-row">
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              <Input
                clearable={false}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="e.g. residential properties > 10 Cr, 3 BHK villa"
                className="h-9 border-slate-700 bg-slate-800 pr-9 pl-9 text-white placeholder:text-slate-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={clearSearchQuery}
                  aria-label="Clear inventory search query"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <div className="w-full md:w-80">
              <LocalityAutocomplete
                value={locationText}
                onChange={(text) => {
                  setLocationText(text);
                  // Clearing/retyping the text drops the active place filter
                  if (pickedPlace && text !== pickedPlace.name)
                    setPickedPlace(null);
                }}
                onPick={(place) => {
                  setNearMe(null);
                  setPickedPlace(place);
                  setLocationText(place.name);
                  setRadiusKm(DEFAULT_LOCALITY_RADIUS_KM);
                }}
                placeholder="Filter by locality (Google Maps)"
              />
            </div>
            <button
              type="button"
              onClick={handleNearMe}
              disabled={locating}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                nearMe
                  ? 'border-primary/50 bg-primary/15 text-primary'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              {locating ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <LocateFixed className="size-3.5" />
              )}
              {t('inventory.nearMe')}
            </button>
            <Select
              value={locationSortLocked ? NEAREST_SORT_KEY : sort.key}
              items={sortItems}
              disabled={locationSortLocked}
              onValueChange={(value) => {
                const next = String(value);
                if (next !== sort.key && next !== NEAREST_SORT_KEY)
                  setSort(propertySortByKey(next));
                setPage(0);
              }}
            >
              <SelectTrigger
                aria-label="Sort listings"
                title={
                  locationSortLocked
                    ? 'Ordered by distance while a location filter is on. Clear the location to sort another way.'
                    : undefined
                }
                className="h-9 w-full border-slate-700 bg-slate-800 text-xs font-semibold text-white disabled:opacity-60 md:w-52"
              >
                <span className="font-normal text-slate-400">Sort:</span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-slate-700 bg-slate-900 text-slate-200">
                {sortItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {(pickedPlace || nearMe) && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">
                {pickedPlace ? (
                  <>
                    Showing matches in{' '}
                    <span className="font-semibold text-white">
                      {pickedPlace.name}
                    </span>{' '}
                    first, then by distance within
                  </>
                ) : (
                  <>{t('inventory.nearYou')}</>
                )}
              </span>
              {[2, 5, 10, 25].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRadiusKm(r)}
                  className={`rounded-full border px-2 py-0.5 font-semibold transition-colors ${
                    radiusKm === r
                      ? 'bg-primary/15 border-primary/50 text-primary'
                      : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r} km
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPickedPlace(null);
                  setNearMe(null);
                  setLocationText('');
                }}
                className="ml-1 rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 font-semibold text-slate-400 hover:text-white"
              >
                Clear ✕
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile: the listing-party pills live on their own row — the
          tab bar has no horizontal room for them at 360px. */}
      <div className="flex flex-wrap items-center gap-1 sm:hidden">
        {sourcePills.map(({ value, label, count }) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setSourceFilter(value);
              setPage(0);
            }}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              sourceFilter === value
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
            {statsReady ? ` (${count})` : ''}
          </button>
        ))}
        {noOwnerContactPill}
        {rentalIncomePill}
      </div>

      {/* Mobile: active-filter summary chip row (visible while the
          overlay is closed, so an applied filter is never invisible). */}
      {(debouncedSearch.trim() || pickedPlace || nearMe) &&
        !mobileSearchOpen && (
          <div className="flex flex-wrap items-center gap-2 text-xs md:hidden">
            {debouncedSearch.trim() && (
              <button
                type="button"
                onClick={() => setMobileSearchOpen(true)}
                className="border-primary/40 bg-primary/10 max-w-[60vw] cursor-pointer truncate rounded-full border px-2.5 py-1 font-semibold text-white"
              >
                &ldquo;{debouncedSearch.trim()}&rdquo;
              </button>
            )}
            {pickedPlace && (
              <button
                type="button"
                onClick={() => setMobileSearchOpen(true)}
                className="border-primary/40 bg-primary/10 max-w-[40vw] cursor-pointer truncate rounded-full border px-2.5 py-1 font-semibold text-white"
              >
                📍 {pickedPlace.name} · {radiusKm} km
              </button>
            )}
            {nearMe && (
              <span className="border-primary/40 bg-primary/10 rounded-full border px-2.5 py-1 font-semibold text-white">
                📍 {t('inventory.nearMe')} · {radiusKm} km
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPickedPlace(null);
                setNearMe(null);
                setLocationText('');
              }}
              className="cursor-pointer rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-slate-400"
            >
              Clear ✕
            </button>
          </div>
        )}

      {/* Mobile: floating lens — fixed, so it's reachable at any scroll
          depth. Sits above the global AI FAB in the corner. */}
      <button
        type="button"
        aria-label="Search inventory"
        onClick={() => setMobileSearchOpen(true)}
        className={`fixed right-4 bottom-24 z-40 flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-900/95 text-slate-200 shadow-lg shadow-slate-950/50 backdrop-blur transition-transform active:scale-95 md:hidden ${
          mobileSearchOpen ? 'hidden' : ''
        }`}
      >
        <Search className="size-5" />
        {(debouncedSearch.trim() || pickedPlace) && (
          <span className="bg-primary absolute top-1 right-1 h-2.5 w-2.5 rounded-full border border-slate-900" />
        )}
      </button>

      {/* Mobile: search panel — in-flow and sticky, NOT an overlay, so
          the result list stays visible and live-updates while typing. */}
      {mobileSearchOpen && (
        <div className="sticky top-2 z-40 md:hidden">
          <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-900/95 p-4 shadow-xl shadow-slate-950/60 backdrop-blur">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider text-slate-400 uppercase">
                Search inventory
              </span>
              <button
                type="button"
                aria-label="Close search"
                onClick={() => setMobileSearchOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              <Input
                clearable={false}
                autoFocus
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="e.g. residential properties > 10 Cr"
                className="h-10 border-slate-700 bg-slate-800 pr-9 pl-9 text-white placeholder:text-slate-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={clearSearchQuery}
                  aria-label="Clear mobile inventory search query"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <LocalityAutocomplete
                  value={locationText}
                  onChange={(text) => {
                    setLocationText(text);
                    if (pickedPlace && text !== pickedPlace.name)
                      setPickedPlace(null);
                  }}
                  onPick={(place) => {
                    setNearMe(null);
                    setPickedPlace(place);
                    setLocationText(place.name);
                    setRadiusKm(DEFAULT_LOCALITY_RADIUS_KM);
                  }}
                  placeholder="Filter by locality (Google Maps)"
                />
              </div>
              <button
                type="button"
                aria-label="Near me"
                onClick={handleNearMe}
                disabled={locating}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  nearMe
                    ? 'border-primary/50 bg-primary/15 text-primary'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
              >
                {locating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <LocateFixed className="size-4" />
                )}
              </button>
            </div>
            {(pickedPlace || nearMe) && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Within</span>
                {[2, 5, 10, 25].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRadiusKm(r)}
                    className={`rounded-full border px-2 py-0.5 font-semibold transition-colors ${
                      radiusKm === r
                        ? 'bg-primary/15 border-primary/50 text-primary'
                        : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {r} km
                  </button>
                ))}
              </div>
            )}
            <div className="flex justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPickedPlace(null);
                  setNearMe(null);
                  setLocationText('');
                }}
                className="cursor-pointer px-2 py-1.5 text-xs font-semibold text-slate-400 hover:text-white"
              >
                Clear all
              </button>
              <Button
                size="sm"
                onClick={() => setMobileSearchOpen(false)}
                className="bg-primary hover:bg-primary/90 text-primary-foreground h-8 cursor-pointer px-4 text-xs font-bold"
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid / Map View */}
      {view === 'map' ? (
        <PropertyMapView
          properties={mapQuery.data?.data ?? []}
          loading={mapQuery.isPending && !mapQuery.isError}
          total={mapQuery.data?.pagination?.total ?? null}
          loadFailed={mapQuery.isError && !mapQuery.data}
          onRetry={() => void mapQuery.refetch()}
          retrying={mapQuery.isFetching}
          center={
            nearMe ??
            (pickedPlace
              ? {
                  latitude: pickedPlace.latitude,
                  longitude: pickedPlace.longitude,
                }
              : null)
          }
          onOpen={handleViewClick}
          currency={currency}
        />
      ) : (
        <>
          <BulkTagBar
            selectedIds={selectedForTagging}
            onClear={() => setSelectedForTagging([])}
            onTagged={() => {
              setSelectedForTagging([]);
              refreshInventory();
            }}
            onShare={() => {
              if (selectedForTagging.length > 25) {
                toast.error(
                  'Choose no more than 25 properties for one shortlist'
                );
                return;
              }
              setShowcaseShareOpen(true);
            }}
          />

          {propertiesQuery.isError && !propertiesQuery.data ? (
            <LoadError
              what="your listings"
              onRetry={() => void propertiesQuery.refetch()}
              retrying={propertiesQuery.isFetching}
            />
          ) : view === 'table' ? (
            <PropertyTable
              properties={properties}
              loading={loading}
              sort={sort}
              sortLocked={locationSortLocked}
              onSort={(field) => {
                setSort(nextColumnSort(sort, field));
                setPage(0);
              }}
              onApprove={handleApprove}
              onReject={handleReject}
              selectedIds={selectedForTagging}
              onToggleSelected={(id) =>
                setSelectedForTagging((prev) =>
                  prev.includes(id)
                    ? prev.filter((x) => x !== id)
                    : [...prev, id]
                )
              }
              onView={handleViewClick}
              onEdit={handleEditClick}
              onDuplicate={handleDuplicateClick}
              onDelete={handleDeleteClick}
              onArchive={handleArchive}
              onFlyer={handleFlyerClick}
              onPromote={META_ADS_ENABLED ? handlePromoteClick : undefined}
              onEmailShare={handleEmailShareClick}
              onPortals={handlePortalsClick}
              onShare={handleShareClick}
              onMatches={(property) => handleViewClick(property, 'matches')}
              matchCounts={matchCounts}
              importCounts={importCounts}
              canEdit={canEdit}
              currency={currency}
              emptyState={listEmptyState}
            />
          ) : (
            <PropertyList
              selectedIds={selectedForTagging}
              onToggleSelected={(id) =>
                setSelectedForTagging((prev) =>
                  prev.includes(id)
                    ? prev.filter((x) => x !== id)
                    : [...prev, id]
                )
              }
              properties={properties}
              loading={loading}
              onView={handleViewClick}
              onEdit={handleEditClick}
              onDuplicate={handleDuplicateClick}
              onDelete={handleDeleteClick}
              onTogglePublish={handleTogglePublish}
              onToggleStar={handleToggleStar}
              onPortals={handlePortalsClick}
              portalBadges={portalBadges}
              adStatuses={adStatuses}
              gateStats={gateStats}
              onGateRequests={setGateRequestsProperty}
              canEdit={canEdit}
              onFlyer={handleFlyerClick}
              onPromote={META_ADS_ENABLED ? handlePromoteClick : undefined}
              onShare={handleShareClick}
              onMatches={(property) => handleViewClick(property, 'matches')}
              matchCounts={matchCounts}
              importCounts={importCounts}
              onEmailShare={handleEmailShareClick}
              onApprove={handleApprove}
              onReject={handleReject}
              onArchive={handleArchive}
              currency={currency}
              emptyState={listEmptyState}
            />
          )}
        </>
      )}

      {/* Add / Edit Form Modal */}
      <PropertyForm
        open={formOpen}
        onOpenChange={handleFormOpenChange}
        property={selectedProperty}
        onSaved={() => refreshInventory()}
        viewOnly={formViewOnly}
        initialTab={formInitialTab}
      />

      {/* Import Shared Property Dialog */}
      <ImportSharedDialog
        open={importSharedOpen}
        onOpenChange={setImportSharedOpen}
        onImported={() => refreshInventory()}
      />

      {/* Flyer Creator Dialog */}
      <FlyerCreatorDialog
        open={flyerOpen}
        onOpenChange={setFlyerOpen}
        property={flyerProperty}
        onSaved={() => refreshInventory()}
      />

      {/* Promote (Meta Ads) Dialog */}
      {META_ADS_ENABLED && (
        <PromotePropertyDialog
          open={promoteOpen}
          onOpenChange={setPromoteOpen}
          property={promoteProperty}
        />
      )}

      {/* Share Property Dialog */}
      <PropertyShareDialog
        open={shareOpen}
        onOpenChange={handleShareOpenChange}
        property={shareProperty}
        openListingAudience={searchParams?.get('shareAudience') === '1'}
        preSelectedContactId={
          sharePickedContactIds.length === 1
            ? sharePickedContactIds[0]
            : undefined
        }
        preSelectedContactIds={sharePickedContactIds}
        onSaved={() => refreshInventory()}
        onPromote={META_ADS_ENABLED ? handlePromoteClick : undefined}
      />

      {/* Share via Email Dialog */}
      <PropertyEmailShareDialog
        open={emailShareOpen}
        onOpenChange={setEmailShareOpen}
        property={emailShareProperty}
      />

      {/* Who asked for a confidential listing, and who can still open
          it. Revoking here is the action the card's counts imply. */}
      {gateRequestsProperty && (
        <GateRequestsDrawer
          property={gateRequestsProperty}
          onClose={() => setGateRequestsProperty(null)}
          onChanged={() =>
            queryClient.invalidateQueries({
              queryKey: ['inventory', 'gate-stats', accountId],
            })
          }
        />
      )}

      {/* Post to Portals Dialog */}
      <PortalPostDialog
        open={portalOpen}
        onOpenChange={handlePortalOpenChange}
        property={portalProperty}
        currency={currency}
        onSaved={refreshInventory}
      />

      {/* Portal Inventory Sync Dialog */}
      <PortalSyncDialog
        open={portalSyncOpen}
        onOpenChange={setPortalSyncOpen}
        onImported={refreshInventory}
      />

      <ImportOwnerLeadsDialog
        open={importOwnerLeadsOpen}
        onOpenChange={setImportOwnerLeadsOpen}
        onImported={refreshInventory}
      />

      {/* Share Showcase Portal Dialog */}
      <ShowcaseShareDialog
        key={
          showcaseShareOpen
            ? selectedForTagging.join(',') || 'showcase'
            : 'closed'
        }
        open={showcaseShareOpen}
        onOpenChange={setShowcaseShareOpen}
        accountId={accountId}
        showcaseSettings={showcaseSettings}
        activeSearch={debouncedSearch}
        activeSearchParams={showcaseSearch.params}
        activeSearchLabel={showcaseSearch.label}
        initialPickedIds={selectedForTagging}
      />

      {/* Delete Confirmation Modal */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="border-slate-700 bg-slate-900 text-slate-200 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-white">
              <Trash2 className="size-5 text-red-500" />
              Delete Property Listing
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-white">
                &quot;{deleteTarget?.title}&quot;
              </span>
              ? This action is permanent and cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="border-t border-slate-700 bg-slate-900 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteConfirmOpen(false)}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={deleting}
              onClick={handleDeleteConfirm}
              className="bg-red-600 font-medium text-white hover:bg-red-700"
            >
              {deleting && <Loader2 className="mr-2 size-4 animate-spin" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pagination */}
      {view !== 'map' && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-800 pt-4">
          <p className="text-xs text-slate-500">
            Showing {page * 25 + 1}-{Math.min((page + 1) * 25, totalCount)} of{' '}
            {totalCount}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
              className="border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="px-2 text-xs text-slate-400">
              Page {page + 1} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => p + 1)}
              className="border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
