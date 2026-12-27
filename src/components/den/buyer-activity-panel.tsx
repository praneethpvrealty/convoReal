'use client';

import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarCheck, Eye, Send, ThumbsUp, Users } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  buyerActivitySummary,
  buyerCoverageNote,
  type BuyerMilestone,
  type OwnerActivityResponse,
} from '@/lib/den/activity-view';

interface BuyerActivityPanelProps {
  propertyId: string;
}

const MILESTONE_TONE: Record<BuyerMilestone, string> = {
  shared: 'bg-slate-500/10 text-slate-400',
  viewed: 'bg-sky-500/10 text-sky-500',
  interested: 'bg-primary/10 text-primary',
  visit_scheduled: 'bg-amber-500/10 text-amber-600',
  visited: 'bg-emerald-500/10 text-emerald-600',
  not_proceeding: 'bg-rose-500/10 text-rose-500',
};

async function fetchActivity(
  propertyId: string
): Promise<OwnerActivityResponse> {
  const res = await fetch(`/api/den/properties/${propertyId}/activity`);
  if (!res.ok) throw new Error('Could not load buyer activity');
  return res.json();
}

function day(iso: string | null): string | null {
  return iso ? format(new Date(iso), 'd MMM') : null;
}

export function BuyerActivityPanel({ propertyId }: BuyerActivityPanelProps) {
  const { data, isPending, isError } = useQuery({
    queryKey: ['den-activity', propertyId],
    queryFn: () => fetchActivity(propertyId),
  });

  if (isPending) return null;
  if (isError) {
    return (
      <Card>
        <CardContent className="text-muted-foreground p-4 text-xs font-semibold">
          Buyer activity could not be loaded. Refresh to try again.
        </CardContent>
      </Card>
    );
  }
  if (!data.enabled) return null;

  const { totals } = data;
  const stats = [
    { icon: Send, label: 'Buyers reached', value: totals.buyers },
    { icon: Eye, label: 'Viewed listing', value: totals.viewed },
    { icon: ThumbsUp, label: 'Interested', value: totals.interested },
    { icon: CalendarCheck, label: 'Visits done', value: totals.visits_done },
  ];

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Users className="text-primary h-4 w-4" />
          Buyer activity
        </CardTitle>
        <p className="text-muted-foreground text-xs">
          {buyerActivitySummary(data)}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map(({ icon: Icon, label, value }) => (
            <div key={label} className="bg-muted/40 rounded-xl p-3">
              <Icon className="text-muted-foreground h-3.5 w-3.5" />
              <p className="mt-1 text-lg font-bold">{value}</p>
              <p className="text-muted-foreground text-[11px]">{label}</p>
            </div>
          ))}
        </div>

        {(totals.view_minutes > 0 || totals.anonymous_views > 0) && (
          <p className="text-muted-foreground text-xs">
            {totals.view_minutes > 0 &&
              `Buyers spent ${totals.view_minutes} min on your listing. `}
            {totals.anonymous_views > 0 &&
              `${totals.anonymous_views} more views from visitors who haven't shared their number.`}
          </p>
        )}

        {data.feedback.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold">
              Why buyers passed ({totals.not_proceeding})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {data.feedback.map((f) => (
                <span
                  key={f.reason}
                  className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                >
                  {f.label} · {f.count}
                </span>
              ))}
            </div>
          </div>
        )}

        {data.buyers.length > 0 && (
          <ul className="divide-border divide-y rounded-xl border">
            {data.buyers.map((b) => {
              const when = b.next_visit_at
                ? `Visit ${day(b.next_visit_at)}`
                : day(b.last_activity_at);
              return (
                <li
                  key={b.key}
                  className="flex items-center gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {b.name}{' '}
                      <span className="text-muted-foreground font-normal">
                        {b.phone}
                      </span>
                    </p>
                    <p className="text-muted-foreground text-[11px]">
                      {[
                        b.views > 0 &&
                          `${b.views} view${b.views === 1 ? '' : 's'}`,
                        b.view_minutes > 0 && `${b.view_minutes} min`,
                        b.visits_done > 0 &&
                          `${b.visits_done} visit${b.visits_done === 1 ? '' : 's'}`,
                        b.reason_label,
                        when,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                      MILESTONE_TONE[b.milestone]
                    )}
                  >
                    {b.milestone_label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {buyerCoverageNote(data) && (
          <p className="text-muted-foreground text-[11px]">
            {buyerCoverageNote(data)}
          </p>
        )}
        {data.truncated && (
          <p className="text-muted-foreground text-[11px]">
            Showing the {data.buyers.length} most recent buyers.
          </p>
        )}
        <p className="text-muted-foreground text-[11px]">
          Buyer names and numbers are masked to protect their privacy.
          Conversations stay between the buyer and your agent.
        </p>
      </CardContent>
    </Card>
  );
}
