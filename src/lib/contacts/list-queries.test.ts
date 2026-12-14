import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TypedSupabaseClient } from '@/lib/supabase/database';

import { CONTACT_SORTS } from './contact-sorts';
import { CONTACT_LIST_COLUMNS } from './list-columns';
import { NARROWED_TALLY_CAP } from './narrowed-tally';
import {
  CONTACT_LIST_SELECT,
  CONTACTS_LOAD_TIMEOUT_MS,
  CONTACTS_PAGE_SIZE,
  isContactListNarrowed,
  loadContactTabCounts,
  loadInterestCounts,
  loadContactsPage,
  loadNarrowedTabCounts,
  resolveContactNarrowing,
  withContactsDeadline,
  type ContactListParams,
} from './list-queries';

interface Call {
  table: string;
  method: string;
  args: unknown[];
}

interface TableResult {
  data: unknown;
  count?: number | null;
  error?: unknown;
}

const LISTABLE = 'contacts_listable';
const LISTABLE_TAGGED = 'contacts_listable_tagged';
const LISTABLE_INTERESTED = 'contacts_listable_interested_any';
const UNIT_MATCHES = 'contacts_interest_unit_matches';
const TAG_ID = '11111111-2222-4333-8444-555555555555';

const CHAIN_METHODS = [
  'select',
  'eq',
  'not',
  'in',
  'or',
  'lte',
  'order',
  'range',
  'limit',
  'contains',
  'ilike',
];

function stubDb(
  results: Record<string, TableResult>,
  tabCounts: Record<string, number> | null
) {
  const calls: Call[] = [];
  const rpcs: { fn: string; args: unknown; options?: unknown }[] = [];
  const from = (table: string) => {
    const result = results[
      table === LISTABLE_TAGGED || table === LISTABLE_INTERESTED
        ? LISTABLE
        : table
    ] ?? { data: [] };
    const chain: Record<string, unknown> = {};
    for (const method of CHAIN_METHODS) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      };
    }
    chain.then = (
      resolve: (value: unknown) => unknown,
      reject: (reason: unknown) => unknown
    ) =>
      Promise.resolve({
        data: result.data,
        count: result.count ?? null,
        error: result.error ?? null,
      }).then(resolve, reject);
    return chain;
  };
  const rpc = (fn: string, args: unknown, options?: unknown) => {
    rpcs.push({ fn, args, options });
    if (
      fn === LISTABLE ||
      fn === LISTABLE_TAGGED ||
      fn === LISTABLE_INTERESTED ||
      fn === UNIT_MATCHES
    )
      return from(fn);
    return { maybeSingle: async () => ({ data: tabCounts, error: null }) };
  };
  return { db: { from, rpc } as unknown as TypedSupabaseClient, calls, rpcs };
}

const baseParams: ContactListParams = {
  accountId: 'acct-1',
  page: 2,
  tab: 'active',
  sort: 'created_desc',
  search: '',
  classification: 'All',
  tag: 'All',
  minBudget: 'All',
  maxBudget: 'All',
  areas: [],
  areaVariants: [],
  interestProperties: [],
  interestProjects: [],
};

const TAB_COUNTS = {
  active: 40,
  pending_review: 3,
  favorites: 2,
  transacted: 1,
  market_active: 5,
  archived: 6,
};

const on = (calls: Call[], table: string) =>
  calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args]);

