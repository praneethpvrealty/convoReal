import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { getMatchingContacts } from '@/lib/matching';
import { attachInquiredListingTypes } from '@/lib/contacts/inquired-intent';
import { fetchInquiredProperties } from '@/lib/contacts/inquired-properties';
import {
  loadListingMatchFeedback,
  loadTypeSuggestions,
} from '@/lib/inventory/match-feedback-store';
import { partitionMatchesByFeedback } from '@/lib/match-feedback';
import { MATCH_CONTACT_COLUMNS } from '@/lib/inventory/same-reason-marks';
import { MATCH_POOL_CLASSIFICATIONS } from '@/lib/inventory/match-pool';
import { parseMatchCriteria } from '@/lib/match-criteria';
import { lastSharedAt } from '@/lib/inventory/recent-share';
import type { Contact, Property } from '@/types';

const HIDDEN_LOOKUP_CAP = 100;

// GET /api/properties/[id]/matches?criteria=area,budget
// Scored contact matches for one listing, ranked best-first. The engine
// runs server-side so native clients share the web's ranking instead of
// carrying their own copy of it. `criteria` narrows the ranking to the
// named criteria; absent, unknown or complete, it is the full ranking.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id: propertyId } = await params;
    const criteria = parseMatchCriteria(
      new URL(request.url).searchParams.get('criteria')
    );

    const { data: property, error: propertyError } = await ctx.supabase
      .from('properties')
      .select('*')
      .eq('id', propertyId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (propertyError) {
      console.error('[GET /api/properties/[id]/matches]', propertyError);
      return NextResponse.json(
        { error: 'Failed to load property' },
        { status: 500 }
      );
    }
    if (!property) {
      return NextResponse.json(
        { error: 'Property not found' },
        { status: 404 }
      );
    }

    const { data: contacts, error: contactsError } = await ctx.supabase
      .from('contacts')
      .select(MATCH_CONTACT_COLUMNS)
      .eq('account_id', ctx.accountId)
      .eq('is_merged', false)
      .in('classification', MATCH_POOL_CLASSIFICATIONS);

    if (contactsError) {
      console.error('[GET /api/properties/[id]/matches]', contactsError);
      return NextResponse.json(
        { error: 'Failed to load contacts' },
        { status: 500 }
      );
    }

    // Who this listing already went out to, so a client can mark those
    // rows instead of showing them as untouched. A read failure only
    // costs the marker, never the list.
    const { data: shares, error: sharesError } = await ctx.supabase
      .from('property_shares')
      .select('contact_id, created_at, last_shared_at')
      .eq('account_id', ctx.accountId)
      .eq('property_id', propertyId);
    if (sharesError) {
      console.error('[GET /api/properties/[id]/matches]', sharesError);
    }
    const sharedAtByContact = new Map<string, string>();
    for (const row of shares ?? []) {
      const at = lastSharedAt(row);
      const earlier = sharedAtByContact.get(row.contact_id as string);
      if (at && (!earlier || at > earlier)) {
        sharedAtByContact.set(row.contact_id as string, at);
      }
    }

    const ranked = getMatchingContacts(
      property as Property,
      await attachInquiredListingTypes(
        ctx.supabase,
        ctx.accountId,
        (contacts ?? []) as unknown as Contact[]
      ),
      undefined,
      criteria
    );

    // A contact ruled out for this listing — by the buyer on WhatsApp or
    // an agent's "Not a fit" — leaves the list and waits under hidden.
    const feedback = await loadListingMatchFeedback(
      ctx.supabase,
      ctx.accountId,
      propertyId
    );
    // A rejected contact may sit outside the match pool above (an
    // audience member picked on mobile) or no longer rank at all once
    // their type was corrected; either way they stay restorable.
    const pool = (contacts ?? []) as unknown as Contact[];
    const pooled = new Set(pool.map((c) => c.id));
    const missingIds = feedback.marks
      .map((m) => m.contactId)
      .filter((id) => !pooled.has(id))
      .slice(0, HIDDEN_LOOKUP_CAP);
    const { data: missing, error: missingError } = missingIds.length
      ? await ctx.supabase
          .from('contacts')
          .select('id, name, phone, classification, name_tag')
          .eq('account_id', ctx.accountId)
          .in('id', missingIds)
      : { data: [], error: null };
    if (missingError) {
      console.error('[GET /api/properties/[id]/matches]', missingError);
    }
    const { visible: results, hidden } = partitionMatchesByFeedback(
      ranked,
      feedback.marks,
      [...pool, ...((missing ?? []) as unknown as Contact[])]
    );
    const suggestions = await loadTypeSuggestions(
      ctx.supabase,
      ctx.accountId,
      results
        .filter(({ details }) => details.type === 'unknown')
        .map(({ contact }) => contact.id)
    );
    const suggestedTypeFor = (contact: Contact, type: string) =>
      type === 'unknown' ? (suggestions[contact.id] ?? null) : null;

    // What each matched contact has already asked about, so a row can
    // say whether this share continues a conversation or opens one.
    const inquiriesByContact = await fetchInquiredProperties(
      ctx.supabase,
      ctx.accountId,
      results.map(({ contact }) => contact.id),
      3,
      propertyId
    );

    return NextResponse.json({
      data: results.map(({ contact, score, details, matchedFields }) => {
        // The notes only exist to feed the text heuristics; a client
        // rendering a match row has no use for free-form history.
        const row = { ...contact } as Contact & { contact_notes?: unknown };
        delete row.contact_notes;
        return {
          contact: row,
          score,
          details,
          matchedFields,
          sharedAt: sharedAtByContact.get(contact.id) ?? null,
          inquiries: inquiriesByContact.get(contact.id) ?? [],
          suggestedType: suggestedTypeFor(contact, details.type),
        };
      }),
      hidden: hidden.map(({ contact, feedback: mark }) => ({
        contact: {
          id: contact.id,
          name: contact.name,
          phone: contact.phone,
          classification: contact.classification,
          name_tag: contact.name_tag,
        },
        feedback: mark,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
