import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@/lib/auth/account';
import { memorySupabase } from '@/test/memory-supabase';

const h = vi.hoisted(() => ({ isAdmin: true, issued: [] as unknown[] }));
const store: Record<string, Record<string, unknown>[]> = {};
const waiting = [
  { gateway: 'razorpay', payment_id: 'pay_1', hold: null },
  { gateway: 'razorpay', payment_id: 'pay_2', hold: 'no_details' },
  { gateway: 'razorpay', payment_id: 'pay_3', hold: null },
];

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => {
    if (!h.isAdmin) throw new ForbiddenError('platform admins only');
    return { userId: 'user-1' };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () =>
    memorySupabase(store, {
      billing_payments_without_invoice: () => waiting,
      issue_billing_invoice: (args) => {
        h.issued.push(args.p_payment_id);
        return args.p_payment_id === 'pay_3' ? 'off' : 'issued';
      },
    }),
}));

const { GET, POST, PUT } = await import('./route');
const put = (body: unknown) =>
  PUT(
    new Request('http://test', { method: 'PUT', body: JSON.stringify(body) })
  );
const SELLER = {
  legal_name: 'Seller',
  address_lines: ['2 Road'],
  gstin: '29ABCDE1234F1ZW',
  sac: '9984',
  number_prefix: 'CR',
  issuing: true,
};

beforeEach(() => {
  h.isAdmin = true;
  h.issued = [];
  store.billing_invoice_seller = [];
});

describe('[BIL-015] /api/admin/billing-invoices', () => {
  it('has no seller until one is typed in, and lists what waits', async () => {
    expect((await (await GET()).json()).data).toEqual({
      seller: null,
      waiting,
    });
  });

  it('saves the seller, and refuses one that is not complete', async () => {
    expect((await put(SELLER)).status).toBe(200);
    expect(store.billing_invoice_seller).toMatchObject([SELLER]);
    expect((await put({ ...SELLER, gstin: '' })).status).toBe(400);
    expect(store.billing_invoice_seller).toMatchObject([SELLER]);
  });

  it('issues only what is ready, and counts what failed', async () => {
    expect((await (await POST()).json()).data).toEqual({
      issued: 1,
      failed: 1,
    });
    expect(h.issued).toEqual(['pay_1', 'pay_3']);
  });

  it('is for platform admins only', async () => {
    h.isAdmin = false;
    for (const res of [await GET(), await put(SELLER), await POST()]) {
      expect(res.status).toBe(403);
    }
    expect(h.issued).toEqual([]);
    expect(store.billing_invoice_seller).toEqual([]);
  });
});
