// ============================================================
// Server-side account context — for API routes and server
// components. Reads the caller's profile + account in one round
// trip and verifies role on demand.
//
// IMPORTANT: this module is server-only. It imports the Supabase
// SSR client (`@/lib/supabase/server`), which reads `next/headers`
// cookies. Importing it from a client component will fail at
// build time with the standard Next.js "You're importing a
// component that needs `next/headers`" error — that's the
// boundary check; we don't need the `server-only` package.
//
// Calling convention
// ------------------
// API routes don't need to redo `supabase.auth.getUser()` — they
// receive a fully-loaded context from `requireRole`:
//
//   try {
//     const ctx = await requireRole("admin");
//     // ctx.supabase — the SSR client (RLS scoped to this user)
//     // ctx.userId  — auth.uid()
//     // ctx.accountId / ctx.role / ctx.account
//   } catch (err) {
//     return errorResponse(err); // see toErrorResponse() below
//   }
// ============================================================

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createClient } from '@/lib/supabase/server';
import { resolveVerifiedUser } from '@/lib/auth/verified-user';
import { toLanguageCode, type LanguageCode } from '@/lib/languages';
import {
  hasMinRole,
  hasMinOrgRole,
  isAccountRole,
  isOrgRole,
  type AccountRole,
  type OrgRole,
} from './roles';
import { contentPolicyMessage } from '@/lib/moderation/content-policy';
import { ListingHiddenError } from '@/lib/moderation/listing-hold';

// ------------------------------------------------------------
// Errors
//
// Custom classes so API routes can map a single `catch` to the
// right HTTP status without sprinkling 401/403 strings everywhere.
// ------------------------------------------------------------

export class UnauthorizedError extends Error {
  readonly status = 401 as const;
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends Error {
  readonly status = 403 as const;
  constructor(message = 'Forbidden') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

/**
 * The caller is signed in but has no usable profile row, so there is no
 * account to scope to. Carries the verified user id for the one route that
 * must still serve them: deleting the login itself.
 */
export class ProfileNotLinkedError extends ForbiddenError {
  constructor(readonly userId: string) {
    super('Profile is not linked to an account');
    this.name = 'ProfileNotLinkedError';
  }
}

/**
 * Thrown by `getCurrentAccount()` when the caller's account has been
 * archived by a super-admin (see supabase/migrations/113_account_archival.sql
 * and src/app/api/admin/organizations/[id]/route.ts). Distinct from
 * `ForbiddenError` so callers/clients can distinguish "you archived this
 * workspace" from an ordinary permissions failure if they ever need to.
 */
export class AccountArchivedError extends Error {
  readonly status = 403 as const;
  constructor(
    message = 'This workspace has been archived. Contact support to reactivate it.'
  ) {
    super(message);
    this.name = 'AccountArchivedError';
  }
}

export class UserFacingError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UserFacingError';
    this.status = status;
  }
}

/**
 * Convert one of the typed errors above (or anything else) into a
 * `NextResponse`. Routes can do:
 *
 *   } catch (err) {
 *     return toErrorResponse(err);
 *   }
 *
 * Unknown errors collapse to 500 with the generic message — we
 * never leak `err.message` for non-classified errors to keep
 * server internals out of the wire.
 */
