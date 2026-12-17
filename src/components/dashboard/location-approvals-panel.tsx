'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  MapPin,
  Clock,
  CheckCircle,
  XCircle,
  Eye,
  Lock,
  RefreshCw,
  ArrowUp,
  User,
  Loader2,
  ChevronRight,
  Send,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format/date';
import {
  canDecideLocationRequest,
  canResendReveal,
  isUndeliveredReveal,
  locationApprovalStatus,
  splitLocationApprovals,
  type LocationApprovalTone,
} from '@/lib/dashboard/approval-order';

interface ConsentHop {
  contact_id: string;
  contact_name: string;
  decision: string;
  at: string;
}

interface LocationApprovalRow {
  id: string;
  property_id: string;
  property_title: string;
  property_code: string | null;
  requester_name: string;
  requester_phone: string;
  identity_protected: boolean;
  via_contact_name: string | null;
  status: string;
  consent_chain: ConsentHop[];
  pending_consent_contact_name: string | null;
  consent_requested_at: string | null;
  consent_deadline_at: string | null;
  stalled_contact_name: string | null;
  approved_at: string | null;
  share_sent_at: string | null;
  view_count: number;
  created_at: string;
}

const TONE_CHIP: Record<LocationApprovalTone, string> = {
  wait: 'bg-sky-500/20 text-sky-400',
  decide: 'bg-amber-500/20 text-amber-400',
  stalled: 'bg-amber-500/20 text-amber-400',
  ok: 'bg-emerald-500/20 text-emerald-400',
  muted: 'bg-slate-800 text-slate-400',
};

