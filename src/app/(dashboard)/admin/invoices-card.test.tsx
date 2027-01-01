// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import { InvoicesCard } from './invoices-card';

const payment = (id: string, hold: string | null) => ({
  gateway: 'razorpay',
  payment_id: id,
  account_name: `Workspace ${id}`,
  description: '500 AI credits',
  amount: 58882,
  currency: 'INR',
  paid_at: '2027-01-02T00:00:00Z',
  hold,
});
let writes: { method: string; body: unknown }[] = [];

beforeEach(() => {
  writes = [];
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    if (init?.method) {
      writes.push({
        method: init.method,
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      return Response.json({ data: { issued: 1, failed: 0, issuing: false } });
    }
    return Response.json({
      data: {
        seller: null,
        waiting: [payment('a', null), payment('b', 'outside_india')],
      },
    });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InvoicesCard />
    </QueryClientProvider>
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[BIL-015] GST invoices in Admin → Billing', () => {
  it('starts empty and off, and sends what is typed', async () => {
    const name = (await screen.findByLabelText(
      'Seller name'
    )) as HTMLInputElement;
    expect(name.value).toBe('');
    expect(
      (screen.getByLabelText('Issue invoices') as HTMLInputElement).checked
    ).toBe(false);
    fireEvent.change(name, { target: { value: 'Seller' } });
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: '2 Road\nBengaluru' },
    });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(writes).toEqual([
        {
          method: 'PUT',
          body: {
            legal_name: 'Seller',
            address_lines: ['2 Road', 'Bengaluru'],
            gstin: '',
            sac: '',
            number_prefix: '',
            issuing: false,
          },
        },
      ])
    );
  });

  it('says why a payment has no invoice, and issues the ready ones', async () => {
    expect(
      await screen.findByText('The customer’s billing address is outside India')
    ).toBeTruthy();
    fireEvent.click(screen.getByText('Issue 1 now'));
    await waitFor(() =>
      expect(writes).toEqual([{ method: 'POST', body: null }])
    );
  });
});
