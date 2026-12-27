import type { SupabaseClient } from '@supabase/supabase-js';
import { formatInrCompact, formatInrPlain } from '@/lib/format/currency';
import {
  enquiredAudienceContacts,
  fetchListingAudience,
} from '@/lib/inventory/listing-audience';

export interface OwnerListingReport {
  owner: { contact_id: string; name: string | null; phone: string };
  enquiries: number;
  shortlisted: number;
  quotes: string[];
  message: string;
}

export interface BuyerQuote {
  contact_id: string;
  amount: number;
  label: string;
}

export const MAX_QUOTES_LISTED = 10;

const LIVE_BID_STATUSES = ['pending', 'countered', 'accepted'];

export function quoteLabel(
  amount: number,
  listingType?: string | null
): string {
  const unit =
    amount >= 10_000_000 ? 10_000_000 : amount >= 100_000 ? 100_000 : 1;
  const exactInTwoDecimals = amount % (unit / 100) === 0;
  const text =
    unit > 1 && exactInTwoDecimals
      ? formatInrCompact(amount)
      : formatInrPlain(amount);
  return listingType === 'Rent' ? `${text}/month` : text;
}

export function buildOwnerListingReportMessage(input: {
  ownerName: string | null;
  propertyCode: string | null;
  propertyTitle: string | null;
  enquiries: number;
  shortlisted: number;
  quotes: string[];
  agentName: string | null;
  agencyName: string | null;
}): string {
  const property =
    [input.propertyCode, input.propertyTitle]
      .map((part) => part?.replace(/[*_~`]/g, '').trim())
      .filter(Boolean)
      .join(' — ') || 'your property';
  const listed = input.quotes.slice(0, MAX_QUOTES_LISTED);
  const more = input.quotes.length - listed.length;
  const quoteLines =
    input.quotes.length > 0
      ? [
          `• Quotes received: ${input.quotes.length}`,
          ...listed.map((quote) => `   – ${quote}`),
          ...(more > 0 ? [`   – and ${more} more`] : []),
        ]
      : [];
  const signOff = [input.agentName?.trim(), input.agencyName?.trim()]
    .filter(Boolean)
    .join('\n');

  return [
    `Hello ${input.ownerName?.trim() || 'there'},`,
    `Here is the latest report on your property *${property}*:`,
    [
      `• Enquiries: ${input.enquiries}`,
      `• Shortlisted by: ${input.shortlisted}`,
      ...quoteLines,
    ].join('\n'),
    'Reply here if you would like to discuss any of this.',
    signOff,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function loadBuyerQuotes(
  db: SupabaseClient,
  accountId: string,
  propertyId: string,
  listingType?: string | null
): Promise<BuyerQuote[]> {
  const { data, error } = await db
    .from('property_buyer_quotes')
    .select('contact_id, amount')
    .eq('account_id', accountId)
    .eq('property_id', propertyId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    contact_id: row.contact_id as string,
    amount: Number(row.amount),
    label: quoteLabel(Number(row.amount), listingType),
  }));
}

export async function loadOwnerListingReport(
  db: SupabaseClient,
  args: {
    accountId: string;
    property: {
      id: string;
      title: string | null;
      property_code: string | null;
      listing_type: string | null;
    };
    owner: { id: string; name: string | null; phone: string };
    agentName: string | null;
    agencyName: string | null;
  }
): Promise<OwnerListingReport> {
  const { accountId, property, owner } = args;
  const [audience, shortlist, recorded, bids] = await Promise.all([
    fetchListingAudience(db, accountId, property.id),
    db.rpc('property_shortlist_count', {
      p_account_id: accountId,
      p_property_id: property.id,
    }),
    loadBuyerQuotes(db, accountId, property.id),
    db
      .from('property_bids')
      .select('amount, bidder_account_id, bidder_contact_id')
      .eq('owner_account_id', accountId)
      .eq('property_id', property.id)
      .in('status', LIVE_BID_STATUSES),
  ]);
  if (shortlist.error) throw new Error(shortlist.error.message);
  if (bids.error) throw new Error(bids.error.message);

  const bidContacts = new Set(
    (bids.data ?? [])
      .filter((bid) => bid.bidder_account_id === accountId)
      .map((bid) => bid.bidder_contact_id as string | null)
  );
  const amounts = [
    ...(bids.data ?? []).map((bid) => Number(bid.amount)),
    ...recorded
      .filter(
        (quote) =>
          quote.contact_id !== owner.id && !bidContacts.has(quote.contact_id)
      )
      .map((quote) => quote.amount),
  ].sort((a, b) => b - a);

  const enquiries = enquiredAudienceContacts(audience).filter(
    (contact) => contact.contactId !== owner.id
  ).length;
  const shortlisted = Number(shortlist.data ?? 0);
  const quotes = amounts.map((amount) =>
    quoteLabel(amount, property.listing_type)
  );

  return {
    owner: { contact_id: owner.id, name: owner.name, phone: owner.phone },
    enquiries,
    shortlisted,
    quotes,
    message: buildOwnerListingReportMessage({
      ownerName: owner.name,
      propertyCode: property.property_code,
      propertyTitle: property.title,
      enquiries,
      shortlisted,
      quotes,
      agentName: args.agentName,
      agencyName: args.agencyName,
    }),
  };
}
