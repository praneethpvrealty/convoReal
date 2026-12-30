'use client';

import { useParams, useSearchParams } from 'next/navigation';

import { DealWorkspace } from '@/components/deals/deal-workspace';

export default function DealWorkspacePage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const tab = search?.get('tab') ?? null;
  const invoiceId = search?.get('invoice') ?? null;
  const dealId = typeof params?.id === 'string' ? params.id : '';

  if (!dealId) return null;

  return (
    <DealWorkspace
      key={`${dealId}:${tab}:${invoiceId}`}
      dealId={dealId}
      openTab={tab}
      openInvoiceId={invoiceId}
    />
  );
}
