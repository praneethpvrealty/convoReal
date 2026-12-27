// ============================================================
// Server-side plan gates — call inside API route handlers.
//
// Usage:
//   const ctx = await requireRole('agent');
//   const gate = await checkPlanLimit(ctx, 'contacts');
//   if (!gate.allowed) {
//     return Response.json({ error: gate.reason, upgradeRequired: gate.upgradeRequired }, { status: 402 });
//   }
//
// Always enforce server-side. Never trust client-side plan checks
// for write operations.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountContext } from '@/lib/auth/account';
import type { GatedFeature, GateResult, Plan, PlanLimits } from './types';
import {
  PLAN_CONFIG,
  PLAN_ORDER,
  planRank,
  upgradeRequiredFor,
} from './plan-config';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function startOfIstMonth(now = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS
  );
}

/** Fetch the effective plan limits for an account from the view. */
export async function getPlanLimits(ctx: AccountContext): Promise<PlanLimits> {
  const { data, error } = await ctx.supabase
    .from('account_plan_limits')
    .select('*')
    .eq('account_id', ctx.accountId)
    .single();

  if (error || !data) {
    // Default to Starter if the view row is missing (shouldn't happen)
    return {
      account_id: ctx.accountId,
      plan: 'starter',
      status: 'active',
      billing_cycle: null,
      current_period_end: null,
      extension_days: 0,
      effective_period_end: null,
      pending_plan: null,
      pending_plan_effective_at: null,
      max_users: 1,
      max_contacts: 150,
      max_properties: 50,
      max_broadcasts_per_month: 0,
      has_ai: false,
      has_teams: false,
      has_multi_number: false,
      has_api_access: false,
      has_branded_showcase: false,
      has_custom_subdomain: false,
    };
  }
  return data as PlanLimits;
}

/**
 * Check whether this account is allowed to perform a gated action.
 *
 * For count-based limits (contacts, properties, users) the current count
 * is read inside this function so the caller doesn't need to pass it.
 *
 * `adding` is how many messages a broadcast is about to send; only the
 * 'broadcasts' limit reads it.
 */
export async function checkPlanLimit(
  ctx: AccountContext,
  feature: GatedFeature,
  adding = 1
): Promise<GateResult> {
  const limits = await getPlanLimits(ctx);
  const plan = limits.plan as Plan;

  switch (feature) {
    case 'ai': {
      if (!limits.has_ai) {
        return {
          allowed: false,
          reason: 'AI features require Solo Pro or higher',
          upgradeRequired: upgradeRequiredFor('ai', plan) ?? 'solo_pro',
        };
      }
      return { allowed: true };
    }

    case 'teams': {
      if (!limits.has_teams) {
        return {
          allowed: false,
          reason: 'Team features require the Team plan or higher',
          upgradeRequired: upgradeRequiredFor('teams', plan) ?? 'team',
        };
      }
      return { allowed: true };
    }

    case 'multi_number': {
      if (!limits.has_multi_number) {
        return {
          allowed: false,
          reason: 'Multi-number WhatsApp is available on the Agency plan',
          upgradeRequired: 'agency',
        };
      }
      return { allowed: true };
    }

    case 'api_access': {
      if (!limits.has_api_access) {
        return {
          allowed: false,
          reason: 'API access requires the Agency plan',
          upgradeRequired: 'agency',
        };
      }
      return { allowed: true };
    }

    case 'branded_showcase': {
      if (!limits.has_branded_showcase) {
        return {
          allowed: false,
          reason: 'Branded showcase requires Solo Pro or higher',
          upgradeRequired:
            upgradeRequiredFor('branded_showcase', plan) ?? 'solo_pro',
        };
      }
      return { allowed: true };
    }

    case 'meta_ads': {
      // Meta Ads (Click-to-WhatsApp campaigns) is a paid-plan feature.
      // Reuses the same underlying "paid plan" flag as AI (has_ai =
      // plan is not Starter) — no separate DB column needed — with an
      // ads-specific message.
      if (!limits.has_ai) {
        return {
          allowed: false,
          reason: 'Meta Ads requires Solo Pro or higher',
          upgradeRequired: upgradeRequiredFor('ai', plan) ?? 'solo_pro',
        };
      }
      return { allowed: true };
    }

    case 'contacts': {
      const limit = limits.max_contacts;
      if (limit >= 999999) return { allowed: true };

      const { count, error } = await ctx.supabase
        .from('contacts')
        .select('*', { count: 'exact', head: true })
        .eq('account_id', ctx.accountId);

      if (error) return { allowed: true }; // fail open for counts

      const current = count ?? 0;
      if (current >= limit) {
        return {
          allowed: false,
          currentCount: current,
          limit,
          reason: `You've reached the ${limit} contact limit on the ${PLAN_CONFIG[plan].name} plan`,
          upgradeRequired: upgradeRequiredFor('contacts', plan) ?? 'solo_pro',
        };
      }
      return { allowed: true, currentCount: current, limit };
    }

    case 'properties': {
      const limit = limits.max_properties;
      if (limit >= 999999) return { allowed: true };

      const { count, error } = await ctx.supabase
        .from('properties')
        .select('*', { count: 'exact', head: true })
        .eq('account_id', ctx.accountId);

      if (error) return { allowed: true };

      const current = count ?? 0;
      if (current >= limit) {
        return {
          allowed: false,
          currentCount: current,
          limit,
          reason: `You've reached the ${limit} property limit on the ${PLAN_CONFIG[plan].name} plan`,
          upgradeRequired: upgradeRequiredFor('properties', plan) ?? 'solo_pro',
        };
      }
      return { allowed: true, currentCount: current, limit };
    }

    case 'users': {
      const limit = limits.max_users;
      if (limit >= 999999) return { allowed: true };

      const { count, error } = await ctx.supabase
        .from('profiles')
        .select('*', { count: 'exact', head: true })
        .eq('account_id', ctx.accountId);

      if (error) return { allowed: true };

      const current = count ?? 0;
      if (current >= limit) {
        return {
          allowed: false,
          currentCount: current,
          limit,
          reason: `You've reached the ${limit} user limit on the ${PLAN_CONFIG[plan].name} plan`,
          upgradeRequired: upgradeRequiredFor('teams', plan) ?? 'team',
        };
      }
      return { allowed: true, currentCount: current, limit };
    }

    case 'broadcasts': {
      const limit = limits.max_broadcasts_per_month;
      if (limit === 0) {
        return {
          allowed: false,
          limit,
          reason:
            'Broadcasts are part of the Solo Pro plan and higher. Upgrade in Settings → Billing to send them.',
          upgradeRequired: 'solo_pro',
        };
      }

      const since = startOfIstMonth().toISOString();
      const { count, error } = await ctx.supabase
        .from('broadcast_recipients')
        .select('id, broadcasts!inner(id)', { count: 'exact', head: true })
        .eq('broadcasts.account_id', ctx.accountId)
        .neq('status', 'failed')
        .or(
          `sent_at.gte."${since}",and(sent_at.is.null,created_at.gte."${since}")`
        );

      if (error) {
        console.error('[checkPlanLimit] broadcast count failed:', error);
        return { allowed: true };
      }

      const current = count ?? 0;
      if (current + adding <= limit) {
        return { allowed: true, currentCount: current, limit };
      }
      const left = Math.max(0, limit - current);
      const cap = `${limit.toLocaleString('en-IN')} broadcast messages a month`;
      const next = PLAN_ORDER[planRank(plan) + 1];
      const wayOut = next
        ? 'upgrade in Settings → Billing'
        : 'contact us for a higher limit';
      return {
        allowed: false,
        currentCount: current,
        limit,
        reason:
          left === 0
            ? `You have used all ${cap} in your ${PLAN_CONFIG[plan].name} plan. Wait for the 1st, or ${wayOut}.`
            : `This needs ${adding.toLocaleString('en-IN')} messages, but only ${left.toLocaleString('en-IN')} of the ${cap} in your ${PLAN_CONFIG[plan].name} plan are left. Choose fewer people, or ${wayOut}.`,
        upgradeRequired: next,
      };
    }
  }
}

