// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { mintMemberViewToken } from '@/lib/pulse/member-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 'r'.repeat(48);
const state: {
  link: Record<string, unknown>;
  updates: Array<{ table: string; values: Record<string, unknown> }>;
} = { link: {}, updates: [] };

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        gt: () => query,
        update: (values: Record<string, unknown>) => {
          state.updates.push({ table, values });
          return query;
        },
        maybeSingle: async () => ({
          data: table === 'requirement_share_links' ? state.link : null,
          error: null,
        }),
      };
      return query;
    },
  }),
}));
vi.mock('@/components/showcase/list-property-form', () => ({
  ListPropertyForm: () => null,
}));

import RequirementSharePage from './page';

const open = async (member?: string) =>
  render(
    await RequirementSharePage({
      params: Promise.resolve({ token: TOKEN }),
      searchParams: Promise.resolve({ member }),
    })
  );

beforeEach(() => {
  state.updates = [];
  state.link = {
    id: 'link-1',
    account_id: 'account-1',
    token: TOKEN,
    mode: 'masked',
    view_count: 4,
    contacts: {
      id: 'abcd0000-0000-4000-8000-000000000001',
      name: 'Test Buyer',
      requirements: 'A quiet corner plot',
      requirement_active: true,
    },
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('[INB-075] /req/[token]', () => {
  it('counts an ordinary open once', async () => {
    await open();
    expect(screen.getByText('REQ-ABCD')).toBeTruthy();
    expect(state.updates).toEqual([
      {
        table: 'requirement_share_links',
        values: { view_count: 5, last_viewed_at: expect.any(String) },
      },
    ]);
  });

  it('does not count a member opening it from the chat', async () => {
    await open(mintMemberViewToken('account-1'));
    expect(screen.getByText('REQ-ABCD')).toBeTruthy();
    expect(state.updates).toEqual([]);
  });

  it('still counts an open that only claims to be a member', async () => {
    await open('1');
    expect(state.updates).toHaveLength(1);
    await open(mintMemberViewToken('account-2'));
    expect(state.updates).toHaveLength(2);
  });

  it('counts again once the member token has run out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const member = mintMemberViewToken('account-1');
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    await open(member);
    expect(state.updates).toHaveLength(1);
  });
});
