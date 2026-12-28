// ============================================================
// DELETE /api/den/account
//
// Self-service deletion of an Owners Den identity. Den signup happens
// inside the mobile app (app/(auth)/den-login.tsx creates users), so
// App Store Guideline 5.1.1(v) requires deleting one there too. The
// staff counterpart is DELETE /api/account/delete.
//
// One login can hold more than the Den: phone sign-in resolves to
// whichever auth user already has the verified number, which may be a
// workspace member's or a buyer's (ACC-031). So there are two shapes:
//
//   Portal only — the auth user goes, and den_users with its
//                 den_contact_links CASCADEs off it. One statement, so
//                 a refused delete leaves the owner able to try again.
//   Shared      — the login also has a profile, owns a workspace or is
//                 a buyer. Only the den_users row goes; the login and
//                 everything else on it stays.
//
// Either way the tenant-scoped `contacts` rows the links pointed at
// stay — those are the agency's CRM records, not the owner's account.
// Their WhatsApp digest consent is revoked on the way out so a deleted
// owner stops receiving messages, matching the lockstep the settings
// route keeps between the two channels.
// ============================================================

import { NextResponse } from 'next/server';

import { UserFacingError } from '@/lib/auth/account';
import { loginIsUsedFor } from '@/lib/auth/login-uses';
import { stopOwnerDigests } from '@/lib/den/account-deletion';
import { withDenAuth, denAdmin } from '@/lib/den/auth';

export const DELETE = withDenAuth(async (ctx, req) => {
  const body = (await req.json().catch(() => null)) as {
    confirm?: unknown;
  } | null;
  if (body?.confirm !== 'DELETE') {
    throw new UserFacingError(
      'Send { confirm: "DELETE" } to confirm account deletion'
    );
  }

  const db = denAdmin();
  const keepLogin = await loginIsUsedFor(db, ctx.userId, [
    'profiles',
    'accounts',
    'buyer_users',
  ]);

  const { error } = keepLogin
    ? await db.from('den_users').delete().eq('id', ctx.denUserId)
    : await db.auth.admin.deleteUser(ctx.userId);
  if (error) {
    console.error(
      `[den/account DELETE] ${keepLogin ? 'den_users' : 'auth user'} delete failed:`,
      error
    );
    return NextResponse.json(
      { error: 'Could not delete your account' },
      { status: 500 }
    );
  }

  await stopOwnerDigests(
    db,
    ctx.links.map((l) => l.contactId)
  );

  console.log(
    `[den/account DELETE] den user ${ctx.denUserId} deleted; login ${keepLogin ? 'kept' : 'deleted'}`
  );

  return NextResponse.json({ ok: true, loginDeleted: !keepLogin });
});
