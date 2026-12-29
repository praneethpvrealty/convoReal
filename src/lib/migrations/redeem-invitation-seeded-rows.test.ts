import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PIPELINE_NAME,
  SPEC_DEFAULT_STAGES,
} from '@/lib/pipelines/default-stages';

const DIR = join(process.cwd(), 'supabase/migrations');

function latestBody(functionName: string): string {
  const definition = new RegExp(
    `CREATE OR REPLACE FUNCTION (?:public\\.)?${functionName}\\(`,
    'i'
  );
  const files = readdirSync(DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort(
      (a, b) =>
        Number(a.slice(0, a.indexOf('_'))) - Number(b.slice(0, b.indexOf('_')))
    );
  for (const file of files.reverse()) {
    const sql = readFileSync(join(DIR, file), 'utf8');
    const start = sql.search(definition);
    if (start === -1) continue;
    return sql.slice(start, sql.indexOf('$$;', start));
  }
  throw new Error(`${functionName} is not defined in any migration`);
}

const redeem = latestBody('redeem_invitation');
const holdsData = latestBody('account_holds_user_data');

describe('[ACC-021] an invitee with only system-seeded rows can join', () => {
  it('leaves the decision to account_holds_user_data, not a table list of its own', () => {
    expect(redeem).toContain(
      'IF account_holds_user_data(v_old_account_id) THEN'
    );
    expect(redeem).not.toContain('message_templates');
  });

  it('ignores a template only while it is as the sign-up trigger created it', () => {
    expect(holdsData).toMatch(
      /FROM message_templates t\s+WHERE t\.account_id = p_account_id\s+AND \(t\.created_at IS DISTINCT FROM v_created_at\s+OR t\.updated_at IS DISTINCT FROM t\.created_at\)/
    );
  });

  it('ignores a flow only while it is an unedited marketplace draft', () => {
    expect(holdsData).toMatch(
      /f\.updated_at <> f\.created_at\s+OR NOT EXISTS \(\s+SELECT 1 FROM account_marketplace_items i\s+WHERE i\.flow_id = f\.id/
    );
    expect(holdsData).toContain(
      "i.status <> 'provisioned' OR i.razorpay_order_id IS NOT NULL"
    );
  });

  it('recognises exactly the default board the app seeds', () => {
    expect(holdsData).toContain(`p.name <> '${DEFAULT_PIPELINE_NAME}'`);
    const listed = holdsData.slice(
      holdsData.indexOf('IS DISTINCT FROM ARRAY['),
      holdsData.indexOf('])')
    );
    const stages = [...listed.matchAll(/'((?:[^']|'')+)'/g)].map((match) =>
      match[1].replace(/''/g, "'")
    );
    expect(stages).toEqual(
      SPEC_DEFAULT_STAGES.map((s) => `${s.name}|${s.color}|${s.stage_type}`)
    );
  });
});

describe('[ACC-021] a workspace with user data is never deleted', () => {
  it('checks every table whose rows go with the account, except a fixed list', () => {
    expect(holdsData).toContain("c.confrelid = 'public.accounts'::regclass");
    expect(holdsData).toContain("c.confdeltype <> 'n'");
    const excluded = holdsData.slice(
      holdsData.indexOf('r.relname NOT IN ('),
      holdsData.indexOf('LOOP')
    );
    expect(
      [...excluded.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]).sort()
    ).toEqual([
      'account_marketplace_items',
      'agent_task_digest_log',
      'copilot_events',
      'copilot_live_results',
      'copilot_unmet_requests',
      'credit_transactions',
      'credit_wallets',
      'flows',
      'journey_stages',
      'message_templates',
      'notification_devices',
      'notifications',
      'pipelines',
      'profiles',
      'showcase_events',
      'subscriptions',
    ]);
  });

  it('counts a paid plan and purchased credits as data', () => {
    expect(holdsData).toContain("s.plan <> 'starter'");
    expect(holdsData).toContain('w.purchased_credits > 0');
    expect(holdsData).toContain("c.type = 'purchase'");
  });

  it('locks the old account, then refuses teammates and data, before deleting it', () => {
    const steps = [
      /WHERE p\.user_id = v_caller_id\s+FOR UPDATE;/,
      /FROM profiles\s+WHERE account_id = v_old_account_id AND user_id <> v_caller_id/,
      /IF account_holds_user_data\(v_old_account_id\) THEN/,
      /UPDATE profiles\s+SET account_id = v_inv\.account_id/,
      /DELETE FROM accounts WHERE id = v_old_account_id;/,
    ].map((step) => redeem.search(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('moves the registered phones to the new team before the delete', () => {
    const move = redeem.search(
      /UPDATE notification_devices\s+SET account_id = v_inv\.account_id\s+WHERE user_id = v_caller_id AND account_id = v_old_account_id;/
    );
    expect(move).toBeGreaterThan(-1);
    expect(move).toBeLessThan(
      redeem.indexOf('DELETE FROM accounts WHERE id = v_old_account_id;')
    );
  });

  it('keeps the check out of reach of the browser', () => {
    const file = readdirSync(DIR).find((name) =>
      name.endsWith('_redeem_invitation_ignores_seeded_rows.sql')
    )!;
    expect(readFileSync(join(DIR, file), 'utf8')).toContain(
      'REVOKE ALL ON FUNCTION public.account_holds_user_data(UUID) FROM PUBLIC, anon, authenticated;'
    );
  });
});
