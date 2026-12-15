import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  buildInquiryDetailsMessage,
  propertyShowcaseUrl,
  showcaseBaseUrl,
} from '@/lib/share-message-builder';
import { fallbackSiteUrl } from '@/lib/showcase/site-url';
import { sendPropertyToContact } from '@/lib/whatsapp/share-property-send';
import { tellApprovedLeadListingUnavailable } from '@/lib/contacts/approve-unavailable-listing';
import type { Property } from '@/types';

// POST /api/contacts/[id]/approve
//
// Approve a pending_review lead and send the details of the property
// they inquired about, in one call.
//
// This used to be six sequential round trips from the client — flip the
// contact, load the property, load showcase settings, find or create the
// conversation, clear the handoff flag, then POST the send. Each leg
// paid mobile latency, so the agent watched a spinner for ten seconds
// on a flow that is a few hundred milliseconds of actual work. Doing it
// here costs the client one request and lets the legs that don't depend
// on each other run in parallel.

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: contactId } = await params;
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as {
      property_id?: unknown;
    } | null;
    const chosenPropertyId =
      typeof body?.property_id === 'string' && body.property_id.trim()
        ? body.property_id.trim()
        : null;
    if (chosenPropertyId && !UUID_PATTERN.test(chosenPropertyId)) {
      return NextResponse.json(
        { error: 'Property not found' },
        { status: 404 }
      );
    }

    const limit = await checkRateLimit(
      `contact:approve:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { data: contact, error: contactErr } = await ctx.supabase
      .from('contacts')
      .select('id, name, status, last_inquired_property_id')
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (contactErr) throw contactErr;
    if (!contact)
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    if (contact.status !== 'pending_review') {
      return NextResponse.json({
        data: { approved: true, sent: false, already_approved: true },
      });
    }

    // The listing the agent named when asked which one a lead with no
    // linked listing enquired about. A lead that already has one keeps
    // it: a pick from a stale prompt never replaces it. It is checked
    // before anything is written, so a bad pick never approves the lead
    // with nothing sent.
    const pickedPropertyId = contact.last_inquired_property_id
      ? null
      : chosenPropertyId;
    if (pickedPropertyId) {
      const { data: chosen, error: chosenErr } = await ctx.supabase
        .from('properties')
        .select('id')
        .eq('id', pickedPropertyId)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (chosenErr) throw chosenErr;
      if (!chosen)
        return NextResponse.json(
          { error: 'Property not found' },
          { status: 404 }
        );
    }

    const { data: approved, error: updateErr } = await ctx.supabase
      .from('contacts')
      .update({
        status: 'active',
        updated_at: new Date().toISOString(),
        ...(pickedPropertyId
          ? { last_inquired_property_id: pickedPropertyId }
          : {}),
      })
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .eq('status', 'pending_review')
      .select('id');
    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
    if (!approved?.length) {
      const { data: current, error: currentErr } = await ctx.supabase
        .from('contacts')
        .select('status')
        .eq('id', contactId)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (currentErr) throw currentErr;
      if (current && current.status !== 'pending_review') {
        return NextResponse.json({
          data: { approved: true, sent: false, already_approved: true },
        });
      }
      return NextResponse.json(
        { error: 'You do not have permission to approve this contact.' },
        { status: 403 }
      );
    }

    const propertyId =
      pickedPropertyId ?? (contact.last_inquired_property_id as string | null);
    if (!propertyId) {
      // Approved, but there is nothing to send — the lead never named a
      // property. Still a success; the client just skips the send copy.
      return NextResponse.json({ data: { approved: true, sent: false } });
    }

    // Independent of each other, so they overlap rather than queue.
    const [{ data: property, error: propertyErr }, { data: settings }] =
      await Promise.all([
        ctx.supabase
          .from('properties')
          .select('*')
          .eq('id', propertyId)
          .eq('account_id', ctx.accountId)
          .maybeSingle(),
        ctx.supabase
          .from('showcase_settings')
          .select('subdomain, currency')
          .eq('account_id', ctx.accountId)
          .maybeSingle(),
      ]);
    if (propertyErr) throw propertyErr;
    if (!property) {
      // The inquiry points at a listing that no longer exists — the
      // approval itself stands.
      return NextResponse.json({ data: { approved: true, sent: false } });
    }
    const typedProperty = property as Property;

    // The lead is being handled now — clear the chatbot's "Talk to an
    // Agent" handoff so the thread stops reading as pending. Fire and
    // forget: it is bookkeeping, and failing it must not fail an
    // approval whose message already went out.
    const reopenHandoff = async (conversationId: string | null) => {
      if (!conversationId) return;
      await supabaseAdmin()
        .from('conversations')
        .update({ status: 'open', updated_at: new Date().toISOString() })
        .eq('id', conversationId)
        .eq('account_id', ctx.accountId)
        .eq('status', 'pending');
    };

    // A listing that has left the market gets the regret, never its
    // details: the lead hears it is not available and is pointed to
    // the showcase instead of being sent the photos of a sold plot.
    const unavailable = await tellApprovedLeadListingUnavailable({
      db: supabaseAdmin(),
      accountId: ctx.accountId,
      userId: ctx.userId,
      contactId,
      contactName: (contact.name as string | null) ?? null,
      property: typedProperty,
    });
    if (unavailable) {
      await reopenHandoff(unavailable.conversationId);
      const sent =
        unavailable.notice === 'freeform' || unavailable.notice === 'template';
      return NextResponse.json({
        data: {
          approved: true,
          sent,
          ...(sent ? { channel: unavailable.notice } : {}),
          property: typedProperty,
          details_message: unavailable.message,
          conversation_id: unavailable.conversationId,
          unavailable: {
            status: unavailable.status,
            label: unavailable.label,
            notice: unavailable.notice,
          },
          ...(unavailable.notice === 'failed'
            ? { send_error: 'The listing status notice could not be sent' }
            : {}),
        },
      });
    }

    const base = showcaseBaseUrl(
      fallbackSiteUrl(),
      (settings?.subdomain as string | null) ?? null,
      ctx.accountId
    );
    const detailsMessage = buildInquiryDetailsMessage({
      property: typedProperty,
      url: propertyShowcaseUrl(base, typedProperty),
      currency: (settings?.currency as string | undefined) ?? undefined,
    });

    const outcome = await sendPropertyToContact({
      accountId: ctx.accountId,
      userId: ctx.userId,
      contactId,
      contactName: (contact.name as string | null) ?? null,
      property: typedProperty,
      message: detailsMessage,
    });

    await reopenHandoff(outcome.conversationId);

    return NextResponse.json({
      data: {
        approved: true,
        sent: outcome.sent,
        ...(outcome.channel ? { channel: outcome.channel } : {}),
        property: typedProperty,
        details_message: detailsMessage,
        conversation_id: outcome.conversationId,
        ...(outcome.sent
          ? {}
          : { template_status: outcome.templateStatus ?? 'NONE' }),
        // A hard send failure is reported alongside the approval rather
        // than as a 5xx: the contact IS active now, and telling the
        // client "approve failed" would invite a retry that re-sends.
        ...(outcome.error ? { send_error: outcome.error } : {}),
      },
    });
  } catch (err) {
    console.error('[POST /api/contacts/[id]/approve] Unexpected error:', err);
    return toErrorResponse(err);
  }
}
