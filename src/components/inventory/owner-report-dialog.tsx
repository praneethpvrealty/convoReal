'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, FileText, Loader2, MessageSquare, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { OwnerListingReport } from '@/lib/owners/listing-report';

interface OwnerReportDialogProps {
  propertyId: string;
  onClose: () => void;
}

export function OwnerReportDialog({
  propertyId,
  onClose,
}: OwnerReportDialogProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const {
    data: report,
    error,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['owner-report', propertyId],
    queryFn: async (): Promise<OwnerListingReport> => {
      const res = await fetch(`/api/properties/${propertyId}/owner-report`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not load the report');
      return body.data as OwnerListingReport;
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const message = draft ?? report?.message ?? '';
  const ownerName = report?.owner.name || 'the owner';

  function openWhatsApp() {
    const digits = (report?.owner.phone ?? '').replace(/\D/g, '');
    window.open(
      `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
      '_blank',
      'noopener,noreferrer'
    );
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      toast.success('Report copied');
    } catch {
      toast.error('Could not copy the report');
    }
  }

  async function sendFromOffice() {
    if (!report || sending) return;
    setSending(true);
    try {
      const res = await fetch('/api/owners/details-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: report.owner.contact_id,
          property_id: propertyId,
          message,
        }),
      });
      if (res.status === 409) {
        toast.info(
          `${ownerName} has not messaged the office number in the last 24 hours, so it cannot go from there. Use Send from my WhatsApp.`
        );
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not send');
      toast.success(`Report sent to ${ownerName}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send');
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl font-bold">
            <FileText className="text-primary size-5" />
            Report to owner
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            Buyer names and numbers are left out.
          </DialogDescription>
        </DialogHeader>

        {report ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Enquiries', value: report.enquiries },
                { label: 'Shortlisted', value: report.shortlisted },
                { label: 'Quotes', value: report.quotes.length },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-800 bg-slate-950/30 p-3 text-center"
                >
                  <div className="text-xl font-bold">{stat.value}</div>
                  <div className="text-xs text-slate-400">{stat.label}</div>
                </div>
              ))}
            </div>
            {report.quotes.length === 0 ? (
              <p className="text-xs text-slate-400">
                No quotes recorded. Use Quote on an enquired contact to add what
                they offered.
              </p>
            ) : null}
            <Textarea
              aria-label="Report message"
              value={message}
              onChange={(e) => setDraft(e.target.value)}
              className="min-h-[220px] resize-none border-slate-700 bg-slate-800 text-xs leading-relaxed text-slate-100"
            />
            <Button
              type="button"
              onClick={openWhatsApp}
              disabled={!message.trim()}
              className="w-full"
            >
              <MessageSquare className="size-4" />
              Send from my WhatsApp
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={copyMessage}
                className="border-slate-700"
              >
                <Copy className="size-4" />
                Copy
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={sendFromOffice}
                disabled={sending || !message.trim()}
                className="border-slate-700"
              >
                {sending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Send className="size-4" />
                )}
                Send from office
              </Button>
            </div>
          </div>
        ) : error && !isFetching ? (
          <div className="space-y-3 py-6 text-center">
            <p className="text-sm text-slate-300">{error.message}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void refetch()}
              className="border-slate-700"
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex justify-center py-10">
            <Loader2 className="text-primary size-6 animate-spin" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
