import { NextResponse } from 'next/server';

import { UserFacingError } from '@/lib/auth/account';
import { denAdmin, withDenAuth } from '@/lib/den/auth';
import { loadOwnedBid } from '@/lib/den/owned-bid';
import { setAccountBlocks } from '@/lib/moderation/blocks';
import { isUuid } from '@/lib/moderation/reports';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const PATCH = withDenAuth(async (ctx, req, routeCtx) => {
  const limit = await checkRateLimit(
    `den:blockBidder:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { id } = await routeCtx.params;
  if (!isUuid(id)) throw new UserFacingError('Offer not found', 404);
  const body = (await req.json().catch(() => null)) as {
    blocked?: unknown;
  } | null;
  if (typeof body?.blocked !== 'boolean') {
    throw new UserFacingError("'blocked' must be true or false");
  }

  const db = denAdmin();
  const bid = await loadOwnedBid(ctx, db, id);
  await setAccountBlocks(
    db,
    ctx.links.map((link) => ({
      accountId: link.accountId,
      blockedAccountId: bid.bidder_account_id,
      ownerContactId: link.contactId,
    })),
    body.blocked,
    ctx.userId
  );
  return NextResponse.json({ data: { blocked: body.blocked } });
});
