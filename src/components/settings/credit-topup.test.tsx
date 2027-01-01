// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { chargeFor } from '@/lib/billing/gst';

const checkout = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/marketplace/checkout', () => ({
  openRazorpayCheckout: checkout,
}));
vi.mock('@/hooks/useCredits', () => ({
  useCredits: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/components/layout/topup-modal-context', () => ({
  useTopupModal: () => ({ isOpen: true, closeTopupModal: vi.fn() }),
}));

const { CreditTopup } = await import('./credit-topup');

const sell = (price: number, currency: string) => {
  const charge = chargeFor(price, currency);
  const gateway = currency === 'INR' ? 'razorpay' : 'stripe';
  const pack = {
    key: 'pro',
    name: 'Pro',
    credits: 6_000,
    amountMinor: charge.price,
    gstPercent: charge.gstPercent,
    gstMinor: charge.gst,
    totalMinor: charge.total,
    currency,
    gateway,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/billing/credits/packages'
        ? Response.json({ packages: [pack] })
        : Response.json({
            gateway,
            keyId: 'rzp_test',
            orderId: 'order_1',
            amount: charge.total,
            currency,
            packageName: 'Pro',
            credits: 6_000,
          })
    )
  );
  render(<CreditTopup />);
  return screen.findByRole('button', { name: /6,000 cr/ });
};

beforeEach(() => checkout.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[BIL-014] what the buyer sees before paying for credits', () => {
  it('is the total, and the GST in it', async () => {
    const pack = await sell(49_900, 'INR');
    expect(pack.textContent).toContain('₹588.82');
    expect(pack.textContent).toContain('₹499 + ₹89.82 GST');
    expect(screen.getByText(/Totals include 18% GST\./)).toBeTruthy();

    fireEvent.click(pack);
    await waitFor(() =>
      expect(checkout).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 58_882,
          description: '6,000 credits (Pro), including 18% GST',
        })
      )
    );
  });

  it('keeps both decimals of an amount that has any', async () => {
    const pack = await sell(50_000 + 2_500, 'INR');
    expect(pack.textContent).toContain('₹525 + ₹94.50 GST');
    expect(pack.textContent).toContain('₹619.50');
  });

  it('is the listed price in another currency, with no GST', async () => {
    const pack = await sell(550, 'EUR');
    expect(pack.textContent).toContain('€5.50');
    expect(screen.queryByText(/GST/)).toBeNull();
  });
});