function statusChip(row: LocationApprovalRow) {
  const { text, tone } = locationApprovalStatus(row);
  const Icon =
    tone === 'ok' ? CheckCircle : row.status === 'rejected' ? XCircle : Clock;
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${TONE_CHIP[tone]}`}
    >
      <Icon className="size-2.5" /> {text}
    </span>
  );
}

function hopLabel(decision: string): { text: string; className: string } {
  switch (decision) {
    case 'approved':
      return { text: 'consented', className: 'text-emerald-400' };
    case 'declined':
      return { text: 'declined', className: 'text-red-400' };
    default:
      return { text: 'timed out', className: 'text-amber-400' };
  }
}

/**
 * Approval-flow tracker for guarded-location reveals: every request,
 * its current stage, and the consent journey hop by hop (each
 * intermediary's decision, then the listing side's final call).
 * Seeker identities on co-broker-attributed requests stay masked.
 */
export function LocationApprovalsPanel() {
  const [rows, setRows] = useState<LocationApprovalRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const fetchRows = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const res = await fetch('/api/location-requests');
      if (res.ok) {
        const json = await res.json();
        setRows(json.data || []);
      }
    } catch (err) {
      console.error('[location-approvals] fetch failed:', err);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const handleAction = async (
    row: LocationApprovalRow,
    action: 'approve' | 'reject' | 'reask' | 'resend'
  ) => {
    setProcessingId(row.id);
    try {
      const res = await fetch(
        `/api/properties/${row.property_id}/location-requests`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: row.id, action }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Action failed');
      if (action === 'reask') {
        toast.success(
          `Asked ${row.stalled_contact_name ?? 'the co-broker'} again on WhatsApp.`
        );
      } else if (action === 'approve' || action === 'resend') {
        if (json.reveal_sent) {
          toast.success(
            action === 'resend'
              ? 'Location link sent to the requester via WhatsApp.'
              : 'Request approved! Location link sent to the requester via WhatsApp.'
          );
        } else {
          if (json.share_link) {
            navigator.clipboard.writeText(json.share_link).catch(() => {});
          }
          toast.warning(
            'The link could not be delivered on WhatsApp — it is copied so you can send it yourself.'
          );
        }
      } else {
        toast.info(
          'Request rejected — the requester has been redirected to their sharer.'
        );
      }
      await fetchRows(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setProcessingId(null);
    }
  };

  // Hidden until there is something to show — the dashboard stays
  // clean for accounts that never use guarded locations.
  if (rows === null || rows.length === 0) return null;

  const { open, closed, approved } = splitLocationApprovals(rows);
  const decisionCount = rows.filter(canDecideLocationRequest).length;

  const renderRow = (row: LocationApprovalRow) => (
    <div
      key={row.id}
      className="border-slate-850 space-y-2 rounded-xl border bg-slate-950/40 p-3.5 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="truncate font-bold text-white">
            {row.property_title}
            {row.property_code && (
              <span className="ml-1.5 font-mono text-[10px] font-medium text-slate-500">
                {row.property_code}
              </span>
            )}
          </p>
          <p className="flex items-center gap-1.5 text-slate-400">
            <User className="size-3 shrink-0" />
            {row.requester_name} · {row.requester_phone}
            {row.identity_protected && (
              <span
                className="inline-flex items-center gap-0.5 text-[10px] text-amber-400/90"
                title="Came through a co-broker share — identity stays with the co-broker"
              >
                <Lock className="size-2.5" /> protected
              </span>
            )}
          </p>
        </div>
        <div className="shrink-0">{statusChip(row)}</div>
      </div>

      {/* Consent journey */}
      <div className="border-slate-850 space-y-1 border-t pt-2">
        <p className="text-[10px] text-slate-500">
          Requested {formatDateTime(row.created_at)}
          {row.via_contact_name
            ? ` · via ${row.via_contact_name}'s link`
            : ' · direct'}
        </p>
        {row.consent_chain.map((hop, i) => {
          const label = hopLabel(hop.decision);
          return (
            <p
              key={`${hop.contact_id}-${i}`}
              className="flex items-center gap-1.5 text-[11px] text-slate-400"
            >
              <ArrowUp className="size-3 shrink-0 text-slate-600" />
              <span className="font-semibold text-slate-300">
                {hop.contact_name}
              </span>
              <span className={`font-bold ${label.className}`}>
                {label.text}
              </span>
              <span className="text-slate-600">{formatDateTime(hop.at)}</span>
            </p>
          );
        })}
        {row.status === 'pending' && row.pending_consent_contact_name && (
          <p className="flex items-center gap-1.5 text-[11px] text-sky-400">
            <Clock className="size-3 shrink-0" />
            Waiting on {row.pending_consent_contact_name}
            {row.consent_requested_at
              ? ` since ${formatDateTime(row.consent_requested_at)}`
              : ''}
            {row.consent_deadline_at
              ? ` · comes to you ${formatDateTime(row.consent_deadline_at)} if no reply`
              : ''}
          </p>
        )}
        {row.status === 'approved' && (
          <p className="flex items-center gap-1.5 text-[11px] text-emerald-400">
            <CheckCircle className="size-3 shrink-0" />
            Approved
            {row.approved_at ? ` ${formatDateTime(row.approved_at)}` : ''}
            {row.share_sent_at
              ? ' · link sent via WhatsApp'
              : isUndeliveredReveal(row)
                ? ' · link not delivered'
                : ''}
            {row.view_count > 0 && (
              <span className="text-primary ml-1 flex items-center gap-1">
                <Eye className="size-3" />
                {row.view_count > 1 ? `opened ${row.view_count}×` : 'opened'}
              </span>
            )}
          </p>
        )}
      </div>

      {canResendReveal(row) && (
        <div className="border-slate-850 flex border-t pt-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={processingId === row.id}
            onClick={() => handleAction(row, 'resend')}
            className="h-7 flex-1 text-xs font-bold"
          >
            {processingId === row.id ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Send className="size-3" />
            )}
            {isUndeliveredReveal(row) ? 'Send link now' : 'Resend link'}
          </Button>
        </div>
      )}

      {canDecideLocationRequest(row) && (
        <div className="border-slate-850 flex flex-wrap gap-2 border-t pt-2">
          <Button
            type="button"
            size="sm"
            disabled={processingId === row.id}
            onClick={() => handleAction(row, 'approve')}
            className="h-7 flex-1 bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
          >
            {processingId === row.id ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <CheckCircle className="size-3" />
            )}
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={processingId === row.id}
            onClick={() => handleAction(row, 'reject')}
            className="h-7 flex-1 border-red-900/50 text-xs font-bold text-red-400 hover:bg-red-950/20 hover:text-red-400"
          >
            <XCircle className="size-3" />
            Reject
          </Button>
          {row.stalled_contact_name && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={processingId === row.id}
              onClick={() => handleAction(row, 'reask')}
              className="h-7 basis-full text-xs font-bold"
            >
              <Send className="size-3" />
              Ask {row.stalled_contact_name} again
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold text-white">
          <MapPin className="text-primary size-4" />
          Location Reveal Approvals
          {decisionCount > 0 && (
            <span className="ml-1 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-black text-black">
              {decisionCount}
            </span>
          )}
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => fetchRows(true)}
          disabled={refreshing}
          className="h-6 px-2 text-[10px] text-slate-500 hover:text-white"
        >
          <RefreshCw className={`size-3 ${refreshing ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
        {open.map(renderRow)}
        {approved.length > 0 && (
          <details className="group/approved">
            <summary className="cursor-pointer list-none py-1 text-[11px] font-semibold text-slate-400 hover:text-white">
              <span className="inline-flex items-center gap-1">
                <ChevronRight className="size-3 transition-transform group-open/approved:rotate-90" />
                Recently approved ({approved.length})
              </span>
            </summary>
            <div className="mt-2 space-y-2.5">{approved.map(renderRow)}</div>
          </details>
        )}
        {closed.length > 0 && (
          <details className="group/closed">
            <summary className="cursor-pointer list-none py-1 text-[11px] font-semibold text-slate-400 hover:text-white">
              <span className="inline-flex items-center gap-1">
                <ChevronRight className="size-3 transition-transform group-open/closed:rotate-90" />
                Closed ({closed.length})
              </span>
            </summary>
            <div className="mt-2 space-y-2.5">{closed.map(renderRow)}</div>
          </details>
        )}
      </div>
    </div>
  );
}
