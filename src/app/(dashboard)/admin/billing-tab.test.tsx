// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { PaymentRefundRow } from '@/lib/billing/analytics';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const charts = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('@/components/tremor/bar-chart', () => ({
  BarChart: (props: Record<string, unknown>) => {
    charts.push(props);
    return null;
  },
}));

import BillingTab from './billing-tab';

const refund: PaymentRefundRow = {
  id: 'refund-1',
  razorpay_refund_id: 'rfnd_1',
  razorpay_payment_id: 'pay_1',
  kind: 'subscription',
  status: 'processed',
  amount: 50000,
  payment_amount: 219900,
  currency: 'INR',
  refunded_at: '2026-12-28T06:00:00Z',
  credits_removed: 0,
  unused_credits: 1500,
  account_name: 'Acme Homes',
  plan: 'team',
};

const month = {
  month: '2026-12',
  newAccounts: 1,
  upgrades: 0,
  downgrades: 0,
  cancellations: 0,
  payments: 1,
  subscriptionRevenue: 2199,
  topupRevenue: 100,
  refunds: 0,
  creditsPurchased: 0,
  aiCreditsBurned: 0,
};

let refunds: PaymentRefundRow[];
let refunded: number;
let answer: () => Response;
let writes: string[];

beforeEach(() => {
  refunds = [refund];
  refunded = 500;
  writes = [];
  charts.length = 0;
  toasts.success.mockClear();
  toasts.error.mockClear();
  answer = () => {
    refunds = [{ ...refund, credits_removed: 1500, unused_credits: 0 }];
    return Response.json({ data: { removed: 1500 } });
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method) {
      writes.push(`${init.method} ${url}`);
      return answer();
    }
    return Response.json({
      summary: {
        mrr: 2199,
        paidAccounts: 1,
        totalAccounts: 1,
        planCounts: { starter: 0, solo_pro: 0, team: 1, agency: 0 },
        mrrByPlan: { starter: 0, solo_pro: 0, team: 2199, agency: 0 },
      },
      plans: [],
      monthly: [{ ...month, refunds: refunded }],
      refunds,
      recentEvents: [],
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <BillingTab />
    </QueryClientProvider>
  );

const revenueChart = () =>
  charts.find((chart) =>
    (chart.categories as string[]).includes('Subscriptions')
  )!;

describe('[BIL-009] refunds in Admin → Billing', () => {
  it('takes refunds off the revenue', async () => {
    open();
    expect(await screen.findByText('₹1,799')).toBeTruthy();
    expect(screen.getByText('After ₹500 refunded, incl. any GST')).toBeTruthy();
    expect(revenueChart().categories).toEqual([
      'Subscriptions',
      'Top-ups',
      'Refunds',
    ]);
    expect(revenueChart().data).toEqual([
      expect.objectContaining({ Subscriptions: 2199, Refunds: -500 }),
    ]);
  });

  it('leaves the revenue chart as it was while there are none', async () => {
    refunds = [];
    refunded = 0;
    open();
    expect(await screen.findByText('No refunds yet.')).toBeTruthy();
    expect(screen.getByText('₹2,299')).toBeTruthy();
    expect(revenueChart().categories).toEqual(['Subscriptions', 'Top-ups']);
  });

  it('shows a part refund and that the plan is still running', async () => {
    open();
    const row = (await screen.findByText('Acme Homes')).closest('tr')!;
    expect(row.textContent).toContain('Still on Team');
    expect(row.textContent).toContain('₹500 of ₹2,199');
    expect(row.textContent).toContain('Refunded');
  });

  it('says nothing about the plan of a refund that did not go through', async () => {
    refunds = [
      { ...refund, status: 'failed', unused_credits: 0 },
      {
        ...refund,
        id: 'refund-2',
        kind: 'unmatched',
        account_name: null,
        plan: 'starter',
        unused_credits: 0,
      },
    ];
    open();
    expect(await screen.findByText('Failed')).toBeTruthy();
    expect(screen.getByText('No workspace')).toBeTruthy();
    expect(screen.queryByText(/Still on/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Take back/ })).toBeNull();
  });

  it('takes credits back only after a confirmation, then reloads', async () => {
    open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Take back 1,500 unused' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Acme Homes');
    expect(writes).toEqual([]);

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Take back credits' })
    );
    expect(await screen.findByText('1,500 taken back')).toBeTruthy();
    expect(writes).toEqual(['POST /api/admin/refunds/refund-1/remove-credits']);
    expect(toasts.success).toHaveBeenCalledWith(
      '1,500 credits taken back from Acme Homes'
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('takes nothing when the admin keeps them', async () => {
    open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Take back 1,500 unused' })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Keep them' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes).toEqual([]);
  });

  it('shows why they could not be taken back', async () => {
    answer = () =>
      Response.json(
        { error: 'There are no unused credits left to take back.' },
        { status: 409 }
      );
    open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Take back 1,500 unused' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Take back credits' })
    );
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'There are no unused credits left to take back.'
      )
    );
    expect(toasts.success).not.toHaveBeenCalled();
  });
});
