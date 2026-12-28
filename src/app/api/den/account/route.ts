// ============================================================
// DELETE /api/den/account
//
// Self-service deletion of an Owners Den login. Den signup happens
// inside the mobile app (app/(auth)/den-login.tsx creates users), so
// App Store Guideline 5.1.1(v) requires deleting one there too. The
// staff counterpart is DELETE /api/account/delete.
//
// What goes: the auth user, and the den_users row with it
// (den_contact_links CASCADE off that). What stays: the tenant-scoped
// `contacts` rows the links pointed at — those are the agency's CRM
// records, not the owner's account. Their WhatsApp digest consent is
// revoked on the way out so a deleted owner stops receiving messages,
// matching the lockstep the settings route keeps between the two
// channels.
//
// A login that is also staff (a profile, or a workspace it owns) is
// not this route's to delete: signing in to the Den by WhatsApp code
// reaches the same auth user. Only the den_users row goes, and
// loginKept tells the app so (ACC-031). Deleting the login itself is
// the staff route's job.
// ============================================================

import { NextResponse } from 'next/server';

import { UserFacingError } from '@/lib/auth/account';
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

  const staffChecks = await Promise.all([
    db.from('profiles').select('id').eq('user_id', ctx.userId).limit(1),
    db.from('accounts').select('id').eq('owner_user_id', ctx.userId).limit(1),
  ]);
  const checkErr = staffChecks.find((check) => check.error)?.error;
  if (checkErr) {
    console.error('[den/account DELETE] staff login check failed:', checkErr);
    return NextResponse.json(
      { error: 'Could not delete your account' },
      { status: 500 }
    );
  }
  const loginKept = staffChecks.some((check) => (check.data ?? []).length > 0);

  if (ctx.links.length > 0) {
    const { error: consentErr } = await db
      .from('contacts')
      .update({
        owner_digest_consent: 'declined',
        updated_at: new Date().toISOString(),
      })
      .in(
        'id',
        ctx.links.map((l) => l.contactId)
      );
    if (consentErr) {
      console.error(
        '[den/account DELETE] consent revoke failed (non-fatal):',
        consentErr
      );
    }
  }

  if (loginKept) {
    const { error: denErr } = await db
      .from('den_users')
      .delete()
      .eq('id', ctx.denUserId);
    if (denErr) {
      console.error('[den/account DELETE] den_users delete failed:', denErr);
      return NextResponse.json(
        { error: 'Could not delete your account' },
        { status: 500 }
      );
    }
  } else {
    const { error: authErr } = await db.auth.admin.deleteUser(ctx.userId);
    if (authErr) {
      console.error('[den/account DELETE] auth user delete failed:', authErr);
      return NextResponse.json(
        { error: 'Could not delete your login' },
        { status: 500 }
      );
    }
  }

  console.log(
    `[den/account DELETE] den user ${ctx.denUserId} deleted; login ${
      loginKept ? 'kept for staff' : 'deleted'
    }`
  );

  return NextResponse.json({ ok: true, loginKept });
});
