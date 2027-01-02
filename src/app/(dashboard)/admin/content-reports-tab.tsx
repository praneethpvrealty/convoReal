'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { Flag } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { ConvoRealLoader } from '@/components/ui/convoreal-loader';
import { Textarea } from '@/components/ui/textarea';
import { reportReasonLabel } from '@/lib/moderation/report-reasons';
import { cn } from '@/lib/utils';

type ReportStatus = 'open' | 'reviewing' | 'actioned' | 'dismissed';

interface ContentReport {
  id: string;
  reference: string;
  target_type: 'property' | 'message' | 'bid' | 'requirement_share';
  target_id: string;
  reason: string;
  details: string | null;
  content_snapshot: Record<string, unknown>;
  account_name: string | null;
  author_name: string | null;
  reporter_name: string | null;
  reporter_email: string | null;
  status: ReportStatus;
  resolution_note: string | null;
  created_at: string;
  hidden: boolean;
  hold_at: string | null;
  open_files: number;
}

const QUERY_KEY = ['admin-content-reports'];

const TARGET_LABEL: Record<ContentReport['target_type'], string> = {
  property: 'Listing',
  message: 'WhatsApp message',
  bid: 'Offer',
  requirement_share: 'Shared requirement',
};

const STATUS_STYLE: Record<ReportStatus, string> = {
  open: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
  reviewing: 'border-sky-500/30 bg-sky-500/15 text-sky-400',
  actioned: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
  dismissed: 'border-slate-600/40 bg-slate-700/40 text-slate-400',
};

async function readData<T>(res: Response, fallback: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    error?: string;
  } | null;
  if (!res.ok || body?.data === undefined) {
    throw new Error(body?.error || fallback);
  }
  return body.data;
}

export default function ContentReportsTab() {
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const reports = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () =>
      readData<ContentReport[]>(
        await fetch('/api/admin/content-reports'),
        'Could not load reports'
      ),
  });
  const act = useMutation({
    mutationFn: async (input: {
      id: string;
      action: string;
      note?: string;
      hold_at: string | null;
    }) =>
      readData(
        await fetch('/api/admin/content-reports', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
        'Action failed'
      ),
    onError: (err) => toast.error(err.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  if (reports.isPending) {
    return (
      <div className="flex h-96 items-center justify-center">
        <ConvoRealLoader size={26} label="Loading reports" />
      </div>
    );
  }
  if (reports.isError) {
    return <p className="text-sm text-rose-400">{reports.error.message}</p>;
  }
  if (reports.data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 py-16 text-center">
        <Flag className="size-6 text-slate-600" />
        <p className="text-sm text-slate-400">No reports yet.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {reports.data.map((report) => {
        const closed =
          report.status === 'actioned' || report.status === 'dismissed';
        const note = notes[report.id] ?? '';
        const run = (action: string) =>
          act.mutate({
            id: report.id,
            action,
            note,
            hold_at: report.hold_at,
          });
        return (
          <article
            key={report.id}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="font-bold text-white">{report.reference}</span>
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 font-bold',
                  STATUS_STYLE[report.status]
                )}
              >
                {report.status}
              </span>
              {report.hidden && (
                <span className="rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 font-bold text-rose-400">
                  hidden
                </span>
              )}
              <span>{TARGET_LABEL[report.target_type]}</span>
              <span>
                {formatDistanceToNowStrict(new Date(report.created_at), {
                  addSuffix: true,
                })}
              </span>
            </div>
            <p className="text-sm font-bold text-white">
              {reportReasonLabel(report.reason)}
            </p>
            {report.details && (
              <p className="text-sm text-slate-300">{report.details}</p>
            )}
            <dl className="grid gap-1 text-xs text-slate-400">
              <div>Workspace: {report.account_name ?? 'Unknown'}</div>
              <div>Posted by: {report.author_name ?? 'Outside ConvoReal'}</div>
              <div>
                Reported by:{' '}
                {report.reporter_name ?? report.reporter_email ?? 'Anonymous'}
              </div>
            </dl>
            <pre className="max-h-60 overflow-auto rounded-lg bg-slate-950/60 p-3 text-xs whitespace-pre-wrap text-slate-300">
              {JSON.stringify(report.content_snapshot, null, 2)}
            </pre>
            {report.resolution_note && (
              <p className="text-xs text-slate-300">
                Decision: {report.resolution_note}
              </p>
            )}
            {!closed && (
              <Textarea
                value={note}
                maxLength={1000}
                onChange={(e) =>
                  setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))
                }
                placeholder="What was decided, and why"
                aria-label={`Decision on ${report.reference}`}
              />
            )}
            {report.open_files > 0 && (
              <p className="text-xs text-rose-400">
                {report.open_files} of its files can still be opened by anyone
                who has their address.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {report.open_files > 0 && (
                <Button
                  size="sm"
                  disabled={act.isPending}
                  onClick={() => run('hide')}
                >
                  Close its files
                </Button>
              )}
              {report.target_type === 'property' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => run(report.hidden ? 'restore' : 'hide')}
                >
                  {report.hidden ? 'Lift the hold' : 'Hide listing'}
                </Button>
              )}
              {report.status === 'open' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => run('review')}
                >
                  Start review
                </Button>
              )}
              {!closed && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={act.isPending || !note.trim()}
                    onClick={() => run('dismiss')}
                  >
                    Dismiss
                  </Button>
                  <Button
                    size="sm"
                    disabled={act.isPending || !note.trim()}
                    onClick={() => run('resolve')}
                  >
                    Mark action taken
                  </Button>
                </>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
