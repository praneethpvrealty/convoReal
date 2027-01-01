// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

const checkout = vi.hoisted(() => vi.fn());
const closeTopupModal = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/marketplace/checkout', () => ({
  openRazorpayCheckout: checkout,
}));
vi.mock('@/hooks/useCredits', () => ({
  useCredits: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/components/layout/topup-modal-context', () => ({
  useTopupModal: () => ({ isOpen: true, closeTopupModal }),
}));

const { BillingDetailsCard } = await import('./billing-details-card');
const { CreditTopup } = await import('./credit-topup');

const details = {
  billing_name: 'Acme Realty',
  address_lines: ['12 MG Road', 'Bengaluru 560001'],
  country: 'India',
  state_code: '29' as string | null,
  gstin: '29ABCDE1234F1ZW' as string | null,
};

let saved: typeof details | null;
let readsFail: boolean;
let refusal: { error: string; code?: string };

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === '/api/billing/details') {
    if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
    return readsFail
      ? Response.json({ error: 'down' }, { status: 500 })
      : Response.json({ data: saved });
  }
  if (url === '/api/billing/credits/packages') {
    return Response.json({
      packages: [
        {
          key: 'small',
          name: 'Small',
          credits: 500,
          amountMinor: 49900,
          gstPercent: 18,
          gstMinor: 8982,
          totalMinor: 58882,
          currency: 'INR',
          gateway: 'razorpay',
        },
      ],
    });
  }
  return saved
    ? Response.json({ gateway: 'razorpay', orderId: 'o1', credits: 500 })
    : Response.json(refusal, { status: 409 });
});

const show = (ui: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>
  );

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const puts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').length;

beforeEach(() => {
  saved = null;
  readsFail = false;
  refusal = { error: 'Add them', code: 'BILLING_DETAILS_REQUIRED' };
  fetchMock.mockClear();
  checkout.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[BIL-013] billing details in Settings → Billing', () => {
  it('starts empty, explains a mistake and shows what was saved', async () => {
    show(<BillingDetailsCard />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add billing details' })
    );
    for (const label of ['Billing name', /^Address/, 'State', /^GSTIN/]) {
      expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe('');
    }

    type('Billing name', 'Acme Realty');
    type(/^Address/, '12 MG Road\nBengaluru 560001');
    type('State', '27');
    type(/^GSTIN/, '29abcde1234f1zw');
    press('Save billing details');
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /registered in Karnataka/
    );
    expect(puts()).toBe(0);

    type('State', '29');
    press('Save billing details');
    expect(await screen.findByText('GSTIN 29ABCDE1234F1ZW')).toBeTruthy();
    expect(saved).toEqual(details);
    expect(screen.getByText('Acme Realty')).toBeTruthy();
    expect(screen.getByText('Bengaluru 560001')).toBeTruthy();
    expect(screen.getByText('Karnataka')).toBeTruthy();
  });

  it('asks for a country instead of a GSTIN outside India', async () => {
    saved = { ...details };
    show(<BillingDetailsCard />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit billing details' })
    );
    type('State', 'outside-india');
    expect(screen.queryByLabelText(/^GSTIN/)).toBeNull();
    type('Country', 'Singapore');
    press('Save billing details');
    expect(await screen.findByText('Singapore')).toBeTruthy();
    expect(saved).toEqual({
      ...details,
      country: 'Singapore',
      state_code: null,
      gstin: null,
    });
  });

  it('keeps the saved details when an edit is cancelled', async () => {
    saved = { ...details };
    show(<BillingDetailsCard />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit billing details' })
    );
    type('Billing name', 'Someone else');
    press('Cancel');
    expect(screen.getByText('Acme Realty')).toBeTruthy();
    expect(puts()).toBe(0);
  });

  it('never calls a failed load "not added"', async () => {
    readsFail = true;
    show(<BillingDetailsCard />);
    expect(
      await screen.findByText(/Couldn.t load your billing details/)
    ).toBeTruthy();
    expect(screen.queryByText(/Not added yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
  });
});

describe('[BIL-013] buying credits without billing details', () => {
  it('asks the owner for them, then offers the packs again', async () => {
    show(<CreditTopup />);
    fireEvent.click(await screen.findByRole('button', { name: /500 cr/ }));

    expect(await screen.findByText('Add your billing details')).toBeTruthy();
    type('Billing name', 'Acme Realty');
    type(/^Address/, '12 MG Road');
    type('State', '29');
    press('Save and continue');

    const pack = await screen.findByRole('button', { name: /500 cr/ });
    expect(checkout).not.toHaveBeenCalled();
    fireEvent.click(pack);
    await waitFor(() => expect(checkout).toHaveBeenCalledTimes(1));
  });

  it('tells anyone else to ask the owner, without a form', async () => {
    refusal = { error: 'The workspace owner needs to add billing details' };
    show(<CreditTopup />);
    fireEvent.click(await screen.findByRole('button', { name: /500 cr/ }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The workspace owner needs to add billing details'
    );
    expect(screen.queryByLabelText('Billing name')).toBeNull();
    expect(checkout).not.toHaveBeenCalled();
  });
});
