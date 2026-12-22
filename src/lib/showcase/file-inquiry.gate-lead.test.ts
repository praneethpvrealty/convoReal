import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/contacts/find-or-create', () => ({
  findOrCreateContact: vi.fn(),
}));
vi.mock('@/lib/pulse/visitor-identity', () => ({
  attachIdentifiedSession: vi.fn(),
}));

import { markGateLead } from './file-inquiry';

function fakeAdmin() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const builder: Record<string, unknown> = {};
  for (const op of ['upsert', 'update', 'eq', 'gte'])
    builder[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      return builder;
    };
  builder.then = (resolve: (value: { error: null }) => void) =>
    resolve({ error: null });
  return {
    calls,
    admin: {
      from: (table: string) => {
        calls.push({ op: 'from', args: [table] });
        return builder;
      },
    } as unknown as SupabaseClient,
  };
}

describe('[PLS-013] a gate lead is marked on its own enquiry row', () => {
  it('names the gate as the source of the row the lead just produced, and of no older enquiry on that listing', async () => {
    const { admin, calls } = fakeAdmin();
    await markGateLead(admin, {
      accountId: 'acct-1',
      contactId: 'contact-1',
      propertyId: 'prop-1',
      source: 'Showcase gate',
    });

    expect(calls.filter((call) => call.op === 'from')).toEqual([
      { op: 'from', args: ['contact_property_inquiries'] },
      { op: 'from', args: ['contact_property_inquiries'] },
    ]);
    const upsert = calls.find((call) => call.op === 'upsert')!;
    expect(upsert.args[0]).toMatchObject({
      account_id: 'acct-1',
      contact_id: 'contact-1',
      property_id: 'prop-1',
      inquiry_source: 'Showcase gate',
    });
    expect(upsert.args[1]).toMatchObject({ ignoreDuplicates: true });

    expect(calls.find((call) => call.op === 'update')!.args[0]).toEqual({
      inquiry_source: 'Showcase gate',
    });
    const filters = calls
      .filter((call) => call.op === 'eq')
      .map((call) => call.args);
    expect(filters).toEqual(
      expect.arrayContaining([
        ['account_id', 'acct-1'],
        ['contact_id', 'contact-1'],
        ['property_id', 'prop-1'],
        ['inquiry_source', 'Stated interest'],
      ])
    );
    const fresh = calls.find((call) => call.op === 'gte')!.args;
    expect(fresh[0]).toBe('inquiry_date');
    expect(Date.now() - new Date(String(fresh[1])).getTime()).toBeLessThan(
      5 * 60_000
    );
  });
});
