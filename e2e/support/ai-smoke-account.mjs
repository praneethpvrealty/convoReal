import { randomBytes } from 'node:crypto';

import {
  assertTestPhoneUnused,
  confirmTestWorkspace,
  findTestLogin,
  readRows,
} from './test-login.mjs';

const INVITE_PREFIX = 'daily-ai-smoke-';
const LEDGER_WINDOW = 200;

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

async function activateSubscription(admin, accountId) {
  const now = new Date();
  const values = {
    plan: 'solo_pro',
    status: 'active',
    billing_cycle: 'monthly',
    current_period_start: now.toISOString(),
    current_period_end: new Date(now.getTime() + 32 * 86_400_000).toISOString(),
    billing_currency: 'INR',
    billing_gateway: 'razorpay',
  };
  const updated = await readRows(
    admin
      .from('subscriptions')
      .update(values)
      .eq('account_id', accountId)
      .is('razorpay_subscription_id', null)
      .is('razorpay_customer_id', null)
      .select('account_id'),
    'the smoke subscription update'
  );
  if (updated.length > 0) return;
  const { error } = await admin
    .from('subscriptions')
    .insert({ account_id: accountId, ...values });
  if (error)
    throw new Error(`Could not configure smoke subscription: ${error.message}`);
}

export async function prepareSmokeAccount(admin, identity) {
  const password = `Smoke-${randomBytes(24).toString('base64url')}`;
  const prior = await findTestLogin(admin, identity);
  const user = prior ?? (await createSmokeUser(admin, identity, password));
  let workspace = await confirmTestWorkspace(admin, user.id, identity);

  if (prior) {
    const { data, error } = await admin.auth.admin.updateUserById(prior.id, {
      password,
    });
    if (error || data?.user?.id !== prior.id)
      throw new Error(
        `Could not rotate smoke password: ${error?.message ?? 'no user returned'}`
      );
    workspace = await confirmTestWorkspace(admin, prior.id, identity);
  }

  await activateSubscription(admin, workspace.id);
  return { userId: user.id, accountId: workspace.id, password };
}

async function latestLedgerRows(admin, accountId) {
  return readRows(
    admin
      .from('credit_transactions')
      .select('id, type, amount, ai_feature, description, balance_after')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(LEDGER_WINDOW),
    'the smoke ledger'
  );
}

export async function smokeLedgerSince(admin, accountId, before) {
  const rows = (await latestLedgerRows(admin, accountId)).filter(
    (row) => !before.has(row.id)
  );
  if (rows.length === LEDGER_WINDOW)
    throw new Error('Too many new smoke ledger rows to check');
  return rows;
}

export async function resetSmokeWallet(admin, identity, smoke, credits) {
  const wallets = await readRows(
    admin
      .from('credit_wallets')
      .select('id, updated_at')
      .eq('account_id', smoke.accountId),
    'the smoke wallet'
  );
  if (wallets.length !== 1 || !wallets[0].id || !wallets[0].updated_at)
    throw new Error('Could not reset smoke wallet: expected one wallet');
  const [wallet] = wallets;

  const workspace = await confirmTestWorkspace(admin, smoke.userId, identity);
  if (workspace.id !== smoke.accountId) {
    throw new Error('The smoke workspace changed during the run');
  }

  const updated = await readRows(
    admin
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
      .eq('id', wallet.id)
      .eq('account_id', workspace.id)
      .eq('updated_at', wallet.updated_at)
      .select('id'),
    'the smoke wallet reset'
  );
  if (updated.length !== 1 || updated[0].id !== wallet.id)
    throw new Error('The smoke wallet changed while it was being checked');

  const rows = await latestLedgerRows(admin, workspace.id);
  return new Set(rows.map((row) => row.id));
}
