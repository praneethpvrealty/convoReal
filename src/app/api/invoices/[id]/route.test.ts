import { beforeEach, describe, expect, it, vi } from 'vitest';

const LINE = {
  sl_no: 1,
  sac: '997212',
  particulars: ['Brokerage'],
  taxable_value: 500000,
  basis: { type: 'percentage', deal_value: 50000000, brokerage: 1 },
};
const DISCOUNT = {
  sl_no: 2,
  sac: '',
  particulars: ['Agreed discount'],
  taxable_value: -1000,
  discount: true,
};

let saved: Record<string, unknown> | null;

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    const invoice = {
      id: 'i1',
      status: 'draft',
      deal_id: null,
      share_percent: 100,
      line_items: [LINE, DISCOUNT],
      gst_mode: 'intra',
      gst_rate: 18,
      issuer: { state_code: '29' },
      bill_to: { name: 'Ravi' },
      place_of_supply_code: '29',
    };
    const b: Record<string, unknown> = {};
    for (const method of ['select', 'eq']) b[method] = () => b;
    b.update = (row: Record<string, unknown>) => {
      saved = row;
      return b;
    };
    b.maybeSingle = async () => ({
      data: { ...invoice, ...saved },
      error: null,
    });
    b.single = b.maybeSingle;
    return { supabase: { from: () => b }, accountId: 'acct', userId: 'user' };
  },
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));

import { PATCH } from './route';

const patch = (body: unknown) =>
  PATCH(
    new Request('http://localhost/api/invoices/i1', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'i1' }) }
  );

beforeEach(() => {
  saved = null;
});

describe('PATCH /api/invoices/[id]', () => {
  it('[INV-011] changes the discount and works the totals out again', async () => {
    expect((await patch({ discount: 100000 })).status).toBe(200);
    expect(saved).toMatchObject({
      taxable_total: 400000,
      cgst: 36000,
      sgst: 36000,
      grand_total: 472000,
    });
  });

  it('[INV-011] keeps the discount for an app that does not send one', async () => {
    await patch({ line_items: [LINE, DISCOUNT] });
    expect(saved?.line_items).toHaveLength(2);
    expect(saved?.taxable_total).toBe(499000);
  });

  it('[INV-011] refuses a brokerage lowered below the saved discount', async () => {
    const res = await patch({ line_items: [{ ...LINE, taxable_value: 800 }] });
    expect(res.status).toBe(400);
    expect(saved).toBeNull();
  });

  it('[INV-011] refuses a discount as large as the brokerage', async () => {
    expect((await patch({ discount: 500000 })).status).toBe(400);
    expect((await patch({ discount: -5 })).status).toBe(400);
    expect(saved).toBeNull();
  });
});
