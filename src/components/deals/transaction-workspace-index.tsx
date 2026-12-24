'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Layers, Loader2, Search } from 'lucide-react';

import { ClearInputButton } from '@/components/ui/clear-input-button';
import { LoadError } from '@/components/ui/load-error';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { todayDateKey } from '@/lib/deals/deadlines';
import {
  DEFAULT_RECORDS_STATUS_FILTER,
  expectedCloseLabel,
  isClosingRecord,
  matchesRecordsStatus,
  RECORDS_SORTS,
  RECORDS_STATUS_FILTERS,
  sortIndexRows,
  transactionSubtitle,
  transactionTitle,
  type RecordsSort,
  type RecordsStatusFilter,
} from '@/lib/deals/index-row';
import { CLOSING_RECORDS_LABEL, dealsHref } from '@/lib/deals/routes';
import { formatDealAmount } from '@/lib/pipelines/deal-money';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface IndexRow {
  id: string;
  title: string;
  status: 'open' | 'won' | 'lost';
  value: number | null;
  currency: string | null;
  stage_name: string | null;
  stage_color: string | null;
  contact_name: string | null;
  property_title: string | null;
  property_unit_no: string | null;
  deal_group_id: string | null;
  group_name: string | null;
  source_journey_item_id: string | null;
  milestones_total: number;
  milestones_done: number;
  next_milestone_title: string | null;
  next_milestone_target_date: string | null;
  updated_at: string;
  expected_close_date: string | null;
  actual_close_date: string | null;
}

const CLOSE_TONE_CLASS = {
  done: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  overdue: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  soon: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  later: 'border-slate-700 bg-slate-800/60 text-slate-300',
} as const;

export function TransactionWorkspaceIndex({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const supabase = createClient();
  const { accountId } = useAuth();
  const [filter, setFilter] = useState<RecordsStatusFilter>(
    DEFAULT_RECORDS_STATUS_FILTER
  );
  const [sort, setSort] = useState<RecordsSort>('updated');
  const [query, setQuery] = useState('');
  const today = todayDateKey();

  const {
    data: rows = [],
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['transaction-workspace-index', accountId],
    queryFn: async (): Promise<IndexRow[]> => {
      const { data, error } = await supabase.rpc(
        'transaction_workspace_index',
        {
          target_account_id: accountId,
        }
      );
      if (error) throw new Error(error.message);
      return ((data ?? []) as IndexRow[]).filter(isClosingRecord);
    },
    enabled: Boolean(accountId),
  });

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortIndexRows(rows, sort).filter((row) => {
      if (!matchesRecordsStatus(row, filter)) return false;
      if (!q) return true;
      return [
        row.title,
        row.contact_name,
        row.property_title,
        row.property_unit_no,
        row.group_name,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [rows, filter, query, sort]);

  return (
    <div className="space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            {CLOSING_RECORDS_LABEL}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Every closing record: milestones, timeline, papers, tasks and money
            in one place. Open a journey and convert it once the buyer is
            commercially active.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <Input
            clearable={false}
            placeholder="Search by buyer, property or bundle…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="border-slate-700 bg-slate-950 pr-9 pl-9"
          />
          <ClearInputButton value={query} onClear={() => setQuery('')} />
        </div>
        <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1">
          {RECORDS_SORTS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setSort(option.id)}
              title={
                option.id === 'close'
                  ? 'Soonest expected close first'
                  : 'Most recently updated first'
              }
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                sort === option.id
                  ? 'bg-primary/15 text-white'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1">
          {RECORDS_STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                filter === f.id
                  ? 'bg-primary/15 text-white'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading closing records…
        </div>
      ) : isError && rows.length === 0 ? (
        <LoadError
          what="closing records"
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <Briefcase className="mx-auto h-8 w-8 text-slate-600" />
          <p className="mt-3 text-sm font-medium text-slate-300">
            {rows.length === 0 ? 'No records yet' : 'Nothing matches'}
          </p>
          {rows.length === 0 && (
            <p className="mt-1 text-xs text-slate-500">
              A record starts when a deal reaches Negotiation/Token or later on
              the{' '}
              <Link href={dealsHref('board')} className="text-primary">
                Board
              </Link>
              , or when a{' '}
              <Link href={dealsHref('journey')} className="text-primary">
                journey
              </Link>{' '}
              is converted.
            </p>
          )}
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => {
            const pct =
              row.milestones_total > 0
                ? Math.round((row.milestones_done / row.milestones_total) * 100)
                : null;
            const headline = transactionTitle(row);
            const subtitle = transactionSubtitle(row);
            const close = expectedCloseLabel(row, today);
            return (
              <li
                key={row.id}
                className="rounded-xl border border-slate-800 bg-slate-900/50 transition-colors hover:border-slate-600"
              >
                <Link href={`/deals/${row.id}`} className="block p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">
                        {headline}
                      </p>
                      {subtitle && (
                        <p className="mt-0.5 truncate text-xs text-slate-400">
                          {subtitle}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {close && (
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[11px]',
                            CLOSE_TONE_CLASS[close.tone]
                          )}
                        >
                          {close.text}
                        </span>
                      )}
                      {row.group_name && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300">
                          <Layers className="h-3 w-3" />
                          {row.group_name}
                        </span>
                      )}
                      {row.stage_name && (
                        <span
                          className="rounded-full border px-2 py-0.5 text-[11px]"
                          style={{
                            borderColor: row.stage_color ?? undefined,
                            color: row.stage_color ?? undefined,
                          }}
                        >
                          {row.stage_name}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-white">
                        {formatDealAmount(row.value, row.currency ?? 'INR')}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    {pct !== null ? (
                      <>
                        <span className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-800">
                          <span
                            className="block h-full rounded-full bg-emerald-500/70"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span>
                          {row.milestones_done}/{row.milestones_total}{' '}
                          milestones
                        </span>
                        {row.next_milestone_title && (
                          <span>
                            Next: {row.next_milestone_title}
                            {row.next_milestone_target_date
                              ? ` by ${row.next_milestone_target_date}`
                              : ''}
                          </span>
                        )}
                      </>
                    ) : (
                      <span>No milestones yet</span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
