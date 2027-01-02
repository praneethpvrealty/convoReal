'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  ChevronDown,
  ChevronRight,
  FileText,
  Flame,
  Inbox,
  MapPin,
  MessageCircle,
  MessageSquareReply,
  RefreshCw,
  Star,
  UserCheck,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { useCan } from '@/hooks/useCan';
import { InfoHint } from '@/components/ui/info-hint';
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
  type PulseEnquiryKind,
  type PulseEnquiryRow,
} from '@/lib/pulse/enquiries';
import {
  GATE_FUNNEL_COLUMNS,
  GATE_SURFACES,
  GATE_SURFACE_LABELS,
  gateConversion,
} from '@/lib/pulse/enquiries';
import {
  describePulseEnquiryGroup,
  groupPulseShortlists,
  pulseEnquiryGroupCode,
  pulseEnquiryGroupRows,
  pulseShortlistTarget,
  settlePulseArchive,
} from '@/lib/pulse/shortlists';
import {
  ShortlistDialog,
  type PulseShortlistVisitor,
} from '@/components/pulse/shortlist-dialog';
import { loadGateFunnel } from '@/lib/pulse/enquiries-queries';
import {
  archiveOldPulseEnquiries,
  loadPulseEnquiries,
  loadPulseEnquiryCounts,
  setPulseEnquiryArchived,
} from '@/lib/pulse/enquiries-queries';
import { formatDate } from '@/lib/format/date';

interface EnquiriesPanelProps {
  accountId: string;
}

const KIND_ICONS: Record<PulseEnquiryKind, React.ReactNode> = {
  gate_lead: <UserCheck className="size-4 text-rose-400" />,
  enquiry: <Inbox className="size-4 text-sky-400" />,
  location_request: <MapPin className="size-4 text-amber-400" />,
  document_request: <FileText className="size-4 text-purple-400" />,
  rating: <Star className="size-4 text-yellow-400" />,
  shortlist: <Bookmark className="size-4 text-emerald-400" />,
  whatsapp_tap: <MessageCircle className="size-4 text-green-400" />,
  check_in: <MessageSquareReply className="text-primary size-4" />,
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return formatDate(iso);
}