export function toErrorResponse(err: unknown): NextResponse {
  if (
    err instanceof UnauthorizedError ||
    err instanceof ForbiddenError ||
    err instanceof UserFacingError ||
    err instanceof AccountArchivedError
  ) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  if (err instanceof ListingHiddenError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }

  const refused = contentPolicyMessage(err);
  if (refused) return NextResponse.json({ error: refused }, { status: 422 });

  // Handle common configuration/user-facing errors thrown as standard Error objects
  if (
    err instanceof Error &&
    (err.message.includes('Razorpay is not configured') ||
      err.message.includes('Stripe is not configured'))
  ) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  console.error('[toErrorResponse] uncategorized error:', err);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

// ------------------------------------------------------------
// Account context
// ------------------------------------------------------------

export interface AccountContext {
  /** Supabase SSR client, RLS scoped to the calling user. */
  supabase: SupabaseClient;
  /** `auth.uid()` for the caller. Always defined when this resolves. */
  userId: string;
  /** The caller's `profiles.id`, which is not always `auth.uid()`. Use it
   *  for every column that references `profiles(id)`. */
  profileId: string;
  /** Caller's account_id from their profile row. */
  accountId: string;
  /** Caller's role within their account. Kept in sync with `orgRole` by a
   *  DB trigger (migration 082) — safe for existing `requireRole()`
   *  callers, but new code should prefer `orgRole`. */
  role: AccountRole;
  /** Caller's org-hierarchy role (migration 082). Source of truth going
   *  forward — `role` above is the deprecated mirror. */
  orgRole: OrgRole;
  /** Caller's team, if any. Null for Org Managers (account-wide) and for
   *  any account still in Solo Mode (no teams created yet). */
  teamId: string | null;
  /** Legacy viewers share the org_agent role but retain this read-only
   *  capability flag. Mutation boundaries must check both values. */
  isReadOnly: boolean;
  /** The language this user selected for the authenticated app UI. */
  activeUiLanguage: LanguageCode;
  /** Lightweight account meta — id + name + outbound language default. */
  account: { id: string; name: string; defaultLanguage: LanguageCode };
}

/**
 * Resolve the caller's user + account + role in one round trip.
 *
 * Throws `UnauthorizedError` if there's no Supabase session.
 * Throws `ForbiddenError` if the profile is missing account
 * fields (shouldn't happen post-017 migration; defensive guard
 * against profile rows that pre-date the backfill or were
 * inserted by hand).
 *
 * Throws `AccountArchivedError` for an archived workspace unless the
 * caller passes `allowArchived`. Only DELETE /api/account/delete may:
 * archiving stops someone using the workspace, not leaving it.
 *
 * Use `requireRole(min)` instead when the route also needs a
 * minimum-role check — it's a thin wrapper over this.
 */
export async function getCurrentAccount({
  allowArchived = false,
}: { allowArchived?: boolean } = {}): Promise<AccountContext> {
  const supabase = await createClient();

  const { userId } = await resolveVerifiedUser(supabase.auth);
  if (!userId) {
    throw new UnauthorizedError();
  }

  // Selecting through the FK gives us the account name in one
  // query — `account:accounts!inner(id,name)` is Supabase's
  // explicit-join syntax. `!inner` so a NULL account_id (which
  // shouldn't exist) yields no row and trips the guard below
  // rather than silently returning a half-populated profile.
  const { data, error } = await supabase
    .from('profiles')
    .select(
      'id, account_id, account_role, org_role, team_id, is_read_only, active_ui_language, account:accounts!inner(id, name, status, default_language)'
    )
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('[getCurrentAccount] profile fetch error:', error);
    throw new ForbiddenError('Could not load account context');
  }
  if (!data || !data.account_id || !data.account_role || !data.account) {
    // Pre-migration profile, or a manual insert that skipped the
    // signup trigger. The user is authenticated but the app has
    // no way to scope their queries — treat as forbidden.
    throw new ProfileNotLinkedError(userId);
  }
  if (!isAccountRole(data.account_role)) {
    // The DB enum should make this impossible, but a future
    // migration that broadens the enum without updating TS would
    // hit this — surface it rather than silently widening.
    throw new ForbiddenError(`Unknown account role: ${data.account_role}`);
  }
  if (!isOrgRole(data.org_role)) {
    // Every profile row gets org_role backfilled + NOT NULL by
    // migration 082 — this should be unreachable post-migration.
    throw new ForbiddenError(`Unknown org role: ${data.org_role}`);
  }

  // Supabase's typed client returns related rows as an array even
  // for `!inner` single-record joins; normalise to a single object.
  const accountRow = Array.isArray(data.account)
    ? data.account[0]
    : data.account;

  // Hard block at the one chokepoint nearly every API route funnels
  // through — the read-only overlay in dashboard-shell.tsx is a UX nicety,
  // not a security boundary. Without this, an archived (dormant/expired)
  // account keeps full API access, and the WhatsApp webhook keeps
  // ingesting messages and burning credits indefinitely (see
  // processMessage() in webhook-handler.ts for the equivalent block on
  // that path, which doesn't go through getCurrentAccount at all).
  if (
    !allowArchived &&
    (accountRow as { status?: string }).status === 'archived'
  ) {
    throw new AccountArchivedError();
  }

  return {
    supabase,
    userId,
    profileId: data.id,
    accountId: data.account_id,
    role: data.account_role,
    orgRole: data.org_role,
    teamId: data.team_id ?? null,
    isReadOnly: data.is_read_only ?? false,
    activeUiLanguage: toLanguageCode(data.active_ui_language),
    account: {
      id: accountRow.id,
      name: accountRow.name,
      defaultLanguage: toLanguageCode(
        (accountRow as { default_language?: unknown }).default_language
      ),
    },
  };
}

/**
 * Resolve the caller's account context and enforce a minimum role.
 *
 * Throws `UnauthorizedError` / `ForbiddenError` as documented on
 * `getCurrentAccount`, plus `ForbiddenError("Insufficient role")`
 * when the caller is below `min`.
 */
export async function requireRole(min: AccountRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinRole(ctx.role, min)) {
    throw new ForbiddenError(
      `This action requires the '${min}' role or higher`
    );
  }
  return ctx;
}

/**
 * `requireRole` for a mutation. A legacy read-only member is stored as
 * an `agent` with `is_read_only`, so the role check alone would let
 * them write; every workspace mutation boundary refuses them here.
 */
export async function requireWriteRole(
  min: AccountRole
): Promise<AccountContext> {
  const ctx = await requireRole(min);
  if (ctx.isReadOnly) {
    throw new ForbiddenError('Read-only members cannot make changes.');
  }
  return ctx;
}

/**
 * Like `requireRole`, but against the org hierarchy (migration 082)
 * — the source of truth going forward. Use this in new code instead
 * of `requireRole`.
 *
 * Throws `UnauthorizedError` / `ForbiddenError` as documented on
 * `getCurrentAccount`, plus a `ForbiddenError` with a user-facing
 * message when the caller is below `min`.
 */
export async function requireOrgRole(min: OrgRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinOrgRole(ctx.orgRole, min)) {
    throw new ForbiddenError(
      min === 'org_manager'
        ? 'Only the Organization Manager can perform this action.'
        : `This action requires the '${min}' role or higher`
    );
  }
  return ctx;
}
