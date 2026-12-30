// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { mintMemberViewToken } from '@/lib/pulse/member-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 'k'.repeat(48);
const state: { request: Record<string, unknown> | null; updates: number } = {
  request: {},
  updates: 0,
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        update: () => {
          state.updates += 1;
          return query;
        },
        maybeSingle: async () => ({
          data: table === 'property_location_requests' ? state.request : null,
          error: null,
        }),
      };
      return query;
    },
  }),
}));

import RevealPage from './page';

const open = async (member?: string) =>
  render(
    await RevealPage({
      params: Promise.resolve({ token: TOKEN }),
      searchParams: Promise.resolve({ member }),
    })
  );

beforeEach(() => {
  state.updates = 0;
  state.request = {
    id: 'req-1',
    account_id: 'account-1',
    status: 'approved',
    requester_name: 'Test Buyer',
    share_token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    property: {
      id: 'prop-1',
      account_id: 'account-1',
      title: 'Quiet Villa',
      location: '12 Hidden Lane',
      images: [],
      private_images: ['property-images-private/account-1/a.jpg'],
    },
  };
});
afterEach(cleanup);

describe('[MED-010] /reveal/[token]', () => {
  it('shows the listing the request was made for', async () => {
    await open();
    expect(screen.getByText('Quiet Villa')).toBeTruthy();
    expect(screen.getByText('12 Hidden Lane')).toBeTruthy();
  });

  it('[INB-074] still counts an open that only claims to be a member', async () => {
    await open('1');
    expect(state.updates).toBe(1);
    await open(mintMemberViewToken('account-2'));
    expect(state.updates).toBe(2);
  });

  it('[INB-074] does not count a member opening it from the chat', async () => {
    await open(mintMemberViewToken('account-1'));
    expect(screen.getByText('Quiet Villa')).toBeTruthy();
    expect(state.updates).toBe(0);
  });

  it('shows nothing of a listing in another workspace', async () => {
    (state.request!.property as Record<string, unknown>).account_id =
      'account-2';
    const { container } = await open();
    expect(container.textContent).not.toContain('Quiet Villa');
    expect(container.textContent).not.toContain('Hidden Lane');
    expect(container.innerHTML).not.toContain(TOKEN);
    expect(state.updates).toBe(0);
  });

  it.each([
    ['has expired', { share_token_expires_at: '2020-01-01T00:00:00Z' }],
    ['is still pending', { status: 'pending' }],
  ])(
    'answers as an unknown link for another workspace when it %s',
    async (_, change) => {
      const request: Record<string, unknown> = {
        ...state.request,
        ...change,
      };
      (request.property as Record<string, unknown>).account_id = 'account-2';
      state.request = null;
      const unknown = (await open()).container.innerHTML;
      cleanup();
      state.request = request;
      expect((await open()).container.innerHTML).toBe(unknown);
    }
  );
});
