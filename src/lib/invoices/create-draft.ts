import type { SupabaseClient } from '@supabase/supabase-js';

import type { BrokerageType } from '@/lib/pipelines/brokerage';
import {
  buildPrefill,
  type PrefillContact,
  type PrefilledInvoice,
  type PrefillInput,
} from './prefill';
import { getOrCreateInvoiceSettings, logInvoiceEvent } from './server';
import type { Invoice, InvoiceSettings } from './types';

export type InvoiceDraftTerms = Pick<
  PrefillInput,
  | 'side'
  | 'sharePercent'
  | 'invoiceDate'
  | 'basis'
  | 'subject'
  | 'discount'
  | 'gst'
>;

interface DraftContext {
  supabase: SupabaseClient;
  accountId: string;
  profileId: string;
}

/** The deal an invoice is worked out from. It has no id until it exists. */
export interface InvoiceDraftDeal {
  id: string | null;
  title: string | null;
  value: number | null;
  currency: string | null;
  brokerage_type: BrokerageType | null;
  brokerage_value: number | null;
  /** Who is billed, which on a seller's invoice is not the deal's buyer. */
  contact_id: string | null;
  property_id: string | null;
}

export interface PreparedInvoice {
  prefill: PrefilledInvoice;
  settings: InvoiceSettings;
  partyId: string | null;
}

export async function loadInvoiceDeal(
  ctx: DraftContext,
  dealId: string
): Promise<InvoiceDraftDeal | { error: string; status: number }> {
  const { data, error } = await ctx.supabase
    .from('deals')
    .select(
      'id, title, value, currency, brokerage_type, brokerage_value, contact_id, property_id'
    )
    .eq('id', dealId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) return { error: error.message, status: 400 };
  return (
    (data as InvoiceDraftDeal | null) ?? {
      error: 'Deal not found',
      status: 404,
    }
  );
}

export async function prepareInvoice(
  ctx: DraftContext,
  deal: InvoiceDraftDeal,
  terms: InvoiceDraftTerms
): Promise<PreparedInvoice> {
  const settings = await getOrCreateInvoiceSettings(
    ctx.supabase,
    ctx.accountId
  );

  const [property, contact, existingInvoices] = await Promise.all([
    deal.property_id
      ? ctx.supabase
          .from('properties')
          .select('title, unit_no, location, city, state, property_code')
          .eq('id', deal.property_id)
          .eq('account_id', ctx.accountId)
          .maybeSingle()
          .then(({ data }) => data)
      : Promise.resolve(null),
    deal.contact_id
      ? ctx.supabase
          .from('contacts')
          .select('salutation, name, second_name, email, phone')
          .eq('id', deal.contact_id)
          .eq('account_id', ctx.accountId)
          .maybeSingle()
          .then(({ data }) => data)
      : Promise.resolve(null),
    deal.id
      ? ctx.supabase
          .from('invoices')
          .select('side, share_percent, status')
          .eq('deal_id', deal.id)
          .eq('account_id', ctx.accountId)
          .then(({ data }) => data ?? [])
      : Promise.resolve([]),
  ]);

  // Joint buyers are one customer. `contact_parties` (migration 288)
  // already groups a husband and wife on one purchase, so the invoice
  // is addressed to the party rather than to whichever of them the
  // deal happens to point at.
  let partyId: string | null = null;
  let partyMembers: PrefillContact[] | null = null;
  if (deal.contact_id) {
    const { data: membership } = await ctx.supabase
      .from('contact_party_members')
      .select('party_id')
      .eq('contact_id', deal.contact_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (membership?.party_id) {
      partyId = membership.party_id;
      const { data: members } = await ctx.supabase
        .from('contact_party_members')
        .select('contact:contacts(salutation, name, second_name, email, phone)')
        .eq('party_id', membership.party_id)
        .eq('account_id', ctx.accountId);

      partyMembers =
        (members
          ?.map((row) => row.contact)
          .filter(Boolean) as unknown as PrefillContact[]) ?? null;
    }
  }

  // The customer's address is the one thing a CRM contact has never
  // held, so the last invoice raised to this same customer is the best
  // source for it.
  const { data: previousInvoice } = deal.contact_id
    ? await ctx.supabase
        .from('invoices')
        .select('bill_to, place_of_supply, place_of_supply_code')
        .eq('contact_id', deal.contact_id)
        .eq('account_id', ctx.accountId)
        .not('issued_at', 'is', null)
        .order('issued_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };

  const prefill = buildPrefill({
    deal: { ...deal, id: deal.id ?? '' },
    property,
    contact,
    partyMembers,
    settings,
    previousInvoice,
    existingInvoices,
    ...terms,
  });

  return { prefill, settings, partyId };
}

export async function insertInvoiceDraft(
  ctx: DraftContext,
  deal: InvoiceDraftDeal & { id: string },
  { prefill, settings, partyId }: PreparedInvoice,
  request: Request
): Promise<{ invoice: Invoice } | { error: string; status: number }> {
  const { data: invoice, error } = await ctx.supabase
    .from('invoices')
    .insert({
      ...prefill,
      account_id: ctx.accountId,
      deal_id: deal.id,
      property_id: deal.property_id ?? null,
      contact_id: deal.contact_id ?? null,
      party_id: partyId,
      status: 'draft',
      signature: signatureFrom(settings),
      created_by: ctx.profileId,
    })
    .select('*')
    .single();

  if (error) {
    return { error: error.message, status: 400 };
  }

  await logInvoiceEvent({
    accountId: ctx.accountId,
    invoiceId: invoice.id,
    event: 'created',
    actorId: ctx.profileId,
    request,
    metadata: { deal_id: deal.id, side: invoice.side },
  });

  return { invoice: invoice as Invoice };
}

/** The signature block as configured today, copied onto the draft so a
 *  later settings change does not restate who signed this one. */
function signatureFrom(settings: {
  signature_mode: string;
  signatory_name: string | null;
  signatory_designation: string | null;
  signature_place: string | null;
  signature_image_path: string | null;
}) {
  return {
    mode: settings.signature_mode,
    signatory_name: settings.signatory_name,
    signatory_designation: settings.signatory_designation,
    place: settings.signature_place,
    image_path: settings.signature_image_path,
  };
}