describe('loadContactsPage', () => {
  it('[CTM-022] loads an active-tab page, its exact count and its tag ids in one contacts_listable request', async () => {
    const { db, calls, rpcs } = stubDb(
      {
        [LISTABLE]: {
          data: [
            {
              id: 'c1',
              contact_tags: [{ tag_id: 't1' }, { tag_id: 't2' }],
            },
            { id: 'c2', contact_tags: [] },
          ],
          count: 57,
        },
      },
      TAB_COUNTS
    );
    const areaOptions = vi.fn(async () => []);

    const page = await loadContactsPage(db, baseParams, areaOptions);

    expect(rpcs).toEqual([
      {
        fn: LISTABLE,
        args: { p_account_id: 'acct-1' },
        options: { count: 'exact' },
      },
    ]);
    const list = on(calls, LISTABLE);
    expect(list).toContainEqual(['select', CONTACT_LIST_SELECT]);
    expect(list).toContainEqual(['eq', 'is_archived', false]);
    expect(list).toContainEqual(['eq', 'status', 'active']);
    expect(list).toContainEqual(['order', 'created_at', { ascending: false }]);
    expect(list).toContainEqual([
      'range',
      2 * CONTACTS_PAGE_SIZE,
      3 * CONTACTS_PAGE_SIZE - 1,
    ]);
    expect(calls.map((c) => c.table)).toEqual(calls.map(() => LISTABLE));
    expect(areaOptions).not.toHaveBeenCalled();

    expect(page.totalCount).toBe(57);
    expect(page.contacts).toEqual([{ id: 'c1' }, { id: 'c2' }]);
    expect(page.contactTagsByContact).toEqual({ c1: ['t1', 't2'] });
  });

  it('[CTM-022] filters by tag inside contacts_listable_tagged, never through an id list', async () => {
    const { db, calls, rpcs } = stubDb(
      { [LISTABLE]: { data: [{ id: 'c1', contact_tags: null }], count: 1 } },
      TAB_COUNTS
    );

    const page = await loadContactsPage(
      db,
      { ...baseParams, tag: TAG_ID },
      async () => []
    );

    expect(rpcs).toEqual([
      {
        fn: LISTABLE_TAGGED,
        args: { p_account_id: 'acct-1', p_tag_id: TAG_ID },
        options: { count: 'exact' },
      },
    ]);
    expect(on(calls, 'contact_tags')).toEqual([]);
    expect(page.contacts).toEqual([{ id: 'c1' }]);
    expect(page.contactTagsByContact).toEqual({});
  });

  it('[CTM-013] lists an Enquired for filter from contacts_listable_interested_any, never through an id list', async () => {
    const PROPERTY_ID = '22222222-3333-4444-8555-666666666666';
    const OTHER_ID = '33333333-4444-4555-8666-777777777777';
    const cases = [
      {
        change: { interestProperties: [PROPERTY_ID] },
        args: {
          p_property_ids: [PROPERTY_ID],
          p_projects: [],
          p_tag_id: null,
        },
      },
      {
        change: {
          interestProperties: [PROPERTY_ID, OTHER_ID],
          interestProjects: ['Meridian Park', 'Surya City'],
          tag: TAG_ID,
        },
        args: {
          p_property_ids: [PROPERTY_ID, OTHER_ID],
          p_projects: ['Meridian Park', 'Surya City'],
          p_tag_id: TAG_ID,
        },
      },
    ];
    for (const { change, args } of cases) {
      const { db, calls, rpcs } = stubDb(
        {
          [LISTABLE]: { data: [{ id: 'c1', contact_tags: null }], count: 400 },
        },
        TAB_COUNTS
      );

      const page = await loadContactsPage(
        db,
        { ...baseParams, ...change },
        async () => []
      );

      expect(rpcs[0]).toEqual({
        fn: LISTABLE_INTERESTED,
        args: { p_account_id: 'acct-1', ...args },
        options: { count: 'exact' },
      });
      expect(
        on(calls, LISTABLE_INTERESTED).filter(
          ([method, column]) => method === 'in' && column === 'id'
        )
      ).toEqual([]);
      expect(page.totalCount).toBe(400);
    }
  });

  it('[CTM-013] labels each row with the unit it matched under a project filter, from contacts_interest_unit_matches', async () => {
    const { db, calls, rpcs } = stubDb(
      {
        [LISTABLE]: {
          data: [
            { id: 'c1', contact_tags: null },
            { id: 'c2', contact_tags: null },
            { id: 'c3', contact_tags: null },
          ],
          count: 3,
        },
        [UNIT_MATCHES]: {
          data: [
            { contact_id: 'c1', property_id: 'u1' },
            { contact_id: 'c2', property_id: 'u2' },
          ],
        },
        properties: {
          data: [
            { id: 'u1', property_code: 'PROP-2607', title: 'Tower A 1204' },
            { id: 'u2', property_code: null, title: 'Tower B 803' },
          ],
        },
      },
      TAB_COUNTS
    );

    const page = await loadContactsPage(
      db,
      { ...baseParams, interestProjects: ['Meridian Park'] },
      async () => []
    );

    expect(rpcs[1]).toEqual({
      fn: UNIT_MATCHES,
      args: {
        p_account_id: 'acct-1',
        p_property_ids: [],
        p_projects: ['Meridian Park'],
        p_contact_ids: ['c1', 'c2', 'c3'],
      },
      options: undefined,
    });
    expect(on(calls, 'properties')).toContainEqual([
      'eq',
      'account_id',
      'acct-1',
    ]);
    expect(on(calls, 'properties')).toContainEqual(['in', 'id', ['u1', 'u2']]);
    expect(page.matchedUnitByContact).toEqual({
      c1: 'PROP-2607',
      c2: 'Tower B 803',
    });
  });

  it('[CTM-013] labels no unit under a single listing filter', async () => {
    const { db, rpcs } = stubDb(
      { [LISTABLE]: { data: [{ id: 'c1', contact_tags: null }], count: 1 } },
      TAB_COUNTS
    );

    const page = await loadContactsPage(
      db,
      {
        ...baseParams,
        interestProperties: ['22222222-3333-4444-8555-666666666666'],
      },
      async () => []
    );

    expect(rpcs.map((r) => r.fn)).toEqual([LISTABLE_INTERESTED]);
    expect(page.matchedUnitByContact).toEqual({});
  });

  it('[CTM-013] labels the listing each row matched when several listings are chosen', async () => {
    const ids = [
      '22222222-3333-4444-8555-666666666666',
      '33333333-4444-4555-8666-777777777777',
    ];
    const { db, rpcs } = stubDb(
      {
        [LISTABLE]: { data: [{ id: 'c1', contact_tags: null }], count: 1 },
        [UNIT_MATCHES]: {
          data: [{ contact_id: 'c1', property_id: ids[1] }],
        },
        properties: {
          data: [{ id: ids[1], property_code: 'PROP-1133', title: 'Plot' }],
        },
      },
      TAB_COUNTS
    );

    const page = await loadContactsPage(
      db,
      { ...baseParams, interestProperties: ids },
      async () => []
    );

    expect(rpcs[1]).toEqual({
      fn: UNIT_MATCHES,
      args: {
        p_account_id: 'acct-1',
        p_property_ids: ids,
        p_projects: [],
        p_contact_ids: ['c1'],
      },
      options: undefined,
    });
    expect(page.matchedUnitByContact).toEqual({ c1: 'PROP-1133' });
  });

  it('[CTM-013] lists nobody for an Enquired for listing that is not a listing id', async () => {
    const { db, rpcs } = stubDb({ [LISTABLE]: { data: [], count: 0 } }, null);

    await loadContactsPage(
      db,
      {
        ...baseParams,
        interestProperties: [
          '22222222-3333-4444-8555-666666666666',
          'not-an-id',
        ],
      },
      async () => []
    );

    expect(rpcs.map((r) => r.fn)).toEqual([LISTABLE]);
  });

  it('[CTM-022] returns no rows for a tag filter that is not a tag id', async () => {
    const { db, calls, rpcs } = stubDb(
      { [LISTABLE]: { data: [], count: 0 } },
      TAB_COUNTS
    );

    await loadContactsPage(
      db,
      { ...baseParams, tag: 'not-a-tag' },
      async () => []
    );

    expect(rpcs.map((r) => r.fn)).toEqual([LISTABLE]);
    expect(on(calls, LISTABLE)).toContainEqual([
      'eq',
      'id',
      '00000000-0000-0000-0000-000000000000',
    ]);
  });

  it('[CTM-022] selects every column the list can be sorted by, since the function is projected before it is ordered', async () => {
    const columns = CONTACT_LIST_COLUMNS.split(',').map((c) => c.trim());
    const sorts = [...CONTACT_SORTS.map((s) => s.value), 'last_contacted_asc'];
    for (const sort of sorts) {
      const { db, calls } = stubDb(
        { [LISTABLE]: { data: [], count: 0 } },
        TAB_COUNTS
      );
      await loadContactsPage(db, { ...baseParams, sort }, async () => []);
      const ordered = on(calls, LISTABLE).filter(([m]) => m === 'order');
      expect(ordered).toHaveLength(1);
      expect(columns).toContain(ordered[0][1]);
    }
    expect(CONTACT_LIST_SELECT).toBe(
      `${CONTACT_LIST_COLUMNS}, contact_tags(tag_id)`
    );
  });

  it('narrows the Transacted tab to contacts with a won deal', async () => {
    const { db, calls } = stubDb(
      {
        deals: {
          data: [
            { contact_id: 'c1' },
            { contact_id: 'c1' },
            { contact_id: null },
          ],
        },
        [LISTABLE]: { data: [{ id: 'c1' }], count: 1 },
      },
      TAB_COUNTS
    );

    await loadContactsPage(
      db,
      { ...baseParams, tab: 'transacted' },
      async () => []
    );

    expect(on(calls, 'deals')).toEqual([
      ['select', 'contact_id'],
      ['eq', 'status', 'won'],
    ]);
    const contacts = on(calls, LISTABLE);
    expect(contacts).toContainEqual(['eq', 'status', 'active']);
    expect(contacts).toContainEqual(['in', 'id', ['c1']]);
  });

  it('returns no rows for the Transacted tab when nothing has been won', async () => {
    const { db, calls } = stubDb(
      { deals: { data: [] }, [LISTABLE]: { data: [], count: 0 } },
      TAB_COUNTS
    );

    const page = await loadContactsPage(
      db,
      { ...baseParams, tab: 'transacted' },
      async () => []
    );

    expect(on(calls, LISTABLE)).toContainEqual([
      'eq',
      'id',
      '00000000-0000-0000-0000-000000000000',
    ]);
    expect(page.contacts).toEqual([]);
    expect(page.contactTagsByContact).toEqual({});
    expect(on(calls, 'contact_tags')).toEqual([]);
  });

  it('throws the query error instead of swallowing it', async () => {
    const { db } = stubDb(
      { [LISTABLE]: { data: null, error: { message: 'boom' } } },
      TAB_COUNTS
    );

    await expect(
      loadContactsPage(db, baseParams, async () => [])
    ).rejects.toEqual({ message: 'boom' });
  });

  it('rejects after the deadline when a request never settles', async () => {
    vi.useFakeTimers();
    const hanging = {
      from: () => {
        const chain: Record<string, unknown> = {};
        for (const method of CHAIN_METHODS) chain[method] = () => chain;
        chain.then = () => undefined;
        return chain;
      },
      rpc: () => {
        const chain: Record<string, unknown> = {};
        for (const method of CHAIN_METHODS) chain[method] = () => chain;
        chain.then = () => undefined;
        return chain;
      },
    } as unknown as TypedSupabaseClient;
    const result = loadContactsPage(hanging, baseParams, async () => []);
    const settled = result.then(
      () => 'resolved',
      (error: Error) => error.message
    );
    await vi.advanceTimersByTimeAsync(CONTACTS_LOAD_TIMEOUT_MS);
    expect(await settled).toBe('contacts fetch timed out after 20s');
  });
});