/**
 * Property-limit check for callers that don't have an `AccountContext`
 * (webhook/background workers running under the service-role key —
 * the WhatsApp "List My Property" intake, for one). Mirrors the
 * 'properties' case of `checkPlanLimit` exactly, just parameterized on
 * a raw client + accountId instead of a request-scoped ctx.
 */
export async function checkAccountPropertyLimit(
  supabase: SupabaseClient,
  accountId: string
): Promise<{ limitReached: boolean; limit: number; currentCount: number }> {
  const { data: limits } = await supabase
    .from('account_plan_limits')
    .select('max_properties')
    .eq('account_id', accountId)
    .maybeSingle();

  const limit =
    (limits as { max_properties: number } | null)?.max_properties ?? 50;
  if (limit >= 999999) return { limitReached: false, limit, currentCount: 0 };

  const { count } = await supabase
    .from('properties')
    .select('*', { count: 'exact', head: true })
    .eq('account_id', accountId);

  const currentCount = count ?? 0;
  return { limitReached: currentCount >= limit, limit, currentCount };
}

/** Convenience: throw a 402 Response when a gate fails. */
export function gateResponse(gate: GateResult): Response {
  return Response.json(
    {
      error: gate.reason ?? 'Plan limit reached',
      upgradeRequired: gate.upgradeRequired,
      currentCount: gate.currentCount,
      limit: gate.limit,
    },
    { status: 402 }
  );
}

/**
 * Whether an account's plan includes API access, read through a
 * service-role client.
 *
 * `checkPlanLimit` needs an `AccountContext` — a signed-in staff user
 * with an RLS-scoped client. The /api/v1 surface has neither: its
 * caller is an API key, and its client is service-role. This is the
 * same `account_plan_limits` view behind the same `has_api_access`
 * column, reached the only way that path can reach it.
 *
 * Checked on every v1 request rather than only at key creation,
 * because a plan can change after a key is issued. Gating creation
 * alone would let an account subscribe for one month, mint a key, and
 * keep API access forever.
 *
 * Fails CLOSED: an unreadable row denies access rather than granting
 * it. A read failure here is a database problem, not an entitlement.
 */
export async function accountHasApiAccess(
  db: SupabaseClient,
  accountId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('account_plan_limits')
    .select('has_api_access')
    .eq('account_id', accountId)
    .maybeSingle();

  if (error) {
    console.error('[accountHasApiAccess] plan lookup error:', error);
    return false;
  }
  return Boolean((data as { has_api_access?: boolean } | null)?.has_api_access);
}

/**
 * The plan an account is on, read through a service-role client for
 * the paths that have no request context — the WhatsApp intake bot
 * sizes a walkthrough against it before uploading.
 */
export async function getAccountPlan(
  supabase: SupabaseClient,
  accountId: string
): Promise<Plan> {
  const { data, error } = await supabase
    .from('account_plan_limits')
    .select('plan')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return ((data as { plan: Plan } | null)?.plan ?? 'starter') as Plan;
}
