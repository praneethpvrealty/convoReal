// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 'k'.repeat(48);
const state: { request: Record<string, unknown>; views: number } = {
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

const open = async () =>
  render(await DocumentsPage({ params: Promise.resolve({ token: TOKEN }) }));

const moveListing = () => {
  (state.request.property as Record<string, unknown>).account_id = 'account-2';
};

beforeEach(() => {
  state.views = 0;
  state.request = {
    id: 'req-1',
    account_id: 'account-1',
    status: 'approved',
    requester_name: 'Test Buyer',
    share_token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    access_password: null,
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
  };
});
afterEach(cleanup);

describe('[DOC-004] /docs/[token]', () => {
  it('lists the documents of the listing the link was made for', async () => {
    await open();
    expect(screen.getByText('Quiet Villa')).toBeTruthy();
    expect(screen.getByText('Sale deed')).toBeTruthy();
    expect(state.views).toBe(1);
  });

  it('shows nothing of a listing in another workspace', async () => {
    moveListing();
    const { container } = await open();
    expect(container.innerHTML).not.toContain('Quiet Villa');
    expect(container.innerHTML).not.toContain('deed');
    expect(state.views).toBe(0);
  });

  it('does not name it on the password screen either', async () => {
    moveListing();
    state.request.access_password = 'secret';
    const { container } = await open();
    expect(container.innerHTML).not.toContain('Quiet Villa');
  });
});
