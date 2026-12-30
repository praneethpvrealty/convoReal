// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DealSharePortal } from './deal-share-portal';

const TOKEN = 'synthetic-token-synthetic';
const CHAT = `1800000000000.${'a'.repeat(43)}`;
const SESSION = `1800040000000.${'b'.repeat(43)}`;
let sent: (string | undefined)[];
let session: string | null;

const show = async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DealSharePortal token={TOKEN} />
    </QueryClientProvider>
  );
  return screen.findByRole('link', { name: 'Sale deed' });
};

beforeEach(() => {
  sent = [];
  sessionStorage.clear();
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    sent.push((init.headers as Record<string, string>)['X-Deal-Member']);
    return Response.json({
      data: {
        locked: false,
        member: session,
        expires_at: '2027-01-01T00:00:00Z',
        acknowledgements: [
          { update_id: 'u-1', opened_at: null, acknowledged_at: null },
        ],
        stakeholder: { name: 'Asha', role: 'buyer' },
        bundle: [],
        deal: {
          id: 'deal-1',
          title: 'Synthetic deal',
          property_label: null,
          progress: { done: 0, total: 0 },
          milestones: [],
          timeline: [],
          documents: [{ id: 'doc-1', title: 'Sale deed' }],
          updates: [
            {
              id: 'u-1',
              headline: 'Token paid',
              created_at: '2026-12-30T00:00:00Z',
              snapshot: { milestones: [], events: [] },
            },
          ],
        },
      },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('DealSharePortal member view [INB-074]', () => {
  it('carries the member marker to documents and hides Acknowledge', async () => {
    session = SESSION;
    window.history.replaceState(
      null,
      '',
      `/deal/x?u=u-1&internal=1&member=${CHAT}`
    );
    const doc = await show();
    expect(doc.getAttribute('href')).toContain(`member=${SESSION}`);
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
    expect(screen.getByText(/Waiting for Asha/)).toBeTruthy();
    expect(window.location.search).toBe('?u=u-1');
    cleanup();
    await show();
    expect(sent).toEqual([CHAT, SESSION]);
  });

  it('is unchanged for the stakeholder, whatever marker they add', async () => {
    session = null;
    window.history.replaceState(null, '', '/deal/x?member=1');
    const doc = await show();
    expect(doc.getAttribute('href')).not.toContain('member');
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeTruthy();
    expect(screen.queryByText(/as a team member/)).toBeNull();
  });
});
