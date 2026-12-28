import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { findLivePeople, findLiveUnreached } from './people-query';

const NOW = new Date('2026-12-25T06:00:00Z');

function clientWith(tables: Record<string, unknown>) {
  const calls: Array<[string, string, unknown[]]> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'in', 'order', 'limit']) {
      builder[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        return builder;
      };
    }
    builder.maybeSingle = () => builder;
    builder.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: tables[table] ?? null, error: null }).then(
        resolve
      );
    return builder;
  });
  return { calls, client: { from } as unknown as SupabaseClient };
}

describe('findLivePeople', () => {
  it('[CPL-043] reads what decides whether each person gets a message', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'c1',
          name: 'Tarini',
          second_name: 'Rao',
          phone: '+919800000001',
          classification: 'Agent',
          do_not_contact: true,
          said_stop: null,
          updates_off: false,
          is_dead: false,
          is_archived: true,
          turned_down: true,
          bulk_only: true,
          named_in: null,
        },
      ],
      error: null,
    });
    const ctx = {
      supabase: { rpc } as unknown as SupabaseClient,
      accountId: 'acct-1',
    };
    const query = {
      contactIds: ['c1'],
      propertyIds: ['p1'],
      phrases: ['Meridian Park'],
    };
    expect(await findLivePeople(ctx, query)).toEqual([
      {
        id: 'c1',
        name: 'Tarini Rao',
        phone: '+919800000001',
        role: 'Agent',
        doNotContact: true,
        saidStop: false,
        updatesOff: false,
        closed: true,
        turnedDown: true,
        bulkOnly: true,
        namedIn: [],
      },
    ]);
    expect(rpc).toHaveBeenCalledWith('copilot_live_people', {
      p_account_id: 'acct-1',
      p_contact_ids: ['c1'],
      p_property_ids: ['p1'],
      p_phrases: ['Meridian Park'],
    });
    expect(await findLivePeople(ctx, { ...query, contactIds: [] })).toEqual([]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('findLiveUnreached', () => {
  const recipient = (contact_id: string | null, over = {}) => ({
    contact_id,
    error_message: null,
    retry_after: null,
    personal_sent_at: null,
    ...over,
  });

  it('[CPL-044] lists who one of the account’s broadcasts did not reach and what it said', async () => {
    const { client, calls } = clientWith({
      broadcasts: {
        id: 'b1',
        name: 'Harbour View update',
        template_name: 'agency_update_notice',
        template_language: 'en',
        template_variables: { '3': { type: 'static', value: 'Agreed.' } },
        total_recipients: 34,
      },
      broadcast_recipients: [
        recipient('c1', { error_message: '[Error 131049] limit' }),
        recipient('c2', { error_message: 'Message undeliverable' }),
        recipient('c3', { personal_sent_at: '2026-12-25T05:00:00Z' }),
        recipient(null),
      ],
      message_templates: { body_text: 'Hi {{1}}: {{3}}' },
    });
    expect(
      await findLiveUnreached(
        { supabase: client, accountId: 'acct-1' },
        'b1',
        NOW
      )
    ).toEqual({
      id: 'b1',
      name: 'Harbour View update',
      message: 'Agreed.',
      total: 34,
      followedUp: 1,
      people: [
        {
          contactId: 'c1',
          strength: 'strong',
          reason: 'WhatsApp marketing limit',
          warning: expect.stringContaining('only if they are expecting it'),
        },
        {
          contactId: 'c2',
          strength: 'strong',
          reason: 'WhatsApp cannot reach this number',
          blocked: 'number',
        },
      ],
    });
    expect(calls).toContainEqual([
      'broadcasts',
      'eq',
      ['account_id', 'acct-1'],
    ]);
    expect(calls).toContainEqual([
      'broadcast_recipients',
      'in',
      ['status', ['failed', 'rate_limited']],
    ]);
  });

  it('[CPL-045] marks everyone WhatsApp is limiting, from the row and from the contact’s standing pause', async () => {
    const { client, calls } = clientWith({
      broadcasts: {
        id: 'b1',
        name: 'Harbour View update',
        template_name: 'agency_update_notice',
        template_language: 'en',
        template_variables: { '3': { type: 'static', value: 'Agreed.' } },
        total_recipients: 5,
      },
      broadcast_recipients: [
        recipient('c1', { status: 'rate_limited' }),
        recipient('c2', {
          status: 'failed',
          error_message: 'Template parameter missing',
          contact: {
            whatsapp_marketing_suppressed_until: '2026-12-26T04:30:00Z',
          },
        }),
        recipient('c3', {
          status: 'failed',
          error_message: 'Template parameter missing',
          contact: [
            { whatsapp_marketing_suppressed_until: '2026-12-24T04:30:00Z' },
          ],
        }),
        recipient('c4', { status: 'failed' }),
      ],
      message_templates: { body_text: 'Hi {{1}}: {{3}}' },
    });
    const missed = await findLiveUnreached(
      { supabase: client, accountId: 'acct-1' },
      'b1',
      NOW
    );
    expect(missed?.people.map(({ blocked }) => blocked)).toEqual([
      'limit',
      undefined,
      undefined,
      'unknown',
    ]);
    expect(missed?.people.map(({ warning }) => !!warning)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(
      calls.find(
        ([table, step]) => table === 'broadcast_recipients' && step === 'select'
      )?.[2]
    ).toEqual([
      expect.stringMatching(
        /status.*contact:contacts\(whatsapp_marketing_suppressed_until\)/
      ),
    ]);
  });

  it('[CPL-044] finds nothing for a broadcast of another account', async () => {
    const { client, calls } = clientWith({});
    expect(
      await findLiveUnreached({ supabase: client, accountId: 'acct-1' }, 'b9')
    ).toBeNull();
    expect(calls.some(([table]) => table === 'broadcast_recipients')).toBe(
      false
    );
  });
});
