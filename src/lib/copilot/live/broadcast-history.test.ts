import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { findLiveDelivery, findLiveSent } from './broadcast-history';

const NOW = new Date('2026-12-28T06:00:00Z');

function clientWith(tables: Record<string, unknown[]>) {
  const calls: Array<[string, string, unknown[]]> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: tables[table] ?? [], error: null }),
    };
    for (const method of [
      'select',
      'eq',
      'in',
      'gt',
      'neq',
      'order',
      'limit',
    ]) {
      builder[method] = (...args: unknown[]) => {
        calls.push([table, method, args]);
        return builder;
      };
    }
    return builder;
  });
  return { calls, client: { from } as unknown as SupabaseClient };
}

const broadcast = (id: string, name: string, said = '') => ({
  id,
  name,
  template_variables: { '3': { type: 'static', value: said } },
  created_at: '2026-12-25T06:00:00Z',
});
const got = (broadcast_id: string, contact_id: string, status: string) => ({
  broadcast_id,
  contact_id,
  status,
  personal_sent_at: null,
  contact: { name: contact_id, second_name: null, classification: 'Buyer' },
});

describe('findLiveDelivery', () => {
  it('[CPL-047] reads the marketing pause and the newest broadcast of each person, in bounded lists', async () => {
    const { client, calls } = clientWith({
      broadcasts: [{ id: 'new' }, { id: 'old' }],
      contacts: [
        {
          id: 'c1',
          whatsapp_marketing_suppressed_until: '2026-12-29T04:30:00Z',
        },
      ],
      broadcast_recipients: [
        got('old', 'c1', 'read'),
        got('new', 'c1', 'failed'),
        got('old', 'c2', 'failed'),
        got('new', 'c2', 'delivered'),
      ],
    });
    const ids = Array.from({ length: 150 }, (_, index) => `c${index}`);
    const found = await findLiveDelivery(
      { supabase: client, accountId: 'acct-1' },
      ids,
      NOW
    );
    expect(found.get('c1')).toMatchObject({
      missedLast: true,
      limit: { reason: expect.stringContaining('until 29 Dec') },
    });
    expect(found.has('c2')).toBe(false);
    for (const table of ['broadcasts', 'contacts']) {
      expect(calls).toContainEqual([table, 'eq', ['account_id', 'acct-1']]);
    }
    const lists = calls.flatMap(([table, method, args]) =>
      table === 'contacts' && method === 'in' ? [args[1] as string[]] : []
    );
    expect(lists.map((list) => list.length)).toEqual([100, 50]);
  });
});

describe('findLiveSent', () => {
  it('[CPL-047] finds broadcasts by name or message and keeps each person’s best outcome', async () => {
    const { client, calls } = clientWith({
      broadcasts: [
        broadcast('b1', 'December update', 'The Harbour View owner agreed'),
        broadcast('b2', 'Harbour View plot'),
        broadcast('b3', 'Meridian Park'),
      ],
      broadcast_recipients: [
        got('b1', 'c1', 'failed'),
        got('b2', 'c1', 'read'),
        got('b2', 'c2', 'failed'),
      ],
    });
    const sent = await findLiveSent(
      { supabase: client, accountId: 'acct-1' },
      'harbour view'
    );
    expect(sent.broadcasts.map(({ id }) => id)).toEqual(['b1', 'b2']);
    expect(
      sent.people.map(({ contactId, outcome }) => [contactId, outcome])
    ).toEqual([
      ['c1', 'arrived'],
      ['c2', 'failed'],
    ]);
    expect(calls).toContainEqual([
      'broadcast_recipients',
      'in',
      ['broadcast_id', ['b1', 'b2']],
    ]);
  });
});
