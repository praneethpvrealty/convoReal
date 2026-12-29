import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkPlanLimit,
  gateResponse,
  startOfIstMonth,
} from '@/lib/billing/gates';
import { OVERLAPPING_SEND_REASON } from '@/lib/broadcasts/plan-limit';
import { dispatchBroadcast } from '@/lib/broadcasts/sender';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// POST /api/broadcasts/[id]/retry-failed
// Re-sends all recipients in the broadcast whose status is 'failed' or
// 'rate_limited' and whose retry_after is in the past (or null).
//
// The recipients go back in the queue and the broadcast's own sender takes
// them from there, so a retry carries the same template values, header
// media, language and opt-out checks as the first send.

export const maxDuration = 300;

const MAX_RETRIES = 5;
const ID_CHUNK = 100;
const NOTHING_TO_RETRY = {
  retried: 0,
  message: 'No retryable recipients found',
};
const DELIVERED_STATUSES = ['sent', 'delivered', 'read', 'replied'];

function idChunks(rows: { id: string }[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < rows.length; i += ID_CHUNK) {
    chunks.push(rows.slice(i, i + ID_CHUNK).map((r) => r.id));
  }
  return chunks;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: broadcastId } = await params;

    const limit = await checkRateLimit(
      `broadcast:${ctx.userId}`,
      RATE_LIMITS.broadcast
    );
    if (!limit.success) return rateLimitResponse(limit);

    // Verify the broadcast belongs to this account
    const { data: broadcast, error: bErr } = await ctx.supabase
      .from('broadcasts')
      .select('id')
      .eq('id', broadcastId)
      .eq('account_id', ctx.accountId)
      .single();

    if (bErr || !broadcast) {
      return NextResponse.json(
        { error: 'Broadcast not found' },
        { status: 404 }
      );
    }

    interface RetryableRecipient {
      id: string;
      status: string;
      created_at: string;
      sent_at: string | null;
    }

    // Find retryable recipients: failed or rate_limited, retry_after in the past
    const now = new Date().toISOString();
    const { data: retryableRaw, error: fetchErr } = await ctx.supabase
      .from('broadcast_recipients')
      .select('id, status, created_at, sent_at')
      .eq('broadcast_id', broadcastId)
      .in('status', ['failed', 'rate_limited'])
      .is('personal_sent_at', null)
      .or(`retry_after.is.null,retry_after.lte.${now}`)
      .lte('retry_count', MAX_RETRIES - 1);

    const found = (retryableRaw ?? []) as RetryableRecipient[];

    if (fetchErr) throw fetchErr;
    if (found.length === 0) {
      return NextResponse.json(NOTHING_TO_RETRY);
    }

    // A rate-limited message from this month is in the month's count already.
    const monthStart = startOfIstMonth().getTime();
    const isEarlier = (r: RetryableRecipient) =>
      Date.parse(r.sent_at ?? r.created_at) < monthStart;
    const uncounted = found.filter(
      (r) => r.status === 'failed' || isEarlier(r)
    ).length;
    if (uncounted > 0) {
      const gate = await checkPlanLimit(ctx, 'broadcasts', uncounted);
      if (!gate.allowed) return gateResponse(gate);
    }

    // Mark all as pending before starting so they don't get double-queued
    const retryable: RetryableRecipient[] = [];

    const putBack = async () => {
      for (const status of ['failed', 'rate_limited']) {
        for (const ids of idChunks(
          retryable.filter((r) => r.status === status)
        )) {
          const { error: restoreErr } = await ctx.supabase
            .from('broadcast_recipients')
            // eslint-disable-next-line convoreal/supabase-write-guard
            .update({ status })
            .in('id', ids)
            .eq('status', 'pending');
          if (restoreErr) throw restoreErr;
        }
      }
    };

    for (const ids of idChunks(found)) {
      const { data: queued, error: queueErr } = await ctx.supabase
        .from('broadcast_recipients')
        .update({ status: 'pending' })
        .in('id', ids)
        .in('status', ['failed', 'rate_limited'])
        .is('personal_sent_at', null)
        .select('id');
      if (queueErr) {
        await putBack();
        throw queueErr;
      }
      const queuedIds = new Set((queued ?? []).map((r) => r.id as string));
      retryable.push(...found.filter((r) => queuedIds.has(r.id)));
    }
    if (retryable.length === 0) return NextResponse.json(NOTHING_TO_RETRY);

    if (uncounted > 0) {
      const recount = await checkPlanLimit(
        ctx,
        'broadcasts',
        retryable.filter(isEarlier).length
      );
      if (!recount.allowed) {
        await putBack();
        return gateResponse({ ...recount, reason: OVERLAPPING_SEND_REASON });
      }
    }

    const { data: reopened, error: reopenErr } = await ctx.supabase
      .from('broadcasts')
      .update({ status: 'sending' })
      .eq('id', broadcastId)
      .eq('account_id', ctx.accountId)
      .select('id');
    if (reopenErr || !reopened?.length) {
      await putBack();
      throw reopenErr ?? new Error('Broadcast could not be reopened');
    }

    await dispatchBroadcast(broadcastId, ctx.accountId, ctx.userId);

    const statuses: string[] = [];
    for (const ids of idChunks(retryable)) {
      const { data: outcome, error: outcomeErr } = await ctx.supabase
        .from('broadcast_recipients')
        .select('id, status')
        .eq('broadcast_id', broadcastId)
        .in('id', ids);
      if (outcomeErr) throw outcomeErr;
      statuses.push(...(outcome ?? []).map((r) => r.status as string));
    }
    const succeeded = statuses.filter((status) =>
      DELIVERED_STATUSES.includes(status)
    ).length;
    const failed = statuses.filter((status) => status === 'failed').length;

    return NextResponse.json({
      retried: retryable.length,
      succeeded,
      failed,
      rateLimited: statuses.length - succeeded - failed,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
