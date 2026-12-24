'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  startTransition,
  useState,
  useMemo,
  useEffect,
  useRef,
  useCallback,
} from 'react';
import ReactDOM from 'react-dom';
import { storagePublicUrl } from '@/lib/storage/url';
import {
  documentDisplayName,
  parsePropertyDocuments,
} from '@/lib/inventory/documents';
import { createShowcaseTracker } from '@/lib/pulse/tracker';
import {
  startShowcasePixel,
  stopShowcasePixel,
  trackShowcasePageChange,
  trackShowcasePixel,
} from '@/lib/marketing/meta-pixel';
import { getShowcaseSessionKey } from '@/lib/pulse/session-key';
import { INTERNAL_VIEW_STORAGE } from '@/lib/pulse/internal-view';
import {
  REFERRAL_CLOSED_MESSAGE,
  enquiryRefSuffix,
} from '@/lib/showcase/enquiry-ref';
import { propertyMapPin } from '@/lib/maps/map-links';
import { toast } from 'sonner';
import { CATEGORY_SUBTYPES } from '@/lib/search-parser';
import {
  filterPropertiesBySearch,
  selectPinnedProperties,
} from '@/lib/inventory/search-filter';
import { propertyEarnsRent } from '@/lib/inventory/earns-rent';
import { RENTAL_INCOME_LABEL } from '@/lib/inventory/list-scope';
import {
  Search,
  MapPin,
  Loader2,
  LocateFixed,
  BedDouble,
  Bath,
  Maximize2,
  Building,
  Phone,
  MessageCircle,
  X,
  ChevronLeft,
  ChevronRight,
  Filter,
  ArrowUpDown,
  FileText,
  Calendar,
  Send,
  CheckCircle,
  Share2,
  Bell,
  Home,
  Play,
  Download,
  Bookmark,
  BookmarkCheck,
  FolderInput,
  UserPlus,
  AlertTriangle,
  IndianRupee,
} from 'lucide-react';
import type {
  Property,
  ShowcaseSettings,
  AgencyService,
  AgencyArticle,
} from '@/types';
import { BRANDING } from '@/config/branding';
import {
  OWN_PORTAL_LINK_LABEL,
  ownPortalSignupUrl,
} from '@/lib/showcase/own-portal-link';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PriceHint } from '@/components/ui/price-hint';
import { Textarea } from '@/components/ui/textarea';
import { ShowcaseLeadBot } from '@/components/showcase/showcase-lead-bot';
import { TeaserGate } from '@/components/showcase/teaser-gate';
import {
  AddToInventory,
  useShowcaseImportViewers,
} from '@/components/showcase/add-to-inventory';
import {
  PropertyRatingBar,
  HIGH_INTEREST_RATING,
} from '@/components/showcase/property-rating-bar';
import { ArticlesSection } from '@/components/showcase/articles-section';
import { readStored, removeStored, writeStored } from '@/lib/safe-storage';
import {
  LISTINGS_PER_BATCH,
  availableFirst,
  catalogueOverview,
  newestFirst,
  type CatalogueOverview,
} from '@/lib/showcase/first-screen';
import {
  locationCandidates,
  matchesSelectedLocation,
} from '@/lib/showcase/location-search';
import {
  SHOWCASE_NEARBY_RADIUS_KM,
  type NearbyMatch,
} from '@/lib/showcase/nearby-search';
import { showcaseCardMotion } from '@/lib/showcase/card-motion';
import {
  DEFAULT_SHOWCASE_STYLE,
  isAgencyShowcaseDesign,
  type ShowcaseStyle,
} from '@/lib/showcase/style';
import { useBatchedList } from '@/hooks/useBatchedList';
import { useShowcaseShortlist } from '@/hooks/useShowcaseShortlist';
import {
  listingAvailabilityNotice,
  listingStatusInquiryLine,
} from '@/lib/inventory/listing-status';
import { ListingStatusStamp } from '@/components/showcase/listing-status-stamp';
import { ShowcaseShortlist } from '@/components/showcase/showcase-shortlist';
import { VisitorCapturePrompt } from '@/components/showcase/visitor-capture-prompt';
import {
  GATE_VIEWS_KEY,
  SHARED_ARRIVAL_KEY,
  VISITOR_CAPTURE_DISMISSED_KEY,
  arrivedOnSharedLink,
  hasVisitorIdentity,
  isListingGated,
  isShareGated,
  parseGateViews,
  recordGateView,
  shouldOfferBrowsingCapture,
  visitorInquiryMessage,
  type VisitorInquiryIntent,
} from '@/lib/showcase/visitor-capture';
import {
  DealFloorBoard,
  DealFloorHero,
  DealFloorKinds,
  DealFloorRefine,
  type DealFloorChip,
} from '@/components/showcase/deal-floor-sections';
import { PlotFace } from '@/components/showcase/plot-face';
import {
  dealFloorKindTypes,
  listedThisWeek,
  withinBudget,
} from '@/lib/showcase/deal-floor';
import './showcase-designs.css';
import { formatCurrency } from '@/lib/format/currency';
import { ListingPhoto } from '@/components/showcase/listing-photo';
import {
  fullWidthPhotoSizes,
  listingPhotoSrcSet,
} from '@/lib/storage/photo-sizes';

const DETAIL_PHOTO_SIZES = fullWidthPhotoSizes(
  '(max-width: 1023px) 100vw, 448px'
);
const CARD_PHOTO_SIZES = fullWidthPhotoSizes('50vw');

const AskPropertyChat = dynamic(() =>
  import('@/components/showcase/ask-property-chat').then(
    (module) => module.AskPropertyChat
  )
);
const SimilarProperties = dynamic(() =>
  import('@/components/showcase/similar-properties').then(
    (module) => module.SimilarProperties
  )
);
const VisitorGate = dynamic(() =>
  import('@/components/showcase/visitor-gate').then(
    (module) => module.VisitorGate
  )
);
const ShareGate = dynamic(() =>
  import('@/components/showcase/share-gate').then((module) => module.ShareGate)
);
const ShowcaseMap = dynamic(() =>
  import('@/components/showcase/showcase-map').then(
    (module) => module.ShowcaseMap
  )
);
const QuickPicksDeck = dynamic(() =>
  import('@/components/showcase/quick-picks-deck').then(
    (module) => module.QuickPicksDeck
  )
);
const ServicesSection = dynamic(() =>
  import('@/components/showcase/services-section').then(
    (module) => module.ServicesSection
  )
);

// Dwell-time cap for Pulse view_property events — a tab left open in the
// background must not report hours of "viewing".
const MAX_DWELL_MS = 30 * 60 * 1000;

// How long a visitor must dwell on a property's detail modal before we
// nudge them to rate it.
const RATING_NUDGE_DELAY_MS = 7000;

const NO_IDS: string[] = [];

const trackPixelEvent = trackShowcasePixel;

interface ShowcaseViewProps {
  /** The whole catalogue, or only the first screen of it when `catalogue`
   *  carries the rest. */
  properties: Property[];
  /** Every listing, streamed in behind the first paint. */
  catalogue?: Promise<Property[]>;
  /** Totals and picks worked out from the whole catalogue on the server;
   *  always sent with `catalogue`. */
  overview?: CatalogueOverview;
  settings: ShowcaseSettings | null;
  accountId: string;
  /** The brokerage name (`accounts.name`), shown as the site title. */
  siteName?: string | null;
  referrerContactId?: string;
  /** The URL carried a ref that resolved to a contact or an agent: the
   *  visit came through that person's link. referrerContactId alone does
   *  not say so, because the page also infers it from the listing's agent. */
  referredByLink?: boolean;
  referrerPhone?: string;
  /** The Engine's own WhatsApp number (migration 268). When present it
   *  takes the enquiry taps, so they land in the shared inbox instead
   *  of on a personal mobile — see enquiryWhatsAppPhone below. */
  engineWhatsAppPhone?: string | null;
  initialPropertyId?: string;
  initialCategory?: string;
  /** ?mode=view (legacy: agent) resolved on the server so the first paint is already the clean listing view. */
  initialAgentMode?: boolean;
  /** The server withheld buyers-only listings from this viewer (agent
   *  view, or a visitor the link names as an Agent contact); the nearby
   *  and similar lookups must withhold them too. */
  agentAudience?: boolean;
  /** Sender opted to offer account onboarding and an attributed inventory copy. */
  initialOnboardOffer?: boolean;
  /** Contact id from per-contact share links (?v=…) — Showcase Pulse
   *  attribution only, never filters the catalog. */
  visitorRef?: string;
  /** Share-instance token from generic shares (?s=…) — labels which
   *  share a visit came from in Pulse. */
  shareId?: string;
  /** The listings the share instance pinned, resolved server-side from
   *  ?s=; opens the catalog on exactly those, as ?ids= does. */
  initialIds?: string[];
  /** Share-grant token (?g=…), already verified server-side. Doubles as
   *  the credential the guarded-photo proxy checks on every fetch. */
  shareGrantToken?: string;
  sellerPageSlug?: string;
  /** Destination landing pages override the hero copy. */
  hero?: {
    title: string;
    highlight: string;
    subtitle: string;
    badges?: string[];
  };
  /** Project facts (builder, amenities, gallery) — set only on
   *  /projects/[slug] pages, where every listing shares one building. */
  projectInfo?: {
    builder?: string | null;
    description?: string | null;
    amenities?: string[];
    images?: string[];
  } | null;
  projectId?: string;
  /** Accent theme applied when the URL has no ?theme= override. */
  initialTheme?: string;
  /** Destination pages pre-filter the catalog server-side — filters saved
   *  from the main showcase must not leak in (a stale search would zero
   *  the results), nor destination browsing leak back out. */
  disableSavedState?: boolean;
  services?: AgencyService[];
  articles?: AgencyArticle[];
  showcaseStyle?: ShowcaseStyle;
  /** Class from next/font that sets the Deal Floor design's font
   *  variables; the page supplies it so the client bundle never
   *  imports next/font itself. */
  designFontClassName?: string;
  showcase3dEnabled?: boolean;
}

/** Resolve the share-link target so the detail modal is part of the server render. */
function findInitialProperty(
  properties: Property[],
  initialPropertyId?: string
): Property | null {
  if (!initialPropertyId) return null;
  return (
    properties.find(
      (p) =>
        p.id === initialPropertyId ||
        (p.property_code &&
          p.property_code.toLowerCase() === initialPropertyId.toLowerCase())
    ) || null
  );
}

