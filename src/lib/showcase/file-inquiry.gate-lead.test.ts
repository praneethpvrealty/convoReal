import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/contacts/find-or-create', () => ({
  findOrCreateContact: vi.fn(),
}));
vi.mock('@/lib/pulse/visitor-identity', () => ({
  attachIdentifiedSession: vi.fn(),
}));

import { markGateLead } from './file-inquiry';

type Call = { table: string; op: string; args: unknown[] };

function fakeAdmin(
  listing: { id: string; title: string; property_code: string } | null,
  inserted: Array<{ id: string }> = [{ id: 'row-1' }]
) {
  const calls: Call[] = [];
  const admin = {
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      for (const op of ['select', 'upsert', 'update', 'eq'])
        builder[op] = (...args: unknown[]) => {
          calls.push({ table, op, args });
          return builder;
        };
      builder.maybeSingle = async () => ({ data: listing, error: null });
      builder.then = (
        resolve: (value: { data: typeof inserted; error: null }) => void
      ) => resolve({ data: inserted, error: null });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { admin, calls };
}

const LISTING = {
  id: 'prop-1',
  title: '3 BHK in Whitefield',
  property_code: 'PROP-1042',
};

const lead = {
  accountId: 'acct-1',
  contactId: 'contact-1',
  propertyId: 'prop-1',
  source: 'Showcase gate' as const,
};

describe('[PLS-013] a gate lead is marked on its own enquiry row', () => {
  it('files the enquiry under the gate source before the contact trigger can, and never overwrites a row already there', async () => {
    const { admin, calls } = fakeAdmin(LISTING);
    expect(await markGateLead(admin, lead)).toEqual({
      title: '3 BHK in Whitefield',
      propertyCode: 'PROP-1042',
    });

    const lookup = calls.filter(
      (call) => call.table === 'properties' && call.op === 'eq'
    );
    expect(lookup.map((call) => call.args)).toEqual([
      ['id', 'prop-1'],
      ['account_id', 'acct-1'],
    ]);

    const upsert = calls.find((call) => call.op === 'upsert')!;
    expect(upsert.table).toBe('contact_property_inquiries');
    expect(upsert.args[0]).toEqual({
      account_id: 'acct-1',
      contact_id: 'contact-1',
      property_id: 'prop-1',
      inquiry_source: 'Showcase gate',
    });
    expect(upsert.args[1]).toEqual({
      onConflict: 'contact_id,property_id',
      ignoreDuplicates: true,
    });
    expect(
      calls.some(
        (call) =>
          call.table === 'contact_property_inquiries' && call.op === 'update'
      )
    ).toBe(false);

    const order = calls.map((call) => `${call.table}.${call.op}`);
    expect(order.indexOf('contact_property_inquiries.upsert')).toBeLessThan(
      order.indexOf('contacts.update')
    );
    expect(
      calls.find((call) => call.table === 'contacts' && call.op === 'update')!
        .args[0]
    ).toEqual({ last_inquired_property_id: 'prop-1' });
    expect(
      calls
        .filter((call) => call.table === 'contacts' && call.op === 'eq')
        .map((call) => call.args)
    ).toEqual([
      ['id', 'contact-1'],
      ['account_id', 'acct-1'],
    ]);
  });

  it('writes no enquiry row for a listing that is not this account\u2019s', async () => {
    const { admin, calls } = fakeAdmin(null);
    expect(await markGateLead(admin, lead)).toBeNull();
    expect(calls.some((call) => call.op === 'upsert')).toBe(false);
  });

  it('[PLS-014] reports no new lead when the contact already had an enquiry on that listing', async () => {
    const { admin } = fakeAdmin(LISTING, []);
    expect(await markGateLead(admin, lead)).toBeNull();
  });
});
