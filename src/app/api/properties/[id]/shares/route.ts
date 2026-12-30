import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { loadSharedContacts } from '@/lib/inventory/shared-contacts-query';

// GET /api/properties/[id]/shares
// Every contact this listing was recorded as shared with, newest first,
// whether or not they rank as a match for it.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id: propertyId } = await params;

    const { data: property, error: propertyError } = await ctx.supabase
      .from('properties')
      .select('id')
      .eq('id', propertyId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (propertyError) {
      console.error('[GET /api/properties/[id]/shares]', propertyError);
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

    return NextResponse.json(
      {
        data: await loadSharedContacts(ctx.supabase, ctx.accountId, propertyId),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
