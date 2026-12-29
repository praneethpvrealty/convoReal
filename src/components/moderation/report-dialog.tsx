'use client';

import { useState } from 'react';
import { Flag, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  REPORT_SHARED_NOTICE,
  reportSentMessage,
  type ReportReason,
} from '@/lib/moderation/report-reasons';

interface ReportDialogProps {
  title: string;
  endpoint: string;
  target?: Record<string, string>;
  askEmail?: boolean;
  onClose: () => void;
}

export function ReportDialog({
  title,
  endpoint,
  target,
  askEmail = false,
  onClose,
}: ReportDialogProps) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!reason || sending) return;
    setSending(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...target,
          reason,
          details,
          ...(askEmail ? { email } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { reference: string };
        error?: string;
      } | null;
      if (!res.ok || !body?.data) {
        throw new Error(body?.error || 'Could not send the report');
      }
      toast.success(reportSentMessage(body.data.reference));
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not send the report'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{REPORT_SHARED_NOTICE}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs font-bold">
              What is wrong with it?
            </legend>
            {REPORT_REASONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 text-sm"
              >
                <input
                  type="radio"
                  name="report-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                  className="accent-primary size-4"
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-details" className="text-xs font-bold">
              Details (optional)
            </Label>
            <Textarea
              id="report-details"
              rows={3}
              maxLength={REPORT_DETAILS_MAX}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </div>
          {askEmail && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-email" className="text-xs font-bold">
                Your email (optional, so we can reply)
              </Label>
              <Input
                id="report-email"
                type="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={() => void send()} disabled={!reason || sending}>
            {sending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Flag className="size-4" />
            )}
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
