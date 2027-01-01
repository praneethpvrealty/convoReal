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

const state = vi.hoisted(() => ({
  plan: 'starter',
  isOwner: true,
  subscription: null as Record<string, unknown> | null,
  refresh: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isOwner: state.isOwner }),
}));
vi.mock('@/hooks/usePlan', () => ({
  usePlan: () => ({
    plan: state.plan,
    limits: { plan: state.plan },
    usage: { contacts: 0, properties: 0, users: 1 },
    subscription: state.subscription,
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
  state.isOwner = true;
  state.subscription = null;
  state.refresh.mockReset().mockResolvedValue(undefined);
  toast.success.mockReset();
  toast.error.mockReset();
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
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/billing/details',
      '/api/billing/gst-invoices',
    ]);
  });

  it('tells a Starter owner the plan starts after payment', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Team' }));
    expect(
      await screen.findByText(/Your plan starts once the payment goes through/)
    ).toBeTruthy();
  });
});

describe('[BIL-014] the price on the Upgrade button', () => {
  it.each([
    ['Monthly', '₹2,499'],
    ['Annual', '₹24,990'],
  ])('says GST is added to the %s price', async (cycle, price) => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(cycle) }));
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Team' }));
    expect(
      await screen.findByRole('button', {
        name: `Upgrade — ${price} + 18% GST`,
      })
    ).toBeTruthy();
  });
});

describe('[BIL-005] billing tab with a change scheduled', () => {
  const scheduled = (pending_plan: string) => ({
    pending_plan,
    pending_plan_effective_at: '2027-01-27T00:00:00.000Z',
    razorpay_subscription_id: 'sub_live',
    status: 'active',
  });

  beforeEach(() => {
    state.plan = 'team';
    state.subscription = scheduled('solo_pro');
  });

  it('withdraws the change and says so', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel change' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('You stay on Team.')
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/billing/downgrade', {
      method: 'DELETE',
    });
    expect(state.refresh).toHaveBeenCalled();
  });

  it('shows why a change could not be withdrawn', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: 'Already in effect.' }, { status: 409 })
    );
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel change' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Already in effect.')
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.refresh).toHaveBeenCalled();
  });

  it('offers no undo for a cancellation Razorpay will carry out', () => {
    state.subscription = {
      ...scheduled('starter'),
      canceled_at: '2026-12-27T00:00:00.000Z',
    };
    renderTab();
    expect(screen.queryByRole('button', { name: 'Cancel change' })).toBeNull();
    expect(screen.getByText(/choose a plan again after that/)).toBeTruthy();
  });

  it('offers the undo while Razorpay has not been told', () => {
    state.subscription = { ...scheduled('starter'), canceled_at: null };
    renderTab();
    expect(screen.getByRole('button', { name: 'Cancel change' })).toBeTruthy();
  });

  it.each([
    ['sub_live', true],
    ['sub_mock_ab12', false],
    [null, false],
  ])(
    'warns that Starter cannot be undone only when Razorpay bills it (%s)',
    (id, warned) => {
      state.subscription = { status: 'active', razorpay_subscription_id: id };
      renderTab();
      fireEvent.click(
        screen.getAllByRole('button', { name: /Downgrade|Switch/ })[0]
      );
      expect(screen.getByText(/Switch to the free plan/)).toBeTruthy();
      expect(!!screen.queryByText(/can't be undone/)).toBe(warned);
    }
  );

  it('announces no plan change once the subscription is cancelled', () => {
    state.subscription = { ...scheduled('solo_pro'), status: 'canceled' };
    renderTab();
    expect(screen.queryByText(/Your plan will switch to/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel change' })).toBeNull();
  });
});

describe('[BIL-007] billing tab after a renewal payment failed', () => {
  const failed = (status: string) => ({
    status,
    razorpay_subscription_id: 'sub_live',
    current_period_end: '2026-12-01T00:00:00.000Z',
  });

  it('says the plan stays while Razorpay retries, and how to fix it', () => {
    state.plan = 'team';
    state.subscription = failed('grace_period');
    renderTab();
    expect(
      screen.getByText(/keep your Team plan while Razorpay tries again/)
        .textContent
    ).toMatch(/pay or change your card/);
    expect(screen.getByText('Payment due')).toBeTruthy();
    expect(screen.queryByText(/^Renews/)).toBeNull();
  });

  it('says the plan has ended and lets the owner start one again', () => {
    state.subscription = failed('past_due');
    renderTab();
    expect(screen.getByText(/your paid plan has ended/)).toBeTruthy();
    expect(screen.getByText('Payment failed')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Upgrade to Team' })
    ).toBeTruthy();
  });

  it('says nothing about payments on a plan that is paid', () => {
    state.plan = 'team';
    state.subscription = failed('active');
    renderTab();
    expect(screen.queryByText(/did not go through/)).toBeNull();
    expect(screen.getByText(/^Renews/)).toBeTruthy();
  });
});

describe('[BIL-013] choosing a higher plan without billing details', () => {
  const details = {
    billing_name: 'Acme Realty',
    address_lines: ['12 MG Road'],
    country: 'India',
    state_code: '29',
    gstin: null,
  };
  let saved: typeof details | null;

  beforeEach(() => {
    saved = null;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/billing/details') {
        if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
        return Response.json({ data: saved });
      }
      if (url === '/api/billing/confirm-subscription') {
        return Response.json({ plan: null });
      }
      return saved
        ? Response.json({ success: true })
        : Response.json(
            {
              error: 'Add your billing details',
              code: 'BILLING_DETAILS_REQUIRED',
            },
            { status: 409 }
          );
    });
  });

  const payments = (url: string) =>
    fetchMock.mock.calls.filter(([called]) => called === url).length;

  it.each([
    ['starter', '/api/billing/create-subscription'],
    ['solo_pro', '/api/billing/upgrade'],
  ])(
    'from %s, asks for them and pays only when the owner presses Upgrade again',
    async (plan, url) => {
      state.plan = plan;
      renderTab();
      fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Team' }));
      fireEvent.click(
        await screen.findByRole('button', { name: /^Upgrade —/ })
      );

      fireEvent.change(await screen.findByLabelText('Billing name'), {
        target: { value: 'Acme Realty' },
      });
      fireEvent.change(screen.getByLabelText(/^Address/), {
        target: { value: '12 MG Road' },
      });
      fireEvent.change(screen.getByLabelText('State'), {
        target: { value: '29' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Save and continue' })
      );

      const again = await screen.findByRole('button', { name: /^Upgrade —/ });
      expect(saved).toEqual(details);
      expect(payments(url)).toBe(1);
      fireEvent.click(again);
      await waitFor(() => expect(payments(url)).toBe(2));
    }
  );
});

describe('[BIL-013] the billing details section', () => {
  const details = () =>
    fetchMock.mock.calls.filter(([url]) => url === '/api/billing/details');

  it('is there for the owner', () => {
    renderTab();
    expect(screen.getByText('Billing details')).toBeTruthy();
    expect(details()).toHaveLength(1);
  });

  it('is not shown to or asked for by anyone else, who would only see an error', () => {
    state.isOwner = false;
    renderTab();
    expect(screen.queryByText('Billing details')).toBeNull();
    expect(details()).toHaveLength(0);
    expect(screen.getByText('Monthly')).toBeTruthy();
  });
});
