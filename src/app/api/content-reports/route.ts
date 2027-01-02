import { NextResponse } from 'next/server';

import {
  getCurrentAccount,
  toErrorResponse,
  UserFacingError,
  type AccountContext,
} from '@/lib/auth/account';
import {
  createContentReport,
  isUuid,
  parseReportInput,
} from '@/lib/moderation/reports';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

async function reportedMessage(ctx: AccountContext, id: string) {
  const { data, error } = await ctx.supabase
    .from('messages')
    .select(
      'id, conversation_id, sender_type, content_type, content_text, created_at, conversation:conversations!inner(account_id)'
    )
    .eq('id', id)
    .eq('conversation.account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new UserFacingError('Message not found', 404);
  if (data.sender_type !== 'customer') {
    throw new UserFacingError('Only messages you received can be reported');
  }
  return {
    authorAccountId: null,
    snapshot: {
      text: data.content_text,
      content_type: data.content_type,
      conversation_id: data.conversation_id,
      sent_at: data.created_at,
    },
  };
}

async function reportedRequirement(ctx: AccountContext, id: string) {
  const { data, error } = await supabaseAdmin()
    .from('requirement_account_shares')
    .select(
      'id, account_id, reference, brief, sender_name, sender_account_name, created_at'
    )
    .eq('id', id)
    .eq('recipient_account_id', ctx.accountId)
    .eq('recipient_user_id', ctx.userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new UserFacingError('Shared requirement not found', 404);
  return {
    authorAccountId: data.account_id as string,
    snapshot: {
      reference: data.reference,
      brief: data.brief,
      sender_name: data.sender_name,
      sender_account_name: data.sender_account_name,
      sent_at: data.created_at,
    },
  };
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limit = await checkRateLimit(
      `contentReport:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      target_type?: unknown;
      target_id?: unknown;
    } | null;
    const input = parseReportInput(body);
    const targetType = body?.target_type;
    if (targetType !== 'message' && targetType !== 'requirement_share') {
      throw new UserFacingError('This cannot be reported here');
    }
    if (!isUuid(body?.target_id)) {
      throw new UserFacingError('Choose what to report');
    }

    const target =
      targetType === 'message'
        ? await reportedMessage(ctx, body.target_id)
        : await reportedRequirement(ctx, body.target_id);

    const data = await createContentReport(supabaseAdmin(), {
      ...input,
      ...target,
      email: null,
      accountId: ctx.accountId,
      targetType,
      targetId: body.target_id,
      reporterAccountId: ctx.accountId,
      reporterUserId: ctx.userId,
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
