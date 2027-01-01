import { expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';
import { savePayment, type PaymentFacts } from './received-payments';

const PAYMENT: PaymentFacts = {
  gateway: 'razorpay',
  paymentId: 'pay_1',
  orderId: 'order_1',
  subscriptionId: null,
  invoiceId: null,
  amount: 58882,
  currency: 'INR',
  paidAt: null,
};
type Admin = Parameters<typeof savePayment>[0];

it('[BIL-015] asks for the invoice of every payment it saves', async () => {
  const issue = vi.fn(() => 'issued');
  const admin = memorySupabase({}, { issue_billing_invoice: issue });
  const owner = { accountId: 'acc-1', kind: 'credit_topup' as const };
  await expect(
    savePayment(admin as unknown as Admin, owner, PAYMENT)
  ).resolves.toBe(true);
  expect(issue).toHaveBeenCalledWith({
    p_gateway: 'razorpay',
    p_payment_id: 'pay_1',
  });
});

it('[BIL-015] keeps the payment when its invoice fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const admin = {
    rpc: async (name: string) =>
      name === 'save_billing_payment'
        ? { data: [], error: null }
        : { data: null, error: { message: 'down' } },
  };
  await expect(
    savePayment(
      admin as unknown as Admin,
      { accountId: 'acc-1', kind: 'credit_topup' },
      PAYMENT
    )
  ).resolves.toBe(true);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
