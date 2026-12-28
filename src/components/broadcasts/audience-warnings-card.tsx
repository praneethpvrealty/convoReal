'use client';

import { AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { useAudienceWarnings } from '@/hooks/useBroadcastSending';
import {
  AUDIENCE_LIMITED_REASON,
  AUDIENCE_WARNINGS_LOADING,
  AUDIENCE_WARNINGS_TITLE,
  audienceWarningLines,
  audienceWarningsFailed,
  hasAudienceWarnings,
  leaveOutLimitedLabel,
} from '@/lib/broadcasts/audience-warnings';

interface AudienceWarningsCardProps {
  query: ReturnType<typeof useAudienceWarnings>;
  skipLimited: boolean;
  onSkipLimitedChange: (next: boolean) => void;
}

/** Mobile parity: AudienceWarningsCard in mobile/components. */
export function AudienceWarningsCard({
  query,
  skipLimited,
  onSkipLimitedChange,
}: AudienceWarningsCardProps) {
  const warnings = query.data;
  if (query.isLoading) {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-400">
        <Loader2 className="text-primary h-3 w-3 animate-spin" />
        {AUDIENCE_WARNINGS_LOADING}
      </p>
    );
  }
  if (!warnings) {
    return query.isError ? (
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
        {audienceWarningsFailed(skipLimited)}
        <Button
          variant="outline"
          size="xs"
          onClick={() => void query.refetch()}
          className="border-slate-700 text-slate-300"
        >
          Check again
        </Button>
      </div>
    ) : null;
  }
  if (!hasAudienceWarnings(warnings)) return null;
  return (
    <div
      role="group"
      aria-label={AUDIENCE_WARNINGS_TITLE}
      className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200"
    >
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {AUDIENCE_WARNINGS_TITLE}
      </p>
      {warnings.limited > 0 && (
        <div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={skipLimited}
              onChange={(e) => onSkipLimitedChange(e.target.checked)}
              className="accent-primary mt-0.5 h-4 w-4 shrink-0"
            />
            {leaveOutLimitedLabel(warnings.limited)}
          </label>
          <p className="mt-1 pl-6 text-xs">{AUDIENCE_LIMITED_REASON}</p>
        </div>
      )}
      {audienceWarningLines(warnings).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
