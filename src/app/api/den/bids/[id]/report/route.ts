import { NextResponse } from 'next/server';

import { denAdmin, withDenAuth } from '@/lib/den/auth';
import { loadOwnedBid } from '@/lib/den/owned-bid';
import {
  createContentReport,
  isUuid,
  parseReportInput,
} from '@/lib/moderation/reports';
import { UserFacingError } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const POST = withDenAuth(async (ctx, req, routeCtx) => {
  const limit = await checkRateLimit(
    `contentReport:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { id } = await routeCtx.params;
  if (!isUuid(id)) throw new UserFacingError('Offer not found', 404);
  const input = parseReportInput(await req.json().catch(() => null));
  const db = denAdmin();
  const bid = await loadOwnedBid(ctx, db, id);

  const data = await createContentReport(db, {
    ...input,
    email: null,
    accountId: bid.owner_account_id,
    authorAccountId: bid.bidder_account_id,
    targetType: 'bid',
    targetId: id,
    reporterUserId: ctx.userId,
    snapshot: {
      message: bid.message,
      amount: bid.amount,
      bid_type: bid.bid_type,
      property_id: bid.property_id,
      sent_at: bid.created_at,
    },
  });
  return NextResponse.json({ data }, { status: 201 });
});
