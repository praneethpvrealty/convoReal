// ============================================================
// Wallet bootstrap — safety net for account-creation paths that
// bypass handle_new_user()'s wallet bootstrap (migration 088), e.g.
// remove_account_member's "spin up a fresh personal account" branch.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { addMonths } from 'date-fns';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  isDatedToTermEnd,
  refillWithinPaidTerm,
  type PaidTerm,
} from './monthly-reset';
import type { CreditWallet } from './types';

function generateReferralCode(seed: string): string {
  const clean = seed.replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = (clean + 'XXXX').slice(0, 4);
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return prefix + suffix;
}

/**
 * Idempotent get-or-create for a credit wallet. Every credit-engine
 * entry point (grant/burn/referral) calls this first so an account
 * created via a path that doesn't run handle_new_user()'s wallet
 * bootstrap still works.
 */
export async function getOrCreateWallet(
  accountId: string,
  // Accepted for call-site compatibility but intentionally ignored: wallet
  // bootstrap must run as service-role to bypass RLS on credit_wallets.
  // Callers therefore must only pass a server-trusted accountId, never
  // user-supplied input, since RLS no longer scopes this to one account.
  client?: SupabaseClient
): Promise<CreditWallet> {
  const supabase = supabaseAdmin();
  if (client) {
    // Suppress lint warning for unused parameter while preserving signature compatibility
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('credit_wallets')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();

  if (fetchErr) {
    throw new Error(`[getOrCreateWallet] fetch failed: ${fetchErr.message}`);
  }

  let wallet = existing as CreditWallet | null;

  if (!wallet) {
    // Insert with ON CONFLICT DO NOTHING semantics via upsert, then
    // re-select — avoids a race if two calls create concurrently.
    const referralCode = generateReferralCode(accountId);
    const { error: insertErr } = await supabase
      .from('credit_wallets')
      .upsert(
        { account_id: accountId, referral_code: referralCode },
        { onConflict: 'account_id', ignoreDuplicates: true }
      );

    if (insertErr) {
      throw new Error(
        `[getOrCreateWallet] insert failed: ${insertErr.message}`
      );
    }

    const { data: created, error: reselectErr } = await supabase
      .from('credit_wallets')
      .select('*')
      .eq('account_id', accountId)
      .single();

    if (reselectErr || !created) {
      throw new Error(
        `[getOrCreateWallet] reselect failed: ${reselectErr?.message ?? 'no row'}`
      );
    }

    wallet = created as CreditWallet;
  }

  // Lazy monthly refill, for the plans no monthly charge refills: Starter,
  // and a quarterly or annual plan inside the term it has paid for.
  const now = new Date();
  const resetAt = wallet.monthly_reset_at;
  const overdue = !resetAt || new Date(resetAt) <= now;
  if (overdue || isDatedToTermEnd(resetAt, now)) {
    const { data: subscription, error: subscriptionErr } = await supabase
      .from('subscriptions')
      .select('plan, billing_cycle, current_period_start, current_period_end')
      .eq('account_id', accountId)
      .maybeSingle();
    if (subscriptionErr) {
      console.error(
        '[getOrCreateWallet] Plan lookup failed:',
        subscriptionErr.message
      );
      return wallet;
    }

    const starterRefill = overdue
      ? { amount: 100, resetAt: addMonths(now, 1).toISOString() }
      : null;
    const refill =
      !subscription || subscription.plan === 'starter'
        ? starterRefill
        : refillWithinPaidTerm(subscription as PaidTerm, now, overdue);

    if (refill) {
      const { error: rpcErr } = await supabase.rpc(
        'grant_subscription_credits_tx',
        {
          p_account_id: accountId,
          p_monthly_amount: refill.amount,
          p_bonus_delta: 0,
          p_reset_at: refill.resetAt,
        }
      );

      if (!rpcErr) {
        // Re-fetch the updated wallet
        const { data: updatedWallet } = await supabase
          .from('credit_wallets')
          .select('*')
          .eq('account_id', accountId)
          .single();
        if (updatedWallet) {
          wallet = updatedWallet as CreditWallet;
        }
      } else {
        console.error('[getOrCreateWallet] Lazy reset failed:', rpcErr);
      }
    }
  }

  return wallet;
}
