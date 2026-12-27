import { NextResponse, type NextRequest } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { marketingPauseRefusal } from '@/lib/broadcasts/personal-follow-up';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// GET /api/contacts/[id]/personal-chat
//
// Asked before a share dialog opens this contact's chat in the member's own
// WhatsApp. 409 while Meta is holding marketing messages back from them. Read
// here rather than from the contact the dialog loaded, which can predate the
// refusal or the reply that lifted it. Nothing is written.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;

    const limit = await checkRateLimit(
      `contacts:personalChat:${ctx.userId}`,
      RATE_LIMITS.send
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { data: contact, error } = UUID.test(id)
      ? await ctx.supabase
          .from('contacts')
          .select('id, whatsapp_marketing_suppressed_until')
          .eq('account_id', ctx.accountId)
          .eq('id', id)
          .maybeSingle()
      : { data: null, error: null };
    if (error) throw error;
    if (!contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const refusal = marketingPauseRefusal(
      contact.whatsapp_marketing_suppressed_until
    );
    if (refusal) {
      return NextResponse.json(
        { error: refusal, code: 'MARKETING_PAUSED' },
        { status: 409 }
      );
    }
    return NextResponse.json({ data: { allowed: true } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