export function ShowcaseView({
  properties: firstProperties,
  catalogue,
  overview: serverOverview,
  settings,
  accountId,
  siteName: siteNameProp,
  referrerContactId,
  referredByLink = false,
  referrerPhone,
  engineWhatsAppPhone,
  initialPropertyId,
  initialCategory,
  initialAgentMode = false,
  agentAudience = false,
  initialOnboardOffer = false,
  visitorRef,
  shareId,
  initialIds,
  shareGrantToken,
  sellerPageSlug,
  hero,
  projectInfo,
  projectId,
  initialTheme,
  disableSavedState = false,
  services = [],
  articles = [],
  showcaseStyle = DEFAULT_SHOWCASE_STYLE,
  designFontClassName,
  showcase3dEnabled = false,
}: ShowcaseViewProps) {
  const [streamed, setStreamed] = useState<{
    source: Promise<Property[]>;
    properties: Property[] | null;
  } | null>(null);
  useEffect(() => {
    if (!catalogue) return;
    let current = true;
    catalogue.then(
      (rows) => {
        if (!current) return;
        startTransition(() =>
          setStreamed({ source: catalogue, properties: rows })
        );
      },
      () => {
        if (current) setStreamed({ source: catalogue, properties: null });
      }
    );
    return () => {
      current = false;
    };
  }, [catalogue]);
  const arrived = streamed?.source === catalogue ? streamed : null;
  const properties = arrived?.properties ?? firstProperties;
  const catalogueReady = !catalogue || Boolean(arrived?.properties);
  const catalogueFailed = arrived?.properties === null;
  const shortlistable = useMemo(
    () => properties.filter((p) => !listingAvailabilityNotice(p.status)),
    [properties]
  );
  const shortlist = useShowcaseShortlist(
    accountId,
    shortlistable,
    catalogueReady
  );
  const toggleShortlist = (id: string) => {
    const adding = !shortlist.ids.includes(id);
    if (adding && shortlist.full) {
      shortlist.toggle(id);
      return;
    }
    shortlist.toggle(id);
    trackerRef.current?.track('shortlist', id, {
      action: adding ? 'add' : 'remove',
    });
  };
  const clearShortlist = () => {
    shortlist.ids.forEach((id) =>
      trackerRef.current?.track('shortlist', id, { action: 'remove' })
    );
    shortlist.clear();
  };
  const agencyDesign = isAgencyShowcaseDesign(showcaseStyle);
  const dealFloor = showcaseStyle === 'deal-floor';
  const motionEnabled = showcase3dEnabled && !agencyDesign;
  const [mapView, setMapView] = useState(false);
  const [mapPanelOpen, setMapPanelOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  // A curated share (?ids=) pins the catalog to exactly the listings the
  // agent hand-picked, in their order, ignoring saved filters.
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [locationQuery, setLocationQuery] = useState('');
  const [nearbySearch, setNearbySearch] = useState<{
    label: string;
    results: NearbyMatch[];
  } | null>(null);
  const [nearbyPending, setNearbyPending] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);

  // ── Showcase Pulse tracking (fire-and-forget beacons) ──────────
  // One tracker per page load; 'open' fires once on mount, property
  // views are tracked with dwell time when the detail modal closes or
  // switches. Failures are swallowed inside the tracker — engagement
  // analytics must never affect the visitor experience.
  const trackerRef = useRef<ReturnType<typeof createShowcaseTracker> | null>(
    null
  );
  const viewStartRef = useRef<{ propertyId: string; at: number } | null>(null);
  // Mirror of selectedProperty?.id for the mount-only listeners below.
  const selectedPropertyIdRef = useRef<string | null>(null);
  useEffect(() => {
    trackerRef.current = createShowcaseTracker(
      accountId,
      visitorRef,
      shareId,
      sellerPageSlug
    );
    trackerRef.current.track(
      'open',
      undefined,
      projectId ? { project_id: projectId } : undefined
    );
    const tracker = trackerRef.current;

    // Share links open with the detail modal already up, so the most
    // common visit — open link, look, close tab — never transitions
    // selectedProperty. Emit the in-progress view when the page hides,
    // or that view (and its dwell time) is lost entirely.
    const emitPendingView = () => {
      const pending = viewStartRef.current;
      if (!pending) return;
      viewStartRef.current = null;
      tracker.track('view_property', pending.propertyId, {
        duration_ms: Math.min(Date.now() - pending.at, MAX_DWELL_MS),
      });
      tracker.flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        emitPendingView();
      } else if (selectedPropertyIdRef.current && !viewStartRef.current) {
        // Tab came back with the modal still open — restart the dwell
        // clock so continued viewing counts as a fresh view.
        viewStartRef.current = {
          propertyId: selectedPropertyIdRef.current,
          at: Date.now(),
        };
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', emitPendingView);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', emitPendingView);
      emitPendingView();
      tracker.flush();
    };
    // Mount-only by design: accountId/visitorRef/shareId are fixed per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dynamic Theme Resolver
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlParams = new URLSearchParams(window.location.search);
    const urlTheme = urlParams.get('theme');
    const resolvedTheme =
      urlTheme || initialTheme || settings?.theme || 'violet';

    const validThemes = [
      'violet',
      'emerald',
      'cobalt',
      'amber',
      'rose',
      'verdant',
    ];
    if (validThemes.includes(resolvedTheme)) {
      document.documentElement.dataset.theme = resolvedTheme;
    }
  }, [settings?.theme, initialTheme]);

  const [selectedType, setSelectedType] = useState('All');
  const [maxBudget, setMaxBudget] = useState<number | null>(null);
  const [recentOnly, setRecentOnly] = useState(false);
  const [rentalIncomeOnly, setRentalIncomeOnly] = useState(false);
  const [nearOpen, setNearOpen] = useState(false);
  const [deckMode, setDeckMode] = useState(false);
  const [shortlistOpenRequest, setShortlistOpenRequest] = useState(0);
  const [selectedListingType, setSelectedListingType] = useState<
    'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit'
  >('All');
  const [minBeds, setMinBeds] = useState('All');
  const [sortBy, setSortBy] = useState('newest');
  // Share links (?property_id=...) render with the detail modal already open —
  // it's part of the server HTML, so the visitor never sees the grid flash
  // before the property appears.
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(
    () => findInitialProperty(properties, initialPropertyId)
  );
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  // Detail-modal gallery: the listing video rides the photo carousel as
  // the last slide (index = images.length) instead of its own panel.
  // Prefer the unlisted YouTube copy (adaptive streaming, zero delivery
  // cost); fall back to the storage-hosted MP4.
  // Guarded photos join the detail carousel behind the public ones when
  // a share grant opened them. Only their count travels — each is
  // fetched back through the proxy, which re-checks the token. They stay
  // out of the grid cards and the hero preload: a guarded facade must
  // not become a listing's cover photo.
  const detailImages = useMemo(() => {
    const publicImages = (selectedProperty?.images ?? []).map(storagePublicUrl);
    if (!selectedProperty?.private_images_revealed || !shareGrantToken) {
      return publicImages;
    }
    const guardedCount = selectedProperty.private_images_count ?? 0;
    return [
      ...publicImages,
      ...Array.from(
        { length: guardedCount },
        (_, i) => `/api/public/share-grant/${shareGrantToken}/image/${i}`
      ),
    ];
  }, [
    selectedProperty?.images,
    selectedProperty?.private_images_revealed,
    selectedProperty?.private_images_count,
    shareGrantToken,
  ]);
  const detailYouTubeId =
    selectedProperty?.youtube_status === 'ready'
      ? selectedProperty.youtube_video_id
      : null;
  const detailVideoUrl =
    selectedProperty?.video_status === 'ready'
      ? storagePublicUrl(selectedProperty.video_url)
      : null;
  const detailHasVideo = Boolean(detailYouTubeId || detailVideoUrl);
  // Only ever populated when the link carried a share grant that
  // revealed documents — the public payload omits them otherwise.
  const grantedDocuments = useMemo(
    () => parsePropertyDocuments(selectedProperty?.documents),
    [selectedProperty?.documents]
  );
  const detailMediaCount = detailImages.length + (detailHasVideo ? 1 : 0);
  const isVideoSlide = detailHasVideo && activeImageIdx >= detailImages.length;
  const detailTouchXRef = useRef<number | null>(null);
  const selectedAvailabilityNotice = listingAvailabilityNotice(
    selectedProperty?.status,
    selectedProperty?.listing_type
  );

  const selectedPropertyId = selectedProperty?.id ?? null;

  // ?mode=view (legacy: agent): clean listing detail view (no forms, buttons, or document requests)
  const [isAgentMode, setIsAgentMode] = useState(initialAgentMode);
  const agentLookups = isAgentMode || agentAudience;

  // A signed-in member of another brokerage can add the open listing to
  // their own inventory. One probe per page tells a signed-out visitor
  // apart; the rest never see the control.
  const [importViewerSignedOut, setImportViewerSignedOut] = useState(false);
  const markImportViewerSignedOut = useCallback(
    () => setImportViewerSignedOut(true),
    []
  );
  const catalogIds = useMemo(() => properties.map((p) => p.id), [properties]);
  const catalogIdSet = useMemo(() => new Set(catalogIds), [catalogIds]);
  const { offersImport } = useShowcaseImportViewers(
    catalogueReady ? catalogIds : NO_IDS,
    importViewerSignedOut,
    markImportViewerSignedOut
  );

  // Start fetching the share target's hero image from the document head,
  // before hydration and ahead of the grid's card images.
  const initialHeroUrl = selectedProperty?.images?.[0]
    ? storagePublicUrl(selectedProperty.images[0])
    : null;
  if (initialHeroUrl) {
    ReactDOM.preload(initialHeroUrl, {
      as: 'image',
      fetchPriority: 'high',
      imageSrcSet: listingPhotoSrcSet(initialHeroUrl),
      imageSizes: DETAIL_PHOTO_SIZES,
    });
  }
  const heroImageRef = useRef<HTMLImageElement>(null);
  const [heroSettled, setHeroSettled] = useState(!initialHeroUrl);
  const settleHero = useCallback(() => setHeroSettled(true), []);
  const awaitingHero = Boolean(selectedProperty) && activeImageIdx === 0;
  useEffect(() => {
    const hero = heroImageRef.current;
    if (!awaitingHero || !hero || hero.complete) settleHero();
  }, [awaitingHero, settleHero]);

  // Form states
  const [inquiryName, setInquiryName] = useState('');
  const [inquiryPhone, setInquiryPhone] = useState('');
  const [inquiryEmail, setInquiryEmail] = useState('');
  const [inquiryMessage, setInquiryMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  // Load visitor details and interests from localStorage
  const [visitorName, setVisitorName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [visitorEmail, setVisitorEmail] = useState('');
  const [interestStatus, setInterestStatus] = useState<
    Record<string, 'interested' | 'not_interested'>
  >({});

  // ── Property Ratings ───────────────────────────────────────────
  // A one-tap, anonymous 1–10 "how well does this fit?" score — the single
  // feedback control that replaced the separate Like and Interested
  // prompts. A mount fetch hydrates this session's earlier ratings so a
  // returning visitor sees their scores. Buyers only — hidden in agent mode.
  const [ratings, setRatings] = useState<
    Record<string, { rating: number; miss_reasons: string[] }>
  >({});
  const nudgedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (isAgentMode) return;
    const sessionKey = getShowcaseSessionKey();
    fetch(
      `/api/public/property-ratings?account_id=${accountId}&session_key=${sessionKey}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ratings) setRatings((prev) => ({ ...data.ratings, ...prev }));
      })
      .catch(() => {});
    // Mount-only: accountId is fixed per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const postRating = async (
    property: Property,
    rating: number,
    missReasons: string[]
  ) => {
    try {
      await fetch('/api/public/property-ratings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: accountId,
          property_id: property.id,
          session_key: getShowcaseSessionKey(),
          rating,
          miss_reasons: missReasons,
          ref: visitorRef || referrerContactId || undefined,
        }),
      });
    } catch {
      // Fire-and-forget: the optimistic UI keeps the visitor's score.
    }
  };

  // Document request states
  const [docReqOpen, setDocReqOpen] = useState(false);
  const [docReqName, setDocReqName] = useState('');
  const [docReqPhone, setDocReqPhone] = useState('');
  const [docReqEmail, setDocReqEmail] = useState('');
  const [docReqSubmitting, setDocReqSubmitting] = useState(false);
  const [docReqSuccess, setDocReqSuccess] = useState<string | null>(null); // property id that was requested

  // Location reveal request states
  const [locReqOpen, setLocReqOpen] = useState(false);
  const [locReqName, setLocReqName] = useState('');
  const [locReqPhone, setLocReqPhone] = useState('');
  const [locReqSubmitting, setLocReqSubmitting] = useState(false);
  const [locReqSuccess, setLocReqSuccess] = useState<string | null>(null); // property id that was requested

  const inquiryFormRef = useRef<HTMLDivElement | null>(null);
  const locationBlockRef = useRef<HTMLDivElement | null>(null);
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const [editingVisitor, setEditingVisitor] = useState(false);
  const [captureDismissed, setCaptureDismissed] = useState(false);
  const [showViewCapture, setShowViewCapture] = useState(false);
  const [ratingCaptureFor, setRatingCaptureFor] = useState<string | null>(null);
  const [captureSubmitting, setCaptureSubmitting] = useState(false);
  const [gateViewOrder, setGateViewOrder] = useState<string[]>([]);
  const [shareGateFor, setShareGateFor] = useState<Property | null>(null);
  const [shareGateSubmitting, setShareGateSubmitting] = useState(false);
  const [sharedArrival, setSharedArrival] = useState(true);
  const [internalView, setInternalView] = useState(false);

  // Co-broker re-share link states (agent mode)
  const [reshareOpen, setReshareOpen] = useState(false);
  const [reshareName, setReshareName] = useState('');
  const [resharePhone, setResharePhone] = useState('');
  const [reshareSubmitting, setReshareSubmitting] = useState(false);
  const [reshareLink, setReshareLink] = useState<string | null>(null);
  const [reshareCopied, setReshareCopied] = useState(false);

  const isStateLoadedRef = useRef(false);
  const pendingPropertyIdRef = useRef<string | null>(null);
  const listingDeckRef = useRef<HTMLDivElement>(null);
  const dealFloorAnchorRef = useRef<HTMLDivElement>(null);

  // 1. Client-side mount hook to load state from URL and localStorage (retained for 7 days)
  useEffect(() => {
    if (typeof window === 'undefined' || isStateLoadedRef.current) return;

    const urlParams = new URLSearchParams(window.location.search);
    const urlCategory = urlParams.get('category');
    const urlPropertyId = urlParams.get('property_id');
    const urlListingType = urlParams.get('listing_type');
    const urlMinBeds = urlParams.get('beds');
    const urlSortBy = urlParams.get('sort');
    const urlSearchQuery = urlParams.get('search');
    const urlIds = urlParams.get('ids');
    const curated = (urlIds || initialIds?.join(',') || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);

    // Clean listing mode: hide inquiry form, buttons, document requests
    // ('agent' is the legacy value for links shared before the rename)
    const urlMode = urlParams.get('mode');
    if (urlMode === 'view' || urlMode === 'agent') {
      setIsAgentMode(true);
    }

    let categoryToSet = 'All';
    let listingTypeToSet: 'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit' =
      'All';
    let bedsToSet = 'All';
    let sortByToSet = 'newest';
    let searchQueryToSet = '';
    let locationsToSet: string[] = [];
    let propertyIdToSet = '';

    interface SavedShowcaseState {
      timestamp: number;
      selectedType?: string;
      selectedListingType?: 'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit';
      minBeds?: string;
      sortBy?: string;
      searchQuery?: string;
      selectedLocations?: string[];
      selectedPropertyId?: string | null;
    }

    // Load from localStorage if less than 7 days old
    const savedStateStr =
      disableSavedState || curated.length > 0
        ? null
        : readStored('showcase_state');
    let savedState: SavedShowcaseState | null = null;
    if (savedStateStr) {
      try {
        const parsed = JSON.parse(savedStateStr) as SavedShowcaseState;
        const age = Date.now() - (parsed.timestamp || 0);
        if (age < 7 * 24 * 60 * 60 * 1000) {
          savedState = parsed;
        } else {
          removeStored('showcase_state');
        }
      } catch (e) {
        console.error('Failed to parse showcase state:', e);
      }
    }

    if (urlCategory) {
      categoryToSet = urlCategory;
    } else if (initialCategory) {
      categoryToSet = initialCategory;
    }

    if (
      urlListingType === 'Sale' ||
      urlListingType === 'Rent' ||
      urlListingType === 'JV/JD' ||
      urlListingType === 'Built to Suit'
    ) {
      listingTypeToSet = urlListingType;
    } else if (savedState?.selectedListingType) {
      listingTypeToSet = savedState.selectedListingType;
    }

    if (urlMinBeds) {
      bedsToSet = urlMinBeds;
    } else if (savedState?.minBeds) {
      bedsToSet = savedState.minBeds;
    }

    if (urlSortBy) {
      sortByToSet = urlSortBy;
    } else if (savedState?.sortBy) {
      sortByToSet = savedState.sortBy;
    }

    if (urlSearchQuery) {
      searchQueryToSet = urlSearchQuery;
    } else if (savedState?.searchQuery) {
      searchQueryToSet = savedState.searchQuery;
    }

    if (savedState?.selectedLocations) {
      locationsToSet = savedState.selectedLocations;
    }

    if (urlPropertyId) {
      propertyIdToSet = urlPropertyId;
    } else if (initialPropertyId) {
      propertyIdToSet = initialPropertyId;
    } else if (savedState?.selectedPropertyId) {
      propertyIdToSet = savedState.selectedPropertyId;
    }

    // Restore state
    if (curated.length > 0) setPinnedIds(curated);
    if (categoryToSet !== 'All') setSelectedType(categoryToSet);
    if (listingTypeToSet !== 'All') setSelectedListingType(listingTypeToSet);
    if (bedsToSet !== 'All') setMinBeds(bedsToSet);
    if (sortByToSet !== 'newest') setSortBy(sortByToSet);
    if (searchQueryToSet) setSearchQuery(searchQueryToSet);
    if (locationsToSet.length > 0) setSelectedLocations(locationsToSet);

    pendingPropertyIdRef.current = propertyIdToSet || null;

    isStateLoadedRef.current = true;
  }, [initialCategory, initialPropertyId, initialIds, disableSavedState]);

  // A listing remembered from the last visit may be outside the first
  // screen, so it stays pending until the whole catalogue has arrived.
  useEffect(() => {
    const pendingId = pendingPropertyIdRef.current;
    if (!pendingId) return;
    const match = findInitialProperty(properties, pendingId);
    if (match || catalogueReady) pendingPropertyIdRef.current = null;
    if (match) setSelectedProperty((current) => current ?? match);
  }, [properties, catalogueReady]);

  // 2. Hook to save state to localStorage whenever filters or property details modal changes
  useEffect(() => {
    if (
      disableSavedState ||
      !isStateLoadedRef.current ||
      typeof window === 'undefined'
    )
      return;

    const stateToSave = {
      timestamp: Date.now(),
      selectedType,
      selectedListingType,
      minBeds,
      sortBy,
      searchQuery,
      selectedLocations,
      selectedPropertyId:
        selectedProperty?.property_code ||
        selectedProperty?.id ||
        pendingPropertyIdRef.current,
    };

    writeStored('showcase_state', JSON.stringify(stateToSave));
  }, [
    selectedType,
    selectedListingType,
    minBeds,
    sortBy,
    searchQuery,
    selectedLocations,
    selectedProperty,
    disableSavedState,
  ]);

  // 3. Debounced Search Analytics Event
  useEffect(() => {
    if (!isStateLoadedRef.current || !searchQuery.trim()) return;

    const timer = setTimeout(() => {
      const query = searchQuery.replace(/\s+/g, ' ').trim().slice(0, 160);
      trackPixelEvent('Search', {
        search_string: query,
      });
      trackerRef.current?.track('search', undefined, { query });
    }, 1000);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // 4. Custom Filter Properties Analytics Event
  useEffect(() => {
    if (!isStateLoadedRef.current) return;
    if (
      selectedType === 'All' &&
      selectedListingType === 'All' &&
      minBeds === 'All' &&
      sortBy === 'newest'
    )
      return;

    trackPixelEvent('FilterProperties', {
      category: selectedType,
      listing_type: selectedListingType,
      bedrooms: minBeds,
      sort_by: sortBy,
    });
  }, [selectedType, selectedListingType, minBeds, sortBy]);

  // General requirements modal
  const [requirementsModalOpen, setRequirementsModalOpen] = useState(false);

  // General Requirements Form inputs
  const [reqName, setReqName] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqEmail, setReqEmail] = useState('');
  const [reqCategories, setReqCategories] = useState<string[]>([]);
  const [reqLocations, setReqLocations] = useState<string[]>([]);
  const [reqMinBudget, setReqMinBudget] = useState('');
  const [reqMaxBudget, setReqMaxBudget] = useState('');
  const [reqMinRoi, setReqMinRoi] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [newLocationTag, setNewLocationTag] = useState('');

  const isCommercialSelected = useMemo(() => {
    return reqCategories.some((cat) =>
      [
        'Commercial Building',
        'Office Space',
        'Shop/ Showroom',
        'Warehouse',
        'Commercial Plot',
        'Commercial Land',
      ].includes(cat)
    );
  }, [reqCategories]);

  const toggleCategory = (cat: string) => {
    if (reqCategories.includes(cat)) {
      setReqCategories(reqCategories.filter((c) => c !== cat));
    } else {
      setReqCategories([...reqCategories, cat]);
    }
  };

  const addLocationTag = () => {
    if (
      newLocationTag.trim() &&
      !reqLocations.includes(newLocationTag.trim())
    ) {
      setReqLocations([...reqLocations, newLocationTag.trim()]);
      setNewLocationTag('');
    }
  };

  const removeLocationTag = (loc: string) => {
    setReqLocations(reqLocations.filter((l) => l !== loc));
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const storedName = readStored('visitor_name') || '';
      const storedPhone = readStored('visitor_phone') || '';
      const storedEmail = readStored('visitor_email') || '';
      const storedInterests = readStored('visitor_interests');

      setVisitorName(storedName);
      setVisitorPhone(storedPhone);
      setVisitorEmail(storedEmail);
      setCaptureDismissed(readStored(VISITOR_CAPTURE_DISMISSED_KEY) === '1');

      try {
        setInternalView(
          window.sessionStorage.getItem(INTERNAL_VIEW_STORAGE) === '1'
        );
      } catch {
        setInternalView(false);
      }

      // Pre-fill inquiry form inputs if stored
      if (storedName) setInquiryName(storedName);
      if (storedPhone) setInquiryPhone(storedPhone);
      if (storedEmail) setInquiryEmail(storedEmail);

      if (storedInterests) {
        try {
          setInterestStatus(JSON.parse(storedInterests));
        } catch (e) {
          console.error('Failed to parse interests:', e);
        }
      }
    }
  }, []);

  useEffect(() => {
    const stored = parseGateViews(readStored(`${GATE_VIEWS_KEY}:${accountId}`));
    setGateViewOrder((current) => current.reduce(recordGateView, stored));
  }, [accountId]);

  useEffect(() => {
    const shared = arrivedOnSharedLink({
      visitorRef,
      shareId,
      shareGrantToken,
      referredByLink,
      sellerPageSlug,
    });
    const key = `${SHARED_ARRIVAL_KEY}:${accountId}`;
    if (shared) writeStored(key, '1');
    setSharedArrival(shared || readStored(key) === '1');
  }, [
    accountId,
    visitorRef,
    shareId,
    shareGrantToken,
    referredByLink,
    sellerPageSlug,
  ]);

  useEffect(() => {
    const pixelId = settings?.meta_pixel_id;
    if (!pixelId) return;
    startShowcasePixel(pixelId);
    return () => stopShowcasePixel(pixelId);
  }, [settings?.meta_pixel_id]);

  const saveVisitorInfo = (name: string, phone: string, email?: string) => {
    writeStored('visitor_name', name);
    writeStored('visitor_phone', phone);
    if (email) {
      writeStored('visitor_email', email);
    }
    setVisitorName(name);
    setVisitorPhone(phone);
    if (email) {
      setVisitorEmail(email);
    }
    // Also update inquiry form states
    setInquiryName(name);
    setInquiryPhone(phone);
    if (email) setInquiryEmail(email);
    setEditingVisitor(false);
  };

  const identifiedVisitor =
    hasVisitorIdentity(visitorName, visitorPhone) && !editingVisitor;

  const updateInterestStatus = (
    propertyId: string,
    status: 'interested' | 'not_interested'
  ) => {
    const updated = { ...interestStatus, [propertyId]: status };
    setInterestStatus(updated);
    writeStored('visitor_interests', JSON.stringify(updated));
  };

  // High ratings from a visitor we already know become a priority
  // follow-up lead, exactly like the old "Interested — Yes" flow, but
  // without interrupting the rating tap. First threshold-crossing only —
  // re-rating 8 → 9 must not create duplicate inquiries.
  const recordPriorityInterest = async (property: Property, rating: number) => {
    if (interestStatus[property.id] === 'interested') return;
    if (!visitorName.trim() || !visitorPhone.trim()) {
      if (!captureDismissed) setRatingCaptureFor(property.id);
      return;
    }
    updateInterestStatus(property.id, 'interested');

    trackPixelEvent('Lead', {
      content_name: property.title,
      content_ids: [property.property_code || property.id],
      content_type: 'product',
      value: Number(property.price) || 0,
      currency: settings?.currency || 'INR',
      inquiry_type: 'high_rating',
    });

    try {
      await fetch('/api/public/inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: visitorName.trim(),
          phone: visitorPhone.trim(),
          email: visitorEmail.trim() || undefined,
          message: visitorInquiryMessage('high_rating', rating),
          propertyId: property.id,
          propertyTitle: property.title,
          propertyCode: property.property_code,
          accountId,
          referrerContactId: property.agent_details?.id || referrerContactId,
          sellerPage: sellerPageSlug,
          sessionKey: getShowcaseSessionKey(),
        }),
      });
    } catch (err) {
      console.error(err);
    }
  };

  const submitRating = (property: Property, rating: number) => {
    const existing = ratings[property.id];
    const missReasons =
      rating < HIGH_INTEREST_RATING ? (existing?.miss_reasons ?? []) : [];
    setRatings((prev) => ({
      ...prev,
      [property.id]: { rating, miss_reasons: missReasons },
    }));

    if (rating >= HIGH_INTEREST_RATING) {
      void recordPriorityInterest(property, rating);
    } else if (ratingCaptureFor === property.id) {
      setRatingCaptureFor(null);
    }
    if (
      rating < HIGH_INTEREST_RATING &&
      interestStatus[property.id] === 'interested'
    ) {
      const updated = { ...interestStatus };
      delete updated[property.id];
      setInterestStatus(updated);
      writeStored('visitor_interests', JSON.stringify(updated));
    }

    void postRating(property, rating, missReasons);
  };

  const toggleMissReason = (property: Property, reason: string) => {
    const existing = ratings[property.id];
    if (!existing) return;
    const missReasons = existing.miss_reasons.includes(reason)
      ? existing.miss_reasons.filter((r) => r !== reason)
      : [...existing.miss_reasons, reason];
    setRatings((prev) => ({
      ...prev,
      [property.id]: { ...existing, miss_reasons: missReasons },
    }));
    void postRating(property, existing.rating, missReasons);
  };

  const hideProperty = (property: Property) => {
    updateInterestStatus(property.id, 'not_interested');
    toast.info('Property hidden. You can undo this anytime.');
  };

  const openRequirementsModal = () => {
    setReqName(visitorName);
    setReqPhone(visitorPhone);
    setReqEmail(visitorEmail);
    setRequirementsModalOpen(true);
  };

  const handleRequirementsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqName.trim() || !reqPhone.trim()) return;

    setReqSubmitting(true);
    try {
      const res = await fetch('/api/public/requirements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: reqName.trim(),
          phone: reqPhone.trim(),
          email: reqEmail.trim() || undefined,
          categories: reqCategories,
          locations: reqLocations,
          minBudget: reqMinBudget ? Number(reqMinBudget) : null,
          maxBudget: reqMaxBudget ? Number(reqMaxBudget) : null,
          minRoi: reqMinRoi ? Number(reqMinRoi) : null,
          notes: reqNotes.trim() || undefined,
          accountId,
          referrerContactId,
          sellerPage: sellerPageSlug,
        }),
      });

      if (!res.ok) {
        throw new Error('Requirements submission failed');
      }

      saveVisitorInfo(reqName.trim(), reqPhone.trim(), reqEmail.trim());
      toast.success(
        'Your requirements have been recorded. Our team will contact you shortly!'
      );
      setRequirementsModalOpen(false);

      // Track Meta Pixel Lead event
      trackPixelEvent('Lead', {
        content_name: 'Requirements Submission',
        content_category: reqCategories.join(','),
        inquiry_type: 'requirements_form',
      });

      setReqCategories([]);
      setReqLocations([]);
      setReqMinBudget('');
      setReqMaxBudget('');
      setReqMinRoi('');
      setReqNotes('');
    } catch (err) {
      console.error(err);
      toast.error('Failed to submit requirements. Please try again.');
    } finally {
      setReqSubmitting(false);
    }
  };

  // Fallback defaults if settings don't exist yet
  const siteName = siteNameProp || BRANDING.name;
  const displayPhone = referrerPhone || settings?.contact_phone || '';
  const overview = useMemo(
    () =>
      serverOverview ??
      catalogueOverview(properties, siteName, settings, dealFloor),
    [serverOverview, properties, siteName, settings, dealFloor]
  );
  const { businessProfile, propertyTypes } = overview;

  /**
   * Where an enquiry tap goes — deliberately NOT displayPhone.
   *
   * displayPhone is what the page SHOWS: the "call us" link, the
   * "Inquire:" line, the agent block. An enquiry is different. It opens
   * a conversation, and a conversation belongs in the Engine, where the
   * contact is created, the listing is pinned to the thread, the agent
   * gets a card, and everything said afterwards is learned from. Sent
   * to a personal mobile it is invisible to all of that — which is
   * exactly what happened to a "50x70 Commercial Land" enquiry that
   * reached an agent's own WhatsApp and never reached the CRM.
   *
   * A referral link still wins: a co-broker who shared the listing owns
   * that lead, and routing their prospect into the listing account's
   * inbox would quietly reassign it.
   */
  const enquiryWhatsAppPhone = (property?: Property) =>
    referrerPhone ||
    engineWhatsAppPhone ||
    property?.agent_details?.phone ||
    displayPhone ||
    '';

  const getWhatsAppLink = (property: Property) => {
    const defaultTemplate =
      settings?.whatsapp_message_template ||
      'Hi! I am interested in your property "{title}" in {location}. Please share details.';

    let message = defaultTemplate
      .replace('{title}', property.title)
      .replace('{location}', property.location);

    if (property.property_code) {
      if (message.includes('{property_code}')) {
        message = message.replace('{property_code}', property.property_code);
      } else {
        message += ` (Property ID: ${property.property_code})`;
      }
    } else {
      message = message
        .replace('({property_code})', '')
        .replace('{property_code}', '');
    }

    const statusLine = listingStatusInquiryLine(
      property.status,
      property.listing_type
    );
    if (statusLine) message += ` ${statusLine}`;
    if (visitorRef) message += enquiryRefSuffix(getShowcaseSessionKey());

    const cleanPhone =
      enquiryWhatsAppPhone(property).replace(/\D/g, '') || '919876543210';
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  // Account-level handoff for the assistant, which talks about the
  // catalog rather than any one listing.
  const catalogWhatsAppLink = useMemo(() => {
    const cleanPhone = (
      referrerPhone ||
      engineWhatsAppPhone ||
      displayPhone ||
      ''
    ).replace(/\D/g, '');
    if (!cleanPhone) return undefined;
    const message = `Hi! I was browsing your property showcase and would like some help.`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  }, [referrerPhone, engineWhatsAppPhone, displayPhone]);

  const showcaseUrl = useMemo(() => {
    if (typeof window === 'undefined') return undefined;
    const url = new URL(window.location.href);
    url.hash = '';
    return url.toString();
  }, []);

  // Check if selected property is land/plot type
  const isSelectedPropertyLand = useMemo(() => {
    if (!selectedProperty) return false;
    return [
      'Residential Land/ Plot',
      'Commercial Plot',
      'Commercial Land',
      'Industrial Land',
      'Agricultural Land',
    ].includes(selectedProperty.type);
  }, [selectedProperty]);

  // Check if selected property has technical specifications to show
  const hasSpecs = useMemo(() => {
    if (!selectedProperty) return false;
    return !!(
      selectedProperty.project ||
      (isSelectedPropertyLand
        ? selectedProperty.land_area
        : selectedProperty.area_sqft) ||
      selectedProperty.facing_direction ||
      selectedProperty.dimensions ||
      selectedProperty.land_zone ||
      selectedProperty.road_width
    );
  }, [selectedProperty, isSelectedPropertyLand]);

  // Format price helper
  const formatPrice = (amount: number) =>
    formatCurrency(amount, settings?.currency || 'INR');

  // Filter & Sort properties
  const filteredProperties = useMemo(() => {
    if (pinnedIds.length > 0) {
      return selectPinnedProperties(properties, pinnedIds);
    }

    let result = [...properties];

    // Filter by type
    if (selectedType !== 'All') {
      const kindTypes = dealFloorKindTypes(selectedType);
      if (kindTypes) {
        if (dealFloor)
          result = result.filter((p) => kindTypes.includes(p.type));
      } else if (selectedType in CATEGORY_SUBTYPES) {
        result = result.filter((p) =>
          CATEGORY_SUBTYPES[selectedType].includes(p.type)
        );
      } else {
        result = result.filter((p) => p.type === selectedType);
      }
    }

    if (dealFloor && maxBudget !== null) {
      result = result.filter((p) => withinBudget(p, maxBudget));
    }

    if (dealFloor && recentOnly) {
      result = result.filter((p) => listedThisWeek(p));
    }

    if (rentalIncomeOnly) {
      result = result.filter(propertyEarnsRent);
    }

    // Filter by listing type
    if (selectedListingType !== 'All') {
      result = result.filter(
        (p) => (p.listing_type || 'Sale') === selectedListingType
      );
    }

    // Filter by beds
    if (minBeds !== 'All') {
      const beds = parseInt(minBeds, 10);
      result = result.filter((p) => p.bedrooms && p.bedrooms >= beds);
    }

    if (selectedLocations.length > 0) {
      result = result.filter((property) =>
        matchesSelectedLocation(property, selectedLocations)
      );
    }

    const nearbyRank = nearbySearch
      ? new Map(nearbySearch.results.map((match, index) => [match.id, index]))
      : null;
    if (nearbyRank) {
      result = result.filter((property) => nearbyRank.has(property.id));
    }

    result = filterPropertiesBySearch(result, searchQuery);

    // Sort
    if (nearbyRank) {
      result.sort(
        (a, b) => (nearbyRank.get(a.id) ?? 0) - (nearbyRank.get(b.id) ?? 0)
      );
    } else if (sortBy === 'price-low') {
      result.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price-high') {
      result.sort((a, b) => b.price - a.price);
    } else if (sortBy === 'area-high') {
      result.sort((a, b) => (b.area_sqft || 0) - (a.area_sqft || 0));
    } else {
      // newest
      result.sort(newestFirst);
    }

    return availableFirst(result);
  }, [
    properties,
    pinnedIds,
    dealFloor,
    selectedType,
    maxBudget,
    recentOnly,
    rentalIncomeOnly,
    selectedListingType,
    minBeds,
    searchQuery,
    selectedLocations,
    nearbySearch,
    sortBy,
  ]);

  const {
    visible: gridListings,
    hasMore: hasMoreListings,
    showMore: showMoreListings,
    sentinelRef: moreListingsRef,
  } = useBatchedList(filteredProperties, LISTINGS_PER_BATCH);

  const catalogueNarrowed =
    selectedType !== 'All' ||
    maxBudget !== null ||
    recentOnly ||
    rentalIncomeOnly ||
    selectedListingType !== 'All' ||
    minBeds !== 'All' ||
    selectedLocations.length > 0 ||
    nearbySearch !== null ||
    searchQuery.trim() !== '';
  const matchCount =
    catalogueReady || pinnedIds.length > 0
      ? filteredProperties.length
      : catalogueNarrowed
        ? null
        : overview.total;

  const dealFloorFeatured = useMemo(
    () => properties.find((p) => p.id === overview.featuredId) ?? null,
    [properties, overview]
  );
  const dealFloorNewPreviews = useMemo(
    () =>
      overview.newPreviewIds.flatMap(
        (id) => properties.find((p) => p.id === id) ?? []
      ),
    [properties, overview]
  );
  const showRentalIncomeFilter =
    rentalIncomeOnly || (pinnedIds.length === 0 && overview.hasRentalIncome);
  const dealFloorChips: DealFloorChip[] = [];
  if (dealFloor) {
    const term = searchQuery.trim();
    if (term) {
      dealFloorChips.push({
        key: 'search',
        label: `“${term}”`,
        onRemove: () => setSearchQuery(''),
      });
    }
    if (nearbySearch) {
      dealFloorChips.push({
        key: 'near',
        label: `Near ${nearbySearch.label} · ${SHOWCASE_NEARBY_RADIUS_KM} km`,
        onRemove: () => setNearbySearch(null),
      });
    }
    selectedLocations.slice(1).forEach((location) => {
      dealFloorChips.push({
        key: `location:${location}`,
        label: location,
        onRemove: () =>
          setSelectedLocations((current) =>
            current.filter((selected) => selected !== location)
          ),
      });
    });
    if (rentalIncomeOnly) {
      dealFloorChips.push({
        key: 'rental-income',
        label: RENTAL_INCOME_LABEL,
        onRemove: () => setRentalIncomeOnly(false),
      });
    }
    if (recentOnly) {
      dealFloorChips.push({
        key: 'recent',
        label: 'New this week',
        onRemove: () => setRecentOnly(false),
      });
    }
  }
  const dealFloorNearbyNote =
    dealFloor && nearbySearch
      ? nearbySearch.results.length === 0
        ? `No listings within ${SHOWCASE_NEARBY_RADIUS_KM} km of ${nearbySearch.label}.`
        : nearbySearch.results.some((match) => match.tier === 'exact')
          ? `Listings in ${nearbySearch.label} first, then nearby by distance.`
          : `No listings in ${nearbySearch.label}, so these are the nearest.`
      : null;

  const scrollToListings = () => {
    (dealFloorAnchorRef.current ?? listingDeckRef.current)?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const nearbyById = useMemo(
    () =>
      new Map((nearbySearch?.results ?? []).map((match) => [match.id, match])),
    [nearbySearch]
  );

  const availableLocations = useMemo(
    () => locationCandidates(properties),
    [properties]
  );
  const matchingLocations = useMemo(() => {
    const query = locationQuery.trim().toLocaleLowerCase();
    if (!query) return [];
    return availableLocations
      .filter(
        (location) =>
          location.toLocaleLowerCase().includes(query) &&
          !selectedLocations.some(
            (selected) =>
              selected.toLocaleLowerCase() === location.toLocaleLowerCase()
          )
      )
      .slice(0, 8);
  }, [availableLocations, locationQuery, selectedLocations]);

  useEffect(() => {
    const deck = listingDeckRef.current;
    if (!motionEnabled || !deck || typeof window.matchMedia !== 'function') {
      return;
    }

    const mobile = window.matchMedia('(max-width: 767px)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;

    const updateCards = () => {
      frame = 0;
      const cards = Array.from(
        deck.querySelectorAll<HTMLElement>('.showcase-listing-card')
      );

      if (reducedMotion.matches) {
        cards.forEach((card) => {
          card.style.removeProperty('--showcase-card-rotate-x');
          card.style.removeProperty('--showcase-card-translate-y');
          card.style.removeProperty('--showcase-card-translate-z');
          card.style.removeProperty('--showcase-card-scale');
          card.style.removeProperty('--showcase-card-opacity');
        });
        return;
      }

      const mobileDeck = mobile.matches;
      const viewportHeight = mobileDeck
        ? deck.clientHeight
        : Math.max(window.innerHeight, 1);
      const deckRect = deck.getBoundingClientRect();
      const deckCenter = mobileDeck
        ? deckRect.top + deck.clientHeight / 2
        : viewportHeight / 2;
      cards.forEach((card) => {
        const cardRect = card.getBoundingClientRect();
        const cardCenter = cardRect.top + cardRect.height / 2;
        const motion = showcaseCardMotion(
          (cardCenter - deckCenter) / viewportHeight,
          mobileDeck
        );

        card.style.setProperty(
          '--showcase-card-rotate-x',
          `${motion.rotateXDegrees}deg`
        );
        card.style.setProperty(
          '--showcase-card-translate-y',
          `${motion.translateYPercent}%`
        );
        card.style.setProperty(
          '--showcase-card-translate-z',
          `${motion.translateZPixels}px`
        );
        card.style.setProperty('--showcase-card-scale', `${motion.scale}`);
        card.style.setProperty('--showcase-card-opacity', `${motion.opacity}`);
      });
    };

    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateCards);
    };

    deck.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    mobile.addEventListener('change', scheduleUpdate);
    reducedMotion.addEventListener('change', scheduleUpdate);
    scheduleUpdate();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      deck.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      mobile.removeEventListener('change', scheduleUpdate);
      reducedMotion.removeEventListener('change', scheduleUpdate);
    };
  }, [gridListings, interestStatus, motionEnabled]);

  const addLocation = (location: string) => {
    setSelectedLocations((current) =>
      current.some(
        (selected) =>
          selected.toLocaleLowerCase() === location.toLocaleLowerCase()
      )
        ? current
        : [...current, location]
    );
    setNearbySearch(null);
    setNearbyError(null);
    setLocationQuery('');
  };

  const nearbyTicketRef = useRef(0);
  useEffect(() => {
    nearbyTicketRef.current += 1;
  }, [selectedLocations]);

  const searchNearby = async (
    rawQuery: string,
    placeLabel?: string
  ): Promise<boolean> => {
    const query = rawQuery.trim().replace(/\s+/g, ' ');
    if (query.length < 3 || nearbyPending) return false;
    const ticket = nearbyTicketRef.current;
    setNearbyPending(true);
    setNearbyError(null);
    try {
      const params = new URLSearchParams({ account_id: accountId, q: query });
      if (agentLookups) params.set('mode', 'view');
      const res = await fetch(
        `/api/public/properties/near?${params.toString()}`
      );
      if (!res.ok) {
        setNearbyError(
          res.status === 429
            ? 'Too many location searches. Try again in a minute.'
            : `Couldn't search near "${query}". Try again.`
        );
        return false;
      }
      const body = (await res.json()) as {
        data?: { label?: string; results?: NearbyMatch[] };
      };
      if (ticket !== nearbyTicketRef.current) return false;
      setNearbySearch({
        label: placeLabel || body.data?.label || query,
        results: body.data?.results ?? [],
      });
      setSelectedLocations([]);
      setLocationQuery('');
      return true;
    } catch {
      setNearbyError(`Couldn't search near "${query}". Try again.`);
      return false;
    } finally {
      setNearbyPending(false);
    }
  };

  const handleLocationKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === 'Escape') {
      setLocationQuery('');
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (matchingLocations.length > 0) {
      addLocation(matchingLocations[0]);
    } else {
      void searchNearby(locationQuery);
    }
  };

  const trimmedLocationQuery = locationQuery.trim();
  const showLocationMenu = trimmedLocationQuery.length > 0;

  // Document request submission handler
  const handleDocRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docReqName.trim() || !docReqPhone.trim() || !selectedProperty) return;
    setDocReqSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/properties/${selectedProperty.id}/document-request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requester_name: docReqName.trim(),
            requester_phone: docReqPhone.trim(),
            requester_email: docReqEmail.trim() || undefined,
            account_id: accountId,
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || 'Request failed');
      }
      // Pre-fill visitor info for future forms
      saveVisitorInfo(
        docReqName.trim(),
        docReqPhone.trim(),
        docReqEmail.trim()
      );
      setDocReqSuccess(selectedProperty.id);
      toast.success(
        'Document request submitted! The agent will review and share documents with you via WhatsApp.'
      );
    } catch (err) {
      console.error(err);
      const msg =
        err instanceof Error ? err.message : 'Failed to submit request';
      toast.error(msg);
    } finally {
      setDocReqSubmitting(false);
    }
  };

  // Location reveal request submission handler
  const submitLocationRequest = async (
    property: Property,
    name: string,
    phone: string
  ) => {
    setLocReqSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/properties/${property.id}/location-request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requester_name: name,
            requester_phone: phone,
            account_id: accountId,
            via_contact_id: visitorRef || undefined,
            via_share_id: shareId || undefined,
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || 'Request failed');
      }
      saveVisitorInfo(name, phone);
      setLocReqSuccess(property.id);
      toast.success(
        'Location request submitted! You will receive the exact location on WhatsApp once approved.'
      );
    } catch (err) {
      console.error(err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to submit request'
      );
    } finally {
      setLocReqSubmitting(false);
    }
  };

  const handleLocReqSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!locReqName.trim() || !locReqPhone.trim() || !selectedProperty) return;
    void submitLocationRequest(
      selectedProperty,
      locReqName.trim(),
      locReqPhone.trim()
    );
  };

  const requestExactLocation = (property: Property) => {
    if (identifiedVisitor) {
      void submitLocationRequest(
        property,
        visitorName.trim(),
        visitorPhone.trim()
      );
      return;
    }
    setLocReqName(visitorName);
    setLocReqPhone(visitorPhone);
    setLocReqOpen(true);
    locationBlockRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'center',
    });
  };

  // Co-broker re-share link mint handler
  const handleReshareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reshareName.trim() || !resharePhone.trim() || !selectedProperty)
      return;
    setReshareSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/properties/${selectedProperty.id}/reshare-link`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: reshareName.trim(),
            phone: resharePhone.trim(),
            account_id: accountId,
            via_contact_id: visitorRef || undefined,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Request failed');
      }
      setReshareLink(data.link || null);
      toast.success(
        data.delivered
          ? 'Your personal share link is ready — also sent to your WhatsApp.'
          : 'Your personal share link is ready — copy it below.'
      );
    } catch (err) {
      console.error(err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to create your link'
      );
    } finally {
      setReshareSubmitting(false);
    }
  };

  // Form submission handler
  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inquiryName.trim() || !inquiryPhone.trim() || !selectedProperty)
      return;

    setSubmitting(true);
    try {
      const res = await fetch('/api/public/inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: inquiryName.trim(),
          phone: inquiryPhone.trim(),
          email: inquiryEmail.trim() || undefined,
          message: inquiryMessage.trim() || undefined,
          propertyId: selectedProperty.id,
          propertyTitle: selectedProperty.title,
          propertyCode: selectedProperty.property_code,
          accountId,
          referrerContactId:
            selectedProperty.agent_details?.id || referrerContactId,
          sellerPage: sellerPageSlug,
          sessionKey: getShowcaseSessionKey(),
        }),
      });

      if (!res.ok) {
        throw new Error('Inquiry submission failed');
      }

      const filed = (await res.json().catch(() => null)) as {
        referralClosed?: boolean;
      } | null;
      setSubmitSuccess(true);
      if (filed?.referralClosed) toast.info(REFERRAL_CLOSED_MESSAGE);
      else toast.success('Your inquiry has been submitted successfully!');

      // Track Meta Pixel Lead event
      trackPixelEvent('Lead', {
        content_name: selectedProperty.title,
        content_ids: [selectedProperty.property_code || selectedProperty.id],
        content_type: 'product',
        value: Number(selectedProperty.price) || 0,
        currency: settings?.currency || 'INR',
        inquiry_type: 'inquiry_form',
      });

      saveVisitorInfo(
        inquiryName.trim(),
        inquiryPhone.trim(),
        inquiryEmail.trim() || undefined
      );
      setInquiryMessage('');
    } catch (err) {
      console.error(err);
      toast.error('Failed to submit inquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // One request shape for every moment a visitor hands over a number
  // without typing the long form: the sticky "I'm interested" tap, a
  // high fit rating, or the browsing prompt. All three land in the same
  // Website Inquiry path the form uses, so the agent's inbox, to-do and
  // contact note look the same whichever surface produced the lead.
  const submitVisitorInquiry = async (
    property: Property,
    args: {
      name: string;
      phone: string;
      intent: VisitorInquiryIntent;
      rating?: number | null;
    }
  ) => {
    const res = await fetch('/api/public/inquiry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: args.name,
        phone: args.phone,
        email: visitorEmail.trim() || undefined,
        message: visitorInquiryMessage(args.intent, args.rating),
        intent: args.intent,
        propertyId: property.id,
        propertyTitle: property.title,
        propertyCode: property.property_code,
        accountId,
        referrerContactId: property.agent_details?.id || referrerContactId,
        sellerPage: sellerPageSlug,
        sessionKey: getShowcaseSessionKey(),
      }),
    });
    if (!res.ok) throw new Error('Inquiry submission failed');
    const filed = (await res.json().catch(() => null)) as {
      referralClosed?: boolean;
    } | null;
    saveVisitorInfo(args.name, args.phone);
    if (filed?.referralClosed) {
      toast.info(REFERRAL_CLOSED_MESSAGE);
      return false;
    }
    trackPixelEvent('Lead', {
      content_name: property.title,
      content_ids: [property.property_code || property.id],
      content_type: 'product',
      value: Number(property.price) || 0,
      currency: settings?.currency || 'INR',
      inquiry_type: args.intent,
    });
    return true;
  };

  const handleQuickInterest = async (property: Property) => {
    if (submitting || submitSuccess) return;
    setSubmitting(true);
    try {
      const filed = await submitVisitorInquiry(property, {
        name: visitorName.trim(),
        phone: visitorPhone.trim(),
        intent: 'quick_interest',
      });
      setSubmitSuccess(true);
      if (!filed) return;
      updateInterestStatus(property.id, 'interested');
      toast.success('Got it — the agent will call you back.');
      inquiryFormRef.current?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'center',
      });
    } catch (err) {
      console.error(err);
      toast.error('Failed to submit inquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const trackGateStep = (
    surface: 'viewing' | 'share',
    step: 'shown' | 'started' | 'submitted'
  ) => trackerRef.current?.track('gate', undefined, { surface, step });

  const handleCaptureSubmit = async (
    property: Property,
    name: string,
    phone: string,
    intent: VisitorInquiryIntent,
    rating?: number | null
  ) => {
    if (captureSubmitting) return;
    setCaptureSubmitting(true);
    try {
      const filed = await submitVisitorInquiry(property, {
        name,
        phone,
        intent,
        rating,
      });
      setShowViewCapture(false);
      setRatingCaptureFor(null);
      if (!filed) return;
      if (intent === 'viewing_gate') trackGateStep('viewing', 'submitted');
      if (intent === 'high_rating')
        updateInterestStatus(property.id, 'interested');
      toast.success('Thanks! The agent will reach you on WhatsApp.');
    } catch (err) {
      console.error(err);
      toast.error('Could not save your number. Please try again.');
    } finally {
      setCaptureSubmitting(false);
    }
  };

  const dismissBrowsingCapture = () => {
    writeStored(VISITOR_CAPTURE_DISMISSED_KEY, '1');
    setCaptureDismissed(true);
    setShowViewCapture(false);
  };

  const focusInquiryForm = () => {
    inquiryFormRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'start',
    });
    inquiryFormRef.current?.querySelector<HTMLInputElement>('input')?.focus?.();
  };

  useEffect(() => {
    if (!selectedPropertyId) return;
    viewedIdsRef.current.add(selectedPropertyId);
    setGateViewOrder((current) => {
      const next = recordGateView(current, selectedPropertyId);
      if (next !== current)
        writeStored(`${GATE_VIEWS_KEY}:${accountId}`, JSON.stringify(next));
      return next;
    });
    if (
      shouldOfferBrowsingCapture({
        distinctViews: viewedIdsRef.current.size,
        identified: hasVisitorIdentity(visitorName, visitorPhone),
        dismissed: captureDismissed,
        agentMode: isAgentMode,
      })
    )
      setShowViewCapture(true);
  }, [
    selectedPropertyId,
    accountId,
    visitorName,
    visitorPhone,
    captureDismissed,
    isAgentMode,
  ]);

  const viewingGated =
    !!selectedProperty &&
    !selectedProperty.teaser_gated &&
    isListingGated({
      enabled: settings?.visitor_gate_enabled === true,
      propertyId: selectedProperty.id,
      viewOrder: gateViewOrder,
      identified: hasVisitorIdentity(visitorName, visitorPhone),
      agentMode: agentLookups,
      sharedArrival,
      internalView,
      signedInMember: !importViewerSignedOut,
    });

  // Pulse: record property views with dwell time. Runs on every
  // selectedProperty transition — closing or switching the modal emits the
  // previous property's view with its duration; unmount flushes via the
  // tracker's pagehide handler. A listing behind the viewing gate is not
  // being viewed: its clock starts when the panel actually opens.
  const trackedPropertyId = viewingGated ? null : selectedPropertyId;
  useEffect(() => {
    selectedPropertyIdRef.current = trackedPropertyId;
    const prev = viewStartRef.current;
    if (prev && prev.propertyId !== trackedPropertyId) {
      if (!(viewingGated && prev.propertyId === selectedPropertyId))
        trackerRef.current?.track('view_property', prev.propertyId, {
          duration_ms: Math.min(Date.now() - prev.at, MAX_DWELL_MS),
        });
      viewStartRef.current = null;
    }
    if (trackedPropertyId && (!prev || prev.propertyId !== trackedPropertyId)) {
      viewStartRef.current = { propertyId: trackedPropertyId, at: Date.now() };
    }
  }, [trackedPropertyId, viewingGated, selectedPropertyId]);

  // Nudge: once a visitor has dwelled on a property for a few seconds
  // (they opened the detail modal and stuck around), gently prompt a
  // rating — but only once per property per session, and never if they
  // already rated it.
  useEffect(() => {
    if (isAgentMode || !selectedProperty || viewingGated) return;
    const property = selectedProperty;
    if (ratings[property.id] || nudgedRef.current.has(property.id)) return;
    const timer = setTimeout(() => {
      if (ratings[property.id] || nudgedRef.current.has(property.id)) return;
      nudgedRef.current.add(property.id);
      toast('How well does this one fit?', {
        description:
          'Rate it 1–10 below — one tap helps us fine-tune your matches.',
      });
    }, RATING_NUDGE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPropertyId, isAgentMode, ratings, viewingGated]);

  // Deep-linking mount logic
  const deepLinkedRef = useRef<string | null>(null);
  useEffect(() => {
    if (initialPropertyId && deepLinkedRef.current !== initialPropertyId) {
      const match = findInitialProperty(properties, initialPropertyId);
      if (match) {
        deepLinkedRef.current = initialPropertyId;
        setSelectedProperty(match);
        setActiveImageIdx(0);
        setSubmitSuccess(false);

        // Track Meta Pixel ViewContent event on deep-link mount
        trackPixelEvent('ViewContent', {
          content_ids: [match.property_code || match.id],
          content_type: 'product',
          content_name: match.title,
          value: Number(match.price) || 0,
          currency: settings?.currency || 'INR',
        });
      }
    }
  }, [initialPropertyId, properties, settings?.currency]);

  const openPropertyModal = (property: Property) => {
    pendingPropertyIdRef.current = null;
    setSelectedProperty(property);
    setActiveImageIdx(0);
    setSubmitSuccess(false);
    // Reset doc request form when switching property
    setDocReqOpen(false);
    setDocReqSuccess(null);

    // Sync URL property_id parameter
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set(
        'property_id',
        property.property_code || property.id
      );
      window.history.pushState({}, '', url.toString());
      trackShowcasePageChange();

      // Track Meta Pixel ViewContent event
      trackPixelEvent('ViewContent', {
        content_ids: [property.property_code || property.id],
        content_type: 'product',
        content_name: property.title,
        value: Number(property.price) || 0,
        currency: settings?.currency || 'INR',
      });
    }
  };

  const trackWhatsAppInquiry = (property: Property) => {
    trackerRef.current?.track('whatsapp_click', property.id);
    trackPixelEvent('Lead', {
      content_name: property.title,
      content_ids: [property.property_code || property.id],
      content_type: 'product',
      value: Number(property.price) || 0,
      currency: settings?.currency || 'INR',
      inquiry_type: 'whatsapp_click',
    });

    trackPixelEvent('Contact', {
      content_name: property.title,
      content_ids: [property.property_code || property.id],
      contact_method: 'whatsapp',
    });
  };

  const closePropertyModal = () => {
    pendingPropertyIdRef.current = null;
    setSelectedProperty(null);

    // Sync URL property_id parameter (remove it)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('property_id');
      window.history.pushState({}, '', url.toString());
      trackShowcasePageChange();
    }
  };

  const getPropertyShareUrl = (property: Property) => {
    if (typeof window === 'undefined') return '';
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('property_id', property.property_code || property.id);

    // Preserve ref/agent_id parameter if active
    const currentUrl = new URL(window.location.href);
    const refParam =
      currentUrl.searchParams.get('ref') ||
      currentUrl.searchParams.get('account_id') ||
      currentUrl.searchParams.get('agent_id');
    if (refParam) {
      url.searchParams.set('ref', refParam);
    }
    return url.toString();
  };

  const shareGated = isShareGated({
    enabled: settings?.visitor_gate_enabled === true,
    agentMode: agentLookups,
    sharedArrival,
    internalView,
    signedInMember: !importViewerSignedOut,
  });

  const handleShareListing = (property: Property, e: React.MouseEvent) => {
    e.stopPropagation();
    if (shareGated) {
      setShareGateFor(property);
      return;
    }
    void shareListing(property);
  };

  const handleShareGateShare = async (
    property: Property,
    identity: { name: string; phone: string } | null
  ) => {
    if (shareGateSubmitting) return;
    if (!identity) {
      setShareGateFor(null);
      await shareListing(property);
      return;
    }
    setShareGateSubmitting(true);
    try {
      const filed = await submitVisitorInquiry(property, {
        ...identity,
        intent: 'share_capture',
      });
      if (filed) trackGateStep('share', 'submitted');
    } catch (err) {
      console.error(err);
      toast.error('Could not save your number. Please try again.');
    } finally {
      setShareGateSubmitting(false);
    }
  };

  const shareListing = async (property: Property) => {
    trackPixelEvent('ShareProperty', {
      content_name: property.title,
      content_ids: [property.property_code || property.id],
      content_type: 'product',
    });

    const url = getPropertyShareUrl(property);
    if (!url) return;

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: property.title,
          text: `Check out this property: ${property.title}${property.property_code ? ` (ID: ${property.property_code})` : ''}`,
          url: url,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          console.error('Share failed:', err);
        }
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      toast.success('Property link copied to clipboard!');
    } catch (err) {
      console.error('Clipboard write failed:', err);
      const textArea = document.createElement('textarea');
      textArea.value = url;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const copied =
        typeof document.execCommand === 'function' &&
        document.execCommand('copy');
      document.body.removeChild(textArea);
      if (copied) {
        toast.success('Property link copied to clipboard!');
      } else {
        toast.error('Could not copy the link. Please try again.');
      }
    }
  };

  return (
    <div
      data-showcase-style={showcaseStyle}
      data-showcase-3d={motionEnabled ? 'true' : 'false'}
      data-showcase-design={agencyDesign ? showcaseStyle : undefined}
      className={`showcase-surface selection:bg-primary relative flex min-h-screen flex-col overflow-hidden bg-slate-950 font-sans text-slate-100 selection:text-white ${shortlist.selected.length ? 'pb-24' : ''} ${dealFloor && designFontClassName ? designFontClassName : ''}`}
    >
      {/* Decorative Radial Background Lights */}
      <div className="bg-primary/8 pointer-events-none absolute top-0 left-1/4 h-[600px] w-[600px] rounded-full blur-[130px]" />
      <div className="pointer-events-none absolute top-1/3 right-1/4 h-[500px] w-[500px] rounded-full bg-indigo-500/8 blur-[110px]" />

      {/* Header */}
      <header className="sticky top-0 z-30 w-full border-b border-slate-900/60 bg-slate-950/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="from-primary to-indigo-650 shadow-primary/20 flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-gradient-to-br text-base font-black tracking-tighter text-white shadow-md">
              {siteName.charAt(0).toUpperCase()}
            </div>
            <span className="via-slate-150 bg-gradient-to-r from-white to-slate-400 bg-clip-text text-base font-black tracking-tight text-transparent">
              {siteName}
            </span>
          </div>

          <div className="showcase-header-actions flex items-center gap-4">
            {displayPhone && (
              <a
                href={`tel:${displayPhone.replace(/\s+/g, '')}`}
                onClick={() =>
                  trackPixelEvent('Contact', { contact_method: 'phone' })
                }
                className="hidden items-center gap-1.5 text-xs font-semibold text-slate-400 transition-all hover:text-white md:flex"
              >
                <Phone className="text-primary size-3.5 shrink-0" />
                {displayPhone}
              </a>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={openRequirementsModal}
              className="border-primary/20 bg-primary/8 hover:bg-primary/15 text-primary hover:text-primary-hover cursor-pointer rounded-xl px-4 text-xs font-bold transition-all"
            >
              Share Requirements
            </Button>
            <Button
              variant="outline"
              size="sm"
              render={<Link href="/dashboard" />}
              className="hover:bg-slate-850 cursor-pointer rounded-xl border-slate-900 bg-slate-900/40 px-4 text-xs font-bold text-slate-300 transition-all hover:text-white"
            >
              Portal Login
            </Button>
          </div>
        </div>
      </header>

      {sellerPageSlug && (
        <div
          data-showcase-seller-banner
          className="z-10 w-full border-b border-slate-900/60 bg-slate-950/40"
        >
          <p className="mx-auto max-w-7xl px-4 py-2.5 text-xs font-bold tracking-wide text-slate-400 sm:px-6 lg:px-8">
            A curated collection · {siteName}
          </p>
        </div>
      )}

      {/* Main Content */}
      <main className="showcase-main z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
        {/* Hero Section */}
        {dealFloor && !hero ? (
          <DealFloorHero
            siteName={siteName}
            fontClassName={designFontClassName}
            total={overview.total}
            kinds={overview.kinds}
            selectedType={selectedType}
            onTypeChange={setSelectedType}
            locations={availableLocations}
            selectedLocation={selectedLocations[0] ?? null}
            onLocationChange={(value) => {
              setNearbySearch(null);
              setSelectedLocations(value ? [value] : []);
            }}
            nearbyLabel={nearbySearch?.label ?? null}
            onSearchNearRequest={() => {
              setDeckMode(false);
              scrollToListings();
              setNearOpen(true);
            }}
            onSearchNear={async (query, placeLabel) => {
              const found = await searchNearby(query, placeLabel);
              if (found) {
                setDeckMode(false);
                scrollToListings();
              }
              return found;
            }}
            nearbyPending={nearbyPending}
            nearbyError={nearbyError}
            maxBudget={maxBudget}
            onBudgetChange={setMaxBudget}
            matchCount={matchCount}
            onSeeMatches={() => {
              setDeckMode(false);
              scrollToListings();
            }}
            onPlay={() => {
              setDeckMode(true);
              scrollToListings();
            }}
          />
        ) : (
          <div className="showcase-hero animate-fade-in mx-auto mb-12 max-w-3xl text-center">
            <h1 className="text-4xl leading-tight font-black tracking-tight text-white sm:text-5xl">
              {hero?.title ||
                (agencyDesign
                  ? showcaseStyle === 'quiet-luxury'
                    ? 'Exceptional places.'
                    : showcaseStyle === 'map-discovery'
                      ? 'Explore properties.'
                      : 'Find a place'
                  : 'Discover Your Dream')}{' '}
              <span className="from-primary to-primary/80 bg-gradient-to-r via-indigo-400 bg-clip-text text-transparent">
                {hero?.highlight ||
                  (agencyDesign
                    ? showcaseStyle === 'quiet-luxury'
                      ? 'Considered living.'
                      : showcaseStyle === 'map-discovery'
                        ? 'Find your location.'
                        : 'to call yours.'
                    : 'Properties & Spaces')}
              </span>
            </h1>
            <p className="mt-4 text-sm leading-relaxed font-medium text-slate-400 sm:text-base">
              {hero?.subtitle ||
                'Browse through our handpicked collection of premium villa plots, residential land, apartments, and commercial spaces. Managed directly by property owners and agents.'}
            </p>
            {hero?.badges && hero.badges.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {hero.badges.map((badge) => (
                  <span
                    key={badge}
                    className="border-primary/20 bg-primary/8 text-primary rounded-full border px-3.5 py-1.5 text-xs font-bold"
                  >
                    {badge}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {dealFloor && (
          <>
            <DealFloorKinds
              total={overview.total}
              kinds={overview.kinds}
              selectedType={selectedType}
              onSelect={(value) => {
                setSelectedType(value);
                scrollToListings();
              }}
            />
            {!isAgentMode && (
              <DealFloorBoard
                featured={dealFloorFeatured}
                prioritizeFeatured={!initialPropertyId}
                photosReady={heroSettled}
                formatPrice={formatPrice}
                onOpen={openPropertyModal}
                newCount={overview.newCount}
                newPreviews={dealFloorNewPreviews}
                recentOnly={recentOnly}
                onSeeNew={() => {
                  setSortBy('newest');
                  setRecentOnly((current) => !current);
                  setDeckMode(false);
                  scrollToListings();
                }}
                localities={overview.localities}
                onPickLocality={(name) => {
                  setNearbySearch(null);
                  setSelectedLocations([name]);
                  scrollToListings();
                }}
                onAsk={(query) => {
                  setSearchQuery(query);
                  setDeckMode(false);
                  scrollToListings();
                }}
                shortlistCount={shortlist.ids.length}
                onSendReport={() => setShortlistOpenRequest((n) => n + 1)}
                onRequirements={openRequirementsModal}
              />
            )}
          </>
        )}

        <section
          aria-labelledby="business-profile-heading"
          data-showcase-about
          className="mb-12 rounded-3xl border border-slate-900/70 bg-slate-900/30 p-6 text-left shadow-xl backdrop-blur-xl sm:p-8"
        >
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-start">
            <div>
              <p className="text-primary text-[10px] font-extrabold tracking-[0.2em] uppercase">
                Real estate consultancy
              </p>
              <h2
                id="business-profile-heading"
                className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl"
              >
                About {siteName}
              </h2>
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-400">
                {businessProfile.description}
              </p>
              {businessProfile.inventoryLastUpdated && (
                <p className="mt-3 text-xs text-slate-500">
                  Public inventory last updated{' '}
                  <time dateTime={businessProfile.inventoryLastUpdated}>
                    {new Intl.DateTimeFormat('en-IN', {
                      dateStyle: 'medium',
                      timeZone: 'Asia/Kolkata',
                    }).format(new Date(businessProfile.inventoryLastUpdated))}
                  </time>
                </p>
              )}
            </div>
            <div className="space-y-4">
              {businessProfile.areasServed.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-300">
                    Areas served
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {businessProfile.areasServed.slice(0, 6).map((area) => (
                      <span
                        key={area}
                        className="rounded-full border border-slate-800 bg-slate-950/70 px-3 py-1 text-[11px] text-slate-400"
                      >
                        {area}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {businessProfile.propertyTypes.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-300">
                    Property expertise
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {businessProfile.propertyTypes.slice(0, 6).map((type) => (
                      <span
                        key={type}
                        className="border-primary/15 bg-primary/5 text-primary rounded-full border px-3 py-1 text-[11px]"
                      >
                        {type}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Project facts — builder, gallery, amenities. Only set on
            /projects/[slug] pages, where every listing below shares one
            building and this is the one place to say so. */}
        {projectInfo &&
          (projectInfo.builder ||
            projectInfo.description ||
            projectInfo.images?.length ||
            projectInfo.amenities?.length) && (
            <div className="animate-fade-in mb-8 rounded-2xl border border-slate-800 bg-slate-900/50 p-6">
              {(projectInfo.builder || projectInfo.description) && (
                <div className="mb-5">
                  {projectInfo.builder && (
                    <p className="text-primary text-xs font-bold tracking-wider uppercase">
                      By {projectInfo.builder}
                    </p>
                  )}
                  {projectInfo.description && (
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">
                      {projectInfo.description}
                    </p>
                  )}
                </div>
              )}
              {projectInfo.images && projectInfo.images.length > 0 && (
                <div className="mb-5 flex gap-3 overflow-x-auto pb-1">
                  {projectInfo.images.map((img, idx) => (
                    <ListingPhoto
                      sizes="192px"
                      key={img}
                      src={storagePublicUrl(img)}
                      alt={`${hero?.highlight || 'Project'} photo ${idx + 1}`}
                      loading="lazy"
                      className="h-32 w-48 shrink-0 rounded-xl border border-slate-800 object-cover"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  ))}
                </div>
              )}
              {projectInfo.amenities && projectInfo.amenities.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {projectInfo.amenities.map((amenity) => (
                    <span
                      key={amenity}
                      className="border-slate-750 rounded-full border bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-300"
                    >
                      {amenity}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

        {/* Next-step CTAs — get alerted on hot deals, or list your own property */}
        <div className="showcase-secondary-promos animate-fade-in mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="border-primary/20 bg-primary/5 flex flex-col items-start gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center">
            <div className="bg-primary/15 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
              <Bell className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-black text-white">
                Never miss a hot or urgent deal
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                Tell us your budget and locality — we&apos;ll message you on
                WhatsApp the moment a matching or urgently-priced listing goes
                live.
              </p>
            </div>
            <Button
              onClick={openRequirementsModal}
              className="bg-primary hover:bg-primary/90 text-primary-foreground w-full shrink-0 cursor-pointer px-4 text-xs font-bold sm:w-auto"
            >
              Get Deal Alerts
            </Button>
          </div>

          <div className="flex flex-col items-start gap-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-5 sm:flex-row sm:items-center">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Home className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-black text-white">
                Have a property to sell or rent?
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                List it in minutes — paste the details, add photos, and
                we&apos;ll verify you on WhatsApp. Or just message us and
                we&apos;ll walk you through it.
              </p>
            </div>
            <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
              <a
                href={`/list?ref=${accountId}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackPixelEvent('Lead', {
                    inquiry_type: 'list_property_click',
                  })
                }
              >
                <Button className="w-full cursor-pointer bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-500 sm:w-auto">
                  List My Property
                </Button>
              </a>
            </div>
          </div>
        </div>

        {/* Filter Controls Bar */}
        {!dealFloor && (
          <div className="relative z-20 mb-8 flex flex-col gap-4 rounded-3xl border border-slate-900/60 bg-slate-900/35 p-5 shadow-xl backdrop-blur-md transition-all duration-300 hover:border-slate-800/80">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Search Input */}
              <div className="relative lg:col-span-3">
                <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-500" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder='Search properties — "2 BHK villa" or "price > 50 Cr"'
                  className="placeholder:text-slate-650 focus:border-primary focus:ring-primary w-full rounded-xl border-slate-900 bg-slate-950/60 pr-9 pl-11 text-white transition-all focus:ring-1"
                />
                <ClearInputButton
                  value={searchQuery}
                  onClear={() => setSearchQuery('')}
                />
              </div>

              <div className="relative lg:col-span-3">
                <MapPin className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-500" />
                <Input
                  value={locationQuery}
                  onChange={(e) => {
                    setLocationQuery(e.target.value);
                    setNearbyError(null);
                  }}
                  onKeyDown={handleLocationKeyDown}
                  placeholder="Add a location"
                  aria-label="Search locations"
                  aria-controls="location-suggestions"
                  aria-expanded={showLocationMenu}
                  className="placeholder:text-slate-650 focus:border-primary focus:ring-primary w-full rounded-xl border-slate-900 bg-slate-950/60 pr-9 pl-11 text-white transition-all focus:ring-1"
                />
                <ClearInputButton
                  value={locationQuery}
                  onClear={() => {
                    setLocationQuery('');
                    setNearbyError(null);
                  }}
                  label="Clear location"
                />
                {showLocationMenu && (
                  <div
                    id="location-suggestions"
                    role="listbox"
                    aria-label="Location suggestions"
                    className="absolute z-40 mt-2 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-1 shadow-2xl"
                  >
                    {matchingLocations.length === 0 &&
                      (trimmedLocationQuery.length < 3 ? (
                        <p className="px-3 py-2.5 text-sm text-slate-400">
                          No listed areas match &ldquo;{trimmedLocationQuery}
                          &rdquo;.
                        </p>
                      ) : (
                        <button
                          type="button"
                          role="option"
                          aria-selected={false}
                          disabled={nearbyPending}
                          onClick={() => void searchNearby(locationQuery)}
                          className="flex w-full items-start gap-2 rounded-lg px-3 py-2.5 text-left text-sm text-slate-300 transition-colors hover:bg-slate-900 hover:text-white disabled:cursor-wait"
                        >
                          {nearbyPending ? (
                            <Loader2 className="text-primary mt-0.5 size-3.5 shrink-0 animate-spin" />
                          ) : (
                            <LocateFixed className="text-primary mt-0.5 size-3.5 shrink-0" />
                          )}
                          <span>
                            {nearbyPending ? 'Searching near' : 'Search near'}{' '}
                            &ldquo;{trimmedLocationQuery}&rdquo;
                            <span className="block text-xs text-slate-500">
                              No listing names this area — show listings within{' '}
                              {SHOWCASE_NEARBY_RADIUS_KM} km
                            </span>
                          </span>
                        </button>
                      ))}
                    {nearbyError && (
                      <p
                        role="alert"
                        className="px-3 py-2 text-xs text-rose-400"
                      >
                        {nearbyError}
                      </p>
                    )}
                    {matchingLocations.map((location) => (
                      <button
                        key={location}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => addLocation(location)}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm text-slate-300 transition-colors hover:bg-slate-900 hover:text-white"
                      >
                        <MapPin className="text-primary size-3.5 shrink-0" />
                        {location}
                      </button>
                    ))}
                  </div>
                )}
                {nearbyError && !showLocationMenu && (
                  <p role="alert" className="mt-2 text-xs text-rose-400">
                    {nearbyError}
                  </p>
                )}
              </div>

              {/* Listing Type Filter */}
              <div className="relative flex items-center gap-2 lg:col-span-2">
                <Filter className="size-4 shrink-0 text-slate-500" />
                <select
                  value={selectedListingType}
                  onChange={(e) =>
                    setSelectedListingType(
                      e.target.value as
                        'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit'
                    )
                  }
                  className="text-slate-350 focus:border-primary focus:ring-primary w-full cursor-pointer rounded-xl border border-slate-900 bg-slate-950/60 p-2.5 text-sm transition-all focus:ring-1 focus:outline-none"
                >
                  <option value="All">All Listings</option>
                  <option value="Sale">For Sale</option>
                  <option value="Rent">For Rent</option>
                  <option value="JV/JD">JV / Joint Development</option>
                  <option value="Built to Suit">Built to Suit</option>
                </select>
              </div>

              {/* Bedroom Filter */}
              <div className="relative flex items-center gap-2 lg:col-span-2">
                <Filter className="size-4 shrink-0 text-slate-500" />
                <select
                  value={minBeds}
                  onChange={(e) => setMinBeds(e.target.value)}
                  className="text-slate-350 focus:border-primary focus:ring-primary w-full cursor-pointer rounded-xl border border-slate-900 bg-slate-950/60 p-2.5 text-sm transition-all focus:ring-1 focus:outline-none"
                >
                  <option value="All">All Bedrooms</option>
                  <option value="1">1+ BHK</option>
                  <option value="2">2+ BHK</option>
                  <option value="3">3+ BHK</option>
                  <option value="4">4+ BHK</option>
                </select>
              </div>

              {/* Sort Control */}
              <div className="relative flex items-center gap-2 lg:col-span-2">
                <ArrowUpDown className="size-4 shrink-0 text-slate-500" />
                <select
                  value={nearbySearch ? 'nearest' : sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  disabled={!!nearbySearch}
                  aria-label="Sort listings"
                  title={
                    nearbySearch
                      ? 'Clear the Near filter to sort another way'
                      : undefined
                  }
                  className="text-slate-350 focus:border-primary focus:ring-primary w-full cursor-pointer rounded-xl border border-slate-900 bg-slate-950/60 p-2.5 text-sm transition-all focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {nearbySearch && (
                    <option value="nearest">Nearest first</option>
                  )}
                  <option value="newest">Newest Listed</option>
                  <option value="price-low">Price: Low to High</option>
                  <option value="price-high">Price: High to Low</option>
                  <option value="area-high">Area: Largest First</option>
                </select>
              </div>
            </div>

            {selectedLocations.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-900/60 pt-3">
                <span className="text-slate-550 text-xs font-bold tracking-wider uppercase">
                  Locations:
                </span>
                {selectedLocations.map((location) => (
                  <button
                    key={location}
                    type="button"
                    onClick={() =>
                      setSelectedLocations((current) =>
                        current.filter((selected) => selected !== location)
                      )
                    }
                    aria-label={`Remove ${location}`}
                    className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors"
                  >
                    {location}
                    <X className="size-3" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSelectedLocations([])}
                  className="text-xs font-bold text-slate-400 transition-colors hover:text-white"
                >
                  Clear all
                </button>
              </div>
            )}

            {nearbySearch && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-900/60 pt-3">
                <span className="text-slate-550 text-xs font-bold tracking-wider uppercase">
                  Near:
                </span>
                <button
                  type="button"
                  onClick={() => setNearbySearch(null)}
                  aria-label={`Remove near ${nearbySearch.label}`}
                  className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors"
                >
                  {nearbySearch.label} · {SHOWCASE_NEARBY_RADIUS_KM} km
                  <X className="size-3" />
                </button>
                <span className="text-xs text-slate-400">
                  {nearbySearch.results.length === 0
                    ? `No listings within ${SHOWCASE_NEARBY_RADIUS_KM} km of ${nearbySearch.label}.`
                    : nearbySearch.results.some(
                          (match) => match.tier === 'exact'
                        )
                      ? `Listings in ${nearbySearch.label} first, then nearby by distance.`
                      : `No listings in ${nearbySearch.label} — showing the nearest ones.`}
                </span>
              </div>
            )}

            {/* Type Pills */}
            <div className="showcase-type-pills flex scrollbar-none flex-wrap items-center gap-2 overflow-x-auto border-t border-slate-900/60 pt-2.5">
              <span className="text-slate-550 mr-2 text-xs font-bold tracking-wider uppercase">
                Category:
              </span>
              {propertyTypes.map((type) => (
                <button
                  key={type}
                  onClick={() => setSelectedType(type)}
                  className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
                    selectedType === type
                      ? 'bg-primary text-primary-foreground border-primary shadow-primary/20 shadow-md'
                      : 'border-slate-900 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  {type}
                </button>
              ))}
              {showRentalIncomeFilter && (
                <button
                  type="button"
                  aria-pressed={rentalIncomeOnly}
                  onClick={() => setRentalIncomeOnly((on) => !on)}
                  title="Pre-leased or tenanted listings, and listings with a rental income or ROI"
                  className={`ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
                    rentalIncomeOnly
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-900 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <IndianRupee className="size-3.5" aria-hidden="true" />
                  {RENTAL_INCOME_LABEL}
                </button>
              )}
            </div>
          </div>
        )}

        {showcaseStyle === 'map-discovery' && (
          <div
            className="showcase-map-toggle mb-4 flex gap-2"
            aria-label="Property view"
          >
            <Button
              variant={!mapView ? 'default' : 'outline'}
              aria-pressed={!mapView}
              onClick={() => setMapView(false)}
            >
              List
            </Button>
            <Button
              variant={mapView ? 'default' : 'outline'}
              aria-pressed={mapView}
              onClick={() => {
                setMapPanelOpen(true);
                setMapView(true);
              }}
            >
              Map
            </Button>
          </div>
        )}
        {showcaseStyle === 'map-discovery' && !mapPanelOpen && (
          <div className="mb-4 flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setMapPanelOpen(true)}
            >
              <MapPin className="mr-2 size-4" />
              Show map
            </Button>
          </div>
        )}
        {dealFloor && (
          <div className="df-listings-head" ref={dealFloorAnchorRef}>
            <h2 className="df-serif">
              {matchCount === null
                ? 'Finding matches…'
                : matchCount === overview.total
                  ? `All ${overview.total} listings`
                  : `${matchCount} of ${overview.total} listings`}
            </h2>
            {!isAgentMode && (
              <div className="df-mode" role="group" aria-label="Browse mode">
                <button
                  type="button"
                  aria-pressed={!deckMode}
                  onClick={() => setDeckMode(false)}
                >
                  Grid
                </button>
                <button
                  type="button"
                  aria-pressed={deckMode}
                  onClick={() => setDeckMode(true)}
                >
                  <Play className="size-3.5" />
                  Quick Picks
                </button>
              </div>
            )}
          </div>
        )}
        {dealFloor && (
          <DealFloorRefine
            fontClassName={designFontClassName}
            listingType={selectedListingType}
            onListingTypeChange={(value) =>
              setSelectedListingType(
                value as 'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit'
              )
            }
            minBeds={minBeds}
            onMinBedsChange={setMinBeds}
            showRentalIncome={showRentalIncomeFilter}
            rentalIncomeOnly={rentalIncomeOnly}
            onRentalIncomeChange={setRentalIncomeOnly}
            sortBy={sortBy}
            onSortChange={setSortBy}
            nearbyActive={!!nearbySearch}
            nearOpen={nearOpen}
            onNearOpenChange={(open) => {
              setNearOpen(open);
              if (!open) setNearbyError(null);
            }}
            onSearchNear={searchNearby}
            nearbyPending={nearbyPending}
            nearbyError={nearbyError}
            nearbyNote={dealFloorNearbyNote}
            chips={dealFloorChips}
            onClearChips={() => {
              setSearchQuery('');
              setNearbySearch(null);
              setSelectedLocations((current) => current.slice(0, 1));
              setRecentOnly(false);
              setRentalIncomeOnly(false);
            }}
          />
        )}
        <div
          className={
            showcaseStyle === 'map-discovery' && mapPanelOpen
              ? 'showcase-map-layout'
              : undefined
          }
          data-map-view={mapView ? 'map' : 'list'}
        >
          {/* Listings Result Grid */}
          {dealFloor && deckMode && !isAgentMode && catalogueReady ? (
            <QuickPicksDeck
              key={filteredProperties.map((p) => p.id).join(':')}
              properties={filteredProperties}
              shortlistIds={shortlist.ids}
              onToggleShortlist={toggleShortlist}
              onOpen={openPropertyModal}
              formatPrice={formatPrice}
              whatsAppLink={(property) =>
                displayPhone || property.agent_details?.phone
                  ? getWhatsAppLink(property)
                  : null
              }
              onWhatsApp={trackWhatsAppInquiry}
              onSendReport={() => setShortlistOpenRequest((n) => n + 1)}
              onRequirements={openRequirementsModal}
              onExit={() => setDeckMode(false)}
              renderCardAction={(property) => (
                <AddToInventory
                  propertyId={property.id}
                  className="self-start"
                  probe={!catalogIdSet.has(property.id)}
                  signedOut={importViewerSignedOut}
                  onSignedOut={markImportViewerSignedOut}
                />
              )}
            />
          ) : filteredProperties.length === 0 && catalogueReady ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-900 bg-slate-900/10 py-20 text-center">
              <Building className="text-slate-750 mb-3 size-16 animate-pulse opacity-40" />
              <h3 className="mb-1 text-lg font-bold text-white">
                {sellerPageSlug && overview.total === 0
                  ? 'No listings live right now'
                  : 'No matching properties found'}
              </h3>
              <p className="max-w-sm text-sm text-slate-400">
                {sellerPageSlug && overview.total === 0
                  ? `Share your requirements and ${siteName} will reach out when a match comes up.`
                  : "We couldn't find any published properties matching your criteria. Try adjusting filters or search phrase."}
              </p>
            </div>
          ) : (
            <div className="showcase-deck-shell">
              <div
                ref={listingDeckRef}
                aria-label="Property listings"
                className="showcase-listing-grid animate-fade-in-up grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
              >
                {gridListings.map((property, propertyIndex) => {
                  const hasImages =
                    property.images && property.images.length > 0;
                  const mainImage = hasImages
                    ? storagePublicUrl(property.images[0])
                    : null;
                  const isLand = [
                    'Residential Land/ Plot',
                    'Commercial Plot',
                    'Commercial Land',
                    'Industrial Land',
                    'Agricultural Land',
                    'Land',
                  ].includes(property.type);

                  if (interestStatus[property.id] === 'not_interested') {
                    return (
                      <div
                        key={property.id}
                        className="flex h-52 flex-col items-center justify-center space-y-3 rounded-2xl border border-dashed border-slate-900 bg-slate-900/10 p-6 text-center transition-all duration-300"
                      >
                        <Building className="size-8 text-slate-700 opacity-40" />
                        <div>
                          <h4 className="line-clamp-1 text-sm font-bold text-slate-400">
                            {property.title}
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            You marked this property as not interested.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const updated = { ...interestStatus };
                            delete updated[property.id];
                            setInterestStatus(updated);
                            writeStored(
                              'visitor_interests',
                              JSON.stringify(updated)
                            );
                          }}
                          className="border-slate-850 cursor-pointer bg-slate-950 px-3 py-1 text-xs font-semibold text-slate-300 hover:border-slate-700 hover:bg-slate-900"
                        >
                          Show property again
                        </Button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={property.id}
                      className={`showcase-listing-card hover:shadow-primary/4 group relative flex flex-col overflow-hidden rounded-3xl border bg-slate-900/20 transition-all duration-500 hover:border-slate-800 hover:shadow-2xl ${
                        interestStatus[property.id] === 'interested'
                          ? 'border-emerald-500/35 shadow-lg ring-1 shadow-emerald-950/10 ring-emerald-500/20'
                          : 'border-slate-900/60'
                      }`}
                    >
                      {/* Image Container */}
                      <div
                        onClick={() => openPropertyModal(property)}
                        className="showcase-listing-image relative h-52 w-full shrink-0 cursor-pointer overflow-hidden bg-slate-950"
                      >
                        {mainImage ? (
                          <ListingPhoto
                            sizes={CARD_PHOTO_SIZES}
                            src={heroSettled ? mainImage : undefined}
                            alt={property.title}
                            loading="lazy"
                            decoding="async"
                            className="showcase-listing-photo h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                          />
                        ) : dealFloor ? (
                          <PlotFace property={property} />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-950 text-slate-600">
                            <Building className="size-12 opacity-30" />
                            <span className="text-[11px] font-semibold text-slate-500">
                              No Photos Available
                            </span>
                          </div>
                        )}

                        {/* Subtle gradient overlay at the bottom of the image */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/60 to-transparent" />

                        {/* Overlay Category Tag */}
                        <div className="showcase-listing-type text-primary absolute top-3 left-3 rounded-full border border-slate-800/80 bg-slate-950/80 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase backdrop-blur-md">
                          {property.type}
                        </div>

                        <ListingStatusStamp
                          status={property.status}
                          listingType={property.listing_type}
                        />

                        {agencyDesign &&
                          !listingAvailabilityNotice(property.status) && (
                            <Button
                              type="button"
                              variant="outline"
                              aria-label={`Shortlist ${property.title}`}
                              aria-pressed={shortlist.ids.includes(property.id)}
                              title={
                                shortlist.ids.includes(property.id)
                                  ? 'Remove from shortlist'
                                  : 'Shortlist'
                              }
                              className="showcase-photo-shortlist absolute top-3 right-3 size-11 rounded-xl"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleShortlist(property.id);
                              }}
                            >
                              {shortlist.ids.includes(property.id) ? (
                                <BookmarkCheck className="size-5" />
                              ) : (
                                <Bookmark className="size-5" />
                              )}
                            </Button>
                          )}

                        <div
                          className="showcase-card-position"
                          aria-hidden="true"
                        >
                          <span>
                            {String(propertyIndex + 1).padStart(2, '0')}
                          </span>
                          <span className="showcase-card-position-divider">
                            /
                          </span>
                          <span>
                            {String(filteredProperties.length).padStart(2, '0')}
                          </span>
                        </div>

                        {interestStatus[property.id] === 'interested' && (
                          <div className="absolute top-3 right-3 rounded-full bg-emerald-500/90 px-2.5 py-0.5 text-[9px] font-extrabold tracking-wider text-white uppercase shadow-md backdrop-blur-sm">
                            Interested
                          </div>
                        )}
                      </div>

                      {/* Body Content */}
                      <div className="showcase-listing-body flex flex-1 flex-col justify-between p-5">
                        <div>
                          {agencyDesign && (
                            <div className="mb-3">
                              {' '}
                              <span className="showcase-listing-price text-lg leading-tight font-black text-white">
                                {property.listing_type === 'Rent' ||
                                property.listing_type === 'Built to Suit' ? (
                                  <span>
                                    {formatPrice(property.rent_per_month || 0)}
                                    /mo
                                  </span>
                                ) : property.listing_type === 'JV/JD' ? (
                                  <span>
                                    {property.owner_share_percent &&
                                    property.builder_share_percent
                                      ? `${property.owner_share_percent}:${property.builder_share_percent} share`
                                      : 'Enquire'}
                                  </span>
                                ) : property.teaser_gated ? (
                                  <span>
                                    {property.price_band || 'On request'}
                                  </span>
                                ) : (
                                  formatPrice(property.price)
                                )}
                              </span>
                            </div>
                          )}
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="truncate text-[10px] font-bold tracking-widest text-slate-500 uppercase">
                              {property.project ? `🏢 ${property.project}` : ''}
                            </span>
                            {property.property_code && (
                              <span className="shrink-0 rounded border border-slate-900/30 bg-slate-950/40 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-400">
                                {property.property_code}
                              </span>
                            )}
                          </div>
                          <h3
                            onClick={() => openPropertyModal(property)}
                            className="showcase-listing-title group-hover:text-primary line-clamp-1 cursor-pointer text-base font-bold text-white transition-colors"
                            title={property.title}
                          >
                            {property.title}
                          </h3>
                          <div className="mt-1 mb-3 flex items-center gap-1 text-xs text-slate-400">
                            <MapPin className="text-slate-650 size-3.5 shrink-0" />
                            <span className="truncate">
                              {property.sublocality && property.city
                                ? `${property.sublocality}, ${property.city}`
                                : property.city ||
                                  property.sublocality ||
                                  'Location shared on inquiry'}
                            </span>
                            {nearbyById.get(property.id)?.tier === 'nearby' &&
                              nearbyById.get(property.id)?.distance_km !=
                                null && (
                                <span className="bg-primary/10 text-primary ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold">
                                  {nearbyById.get(property.id)?.distance_km} km
                                  away
                                </span>
                              )}
                          </div>

                          {/* Specs Grid */}
                          <div className="showcase-listing-facts text-slate-350 mb-4 grid grid-cols-3 gap-2 border-y border-slate-900/60 py-3 text-xs font-semibold">
                            {[
                              'Flat/ Apartment',
                              'Residential House',
                              'Villa',
                              'Builder Floor Apartment',
                              'Penthouse',
                              'Studio Apartment',
                              'Farm House',
                              'House',
                            ].includes(property.type) ? (
                              <>
                                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                                  <BedDouble className="mb-0.5 size-3.5 text-slate-500" />
                                  <span>
                                    {property.bedrooms
                                      ? `${property.bedrooms} BHK`
                                      : '--'}
                                  </span>
                                </div>
                                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                                  <Bath className="mb-0.5 size-3.5 text-slate-500" />
                                  <span>
                                    {property.bathrooms
                                      ? `${property.bathrooms} Bath`
                                      : '--'}
                                  </span>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="col-span-2 flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                                  <span className="text-[10px] text-slate-500">
                                    Zoning
                                  </span>
                                  <span className="max-w-full truncate text-slate-300">
                                    {property.land_zone || 'Residential'}
                                  </span>
                                </div>
                              </>
                            )}
                            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                              <Maximize2 className="mb-0.5 size-3.5 text-slate-500" />
                              <span className="max-w-full truncate">
                                {isLand
                                  ? property.land_area
                                    ? `${property.land_area} ${property.land_area_unit || 'Sq.Ft.'}`
                                    : '--'
                                  : property.area_sqft
                                    ? `${property.area_sqft} ${property.area_unit || 'Sq.Ft.'}`
                                    : '--'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div>
                          {!agencyDesign &&
                            !listingAvailabilityNotice(property.status) && (
                              <Button
                                type="button"
                                variant="outline"
                                aria-label={`Shortlist ${property.title}`}
                                aria-pressed={shortlist.ids.includes(
                                  property.id
                                )}
                                onClick={() => toggleShortlist(property.id)}
                                className="mb-3 min-h-11 w-full gap-2"
                              >
                                {shortlist.ids.includes(property.id) ? (
                                  <BookmarkCheck className="size-4" />
                                ) : (
                                  <Bookmark className="size-4" />
                                )}
                                {shortlist.ids.includes(property.id)
                                  ? 'Shortlisted'
                                  : 'Shortlist'}
                              </Button>
                            )}
                          {/* Quick rating bar — hidden in agent mode */}
                          {!isAgentMode && (
                            <div className="showcase-card-rating mb-3 border-b border-slate-900/60 pb-3">
                              <PropertyRatingBar
                                compact
                                value={ratings[property.id]?.rating ?? null}
                                missReasons={
                                  ratings[property.id]?.miss_reasons ?? []
                                }
                                onRate={(rating) =>
                                  submitRating(property, rating)
                                }
                                onToggleReason={(reason) =>
                                  toggleMissReason(property, reason)
                                }
                                onHide={() => hideProperty(property)}
                              />
                            </div>
                          )}

                          {/* Price & Primary CTA */}
                          <div className="showcase-card-actions mt-2 flex items-center justify-between gap-2 pt-2">
                            <div className="showcase-card-footer-price flex flex-col">
                              <span className="text-slate-550 text-[10px] font-bold tracking-wider uppercase">
                                {property.listing_type === 'Rent' ||
                                property.listing_type === 'Built to Suit'
                                  ? 'Rent'
                                  : property.listing_type === 'JV/JD'
                                    ? 'JV / JD'
                                    : property.teaser_gated
                                      ? 'Guide Price'
                                      : 'Price'}
                              </span>
                              <span className="showcase-listing-price text-lg leading-tight font-black text-white">
                                {property.listing_type === 'Rent' ||
                                property.listing_type === 'Built to Suit' ? (
                                  <span>
                                    {formatPrice(property.rent_per_month || 0)}
                                    /mo
                                  </span>
                                ) : property.listing_type === 'JV/JD' ? (
                                  <span>
                                    {property.owner_share_percent &&
                                    property.builder_share_percent
                                      ? `${property.owner_share_percent}:${property.builder_share_percent} share`
                                      : 'Enquire'}
                                  </span>
                                ) : property.teaser_gated ? (
                                  <span>
                                    {property.price_band || 'On request'}
                                  </span>
                                ) : (
                                  formatPrice(property.price)
                                )}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <AddToInventory
                                propertyId={property.id}
                                title={property.title}
                                variant="icon"
                                probe={false}
                                signedOut={importViewerSignedOut}
                                onSignedOut={markImportViewerSignedOut}
                              />
                              {!isAgentMode &&
                                (displayPhone ||
                                  property.agent_details?.phone) && (
                                  <a
                                    href={getWhatsAppLink(property)}
                                    onClick={() =>
                                      trackWhatsAppInquiry(property)
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                    className="hover:bg-green-550 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-green-600 text-white shadow-md shadow-green-950/40 transition-all hover:scale-105"
                                    title="Inquire via WhatsApp"
                                  >
                                    <MessageCircle className="text-green-650 size-4.5 fill-white" />
                                  </a>
                                )}
                              <Button
                                size="icon"
                                onClick={(e) => handleShareListing(property, e)}
                                className="hover:bg-slate-850 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/60 text-slate-300 shadow-md transition-all hover:scale-105 hover:text-white"
                                title="Share Listing"
                              >
                                <Share2 className="size-4" />
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => openPropertyModal(property)}
                                className="hover:bg-slate-850 cursor-pointer rounded-xl border border-slate-900 bg-slate-950/60 text-xs font-semibold text-white"
                              >
                                Details
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!catalogueReady && (
                <div
                  role="status"
                  className="flex min-h-11 items-center justify-center gap-3 pt-8 text-sm text-slate-400"
                >
                  {catalogueFailed ? (
                    <>
                      Some listings could not be loaded.
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => window.location.reload()}
                        className="min-h-11 px-6"
                      >
                        Reload
                      </Button>
                    </>
                  ) : (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Loading more listings…
                    </>
                  )}
                </div>
              )}
              {catalogueReady && hasMoreListings && (
                <div ref={moreListingsRef} className="flex justify-center pt-8">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={showMoreListings}
                    className="min-h-11 px-6"
                  >
                    Show more listings
                  </Button>
                </div>
              )}
            </div>
          )}

          {showcaseStyle === 'map-discovery' && mapPanelOpen && (
            <aside className="showcase-map-aside">
              <ShowcaseMap
                key={shortlist.ids.join(':')}
                properties={filteredProperties}
                currency={settings?.currency || 'INR'}
                onOpen={openPropertyModal}
                shortlistedPropertyIds={shortlist.ids}
                onClose={() => {
                  setMapPanelOpen(false);
                  setMapView(false);
                }}
                renderListingAction={
                  offersImport
                    ? (property) => (
                        <AddToInventory
                          propertyId={property.id}
                          title={property.title}
                          variant="icon"
                          probe={!catalogIdSet.has(property.id)}
                          signedOut={importViewerSignedOut}
                          onSignedOut={markImportViewerSignedOut}
                        />
                      )
                    : undefined
                }
              />
            </aside>
          )}
        </div>
        {/* CTA Requirements Ingestion Banner */}
        <div className="relative mt-12 overflow-hidden rounded-3xl border border-slate-900/60 bg-gradient-to-r from-slate-900/40 via-indigo-950/10 to-slate-900/20 p-6 shadow-2xl backdrop-blur-xl transition-all duration-500 hover:border-slate-800/80 sm:p-8">
          {/* Decorative glows */}
          <div className="bg-primary/10 pointer-events-none absolute -top-20 -right-20 h-60 w-60 rounded-full blur-[80px]" />
          <div className="pointer-events-none absolute -bottom-20 -left-20 h-40 w-40 rounded-full bg-indigo-500/10 blur-[70px]" />

          <div className="relative z-10 grid grid-cols-1 items-center gap-6 lg:grid-cols-2">
            <div className="text-left">
              <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">
                Can&apos;t find your ideal property?
              </h2>
              <p className="mt-2 text-sm leading-relaxed font-medium text-slate-400">
                Tell the assistant what you&apos;re after — it will pull matches
                from this catalog straight away, and the team will follow up
                with the off-market ones on WhatsApp.
              </p>
              <Button
                onClick={openRequirementsModal}
                className="bg-primary hover:bg-primary-hover hover:shadow-primary/30 shadow-primary/25 mt-4 cursor-pointer rounded-xl px-6 py-5 text-xs font-bold text-white shadow-lg transition-all hover:scale-102"
              >
                Submit Requirements
              </Button>
            </div>
            {!isAgentMode && (
              <ShowcaseLeadBot
                variant="inline"
                accountId={accountId}
                properties={properties}
                whatsappLink={catalogWhatsAppLink}
                showcaseUrl={showcaseUrl}
                referrerContactId={referrerContactId}
                onSelectProperty={openPropertyModal}
                onWhatsAppClick={() =>
                  trackPixelEvent('Contact', {
                    contact_method: 'whatsapp_assistant',
                  })
                }
                onAccountClick={() =>
                  trackPixelEvent('CompleteRegistration', {
                    content_name: 'Buyer Den account',
                  })
                }
              />
            )}
          </div>
        </div>

        {/* Agency Services & Articles (only visible on main showcase, not in agent mode or destinations) */}
        {!isAgentMode && !projectInfo && !initialCategory && (
          <>
            {services.length > 0 && <ServicesSection services={services} />}
            <ArticlesSection articles={articles} />
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="mt-16 w-full border-t border-slate-900 bg-slate-950 py-6">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:px-6 md:flex-row lg:px-8">
          <p className="text-xs text-slate-500">
            © 2026 {siteName}. Powered by ConvoReal. All rights reserved.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-slate-500">
            {displayPhone && <span>Inquire: {displayPhone}</span>}
            <span className="text-slate-700">|</span>
            <a
              href={ownPortalSignupUrl()}
              target="_blank"
              rel="noopener"
              className="text-primary hover:text-primary/85 font-semibold transition-colors hover:underline"
            >
              {OWN_PORTAL_LINK_LABEL}
            </a>
            <span className="text-slate-700">|</span>
            <a
              href="/login"
              className="hover:text-primary transition-colors hover:underline"
            >
              Agent Portal
            </a>
          </div>
        </div>
      </footer>
      {!selectedProperty && !requirementsModalOpen && (
        <ShowcaseShortlist
          showcaseStyle={showcaseStyle}
          properties={shortlist.selected}
          accountId={accountId}
          referrerContactId={referrerContactId}
          sellerPage={sellerPageSlug}
          name={visitorName}
          phone={visitorPhone}
          email={visitorEmail}
          onRemove={toggleShortlist}
          onClear={clearShortlist}
          onSent={shortlist.clear}
          whatsappPhone={enquiryWhatsAppPhone()}
          onWhatsApp={(ids) =>
            ids.forEach((id) =>
              trackerRef.current?.track('whatsapp_click', id, {
                shortlist: true,
              })
            )
          }
          openRequest={shortlistOpenRequest}
        />
      )}
      {/* Property Detail Modal.
             Mobile/tablet: the card takes its natural height and the overlay
             itself scrolls — centering a taller-than-viewport card with
             items-center clipped its top half off-screen with no way to
             scroll up to it (the "partially visible" modal). The close
             button is pinned to the overlay so it survives the scroll.
             Desktop (lg): side-by-side panes capped at 90dvh, details
             pane scrolls internally. */}
      {/* A teaser-gated listing gets the gate INSTEAD of the detail
          modal — the detail modal renders fields the server withheld,
          so it has nothing to show and would only look broken. */}
      {selectedProperty?.teaser_gated && (
        <TeaserGate
          property={selectedProperty}
          accountId={accountId}
          visitorName={visitorName}
          visitorPhone={visitorPhone}
          visitorRef={visitorRef}
          shareId={shareId}
          onSaveVisitorInfo={saveVisitorInfo}
          onClose={closePropertyModal}
        />
      )}

      {shareGateFor && (
        <ShareGate
          propertyTitle={shareGateFor.title}
          identified={hasVisitorIdentity(visitorName, visitorPhone)}
          initialName={visitorName}
          initialPhone={visitorPhone}
          submitting={shareGateSubmitting}
          onShare={(identity) => handleShareGateShare(shareGateFor, identity)}
          onClose={() => setShareGateFor(null)}
          onStep={(step) => trackGateStep('share', step)}
        />
      )}

      {selectedProperty && viewingGated && (
        <VisitorGate
          property={selectedProperty}
          siteName={siteName}
          initialName={visitorName}
          initialPhone={visitorPhone}
          submitting={captureSubmitting}
          onSubmit={(name, phone) =>
            handleCaptureSubmit(selectedProperty, name, phone, 'viewing_gate')
          }
          onBack={closePropertyModal}
          onStep={(step) => trackGateStep('viewing', step)}
        />
      )}

      {selectedProperty && !selectedProperty.teaser_gated && !viewingGated && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-md">
          <div className="sticky top-0 z-20 h-0 lg:hidden">
            <button
              onClick={closePropertyModal}
              className="absolute top-3 right-3 cursor-pointer rounded-full border border-slate-700 bg-slate-950/80 p-2 text-slate-300 hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>
          <div
            className="flex min-h-full items-center justify-center sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) closePropertyModal();
            }}
          >
            <div className="animate-zoom-in relative flex w-full max-w-4xl flex-col border border-slate-900/60 bg-slate-900/85 shadow-2xl backdrop-blur-xl sm:rounded-3xl lg:max-h-[90dvh] lg:flex-row lg:overflow-hidden">
              {/* Close Button */}
              <button
                onClick={closePropertyModal}
                className="absolute top-3 right-3 z-10 hidden cursor-pointer rounded-full border border-slate-800/80 bg-slate-950/80 p-1.5 text-slate-400 hover:text-white lg:block"
              >
                <X className="size-4" />
              </button>

              {/* Left Pane: Gallery — shrink-0 so the details pane below
                can't squeeze it (or its thumbnail strip) on mobile.
                45dvh gives portrait listing videos a usable stage.
                overflow-hidden keeps anything inside the 45dvh box: the
                pane is positioned, so an overflowing child paints over
                the details pane below it (the card's own overflow-hidden
                only clips at the card edge). */}
              <div className="relative flex h-[45dvh] min-h-[300px] w-full shrink-0 flex-col overflow-hidden bg-slate-950 lg:h-auto lg:w-[50%] lg:shrink">
                {detailMediaCount > 0 ? (
                  <>
                    {/* Main Viewer — photos first, the listing video as
                      the last slide of the same carousel. Touch swipe
                      navigates alongside the arrow buttons.
                      min-h-0 (and no h-full) so it yields the thumbnail
                      strip's 64px: with an automatic minimum size the
                      viewer refused to shrink and the strip was pushed
                      over the title below it. */}
                    <div
                      className="relative flex min-h-0 w-full flex-1 items-center justify-center bg-slate-950"
                      onTouchStart={(e) => {
                        detailTouchXRef.current = e.touches[0].clientX;
                      }}
                      onTouchEnd={(e) => {
                        const startX = detailTouchXRef.current;
                        detailTouchXRef.current = null;
                        // A drag on the video element is scrubbing, not a swipe.
                        if (
                          startX === null ||
                          (e.target as HTMLElement).tagName === 'VIDEO'
                        )
                          return;
                        const delta = e.changedTouches[0].clientX - startX;
                        if (Math.abs(delta) < 50 || detailMediaCount < 2)
                          return;
                        setActiveImageIdx((prev) =>
                          delta < 0
                            ? prev < detailMediaCount - 1
                              ? prev + 1
                              : 0
                            : prev > 0
                              ? prev - 1
                              : detailMediaCount - 1
                        );
                      }}
                    >
                      {isVideoSlide ? (
                        detailYouTubeId ? (
                          <iframe
                            src={`https://www.youtube-nocookie.com/embed/${detailYouTubeId}`}
                            title={`${selectedProperty.title} — listing video`}
                            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                            className="h-full w-full"
                          />
                        ) : (
                          <video
                            src={detailVideoUrl!}
                            controls
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-contain"
                          />
                        )
                      ) : (
                        <ListingPhoto
                          sizes={DETAIL_PHOTO_SIZES}
                          imageRef={heroImageRef}
                          src={detailImages[activeImageIdx]}
                          alt={selectedProperty.title}
                          fetchPriority="high"
                          onLoad={settleHero}
                          onError={settleHero}
                          className="h-full w-full object-contain"
                        />
                      )}

                      {!isVideoSlide && (
                        <ListingStatusStamp
                          status={selectedProperty.status}
                          listingType={selectedProperty.listing_type}
                          size="detail"
                        />
                      )}

                      {/* Slider Navigation */}
                      {detailMediaCount > 1 && (
                        <>
                          <button
                            onClick={() => {
                              trackerRef.current?.track(
                                'gallery',
                                selectedProperty.id
                              );
                              setActiveImageIdx((prev) =>
                                prev > 0 ? prev - 1 : detailMediaCount - 1
                              );
                            }}
                            className="text-slate-350 absolute top-1/2 left-2 -translate-y-1/2 cursor-pointer rounded-full border border-slate-800/40 bg-slate-950/60 p-1 hover:text-white"
                          >
                            <ChevronLeft className="size-4" />
                          </button>
                          <button
                            onClick={() => {
                              trackerRef.current?.track(
                                'gallery',
                                selectedProperty.id
                              );
                              setActiveImageIdx((prev) =>
                                prev < detailMediaCount - 1 ? prev + 1 : 0
                              );
                            }}
                            className="text-slate-350 absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-full border border-slate-800/40 bg-slate-950/60 p-1 hover:text-white"
                          >
                            <ChevronRight className="size-4" />
                          </button>
                        </>
                      )}
                    </div>

                    {/* Thumbnail Row */}
                    {detailMediaCount > 1 && (
                      <div className="border-slate-850 flex h-16 shrink-0 gap-1.5 overflow-x-auto border-t bg-slate-950/80 p-2">
                        {detailImages.map((imgUrl, i) => (
                          <button
                            key={imgUrl}
                            onClick={() => setActiveImageIdx(i)}
                            className={`h-12 w-16 shrink-0 cursor-pointer overflow-hidden rounded border-2 transition-all ${
                              !isVideoSlide && activeImageIdx === i
                                ? 'border-primary'
                                : 'border-transparent opacity-60 hover:opacity-100'
                            }`}
                          >
                            <ListingPhoto
                              sizes="64px"
                              src={heroSettled ? imgUrl : undefined}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ))}
                        {detailHasVideo && (
                          <button
                            onClick={() =>
                              setActiveImageIdx(detailImages.length)
                            }
                            className={`relative h-12 w-16 shrink-0 cursor-pointer overflow-hidden rounded border-2 transition-all ${
                              isVideoSlide
                                ? 'border-primary'
                                : 'border-transparent opacity-60 hover:opacity-100'
                            }`}
                            title="Listing video"
                          >
                            {detailYouTubeId ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={`https://i.ytimg.com/vi/${detailYouTubeId}/mqdefault.jpg`}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="h-full w-full bg-slate-900" />
                            )}
                            <span className="absolute inset-0 flex items-center justify-center bg-slate-950/40">
                              <Play className="size-4 fill-white text-white" />
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-slate-650 flex h-full w-full flex-1 flex-col items-center justify-center gap-2 bg-slate-950">
                    <Building className="size-16 opacity-30" />
                    <span className="text-xs font-semibold text-slate-500">
                      No Photos Available
                    </span>
                    <ListingStatusStamp
                      status={selectedProperty.status}
                      listingType={selectedProperty.listing_type}
                      size="detail"
                    />
                  </div>
                )}
              </div>

              {/* Right Pane: Details & Form. Mobile: natural height, the
                overlay scrolls the whole card as one flow. Desktop: the
                pane scrolls internally inside the 90dvh card. */}
              <div className="flex w-full flex-col justify-between p-6 lg:max-h-[90dvh] lg:w-[50%] lg:overflow-y-auto">
                {/* Header Info */}
                <div className="space-y-4">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="text-primary flex items-center gap-1.5 text-xs font-extrabold tracking-widest uppercase">
                        <Building className="size-3.5" />
                        {selectedProperty.type}
                      </div>
                      {/* lg:mr-8 clears the card's absolute close button,
                        which sat over the tail of the code chip. */}
                      <div className="flex shrink-0 items-center gap-2 lg:mr-8">
                        <AddToInventory
                          propertyId={selectedProperty.id}
                          signedOut={importViewerSignedOut}
                          onSignedOut={markImportViewerSignedOut}
                          probe={!catalogIdSet.has(selectedProperty.id)}
                        />
                        {/* Buyers only: a co-broker gets the attributed
                          "Get My Share Link" below instead, and an
                          unattributed link beside it would quietly break
                          the chain that block exists to keep. */}
                        {!isAgentMode && (
                          <button
                            type="button"
                            onClick={(e) =>
                              handleShareListing(selectedProperty, e)
                            }
                            title="Share this property"
                            aria-label="Share this property"
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition-colors hover:border-slate-700 hover:text-white"
                          >
                            <Share2 className="size-3.5" />
                            Share
                          </button>
                        )}
                        {selectedProperty.property_code && (
                          <span className="rounded border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400 select-all">
                            {selectedProperty.property_code}
                          </span>
                        )}
                      </div>
                    </div>
                    <h2 className="text-xl leading-tight font-bold text-white">
                      {selectedProperty.title}
                    </h2>
                    <div className="mt-1 flex items-center gap-1 text-xs text-slate-400">
                      <MapPin className="text-slate-550 size-3.5" />
                      <span>
                        {selectedProperty.sublocality && selectedProperty.city
                          ? `${selectedProperty.sublocality}, ${selectedProperty.city}`
                          : selectedProperty.city ||
                            selectedProperty.sublocality ||
                            'Location shared on inquiry'}
                      </span>
                    </div>
                  </div>

                  {selectedAvailabilityNotice && (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                      <div>
                        <h5 className="text-[11px] font-extrabold tracking-wider text-amber-500 uppercase">
                          {selectedAvailabilityNotice.label}
                        </h5>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
                          {selectedAvailabilityNotice.message}
                        </p>
                      </div>
                    </div>
                  )}

                  {showViewCapture && !identifiedVisitor && !isAgentMode && (
                    <VisitorCapturePrompt
                      title="Browsing a few? Get the details on WhatsApp"
                      body="Exact locations, documents and price updates for the listings you like, straight to your WhatsApp."
                      submitLabel="Send me updates"
                      initialName={visitorName}
                      initialPhone={visitorPhone}
                      submitting={captureSubmitting}
                      onSubmit={(name, phone) =>
                        handleCaptureSubmit(
                          selectedProperty,
                          name,
                          phone,
                          'browsing_capture'
                        )
                      }
                      onDismiss={dismissBrowsingCapture}
                    />
                  )}

                  {/* Price Box */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-900/80 bg-slate-950/65 p-4 backdrop-blur-md md:flex-row md:items-center">
                    <div className="flex flex-col">
                      <span className="text-slate-550 text-[10px] font-bold tracking-wider uppercase">
                        {selectedProperty.listing_type === 'Rent' ||
                        selectedProperty.listing_type === 'Built to Suit'
                          ? 'Rent'
                          : selectedProperty.listing_type === 'JV/JD'
                            ? 'JV / JD'
                            : 'Price'}
                      </span>
                      <span className="text-2xl leading-tight font-black text-white">
                        {selectedProperty.listing_type === 'Rent' ||
                        selectedProperty.listing_type === 'Built to Suit' ? (
                          <span>
                            {formatPrice(selectedProperty.rent_per_month || 0)}
                            /mo
                          </span>
                        ) : selectedProperty.listing_type === 'JV/JD' ? (
                          <span>
                            {selectedProperty.owner_share_percent &&
                            selectedProperty.builder_share_percent
                              ? `${selectedProperty.owner_share_percent}:${selectedProperty.builder_share_percent} share`
                              : 'Enquire'}
                          </span>
                        ) : (
                          formatPrice(selectedProperty.price)
                        )}
                      </span>
                      {(selectedProperty.listing_type === 'Rent' ||
                        selectedProperty.listing_type === 'Built to Suit') &&
                      (selectedProperty.maintenance ||
                        selectedProperty.advance ||
                        selectedProperty.gst) ? (
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium text-slate-400">
                          {selectedProperty.maintenance &&
                          selectedProperty.maintenance > 0 ? (
                            <span>
                              Maint: {formatPrice(selectedProperty.maintenance)}
                            </span>
                          ) : null}
                          {selectedProperty.advance &&
                          selectedProperty.advance > 0 ? (
                            <span>
                              Deposit: {formatPrice(selectedProperty.advance)}
                            </span>
                          ) : null}
                          {selectedProperty.gst && selectedProperty.gst > 0 ? (
                            <span>
                              GST: {formatPrice(selectedProperty.gst)}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {selectedProperty.listing_type === 'JV/JD' &&
                      (selectedProperty.jv_structure ||
                        selectedProperty.goodwill_amount ||
                        selectedProperty.price > 0) ? (
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium text-slate-400">
                          {selectedProperty.jv_structure ? (
                            <span>
                              Structure: {selectedProperty.jv_structure}
                            </span>
                          ) : null}
                          {selectedProperty.price > 0 ? (
                            <span>
                              Est. value: {formatPrice(selectedProperty.price)}
                            </span>
                          ) : null}
                          {selectedProperty.goodwill_amount &&
                          selectedProperty.goodwill_amount > 0 ? (
                            <span>
                              Goodwill:{' '}
                              {formatPrice(selectedProperty.goodwill_amount)}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    {!isAgentMode &&
                      (displayPhone ||
                        selectedProperty.agent_details?.phone) && (
                        <a
                          href={getWhatsAppLink(selectedProperty)}
                          onClick={() => trackWhatsAppInquiry(selectedProperty)}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:bg-green-550 animate-pulse-slow flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-green-600 px-5 py-3 text-xs font-bold text-white shadow-md shadow-green-950/30 transition-all hover:scale-[1.02]"
                        >
                          <MessageCircle className="size-4 fill-white text-green-600" />
                          WhatsApp Inquiry
                        </a>
                      )}
                  </div>

                  {/* Location on Map — agent mode, or a share grant that
                    unmasked this link (?g=) */}
                  {(isAgentMode || selectedProperty.location_revealed) &&
                    selectedProperty.google_map_link &&
                    (() => {
                      const pin = propertyMapPin(selectedProperty);
                      if (!pin) return null;
                      return (
                        <div className="border-slate-850 space-y-2 rounded-xl border bg-slate-950/50 p-3.5">
                          <div className="flex items-start gap-2.5">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-500/20 bg-amber-500/10">
                              <MapPin className="size-4 text-amber-500" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <h5 className="text-[11px] font-extrabold tracking-wider text-amber-500 uppercase">
                                Location on Map
                              </h5>
                              <a
                                href={pin.mapUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() =>
                                  trackerRef.current?.track(
                                    'map_click',
                                    selectedProperty.id
                                  )
                                }
                                className="mt-1.5 inline-flex items-center gap-1.5 text-xs break-all text-blue-400 underline underline-offset-2 hover:text-blue-300"
                              >
                                <MapPin className="size-3.5 shrink-0" />
                                {pin.mapUrl.length > 60
                                  ? pin.mapUrl.substring(0, 60) + '...'
                                  : pin.mapUrl}
                              </a>
                            </div>
                          </div>
                          {pin.embedUrl && (
                            <div className="h-40 overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                              <iframe
                                title="Property Location"
                                src={pin.embedUrl}
                                width="100%"
                                height="100%"
                                style={{ border: 0 }}
                                allowFullScreen
                                loading="lazy"
                                referrerPolicy="no-referrer-when-downgrade"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}

                  {/* Masked Exact Location Block — shown to buyers, and to
                    co-broker (agent-mode) viewers when the listing's
                    location is guarded. A share grant stands it down:
                    there is nothing left to request. */}
                  {!selectedProperty.location_revealed &&
                    (!isAgentMode || selectedProperty.location_guarded) && (
                      <div
                        ref={locationBlockRef}
                        className="border-slate-850 group relative space-y-2 overflow-hidden rounded-xl border bg-slate-950/50 p-3.5 backdrop-blur-sm"
                      >
                        <div className="from-primary/5 pointer-events-none absolute inset-0 bg-gradient-to-r via-transparent to-transparent" />
                        <div className="flex items-start gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-500/20 bg-amber-500/10">
                            <MapPin className="size-4 text-amber-500" />
                          </div>
                          <div>
                            <h5 className="text-[11px] font-extrabold tracking-wider text-amber-500 uppercase">
                              Exact Address Masked
                            </h5>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                              Street address & Google Maps pin link are hidden
                              for privacy.
                              {(selectedProperty.private_images_count ?? 0) >
                                0 && !selectedProperty.private_images_revealed
                                ? ` ${selectedProperty.private_images_count} more photo${(selectedProperty.private_images_count ?? 0) > 1 ? 's' : ''} and the exact location are shared on request.`
                                : ' They are shared directly to your WhatsApp number on request approval.'}
                            </p>
                          </div>
                        </div>
                        <div className="pl-9 font-mono text-[10px] text-slate-400 opacity-25 blur-[2px] filter select-none">
                          Exact coordinates: 12.9348° N, 77.6189° E. Map pin:
                          https://maps.google.com/?q=...
                        </div>
                        <div className="relative pl-9">
                          {locReqSuccess === selectedProperty.id ? (
                            <div className="flex items-center gap-2 text-[11px] font-semibold text-emerald-400">
                              <CheckCircle className="size-3.5 shrink-0" />
                              Request submitted — you&apos;ll receive the exact
                              location on WhatsApp once approved.
                            </div>
                          ) : locReqOpen ? (
                            <form
                              onSubmit={handleLocReqSubmit}
                              className="space-y-2"
                            >
                              <div className="grid grid-cols-2 gap-2">
                                <Input
                                  required
                                  value={locReqName}
                                  onChange={(e) =>
                                    setLocReqName(e.target.value)
                                  }
                                  placeholder="Your Name"
                                  className="h-8 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                                />
                                <Input
                                  required
                                  type="tel"
                                  value={locReqPhone}
                                  onChange={(e) =>
                                    setLocReqPhone(e.target.value)
                                  }
                                  placeholder="WhatsApp Number"
                                  className="h-8 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                                />
                              </div>
                              <Button
                                type="submit"
                                disabled={locReqSubmitting}
                                className="bg-primary hover:bg-primary-hover text-primary-foreground flex h-8 w-full items-center justify-center gap-2 text-xs font-bold"
                              >
                                {locReqSubmitting ? (
                                  <div className="border-primary-foreground h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent" />
                                ) : (
                                  <Send className="size-3" />
                                )}
                                Request Exact Location
                              </Button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setLocReqName(visitorName);
                                setLocReqPhone(visitorPhone);
                                setLocReqOpen(true);
                              }}
                              className="text-primary hover:text-primary/85 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold"
                            >
                              <MapPin className="size-3.5" />
                              Request Exact Location
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                  {/* Co-broker re-share link — clean view only. Whoever
                    holds a forwarded link mints their own attributed
                    link here, keeping onward shares visible to the
                    location-consent chain. Needs an attribution to hang
                    the new hop from, so it is hidden on an unattributed
                    visit rather than offering a form the API refuses. */}
                  {isAgentMode && visitorRef && (
                    <div className="border-slate-850 space-y-2 rounded-xl border bg-slate-950/50 p-3.5">
                      <div className="flex items-start gap-2.5">
                        <div className="bg-primary/10 border-primary/20 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border">
                          <Share2 className="text-primary size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h5 className="text-primary text-[11px] font-extrabold tracking-wider uppercase">
                            Forwarding this property?
                          </h5>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                            Get your own share link. Location requests from
                            people you share it with come to you first — their
                            details stay private to you.
                          </p>
                        </div>
                      </div>
                      <div className="pl-9">
                        {reshareLink ? (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span className="flex-1 truncate rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 font-mono text-[11px] text-slate-300">
                                {reshareLink}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(
                                      reshareLink
                                    );
                                    setReshareCopied(true);
                                    setTimeout(
                                      () => setReshareCopied(false),
                                      3000
                                    );
                                  } catch (err) {
                                    console.error(
                                      'Clipboard write failed:',
                                      err
                                    );
                                    const textArea =
                                      document.createElement('textarea');
                                    textArea.value = reshareLink;
                                    textArea.style.position = 'fixed';
                                    textArea.style.opacity = '0';
                                    document.body.appendChild(textArea);
                                    textArea.focus();
                                    textArea.select();
                                    const copied =
                                      typeof document.execCommand ===
                                        'function' &&
                                      document.execCommand('copy');
                                    document.body.removeChild(textArea);
                                    if (copied) {
                                      setReshareCopied(true);
                                      setTimeout(
                                        () => setReshareCopied(false),
                                        3000
                                      );
                                    } else {
                                      toast.error(
                                        'Could not copy the link. Please try again.'
                                      );
                                    }
                                  }
                                }}
                                className="bg-primary hover:bg-primary-hover text-primary-foreground h-8 shrink-0 px-3 text-[11px] font-bold"
                              >
                                {reshareCopied ? 'Copied!' : 'Copy'}
                              </Button>
                            </div>
                            <p className="text-[10px] text-slate-500">
                              Also sent to your WhatsApp — forward it from
                              there.
                            </p>
                          </div>
                        ) : reshareOpen ? (
                          <form
                            onSubmit={handleReshareSubmit}
                            className="space-y-2"
                          >
                            <div className="grid grid-cols-2 gap-2">
                              <Input
                                required
                                value={reshareName}
                                onChange={(e) => setReshareName(e.target.value)}
                                placeholder="Your Name"
                                className="h-8 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                              />
                              <Input
                                required
                                type="tel"
                                value={resharePhone}
                                onChange={(e) =>
                                  setResharePhone(e.target.value)
                                }
                                placeholder="Your WhatsApp Number"
                                className="h-8 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                              />
                            </div>
                            <Button
                              type="submit"
                              disabled={reshareSubmitting}
                              className="bg-primary hover:bg-primary-hover text-primary-foreground flex h-8 w-full items-center justify-center gap-2 text-xs font-bold"
                            >
                              {reshareSubmitting ? (
                                <div className="border-primary-foreground h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent" />
                              ) : (
                                <Share2 className="size-3" />
                              )}
                              Get My Share Link
                            </Button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setReshareName(visitorName);
                              setResharePhone(visitorPhone);
                              setReshareOpen(true);
                            }}
                            className="text-primary hover:text-primary/85 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold"
                          >
                            <Share2 className="size-3.5" />
                            Get My Share Link
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {isAgentMode && initialOnboardOffer && displayPhone && (
                    <div className="border-primary/30 bg-primary/10 rounded-xl border p-3.5">
                      <div className="flex items-start gap-2.5">
                        <div className="border-primary/20 bg-primary/10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border">
                          <FolderInput className="text-primary size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h5 className="text-primary text-[11px] font-extrabold tracking-wider uppercase">
                            Share it with your branding
                          </h5>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
                            Request a ConvoReal invite. After you join with this
                            WhatsApp number, the listing enters your Pending
                            Review inventory with its source attribution intact.
                          </p>
                          <Button
                            type="button"
                            onClick={() => {
                              const phone = displayPhone.replace(/\D/g, '');
                              const title =
                                selectedProperty?.title || 'this property';
                              const code = selectedProperty?.property_code
                                ? ` (${selectedProperty.property_code})`
                                : '';
                              const message = `Hi, I would like a ConvoReal invite so I can add and re-share ${title}${code} from my own inventory with my name or agency details.`;
                              window.open(
                                `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
                                '_blank',
                                'noopener'
                              );
                            }}
                            className="bg-primary text-primary-foreground hover:bg-primary-hover mt-2 h-8 px-3 text-[11px] font-bold"
                          >
                            <UserPlus className="size-3.5" />
                            Request ConvoReal Invite
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Grid Technical Specifications */}
                  {hasSpecs && (
                    <div>
                      <h4 className="mb-2 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        Specifications
                      </h4>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        {selectedProperty.project && (
                          <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                            <span className="block text-[9px] font-bold text-slate-500 uppercase">
                              Project Name
                            </span>
                            <span className="font-semibold text-slate-200">
                              {selectedProperty.project}
                            </span>
                          </div>
                        )}

                        {isSelectedPropertyLand
                          ? selectedProperty.land_area && (
                              <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                                  Land Area
                                </span>
                                <span className="font-semibold text-slate-200">
                                  {selectedProperty.land_area.toLocaleString(
                                    'en-IN'
                                  )}{' '}
                                  {selectedProperty.land_area_unit || 'Sq.Ft.'}
                                </span>
                              </div>
                            )
                          : selectedProperty.area_sqft && (
                              <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                                  Total Area
                                </span>
                                <span className="font-semibold text-slate-200">
                                  {selectedProperty.area_sqft.toLocaleString(
                                    'en-IN'
                                  )}{' '}
                                  {selectedProperty.area_unit || 'Sq.Ft.'}
                                </span>
                              </div>
                            )}

                        {selectedProperty.facing_direction && (
                          <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                            <span className="block text-[9px] font-bold text-slate-500 uppercase">
                              Facing Direction
                            </span>
                            <span className="font-semibold text-slate-200">
                              {selectedProperty.facing_direction}
                            </span>
                          </div>
                        )}

                        {selectedProperty.dimensions && (
                          <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                            <span className="block text-[9px] font-bold text-slate-500 uppercase">
                              Dimensions
                            </span>
                            <span className="font-semibold text-slate-200">
                              {selectedProperty.dimensions}
                            </span>
                          </div>
                        )}

                        {selectedProperty.land_zone && (
                          <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                            <span className="block text-[9px] font-bold text-slate-500 uppercase">
                              Land Zone / Zoning
                            </span>
                            <span className="font-semibold text-slate-200">
                              {selectedProperty.land_zone}
                            </span>
                          </div>
                        )}

                        {selectedProperty.road_width && (
                          <div className="border-slate-850/40 rounded border bg-slate-950/20 p-2.5">
                            <span className="block text-[9px] font-bold text-slate-500 uppercase">
                              Road Width
                            </span>
                            <span className="font-semibold text-slate-200">
                              {selectedProperty.road_width}{' '}
                              {selectedProperty.road_width_unit || 'Ft.'}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Description */}
                  {selectedProperty.description && (
                    <div>
                      <h4 className="mb-1 flex items-center gap-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        <FileText className="text-slate-650 size-3.5" />
                        About Property
                      </h4>
                      <p className="text-slate-350 rounded-xl border border-slate-900 bg-slate-950/10 p-3 text-xs leading-relaxed whitespace-pre-line">
                        {selectedProperty.description}
                      </p>
                    </div>
                  )}

                  {/* Nearby Highlights */}
                  {selectedProperty.nearby_highlights &&
                    selectedProperty.nearby_highlights.length > 0 && (
                      <div>
                        <h4 className="mb-1 flex items-center gap-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                          <Calendar className="text-slate-650 size-3.5" />
                          Landmarks & Highlights
                        </h4>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {selectedProperty.nearby_highlights.map((hl) => (
                            <span
                              key={hl}
                              className="border-slate-850 rounded border bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-300"
                            >
                              📍 {hl}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                </div>

                {/* ─── Documents — a share grant (?g=) delivers the files
                   inline; otherwise buyers ask and the agent approves ─── */}
                {grantedDocuments.length === 0 &&
                  (selectedProperty.land_document_types?.length ?? 0) > 0 && (
                    <div className="mt-4" data-testid="land-document-types">
                      <h4 className="mb-1 flex items-center gap-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        <FileText className="text-slate-650 size-3.5" />
                        Land Documents Available
                      </h4>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selectedProperty.land_document_types!.map((type) => (
                          <span
                            key={type}
                            className="border-slate-850 inline-flex items-center gap-1 rounded border bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-300"
                          >
                            <CheckCircle className="size-3 text-emerald-400" />
                            {type}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                {grantedDocuments.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    <h4 className="flex items-center gap-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                      <FileText className="text-slate-650 size-3.5" />
                      Property Documents ({grantedDocuments.length})
                    </h4>
                    {grantedDocuments.map((doc, idx) => (
                      <a
                        key={idx}
                        href={doc.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:bg-slate-850 hover:border-primary/40 group flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 transition-all"
                      >
                        <div className="flex items-center gap-3 truncate">
                          <div className="bg-primary/10 border-primary/20 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border">
                            <FileText className="text-primary size-4" />
                          </div>
                          <p className="group-hover:text-primary truncate text-xs font-semibold text-white transition-colors">
                            {doc.title?.trim() ||
                              documentDisplayName(doc.url, idx)}
                          </p>
                        </div>
                        <Download className="group-hover:text-primary size-4 shrink-0 text-slate-500 transition-colors" />
                      </a>
                    ))}
                  </div>
                ) : !isAgentMode ? (
                  <div className="mt-4">
                    {docReqSuccess === selectedProperty.id ? (
                      <div className="flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4">
                        <CheckCircle className="mt-0.5 size-5 shrink-0 text-emerald-400" />
                        <div>
                          <p className="text-sm font-bold text-white">
                            Request Submitted!
                          </p>
                          <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                            The agent will review your request and send the
                            documents to your WhatsApp number once approved.
                          </p>
                        </div>
                      </div>
                    ) : docReqOpen ? (
                      <form
                        onSubmit={handleDocRequestSubmit}
                        className="border-primary/20 space-y-3 rounded-xl border bg-slate-950/60 p-4"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <FileText className="text-primary size-4" />
                            <h4 className="text-xs font-bold tracking-wider text-white uppercase">
                              Request Property Documents
                            </h4>
                          </div>
                          <button
                            type="button"
                            onClick={() => setDocReqOpen(false)}
                            className="cursor-pointer text-slate-500 hover:text-slate-300"
                          >
                            <X className="size-4" />
                          </button>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-400">
                          Enter your details below. The agent will review and
                          send documents to your WhatsApp once approved.
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                          <Input
                            required
                            value={docReqName}
                            onChange={(e) => setDocReqName(e.target.value)}
                            placeholder="Your Name"
                            className="border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                          />
                          <Input
                            required
                            type="tel"
                            value={docReqPhone}
                            onChange={(e) => setDocReqPhone(e.target.value)}
                            placeholder="WhatsApp Number"
                            className="border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                          />
                        </div>
                        <Input
                          type="email"
                          value={docReqEmail}
                          onChange={(e) => setDocReqEmail(e.target.value)}
                          placeholder="Email Address (Optional)"
                          className="w-full border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                        />
                        <Button
                          type="submit"
                          disabled={docReqSubmitting}
                          className="bg-primary hover:bg-primary-hover text-primary-foreground flex w-full items-center justify-center gap-2 text-xs font-bold"
                        >
                          {docReqSubmitting ? (
                            <div className="border-primary-foreground h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
                          ) : (
                            <Send className="size-3.5" />
                          )}
                          Submit Document Request
                        </Button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDocReqName(visitorName);
                          setDocReqPhone(visitorPhone);
                          setDocReqEmail(visitorEmail);
                          setDocReqOpen(true);
                        }}
                        className="hover:border-primary/40 group flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-3 text-xs font-semibold text-slate-300 transition-all hover:bg-slate-900 hover:text-white"
                      >
                        <FileText className="text-primary size-4 transition-transform group-hover:scale-110" />
                        Request Property Documents
                      </button>
                    )}
                  </div>
                ) : null}

                {!selectedAvailabilityNotice && (
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={`Shortlist ${selectedProperty.title}`}
                    aria-pressed={shortlist.ids.includes(selectedProperty.id)}
                    onClick={() => toggleShortlist(selectedProperty.id)}
                    className="mt-6 min-h-11 w-full gap-2"
                  >
                    {shortlist.ids.includes(selectedProperty.id) ? (
                      <BookmarkCheck className="size-4" />
                    ) : (
                      <Bookmark className="size-4" />
                    )}
                    {shortlist.ids.includes(selectedProperty.id)
                      ? 'Shortlisted'
                      : 'Shortlist this property'}
                  </Button>
                )}

                {/* Inquiry Form Block — hidden in agent mode */}
                {!isAgentMode && (
                  <div className="border-slate-850 mt-6 space-y-4 border-t pt-6">
                    {/* Agent Profile & Direct Message option */}
                    {selectedProperty.agent_details && (
                      <div className="border-slate-850 space-y-3 rounded-xl border bg-slate-950/40 p-4">
                        <div className="flex items-center justify-between">
                          <h4 className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                            Managing Agent
                          </h4>
                          <span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-400 select-all">
                            ID:{' '}
                            {selectedProperty.agent_details.id.substring(0, 8)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            {selectedProperty.agent_details.avatar_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={storagePublicUrl(
                                  selectedProperty.agent_details.avatar_url
                                )}
                                alt={selectedProperty.agent_details.name}
                                className="size-10 rounded-full border border-slate-800 object-cover"
                              />
                            ) : (
                              <div className="bg-primary/25 border-primary/40 text-primary flex size-10 items-center justify-center rounded-full border text-sm font-black">
                                {selectedProperty.agent_details.name
                                  .charAt(0)
                                  .toUpperCase()}
                              </div>
                            )}
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-white">
                                {selectedProperty.agent_details.name}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                Listing Specialist
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <a
                              href={`tel:${selectedProperty.agent_details.phone.replace(/\D/g, '')}`}
                              onClick={() =>
                                trackPixelEvent('Contact', {
                                  content_name: selectedProperty.title,
                                  content_ids: [
                                    selectedProperty.property_code ||
                                      selectedProperty.id,
                                  ],
                                  contact_method: 'phone',
                                })
                              }
                              className="hover:bg-slate-850 text-slate-250 flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 text-[11px] font-semibold hover:text-white"
                            >
                              <Phone className="text-primary size-3" />
                              Call
                            </a>
                            <a
                              href={getWhatsAppLink(selectedProperty)}
                              onClick={() =>
                                trackWhatsAppInquiry(selectedProperty)
                              }
                              target="_blank"
                              rel="noreferrer"
                              className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-green-600 px-3 text-[11px] font-bold text-white shadow-md shadow-green-950/20 hover:bg-green-500"
                            >
                              <MessageCircle className="text-green-650 size-3.5 fill-white" />
                              Chat
                            </a>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Ask about this property — AI Q&A funnel */}
                    {!selectedAvailabilityNotice && (
                      <AskPropertyChat
                        accountId={accountId}
                        propertyId={selectedProperty.id}
                        propertyTitle={selectedProperty.title}
                        whatsappLink={getWhatsAppLink(selectedProperty)}
                        prefillName={inquiryName}
                        prefillPhone={inquiryPhone}
                        onWhatsAppClick={() =>
                          trackWhatsAppInquiry(selectedProperty)
                        }
                      />
                    )}

                    {!isAgentMode && (
                      <PropertyRatingBar
                        value={ratings[selectedProperty.id]?.rating ?? null}
                        missReasons={
                          ratings[selectedProperty.id]?.miss_reasons ?? []
                        }
                        onRate={(rating) =>
                          submitRating(selectedProperty, rating)
                        }
                        onToggleReason={(reason) =>
                          toggleMissReason(selectedProperty, reason)
                        }
                        onHide={() => {
                          hideProperty(selectedProperty);
                          closePropertyModal();
                        }}
                      />
                    )}
                    {!isAgentMode &&
                      !identifiedVisitor &&
                      !captureDismissed &&
                      ratingCaptureFor === selectedProperty.id &&
                      (ratings[selectedProperty.id]?.rating ?? 0) >=
                        HIGH_INTEREST_RATING && (
                        <VisitorCapturePrompt
                          title="Sounds like a fit — want a call back?"
                          body="Share your WhatsApp number and the agent will reach out about this property."
                          submitLabel="Call me about this one"
                          initialName={visitorName}
                          initialPhone={visitorPhone}
                          submitting={captureSubmitting}
                          onSubmit={(name, phone) =>
                            handleCaptureSubmit(
                              selectedProperty,
                              name,
                              phone,
                              'high_rating',
                              ratings[selectedProperty.id]?.rating ?? null
                            )
                          }
                          onDismiss={() => {
                            setRatingCaptureFor(null);
                            dismissBrowsingCapture();
                          }}
                        />
                      )}
                    <div ref={inquiryFormRef} className="space-y-3">
                      {submitSuccess ? (
                        <div className="animate-zoom-in space-y-2 rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-center">
                          <CheckCircle className="mx-auto size-10 text-green-400" />
                          <h4 className="text-sm font-bold text-white">
                            Inquiry Submitted
                          </h4>
                          <p className="text-slate-350 text-xs leading-relaxed">
                            Thank you for your interest! An agent has been
                            assigned to review your inquiry and will reach out
                            to you shortly.
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSubmitSuccess(false)}
                            className="mt-2 border-slate-800 text-xs text-slate-200"
                          >
                            Send another message
                          </Button>
                        </div>
                      ) : identifiedVisitor ? (
                        <div
                          data-quick-enquiry
                          className="border-slate-850 space-y-3 rounded-xl border bg-slate-950/40 p-4"
                        >
                          <h4 className="text-xs font-bold tracking-wider text-white uppercase">
                            Interested in this property?
                          </h4>
                          <p className="text-[11px] leading-relaxed text-slate-400">
                            We have your details as{' '}
                            <strong className="text-slate-200">
                              {visitorName}
                            </strong>{' '}
                            · {visitorPhone}. One tap and the agent calls you
                            back.
                          </p>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <Button
                              type="button"
                              onClick={() =>
                                handleQuickInterest(selectedProperty)
                              }
                              disabled={submitting}
                              className="bg-primary hover:bg-primary-hover text-primary-foreground flex min-h-10 flex-1 items-center justify-center gap-1.5 text-xs font-bold"
                            >
                              {submitting ? (
                                <div className="border-primary-foreground h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
                              ) : (
                                <Send className="size-3.5" />
                              )}
                              I&apos;m interested — call me
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setEditingVisitor(true)}
                              className="min-h-10 border-slate-800 text-xs text-slate-300"
                            >
                              Not you? Edit details
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <form
                          onSubmit={handleInquirySubmit}
                          className="space-y-3"
                        >
                          <h4 className="text-xs font-bold tracking-wider text-white uppercase">
                            Send Instant Inquiry
                          </h4>

                          <div className="grid grid-cols-2 gap-3">
                            <Input
                              required
                              value={inquiryName}
                              onChange={(e) => setInquiryName(e.target.value)}
                              placeholder="Your Name"
                              className="border-slate-850 focus:border-primary bg-slate-950 text-xs text-white placeholder:text-slate-600"
                            />
                            <Input
                              required
                              type="tel"
                              value={inquiryPhone}
                              onChange={(e) => setInquiryPhone(e.target.value)}
                              placeholder="Mobile Number"
                              className="border-slate-850 focus:border-primary bg-slate-950 text-xs text-white placeholder:text-slate-600"
                            />
                          </div>

                          <Input
                            type="email"
                            value={inquiryEmail}
                            onChange={(e) => setInquiryEmail(e.target.value)}
                            placeholder="Email Address (Optional)"
                            className="border-slate-850 focus:border-primary w-full bg-slate-950 text-xs text-white placeholder:text-slate-600"
                          />

                          <Textarea
                            value={inquiryMessage}
                            onChange={(e) => setInquiryMessage(e.target.value)}
                            placeholder={`I am interested in "${selectedProperty.title}". Please share details.`}
                            rows={2}
                            className="border-slate-850 placeholder:text-slate-650 focus:border-primary min-h-[50px] w-full bg-slate-950 text-xs text-white"
                          />

                          <div className="flex flex-col gap-3 sm:flex-row">
                            {(displayPhone ||
                              selectedProperty.agent_details?.phone) && (
                              <a
                                href={getWhatsAppLink(selectedProperty)}
                                onClick={() =>
                                  trackWhatsAppInquiry(selectedProperty)
                                }
                                target="_blank"
                                rel="noreferrer"
                                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-center text-xs font-bold text-white shadow-md shadow-emerald-950/20 transition-all hover:scale-[1.01] hover:bg-emerald-500"
                              >
                                <MessageCircle className="size-4 fill-white text-emerald-600" />
                                WhatsApp Inquiry
                              </a>
                            )}
                            <Button
                              type="submit"
                              disabled={submitting}
                              className="bg-primary hover:bg-primary-hover text-primary-foreground shadow-primary/20 flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold shadow-md"
                            >
                              {submitting ? (
                                <div className="border-primary-foreground h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
                              ) : (
                                <Send className="size-3.5" />
                              )}
                              Submit Lead Form
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>

                    {/* Similar properties — browse-more growth loop, after
                      the enquiry so it never pulls a visitor away before
                      they reach it */}
                    {!sellerPageSlug && (
                      <SimilarProperties
                        accountId={accountId}
                        currentProperty={selectedProperty}
                        onSelect={openPropertyModal}
                        agentMode={agentLookups}
                      />
                    )}
                  </div>
                )}

                {!isAgentMode && !selectedAvailabilityNotice && (
                  <div
                    data-showcase-detail-actions
                    className="sticky bottom-0 z-10 -mx-6 mt-6 -mb-6 flex gap-2 border-t border-slate-800 bg-slate-950/90 px-4 pt-3 backdrop-blur"
                    style={{
                      paddingBottom:
                        'calc(0.75rem + env(safe-area-inset-bottom))',
                    }}
                  >
                    {(displayPhone ||
                      selectedProperty.agent_details?.phone) && (
                      <a
                        href={getWhatsAppLink(selectedProperty)}
                        onClick={() => trackWhatsAppInquiry(selectedProperty)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="WhatsApp the agent about this property"
                        className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-green-600 px-3 text-xs font-bold text-white hover:bg-green-500"
                      >
                        <MessageCircle className="size-4 fill-white text-green-600" />
                        WhatsApp
                      </a>
                    )}
                    {!selectedProperty.location_revealed &&
                      locReqSuccess !== selectedProperty.id && (
                        <button
                          type="button"
                          onClick={() => requestExactLocation(selectedProperty)}
                          disabled={locReqSubmitting}
                          className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-bold text-amber-400 hover:bg-amber-500/20"
                        >
                          <MapPin className="size-4" />
                          Exact location
                        </button>
                      )}
                    <Button
                      type="button"
                      onClick={() =>
                        identifiedVisitor
                          ? handleQuickInterest(selectedProperty)
                          : focusInquiryForm()
                      }
                      disabled={
                        submitting || (identifiedVisitor && submitSuccess)
                      }
                      className="bg-primary hover:bg-primary-hover text-primary-foreground min-h-11 flex-1 rounded-xl text-xs font-bold"
                    >
                      {identifiedVisitor
                        ? submitSuccess
                          ? 'Enquiry sent'
                          : 'I’m interested'
                        : 'Enquire'}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Property Requirements Modal */}
      {requirementsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-md">
          <div className="animate-zoom-in relative my-8 max-h-[90vh] w-full max-w-lg space-y-6 overflow-y-auto rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl sm:p-8">
            {/* Close Button */}
            <button
              onClick={() => setRequirementsModalOpen(false)}
              className="absolute top-4 right-4 cursor-pointer rounded-full border border-slate-800/80 bg-slate-950/80 p-1.5 text-slate-400 hover:text-white"
            >
              <X className="size-4" />
            </button>

            <div className="space-y-1">
              <h3 className="text-xl font-black tracking-tight text-white">
                Submit Your Requirements
              </h3>
              <p className="text-xs text-slate-400">
                Share what you are looking for, and our engine will notify you
                when matching properties are listed.
              </p>
            </div>

            <form
              onSubmit={handleRequirementsSubmit}
              className="space-y-4 pt-2"
            >
              {/* Basic Details */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    Your Name *
                  </label>
                  <Input
                    required
                    value={reqName}
                    onChange={(e) => setReqName(e.target.value)}
                    placeholder="Enter name"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary bg-slate-950 text-xs text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    Mobile Number *
                  </label>
                  <Input
                    required
                    type="tel"
                    value={reqPhone}
                    onChange={(e) => setReqPhone(e.target.value)}
                    placeholder="e.g. +91 98765 43210"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary bg-slate-950 text-xs text-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Email Address (Optional)
                </label>
                <Input
                  type="email"
                  value={reqEmail}
                  onChange={(e) => setReqEmail(e.target.value)}
                  placeholder="e.g. buyer@example.com"
                  className="border-slate-850 placeholder:text-slate-750 focus:border-primary w-full bg-slate-950 text-xs text-white"
                />
              </div>

              {/* Category Pills Choice */}
              <div className="space-y-2">
                <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Property Categories
                </label>
                <div className="flex flex-wrap gap-2">
                  {[
                    'Flat/ Apartment',
                    'Villa',
                    'Residential Land/ Plot',
                    'Commercial Building',
                    'Office Space',
                    'Shop/ Showroom',
                    'Warehouse',
                    'Commercial Plot',
                    'Commercial Land',
                  ].map((cat) => {
                    const selected = reqCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`cursor-pointer rounded-full border px-3 py-1.5 text-[10px] font-bold transition-all ${
                          selected
                            ? 'border-primary/60 bg-primary/15 text-primary'
                            : 'border-slate-850 bg-slate-950 text-slate-400 hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Locations Input & List */}
              <div className="space-y-2">
                <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Areas of Interest
                </label>
                <div className="flex gap-2">
                  <Input
                    value={newLocationTag}
                    onChange={(e) => setNewLocationTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addLocationTag();
                      }
                    }}
                    placeholder="Type area (e.g. Indiranagar) and press enter or click +"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary flex-1 bg-slate-950 text-xs text-white"
                  />
                  <Button
                    type="button"
                    onClick={addLocationTag}
                    className="border-slate-850 text-slate-350 shrink-0 cursor-pointer border bg-slate-950 px-3 text-xs font-bold hover:bg-slate-900"
                  >
                    +
                  </Button>
                </div>
                {reqLocations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1.5">
                    {reqLocations.map((loc) => (
                      <span
                        key={loc}
                        onClick={() => removeLocationTag(loc)}
                        className="border-slate-850 flex cursor-pointer items-center gap-1 rounded-full border bg-slate-950 px-2.5 py-1 text-[10px] font-bold text-slate-300 transition-all hover:border-red-500/20 hover:text-red-400"
                        title="Click to remove"
                      >
                        📍 {loc}
                        <span className="text-[8px] font-bold text-slate-500">
                          ×
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Budget Range Input */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    Min Budget (₹ / Rupees)
                  </label>
                  <Input
                    type="number"
                    value={reqMinBudget}
                    onChange={(e) => setReqMinBudget(e.target.value)}
                    placeholder="e.g. 5000000 (50 Lakhs)"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary bg-slate-950 text-xs text-white"
                  />
                  <PriceHint
                    value={reqMinBudget}
                    compact
                    className="text-[10px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    Max Budget (₹ / Rupees)
                  </label>
                  <Input
                    type="number"
                    value={reqMaxBudget}
                    onChange={(e) => setReqMaxBudget(e.target.value)}
                    placeholder="e.g. 20000000 (2 Crores)"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary bg-slate-950 text-xs text-white"
                  />
                  <PriceHint
                    value={reqMaxBudget}
                    compact
                    className="text-[10px]"
                  />
                </div>
              </div>

              {/* Expected ROI Yield - Conditional */}
              {isCommercialSelected && (
                <div className="animate-zoom-in space-y-1.5">
                  <label className="text-[10px] font-bold tracking-wider text-amber-500 uppercase">
                    Expected Min ROI / Yield (% per annum)
                  </label>
                  <Input
                    type="number"
                    step="0.1"
                    value={reqMinRoi}
                    onChange={(e) => setReqMinRoi(e.target.value)}
                    placeholder="e.g. 4.5 (for 4.5% rent yield)"
                    className="border-slate-850 placeholder:text-slate-750 focus:border-primary w-full bg-slate-950 text-xs text-white"
                  />
                </div>
              )}

              {/* Notes */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Additional Requirements / Notes
                </label>
                <Textarea
                  value={reqNotes}
                  onChange={(e) => setReqNotes(e.target.value)}
                  placeholder="Tell us about specific needs (e.g. corner plot, road width, hospital proximity, not near Jayanagar, etc.)"
                  rows={3}
                  className="border-slate-850 placeholder:text-slate-650 focus:border-primary min-h-[70px] w-full bg-slate-950 text-xs text-white"
                />
              </div>

              <div className="pt-2">
                <Button
                  type="submit"
                  disabled={reqSubmitting}
                  className="bg-primary hover:bg-primary-hover shadow-primary/20 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl py-3 text-xs font-bold text-white shadow-lg"
                >
                  {reqSubmitting ? (
                    <div className="border-primary-foreground h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
                  ) : (
                    <>
                      <Send className="size-4" />
                      Submit Profile Requirements
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating assistant — buyers qualify themselves and see matches;
          agents and builders branch into the ConvoReal prospect funnel.
          Hidden on clean-view (co-broker) links, like every other form. */}
      {!isAgentMode && (
        <ShowcaseLeadBot
          variant="floating"
          launcherHidden={Boolean(selectedProperty)}
          accountId={accountId}
          properties={properties}
          whatsappLink={catalogWhatsAppLink}
          showcaseUrl={showcaseUrl}
          referrerContactId={referrerContactId}
          sellerPage={sellerPageSlug}
          onSelectProperty={openPropertyModal}
          onWhatsAppClick={() =>
            trackPixelEvent('Contact', { contact_method: 'whatsapp_assistant' })
          }
          onAccountClick={() =>
            trackPixelEvent('CompleteRegistration', {
              content_name: 'Buyer Den account',
            })
          }
        />
      )}
    </div>
  );
}
