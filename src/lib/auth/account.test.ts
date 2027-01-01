import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression coverage for the archived-account block in
 * getCurrentAccount() — the single chokepoint nearly every API route
 * funnels through. Without this, an archived (dormant/expired) account
 * keeps full API access even though the dashboard shows a read-only
 * overlay (see src/app/(dashboard)/dashboard-shell.tsx).
 */

const h = vi.hoisted(() => ({
  state: {
    user: { id: 'user-1' } as { id: string } | null,
    profile: null as Record<string, unknown> | null,
    getUserCalls: 0,
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({
      auth: {
        getClaims: () =>
          Promise.resolve({
            data: h.state.user ? { claims: { sub: h.state.user.id } } : null,
            error: h.state.user ? null : new Error('no session'),
          }),
        getUser: () => {
          h.state.getUserCalls++;
          return Promise.resolve({
            data: { user: h.state.user },
            error: h.state.user ? null : new Error('no session'),
          });
        },
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: h.state.profile, error: null }),
          }),
        }),
      }),
    }),
}));

const activeProfile = {
  id: 'profile-1',
  account_id: 'acc-1',
  account_role: 'owner',
  org_role: 'org_manager',
  team_id: null,
  is_read_only: false,
  active_ui_language: 'en',
  account: { id: 'acc-1', name: 'Acme Realty', status: 'active' },
};

const archivedProfile = {
  ...activeProfile,
  account: { id: 'acc-1', name: 'Acme Realty', status: 'archived' },
};

let getCurrentAccount: typeof import('./account').getCurrentAccount;
let requireOrgRole: typeof import('./account').requireOrgRole;
let requireRole: typeof import('./account').requireRole;
let requireWriteRole: typeof import('./account').requireWriteRole;
let AccountArchivedError: typeof import('./account').AccountArchivedError;
let ForbiddenError: typeof import('./account').ForbiddenError;
let toErrorResponse: typeof import('./account').toErrorResponse;
let UnauthorizedError: typeof import('./account').UnauthorizedError;

beforeEach(async () => {
  h.state.user = { id: 'user-1' };
  h.state.profile = activeProfile;
  h.state.getUserCalls = 0;
  vi.resetModules();
  ({
    getCurrentAccount,
    requireOrgRole,
    requireRole,
    requireWriteRole,
    AccountArchivedError,
    ForbiddenError,
    toErrorResponse,
    UnauthorizedError,
  } = await import('./account'));
});

