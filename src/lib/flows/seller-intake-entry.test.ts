import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { findSellerIntakeIntro, isAtSellerMenu } from './seller-intake-entry';

function database(run: { flow_id: string; current_node_key: string } | null) {
  const nodes = [
    { flow_id: 'A', node_key: 'sell', config: { intro_text: 'From A' } },
    { flow_id: 'B', node_key: 'sell', config: { intro_text: 'From B' } },
  ];
  return {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const rows = () =>
        table === 'flow_nodes'
          ? nodes
          : run && (!filters.flow_id || filters.flow_id === run.flow_id)
            ? [run]
            : [];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data:
            table === 'flow_runs'
              ? (rows()[0] ?? null)
              : { config: { buttons: [{ next_node_key: 'sell' }] } },
        }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: rows(), error: null }).then(resolve),
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

describe('[INB-076] the listing step comes from the flow the contact is in', () => {
  it("uses the contact's own flow when several take listings", async () => {
    const db = database({ flow_id: 'B', current_node_key: 'welcome' });
    const entry = await findSellerIntakeIntro(db, 'acc-1', 'c-1');
    expect(entry).toMatchObject({ text: 'From B', flowId: 'B' });
    if (!entry.available) throw new Error('unavailable');
    await expect(isAtSellerMenu(db, 'acc-1', 'c-1', entry)).resolves.toBe(true);
  });

  it('falls back to the oldest one for a contact in no flow', async () => {
    const db = database(null);
    const entry = await findSellerIntakeIntro(db, 'acc-1', 'c-1');
    expect(entry).toMatchObject({ text: 'From A', flowId: 'A' });
  });
});
