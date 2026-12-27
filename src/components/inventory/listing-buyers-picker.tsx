'use client';

import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Building2,
  CheckSquare,
  ChevronDown,
  Loader2,
  Search,
  Square,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  SUGGESTION_LISTING_LIMIT,
  mergeListingSuggestions,
} from '@/lib/inventory/share-recipients';

interface ListingRow {
  id: string;
  title: string | null;
  property_code: string | null;
}

interface RankedRow {
  contact: {
    id: string;
    phone?: string | null;
    classification?: string | null;
  };
  score: number;
  sharedAt?: string | null;
}

interface ListingBuyersPickerProps {
  accountId: string | null;
  excludePropertyId: string;
  /** matchCriteriaParam of the criteria the list is ranked on. */
  criteria: string | null;
  onSelect: (
    contactIds: string[],
    applied: { listings: number; failed: number }
  ) => boolean;
}

export function ListingBuyersPicker({
  accountId,
  excludePropertyId,
  criteria,
  onSelect,
}: ListingBuyersPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const term = query.trim();
  const {
    data: listings,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['listing-buyers-picker', accountId, excludePropertyId, term],
    enabled: open && !!accountId,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ListingRow[]> => {
      let request = createClient()
        .from('properties')
        .select('id, title, property_code')
        .eq('account_id', accountId!)
        .eq('status', 'Available')
        .neq('id', excludePropertyId)
        .order('created_at', { ascending: false })
        .limit(25);
      const safe = term.replace(/[%,()]/g, ' ').trim();
      if (safe) {
        request = request.or(
          `title.ilike.%${safe}%,property_code.ilike.%${safe}%`
        );
      }
      const { data, error } = await request;
      if (error) throw error;
      return (data ?? []) as ListingRow[];
    },
  });

  function toggle(id: string) {
    setPicked((prev) =>
      prev.includes(id)
        ? prev.filter((p) => p !== id)
        : prev.length >= SUGGESTION_LISTING_LIMIT
          ? prev
          : [...prev, id]
    );
  }

  async function apply() {
    if (picked.length === 0) return;
    setApplying(true);
    try {
      const settled = await Promise.allSettled(
        picked.map(async (id) => {
          const response = await fetch(
            `/api/properties/${id}/matches${criteria ? `?criteria=${encodeURIComponent(criteria)}` : ''}`
          );
          const payload = (await response.json().catch(() => null)) as {
            data?: RankedRow[];
          } | null;
          if (!response.ok || !payload?.data) throw new Error('Request failed');
          return payload.data;
        })
      );
      const lists = settled.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : []
      );
      const failed = settled.length - lists.length;
      const ids = mergeListingSuggestions(lists).map((row) => row.contact.id);
      if (ids.length === 0) {
        toast.error(
          failed > 0
            ? 'Could not load the buyers of those listings'
            : 'No buyer is suggested for those listings on these criteria'
        );
        return;
      }
      const taken = onSelectRef.current(ids, {
        listings: lists.length,
        failed,
      });
      if (!taken) return;
      setPicked([]);
      setOpen(false);
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        disabled={!accountId}
        className="border-slate-850 flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border bg-slate-950/20 px-3.5 py-2.5 text-left hover:border-slate-800 disabled:opacity-50"
      >
        <span className="flex items-center gap-2 text-xs text-slate-300">
          <Building2 className="text-primary size-3.5" />
          <span className="font-semibold">Add buyers from other listings</span>
          <span className="hidden text-slate-500 sm:inline">
            every buyer suggested for the listings you pick
          </span>
        </span>
        <ChevronDown
          className={`size-3.5 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-xl border border-slate-800 bg-slate-900 p-1 shadow-xl">
          <div className="relative p-1">
            <Input
              clearable={false}
              autoFocus
              placeholder="Search listings by title or code..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 border-slate-800 bg-slate-950 pr-9 pl-8 text-xs text-slate-200 placeholder:text-slate-500"
            />
            <ClearInputButton value={query} onClear={() => setQuery('')} />
            <Search className="absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-slate-500" />
          </div>

          <div className="max-h-56 overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center gap-2 px-3 py-3 text-xs text-slate-400">
                <Loader2 className="text-primary size-3.5 animate-spin" />
                Loading listings…
              </div>
            ) : isError ? (
              <p className="px-3 py-3 text-xs text-rose-400">
                Couldn&apos;t load your listings. Check your connection and try
                again.
              </p>
            ) : (listings ?? []).length === 0 ? (
              <p className="px-3 py-3 text-xs text-slate-500">
                {term
                  ? `No listing matches “${term}”.`
                  : 'No other Available listings yet.'}
              </p>
            ) : (
              (listings ?? []).map((listing) => {
                const isPicked = picked.includes(listing.id);
                return (
                  <button
                    key={listing.id}
                    type="button"
                    role="checkbox"
                    aria-checked={isPicked}
                    disabled={
                      applying ||
                      (!isPicked && picked.length >= SUGGESTION_LISTING_LIMIT)
                    }
                    onClick={() => toggle(listing.id)}
                    className="hover:bg-slate-850 flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left disabled:opacity-50"
                  >
                    {isPicked ? (
                      <CheckSquare className="text-primary size-3.5 shrink-0" />
                    ) : (
                      <Square className="size-3.5 shrink-0 text-slate-500" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-xs text-slate-200">
                        {listing.title || 'Untitled listing'}
                      </span>
                      {listing.property_code && (
                        <span className="block text-[10px] text-slate-500">
                          {listing.property_code}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-slate-800 p-2">
            <span className="text-[10px] text-slate-500">
              Up to {SUGGESTION_LISTING_LIMIT} listings, ranked on the criteria
              selected below.
            </span>
            <Button
              type="button"
              size="xs"
              disabled={picked.length === 0 || applying}
              onClick={apply}
              className="h-7 px-2.5 text-xs"
            >
              {applying && <Loader2 className="size-3 animate-spin" />}
              {picked.length === 0
                ? 'Select listings'
                : `Add buyers from ${picked.length} listing${picked.length === 1 ? '' : 's'}`}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
