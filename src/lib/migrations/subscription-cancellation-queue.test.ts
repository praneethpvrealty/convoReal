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
