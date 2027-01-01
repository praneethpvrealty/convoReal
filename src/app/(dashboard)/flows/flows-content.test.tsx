// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast, type Action } from 'sonner';
import { chargeFor } from '@/lib/billing/gst';
import { openRazorpayCheckout } from '@/lib/marketplace/checkout';
import FlowsPage, { formatItemPrice, goLiveConsequence } from './flows-content';

const push = vi.fn();
const auth = vi.hoisted(() => ({ isReadOnly: false }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ accountId: 'acct-1', isReadOnly: auth.isReadOnly }),
}));

vi.mock('@/hooks/useCan', () => ({
  useCan: (action: string) =>
    action === 'make-changes' ? !auth.isReadOnly : true,
}));

vi.mock('@/lib/marketplace/checkout', () => ({
  openRazorpayCheckout: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

function flow(over: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    name: 'Welcome menu',
    description: null,
    status: 'active',
    trigger_type: 'keyword',
    trigger_config: { keywords: ['hi'] },
    execution_count: 3,
    last_executed_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    ...over,
  };
}

function item(over: Record<string, unknown> = {}) {
  const { price_cents = 0, currency = 'INR' } = over;
  const charge = chargeFor(Number(price_cents), String(currency));
  return {
    gst_percent: charge.gstPercent,
    total_cents: charge.total,
    id: 'm1',
    name: 'Greeter',
    description: 'Says hello',
    icon: null,
    trigger_type: 'first_inbound_message',
    price_cents: 0,
    currency: 'INR',
    account_status: null,
    account_flow_id: null,
    purchased_at: null,
    ...over,
  };
}

type Handler = (url: string, init?: RequestInit) => unknown;

function ok(body: unknown) {
  return { ok: true, json: async () => body };
}

function renderFlows(handler: Handler) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    handler(url, init)
  );
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <FlowsPage />
    </QueryClientProvider>
  );
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockReset();
  auth.isReadOnly = false;
});