describe('loadContactTabCounts', () => {
  it('[CTM-022] reads the six counters from contacts_tab_counts, apart from the list', async () => {
    const { db, calls, rpcs } = stubDb({}, TAB_COUNTS);

    const counts = await loadContactTabCounts(db, 'acct-1');

    expect(rpcs).toEqual([
      {
        fn: 'contacts_tab_counts',
        args: { p_account_id: 'acct-1' },
        options: undefined,
      },
    ]);
    expect(calls).toEqual([]);
    expect(counts).toEqual({
      activeCount: 40,
      reviewCount: 3,
      favoritesCount: 2,
      transactedCount: 1,
      marketActiveCount: 5,
      archivedCount: 6,
    });
  });

  it('throws when the aggregate fails, so the tabs keep their plain labels', async () => {
    const db = {
      rpc: () => ({
        maybeSingle: async () => ({ data: null, error: { message: 'nope' } }),
      }),
    } as unknown as TypedSupabaseClient;

    await expect(loadContactTabCounts(db, 'acct-1')).rejects.toEqual({
      message: 'nope',
    });
  });
});

describe('[CTM-013] tab counts under a narrowed list', () => {
  const narrowedParams = { ...baseParams, classification: 'Buyer' };
  const resolve = (db: TypedSupabaseClient, params: ContactListParams) => () =>
    resolveContactNarrowing(db, params, async () => []);

  it('treats a search, an interest filter or any attribute filter as narrowing, and nothing else', () => {
    expect(isContactListNarrowed(baseParams)).toBe(false);
    expect(isContactListNarrowed({ ...baseParams, search: '  ' })).toBe(false);
    for (const change of [
      { search: 'merid' },
      { classification: 'Buyer' },
      { tag: TAG_ID },
      { minBudget: '5000000' },
      { maxBudget: '9000000' },
      { areas: ['Whitefield'] },
      { interestProperties: ['p1'] },
      { interestProjects: ['Meridian Park'] },
    ]) {
      expect(isContactListNarrowed({ ...baseParams, ...change })).toBe(true);
    }
  });

  it('reads the narrowed ids once, across every tab, and tallies them in contacts_tab_counts_for', async () => {
    const { db, calls, rpcs } = stubDb(
      { [LISTABLE]: { data: [{ id: 'c1' }, { id: 'c2' }] } },
      { ...TAB_COUNTS, active: 2 }
    );

    const counts = await loadNarrowedTabCounts(
      db,
      narrowedParams,
      resolve(db, narrowedParams)
    );

    expect(rpcs).toEqual([
      { fn: LISTABLE, args: { p_account_id: 'acct-1' }, options: undefined },
      {
        fn: 'contacts_tab_counts_for',
        args: { p_account_id: 'acct-1', p_contact_ids: ['c1', 'c2'] },
        options: undefined,
      },
    ]);
    expect(on(calls, LISTABLE)).toEqual([
      ['eq', 'classification', 'Buyer'],
      ['select', 'id'],
      ['range', 0, NARROWED_TALLY_CAP],
    ]);
    expect(counts?.activeCount).toBe(2);
    expect(counts?.archivedCount).toBe(6);
  });

  it('applies the same narrowing to the page request and to the tally', async () => {
    const params = {
      ...baseParams,
      tag: TAG_ID,
      minBudget: '5000000',
      maxBudget: '9000000',
      areas: ['Whitefield'],
      areaVariants: ['Whitefield'],
    };
    const narrowing = ([method]: unknown[]) =>
      ['eq', 'lte', 'or', 'in'].includes(method as string);
    const page = stubDb({ [LISTABLE]: { data: [], count: 0 } }, TAB_COUNTS);
    await loadContactsPage(
      page.db,
      { ...params, tab: 'archived' },
      async () => []
    );
    const tally = stubDb({ [LISTABLE]: { data: [{ id: 'c1' }] } }, TAB_COUNTS);
    await loadNarrowedTabCounts(tally.db, params, resolve(tally.db, params));

    const tallied = on(tally.calls, LISTABLE_TAGGED).filter(narrowing);
    expect(tallied).toHaveLength(3);
    expect(
      on(page.calls, LISTABLE_TAGGED)
        .filter(narrowing)
        .filter(([, column]) => column !== 'is_archived')
    ).toEqual(tallied);
  });

  it('shows zero on every tab when the filters can match nobody, without a tally request', async () => {
    const params = { ...baseParams, tag: 'not-a-tag' };
    const { db, rpcs } = stubDb({}, TAB_COUNTS);

    const counts = await loadNarrowedTabCounts(db, params, resolve(db, params));

    expect(rpcs).toEqual([]);
    expect(counts).toEqual({
      activeCount: 0,
      reviewCount: 0,
      favoritesCount: 0,
      transactedCount: 0,
      marketActiveCount: 0,
      archivedCount: 0,
    });
  });

  it('gives no counts past the tally bound, so only the open tab carries a number', async () => {
    const ids = Array.from({ length: NARROWED_TALLY_CAP + 1 }, (_, i) => ({
      id: `c${i}`,
    }));
    const { db, rpcs } = stubDb({ [LISTABLE]: { data: ids } }, TAB_COUNTS);

    const counts = await loadNarrowedTabCounts(
      db,
      narrowedParams,
      resolve(db, narrowedParams)
    );

    expect(counts).toBeNull();
    expect(rpcs.map((r) => r.fn)).toEqual([LISTABLE]);
  });

  it('throws when the id read fails, so the tabs fall back rather than show zeros', async () => {
    const { db } = stubDb(
      { [LISTABLE]: { data: null, error: { message: 'boom' } } },
      TAB_COUNTS
    );

    await expect(
      loadNarrowedTabCounts(db, narrowedParams, resolve(db, narrowedParams))
    ).rejects.toEqual({ message: 'boom' });
  });
});

