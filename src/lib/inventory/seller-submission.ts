import { sellerContactUpdate } from '@/lib/ai/seller-intake';
import { createNotification } from '@/lib/notifications/create';
import { supabaseAdmin } from '@/lib/supabase/admin';

interface SubmittedProperty {
  id: string;
  property_code?: string | null;
  title: string;
  price?: number | string | null;
  location?: string | null;
  listing_type?: string | null;
  rent_per_month?: number | string | null;
}

interface SellerSubmission {
  accountId: string;
  contactId: string;
  sellerName: string | null;
  property: SubmittedProperty;
}

function priceLine(property: SubmittedProperty): string {
  if (property.listing_type === 'JV/JD') return 'Joint development';
  const rent = property.listing_type === 'Rent';
  const amount = Number(
    rent ? property.rent_per_month || property.price : property.price
  );
  if (!(amount > 0)) return 'Price not given';
  return `₹${amount.toLocaleString('en-IN')}${rent ? '/month' : ''}`;
}

export async function recordSellerSubmission({
  accountId,
  contactId,
  sellerName,
  property,
}: SellerSubmission): Promise<void> {
  try {
    const db = supabaseAdmin();
    const [{ data: contact }, { data: account }] = await Promise.all([
      db
        .from('contacts')
        .select('name, phone, classification, assigned_agent_id')
        .eq('id', contactId)
        .eq('account_id', accountId)
        .maybeSingle(),
      db
        .from('accounts')
        .select('owner_user_id')
        .eq('id', accountId)
        .maybeSingle(),
    ]);

    const update = contact ? sellerContactUpdate(contact, sellerName) : null;
    if (update) {
      const { error } = await db
        .from('contacts')
        .update({ ...update, updated_at: new Date().toISOString() })
        .eq('id', contactId)
        .eq('account_id', accountId);
      if (error) {
        console.error('[seller-submission] contact update failed:', error);
      }
    }

    const userId = contact?.assigned_agent_id || account?.owner_user_id;
    if (!userId) return;

    const name = update?.name || contact?.name || sellerName || 'A seller';
    const code = property.property_code ? ` (${property.property_code})` : '';
    await createNotification({
      accountId,
      userId,
      type: 'listing_submitted',
      eventKey: 'seller_listing_submitted',
      title: `${name} submitted a property`,
      body: [
        `${property.title}${code}`,
        [priceLine(property), property.location].filter(Boolean).join(' · '),
        contact?.phone ? `Contact: ${contact.phone}` : null,
        'Waiting for your approval in Inventory → Pending Review.',
      ]
        .filter((line): line is string => Boolean(line))
        .join('\n'),
      entityType: 'property',
      entityId: property.id,
      link: `/inventory?propertyId=${property.property_code || property.id}`,
      quietAudience: 'agent',
    });
  } catch (err) {
    console.error('[seller-submission] follow-up failed:', err);
  }
}
