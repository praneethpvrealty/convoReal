'use client';

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Hourglass,
  RefreshCw,
  Share2,
  Smartphone,
  UserRound,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { InfoHint } from '@/components/ui/info-hint';
import {
  contactDetailsHref,
  propertyDetailsHref,
} from '@/lib/pulse/visitor-link';
import {
  nextPulseSharedLinkCursor,
  sharedLinkListingDetail,
  sharedLinkNote,
  sharedLinkContactId,
  sharedLinkRecipient,
  sharedLinkState,
  sharedLinkStatus,
  sharedLinkTimeSpent,
  sharedLinkTitle,
  type PulseSharedLinkCursor,
  type SharedLinkState,
} from '@/lib/pulse/shared-links';
import { loadPulseSharedLinks } from '@/lib/pulse/shared-links-queries';

interface SharedLinksPanelProps {
  accountId: string;
  timeAgo: (iso: string) => string;
}

const STATE_LOOK: Record<
  SharedLinkState,
  { icon: React.ReactNode; className: string }
> = {
  waiting: {
    icon: <Hourglass className="size-3" />,
    className: 'border-slate-700 bg-slate-800/60 text-slate-300',
  },
  opened: {
    icon: <CheckCircle2 className="size-3" />,
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  },
  elsewhere: {
    icon: <Smartphone className="size-3" />,
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  },
};

export function SharedLinksPanel({
  accountId,
  timeAgo,
}: SharedLinksPanelProps) {
  const query = useInfiniteQuery({
    queryKey: ['pulse-shared-links', accountId],
    queryFn: ({ pageParam }) =>
      loadPulseSharedLinks(createClient(), accountId, pageParam),
    initialPageParam: null as PulseSharedLinkCursor | null,
    getNextPageParam: (last) => nextPulseSharedLinkCursor(last) ?? undefined,
    staleTime: 30_000,
  });
  const rows = query.data?.pages.flat() ?? [];

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
          <Share2 className="text-primary size-4" />
          Shared links
          <InfoHint text="Every list shared from Helper Live, newest first. A link made for a person counts as opened when their own device opens it. Time is counted while a listing is open on their screen." />
        </h2>
        <p className="mt-0.5 text-[11px] text-slate-500">
          Who you shared with, whether they opened it, and what they looked at.
        </p>
      </div>

      {query.isPending ? (
        <p className="py-10 text-center text-xs font-bold text-slate-500">
          Loading shared links…
        </p>
      ) : query.isError ? (
        <p className="py-10 text-center text-xs font-bold text-rose-400">
          Shared links could not be loaded. Refresh to retry.
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center">
          <Share2 className="mx-auto mb-3 size-8 text-slate-600" />
          <p className="text-xs font-bold text-slate-500">
            Nothing shared yet. Ask Helper Live for a list and tap Share.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            const look = STATE_LOOK[sharedLinkState(row)];
            const recipient = sharedLinkRecipient(row);
            const contactId = sharedLinkContactId(row);
            const spent = sharedLinkTimeSpent(row);
            const note = sharedLinkNote(row);
            return (
              <li
                key={row.id}
                className="rounded-xl border border-slate-800 bg-slate-950/20 p-3.5"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                  {contactId ? (
                    <Link
                      href={contactDetailsHref(contactId)}
                      aria-label={`Open ${recipient}`}
                      className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-black"
                    >
                      <UserRound className="size-3 shrink-0" />
                      <span className="truncate">{recipient}</span>
                    </Link>
                  ) : (
                    <span className="text-[11px] font-bold text-slate-400">
                      {recipient}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${look.className}`}
                  >
                    {look.icon}
                    {sharedLinkStatus(row, timeAgo)}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-white">
                  {sharedLinkTitle(row)}
                </p>
                <p className="mt-0.5 text-[10px] font-bold text-slate-500">
                  Shared {timeAgo(row.created_at)}
                </p>
                {spent && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Clock className="size-3.5 text-slate-400" />
                    {spent}
                  </p>
                )}
                {row.listings.length > 0 && (
                  <ul className="mt-1.5 space-y-1">
                    {row.listings.map((listing) => {
                      const title =
                        listing.title || listing.property_code || 'Listing';
                      return (
                        <li
                          key={listing.property_id}
                          className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-[11px]"
                        >
                          <Link
                            href={propertyDetailsHref(listing.property_id)}
                            className="hover:text-primary min-w-0 truncate font-semibold text-slate-200 hover:underline"
                          >
                            {title}
                          </Link>
                          <span className="text-slate-400">
                            {sharedLinkListingDetail(listing)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {note && (
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                    {note}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {query.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className="w-full cursor-pointer rounded-xl border border-slate-800 text-xs font-bold text-slate-400 hover:bg-slate-900/40 hover:text-white"
        >
          {query.isFetchingNextPage ? (
            <RefreshCw className="mr-1.5 size-3.5 animate-spin" />
          ) : (
            <ChevronDown className="mr-1.5 size-3.5" />
          )}
          Load older shares
        </Button>
      )}
    </div>
  );
}
