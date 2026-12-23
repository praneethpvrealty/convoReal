'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SearchablePropertySelect } from '@/components/ui/searchable-property-select';
import {
  approveLeadWithDetails,
  reportApproveFailure,
} from '@/lib/contacts/approve-lead';
import { approveListingPrompt } from '@/lib/contacts/approve-listing-prompt';
import { loadAllProperties } from '@/lib/contacts/detail-queries';
import { createClient } from '@/lib/supabase/client';
import type { Contact, Property } from '@/types';

const PropertyShareDialog = dynamic(
  () =>
    import('@/components/inventory/property-share-dialog').then(
      (m) => m.PropertyShareDialog
    ),
  { ssr: false }
);

interface TemplateFollowUp {
  contactId: string;
  property: Property;
}

export function useApproveLead(
  onApproved: (contactId: string) => Promise<unknown>
) {
  const supabase = createClient();
  const inFlight = useRef<Set<string>>(new Set());
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<Contact | null>(null);
  const [followUps, setFollowUps] = useState<TemplateFollowUp[]>([]);
  const followUp = followUps[0] ?? null;
  const prompt = asking ? approveListingPrompt(asking) : null;

  const propertiesQuery = useQuery({
    queryKey: ['contacts', 'all-properties'],
    queryFn: () => loadAllProperties(supabase),
    enabled: asking !== null,
  });

  async function approve(contact: Contact, propertyId?: string) {
    if (inFlight.current.has(contact.id)) return;
    setAsking(null);
    inFlight.current.add(contact.id);
    setApprovingIds(new Set(inFlight.current));
    try {
      let approved = true;
      try {
        await approveLeadWithDetails({
          contact,
          propertyId,
          onSendTemplate: (property) =>
            setFollowUps((queue) => [
              ...queue,
              { contactId: contact.id, property },
            ]),
        });
      } catch (err) {
        approved = await reportApproveFailure(supabase, contact, err);
      }
      if (approved) await onApproved(contact.id);
    } finally {
      inFlight.current.delete(contact.id);
      setApprovingIds(new Set(inFlight.current));
    }
  }

  function requestApprove(contact: Contact) {
    if (approveListingPrompt(contact)) setAsking(contact);
    else void approve(contact);
  }

  const element = (
    <>
      {asking && prompt && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) setAsking(null);
          }}
        >
          <DialogContent className="border-slate-700 bg-slate-900 text-slate-200 sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-white">{prompt.title}</DialogTitle>
              <DialogDescription className="text-slate-400">
                {prompt.message}
              </DialogDescription>
            </DialogHeader>
            <SearchablePropertySelect
              properties={propertiesQuery.data ?? []}
              value={null}
              onChange={(propertyId) => {
                if (propertyId) void approve(asking, propertyId);
              }}
              placeholder={prompt.pickLabel}
            />
            <DialogFooter className="border-slate-700 bg-slate-900">
              <Button
                variant="outline"
                onClick={() => setAsking(null)}
                className="border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </Button>
              <Button
                onClick={() => void approve(asking)}
                className="bg-amber-500 font-semibold text-slate-950 hover:bg-amber-600"
              >
                {prompt.skipLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {followUp && (
        <PropertyShareDialog
          key={`${followUp.contactId}:${followUp.property.id}`}
          open
          onOpenChange={(next) => {
            if (!next) setFollowUps((queue) => queue.slice(1));
          }}
          property={followUp.property}
          preSelectedContactId={followUp.contactId}
        />
      )}
    </>
  );

  return { approvingIds, requestApprove, element };
}
