'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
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
import { refundAmount, type PaymentRefundRow } from '@/lib/billing/analytics';
import { PLAN_CONFIG } from '@/lib/billing/plan-config';
import type { RefundKind, RefundStatus } from '@/lib/billing/types';

interface RefundsCardProps {
  refunds: PaymentRefundRow[];
}

const KIND_LABELS: Record<RefundKind, string> = {
  subscription: 'Plan',
  credit_topup: 'Credit top-up',
  marketplace: 'Add-on',
  unmatched: 'Unknown payment',
};

const STATUS_BADGES: Record<RefundStatus, [label: string, classes: string]> = {
  pending: ['In progress', 'bg-amber-500/10 text-amber-400'],
  processed: ['Refunded', 'bg-emerald-500/10 text-emerald-400'],
  failed: ['Failed', 'bg-red-500/10 text-red-400'],
};

function workspaceName(refund: PaymentRefundRow) {
  if (refund.kind === 'unmatched') return 'No workspace';
  return refund.account_name || 'Personal Account';
}

export function RefundsCard({ refunds }: RefundsCardProps) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<PaymentRefundRow | null>(null);

  const removal = useMutation({
    mutationFn: async (refund: PaymentRefundRow): Promise<number> => {
      const res = await fetch(
        `/api/admin/refunds/${refund.id}/remove-credits`,
        {
          method: 'POST',
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || 'The credits could not be taken back.');
      }
      return body.data.removed;
    },
    onSuccess: (removed, refund) =>
      toast.success(
        `${removed.toLocaleString()} credits taken back from ${workspaceName(refund)}`
      ),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => {
      setConfirming(null);
      return queryClient.invalidateQueries({
        queryKey: ['admin-billing-analytics'],
      });
    },
  });

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40">
      <div className="border-b border-slate-800 p-4">
        <h3 className="text-sm font-bold text-white">Refunds</h3>
        <p className="mt-1 text-xs text-slate-500">
          Refunds are made in Razorpay or Stripe and listed here. A refund does
          not end the plan. If the customer is leaving, cancel the subscription
          in Razorpay, then set the workspace to Starter in Organizations.
        </p>
      </div>
      {refunds.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          No refunds yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left text-xs text-slate-500 uppercase">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Credits</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((refund) => {
                const [statusLabel, statusClasses] =
                  STATUS_BADGES[refund.status];
                return (
                  <tr
                    key={refund.id}
                    className="border-b border-slate-800/60 last:border-0"
                  >
                    <td className="px-4 py-3 whitespace-nowrap text-slate-400">
                      {format(
                        new Date(refund.refunded_at),
                        'd MMM yyyy, HH:mm'
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-200">
                      {workspaceName(refund)}
                      {refund.kind === 'subscription' &&
                        refund.status === 'processed' &&
                        refund.plan !== 'starter' && (
                          <p className="text-xs text-amber-400">
                            Still on {PLAN_CONFIG[refund.plan].name}
                          </p>
                        )}
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {KIND_LABELS[refund.kind]}
                      <p className="text-xs text-slate-500">
                        {refund.razorpay_payment_id}
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-200">
                      {refundAmount(refund.amount, refund.currency)}
                      {refund.payment_amount !== null &&
                        refund.payment_amount !== refund.amount && (
                          <span className="text-slate-500">
                            {' '}
                            of{' '}
                            {refundAmount(
                              refund.payment_amount,
                              refund.currency
                            )}
                          </span>
                        )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusClasses}`}
                      >
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-400">
                      {refund.credits_removed > 0 && (
                        <p className="text-xs">
                          {refund.credits_removed.toLocaleString()} taken back
                        </p>
                      )}
                      {refund.unused_credits > 0 ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirming(refund)}
                        >
                          Take back {refund.unused_credits.toLocaleString()}{' '}
                          unused
                        </Button>
                      ) : (
                        refund.credits_removed === 0 && '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !removal.isPending) setConfirming(null);
        }}
      >
        <DialogContent className="border-slate-700 bg-slate-900 text-slate-100 sm:max-w-md">
          {confirming && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Take back {confirming.unused_credits.toLocaleString()} unused
                  credits?
                </DialogTitle>
                <DialogDescription>
                  They leave {workspaceName(confirming)}&apos;s wallet now and
                  show in its credit history. Credits already used are not
                  touched, and nor are credits it got any other way.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={removal.isPending}
                  onClick={() => setConfirming(null)}
                >
                  Keep them
                </Button>
                <Button
                  disabled={removal.isPending}
                  onClick={() => removal.mutate(confirming)}
                >
                  {removal.isPending ? 'Taking back...' : 'Take back credits'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
