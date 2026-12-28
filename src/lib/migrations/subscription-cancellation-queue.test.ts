import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');

const sql = readFileSync(
  join(
    DIR,
    readdirSync(DIR).find((name) =>
      name.endsWith('_subscription_cancellation_queue.sql')
    )!
  ),
  'utf8'
)
  .replace(/--.*$/gm, '')
  .replace(/\s+/g, ' ');

describe('[BIL-006] the queue of subscriptions deleted workspaces leave behind', () => {
  it('is written before the cascade, inside the delete, on every way of deleting', () => {
    expect(sql).toMatch(
      /BEFORE DELETE ON public\.accounts FOR EACH ROW EXECUTE FUNCTION public\.queue_subscription_cancellations\(\)/
    );
    expect(sql).toContain('FROM workspace_razorpay_subscriptions(OLD.id)');
  });

  it('outlives the workspace', () => {
    expect(sql).toContain('account_id UUID NOT NULL,');
    expect(sql).not.toMatch(/REFERENCES|ON DELETE/i);
  });

  it('covers the plan and every checkout, and no placeholder id', () => {
    expect(sql).toContain('SELECT s.razorpay_subscription_id AS id,');
    expect(sql).toContain("e.event_type = 'subscription_created'");
    expect(sql).toContain("NOT LIKE 'sub\\_mock\\_%'");
  });

  it('takes a plan as ending only if it was cancelled in the period it is in', () => {
    expect(sql).toContain(
      'WHEN s.canceled_at >= s.current_period_start THEN s.current_period_end END AS ends_at'
    );
  });

  it('reads the deleted workspace only, and lets the delete go ahead', () => {
    expect(sql).toContain(
      'FROM subscriptions s WHERE s.account_id = p_account_id UNION ALL'
    );
    expect(sql).toContain(
      'FROM subscription_events e WHERE e.account_id = p_account_id AND'
    );
    expect(sql).toMatch(/DO NOTHING; RETURN OLD; END;/);
    expect(sql).not.toContain('RETURN NULL');
  });

  it('can write the queue whoever deletes, and lets the server work it', () => {
    expect(sql).toMatch(
      /FUNCTION public\.queue_subscription_cancellations\(\) RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS/
    );
    expect(sql).toContain(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.subscription_cancellations TO service_role;'
    );
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.workspace_razorpay_subscriptions(UUID) TO service_role;'
    );
  });

  it('is closed to signed-in users', () => {
    expect(sql).toContain(
      'ALTER TABLE public.subscription_cancellations ENABLE ROW LEVEL SECURITY'
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
    for (const object of [
      'TABLE public.subscription_cancellations',
      'FUNCTION public.workspace_razorpay_subscriptions(UUID)',
      'FUNCTION public.queue_subscription_cancellations()',
    ]) {
      expect(sql).toContain(
        `REVOKE ALL ON ${object} FROM PUBLIC, anon, authenticated;`
      );
    }
  });
});
