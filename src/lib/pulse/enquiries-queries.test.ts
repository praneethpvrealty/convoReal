import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadPulseShortlist } from './enquiries-queries';

function fakeDb(session: string | null) {
  const filters: Array<[string, unknown]>[] = [];
  const db = {
    from: () => {
      const applied: Array<[string, unknown]> = [];
      filters.push(applied);
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          applied.push([column, value]);
          return query;
        },
        order: () => query,
        maybeSingle: async () => ({
          data: session ? { session_key: session } : null,
          error: null,
        }),
        range: vi.fn(async () => ({ data: [], error: null })),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { db, filters };
}

describe('[PLS-024] loading a visitor’s shortlist', () => {
  it('reads a known contact’s shortlist inside the account', async () => {
    const { db, filters } = fakeDb(null);
    await loadPulseShortlist(db, 'a1', { contactId: 'c1', eventId: 'e1' });
    expect(filters).toEqual([
      [
        ['account_id', 'a1'],
        ['event_type', 'shortlist'],
        ['contact_id', 'c1'],
      ],
    ]);
  });

  it('finds a guest’s whole session from the row that was opened', async () => {
    const { db, filters } = fakeDb('full-session-key');
    await loadPulseShortlist(db, 'a1', { contactId: null, eventId: 'e1' });
    expect(filters).toEqual([
      [
        ['account_id', 'a1'],
        ['id', 'e1'],
      ],
      [
        ['account_id', 'a1'],
        ['event_type', 'shortlist'],
        ['session_key', 'full-session-key'],
      ],
    ]);
  });

  it('returns nothing rather than everyone’s when the session is unknown', async () => {
    const { db, filters } = fakeDb(null);
    await expect(
      loadPulseShortlist(db, 'a1', { contactId: null, eventId: 'e1' })
    ).resolves.toEqual([]);
    expect(filters).toHaveLength(1);
  });
});
