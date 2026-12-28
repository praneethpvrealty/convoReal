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

  it('records free copies already used before the check on flows starts, and no priced one', () => {
    const backfill = sql.search(
      /UPDATE public\.account_marketplace_items a\s+SET status = 'enabled'\s+FROM public\.flows f, public\.marketplace_items m\s+WHERE f\.id = a\.flow_id\s+AND m\.id = a\.marketplace_item_id\s+AND a\.status = 'provisioned'\s+AND m\.price_cents = 0\s+AND \(f\.status = 'active' OR f\.execution_count > 0\);/
    );
    expect(backfill).toBeGreaterThan(-1);
    expect(backfill).toBeLessThan(sql.indexOf('CREATE OR REPLACE TRIGGER'));
  });
});

describe('[MKT-004] a purchase survives its flow being re-created', () => {
  it('keeps the purchase, or the free use, when a deleted copy is made again', () => {
    expect(body('provision_marketplace_item_for_account')).toMatch(
      /WHEN purchased_at IS NOT NULL THEN 'purchased'\s+ELSE status\s+END/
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

describe('[MKT-005] a priced item is copied only for a workspace that bought it', () => {
  const provision = body('provision_marketplace_item_for_account');

  it('returns before any flow is made when the item is priced and unpaid', () => {
    const offer = provision.search(
      /IF v_item\.price_cents > 0 AND NOT v_entitled THEN[\s\S]*?RETURN v_existing\.id;\s+END IF;/
    );
    expect(offer).toBeGreaterThan(-1);
    expect(offer).toBeLessThan(provision.indexOf('INSERT INTO flows'));
  });

  it('counts a workspace with no record as unpaid', () => {
    expect(provision).toMatch(
      /v_entitled := COALESCE\(\s+v_existing\.status <> 'provisioned' OR v_existing\.purchased_at IS NOT NULL,\s+false\s+\);/
    );
  });

  it('locks the record, so two payment notices never make two copies', () => {
    expect(provision).toMatch(
      /marketplace_item_id = p_marketplace_item_id\s+FOR UPDATE;\s+IF v_existing\.flow_id IS NOT NULL THEN\s+RETURN v_existing\.id;/
    );
  });

  it('still delivers an item that was unpublished after the buyer paid', () => {
    expect(provision).toContain(
      'IF NOT v_item.published AND NOT v_entitled THEN'
    );
  });

  it('lets members read the steps of free published items only', () => {
    expect(sql).toMatch(
      /ALTER POLICY marketplace_item_nodes_select ON public\.marketplace_item_nodes[\s\S]*?\(mi\.published = true AND mi\.price_cents = 0\)/
    );
  });

  it('deletes nothing', () => {
    expect(sql).not.toMatch(/^\s*(DELETE|DROP|TRUNCATE)\b/im);
  });
});
