// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({ plan: 'starter', refresh: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/usePlan', () => ({
  usePlan: () => ({
    plan: state.plan,
    limits: { plan: state.plan },
    usage: { contacts: 0, properties: 0, users: 1 },
    subscription: null,
    isLoading: false,
    refresh: state.refresh,
  }),
}));

const { BillingTab } = await import('./billing-tab');

let confirmReply: { plan: string | null };
let fetchMock: ReturnType<typeof vi.fn>;

function renderTab() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BillingTab />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  state.plan = 'starter';
  state.refresh.mockReset().mockResolvedValue(undefined);
  toast.success.mockReset();
  confirmReply = { plan: null };
  fetchMock = vi.fn(async () => new Response(JSON.stringify(confirmReply)));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[BIL-001] billing tab after a checkout', () => {
  it('checks for a paid checkout and shows the plan it started', async () => {
    confirmReply = { plan: 'solo_pro' };
    renderTab();
    await waitFor(() => expect(state.refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/billing/confirm-subscription',
      { method: 'POST' }
    );
    expect(toast.success).toHaveBeenCalledWith(
      'Payment received. Solo Pro is active.'
    );
  });

  it('says nothing when no checkout was paid', async () => {
    renderTab();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it('does not check for an account already on a paid plan', () => {
    state.plan = 'team';
    renderTab();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tells a Starter owner the plan starts after payment', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Team' }));
    expect(
      await screen.findByText(/Your plan starts once the payment goes through/)
    ).toBeTruthy();
  });
});
