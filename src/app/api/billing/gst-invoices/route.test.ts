import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const h = vi.hoisted(() => ({ role: 'owner' }));
const row = (id: string, account_id: string, created_at: string) => ({
  id,
  account_id,
  created_at,
  invoice_number: `CR/26-27/${id}`,
  invoice_date: '2027-01-02',
  seller_name: 'Seller',
  seller_address_lines: ['2 Road'],
  seller_gstin: '29ABCDE1234F1ZW',
  customer_name: 'Acme',
  customer_address_lines: ['1 Road'],
  customer_gstin: null,
  place_of_supply_code: '29',
  description: '500 AI credits',
  sac: '9984',
  currency: 'INR',
  taxable_amount: 49900,
  gst_rate: 18,
  cgst: 4491,
  sgst: 4491,
  igst: 0,
  total: 58882,
});
const store = {
  billing_invoices: [
    row('00001', 'acc-1', '2027-01-01'),
    row('00002', 'acc-2', '2027-01-02'),
    row('00003', 'acc-1', '2027-01-03'),
  ],
};

vi.mock('@/lib/auth/account', async (original) => {
  const actual = await original<typeof import('@/lib/auth/account')>();
  return {
    ...actual,
    requireRole: async (min: string) => {
      if (h.role !== min) throw new actual.ForbiddenError('owner only');
      return { accountId: 'acc-1' };
    },
  };
});
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(store),
}));

const { GET } = await import('./route');
const { GET: PDF } = await import('./[id]/pdf/route');
const pdf = (id: string) =>
  PDF(new Request('http://test/pdf?download=1'), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  h.role = 'owner';
});

describe('[BIL-015] a workspace’s GST invoices', () => {
  it('lists its own, newest first', async () => {
    const { data } = await (await GET()).json();
    expect(data.map((invoice: { id: string }) => invoice.id)).toEqual([
      '00003',
      '00001',
    ]);
  });

  it('downloads one as a PDF named by its number', async () => {
    const res = await pdf('00001');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toBe(
      'attachment; filename="Invoice-CR-26-27-00001.pdf"'
    );
    expect((await res.text()).slice(0, 5)).toBe('%PDF-');
  });

  it('does not open another workspace’s', async () => {
    expect((await pdf('00002')).status).toBe(404);
  });

  it('is for the owner only', async () => {
    h.role = 'admin';
    expect((await GET()).status).toBe(403);
    expect((await pdf('00001')).status).toBe(403);
  });
});
