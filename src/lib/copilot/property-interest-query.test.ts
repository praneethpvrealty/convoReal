import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findCopilotInterestAudience,
  findCopilotPropertyInterest,
} from './property-interest-query';
import {
  parsePropertyInterestQuestion,
  type PropertyInterestQuery,
} from './property-interest';

const NOW = new Date('2026-10-10T06:00:00Z');
const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROPERTY_ID = '22222222-2222-4222-8222-222222222222';

interface TableStub {
  rows: unknown[];
  calls: Array<[string, unknown[]]>;
}

function clientWith(tables: Record<string, unknown[]>, rpcRows: unknown[]) {
  const stubs = new Map<string, TableStub>();
  const from = vi.fn((table: string) => {
    const stub: TableStub = { rows: tables[table] ?? [], calls: [] };
    stubs.set(table, stub);
    const builder: Record<string, unknown> = {};
    const chain = (name: string) =>
      vi.fn((...args: unknown[]) => {
        stub.calls.push([name, args]);
        return builder;
      });
    for (const name of [
      'select',
      'eq',
      'is',
      'or',
      'in',
      'ilike',
      'order',
      'limit',
    ]) {
      builder[name] = chain(name);
    }
    builder.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: stub.rows, error: null }).then(resolve);
    return builder;
  });
  const rpc = vi.fn().mockResolvedValue({ data: rpcRows, error: null });
  return { client: { from, rpc } as unknown as SupabaseClient, rpc, stubs };
}

const interestRow = {
  property_id: PROPERTY_ID,
  property_title: 'Prime Corner Commercial Plot for Sale',
  property_code: 'PROP-1023',
  contact_id: '11111111-1111-4111-8111-111111111111',
  name: 'Ramesh',
  second_name: null,
  company: null,
  classification: 'Buyer',
  enquired: true,
  views_count: '2',
  shortlisted: false,
  visited: false,
  liked: false,
  interested: true,
  journey_stage: 'Shortlist',
  journey_status: 'dropped',
  last_at: '2026-10-08T10:00:00Z',
  conversation_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  total: '5',
};

