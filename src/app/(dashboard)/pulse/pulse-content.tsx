'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Activity,
  RefreshCw,
  Eye,
  MousePointerClick,
  Image as ImageIcon,
  MapPin,
  Clock,
  Laptop,
  Users,
  Building,
  TrendingUp,
  UserCheck,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  UserRound,
  Search,
  Bookmark,
  MessageCircle,
  Inbox,
  Share2,
} from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ContactPhoto } from '@/components/contacts/contact-photo';
import { InfoHint } from '@/components/ui/info-hint';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import {
  loadPulseStats,
  loadPulseFeed,
  loadPulseViewedListings,
  type PulseStats,
  type HydratedShowcaseEvent,
} from '@/lib/pulse/queries';
import {
  nextPulseFeedCursor,
  type PulseFeedCursor,
} from '@/lib/pulse/feed-page';
import {
  DEFAULT_PULSE_LISTING_PERIOD,
  DEFAULT_PULSE_LISTING_SORT,
  PULSE_LISTING_PERIODS,
  PULSE_LISTING_SORTS,
  pulseListingCounts,
  pulseListingsEmptyText,
  type PulseListingPeriod,
  type PulseListingSort,
} from '@/lib/pulse/viewed-listings';
import { usePulseListingsHidden } from '@/hooks/usePulseListingsHidden';
import { pulseVisitorLabelParts } from '@/lib/pulse/visitor-label';
import {
  activityPropertyHref,
  contactDetailsHref,
} from '@/lib/pulse/visitor-link';
import {
  dedupeConsecutiveEvents,
  groupEventsByVisitor,
  type DedupedShowcaseEvent,
} from '@/lib/pulse/dedupe-feed';
import { TabSkeleton } from '@/components/dashboard/skeleton';
import { PropertyViewersDialog } from '@/components/pulse/property-viewers-dialog';
import { EnquiriesPanel } from '@/components/pulse/enquiries-panel';
import { SharedLinksPanel } from '@/components/pulse/shared-links-panel';
import { formatInrCompact } from '@/lib/format/currency';
import { formatDate } from '@/lib/format/date';

type FeedFilter = 'all' | 'property_views' | 'identified';
type PulseView = 'activity' | 'shares' | 'enquiries';

const PULSE_VIEWS: Array<{ key: PulseView; label: string }> = [
  { key: 'activity', label: 'Visitor activity' },
  { key: 'shares', label: 'Shared links' },
  { key: 'enquiries', label: 'Enquiries & requests' },
];

const FEED_FILTERS: Array<{ key: FeedFilter; label: string }> = [
  { key: 'all', label: 'All Activity' },
  { key: 'property_views', label: 'Property Views' },
  { key: 'identified', label: 'Identified Only' },
];

// Below this share of anonymous events (and this minimum feed size), the
// timeline nudges the agent toward per-contact tracked links instead.
const ANONYMOUS_NUDGE_THRESHOLD = 0.6;
const ANONYMOUS_NUDGE_MIN_EVENTS = 5;

interface PulseSnapshot {
  stats: PulseStats;
  feed: HydratedShowcaseEvent[];
}

interface OlderActivity {
  after: string;
  events: HydratedShowcaseEvent[];
  cursor: PulseFeedCursor | null;
}

async function fetchPulse(accountId: string): Promise<PulseSnapshot> {
  const db = createClient();
  const [stats, feed] = await Promise.all([
    loadPulseStats(db, accountId),
    loadPulseFeed(db),
  ]);
  return { stats, feed };
}

function cursorKey(cursor: PulseFeedCursor | null): string | null {
  return cursor ? `${cursor.createdAt}|${cursor.id}` : null;
}

