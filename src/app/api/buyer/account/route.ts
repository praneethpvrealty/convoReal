// ============================================================
// DELETE /api/buyer/account
//
// Self-service deletion of a buyer portal identity, the buyer twin of
// DELETE /api/den/account. One login can hold more than the buyer
// portal (ACC-031), so there are two shapes:
//
//   Portal only — the auth user goes, and buyer_users with its links
//                 and shortlist CASCADEs off it. One statement, so a
//                 refused delete leaves the buyer able to try again.
//   Shared      — the login also has a profile, owns a workspace or
//                 has an owner portal. Only the buyer_users row goes;
//                 the login and everything else on it stays.
//
// The tenant-scoped `contacts` rows the links pointed at stay — those
// are the agency's CRM records. Their WhatsApp alert consent is
// declined on the way out, as the portal's own alerts switch would.
//
// The client must sign out afterwards even when the login stays:
// opening the portal with a live session creates the identity again
// (POST /api/buyer/auth/complete).
// ============================================================

import { NextResponse } from 'next/server';

import { UserFacingError } from '@/lib/auth/account';
import { loginIsUsedFor } from '@/lib/auth/login-uses';
import {
  linkedBuyerContactIds,
  stopBuyerAlerts,
} from '@/lib/buyer/account-deletion';
import { buyerAdmin, withBuyerAuth } from '@/lib/buyer/auth';

export const DELETE = withBuyerAuth(async (ctx, req) => {
  const body = (await req.json().catch(() => null)) as {
    confirm?: unknown;
  } | null;
  if (body?.confirm !== 'DELETE') {
    throw new UserFacingError(
      'Send { confirm: "DELETE" } to confirm account deletion'
    );
  }

  const db = buyerAdmin();
  const keepLogin = await loginIsUsedFor(db, ctx.userId, [
    'profiles',
    'accounts',
    'den_users',
  ]);
  const contactIds = await linkedBuyerContactIds(db, ctx.buyerUserId);

  const { error } = keepLogin
    ? await db.from('buyer_users').delete().eq('id', ctx.buyerUserId)
    : await db.auth.admin.deleteUser(ctx.userId);
  if (error) {
    console.error(
      `[buyer/account DELETE] ${keepLogin ? 'buyer_users' : 'auth user'} delete failed:`,
      error
    );
    return NextResponse.json(
      { error: 'Could not delete your account' },
      { status: 500 }
    );
  }

  await stopBuyerAlerts(db, contactIds);

  console.log(
    `[buyer/account DELETE] buyer user ${ctx.buyerUserId} deleted; login ${keepLogin ? 'kept' : 'deleted'}`
  );

  return NextResponse.json({ ok: true, loginDeleted: !keepLogin });
});
