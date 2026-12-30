import { describe, expect, it } from 'vitest';

import { loadSharedContacts } from './shared-contacts-query';

type Call = { table: string; op: string; args: unknown[] };

const contact = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  phone: null,
  classification: 'Buyer',
  name_tag: null,
  is_merged: false,
  merged_into_id: null,
  ...over,
});

function fakeDb(
  shares: unknown[],
  kept: unknown[] = [],
  failing: string | null = null
) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      let rows = table === 'property_shares' ? shares : kept;
      const query: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'in', 'order', 'range']) {
        query[op] = (...args: unknown[]) => {
          calls.push({ table, op, args });
          if (op === 'range')
            rows = rows.slice(args[0] as number, (args[1] as number) + 1);
          return query;
        };
      }
      query.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          failing === table
            ? { data: null, error: { message: 'down' } }
            : { data: rows, error: null }
        ).then(resolve);
      return query;
    },
  };
  return { db: db as never, calls };
}

const share = (record: unknown) => ({
  channel: 'whatsapp',
  created_at: '2026-12-01T00:00:00Z',
  last_shared_at: null,
  contact: record,
});

describe('[PRP-105] loadSharedContacts', () => {
  it('scopes shares and their contacts to the account', async () => {
    const { db, calls } = fakeDb([share(contact('a'))]);
    expect(await loadSharedContacts(db, 'acct-1', 'p-1')).toHaveLength(1);
    const filters = calls.filter((c) => c.op === 'eq').map((c) => c.args);
    expect(filters).toEqual([
      ['account_id', 'acct-1'],
      ['property_id', 'p-1'],
      ['contact.account_id', 'acct-1'],
    ]);
  });

  it('reads past the first page of a widely shared listing', async () => {
    const { db } = fakeDb(
      Array.from({ length: 2345 }, (_, i) => share(contact(`c-${i}`)))
    );
    expect(await loadSharedContacts(db, 'acct-1', 'p-1')).toHaveLength(2345);
  });

  it('looks up the kept contact of a merged one inside the account', async () => {
    const { db, calls } = fakeDb(
      [share(contact('gone', { is_merged: true, merged_into_id: 'kept' }))],
      [contact('kept')]
    );
    const list = await loadSharedContacts(db, 'acct-1', 'p-1');
    expect(list.map((c) => c.contactId)).toEqual(['kept']);
    expect(calls).toContainEqual({
      table: 'contacts',
      op: 'eq',
      args: ['account_id', 'acct-1'],
    });
  });

  it.each(['property_shares', 'contacts'])(
    'fails rather than shortening the list when %s cannot be read',
    async (table) => {
      const { db } = fakeDb(
        [share(contact('gone', { is_merged: true, merged_into_id: 'kept' }))],
        [],
        table
      );
      await expect(loadSharedContacts(db, 'acct-1', 'p-1')).rejects.toThrow();
    }
  );
});
