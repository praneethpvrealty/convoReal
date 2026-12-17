import { NextResponse } from 'next/server';

import { UserFacingError } from '@/lib/auth/account';
import { withDenAuth } from '@/lib/den/auth';
import { loadOwnerBuyerActivity } from '@/lib/den/activity';

export const GET = withDenAuth(async (ctx, _req, routeCtx) => {
  const { id } = await routeCtx.params;
  let report;
  try {
    report = await loadOwnerBuyerActivity(ctx, id);
  } catch (err) {
    console.error('[den/properties/:id/activity GET] failed:', err);
    return NextResponse.json(
      { error: 'Could not load buyer activity' },
      { status: 500 }
    );
  }
  if (!report) throw new UserFacingError('Property not found', 404);
  return NextResponse.json(report);
});
