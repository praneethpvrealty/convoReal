import { NextResponse } from 'next/server';

import {
  requireRole,
  toErrorResponse,
  UserFacingError,
  type AccountContext,
} from '@/lib/auth/account';
import { blockContactNote } from '@/lib/contacts/blocked';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

async function loadBlockedState(ctx: AccountContext, id: string) {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, blocked_at, do_not_contact')
    .eq('account_id', ctx.accountId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new UserFacingError('Contact not found', 404);
  return {
    blocked: data.blocked_at !== null,
    doNotContact: data.do_not_contact === true,
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id } = await params;
    const { blocked } = await loadBlockedState(ctx, id);
    return NextResponse.json({ data: { blocked } });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const limit = await checkRateLimit(
      `agent:contactBlock:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const [{ id }, body] = await Promise.all([
      params,
      request.json().catch(() => null),
    ]);
    if (typeof body?.blocked !== 'boolean') {
      throw new UserFacingError("'blocked' must be true or false");
    }
    const blocked: boolean = body.blocked;
    const current = await loadBlockedState(ctx, id);
    if (current.blocked === blocked) {
      return NextResponse.json({ data: { blocked, changed: false } });
    }

    const now = new Date().toISOString();
    const { data: updated, error } = await ctx.supabase
      .from('contacts')
      .update({
        blocked_at: blocked ? now : null,
        blocked_by: blocked ? ctx.userId : null,
        ...(blocked && !current.doNotContact
          ? {
              do_not_contact: true,
              do_not_contact_at: now,
              do_not_contact_by: ctx.userId,
              do_not_contact_reason: 'Blocked',
            }
          : {}),
        updated_at: now,
      })
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .select('id');
    if (error) throw error;
    if (!updated?.length) {
      throw new UserFacingError(
        'You do not have permission to change this contact.',
        403
      );
    }

    const { error: noteError } = await ctx.supabase
      .from('contact_notes')
      .insert({
        contact_id: id,
        account_id: ctx.accountId,
        user_id: ctx.userId,
        note_text: blockContactNote(blocked),
      });
    if (noteError) {
      console.error(
        '[contact block] change applied but the audit note failed:',
        noteError.message
      );
    }
    return NextResponse.json({ data: { blocked, changed: true } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