export function EnquiriesPanel({ accountId }: EnquiriesPanelProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<PulseEnquiryFilter>('all');
  const [archived, setArchived] = useState(false);
  const [shortlistFor, setShortlistFor] =
    useState<PulseShortlistVisitor | null>(null);
  const canArchive = useCan('make-changes');
  const queryClient = useQueryClient();

  const countsQuery = useQuery({
    queryKey: ['pulse-enquiry-counts', accountId],
    queryFn: () => loadPulseEnquiryCounts(createClient(), accountId),
    staleTime: 60_000,
  });
  const funnelQuery = useQuery({
    queryKey: ['pulse-gate-funnel', accountId],
    queryFn: () => loadGateFunnel(createClient(), accountId),
    staleTime: 60_000,
  });
  const kind = filter === 'all' ? null : filter;
  const rowsQuery = useInfiniteQuery({
    queryKey: ['pulse-enquiries', accountId, kind, archived],
    queryFn: ({ pageParam }) =>
      loadPulseEnquiries(createClient(), accountId, pageParam, kind, archived),
    initialPageParam: null as PulseEnquiryCursor | null,
    getNextPageParam: (last) => nextPulseEnquiryCursor(last) ?? undefined,
    staleTime: 60_000,
  });

  const refreshRows = () =>
    queryClient.invalidateQueries({ queryKey: ['pulse-enquiries', accountId] });
  const archiveOne = useMutation({
    mutationFn: async ({
      rows: loadRows,
      archive,
    }: {
      rows: () => Promise<PulseEnquiryRow[]>;
      archive: boolean;
    }) => {
      const rows = await loadRows();
      await settlePulseArchive(
        rows.map((row) =>
          setPulseEnquiryArchived(createClient(), accountId, row, archive)
        )
      );
      return rows;
    },
    onSuccess: async (rows, { archive }) => {
      await refreshRows();
      if (archive)
        toast.success('Enquiry archived', {
          action: {
            label: 'Undo',
            onClick: () =>
              archiveOne.mutate({ rows: async () => rows, archive: false }),
          },
        });
      else toast.success('Enquiry restored');
    },
    onError: () => {
      void refreshRows();
      toast.error('Could not update the enquiry. Try again.');
    },
  });
  const archiveOld = useMutation({
    mutationFn: () => archiveOldPulseEnquiries(createClient(), accountId, kind),
    onSuccess: async (count) => {
      await refreshRows();
      toast.success(pulseEnquiryArchivedText(count));
    },
    onError: () => {
      void refreshRows();
      toast.error('Could not archive old enquiries. Try again.');
    },
  });
  const archiving = archiveOne.isPending || archiveOld.isPending;

  const rows = rowsQuery.data?.pages.flat() ?? [];
  const visible = groupPulseShortlists(filterPulseEnquiries(rows, filter));
  const counts = countsQuery.data;
  const loadingOlder = rowsQuery.isFetchingNextPage;

  return (
    <div className="space-y-4" data-pulse-enquiries>
      <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
              <Inbox className="text-primary size-4" />
              Enquiries &amp; requests
              <InfoHint text="Every enquiry, exact-location and document request, fit rating, shortlist, WhatsApp tap and check-in from your showcase, newest first. A flame marks what deserves a follow-up today." />
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Form and portal enquiries reach the Inbox and Today as well;
              everything else is only here.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {PULSE_ENQUIRY_FILTERS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key)}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-all ${
                  filter === option.key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={archived === value}
                onClick={() => setArchived(value)}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-all ${
                  archived === value
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
                }`}
              >
                {value ? 'Archived' : 'Active'}
              </button>
            ))}
          </div>
          {canArchive && !archived && (
            <Button
              variant="ghost"
              size="sm"
              disabled={archiving}
              onClick={() => {
                if (window.confirm(pulseEnquiryArchiveOldPrompt(filter)))
                  archiveOld.mutate();
              }}
              className="cursor-pointer text-xs font-bold text-slate-400 hover:text-white"
            >
              <Archive className="mr-1.5 size-3.5" />
              Archive older than {PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS} days
            </Button>
          )}
        </div>

        {rowsQuery.isPending ? (
          <p className="py-10 text-center text-xs font-bold text-slate-500">
            Loading enquiries…
          </p>
        ) : rowsQuery.isError ? (
          <p className="py-10 text-center text-xs font-bold text-rose-400">
            Enquiries could not be loaded. Refresh to retry.
          </p>
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center">
            <Inbox className="text-slate-650 mx-auto mb-3 size-8" />
            <p className="text-xs font-bold text-slate-500">
              {pulseEnquiryEmptyText(filter, archived)}
            </p>
          </div>
        ) : (
          <ul className="max-h-[600px] space-y-2 overflow-y-auto pr-2">
            {visible.map((group) => {
              const { row } = group;
              const shortlist = pulseShortlistTarget(row);
              const code = pulseEnquiryGroupCode(group);
              const visitor = pulseEnquiryVisitor(row);
              const hot = !archived && pulseEnquiryIsHot(row);
              return (
                <li
                  key={group.key}
                  className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/20 p-3.5"
                >
                  <span className="mt-0.5 shrink-0">
                    {KIND_ICONS[row.kind]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 text-xs font-black text-white">
                      {row.contact_id ? (
                        <button
                          type="button"
                          onClick={() =>
                            router.push(`/contacts?contactId=${row.contact_id}`)
                          }
                          className="hover:text-primary cursor-pointer truncate hover:underline"
                        >
                          {visitor.label}
                        </button>
                      ) : (
                        <span className="truncate">{visitor.label}</span>
                      )}
                      {hot && (
                        <span className="flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 text-[9px] font-black text-orange-400">
                          <Flame className="size-3" />
                          Follow up
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed font-medium text-slate-400">
                      {describePulseEnquiryGroup(group)}
                      {code ? (
                        <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                          {code}
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-[10px] font-bold text-slate-500">
                      {timeAgo(row.occurred_at)}
                    </p>
                    {shortlist && (
                      <button
                        type="button"
                        aria-label={`See shortlist of ${visitor.label}`}
                        onClick={() =>
                          setShortlistFor({
                            ...shortlist,
                            label: visitor.label,
                          })
                        }
                        className="text-primary mt-1.5 flex cursor-pointer items-center gap-0.5 text-xs font-bold hover:underline"
                      >
                        See shortlist
                        <ChevronRight className="size-3.5" />
                      </button>
                    )}
                  </div>
                  {canArchive && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={archiving}
                      aria-label={`${archived ? 'Restore' : 'Archive'} enquiry from ${visitor.label}`}
                      title={archived ? 'Restore' : 'Archive'}
                      onClick={() =>
                        archiveOne.mutate({
                          rows: () =>
                            pulseEnquiryGroupRows(group, (cursor) =>
                              loadPulseEnquiries(
                                createClient(),
                                accountId,
                                cursor,
                                'shortlist',
                                archived
                              )
                            ),
                          archive: !archived,
                        })
                      }
                      className="shrink-0 cursor-pointer text-slate-400 hover:text-white"
                    >
                      {archived ? (
                        <ArchiveRestore className="size-4" />
                      ) : (
                        <Archive className="size-4" />
                      )}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {rowsQuery.hasNextPage && !rowsQuery.isPending && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void rowsQuery.fetchNextPage()}
            disabled={loadingOlder}
            className="w-full cursor-pointer rounded-xl border border-slate-800 text-xs font-bold text-slate-400 hover:bg-slate-900/40 hover:text-white"
          >
            {loadingOlder ? (
              <RefreshCw className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <ChevronDown className="mr-1.5 size-3.5" />
            )}
            {loadingOlder
              ? 'Loading older enquiries...'
              : 'Load older enquiries'}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {PULSE_ENQUIRY_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => setFilter(filter === kind ? 'all' : kind)}
            aria-pressed={filter === kind}
            className={`flex cursor-pointer items-center justify-between rounded-xl border p-3.5 text-left transition-all ${
              filter === kind
                ? 'border-primary bg-primary/10'
                : 'border-slate-800 bg-slate-900 hover:border-slate-700'
            }`}
          >
            <div>
              <p className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                {PULSE_ENQUIRY_KIND_LABELS[kind]}
              </p>
              <p className="mt-1 text-xl font-black text-white">
                {counts ? counts[kind] : '…'}
              </p>
            </div>
            <span className="shrink-0">{KIND_ICONS[kind]}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">
        Last {PULSE_ENQUIRY_COUNT_DAYS} days, archived ones included. Tap a tile
        to filter the list above.
      </p>

      <div
        className="rounded-xl border border-slate-800 bg-slate-900 p-5"
        data-gate-funnel
      >
        <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
          <UserCheck className="size-4 text-rose-400" />
          Popup funnel
          <InfoHint text="Visitors who met the showcase popup, counted once each: how many saw it, started typing, submitted, typed and left, or left it blank. Counting began when this panel shipped." />
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead>
              <tr className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                <th className="py-1.5 pr-3 font-bold">Last 30 days</th>
                {GATE_FUNNEL_COLUMNS.map((column) => (
                  <th key={column.key} className="px-3 py-1.5 font-bold">
                    {column.label}
                  </th>
                ))}
                <th className="py-1.5 pl-3 font-bold">Conversion</th>
              </tr>
            </thead>
            <tbody>
              {GATE_SURFACES.map((surface) => (
                <tr key={surface} className="border-t border-slate-800">
                  <td className="py-2 pr-3 font-bold text-slate-300">
                    {GATE_SURFACE_LABELS[surface]}
                  </td>
                  {GATE_FUNNEL_COLUMNS.map((column) => (
                    <td
                      key={column.key}
                      className="px-3 py-2 text-base font-black text-white"
                    >
                      {funnelQuery.data
                        ? funnelQuery.data[surface][column.key]
                        : '…'}
                    </td>
                  ))}
                  <td className="py-2 pl-3 text-base font-black text-white">
                    {funnelQuery.data
                      ? gateConversion(funnelQuery.data[surface])
                      : '…'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ShortlistDialog
        accountId={accountId}
        visitor={shortlistFor}
        timeAgo={timeAgo}
        onClose={() => setShortlistFor(null)}
      />
    </div>
  );
}
