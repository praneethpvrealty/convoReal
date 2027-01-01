// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

import { GstInvoicesCard } from './gst-invoices-card';

const show = (res: Response) => {
  const fetchMock = vi.fn(async () => res);
  vi.stubGlobal('fetch', fetchMock);
  const view = render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GstInvoicesCard />
    </QueryClientProvider>
  );
  return { fetchMock, view };
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[BIL-015] the GST invoices in Billing', () => {
  it('lists each with its total and a download', async () => {
    show(
      Response.json({
        data: [
          {
            id: 'inv-1',
            invoice_number: 'CR/26-27/00001',
            invoice_date: '2027-01-02',
            description: '500 AI credits',
            total: 58882,
            currency: 'INR',
          },
        ],
      })
    );
    expect(await screen.findByText('₹588.82')).toBeTruthy();
    expect(
      screen
        .getByLabelText('Download invoice CR/26-27/00001')
        .getAttribute('href')
    ).toBe('/api/billing/gst-invoices/inv-1/pdf?download=1');
  });

  it('shows nothing before the first one', async () => {
    const { fetchMock, view } = show(Response.json({ data: [] }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(view.container.textContent).toBe('');
  });

  it('says so when they cannot be loaded', async () => {
    show(Response.json({}, { status: 500 }));
    expect(await screen.findByText(/your GST invoices/)).toBeTruthy();
  });
});
