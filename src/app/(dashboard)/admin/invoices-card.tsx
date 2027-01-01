'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadError } from '@/components/ui/load-error';
import { Textarea } from '@/components/ui/textarea';
import { refundAmount } from '@/lib/billing/analytics';
import type { InvoiceSeller } from '@/lib/billing/invoice-seller';
import {
  INVOICE_HOLDS,
  type PaymentWithoutInvoice,
} from '@/lib/invoices/billing-invoice';

interface InvoicesData {
  seller: InvoiceSeller | null;
  waiting: PaymentWithoutInvoice[];
}

const URL = '/api/admin/billing-invoices';
const KEY = ['admin-billing-invoices'];

async function call<T>(init?: RequestInit): Promise<T> {
  const res = await fetch(URL, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Something went wrong.');
  return body.data;
}

export function InvoicesCard() {
  const queryClient = useQueryClient();
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: KEY,
    queryFn: () => call<InvoicesData>(),
  });
  const issue = useMutation({
    mutationFn: () =>
      call<{ issued: number; failed: number }>({ method: 'POST' }),
    onSuccess: ({ issued, failed }) => {
      if (failed) {
        toast.error(`${issued} issued. ${failed} failed; try again.`);
      } else {
        toast.success(`${issued} issued.`);
      }
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const ready = data?.waiting.filter((payment) => !payment.hold).length ?? 0;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40">
      <div className="border-b border-slate-800 p-4">
        <h3 className="text-sm font-bold text-white">GST invoices</h3>
        <p className="mt-1 text-xs text-slate-500">
          Issued to the customer when credits or a flow are bought with GST.
          Plan payments and refunds are not covered: make those invoices and
          credit notes yourself.
        </p>
      </div>
      {isPending ? (
        <div className="m-4 h-24 animate-pulse rounded-lg bg-slate-800/60" />
      ) : isError ? (
        <div className="p-4">
          <LoadError
            what="the GST invoices"
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        </div>
      ) : (
        <>
          <SellerForm seller={data.seller} />
          <div className="space-y-3 border-t border-slate-800 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-sm font-semibold text-slate-200">
                Payments without an invoice
              </h4>
              {ready > 0 && (
                <Button
                  size="sm"
                  disabled={issue.isPending}
                  onClick={() => issue.mutate()}
                >
                  {issue.isPending ? 'Issuing...' : `Issue ${ready} now`}
                </Button>
              )}
            </div>
            {data.waiting.length === 0 ? (
              <p className="text-sm text-slate-500">None.</p>
            ) : (
              <ul className="divide-y divide-slate-800/60">
                {data.waiting.map((payment) => (
                  <li
                    key={`${payment.gateway}-${payment.payment_id}`}
                    className="flex flex-col justify-between gap-x-4 py-2 text-sm sm:flex-row"
                  >
                    <div className="min-w-0">
                      <p className="text-slate-200">{payment.account_name}</p>
                      <p className="text-xs break-words text-slate-500">
                        {format(new Date(payment.paid_at), 'd MMM yyyy')} ·{' '}
                        {payment.description} · {payment.payment_id}
                      </p>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-slate-200">
                        {refundAmount(payment.amount, payment.currency)}
                      </p>
                      <p className="text-xs text-amber-400">
                        {payment.hold
                          ? INVOICE_HOLDS[payment.hold]
                          : 'Ready to issue'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SellerForm({ seller }: { seller: InvoiceSeller | null }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    legal_name: seller?.legal_name ?? '',
    address: (seller?.address_lines ?? []).join('\n'),
    gstin: seller?.gstin ?? '',
    sac: seller?.sac ?? '',
    number_prefix: seller?.number_prefix ?? '',
    issuing: seller?.issuing ?? false,
  });
  const save = useMutation({
    mutationFn: () => {
      const { address, ...rest } = form;
      return call<InvoiceSeller>({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...rest, address_lines: address.split('\n') }),
      });
    },
    onSuccess: (saved) => {
      toast.success(
        saved.issuing ? 'Saved. Invoices are on.' : 'Saved. Invoices are off.'
      );
      return queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const field = (
    name: 'legal_name' | 'gstin' | 'sac' | 'number_prefix',
    label: string,
    hint: string
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`seller-${name}`}>{label}</Label>
      <Input
        id={`seller-${name}`}
        value={form[name]}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
      />
      <p className="text-xs text-slate-500">{hint}</p>
    </div>
  );

  return (
    <form
      className="grid gap-4 p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {field('legal_name', 'Seller name', 'As on your GST registration.')}
      {field('gstin', 'GSTIN', 'Its first two digits set your State.')}
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="seller-address">Address</Label>
        <Textarea
          id="seller-address"
          rows={3}
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
      </div>
      {field('sac', 'Service code (SAC)', 'Ask your accountant which to use.')}
      {field(
        'number_prefix',
        'Invoice numbers start with',
        'Up to 4 letters or digits you use on no other invoices. CR gives CR/26-27/00001.'
      )}
      <label className="flex items-center gap-2 text-sm text-slate-200 sm:col-span-2">
        <input
          type="checkbox"
          checked={form.issuing}
          onChange={(e) => setForm({ ...form, issuing: e.target.checked })}
        />
        Issue invoices
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? 'Saving...' : 'Save'}
        </Button>
      </div>
    </form>
  );
}
