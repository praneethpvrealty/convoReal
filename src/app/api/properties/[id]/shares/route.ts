import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  SHARED_CONTACT_COLUMNS,
  toSharedContacts,
  type SharedContactRow,
} from '@/lib/inventory/shared-contacts';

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

    const { data, error } = await ctx.supabase
      .from('property_shares')
      .select(SHARED_CONTACT_COLUMNS)
      .eq('account_id', ctx.accountId)
      .eq('property_id', propertyId);
    if (error) {
      console.error('[GET /api/properties/[id]/shares]', error);
      return NextResponse.json(
        { error: 'Failed to load shares' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      data: toSharedContacts((data ?? []) as unknown as SharedContactRow[]),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
