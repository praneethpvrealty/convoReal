import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPulseShortlist } from './pulse-enquiries';

const state = vi.hoisted(() => ({
  filters: [] as [string, unknown][][],
  session: null as string | null,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const applied: [string, unknown][] = [];
      state.filters.push(applied);
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          applied.push([column, value]);
          return query;
        },
        order: () => query,
        maybeSingle: async () => ({
          data: state.session ? { session_key: state.session } : null,
          error: null,
        }),
        range: async () => ({ data: [], error: null }),
      };
      return query;
    },
  },
}));

beforeEach(() => {
  state.filters = [];
  state.session = null;
});

describe('[PLS-024] loading a shortlist on mobile', () => {
  it('reads a contact by id and a guest by the whole session, inside the account', async () => {
    await fetchPulseShortlist('a1', { contactId: 'c1', eventId: 'e1' });
    state.session = 'full-session-key';
    await fetchPulseShortlist('a1', { contactId: null, eventId: 'e1' });
    const shortlist = [
      ['account_id', 'a1'],
      ['event_type', 'shortlist'],
    ];
    expect(state.filters).toEqual([
      [...shortlist, ['contact_id', 'c1']],
      [
        ['account_id', 'a1'],
        ['id', 'e1'],
      ],
      [...shortlist, ['session_key', 'full-session-key']],
    ]);
  });

  it('returns nothing when the guest session is unknown', async () => {
    await expect(
      fetchPulseShortlist('a1', { contactId: null, eventId: 'e1' })
    ).resolves.toEqual([]);
    expect(state.filters).toHaveLength(1);
  });
});
