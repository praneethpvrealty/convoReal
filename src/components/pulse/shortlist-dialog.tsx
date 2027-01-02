'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, ChevronRight, Home, Loader2, User } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { loadPulseShortlist } from '@/lib/pulse/enquiries-queries';
import {
  pulseShortlistItemDetail,
  pulseShortlistSummary,
  type PulseShortlistTarget,
} from '@/lib/pulse/shortlists';
import {
  contactDetailsHref,
  propertyDetailsHref,
} from '@/lib/pulse/visitor-link';
import { storagePublicUrl } from '@/lib/storage/url';

export interface PulseShortlistVisitor extends PulseShortlistTarget {
  label: string;
}

interface ShortlistDialogProps {
  accountId: string;
  visitor: PulseShortlistVisitor | null;
  timeAgo: (iso: string) => string;
  onClose: () => void;
}

export function ShortlistDialog({
  accountId,
  visitor,
  timeAgo,
  onClose,
}: ShortlistDialogProps) {
  const shortlist = useQuery({
    queryKey: [
      'pulse-shortlist',
      accountId,
      visitor?.contactId ?? visitor?.eventId,
    ],
    enabled: Boolean(visitor),
    queryFn: () => loadPulseShortlist(createClient(), accountId, visitor!),
  });

  return (
    <Dialog open={Boolean(visitor)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-slate-900 ring-slate-700 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Bookmark className="size-4 text-emerald-400" />
            Shortlisted properties
          </DialogTitle>
          <DialogDescription className="text-slate-400">
            {visitor?.label}
            {shortlist.data
              ? ` · ${pulseShortlistSummary(shortlist.data)}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        {shortlist.isPending ? (
          <div
            role="status"
            aria-label="Loading shortlist"
            className="flex justify-center py-12"
          >
            <Loader2 className="text-primary size-6 animate-spin" />
          </div>
        ) : shortlist.isError ? (
          <div className="space-y-3 py-8 text-center text-xs font-bold text-rose-400">
            <p>The shortlist could not be loaded.</p>
            <Button size="sm" onClick={() => void shortlist.refetch()}>
              Retry
            </Button>
          </div>
        ) : shortlist.data.length === 0 ? (
          <p className="py-10 text-center text-xs font-bold text-slate-500">
            These properties are no longer in your inventory.
          </p>
        ) : (
          <ul className="-mx-1 max-h-96 space-y-2 overflow-y-auto px-1">
            {shortlist.data.map((item) => {
              const cover = storagePublicUrl(item.image);
              const detail = pulseShortlistItemDetail(item);
              return (
                <li key={item.propertyId}>
                  <Link
                    href={propertyDetailsHref(item.propertyId)}
                    className={`hover:border-primary flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/30 p-2.5 transition-colors ${
                      item.removed ? 'opacity-60' : ''
                    }`}
                  >
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={cover}
                        alt=""
                        className="size-14 shrink-0 rounded-md object-cover"
                      />
                    ) : (
                      <span className="flex size-14 shrink-0 items-center justify-center rounded-md bg-slate-800 text-slate-500">
                        <Home className="size-5" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-semibold text-white">
                        {item.title}
                      </span>
                      {detail && (
                        <span className="block text-xs text-slate-400">
                          {detail}
                        </span>
                      )}
                      <span className="block text-[11px] text-slate-500">
                        {item.removed ? 'Removed' : 'Shortlisted'}{' '}
                        {timeAgo(item.at)}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-slate-500" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {visitor?.contactId && (
          <Link
            href={contactDetailsHref(visitor.contactId)}
            className="text-primary flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 py-2.5 text-xs font-bold hover:border-slate-700"
          >
            <User className="size-3.5" />
            Open contact
          </Link>
        )}
      </DialogContent>
    </Dialog>
  );
}
