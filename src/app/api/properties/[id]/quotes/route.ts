import { NextResponse } from 'next/server';
import {
  requireRole,
  requireWriteRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { loadBuyerQuotes, quoteLabel } from '@/lib/owners/listing-report';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AMOUNT = 1_000_000_000_000;

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id: propertyId } = await params;
    if (!UUID_RE.test(propertyId)) return refuse('Invalid property id', 400);
    const { data: property, error } = await ctx.supabase
      .from('properties')
      .select('listing_type')
      .eq('id', propertyId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!property) return refuse('Property not found', 404);
    return NextResponse.json({
      data: await loadBuyerQuotes(
        ctx.supabase,
        ctx.accountId,
        propertyId,
        property.listing_type
      ),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('agent');
    const { id: propertyId } = await params;
    if (!UUID_RE.test(propertyId)) return refuse('Invalid property id', 400);

    const body = (await request.json().catch(() => null)) as {
      contact_id?: unknown;
      amount?: unknown;
    } | null;
    const contactId = body?.contact_id;
    const amount = body?.amount;
    if (typeof contactId !== 'string' || !UUID_RE.test(contactId)) {
      return refuse('Invalid contact id', 400);
    }
    if (
      amount !== null &&
      (typeof amount !== 'number' ||
        !Number.isFinite(amount) ||
        amount < 1 ||
        amount > MAX_AMOUNT)
    ) {
      return refuse('Enter a valid amount', 400);
    }

    const [
      { data: property, error: propertyError },
      { data: contact, error: contactError },
    ] = await Promise.all([
      ctx.supabase
        .from('properties')
        .select('id, listing_type')
        .eq('id', propertyId)
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
      ctx.supabase
        .from('contacts')
        .select('id')
        .eq('id', contactId)
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
    ]);
    if (propertyError) throw new Error(propertyError.message);
    if (contactError) throw new Error(contactError.message);
    if (!property) return refuse('Property not found', 404);
    if (!contact) return refuse('Contact not found', 404);

    if (amount === null) {
      const { data: removed, error } = await ctx.supabase
        .from('property_buyer_quotes')
        .delete()
        .eq('account_id', ctx.accountId)
        .eq('property_id', propertyId)
        .eq('contact_id', contactId)
        .select('id');
      if (error) throw new Error(error.message);
      if (!removed?.length) return refuse('No quote to remove', 404);
      return NextResponse.json({ data: null });
    }

    const rupees = Math.round(amount);
    const { error } = await ctx.supabase.from('property_buyer_quotes').upsert(
      {
        account_id: ctx.accountId,
        property_id: propertyId,
        contact_id: contactId,
        amount: rupees,
        created_by: ctx.userId,
      },
      { onConflict: 'account_id,property_id,contact_id' }
    );
    if (error) throw new Error(error.message);
    return NextResponse.json({
      data: {
        contact_id: contactId,
        amount: rupees,
        label: quoteLabel(rupees, property.listing_type),
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
