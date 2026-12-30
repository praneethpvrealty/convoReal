import { describe, expect, it, vi } from 'vitest';
import { LIVE_ENTITIES, describeLiveEntities } from './catalog';
import { findLiveRecords, liveSearchTerms } from './records';

function fakeSupabase(rows: Record<string, unknown>[], count = rows.length) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of [
    'select',
    'eq',
    'is',
    'or',
    'ilike',
    'gte',
    'lte',
    'in',
    'order',
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.limit = (...args: unknown[]) => {
    calls.push(['limit', ...args]);
    return Promise.resolve({ data: rows, error: null, count });
  };
  const rpc = vi.fn(async () => ({
    data: rows.map((row) => ({
      id: row.id,
      matched: ['tag'],
      total: rows.length,
    })),
    error: null,
  }));
  return {
    calls,
    rpc,
    client: { from: vi.fn(() => builder), rpc } as never,
  };
}

describe('Helper Live records', () => {
  it('[CPL-020] keeps distinctive words and drops filler from a search', () => {
    expect(
      liveSearchTerms('buyers of the Meridian Park, a project in Whitefield')
    ).toEqual(['buyers', 'meridian', 'park', 'project', 'whitefield']);
    expect(liveSearchTerms(undefined)).toEqual([]);
  });

  it('[CPL-020] scopes every read to the account and never selects a phone number or email', async () => {
    for (const entity of LIVE_ENTITIES) {
      expect(entity.select).not.toMatch(
        /phone|email|whatsapp_number|access_token/i
      );
    }
    const fake = fakeSupabase([
      { id: 'c1', name: 'Asha', classification: 'Buyer' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'contacts', text: 'Meridian Park', filters: { nonsense: 'x' } }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.rpc).toHaveBeenCalledWith(
      'copilot_live_text_search',
      expect.objectContaining({
        p_account_id: 'acct-1',
        p_entity: 'contacts',
        p_terms: ['meridian', 'park'],
      })
    );
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'id', ['c1']]);
    expect(result.records[0]).toMatchObject({
      id: 'c1',
      title: 'Asha',
      navigateTo: '/contacts?contactId=c1',
      matched: ['tag'],
    });
    expect(result.ignored).toEqual(['nonsense']);
  });

  it('[CPL-020] refuses a record kind outside the catalogue and caps the list at 25', async () => {
    const fake = fakeSupabase([]);
    expect(
      await findLiveRecords(
        { supabase: fake.client, accountId: 'a' },
        { entity: 'profiles' }
      )
    ).toEqual({ error: 'There is no record kind "profiles".' });
    await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'deals', limit: 500 }
    );
    expect(fake.calls).toContainEqual(['limit', 25]);
  });

  it('[CPL-020] keeps a calendar-day filter on a date column free of a time zone shift', async () => {
    const fake = fakeSupabase([]);
    await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      {
        entity: 'deals',
        filters: {
          expected_close: { from: '2026-12-21', to: '2026-12-31' },
          created: { from: '2026-12-21' },
        },
      }
    );
    expect(fake.calls).toContainEqual([
      'gte',
      'expected_close_date',
      '2026-12-21',
    ]);
    expect(fake.calls).toContainEqual([
      'lte',
      'expected_close_date',
      '2026-12-31',
    ]);
    expect(fake.calls).toContainEqual([
      'gte',
      'created_at',
      '2026-12-20T18:30:00.000Z',
    ]);
  });

  it('[CPL-020] says so when a filter ran over only the newest 100 text matches', async () => {
    const fake = fakeSupabase([{ id: 'c1', name: 'Asha' }]);
    fake.rpc.mockResolvedValueOnce({
      data: [{ id: 'c1', matched: ['area'], total: 240 }],
      error: null,
    });
    const filtered = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      {
        entity: 'contacts',
        text: 'whitefield',
        filters: { temperature: 'hot' },
      }
    );
    expect('error' in filtered ? null : filtered.partial).toBe(true);

    fake.rpc.mockResolvedValueOnce({
      data: [{ id: 'c1', matched: ['area'], total: 240 }],
      error: null,
    });
    const plain = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'contacts', text: 'whitefield' }
    );
    expect('error' in plain ? null : [plain.partial, plain.total]).toEqual([
      false,
      240,
    ]);
  });

  it('[CPL-020] does not count records the list hides when the search matched more than it read', async () => {
    const fake = fakeSupabase([{ id: 'v1' }], 60);
    fake.rpc.mockResolvedValueOnce({
      data: Array.from({ length: 100 }, (_, index) => ({
        id: `v${index + 1}`,
        matched: ['last message'],
        total: 240,
      })),
      error: null,
    });
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'a' },
      { entity: 'conversations', text: '3bhk' }
    );
    expect('error' in result ? null : [result.total, result.partial]).toEqual([
      200,
      true,
    ]);
  });

  it('[CPL-020] describes every record kind to the model', () => {
    const text = describeLiveEntities();
    for (const entity of LIVE_ENTITIES)
      expect(text).toContain(`- ${entity.key}:`);
    expect(LIVE_ENTITIES.map((entity) => entity.key)).toEqual([
      'contacts',
      'properties',
      'deals',
      'events',
      'tasks',
      'conversations',
      'broadcasts',
      'liaisons',
      'automations',
    ]);
  });

  it('[CPL-027] re-reads the list on screen by id inside the account, in its order', async () => {
    const fake = fakeSupabase([
      { id: 'c2', name: 'Bala' },
      { id: 'c1', name: 'Asha' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'contacts', ids: ['c1', 'c2', 'gone'] }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.calls).toContainEqual(['in', 'id', ['c1', 'c2', 'gone']]);
    expect(result.records.map((record) => record.title)).toEqual([
      'Asha',
      'Bala',
    ]);
  });

  it('[CPL-053] finds a listing by its site number and area', async () => {
    const fake = fakeSupabase([
      {
        id: 'p1',
        title: 'Corner plot',
        unit_no: '27',
        location: 'H.B.R. Layout',
      },
      { id: 'p2', title: 'Site No. 27', location: 'Whitefield' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'properties', text: 'site number 27 HBR Layout' }
    );
    if ('error' in result) throw new Error(result.error);
    expect(fake.calls).toContainEqual(['in', 'id', ['p1']]);
    expect(fake.calls).toContainEqual(['eq', 'account_id', 'acct-1']);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(result.missingUnit).toBeUndefined();
  });

  it('[CPL-053] says when no listing has that number', async () => {
    const fake = fakeSupabase([
      { id: 'p2', title: 'Site No. 28', location: 'Whitefield' },
    ]);
    const result = await findLiveRecords(
      { supabase: fake.client, accountId: 'acct-1' },
      { entity: 'properties', text: 'site number 27 HBR Layout' }
    );
    expect('error' in result ? null : result.missingUnit).toBe('27');
    expect(fake.rpc).toHaveBeenCalled();
  });
});
