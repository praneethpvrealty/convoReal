import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  DO_NOT_CONTACT_BLOCKED_MESSAGE,
  isDoNotContact,
} from '@/lib/contacts/do-not-contact';
import { loadOwnerListingReport } from '@/lib/owners/listing-report';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('agent');
    const { id: propertyId } = await params;
    if (!UUID_RE.test(propertyId)) return refuse('Invalid property id', 400);

    const { data: property, error: propertyError } = await ctx.supabase
      .from('properties')
      .select(
        'id, title, property_code, listing_type, listing_source, owner_contact_id'
      )
      .eq('id', propertyId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (propertyError) throw new Error(propertyError.message);
    if (!property) return refuse('Property not found', 404);
    if (property.listing_source === 'agent') {
      return refuse(
        'This listing came from another agent, so there is no owner to report to.',
        409
      );
    }
    if (!property.owner_contact_id) {
      return refuse('Add the owner to this property first.', 409);
    }

    const [{ data: owner, error: ownerError }, { data: profile }] =
      await Promise.all([
        ctx.supabase
          .from('contacts')
          .select('id, name, phone, do_not_contact')
          .eq('id', property.owner_contact_id)
          .eq('account_id', ctx.accountId)
          .maybeSingle(),
        ctx.supabase
          .from('profiles')
          .select('full_name')
          .eq('user_id', ctx.userId)
          .eq('account_id', ctx.accountId)
          .maybeSingle(),
      ]);
    if (ownerError) throw new Error(ownerError.message);
    if (!owner?.phone) {
      return refuse('The owner has no phone number to message.', 409);
    }
    if (isDoNotContact(owner)) {
      return refuse(DO_NOT_CONTACT_BLOCKED_MESSAGE, 409);
    }

    const report = await loadOwnerListingReport(ctx.supabase, {
      accountId: ctx.accountId,
      property,
      owner,
      agentName: profile?.full_name ?? null,
      agencyName: ctx.account.name,
    });
    return NextResponse.json({ data: report });
  } catch (err) {
    return toErrorResponse(err);
  }
}
