'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { UserPlus } from 'lucide-react';

import { ConvoRealLoader } from '@/components/ui/convoreal-loader';
import StalledAccountsSection from './stalled-accounts-section';
import { cn } from '@/lib/utils';
import {
  FUNNEL_SOURCE_LIMIT,
  FUNNEL_WINDOWS,
  conversionPercent,
  type FunnelAttempt,
  type FunnelSourceRow,
  type FunnelTotals,
  type FunnelWindow,
} from '@/lib/admin/signup-funnel';

const WINDOW_LABEL: Record<FunnelWindow, string> = {
  '7': '7 days',
  '30': '30 days',
  '90': '90 days',
  all: 'All time',
};

const STAGE_STYLE: Record<FunnelAttempt['stage'], string> = {
  submitted: 'border-slate-600/40 bg-slate-700/40 text-slate-300',
  failed: 'border-rose-500/30 bg-rose-500/15 text-rose-400',
  succeeded: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
};

async function fetchFunnel(window: FunnelWindow) {
  const res = await fetch(`/api/admin/signup-funnel?days=${window}`);
  const json = (await res.json()) as {
    data?: {
      totals: FunnelTotals;
      sources: FunnelSourceRow[];
      attempts: FunnelAttempt[];
    };
    error?: string;
  };
  if (!res.ok || !json.data) {
    throw new Error(json.error || 'Could not load the sign-up funnel');
  }
  return json.data;
}

function percentLabel(part: number, whole: number): string {
  const pct = conversionPercent(part, whole);
  return pct === null ? '—' : `${pct}%`;
}

export default function SignupFunnelTab() {
  const [window, setWindow] = useState<FunnelWindow>('30');
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['admin', 'signup-funnel', window],
    queryFn: () => fetchFunnel(window),
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {FUNNEL_WINDOWS.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setWindow(w)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
              window === w
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-slate-800 text-slate-400 hover:text-white'
            )}
          >
            {WINDOW_LABEL[w]}
          </button>
        ))}
      </div>

      <StalledAccountsSection />

      {isPending ? (
        <div className="flex h-96 items-center justify-center">
          <ConvoRealLoader size={26} label="Loading sign-up funnel" />
        </div>
      ) : isError ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error.message}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Visited /signup" value={data.totals.landed} />
            <Stat
              label="Submitted the form"
              value={data.totals.submitted}
              note={`${percentLabel(data.totals.submitted, data.totals.landed)} of visits`}
            />
            <Stat
              label="Signed up"
              value={data.totals.succeeded}
              note={`${percentLabel(data.totals.succeeded, data.totals.submitted)} of submissions`}
            />
            <Stat
              label="Refused"
              value={data.totals.failed}
              note="Sessions with a sign-up error"
            />
          </div>

          <div>
            <p className="mb-2 text-[10px] font-black tracking-widest text-slate-500 uppercase">
              By source
            </p>
            {data.sources.length === 0 ? (
              <Empty />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
                <table className="w-full text-left text-sm text-slate-300">
                  <thead className="text-[11px] tracking-wide text-slate-500 uppercase">
                    <tr className="border-b border-slate-800">
                      <th className="px-4 py-2.5 font-semibold">Source</th>
                      <th className="px-4 py-2.5 font-semibold">Campaign</th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Visits
                      </th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Submitted
                      </th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Signed up
                      </th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Visit → sign-up
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((row) => (
                      <tr
                        key={`${row.source}|${row.medium}|${row.campaign}`}
                        className="border-b border-slate-800/60 last:border-0"
                      >
                        <td className="px-4 py-2.5 font-semibold text-white">
                          {row.source}
                          {row.medium && (
                            <span className="ml-1.5 text-xs font-normal text-slate-500">
                              {row.medium}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-400">
                          {row.campaign ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {row.landed}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {row.submitted}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-emerald-400 tabular-nums">
                          {row.succeeded}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-400 tabular-nums">
                          {percentLabel(row.succeeded, row.landed)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.totals.sources > data.sources.length && (
              <p className="mt-2 text-xs text-amber-400/80">
                Showing the top {FUNNEL_SOURCE_LIMIT} of {data.totals.sources}{' '}
                sources. The totals above count every source.
              </p>
            )}
            <p className="mt-2 text-xs text-slate-600">
              Source is the link&apos;s utm_source, else the site that sent the
              visitor, else direct. Visits before 13 Dec 2026 have no source
              recorded and show as direct.
            </p>
          </div>

          <div>
            <p className="mb-2 text-[10px] font-black tracking-widest text-slate-500 uppercase">
              Latest submissions
            </p>
            {data.attempts.length === 0 ? (
              <Empty />
            ) : (
              <div className="flex flex-col divide-y divide-slate-800/60 rounded-xl border border-slate-800 bg-slate-900/50">
                {data.attempts.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs"
                  >
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase',
                        STAGE_STYLE[a.stage]
                      )}
                    >
                      {a.stage}
                    </span>
                    <span className="font-semibold text-slate-200">
                      {a.email ?? 'No email'}
                    </span>
                    <span className="text-slate-500">
                      {a.source} ·{' '}
                      {formatDistanceToNowStrict(new Date(a.createdAt), {
                        addSuffix: true,
                      })}
                    </span>
                    {a.errorMessage && (
                      <span className="w-full text-rose-300/80">
                        {a.errorMessage}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Empty() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 py-12 text-center">
      <UserPlus className="size-6 text-slate-600" />
      <p className="text-sm text-slate-400">
        No sign-up activity in this window.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
      <p className="font-mono text-2xl font-bold text-white tabular-nums">
        {value}
      </p>
      <p className="mt-0.5 text-xs text-slate-500">{label}</p>
      {note && <p className="mt-1 text-[11px] text-slate-600">{note}</p>}
    </div>
  );
}
