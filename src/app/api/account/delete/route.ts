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
//   Member   — only their profile and login go. The workspace and
//              its data belong to the account, not to them.
//   No profile — a signup whose bootstrap failed. There is no
//              workspace to resolve, so only the login goes, and only
//              once it is confirmed to own nothing and to belong to
//              no Den or buyer portal.
//
// None of them needs a verified phone: the mobile app offers deletion
// on its phone-verification screen, before the number is confirmed.
//
// Ordering matters: accounts.owner_user_id is ON DELETE RESTRICT, so
// the accounts row must die before the auth user.
// ============================================================

import { after, NextResponse } from 'next/server';

import {
  getCurrentAccount,
  ProfileNotLinkedError,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  assertSubscriptionsCanBeCancelled,
  cancelQueuedSubscriptions,
} from '@/lib/billing/deleted-workspace-subscriptions';
import { removeAccountContactPhotos } from '@/lib/contacts/photo-storage';
import { supabaseAdmin } from '@/lib/supabase/admin';

const LOGIN_REFERENCES = [
  ['profiles', 'user_id'],
  ['accounts', 'owner_user_id'],
  ['den_users', 'auth_user_id'],
  ['buyer_users', 'auth_user_id'],
] as const;

async function deleteLoginWithoutProfile(caller: ProfileNotLinkedError) {
  const admin = supabaseAdmin();
  for (const [table, column] of LOGIN_REFERENCES) {
    const { data, error } = await admin
      .from(table)
      .select('id')
      .eq(column, caller.userId)
      .limit(1);
    if (error) {
      console.error(`[account/delete] ${table} lookup failed:`, error);
      return NextResponse.json(
        { error: 'Could not delete your account' },
        { status: 500 }
      );
    }
    if (data.length > 0) throw caller;
  }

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
    const caller = await getCurrentAccount().catch((err: unknown) => {
      if (err instanceof ProfileNotLinkedError) return err;
      throw err;
    });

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

      await removeAccountContactPhotos(ctx.accountId);
    } else {
      const { error: profileError } = await admin
        .from('profiles')
        .delete()
        .eq('user_id', ctx.userId);

      if (profileError) {
        console.error('[account/delete] profile delete failed:', profileError);
        return NextResponse.json(
          { error: 'Could not delete your account' },
          { status: 500 }
        );
      }
    }

    const { error: authError } = await admin.auth.admin.deleteUser(ctx.userId);
    if (authError) {
      console.error('[account/delete] auth user delete failed:', authError);
      return NextResponse.json(
        { error: 'Could not delete your login' },
        { status: 500 }
      );
    }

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