describe('getCurrentAccount — archived account block', () => {
  it('[ACC-012] resolves the caller from verified claims without a GoTrue getUser call', async () => {
    const ctx = await getCurrentAccount();
    expect(ctx.userId).toBe('user-1');
    expect(h.state.getUserCalls).toBe(0);
  });

  it('[ACC-012] rejects a caller whose token does not verify', async () => {
    h.state.user = null;
    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(h.state.getUserCalls).toBe(0);
  });

  it('resolves normally for an active account', async () => {
    const ctx = await getCurrentAccount();
    expect(ctx.accountId).toBe('acc-1');
    expect(ctx.account.name).toBe('Acme Realty');
    expect(ctx.isReadOnly).toBe(false);
    expect(ctx.activeUiLanguage).toBe('en');
  });

  it('returns the profile id separately from the auth user id, for columns that reference profiles(id)', async () => {
    const ctx = await getCurrentAccount();
    expect(ctx.userId).toBe('user-1');
    expect(ctx.profileId).toBe('profile-1');
  });

  it('returns the active UI language with an English fallback', async () => {
    h.state.profile = { ...activeProfile, active_ui_language: 'hi' };
    await expect(getCurrentAccount()).resolves.toMatchObject({
      activeUiLanguage: 'hi',
    });

    h.state.profile = { ...activeProfile, active_ui_language: null };
    await expect(getCurrentAccount()).resolves.toMatchObject({
      activeUiLanguage: 'en',
    });
  });

  it('surfaces the legacy read-only capability independently of org role', async () => {
    h.state.profile = {
      ...activeProfile,
      account_role: 'agent',
      org_role: 'org_agent',
      is_read_only: true,
    };
    const ctx = await getCurrentAccount();
    expect(ctx.orgRole).toBe('org_agent');
    expect(ctx.isReadOnly).toBe(true);
  });

  it('throws AccountArchivedError for an archived account', async () => {
    h.state.profile = archivedProfile;
    await expect(getCurrentAccount()).rejects.toBeInstanceOf(
      AccountArchivedError
    );
  });

  it('never returns a context for an archived account (no accidental fallthrough)', async () => {
    h.state.profile = archivedProfile;
    await expect(getCurrentAccount()).rejects.toThrow(/archived/i);
  });

  it('still throws UnauthorizedError first when there is no session, before touching status', async () => {
    h.state.user = null;
    h.state.profile = archivedProfile;
    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe('[ACC-029] only account deletion serves an archived workspace', () => {
  it('[ACC-029] resolves an archived owner for a caller that asks for it', async () => {
    h.state.profile = archivedProfile;
    await expect(
      getCurrentAccount({ allowArchived: true })
    ).resolves.toMatchObject({ accountId: 'acc-1', role: 'owner' });
  });

  it('[ACC-029] refuses an archived owner everywhere else', async () => {
    h.state.profile = archivedProfile;
    for (const resolve of [
      () => getCurrentAccount(),
      () => getCurrentAccount({}),
      () => requireRole('viewer'),
      () => requireWriteRole('viewer'),
      () => requireOrgRole('org_agent'),
    ]) {
      await expect(resolve()).rejects.toBeInstanceOf(AccountArchivedError);
    }
  });

  it('[ACC-029] is asked for by the account deletion route alone', () => {
    const src = join(process.cwd(), 'src');
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => /(?<!\.test)\.tsx?$/.test(file))
      .filter((file) =>
        readFileSync(join(src, file), 'utf8').includes('allowArchived')
      );
    expect(users.sort()).toEqual([
      'app/api/account/delete/route.ts',
      'lib/auth/account.ts',
    ]);
  });
});

describe('requireOrgRole — org-hierarchy guard', () => {
  it('resolves for a caller at exactly the minimum role', async () => {
    const ctx = await requireOrgRole('org_manager');
    expect(ctx.orgRole).toBe('org_manager');
  });

  it('resolves for a caller above the minimum role', async () => {
    const ctx = await requireOrgRole('org_agent');
    expect(ctx.orgRole).toBe('org_manager');
  });

  it('throws ForbiddenError for a caller below the minimum role', async () => {
    h.state.profile = {
      ...activeProfile,
      account_role: 'agent',
      org_role: 'org_agent',
    };
    await expect(requireOrgRole('org_manager')).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });

  it('names the Organization Manager in the org_manager rejection message', async () => {
    h.state.profile = {
      ...activeProfile,
      account_role: 'admin',
      org_role: 'org_leader',
    };
    await expect(requireOrgRole('org_manager')).rejects.toThrow(
      /Organization Manager/
    );
  });

  it('throws UnauthorizedError before the role check when there is no session', async () => {
    h.state.user = null;
    await expect(requireOrgRole('org_manager')).rejects.toBeInstanceOf(
      UnauthorizedError
    );
  });
});

describe('toErrorResponse — AccountArchivedError mapping', () => {
  it('maps to a 403 with the archived-workspace message', async () => {
    const res = toErrorResponse(new AccountArchivedError());
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/archived/i);
  });
});

describe('toErrorResponse, a hidden listing', () => {
  it('[SAF-005] answers 409 with the reason and a code', async () => {
    const { ListingHiddenError } =
      await import('@/lib/moderation/listing-hold');
    const res = toErrorResponse(new ListingHiddenError());
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error:
        'ConvoReal has hidden this listing after a report, so it cannot be sent. Contact support to ask for a review.',
      code: 'LISTING_HIDDEN',
    });
  });
});
