import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(
    process.cwd(),
    'supabase/migrations/20261227122254_marketplace_paid_flows.sql'
  ),
  'utf8'
);

const body = (name: string) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('$$;', start));
};

describe('[MKT-003] a paid marketplace flow is turned on only after it is bought', () => {
  const guard = body('guard_marketplace_flow_activation');

  it('checks every flow that is being turned on, and no other change', () => {
    expect(sql).toMatch(
      /BEFORE UPDATE OF status ON public\.flows\s+FOR EACH ROW\s+WHEN \(NEW\.status = 'active' AND OLD\.status IS DISTINCT FROM 'active'\)/
    );
  });

  it('refuses an unpaid copy of a priced item with the code the route expects', () => {
    expect(guard).toContain("a.flow_id = NEW.id AND a.status = 'provisioned'");
    expect(guard).toMatch(
      /IF v_price > 0 THEN\s+RAISE EXCEPTION [^;]+USING ERRCODE = 'PT402';/
    );
  });

  it('records a free copy as enabled, so pricing the item later does not lock it', () => {
    expect(guard).toContain(
      "UPDATE account_marketplace_items SET status = 'enabled' WHERE id = v_copy_id;"
    );
  });
});

describe('[MKT-004] a purchase survives its flow being re-created', () => {
  it('keeps the purchase when a deleted copy is made again', () => {
    expect(body('provision_marketplace_item_for_account')).toMatch(
      /WHEN status = 'purchased' OR purchased_at IS NOT NULL THEN 'purchased'\s+ELSE 'provisioned'/
    );
  });

  it('restores purchases already lost before the check on flows starts', () => {
    const restore = sql.search(
      /UPDATE public\.account_marketplace_items\s+SET status = 'purchased'\s+WHERE status = 'provisioned' AND purchased_at IS NOT NULL;/
    );
    expect(restore).toBeGreaterThan(-1);
    expect(restore).toBeLessThan(sql.indexOf('CREATE OR REPLACE TRIGGER'));
  });
});
