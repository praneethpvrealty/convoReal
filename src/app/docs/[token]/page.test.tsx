// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { mintMemberViewToken } from '@/lib/pulse/member-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 'k'.repeat(48);
const state: { request: Record<string, unknown> | null; views: number } = {
  request: {},
  views: 0,
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: state.request, error: null }),
    };
    return { from: () => query };
  },
}));

vi.mock('@/lib/documents/track-view', () => ({
  trackDocumentView: async () => {
    state.views += 1;
  },
}));

import DocumentsPage from './page';

const open = async (member?: string) =>
  render(
    await DocumentsPage({
      params: Promise.resolve({ token: TOKEN }),
      searchParams: Promise.resolve({ member }),
    })
  );

const approved = () => ({
  id: 'req-1',
  account_id: 'account-1',
  status: 'approved',
  requester_name: 'Test Buyer',
  share_token_expires_at: new Date(Date.now() + 60_000).toISOString() as
    string | null,
  access_password: null as string | null,
  property: {
    id: 'prop-1',
    account_id: 'account-1',
    title: 'Quiet Villa',
    type: 'Villa',
    documents: [
      JSON.stringify({
        url: 'property-documents/account-1/deed.pdf',
        title: 'Sale deed',
      }),
    ],
    floor_plans: [],
  },
});

const inAnotherWorkspace = () => {
  const request = approved();
  request.property.account_id = 'account-2';
  return request;
};

beforeEach(() => {
  state.views = 0;
  state.request = approved();
});
afterEach(cleanup);

describe('[DOC-004] /docs/[token]', () => {
  it('lists the documents of the listing the link was made for', async () => {
    await open();
    expect(screen.getByText('Quiet Villa')).toBeTruthy();
    expect(screen.getByText('Sale deed')).toBeTruthy();
    expect(state.views).toBe(1);
  });

  it('[INB-074] still counts an open that only claims to be a member', async () => {
    await open('1');
    expect(state.views).toBe(1);
    await open(mintMemberViewToken('account-2'));
    expect(state.views).toBe(2);
  });

  it('[INB-074] does not count a member opening it from the chat', async () => {
    await open(mintMemberViewToken('account-1'));
    expect(screen.getByText('Quiet Villa')).toBeTruthy();
    expect(state.views).toBe(0);
  });

  it.each([
    ['is live', {}],
    ['has a password', { access_password: 'secret' }],
    ['has expired', { share_token_expires_at: '2020-01-01T00:00:00Z' }],
    ['is still pending', { status: 'pending' }],
  ])(
    'answers as an unknown link for another workspace when it %s',
    async (_, change) => {
      state.request = null;
      const unknown = (await open()).container.innerHTML;
      cleanup();
      state.request = { ...inAnotherWorkspace(), ...change };
      expect((await open()).container.innerHTML).toBe(unknown);
      expect(state.views).toBe(0);
    }
  );

  it('does not open a link that has no expiry', async () => {
    state.request = { ...approved(), share_token_expires_at: null };
    const { container } = await open();
    expect(container.innerHTML).not.toContain('Quiet Villa');
    expect(state.views).toBe(0);
  });
});
