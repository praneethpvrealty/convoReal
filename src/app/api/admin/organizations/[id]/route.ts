import { after, NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { logLifecycleEvent } from '@/lib/auth/lifecycle-log';
import { loginIsUsedFor } from '@/lib/auth/login-uses';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  assertSubscriptionsCanBeCancelled,
  cancelQueuedSubscriptions,
} from '@/lib/billing/deleted-workspace-subscriptions';
import { removeAccountContactPhotos } from '@/lib/contacts/photo-storage';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * PATCH /api/admin/organizations/[id]
 *
 * Toggle an account's status between 'active' and 'archived'.
 * Body: { action: 'archive' | 'reactivate' }
 * Protected by super_admin role.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let auth: { userId: string };
  try {
    auth = await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }
  try {
    const limit = await checkRateLimit(
      `admin:org-status:${auth.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    const body = await request.json();
    const { action } = body as { action: 'archive' | 'reactivate' };

    if (!action || !['archive', 'reactivate'].includes(action)) {
      return NextResponse.json(
        { error: 'action must be "archive" or "reactivate"' },
        { status: 400 }
      );
    }

    // Verify the account exists
    const { data: existing, error: fetchError } = await supabaseAdmin()
      .from('accounts')
      .select('id, status, name')
      .eq('id', id)
      .maybeSingle();

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }

    const newStatus = action === 'archive' ? 'archived' : 'active';
    const now = new Date().toISOString();

    const updatePayload =
      action === 'archive'
        ? { status: newStatus, archived_at: now, archived_by: auth.userId }
        : { status: newStatus, archived_at: null, archived_by: null };

    // The new columns (status, archived_at, archived_by) are not yet in the
    // generated Supabase types because the migration runs at deploy time.
    // Cast via `any` until `supabase gen types` is re-run post-migration.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminAny = supabaseAdmin() as any;
    const { error: updateError } = await adminAny
      .from('accounts')
      .update(updatePayload)
      .eq('id', id);

    if (updateError) {
      console.error('[admin/organizations] update error:', updateError);
      return NextResponse.json(
        { error: 'Failed to update account status' },
        { status: 500 }
      );
    }

    const actionLabel = action === 'archive' ? 'archived' : 'reactivated';
    console.log(
      `[admin/organizations] account ${id} (${(existing as Record<string, unknown>).name}) ${actionLabel} by admin ${auth.userId}`
    );
    await logLifecycleEvent(
      id,
      auth.userId,
      action === 'archive' ? 'archived' : 'reactivated',
      {
        name: (existing as Record<string, unknown>).name,
      }
    );

    return NextResponse.json({ success: true, id, status: newStatus });
  } catch (error) {
    console.error('[admin/organizations] PATCH error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/admin/organizations/[id]
 *
 * Permanently delete an account and all its data via CASCADE.
 * This is IRREVERSIBLE. Requires the account to be archived first as a
 * safety check, and stops if Razorpay can't be asked about its subscription,
 * which is cancelled only once the account is gone (BIL-006).
 * Members' logins go too, except one that has another use (ACC-031).
 * Protected by super_admin role.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let auth: { userId: string };
  try {
    auth = await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }
  try {
    const limit = await checkRateLimit(
      `admin:org-delete:${auth.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;

    // Verify the account exists and is archived (safety gate)
    const { data: existing, error: fetchError } = await supabaseAdmin()
      .from('accounts')
      .select('id, status, name')
      .eq('id', id)
      .maybeSingle();

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }

    const accountRow = existing as { id: string; status: string; name: string };

    if (accountRow.status !== 'archived') {
      return NextResponse.json(
        { error: 'Account must be archived before it can be deleted' },
        { status: 422 }
      );
    }

    try {
      await assertSubscriptionsCanBeCancelled(supabaseAdmin(), id);
    } catch (err) {
      return toErrorResponse(err);
    }

    // Collect EVERY member's auth user id BEFORE the destructive delete —
    // profiles.account_id CASCADEs when accounts is deleted below, so this
    // is the only chance to know who needs their auth.users row cleaned up.
    // (Previously this only looked up the owner, and did so AFTER the
    // cascade had already wiped profiles — the lookup always returned
    // nothing and no auth user was ever deleted.)
    const { data: memberProfiles } = await supabaseAdmin()
      .from('profiles')
      .select('user_id, account_role, email')
      .eq('account_id', id);

    const members = (memberProfiles ?? []) as {
      user_id: string;
      account_role: string | null;
      email: string | null;
    }[];

    // Audit the intent BEFORE performing the irreversible action, so a
    // crash mid-delete still leaves a record of what was about to happen.
    await logLifecycleEvent(id, auth.userId, 'deleted', {
      name: accountRow.name,
      member_count: members.length,
      members: members.map((m) => ({
        user_id: m.user_id,
        role: m.account_role,
        email: m.email,
      })),
    });

    // Hard delete — all child tables CASCADE
    const { error: deleteError } = await supabaseAdmin()
      .from('accounts')
      .delete()
      .eq('id', id);

    if (deleteError) {
      console.error('[admin/organizations] delete error:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete account' },
        { status: 500 }
      );
    }

    after(() => cancelQueuedSubscriptions(supabaseAdmin(), id));

    await removeAccountContactPhotos(id);

    console.log(
      `[admin/organizations] account ${id} (${accountRow.name}) PERMANENTLY DELETED by admin ${auth.userId}`
    );

    // Delete each member's Supabase Auth user so they can't log back in
    // and land on profile-setup with an orphaned session. Their profile
    // here is already gone with the account, so any use still found is
    // another one: an owner or buyer portal, or another workspace. That
    // login stays, and so does one whose uses can't be read (ACC-031).
    // Each deletion is independent and non-fatal — account data is
    // already gone either way, this is best-effort cleanup.
    let loginsDeleted = 0;
    for (const member of members) {
      const keepLogin = await loginIsUsedFor(supabaseAdmin(), member.user_id, [
        'profiles',
        'accounts',
        'den_users',
        'buyer_users',
      ]).catch(() => true);
      if (keepLogin) {
        console.log(
          `[admin/organizations] kept auth user ${member.user_id}: it has another use, or its uses could not be read`
        );
        continue;
      }

      const { error: authDeleteError } =
        await supabaseAdmin().auth.admin.deleteUser(member.user_id);
      if (authDeleteError) {
        console.warn(
          `[admin/organizations] failed to delete auth user ${member.user_id}:`,
          authDeleteError.message
        );
        continue;
      }
      loginsDeleted += 1;
    }

    return NextResponse.json({
      success: true,
      id,
      deleted: true,
      membersRemoved: members.length,
      loginsDeleted,
    });
  } catch (error) {
    console.error('[admin/organizations] DELETE error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
