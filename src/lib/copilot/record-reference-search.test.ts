import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  contactNameFilter,
  contactNameWords,
  findRecordReference,
} from './record-reference-search';

type Row = { id: string; name: string; second_name: string | null };

function likeToRegex(pattern: string): RegExp {
  const body = pattern
    .replace(/^"|"$/g, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*');
  return new RegExp(`^${body}$`, 'i');
}

function fakeClient(contacts: Row[]) {
  const queries: { filter: string; limit: number }[] = [];
  const client = {
    from(table: string) {
      let filter = '';
      let limit = Infinity;
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        order: () => query,
        or(value: string) {
          if (!value.startsWith('chain_only')) filter = value;
          return query;
        },
        limit(value: number) {
          limit = value;
          return query;
        },
        then(resolve: (value: unknown) => void) {
          if (table !== 'contacts') {
            resolve({ data: [], error: null });
            return;
          }
          queries.push({ filter, limit });
          const clauses = filter.split(/,(?=(?:name|second_name)\.)/);
          const rows = contacts.filter((row) =>
            clauses.some((clause) => {
              const [column, , pattern] = clause.split(/\.(ilike)\./);
              const value =
                column === 'second_name' ? row.second_name : row.name;
              return !!value && likeToRegex(pattern).test(value);
            })
          );
          resolve({ data: rows.slice(0, limit), error: null });
        },
      };
      return query;
    },
  };
  return { client: client as unknown as SupabaseClient, queries };
}

describe('contact name lookup [CPL-014]', () => {
  it('[CPL-014] takes name words from the spoken target, not the new value or short fragments', () => {
    expect(contactNameWords("Change Ramesh Kumar's email to r@x.in")).toEqual([
      'ramesh',
      'kumar',
    ]);
    expect(contactNameWords('Change the email to r@x.in')).toEqual([]);
  });

  it('[CPL-014] builds word-start filters, whole or stemmed', () => {
    expect(contactNameFilter(['ramesh'])).toBe(
      'name.ilike.ramesh%,name.ilike."% ramesh%",second_name.ilike.ramesh%'
    );
    expect(contactNameFilter(['ramesh', 'kumar'], 2)).toBe(
      [
        'name.ilike.ra%',
        'name.ilike."% ra%"',
        'second_name.ilike.ra%',
        'name.ilike.ku%',
        'name.ilike."% ku%"',
        'second_name.ilike.ku%',
      ].join(',')
    );
    expect(contactNameFilter([])).toBeNull();
  });

  it('[CPL-014] finds a contact whose common surname alone would fill the cap', async () => {
    const kumars = Array.from({ length: 600 }, (_, index) => ({
      id: `k-${index}`,
      name: `Anil${index} Kumar`,
      second_name: null,
    }));
    const { client } = fakeClient([
      ...kumars,
      { id: 'ravi', name: 'Ravi Kumar', second_name: null },
    ]);
    const result = await findRecordReference(
      { supabase: client, accountId: 'account-1' },
      "Change contact Ravi Kumar's email to ravi@x.in"
    );
    expect(result).toMatchObject({ kind: 'match', entity: { id: 'ravi' } });
  });

  it('[CPL-014] still finds a name misheard in its first letters', async () => {
    const { client, queries } = fakeClient([
      { id: 'srinivas', name: 'Srinivas', second_name: 'Rao' },
      { id: 'other', name: 'Mahesh', second_name: null },
    ]);
    const result = await findRecordReference(
      { supabase: client, accountId: 'account-1' },
      "Change contact Sreenivas's email to s@x.in"
    );
    expect(result).toMatchObject({
      kind: 'match',
      entity: { id: 'srinivas' },
    });
    expect(queries.at(-1)?.filter).toContain('name.ilike.sr%');
  });
});
