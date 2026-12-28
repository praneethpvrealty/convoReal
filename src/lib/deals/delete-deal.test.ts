import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let lookup: { data: { property_id: string | null } | null; error: unknown };
let deletes: string[];
let docs: { storage_path: string }[];
let removed: string[][];
let refusal: { code: string; message: string } | null;
let invoices: { data: unknown; error: unknown };
let invoiceFilters: unknown[][];

vi.mock('@/lib/invoices/server', () => ({ DEAL_DOCUMENT_BUCKET: 'deal-docs' }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        remove: async (keys: string[]) => {
          removed.push(keys);
          return { error: null };
        },
      }),
    },
  }),
}));

function fakeDb() {
  return {
    from(table: string) {
      const builder: Record<string, (...args: unknown[]) => unknown> = {
        select: () => builder,
        eq: (...args) => {
          if (table === 'invoices') invoiceFilters.push(['eq', ...args]);
          return builder;
        },
        neq: (...args) => {
          invoiceFilters.push(['neq', ...args]);
          return builder;
        },
        order: async () => invoices,
        update: () => builder,
        maybeSingle: async () => lookup,
        delete: () => {
          deletes.push(table);
          return builder;
        },
        then: (resolve: unknown) =>
          Promise.resolve(
            refusal && table === 'deals'
              ? { data: null, error: refusal }
              : {
                  data: table === 'deal_documents' ? docs : [{ id: 'deal-1' }],
                  error: null,
                }
          ).then(resolve as (v: unknown) => unknown),
      };
      return builder;
    },
  };
}

const { deleteDealWithCleanup } = await import('./delete-deal');

beforeEach(() => {
  lookup = { data: { property_id: null }, error: null };
  deletes = [];
  docs = [];
  removed = [];
  refusal = null;
  invoices = { data: [], error: null };
  invoiceFilters = [];
});

describe('[JRN-011] deleteDealWithCleanup', () => {
  it('reports a failed lookup as a 500, not as a missing deal', async () => {
    lookup = { data: null, error: { message: 'connection reset' } };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await deleteDealWithCleanup(
      { supabase: fakeDb() as never, accountId: 'acc-1' },
      'deal-1'
    );
    spy.mockRestore();
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(deletes).toEqual([]);
  });

  it('answers 404 for a deal outside the account', async () => {
    lookup = { data: null, error: null };
    const result = await deleteDealWithCleanup(
      { supabase: fakeDb() as never, accountId: 'acc-1' },
      'deal-1'
    );
    expect(result).toEqual({ ok: false, status: 404, error: 'Deal not found' });
    expect(deletes).toEqual([]);
  });

  it('deletes the deal once it is found', async () => {
    const result = await deleteDealWithCleanup(
      { supabase: fakeDb() as never, accountId: 'acc-1' },
      'deal-1'
    );
    expect(result).toEqual({ ok: true });
    expect(deletes).toEqual(['deals']);
  });

  it("[ACC-044] removes only the files in the deal's own folder", async () => {
    docs = [
      { storage_path: 'deal-docs/acc-1/deal-1/1-deed..pdf' },
      ...foreignStoragePaths('deal-docs', 'acc-1/deal-1').map(([, path]) => ({
        storage_path: path,
      })),
      { storage_path: 'deal-docs/acc-1/deal-2/1-deed.pdf' },
    ];
    const result = await deleteDealWithCleanup(
      { supabase: fakeDb() as never, accountId: 'acc-1' },
      'deal-1'
    );
    expect(result).toEqual({ ok: true });
    expect(removed).toEqual([['acc-1/deal-1/1-deed..pdf']]);
  });
});

describe('[INV-010] a deal with an invoice on record', () => {
  const FROZEN =
    'Invoice INV-7 is issued and its contents can no longer change. Cancel it and raise a new one.';
  const remove = async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await deleteDealWithCleanup(
      { supabase: fakeDb() as never, accountId: 'acc-1' },
      'deal-1'
    );
    spy.mockRestore();
    return result;
  };

  it('says the invoice is why, and names it', async () => {
    refusal = { code: '23514', message: FROZEN };
    invoices = {
      data: [{ invoice_number: 'INV-7' }, { invoice_number: 'INV-9' }],
      error: null,
    };
    expect(await remove()).toEqual({
      ok: false,
      status: 409,
      code: 'DEAL_HAS_INVOICE',
      error:
        "This deal has an invoice on record (INV-7, INV-9), so it can't be deleted: the invoice can only be opened from the deal's page. If the deal fell through, mark it lost instead.",
    });
    expect(invoiceFilters).toEqual([
      ['eq', 'deal_id', 'deal-1'],
      ['eq', 'account_id', 'acc-1'],
      ['neq', 'status', 'draft'],
    ]);
  });

  it('reads properly for a cancelled draft, which never had a number', async () => {
    refusal = { code: '23514', message: FROZEN };
    invoices = { data: [{ invoice_number: null }], error: null };
    expect(await remove()).toMatchObject({
      error: expect.stringMatching(/^This deal has an invoice on record, so/),
    });
  });

  it.each([
    ['another rule refused it', '23514', { data: [], error: null }],
    ['it failed for another reason', '57014', { data: [{}], error: null }],
  ])('does not blame an invoice when %s', async (_why, code, found) => {
    refusal = { code, message: 'something else' };
    invoices = found;
    expect(await remove()).toEqual({
      ok: false,
      status: 500,
      error: 'something else',
    });
  });
});
