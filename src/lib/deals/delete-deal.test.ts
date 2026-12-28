import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let lookup: { data: { property_id: string | null } | null; error: unknown };
let deletes: string[];
let docs: { storage_path: string }[];
let removed: string[][];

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
        eq: () => builder,
        update: () => builder,
        maybeSingle: async () => lookup,
        delete: () => {
          deletes.push(table);
          return builder;
        },
        then: (resolve: unknown) =>
          Promise.resolve({
            data: table === 'deal_documents' ? docs : [{ id: 'deal-1' }],
            error: null,
          }).then(resolve as (v: unknown) => unknown),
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