describe('FlowsPage', () => {
  it('shows a retryable error rather than "No flows yet" when flows fail to load', async () => {
    let fail = true;
    renderFlows((url) => {
      if (url === '/api/flows') {
        return fail ? { ok: false, json: async () => ({}) } : ok({ flows: [] });
      }
      return ok({ templates: [], items: [] });
    });
    await screen.findByText(/Couldn.t load your flows/);
    expect(screen.queryByText('No flows yet')).toBe(null);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('No flows yet');
  });

  it('[ACC-002] disables creating and activating flows for a read-only member', async () => {
    auth.isReadOnly = true;
    renderFlows((url) =>
      url === '/api/flows'
        ? ok({ flows: [flow()] })
        : ok({ templates: [], items: [item()] })
    );
    await screen.findByText('Welcome menu');
    const newFlow = screen.getByRole('button', { name: /New flow/ });
    expect((newFlow as HTMLButtonElement).disabled).toBe(true);
    expect(newFlow.parentElement?.getAttribute('title')).toBe(
      "Read-only — your role can't create flows"
    );
    expect(screen.queryByRole('button', { name: /Delete/ })).toBe(null);
    expect(screen.getByRole('button', { name: /View/ })).toBeTruthy();
    const activate = await screen.findByRole('button', { name: /Activate/ });
    expect((activate as HTMLButtonElement).disabled).toBe(true);
    expect(activate.parentElement?.getAttribute('title')).toBe(
      "Read-only — your role can't change flows"
    );
  });

  it('[ACC-002] offers a read-only member View, not Edit, on an enabled marketplace flow', async () => {
    auth.isReadOnly = true;
    renderFlows((url) => {
      if (url === '/api/flows') return ok({ flows: [] });
      if (url === '/api/marketplace/items') {
        return ok({
          items: [item({ account_status: 'enabled', account_flow_id: 'f9' })],
        });
      }
      return ok({ templates: [] });
    });
    await screen.findByText('Greeter');
    expect(screen.getByRole('button', { name: /View/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Edit/ })).toBe(null);
  });

  it('shows when each flow last ran', async () => {
    renderFlows((url) =>
      url === '/api/flows'
        ? ok({ flows: [flow()] })
        : ok({ templates: [], items: [] })
    );
    await screen.findByText('Welcome menu');
    expect(screen.getByText('Last run 5m ago')).toBeTruthy();
  });

  it('[BIL-014] badges a never-bought item as Available and shows its total with GST', async () => {
    renderFlows((url) => {
      if (url === '/api/flows') return ok({ flows: [] });
      if (url === '/api/marketplace/items') {
        return ok({ items: [item({ price_cents: 49900 })] });
      }
      return ok({ templates: [] });
    });
    await screen.findByText('Greeter');
    expect(screen.getByText('Available')).toBeTruthy();
    expect(screen.queryByText('Disabled')).toBe(null);
    expect(screen.getByText(formatItemPrice(58882, 'INR'))).toBeTruthy();
    expect(
      screen.getByText(`${formatItemPrice(49900, 'INR')} + 18% GST`)
    ).toBeTruthy();
  });

  it.each([
    ['priced in dollars', { price_cents: 599, currency: 'USD' }],
    ['that is free', {}],
    ['already bought', { price_cents: 49900, account_status: 'enabled' }],
  ])('[BIL-014] mentions no GST on an item %s', async (_, over) => {
    renderFlows((url) => {
      if (url === '/api/marketplace/items') {
        return ok({ items: [item(over)] });
      }
      return ok({ flows: [], templates: [] });
    });
    await screen.findByText('Greeter');
    const { price_cents = 0, currency = 'INR' } = over as {
      price_cents?: number;
      currency?: string;
    };
    expect(
      screen.getByText(formatItemPrice(price_cents, currency))
    ).toBeTruthy();
    expect(screen.queryByText(/GST/)).toBeNull();
  });

  it('asks before a free marketplace flow goes live, naming what it will do', async () => {
    const fetchMock = renderFlows((url, init) => {
      if (url === '/api/flows') return ok({ flows: [] });
      if (url === '/api/marketplace/items') return ok({ items: [item()] });
      if (init?.method === 'POST') return ok({ success: true, flow_id: 'f9' });
      return ok({ templates: [] });
    });
    fireEvent.click(await screen.findByRole('button', { name: /Activate/ }));
    await screen.findByText('Will reply to every first-time customer.', {
      exact: false,
    });
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/flows/f9'));
    expect(
      fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[0]
    ).toBe('/api/marketplace/items/m1/activate');
  });

  it('[MKT-005] lists the flow a workspace gets by buying it', async () => {
    let paid = false;
    vi.mocked(openRazorpayCheckout).mockImplementationOnce(async () => {
      paid = true;
      return {
        razorpay_payment_id: 'pay_1',
        razorpay_order_id: 'o1',
        razorpay_signature: 'sig',
      };
    });
    renderFlows((url, init) => {
      if (url === '/api/flows') {
        return ok({
          flows: paid ? [flow({ id: 'f7', name: 'Bought flow' })] : [],
        });
      }
      if (url === '/api/marketplace/items') {
        return ok({
          items: [
            item({
              price_cents: 49900,
              account_status: paid ? 'enabled' : 'provisioned',
              account_flow_id: paid ? 'f7' : null,
            }),
          ],
        });
      }
      if (init?.method === 'POST') return ok({ orderId: 'o1', keyId: 'k1' });
      return ok({ templates: [] });
    });

    fireEvent.click(await screen.findByRole('button', { name: /Buy/ }));

    await screen.findByText('Bought flow', {}, { timeout: 4000 });
    expect(openRazorpayCheckout).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amount: 58882,
        description: 'Purchase Greeter, including 18% GST',
      })
    );
    expect(push).toHaveBeenCalledWith('/flows/f7');
  });

  it('[BIL-013] sends an owner without billing details to add them, and opens no payment', async () => {
    vi.mocked(openRazorpayCheckout).mockClear();
    renderFlows((url, init) => {
      if (url === '/api/marketplace/items') {
        return ok({
          items: [item({ price_cents: 49900, account_status: 'provisioned' })],
        });
      }
      if (init?.method === 'POST') {
        return {
          ok: false,
          json: async () => ({
            error: 'Add your billing details',
            code: 'BILLING_DETAILS_REQUIRED',
          }),
        };
      }
      return ok({ flows: [], templates: [] });
    });

    fireEvent.click(await screen.findByRole('button', { name: /Buy/ }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Add your billing details',
        expect.objectContaining({
          action: expect.objectContaining({ label: 'Add billing details' }),
        })
      )
    );
    const action = vi.mocked(toast.error).mock.lastCall?.[1]?.action as Action;
    action.onClick({} as Parameters<Action['onClick']>[0]);
    expect(push).toHaveBeenCalledWith('/settings?tab=billing');
    expect(openRazorpayCheckout).not.toHaveBeenCalled();
  });

  it('creates only one blank flow on a double Enter', async () => {
    let resolveCreate: (v: unknown) => void = () => {};
    const fetchMock = renderFlows((url, init) => {
      if (url === '/api/flows' && init?.method === 'POST') {
        return new Promise((resolve) => {
          resolveCreate = resolve;
        });
      }
      if (url === '/api/flows') return ok({ flows: [] });
      return ok({ templates: [], items: [] });
    });
    fireEvent.click(
      await screen.findByRole('button', { name: /Create your first flow/ })
    );
    const input = await screen.findByPlaceholderText('e.g. Welcome menu');
    fireEvent.change(input, { target: { value: 'Menu' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    resolveCreate(ok({ flow: flow({ id: 'new' }) }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/flows/new'));
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) => url === '/api/flows' && init?.method === 'POST'
      )
    ).toHaveLength(1);
  });
});

describe('goLiveConsequence', () => {
  it('names what each trigger will do once live', () => {
    expect(goLiveConsequence('first_inbound_message')).toBe(
      'Will reply to every first-time customer.'
    );
    expect(goLiveConsequence('keyword')).toMatch(/keywords/);
    expect(goLiveConsequence('manual')).toMatch(/starts it/);
  });
});

describe('formatItemPrice', () => {
  it('reads Free at zero and uses the item currency otherwise', () => {
    expect(formatItemPrice(0, 'INR')).toBe('Free');
    expect(formatItemPrice(49900, 'INR')).toMatch(/499/);
    expect(formatItemPrice(1000, 'NOT-A-CODE')).toBe('10.00 NOT-A-CODE');
  });
});