export default function PulsePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { accountId } = useAuth();
  const [olderActivity, setOlderActivity] = useState<OlderActivity | null>(
    null
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [view, setView] = useState<PulseView>('activity');
  const [expandedVisitors, setExpandedVisitors] = useState<Set<string>>(
    new Set()
  );
  const [listingSort, setListingSort] = useState<PulseListingSort>(
    DEFAULT_PULSE_LISTING_SORT
  );
  const [listingPeriod, setListingPeriod] = useState<PulseListingPeriod>(
    DEFAULT_PULSE_LISTING_PERIOD
  );
  const [listingsHidden, setListingsHidden] = usePulseListingsHidden();
  const listingsQuery = useQuery({
    queryKey: ['pulse-viewed-listings', accountId, listingSort, listingPeriod],
    enabled: Boolean(accountId) && !listingsHidden,
    queryFn: () =>
      loadPulseViewedListings(
        createClient(),
        accountId!,
        listingSort,
        listingPeriod
      ),
    placeholderData: keepPreviousData,
  });
  const listings = listingsQuery.data ?? [];
  const [viewersFor, setViewersFor] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const pulseQuery = useQuery({
    queryKey: ['showcase-pulse', accountId],
    queryFn: () => fetchPulse(accountId as string),
    enabled: Boolean(accountId),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!pulseQuery.isError) return;
    console.error('[pulse] fetch failed:', pulseQuery.error);
    toast.error('Failed to load Showcase Pulse analytics');
  }, [pulseQuery.isError, pulseQuery.error]);

  const stats = pulseQuery.data?.stats ?? null;
  const firstPage = pulseQuery.data?.feed ?? null;
  const firstPageKey = cursorKey(
    firstPage ? nextPulseFeedCursor(firstPage) : null
  );
  const older =
    olderActivity && olderActivity.after === firstPageKey
      ? olderActivity
      : null;
  const feed = firstPage ? [...firstPage, ...(older?.events ?? [])] : null;
  const feedCursor = older
    ? older.cursor
    : firstPage
      ? nextPulseFeedCursor(firstPage)
      : null;
  const refreshing = pulseQuery.isFetching && !pulseQuery.isPending;

  const loadOlderActivity = async () => {
    if (!feedCursor || !firstPageKey || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await loadPulseFeed(createClient(), feedCursor);
      setOlderActivity({
        after: firstPageKey,
        events: [...(older?.events ?? []), ...page],
        cursor: nextPulseFeedCursor(page),
      });
    } catch (err: unknown) {
      console.error('[pulse] older activity fetch failed:', err);
      toast.error('Failed to load older visitor activity');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleOpenChat = async (contactId: string) => {
    try {
      const db = createClient();
      const { data, error } = await db
        .from('conversations')
        .select('id')
        .eq('contact_id', contactId)
        .order('updated_at', { ascending: false })
        .limit(1);

      if (error) throw error;

      const conversationId = (data as { id: string }[] | null)?.[0]?.id;
      if (conversationId) {
        router.push(`/inbox?c=${conversationId}`);
      } else {
        router.push(`/contacts?contactId=${contactId}`);
      }
    } catch (err) {
      console.error('[pulse] chat lookup failed:', err);
      toast.error('Failed to open contact conversation thread');
    }
  };

  const formatDwellTime = (ms?: number) => {
    if (!ms || isNaN(ms)) return '';
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec}s dwell`;
    const min = Math.floor(sec / 60);
    const remSec = sec % 60;
    return remSec > 0 ? `${min}m ${remSec}s dwell` : `${min}m dwell`;
  };

  const getEventIcon = (type: string) => {
    switch (type) {
      case 'open':
        return <Eye className="size-4 text-sky-400" />;
      case 'view_property':
        return <Eye className="size-4 text-emerald-400" />;
      case 'gallery':
        return <ImageIcon className="size-4 text-purple-400" />;
      case 'map_click':
        return <MapPin className="size-4 text-amber-400" />;
      case 'search':
        return <Search className="text-primary size-4" />;
      case 'shortlist':
        return <Bookmark className="size-4 text-emerald-400" />;
      case 'whatsapp_click':
        return <MessageCircle className="size-4 text-green-400" />;
      default:
        return <MousePointerClick className="size-4 text-slate-400" />;
    }
  };

  const getEventDescription = (event: HydratedShowcaseEvent) => {
    const propertyHref = activityPropertyHref(event);
    const propertyTitle = propertyHref ? (
      <Link
        href={propertyHref}
        aria-label={`Open ${event.property!.title}`}
        className="text-primary hover:underline"
      >
        {event.property!.title}
      </Link>
    ) : event.property ? (
      event.property.title
    ) : (
      'a property'
    );

    switch (event.event_type) {
      case 'open':
        return <span>Opened the showcase catalog.</span>;
      case 'view_property':
        const dwell = formatDwellTime(event.metadata.duration_ms);
        return (
          <span>
            Viewed details of{' '}
            <strong className="text-slate-200">{propertyTitle}</strong>
            {dwell ? (
              <span className="ml-1.5 font-bold text-emerald-400">
                ({dwell})
              </span>
            ) : (
              ''
            )}
            .
          </span>
        );
      case 'gallery':
        return (
          <span>
            Opened the photo gallery for{' '}
            <strong className="text-slate-200">{propertyTitle}</strong>.
          </span>
        );
      case 'map_click':
        return (
          <span>
            Clicked the location map pin for{' '}
            <strong className="text-slate-200">{propertyTitle}</strong>.
          </span>
        );
      case 'search': {
        const query =
          typeof event.metadata.query === 'string' ? event.metadata.query : '';
        return query ? (
          <span>
            Searched for{' '}
            <strong className="text-slate-200">&ldquo;{query}&rdquo;</strong>.
          </span>
        ) : (
          <span>Searched the showcase catalog.</span>
        );
      }
      case 'shortlist':
        return event.metadata.action === 'remove' ? (
          <span>
            Removed <strong className="text-slate-200">{propertyTitle}</strong>{' '}
            from their shortlist.
          </span>
        ) : (
          <span>
            Shortlisted{' '}
            <strong className="text-slate-200">{propertyTitle}</strong>.
          </span>
        );
      case 'whatsapp_click':
        return (
          <span>
            Tapped WhatsApp on{' '}
            <strong className="text-slate-200">{propertyTitle}</strong>.
          </span>
        );
      default:
        return <span>Interacted with the showcase link.</span>;
    }
  };

  const renderVisitorName = (event: HydratedShowcaseEvent) => {
    const parts = pulseVisitorLabelParts(event, formatTimeAgo);
    return (
      <>
        {parts.before}
        {parts.contact && (
          <button
            type="button"
            onClick={() => router.push(contactDetailsHref(parts.contact!.id))}
            aria-label={`Open ${parts.contact.label}`}
            className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 align-middle text-[11px] font-black transition-colors"
          >
            <UserRound className="size-3 shrink-0" />
            <span className="truncate">{parts.contact.label}</span>
            <ChevronRight className="size-3 shrink-0" />
          </button>
        )}
        {parts.after}
      </>
    );
  };

  const toggleVisitor = (visitorId: string) => {
    setExpandedVisitors((current) => {
      const next = new Set(current);
      if (next.has(visitorId)) next.delete(visitorId);
      else next.add(visitorId);
      return next;
    });
  };

  const formatPrice = (price?: string | number) => {
    const val = Number(price);
    if (!val || isNaN(val)) return '₹0';
    return formatInrCompact(val);
  };

  const formatTimeAgo = (isoString: string) => {
    const diff = Date.now() - new Date(isoString).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return formatDate(isoString);
  };

  const filteredFeed = (feed ?? []).filter((evt) => {
    if (feedFilter === 'identified') return !!evt.contact;
    if (feedFilter === 'property_views')
      return evt.event_type === 'view_property';
    return true;
  });
  const dedupedFeed = dedupeConsecutiveEvents(filteredFeed);
  const visitorGroups = groupEventsByVisitor(dedupedFeed);

  const anonymousCount = (feed ?? []).filter((evt) => !evt.contact).length;
  const showAnonymousNudge =
    (feed?.length ?? 0) >= ANONYMOUS_NUDGE_MIN_EVENTS &&
    anonymousCount / (feed?.length ?? 1) >= ANONYMOUS_NUDGE_THRESHOLD;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-extrabold tracking-tight text-white">
            <Activity className="text-primary size-8" />
            Showcase Pulse
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed font-medium text-slate-400 sm:text-sm">
            Live visitor analytics. Pulse tracks links shared over WhatsApp,
            capturing opens, searches, property image swipes, map clicks, and
            dwell times to rank client interest.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            void pulseQuery.refetch();
            void listingsQuery.refetch();
            void queryClient.invalidateQueries({
              queryKey: ['pulse-shared-links'],
            });
          }}
          disabled={!accountId || pulseQuery.isFetching}
          className="shrink-0 cursor-pointer rounded-xl text-xs font-bold text-slate-400 hover:bg-slate-900/40 hover:text-white"
        >
          <RefreshCw
            className={`mr-1.5 size-3.5 ${refreshing ? 'animate-spin' : ''}`}
          />
          {refreshing ? 'Refreshing...' : 'Refresh Stats'}
        </Button>
      </div>

      {pulseQuery.isPending ? (
        <TabSkeleton label="Loading Showcase Pulse" tiles={3} />
      ) : (
        <>
          {/* Stats Bar */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div>
                <p className="flex items-center text-xs font-bold tracking-wider text-slate-400 uppercase">
                  Total Link Opens
                  <InfoHint text="Every time a client opens a Showcase link you shared over WhatsApp, it counts as one open." />
                </p>
                <h3 className="mt-1.5 text-2xl font-black text-white">
                  {stats?.totalViews ?? 0}
                </h3>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-400">
                <MousePointerClick className="size-5" />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div>
                <p className="flex items-center text-xs font-bold tracking-wider text-slate-400 uppercase">
                  Unique Sessions
                  <InfoHint text="Distinct devices/browsers seen across all shared links — a returning visitor on the same device counts once. Your own link previews count too." />
                </p>
                <h3 className="mt-1.5 text-2xl font-black text-white">
                  {stats?.uniqueSessions ?? 0}
                </h3>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/10 text-purple-400">
                <Laptop className="size-5" />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div>
                <p className="flex items-center text-xs font-bold tracking-wider text-slate-400 uppercase">
                  Avg Property Dwell
                  <InfoHint text="Average time clients spend viewing a single property listing inside your Showcase." />
                </p>
                <h3 className="mt-1.5 text-2xl font-black text-white">
                  {stats?.avgDwellTimeSec ? `${stats.avgDwellTimeSec}s` : '0s'}
                </h3>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                <Clock className="size-5" />
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Pulse view"
            className="flex flex-wrap items-center gap-1.5"
          >
            {PULSE_VIEWS.map((option) => (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={view === option.key}
                onClick={() => setView(option.key)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition-all ${
                  view === option.key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-white'
                }`}
              >
                {option.key === 'activity' ? (
                  <TrendingUp className="size-3.5" />
                ) : option.key === 'shares' ? (
                  <Share2 className="size-3.5" />
                ) : (
                  <Inbox className="size-3.5" />
                )}
                {option.label}
              </button>
            ))}
          </div>

          {view === 'enquiries' && accountId ? (
            <EnquiriesPanel accountId={accountId} />
          ) : view === 'shares' && accountId ? (
            <SharedLinksPanel accountId={accountId} timeAgo={formatTimeAgo} />
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left/Middle: visitor activity */}
              <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5 lg:col-span-8">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
                      <TrendingUp className="text-primary size-4" />
                      Visitor Activity
                      <InfoHint text="One card per visitor, with their latest action and expandable activity history." />
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Latest visitors first. Expand a visitor to see their full
                      journey.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {FEED_FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setFeedFilter(f.key)}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-all ${
                          feedFilter === f.key
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {showAnonymousNudge && (
                  <button
                    type="button"
                    onClick={() => router.push('/inventory')}
                    className="border-primary/25 bg-primary/5 hover:bg-primary/10 group flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-all"
                  >
                    <UserCheck className="text-primary size-4 shrink-0" />
                    <span className="text-[11px] leading-relaxed text-slate-300">
                      Most of this activity is{' '}
                      <strong className="text-white">Anonymous</strong>. Send
                      links personally from{' '}
                      <strong className="text-primary">
                        Inventory → Share Showcase
                      </strong>{' '}
                      or a property&apos;s{' '}
                      <strong className="text-primary">
                        Share → Send personally (tracked)
                      </strong>{' '}
                      to see visitors by name here.
                    </span>
                    <ArrowRight className="text-primary ml-auto size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </button>
                )}

                {!feed || feed.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center">
                    <Activity className="text-slate-650 mx-auto mb-3 size-8 animate-pulse" />
                    <p className="text-xs font-bold text-slate-500">
                      No clicks or engagement events logged yet
                    </p>
                  </div>
                ) : visitorGroups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center">
                    <Activity className="text-slate-650 mx-auto mb-3 size-8" />
                    <p className="text-xs font-bold text-slate-500">
                      No events match this filter
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[600px] space-y-3 overflow-y-auto pr-2">
                    {visitorGroups.map((visitor) => {
                      const evt = visitor.latestEvent;
                      const avatarInit = evt.contact
                        ? (evt.contact.name || evt.contact.phone || '?')
                            .charAt(0)
                            .toUpperCase()
                        : '?';
                      const isExpanded = expandedVisitors.has(visitor.id);
                      const hasEarlierActivity = visitor.events.length > 1;

                      return (
                        <div
                          key={visitor.id}
                          className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/20"
                        >
                          <div className="flex items-start gap-3 p-3.5">
                            <Avatar className="size-9 shrink-0 border border-slate-800">
                              <AvatarFallback
                                className={`cursor-pointer text-[10px] font-black ${
                                  evt.contact
                                    ? 'bg-primary/10 text-primary'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                                onClick={() =>
                                  evt.contact && handleOpenChat(evt.contact.id)
                                }
                              >
                                {avatarInit}
                              </AvatarFallback>
                              <ContactPhoto
                                contact={evt.contact}
                                className="pointer-events-none"
                              />
                            </Avatar>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-xs leading-relaxed font-black break-words text-white">
                                    {renderVisitorName(evt)}
                                    <NameTagBadge tag={evt.contact?.name_tag} />
                                  </p>
                                  <div className="mt-1 flex items-start gap-1.5 text-[11px] leading-relaxed font-medium text-slate-400">
                                    <span className="mt-0.5 shrink-0">
                                      {getEventIcon(evt.event_type)}
                                    </span>
                                    <span>{getEventDescription(evt)}</span>
                                  </div>
                                  <p className="mt-1 text-[10px] font-bold text-slate-500">
                                    Last seen {formatTimeAgo(evt.created_at)}
                                    {evt.repeatCount > 1
                                      ? ` · ×${evt.repeatCount}`
                                      : ''}
                                  </p>
                                </div>
                                <span className="bg-primary/10 text-primary shrink-0 rounded-full px-2 py-1 text-[10px] font-black">
                                  {visitor.activityCount} activit
                                  {visitor.activityCount === 1 ? 'y' : 'ies'}
                                </span>
                              </div>
                              {hasEarlierActivity && (
                                <button
                                  type="button"
                                  onClick={() => toggleVisitor(visitor.id)}
                                  aria-expanded={isExpanded}
                                  className="text-primary hover:text-primary/80 mt-2 flex items-center gap-1 text-[10px] font-black"
                                >
                                  {isExpanded
                                    ? 'Hide earlier activity'
                                    : `View all ${visitor.activityCount} activities`}
                                  <ChevronDown
                                    className={`size-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                                  />
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && hasEarlierActivity && (
                            <div className="space-y-3 border-t border-slate-800 bg-slate-950/30 px-3.5 py-3">
                              {visitor.events
                                .slice(1)
                                .map((earlierEvent: DedupedShowcaseEvent) => (
                                  <div
                                    key={earlierEvent.id}
                                    className="flex items-start gap-2.5 pl-12"
                                  >
                                    <span className="mt-0.5 shrink-0">
                                      {getEventIcon(earlierEvent.event_type)}
                                    </span>
                                    <div className="min-w-0 text-[11px]">
                                      <p className="leading-relaxed font-medium text-slate-400">
                                        {getEventDescription(earlierEvent)}
                                      </p>
                                      <p className="mt-0.5 text-[10px] font-bold text-slate-500">
                                        {formatTimeAgo(earlierEvent.created_at)}{' '}
                                        · {earlierEvent.session_key.slice(0, 8)}
                                        {earlierEvent.repeatCount > 1
                                          ? ` · ×${earlierEvent.repeatCount}`
                                          : ''}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {feedCursor && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={loadOlderActivity}
                    disabled={loadingOlder}
                    className="w-full cursor-pointer rounded-xl border border-slate-800 text-xs font-bold text-slate-400 hover:bg-slate-900/40 hover:text-white"
                  >
                    {loadingOlder ? (
                      <RefreshCw className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <ChevronDown className="mr-1.5 size-3.5" />
                    )}
                    {loadingOlder
                      ? 'Loading older activity...'
                      : 'Load older activity'}
                  </Button>
                )}
              </div>

              {/* Right: Viewed Listings */}
              <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5 lg:col-span-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
                      <Building className="text-primary size-4" />
                      Viewed Listings
                      {!listingsHidden && listings.length > 0 && (
                        <span className="text-slate-500">
                          ({listings.length})
                        </span>
                      )}
                      <InfoHint text="Properties that received client views across all shared Showcase links in the chosen period. Ranked by unique visitors unless you pick another sort." />
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Viewed properties on client showcases.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={!listingsHidden}
                    aria-controls="pulse-viewed-listings"
                    onClick={() => setListingsHidden(!listingsHidden)}
                    className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[10px] font-bold text-slate-400 transition-all hover:border-slate-700 hover:text-white"
                  >
                    {listingsHidden ? (
                      <ChevronDown className="size-3" />
                    ) : (
                      <ChevronUp className="size-3" />
                    )}
                    {listingsHidden ? 'Show' : 'Hide'}
                    <span className="sr-only"> viewed listings</span>
                  </button>
                </div>

                {listingsHidden ? null : (
                  <div id="pulse-viewed-listings" className="space-y-4">
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Viewed listings period"
                    >
                      {PULSE_LISTING_PERIODS.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          aria-pressed={listingPeriod === option.key}
                          onClick={() => setListingPeriod(option.key)}
                          className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-all ${
                            listingPeriod === option.key
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Sort viewed listings"
                    >
                      {PULSE_LISTING_SORTS.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          aria-pressed={listingSort === option.key}
                          onClick={() => setListingSort(option.key)}
                          className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-all ${
                            listingSort === option.key
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>

                    {listingsQuery.isError ? (
                      <p className="rounded-xl border border-dashed border-slate-800 py-6 text-center text-xs font-bold text-slate-500">
                        Viewed listings could not be loaded. Refresh to retry.
                      </p>
                    ) : listingsQuery.isPending ? (
                      <p className="rounded-xl border border-dashed border-slate-800 py-6 text-center text-xs font-bold text-slate-500">
                        Loading viewed listings...
                      </p>
                    ) : listings.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center">
                        <Building className="text-slate-650 mx-auto mb-3 size-8 animate-pulse" />
                        <p className="text-xs font-bold text-slate-500">
                          {pulseListingsEmptyText(listingPeriod)}
                        </p>
                      </div>
                    ) : (
                      <div
                        className={`max-h-[560px] space-y-3 overflow-y-auto pr-1 transition-opacity ${
                          listingsQuery.isPlaceholderData ? 'opacity-60' : ''
                        }`}
                      >
                        {listings.map((listing) => (
                          <div
                            key={listing.propertyId}
                            className="relative space-y-2 rounded-lg border border-slate-800 bg-slate-950/20 p-3 transition-colors hover:border-slate-700 hover:bg-slate-950/40"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setViewersFor({
                                  id: listing.propertyId,
                                  title: listing.title,
                                })
                              }
                              aria-label={`See viewers of ${listing.title}`}
                              title="See who viewed this listing"
                              className="focus-visible:ring-primary absolute inset-0 rounded-lg focus:outline-none focus-visible:ring-1"
                            />
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h4 className="truncate text-xs leading-tight font-black text-white">
                                  {listing.title}
                                </h4>
                                <span className="mt-0.5 block text-[9px] font-bold text-slate-500">
                                  {listing.propertyCode || 'No code'}
                                </span>
                              </div>
                              <span className="shrink-0 text-xs font-bold text-slate-300">
                                {formatPrice(listing.price ?? undefined)}
                              </span>
                            </div>

                            <div className="border-slate-850 flex items-center justify-between border-t pt-1.5 text-[10px] font-extrabold">
                              {pulseListingCounts(listing, listingSort).map(
                                (count) => (
                                  <span
                                    key={count.kind}
                                    className="flex items-center gap-1 text-slate-400"
                                  >
                                    {count.kind === 'visitors' ? (
                                      <Users className="size-3 text-sky-400" />
                                    ) : (
                                      <Eye className="size-3 text-emerald-400" />
                                    )}
                                    {count.text}
                                  </span>
                                )
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                              <span className="flex items-center gap-1 text-slate-500">
                                <Clock className="size-3" />
                                Last viewed{' '}
                                {formatTimeAgo(listing.lastViewedAt)}
                              </span>
                              <span className="flex items-center gap-3">
                                <Link
                                  href={`/inventory?propertyId=${listing.propertyId}`}
                                  aria-label={`Open ${listing.title}`}
                                  className="hover:text-primary focus-visible:ring-primary relative rounded text-slate-300 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-1"
                                >
                                  Open property
                                </Link>
                                <span className="text-primary/80 flex items-center gap-1">
                                  See viewers
                                  <ArrowRight className="size-3" />
                                </span>
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <PropertyViewersDialog
        propertyId={viewersFor?.id ?? null}
        propertyTitle={viewersFor?.title ?? ''}
        open={!!viewersFor}
        onOpenChange={(o) => {
          if (!o) setViewersFor(null);
        }}
      />
    </div>
  );
}
