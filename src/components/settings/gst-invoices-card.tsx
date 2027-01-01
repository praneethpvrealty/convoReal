'use client';

import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { LoadError } from '@/components/ui/load-error';
import type { BillingInvoiceSummary } from '@/lib/invoices/billing-invoice';
import { formatInvoiceDate } from '@/lib/invoices/financial-year';
import { formatInrPlain } from '@/lib/format/currency';

async function fetchGstInvoices(): Promise<BillingInvoiceSummary[]> {
  const res = await fetch('/api/billing/gst-invoices');
  if (!res.ok) throw new Error('Could not load invoices');
  return (await res.json()).data ?? [];
}

/** Hidden until the first invoice is issued. */
export function GstInvoicesCard() {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['billing-gst-invoices'],
    queryFn: fetchGstInvoices,
  });
  if (!isError && !data?.length) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">GST invoices</CardTitle>
        <CardDescription>For the credits and flows you bought.</CardDescription>
      </CardHeader>
      <CardContent>
        {isError ? (
          <LoadError
            what="your GST invoices"
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : (
          <ul className="divide-y">
            {data!.map((invoice) => (
              <li
                key={invoice.id}
                className="flex items-center justify-between gap-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-medium">{invoice.invoice_number}</div>
                  <div className="text-muted-foreground text-xs break-words">
                    {formatInvoiceDate(invoice.invoice_date)} ·{' '}
                    {invoice.description}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span>{formatInrPlain(invoice.total / 100, 2)}</span>
                  <a
                    href={`/api/billing/gst-invoices/${invoice.id}/pdf?download=1`}
                    aria-label={`Download invoice ${invoice.invoice_number}`}
                    className="text-primary p-1"
                  >
                    <Download className="h-4 w-4" />
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
