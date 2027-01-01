// ============================================================
// DELETE /api/account/delete
//
// Self-service deletion of the CALLER's own login. Required by App
// Store Guideline 5.1.1(v) — the mobile app creates accounts (Owners
// Den signup), so it must also be able to delete one without leaving
// the app. The Den counterpart is DELETE /api/den/account.
//
// Three shapes, all terminal — none ever tells the user to email
// support:
//
//   Owner    — the workspace is theirs, so it goes with them. The
//              deletion stops before anything changes if Razorpay
//              can't be asked about its subscription. Any teammates
//              are then relocated to fresh personal accounts via
//              remove_account_member (they keep their login and
//              their own empty workspace, exactly as if they had
//              been removed), then the accounts row is deleted and
//              every child table CASCADEs. That delete queues the
//              subscription in its own transaction, and it is
//              cancelled only afterwards: a cancellation can't be
//              undone, and the delete can still be refused (BIL-006).
//              A second trigger keeps what the workspace paid ConvoReal
//              (deleted_workspace_payments, BIL-011).
//              Once the workspace is gone, account_lifecycle_log
//              records that its owner deleted it (ACC-040), without
//              any email address: a workspace named after one is
//              logged with no name.
//   Member   — only their login goes, and what is personal to them
//              with it, profile included. The workspace and its data
//              belong to the account, not to them: a trigger on
//              auth.users hands every workspace row they created to
//              the account owner (hand_over_workspace_rows, ACC-027).
//   No profile — a signup whose bootstrap failed. There is no
//              workspace to resolve, so only the login goes, and only
//              once it is confirmed to own nothing and to belong to
//              no Den or buyer portal.
//
// An owner or buyer portal identity on the same login goes with it, and
// the prompt says so: this deletes the login, not one use of it. The
// WhatsApp digests of a linked owner stop, as they do when the portal
// itself is deleted (ACC-031).
//
// None of them needs a verified phone: the mobile app offers deletion
// on its phone-verification screen, before the number is confirmed.
// Nor an active workspace: this is the one route that still serves an
// archived one.
//
// Ordering matters: that trigger refuses a login that still owns a
// workspace, so the accounts row must die before the auth user. A
// member's profile is never deleted on its own: it cascades from the
// auth user, so a refused delete leaves them able to sign in and try
// again.
// ============================================================

import { after, NextResponse } from 'next/server';

import {
  getCurrentAccount,
  ProfileNotLinkedError,
  toErrorResponse,
} from '@/lib/auth/account';
import { logLifecycleEvent } from '@/lib/auth/lifecycle-log';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { loginIsUsedFor } from '@/lib/auth/login-uses';
import {
  assertSubscriptionsCanBeCancelled,
  cancelQueuedSubscriptions,
} from '@/lib/billing/deleted-workspace-subscriptions';
import { removeAccountContactPhotos } from '@/lib/contacts/photo-storage';
import {
  linkedOwnerContactIds,
  stopOwnerDigests,
} from '@/lib/den/account-deletion';
import { supabaseAdmin } from '@/lib/supabase/admin';

async function deleteLoginWithoutProfile(caller: ProfileNotLinkedError) {
  const admin = supabaseAdmin();
  const inUse = await loginIsUsedFor(admin, caller.userId, [
    'profiles',
    'accounts',
    'den_users',
    'buyer_users',
  ]);
  if (inUse) throw caller;

  const { error: authError } = await admin.auth.admin.deleteUser(caller.userId);
  if (authError) {
    console.error('[account/delete] auth user delete failed:', authError);
    return NextResponse.json(
      { error: 'Could not delete your login' },
      { status: 500 }
    );
  }

  console.log(
    `[account/delete] user ${caller.userId} (no profile) deleted; no account`
  );
  return NextResponse.json({ ok: true, workspaceDeleted: false });
}

export async function DELETE(request: Request) {
  try {
    const caller = await getCurrentAccount({ allowArchived: true }).catch(
      (err: unknown) => {
        if (err instanceof ProfileNotLinkedError) return err;
        throw err;
      }
    );

    const limit = await checkRateLimit(
      `account:delete:${caller.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    // Typed confirmation, mirroring the destructive-action pattern the
    // UI uses. Guards against a mis-wired client firing the verb.
    const body = (await request.json().catch(() => null)) as {
      confirm?: unknown;
    } | null;
    if (body?.confirm !== 'DELETE') {
      return NextResponse.json(
        { error: 'Send { confirm: "DELETE" } to confirm account deletion' },
        { status: 400 }
      );
    }

    if (caller instanceof ProfileNotLinkedError) {
      return await deleteLoginWithoutProfile(caller);
    }

    const ctx = caller;
    const admin = supabaseAdmin();
    const ownerContactIds = await linkedOwnerContactIds(admin, ctx.userId);

    if (ctx.role === 'owner') {
      if (ctx.isReadOnly) {
        return NextResponse.json(
          { error: 'Read-only members cannot make changes.' },
          { status: 403 }
        );
      }

      await assertSubscriptionsCanBeCancelled(admin, ctx.accountId);

      const { data: members, error: membersError } = await admin
        .from('profiles')
        .select('user_id')
        .eq('account_id', ctx.accountId)
        .neq('user_id', ctx.userId);

      if (membersError) {
        console.error('[account/delete] member lookup failed:', membersError);
        return NextResponse.json(
          { error: 'Could not delete your account' },
          { status: 500 }
        );
      }

      // RLS-scoped call: the RPC authorises the caller as owner and
      // hands each teammate a fresh personal account.
      for (const member of members ?? []) {
        const { error } = await ctx.supabase.rpc('remove_account_member', {
          p_user_id: member.user_id,
        });
        if (error) {
          console.error('[account/delete] could not relocate member:', error);
          return NextResponse.json(
            { error: 'Could not move your teammates out of the workspace' },
            { status: 500 }
          );
        }
      }

      const { error: accountError } = await admin
        .from('accounts')
        .delete()
        .eq('id', ctx.accountId);

      if (accountError) {
        console.error('[account/delete] account delete failed:', accountError);
        return NextResponse.json(
          { error: 'Could not delete your workspace' },
          { status: 500 }
        );
      }

      after(() => cancelQueuedSubscriptions(admin, ctx.accountId));

      await logLifecycleEvent(ctx.accountId, ctx.userId, 'deleted', {
        name: /\S@\S/.test(ctx.account.name) ? null : ctx.account.name,
        member_count: (members ?? []).length + 1,
        owner_user_id: ctx.userId,
        deleted_by: 'owner',
      });

      await removeAccountContactPhotos(ctx.accountId);
    }

    const { error: authError } = await admin.auth.admin.deleteUser(ctx.userId);
    if (authError) {
      console.error('[account/delete] auth user delete failed:', authError);
      return NextResponse.json(
        { error: 'Could not delete your login' },
        { status: 500 }
      );
    }

    await stopOwnerDigests(admin, ownerContactIds);

    console.log(
      `[account/delete] user ${ctx.userId} (${ctx.role}) deleted; account ${ctx.accountId} ${
        ctx.role === 'owner' ? 'PERMANENTLY DELETED' : 'retained'
      }`
    );

    return NextResponse.json({
      ok: true,
      workspaceDeleted: ctx.role === 'owner',
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