describe('findCopilotPropertyInterest', () => {
  it('[CPL-004] resolves the owner by name, their listings, then asks the account-scoped function', async () => {
    const { client, rpc, stubs } = clientWith(
      {
        contacts: [
          {
            id: OWNER_ID,
            name: 'Adithi',
            second_name: null,
            company: null,
            classification: 'Owner',
          },
        ],
        properties: [
          {
            id: PROPERTY_ID,
            title: 'Prime Corner Commercial Plot for Sale',
            property_code: 'PROP-1023',
            owner: { name: 'Adithi', second_name: null },
          },
        ],
        conversations: [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }],
      },
      [interestRow]
    );
    const query = parsePropertyInterestQuestion(
      "List out all the buyers who had showed interest in Adithi's property",
      [],
      NOW
    )!;

    const result = await findCopilotPropertyInterest(
      { supabase: client, accountId: 'acct-1' },
      query
    );

    expect(stubs.get('contacts')?.calls).toContainEqual([
      'ilike',
      ['copilot_search_text', '%adithi%'],
    ]);
    expect(stubs.get('contacts')?.calls).toContainEqual([
      'eq',
      ['account_id', 'acct-1'],
    ]);
    expect(stubs.get('properties')?.calls).toContainEqual([
      'in',
      ['owner_contact_id', [OWNER_ID]],
    ]);
    expect(stubs.get('properties')?.calls).toContainEqual([
      'or',
      ['listing_source.is.null,listing_source.neq.agent'],
    ]);
    expect(stubs.get('properties')?.calls).toContainEqual([
      'eq',
      ['account_id', 'acct-1'],
    ]);
    expect(rpc).toHaveBeenCalledWith('copilot_property_interest_v5', {
      p_account_id: 'acct-1',
      p_property_ids: [PROPERTY_ID],
      p_contact_ids: [],
      p_since: null,
      p_signal: 'any',
      p_limit: 10,
      p_roles: [],
    });
    expect(result.properties).toEqual([
      {
        id: PROPERTY_ID,
        title: 'Prime Corner Commercial Plot for Sale',
        code: 'PROP-1023',
        ownerName: 'Adithi',
      },
    ]);
    expect(result.total).toBe(5);
    expect(result.matches[0]).toMatchObject({
      contactId: '11111111-1111-4111-8111-111111111111',
      label: 'Ramesh',
      enquired: true,
      viewsCount: 2,
      interested: true,
      journeyStage: 'Shortlist',
      journeyStatus: 'dropped',
      conversationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });
    expect(stubs.get('conversations')?.calls).toContainEqual([
      'eq',
      ['account_id', 'acct-1'],
    ]);
    expect(stubs.get('conversations')?.calls).toContainEqual([
      'in',
      ['id', ['cccccccc-cccc-4ccc-8ccc-cccccccccccc']],
    ]);
  });

  it('[CPL-004] drops a thread the caller cannot read under the conversations policy, and skips the lookup when no row has one', async () => {
    const hidden = clientWith({ conversations: [] }, [interestRow]);
    const hiddenResult = await findCopilotPropertyInterest(
      { supabase: hidden.client, accountId: 'acct-1' },
      parsePropertyInterestQuestion('who enquired today', [], NOW)!
    );
    expect(hiddenResult.matches[0]?.conversationId).toBeNull();
    expect(hidden.stubs.get('conversations')?.calls).toContainEqual([
      'in',
      ['id', ['cccccccc-cccc-4ccc-8ccc-cccccccccccc']],
    ]);

    const none = clientWith({}, [{ ...interestRow, conversation_id: null }]);
    const noneResult = await findCopilotPropertyInterest(
      { supabase: none.client, accountId: 'acct-1' },
      parsePropertyInterestQuestion('who enquired today', [], NOW)!
    );
    expect(noneResult.matches[0]?.conversationId).toBeNull();
    expect(none.stubs.has('conversations')).toBe(false);
  });

  it('[CPL-004] returns no matches without a database call when no listing is found', async () => {
    const { client, rpc } = clientWith({ contacts: [], properties: [] }, []);
    const result = await findCopilotPropertyInterest(
      { supabase: client, accountId: 'acct-1' },
      parsePropertyInterestQuestion("who enquired about Zara's flat", [], NOW)!
    );
    expect(result).toEqual({
      properties: [],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('[CPL-004] passes the window alone for "who enquired today"', async () => {
    const { client, rpc } = clientWith({}, [interestRow]);
    const query = parsePropertyInterestQuestion('who enquired today', [], NOW)!;
    const result = await findCopilotPropertyInterest(
      { supabase: client, accountId: 'acct-1' },
      query
    );
    expect(rpc).toHaveBeenCalledWith('copilot_property_interest_v5', {
      p_account_id: 'acct-1',
      p_property_ids: [],
      p_contact_ids: [],
      p_since: '2026-10-09T18:30:00.000Z',
      p_signal: 'enquired',
      p_limit: 6,
      p_roles: [],
    });
    expect(result.matches).toHaveLength(1);
  });

  it('[CPL-004] resolves the contact for the reverse question and surfaces the function error', async () => {
    const { client, rpc } = clientWith(
      {
        contacts: [
          {
            id: 'c1',
            name: 'Ramesh Kumar',
            second_name: null,
            company: null,
            classification: 'Buyer',
          },
        ],
      },
      []
    );
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(
      findCopilotPropertyInterest(
        { supabase: client, accountId: 'acct-1' },
        parsePropertyInterestQuestion(
          'what properties did Ramesh enquire about',
          [],
          NOW
        )!
      )
    ).rejects.toThrow('boom');
    expect(rpc).toHaveBeenCalledWith(
      'copilot_property_interest_v5',
      expect.objectContaining({
        p_property_ids: [],
        p_contact_ids: ['c1'],
        p_signal: 'enquired',
      })
    );
  });

  it('[CPL-004] falls back to the listing that matches all but one spoken word', async () => {
    const groups: string[][] = [];
    const closestRow = {
      id: PROPERTY_ID,
      title: '1200 sqft plot in Duo South County Layout',
      property_code: 'PROP-2888',
      owner: null,
      copilot_search_text:
        'prop-2888 1200 sqft plot in duo south county layout electronic city',
    };
    const otherRow = {
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Flat in Electronic City',
      property_code: 'PROP-9',
      owner: null,
      copilot_search_text: 'prop-9 flat in electronic city south',
    };
    const rows = [otherRow, closestRow];
    const from = vi.fn(() => {
      const words: string[] = [];
      const builder: Record<string, unknown> = {};
      for (const name of ['select', 'eq', 'is', 'in', 'or', 'order', 'limit']) {
        builder[name] = vi.fn(() => builder);
      }
      builder.ilike = vi.fn((_column: string, pattern: string) => {
        words.push(pattern.replace(/%/g, ''));
        return builder;
      });
      builder.then = (resolve: (value: unknown) => unknown) => {
        groups.push([...words]);
        return Promise.resolve({
          data: rows.filter((row) =>
            words.every((word) => row.copilot_search_text.includes(word))
          ),
          error: null,
        }).then(resolve);
      };
      return builder;
    });
    const rpc = vi.fn().mockResolvedValue({ data: [interestRow], error: null });
    const client = { from, rpc } as unknown as SupabaseClient;

    const result = await findCopilotPropertyInterest(
      { supabase: client, accountId: 'acct-1' },
      parsePropertyInterestQuestion(
        'Which contacts are interested in Duo DLF City South?',
        [],
        NOW
      )!
    );

    expect(groups).toContainEqual(['duo', 'city', 'south']);
    expect(groups).not.toContainEqual(['dlf']);
    expect(result.closest).toBe(true);
    expect(result.properties.map((property) => property.id)).toEqual([
      PROPERTY_ID,
    ]);
    expect(rpc).toHaveBeenCalledWith(
      'copilot_property_interest_v5',
      expect.objectContaining({ p_property_ids: [PROPERTY_ID] })
    );
  });

  it('[CPL-004] finds no closest listing when two or more spoken words are missing', async () => {
    const from = vi.fn(() => {
      const builder: Record<string, unknown> = {};
      for (const name of [
        'select',
        'eq',
        'is',
        'in',
        'or',
        'ilike',
        'order',
        'limit',
      ]) {
        builder[name] = vi.fn(() => builder);
      }
      builder.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return builder;
    });
    const rpc = vi.fn();
    const result = await findCopilotPropertyInterest(
      {
        supabase: { from, rpc } as unknown as SupabaseClient,
        accountId: 'acct-1',
      },
      parsePropertyInterestQuestion(
        'Which contacts are interested in Zara Gardens Phase?',
        [],
        NOW
      )!
    );
    expect(result.properties).toEqual([]);
    expect(result.closest).toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('[CPL-004] reads a whole project and returns the longer list when asked for everyone', async () => {
    const query = parsePropertyInterestQuestion(
      'List me out all the buyers of the project Meridian Park. Thank you.',
      [],
      NOW
    )!;
    const { client, rpc, stubs } = clientWith(
      {
        properties: [
          {
            id: PROPERTY_ID,
            title: '3 BHK Flat in Meridian Park',
            property_code: 'PROP-2987',
            owner: null,
          },
        ],
        conversations: [],
      },
      [interestRow]
    );

    await findCopilotPropertyInterest(
      { supabase: client, accountId: 'acct-1' },
      query
    );

    const calls = stubs.get('properties')?.calls ?? [];
    expect(calls.filter(([name]) => name === 'ilike')).toEqual([
      ['ilike', ['copilot_search_text', '%meridian%']],
      ['ilike', ['copilot_search_text', '%park%']],
    ]);
    expect(calls).toContainEqual(['limit', [12]]);
    expect(rpc).toHaveBeenCalledWith(
      'copilot_property_interest_v5',
      expect.objectContaining({ p_limit: 10 })
    );
  });
});

describe('findCopilotInterestAudience', () => {
  const query: PropertyInterestQuery = {
    direction: 'contacts',
    propertyIds: [PROPERTY_ID],
    ownerContactIds: [],
    ownerName: null,
    propertyProbe: null,
    contactIds: [],
    contactName: null,
    signal: 'any',
    since: null,
    sinceLabel: null,
    across: false,
  };

  it('[CPL-029] reads everyone who showed interest, up to 500, from the account-scoped function', async () => {
    const { client, rpc } = clientWith(
      {
        properties: [
          {
            id: PROPERTY_ID,
            title: 'Plot in Duo South County',
            property_code: 'PROP-2888',
            owner: null,
          },
        ],
      },
      [
        { contact_id: 'c1', total: '17' },
        { contact_id: 'c2', total: '17' },
        { contact_id: 'c1', total: '17' },
      ]
    );
    const audience = await findCopilotInterestAudience(
      { supabase: client, accountId: 'acct-1' },
      query
    );
    expect(rpc).toHaveBeenCalledWith('copilot_property_interest_v5', {
      p_account_id: 'acct-1',
      p_property_ids: [PROPERTY_ID],
      p_contact_ids: [],
      p_since: null,
      p_signal: 'any',
      p_limit: 500,
      p_roles: [],
    });
    expect(audience.matches.map((match) => match.contactId)).toEqual([
      'c1',
      'c2',
      'c1',
    ]);
    expect(audience.total).toBe(17);
  });

  it('[CPL-029] keeps every listing the interest answer covered, not only the first five', async () => {
    const ids = Array.from(
      { length: 8 },
      (_, index) => `22222222-2222-4222-8222-22222222220${index}`
    );
    const { client, rpc, stubs } = clientWith(
      {
        properties: ids.map((id, index) => ({
          id,
          title: `Meridian Park ${index + 1}`,
          property_code: `PROP-${index + 1}`,
          owner: null,
        })),
      },
      [{ contact_id: 'c1', total: '1' }]
    );
    await findCopilotInterestAudience(
      { supabase: client, accountId: 'acct-1' },
      { ...query, propertyIds: ids }
    );
    expect(stubs.get('properties')?.calls).toContainEqual(['in', ['id', ids]]);
    expect(stubs.get('properties')?.calls).toContainEqual([
      'eq',
      ['account_id', 'acct-1'],
    ]);
    expect(rpc).toHaveBeenCalledWith(
      'copilot_property_interest_v5',
      expect.objectContaining({ p_property_ids: ids })
    );
  });

  it('[CPL-029] reaches no one when the listing is not in the account', async () => {
    const { client, rpc } = clientWith({ properties: [] }, []);
    expect(
      await findCopilotInterestAudience(
        { supabase: client, accountId: 'acct-1' },
        query
      )
    ).toEqual({ properties: [], matches: [], total: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });
});
