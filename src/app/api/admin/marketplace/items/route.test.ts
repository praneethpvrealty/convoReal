import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  item: null as Record<string, unknown> | null,
  copiesMadeAt: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'admin-1' }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const builder = {
        insert: (row: Row) => {
          if (table === 'marketplace_items') {
            state.item = {
              id: 'item-1',
              price_cents: 0,
              currency: 'INR',
              ...row,
            };
          }
          return builder;
        },
        update: (row: Row) => {
          if (table === 'marketplace_items') {
            state.item = { ...state.item, ...row };
          }
          return builder;
        },
        select: () => builder,
        eq: () => builder,
        single: async () => ({
          data: table === 'flows' ? { id: 'flow-1', name: 'Mine' } : state.item,
          error: null,
        }),
        maybeSingle: async () => ({ data: state.item, error: null }),
        then: (resolve: (value: { data: []; error: null }) => void) =>
          resolve({ data: [], error: null }),
      };
      return builder;
    },
    rpc: async () => {
      state.copiesMadeAt.push({ ...state.item });
      return { data: null, error: null };
    },
  }),
}));

import { TEMPLATE_PRICE_ERROR } from '@/lib/marketplace/price';
import { POST } from './route';
import { PATCH } from './[id]/route';

const create = (body: Row) =>
  POST(
    new Request('http://test/api/admin/marketplace/items', {
      method: 'POST',
      body: JSON.stringify({
        source_type: 'flow',
        source_id: 'flow-1',
        ...body,
      }),
    })
  );

const update = (body: Row) =>
  PATCH(
    new Request('http://test/api/admin/marketplace/items/item-1', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'item-1' }) }
  );

beforeEach(() => {
  state.item = null;
  state.copiesMadeAt = [];
});

describe('[MKT-001] creating a marketplace item', () => {
  it('saves the typed price and currency before any workspace gets a copy', async () => {
    const res = await create({
      price_cents: 1000,
      currency: 'USD',
      published: true,
    });

    expect(res.status).toBe(201);
    expect((await res.json()).item).toMatchObject({
      price_cents: 1000,
      currency: 'USD',
      published: true,
    });
    expect(state.copiesMadeAt).toEqual([
      expect.objectContaining({ price_cents: 1000, currency: 'USD' }),
    ]);
  });

  it('is free only when no price or 0 is given', async () => {
    await create({});
    expect(state.item).toMatchObject({ price_cents: 0, currency: 'INR' });
    await create({ price_cents: 0 });
    expect(state.item).toMatchObject({ price_cents: 0 });
  });

  it.each([
    ['a price sent as text', { price_cents: '49900' }],
    ['a null price', { price_cents: null }],
    ['a fraction', { price_cents: 499.5 }],
    ['a negative price', { price_cents: -1 }],
    ['an unknown currency', { price_cents: 49900, currency: 'XYZ' }],
  ])('refuses %s and creates nothing', async (_label, body) => {
    const res = await create({ ...body, published: true });

    expect(res.status).toBe(400);
    expect(state.item).toBeNull();
    expect(state.copiesMadeAt).toEqual([]);
  });
});

describe('[MKT-001] updating a marketplace item', () => {
  beforeEach(() => {
    state.item = {
      id: 'item-1',
      name: 'Old',
      price_cents: 0,
      currency: 'INR',
      published: false,
    };
  });

  it('applies the price and name before publishing in the same request', async () => {
    const res = await update({
      published: true,
      price_cents: 49900,
      name: 'New',
    });

    expect(res.status).toBe(200);
    expect(state.copiesMadeAt).toEqual([
      expect.objectContaining({ price_cents: 49900, name: 'New' }),
    ]);
  });

  it('refuses a bad price without publishing', async () => {
    const res = await update({ published: true, price_cents: 499.5 });

    expect(res.status).toBe(400);
    expect(state.item).toMatchObject({ published: false, price_cents: 0 });
    expect(state.copiesMadeAt).toEqual([]);
  });

  it('changes only the published state when nothing else is sent', async () => {
    state.item = { ...state.item, price_cents: 49900, published: true };
    const res = await update({ published: false });

    expect(res.status).toBe(200);
    expect(state.item).toMatchObject({ published: false, price_cents: 49900 });
    expect(state.copiesMadeAt).toEqual([]);
  });
});

describe('[MKT-005] a built-in template cannot be sold', () => {
  const template = { source_type: 'template', source_id: 'welcome_menu' };

  it('refuses a price on creation and creates nothing', async () => {
    const res = await create({ ...template, price_cents: 49900 });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEMPLATE_PRICE_ERROR);
    expect(state.item).toBeNull();
  });

  it('still publishes one for free', async () => {
    const res = await create({ ...template, published: true });

    expect(res.status).toBe(201);
    expect(state.item).toMatchObject({ price_cents: 0, published: true });
  });

  it.each([
    ['pricing a free one', { price_cents: 0 }, { price_cents: 49900 }],
    ['publishing a priced one', { price_cents: 49900 }, { published: true }],
  ])('refuses %s and changes nothing', async (_label, current, body) => {
    const before = { id: 'item-1', published: false, ...template, ...current };
    state.item = { ...before };
    const res = await update({ ...body, name: 'New' });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEMPLATE_PRICE_ERROR);
    expect(state.item).toEqual(before);
    expect(state.copiesMadeAt).toEqual([]);
  });

  it.each([
    ['making a priced one free', { price_cents: 0, published: true }],
    ['taking a priced one off sale', { published: false }],
  ])('allows %s', async (_label, body) => {
    state.item = {
      id: 'item-1',
      published: true,
      ...template,
      price_cents: 49900,
    };
    const res = await update(body);

    expect(res.status).toBe(200);
    expect(state.item).toMatchObject(body);
  });
});
