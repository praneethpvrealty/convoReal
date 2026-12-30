import { randomBytes } from 'node:crypto';

import {
  assertTestPhoneUnused,
  confirmTestWorkspace,
  findTestLogin,
} from './test-login.mjs';

const INVITE_PREFIX = 'daily-ai-smoke-';

export function smokeIdentity(env) {
  return {
    email: env.AI_SMOKE_EMAIL || 'daily-ai-smoke@convoreal.test',
    phone: env.AI_SMOKE_PHONE || '+919000000099',
    name: 'Daily AI Billing Smoke',
    invitePrefix: INVITE_PREFIX,
  };
}

async function createSmokeUser(admin, identity, password) {
  await assertTestPhoneUnused(admin, identity.phone);
  const invite = `${INVITE_PREFIX}${randomBytes(18).toString('base64url')}`;
  const { data: hash, error: hashError } = await admin.rpc('hash_beta_token', {
    p_token: invite,
  });
  if (hashError || !hash)
    throw new Error(
      `Could not create smoke invite: ${hashError?.message ?? 'empty hash'}`
    );

  const { error: inviteError } = await admin.from('beta_invites').insert({
    code: invite,
    token_hash: hash,
    label: 'Daily production AI billing smoke',
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  });
  if (inviteError)
    throw new Error(`Could not insert smoke invite: ${inviteError.message}`);

  const { data, error } = await admin.auth.admin.createUser({
    email: identity.email,
    password,
    email_confirm: true,
    phone: identity.phone,
    phone_confirm: true,
    user_metadata: {
      beta_invite: invite,
      full_name: identity.name,
    },
  });
  if (error || !data?.user)
    throw new Error(
      `Could not create smoke user: ${error?.message ?? 'no user returned'}`
    );
  return data.user;
}

export async function prepareSmokeAccount(admin, identity) {
  const password = `Smoke-${randomBytes(24).toString('base64url')}`;
  const prior = await findTestLogin(admin, identity);
  const user = prior ?? (await createSmokeUser(admin, identity, password));
  const workspace = await confirmTestWorkspace(admin, user.id, identity);

  if (prior) {
    const { data, error } = await admin.auth.admin.updateUserById(prior.id, {
      password,
    });
    if (error || data?.user?.id !== prior.id)
      throw new Error(
        `Could not rotate smoke password: ${error?.message ?? 'no user returned'}`
      );
  }

  const now = new Date();
  const { error: subscriptionError } = await admin.from('subscriptions').upsert(
    {
      account_id: workspace.id,
      plan: 'solo_pro',
      status: 'active',
      billing_cycle: 'monthly',
      current_period_start: now.toISOString(),
      current_period_end: new Date(
        now.getTime() + 32 * 86_400_000
      ).toISOString(),
      billing_currency: 'INR',
      billing_gateway: 'razorpay',
    },
    { onConflict: 'account_id' }
  );
  if (subscriptionError)
    throw new Error(
      `Could not configure smoke subscription: ${subscriptionError.message}`
    );

  return { userId: user.id, accountId: workspace.id, password };
}

export async function resetSmokeWallet(admin, identity, smoke, credits) {
  const workspace = await confirmTestWorkspace(admin, smoke.userId, identity);
  if (workspace.id !== smoke.accountId) {
    throw new Error('The smoke workspace changed during the run');
  }

  const { data: wallets, error: walletError } = await admin
    .from('credit_wallets')
    .update({
      monthly_credits: credits,
      bonus_credits: 0,
      referral_credits: 0,
      purchased_credits: 0,
      promo_credits: 0,
      pending_referral_credits: 0,
      total_credits: credits,
      monthly_reset_at: new Date(Date.now() + 32 * 86_400_000).toISOString(),
    })
    .eq('account_id', workspace.id)
    .select('account_id');
  if (walletError)
    throw new Error(`Could not reset smoke wallet: ${walletError.message}`);
  if (wallets?.length !== 1 || wallets[0].account_id !== workspace.id)
    throw new Error('Could not reset smoke wallet: expected one wallet');

  const { error: clearLedgerError } = await admin
    .from('credit_transactions')
    .delete()
    .eq('account_id', workspace.id);
  if (clearLedgerError)
    throw new Error(
      `Could not clear smoke ledger: ${clearLedgerError.message}`
    );
}
