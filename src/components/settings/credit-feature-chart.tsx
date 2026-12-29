'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart } from '@/components/tremor/bar-chart';
import { LoadError } from '@/components/ui/load-error';
import {
  CREDIT_USAGE_RANGES,
  creditUsageLabel,
  type CreditUsageRange,
  type CreditUsageSummary,
} from '@/lib/format/credit-usage';

const CATEGORY = 'Credits';

export function CreditFeatureChart() {
  const [range, setRange] = useState<CreditUsageRange>('month');
  const usage = useQuery({
    queryKey: ['credits', 'usage', range],
    queryFn: async () => {
      const res = await fetch(`/api/billing/credits/summary?range=${range}`);
      if (!res.ok) throw new Error(`Credit usage failed (${res.status})`);
      return (await res.json()) as CreditUsageSummary;
    },
  });

  const chartData = (usage.data?.features ?? []).map((row) => ({
    feature: creditUsageLabel(row.feature),
    [CATEGORY]: row.credits,
  }));

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">Spend by AI Feature</h3>
        <div className="flex gap-1">
          {CREDIT_USAGE_RANGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                range === key
                  ? 'bg-primary/20 text-primary'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {usage.isPending ? (
        <p className="py-8 text-center text-sm text-slate-500">Loading...</p>
      ) : usage.isError ? (
        <LoadError
          what="your credit usage"
          retrying={usage.isFetching}
          onRetry={() => void usage.refetch()}
        />
      ) : chartData.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          No AI usage in this period.
        </p>
      ) : (
        <BarChart
          data={chartData}
          index="feature"
          categories={[CATEGORY]}
          colors={['violet']}
          valueFormatter={(value) => `${value.toLocaleString()} cr`}
          showLegend={false}
          layout="vertical"
          yAxisWidth={170}
          style={{ height: Math.max(220, chartData.length * 32) }}
        />
      )}
    </div>
  );
}
