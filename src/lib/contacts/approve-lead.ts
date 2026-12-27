import type { SupabaseClient } from '@supabase/supabase-js';
import { toast } from 'sonner';
import type { Property } from '@/types';

interface LeadRef {
  id: string;
  name?: string | null;
  phone?: string | null;
}

interface ApproveLeadInput {
  contact: LeadRef;
  propertyId?: string;
  inquiredProperty?: Property | null;
  onSendTemplate: (property: Property) => void;
}

// Approve-and-send goes through the route the mobile app uses, so a
// listing that has left the market gets the same regret on both
// surfaces instead of its details.
export async function approveLeadWithDetails({
  contact,
  propertyId,
  inquiredProperty,
  onSendTemplate,
}: ApproveLeadInput): Promise<void> {
  const res = await fetch(`/api/contacts/${contact.id}/approve`, {
    method: 'POST',
    ...(propertyId
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ property_id: propertyId }),
        }
      : {}),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'Failed to approve contact');
  }
  const data = (payload?.data ?? {}) as {
    already_approved?: boolean;
    sent?: boolean;
    channel?: 'freeform' | 'template';
    send_error?: string;
    details_message?: string;
    property?: Property;
    unavailable?: {
      label: string;
      notice: 'freeform' | 'template' | 'already_told' | 'none' | 'failed';
    };
  };
  if (data.already_approved) {
    toast.info(
      `${contact.name || 'This lead'} is already approved, so nothing was sent again. Check the chat to see whether the property details went out.`
    );
    return;
  }
  const listed = data.property ?? inquiredProperty;
  if (!listed) {
    toast.success('Contact approved and added to the Engine!');
    return;
  }
  const unavailable = data.unavailable;
  if (unavailable) {
    const listing = `"${listed.title}" is ${unavailable.label.toLowerCase()}`;
    if (unavailable.notice === 'already_told') {
      toast.success(
        `Contact approved. ${listing} and they were already told, so nothing was sent again.`
      );
    } else if (data.sent) {
      toast.success(
        `Contact approved. ${listing} — they were told it is not available and pointed to your showcase.`
      );
    } else if (unavailable.notice === 'none') {
      // The same hand-off mobile offers: the regret with the showcase
      // link, ready to send from the agent's own WhatsApp, since the
      // business number has no approved notice to carry it.
      const digits = (contact.phone ?? '').replace(/\D/g, '');
      const regret = data.details_message;
      toast.warning(
        `Contact approved, but ${listing} and the chat is past the 24-hour window with no approved status notice template — send them the note from your own WhatsApp, or tell them from the inbox.`,
        digits && regret
          ? {
              duration: 15000,
              action: {
                label: 'Send on WhatsApp',
                onClick: () =>
                  window.open(
                    `https://wa.me/${digits}?text=${encodeURIComponent(regret)}`,
                    '_blank',
                    'noopener,noreferrer'
                  ),
              },
            }
          : undefined
      );
    } else {
      toast.warning(
        `Contact approved, but telling them ${listing} failed (check WhatsApp configuration).`
      );
    }
    return;
  }
  if (data.sent) {
    toast.success(
      data.channel === 'template'
        ? 'Approved — chat is past the 24-hour window, details sent as the approved property template.'
        : 'Approved & property details sent via WhatsApp!'
    );
  } else if (data.send_error) {
    toast.warning(
      'Contact approved, but failed to send WhatsApp details (check WhatsApp configuration).'
    );
  } else {
    toast.warning(
      'Contact approved, but WhatsApp free-text failed (session >24 hrs). Redirecting to templates...'
    );
    onSendTemplate(listed);
  }
}

export async function reportApproveFailure(
  db: SupabaseClient,
  contact: LeadRef,
  err: unknown
): Promise<boolean> {
  console.error('Failed to approve contact:', err);
  const { data: current } = await db
    .from('contacts')
    .select('status')
    .eq('id', contact.id)
    .maybeSingle();
  if (current && current.status !== 'pending_review') {
    toast.info(
      `${contact.name || 'This lead'} is approved. Check the chat to see whether the property details went out before sending them again.`
    );
    return true;
  }
  toast.error('Failed to approve contact');
  return false;
}
