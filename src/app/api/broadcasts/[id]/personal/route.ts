import { NextResponse, type NextRequest } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { limitFollowUp } from '@/lib/broadcasts/personal-follow-up';
import { listPersonalSends } from '@/lib/broadcasts/personal-list';
import {
  PersonalSendError,
  preparePersonalSend,
  recordPersonalSend,
} from '@/lib/broadcasts/personal-send';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// A broadcast message WhatsApp did not deliver, sent on by a member from
// their own WhatsApp, one person at a time.
//
// GET   /api/broadcasts/[id]/personal
//       Who it did not reach, who can be messaged and why not the others.
// POST  /api/broadcasts/[id]/personal { contact_id, property_id?, message }
//       The chat to open: their number with the message and their own
//       tracked listing link written in. Nothing is sent from here.
// PATCH /api/broadcasts/[id]/personal { contact_id, property_id? }
//       The member pressed send: recorded on the broadcast and the contact.

type RouteParams = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readBody(request: NextRequest, { params }: RouteParams) {
  const { id: broadcastId } = await params;
  const body = (await request.json().catch(() => null)) as {
    contact_id?: unknown;
    property_id?: unknown;
    message?: unknown;
  } | null;
  const contactId = body?.contact_id;
  const propertyId = body?.property_id ?? null;
  if (
    !UUID.test(broadcastId) ||
    typeof contactId !== 'string' ||
    !UUID.test(contactId) ||
    (propertyId !== null &&
      (typeof propertyId !== 'string' || !UUID.test(propertyId)))
  ) {
    return null;
  }
  return {
    broadcastId: broadcastId.toLowerCase(),
    contactId: contactId.toLowerCase(),
    propertyId: propertyId?.toLowerCase() ?? null,
    message:
      typeof body?.message === 'string' ? limitFollowUp(body.message) : '',
  };
}

function refusal(err: unknown) {
  return err instanceof PersonalSendError
    ? NextResponse.json({ error: err.message }, { status: err.status })
    : toErrorResponse(err);
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const ctx = await requireWriteRole('agent');
    const limit = await checkRateLimit(
      `broadcasts:personal-list:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    const list = UUID.test(id)
      ? await listPersonalSends(ctx, id.toLowerCase())
      : null;
    if (!list) {
      return NextResponse.json(
        { error: 'Broadcast not found' },
        { status: 404 }
      );
    }
    return NextResponse.json({ data: list });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest, route: RouteParams) {
  try {
    const ctx = await requireWriteRole('agent');
    const limit = await checkRateLimit(
      `broadcasts:personal:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const send = await readBody(request, route);
    if (!send?.message) {
      return NextResponse.json(
        { error: 'contact_id and message are required' },
        { status: 400 }
      );
    }
    return NextResponse.json({ data: await preparePersonalSend(ctx, send) });
  } catch (err) {
    return refusal(err);
  }
}

export async function PATCH(request: NextRequest, route: RouteParams) {
  try {
    const ctx = await requireWriteRole('agent');
    const limit = await checkRateLimit(
      `broadcasts:personal-sent:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const send = await readBody(request, route);
    if (!send) {
      return NextResponse.json(
        { error: 'contact_id is required' },
        { status: 400 }
      );
    }
    return NextResponse.json({ data: await recordPersonalSend(ctx, send) });
  } catch (err) {
    return refusal(err);
  }
}
