import { NextResponse } from 'next/server';

import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  captureReasonForSource,
  ensureJourneyItem,
} from '@/lib/journey/capture-server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAddJourneyItemInput(
  body: unknown
):
  | { ok: true; value: { contactId: string; propertyId: string } }
  | { ok: false; error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const contactId = input.contact_id;
  const propertyId = input.property_id;
  if (typeof contactId !== 'string' || !UUID_RE.test(contactId)) {
    return { ok: false, error: 'contact_id is required' };
  }
  if (typeof propertyId !== 'string' || !UUID_RE.test(propertyId)) {
    return { ok: false, error: 'property_id is required' };
  }
  return { ok: true, value: { contactId, propertyId } };
}

async function showCaptured(
  ctx: Awaited<ReturnType<typeof requireWriteRole>>,
  itemId: string
) {
  const { data: shown, error } = await ctx.supabase.rpc(
    'journey_show_captured',
    { p_account_id: ctx.accountId, p_item_ids: [itemId] }
  );
  if (error || !shown?.length) {
    return NextResponse.json(
      { error: error?.message ?? 'Could not show it on the journey' },
      { status: 500 }
    );
  }
  return NextResponse.json({ data: { item_id: itemId, outcome: 'shown' } });
}

// POST /api/journey/items — put one contact×property pair on the
// journey, visibly. A pair that is new starts at the first stage; one
// waiting in the Captured tray is shown; one already on the journey is
// returned untouched, whatever its stage or status.
export async function POST(request: Request) {
  try {
    const ctx = await requireWriteRole('agent');

    const limit = await checkRateLimit(
      `agent:journeyAdd:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const parsed = parseAddJourneyItemInput(
      await request.json().catch(() => null)
    );
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const { contactId, propertyId } = parsed.value;

    const { data: existing, error: existingError } = await ctx.supabase
      .from('journey_items')
      .select('id, hidden')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', contactId)
      .eq('property_id', propertyId)
      .maybeSingle();
    if (existingError) {
      return NextResponse.json(
        { error: existingError.message },
        { status: 500 }
      );
    }

    if (existing) {
      if (existing.hidden) return showCaptured(ctx, existing.id);
      return NextResponse.json({
        data: { item_id: existing.id, outcome: 'already_on_journey' },
      });
    }

    const [contact, property] = await Promise.all([
      ctx.supabase
        .from('contacts')
        .select('id')
        .eq('account_id', ctx.accountId)
        .eq('id', contactId)
        .maybeSingle(),
      ctx.supabase
        .from('properties')
        .select('id')
        .eq('account_id', ctx.accountId)
        .eq('id', propertyId)
        .maybeSingle(),
    ]);
    const lookupError = contact.error ?? property.error;
    if (lookupError) {
      return NextResponse.json({ error: lookupError.message }, { status: 500 });
    }
    if (!contact.data) {
      return NextResponse.json(
        { error: 'That contact is no longer there' },
        { status: 404 }
      );
    }
    if (!property.data) {
      return NextResponse.json(
        { error: 'That property is no longer there' },
        { status: 404 }
      );
    }

    const item = await ensureJourneyItem(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      contactId,
      propertyId,
      source: 'manual',
      hidden: false,
      reason: captureReasonForSource('manual'),
    });
    if (!item) {
      return NextResponse.json(
        { error: 'Could not add it to the journey' },
        { status: 500 }
      );
    }
    const { data: placed, error: placedError } = await ctx.supabase
      .from('journey_items')
      .select('hidden')
      .eq('account_id', ctx.accountId)
      .eq('id', item.id)
      .maybeSingle();
    if (placedError) {
      return NextResponse.json({ error: placedError.message }, { status: 500 });
    }
    if (placed?.hidden) return showCaptured(ctx, item.id);
    return NextResponse.json({ data: { item_id: item.id, outcome: 'added' } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
