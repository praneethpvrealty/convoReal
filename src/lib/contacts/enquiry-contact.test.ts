import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memorySupabase } from '@/test/memory-supabase';
import { findEnquiryContact } from './enquiry-contact';

const PHONES = ['+919313858423', '919313858423'];
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  account_id: 'acc',
  phone: PHONES[0],
  is_merged: false,
  ...extra,
});
const find = (contacts: Record<string, unknown>[]) =>
  findEnquiryContact(
    memorySupabase({ contacts }) as unknown as SupabaseClient,
    'acc',
    PHONES
  );

describe('[INB-049] the contact a portal enquiry belongs to', () => {
  it('is the surviving row when a merge left another on the same number', async () => {
    const found = await find([
      row('loser', { is_merged: true, merged_into_id: 'winner' }),
      row('winner', {
        phone: PHONES[1],
        is_dead: true,
        dead_reason: 'stop_alerts',
      }),
    ]);
    expect(found).toMatchObject({ id: 'winner', dead_reason: 'stop_alerts' });
  });

  it('follows a merge to a winner on another number', async () => {
    const found = await find([
      row('loser', { is_merged: true, merged_into_id: 'winner' }),
      row('winner', { phone: '+910000000000' }),
    ]);
    expect(found?.id).toBe('winner');
  });

  it('[INB-075] follows a chain of merges to the contact that survived', async () => {
    const found = await find([
      row('first', { is_merged: true, merged_into_id: 'second' }),
      row('second', {
        phone: '+910000000000',
        is_merged: true,
        merged_into_id: 'last',
      }),
      row('last', { phone: '+911111111111' }),
    ]);
    expect(found?.id).toBe('last');
  });

  it('prefers the duplicate that must not be messaged', async () => {
    const found = await find([
      row('live'),
      row('stopped', { is_dead: true, dead_reason: 'stop_alerts' }),
    ]);
    expect(found?.id).toBe('stopped');
  });

  it('never crosses accounts', async () => {
    expect(await find([row('x', { account_id: 'other' })])).toBeNull();
  });

  it('throws on a failed lookup instead of reporting no contact', async () => {
    const chain: Record<string, unknown> = {};
    for (const key of ['from', 'select', 'eq', 'or']) chain[key] = () => chain;
    chain.order = async () => ({ data: null, error: { message: 'down' } });
    await expect(
      findEnquiryContact(chain as unknown as SupabaseClient, 'acc', PHONES)
    ).rejects.toThrow('down');
  });
});