describe('[CTM-013] loadInterestCounts', () => {
  const stub = (result: { data: unknown; error: unknown }) => {
    const rpcs: { fn: string; args: unknown }[] = [];
    const db = {
      rpc: async (fn: string, args: unknown) => {
        rpcs.push({ fn, args });
        return result;
      },
    } as unknown as TypedSupabaseClient;
    return { db, rpcs };
  };

  it('asks contacts_interest_counts about the options on screen, bounded, in one call', async () => {
    const { db, rpcs } = stub({
      data: [{ kind: 'property', value: 'p1', contacts: 4 }],
      error: null,
    });
    const ids = Array.from({ length: 130 }, (_, i) => `p${i}`);

    const counts = await loadInterestCounts(db, 'acct-1', ids, ['Meridian']);

    expect(rpcs).toEqual([
      {
        fn: 'contacts_interest_counts',
        args: {
          p_account_id: 'acct-1',
          p_property_ids: ids.slice(0, 100),
          p_projects: ['Meridian'],
        },
      },
    ]);
    expect(counts.property.p1).toBe(4);
    expect(counts.property.p99).toBe(0);
    expect(counts.property.p100).toBeUndefined();
    expect(counts.project).toEqual({ Meridian: 0 });
  });

  it('throws when the aggregate fails, so the options keep their plain labels', async () => {
    const { db } = stub({ data: null, error: { message: 'nope' } });
    await expect(loadInterestCounts(db, 'acct-1', ['p1'], [])).rejects.toEqual({
      message: 'nope',
    });
  });
});

describe('withContactsDeadline', () => {
  it('settles a stalled narrowing lookup at the deadline, so a shared pending lookup cannot outlive a retry', async () => {
    vi.useFakeTimers();
    const settled = withContactsDeadline(new Promise<never>(() => {})).then(
      () => 'resolved',
      (error: Error) => error.message
    );
    await vi.advanceTimersByTimeAsync(CONTACTS_LOAD_TIMEOUT_MS);
    expect(await settled).toBe('contacts fetch timed out after 20s');
  });

  it('passes a settled lookup through', async () => {
    await expect(withContactsDeadline(Promise.resolve(7))).resolves.toBe(7);
  });
});

afterEach(() => {
  vi.useRealTimers();
});
