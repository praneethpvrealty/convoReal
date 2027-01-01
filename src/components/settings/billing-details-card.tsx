'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  BILLING_DETAILS_KEY,
  BillingDetailsForm,
} from '@/components/settings/billing-details-form';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { LoadError } from '@/components/ui/load-error';
import {
  billingPlace,
  type BillingDetails,
} from '@/lib/invoices/billing-details';

async function fetchBillingDetails(): Promise<BillingDetails | null> {
  const res = await fetch('/api/billing/details');
  if (!res.ok) throw new Error('Could not load billing details');
  return (await res.json()).data ?? null;
}

export function BillingDetailsCard() {
  const [editing, setEditing] = useState(false);
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: BILLING_DETAILS_KEY,
    queryFn: fetchBillingDetails,
  });

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-base">Billing details</CardTitle>
            <CardDescription>
              Who your workspace pays as. Separate from the agency details
              printed on invoices you send your clients.
            </CardDescription>
          </div>
          {data && !editing && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditing(true)}
              aria-label="Edit billing details"
            >
              Edit
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="bg-muted h-16 animate-pulse rounded-lg" />
        ) : isError ? (
          <LoadError
            what="your billing details"
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : editing ? (
          <BillingDetailsForm
            details={data}
            submitLabel="Save billing details"
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        ) : data ? (
          <address className="text-sm break-words not-italic">
            <div className="font-medium">{data.billing_name}</div>
            {data.address_lines.map((line, index) => (
              <div key={index} className="text-muted-foreground">
                {line}
              </div>
            ))}
            <div className="text-muted-foreground">{billingPlace(data)}</div>
            {data.gstin && (
              <div className="text-muted-foreground">GSTIN {data.gstin}</div>
            )}
          </address>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted-foreground text-sm">
              Not added yet. We need them before your next purchase. Renewals
              are not affected.
            </p>
            <Button size="sm" onClick={() => setEditing(true)}>
              Add billing details
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
