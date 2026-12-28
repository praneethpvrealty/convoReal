import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let doc: Record<string, unknown> | null;
let deleted: number;
let signed: [string, string][];
let removed: string[][];

const account = async () => {
  let deleting = false;
  const query = {
    select: () => (deleting ? Promise.resolve(result()) : query),
    eq: () => query,
    maybeSingle: async () => ({ data: doc, error: null }),
    delete: () => {
      deleting = true;
      return query;
    },
  };
  const result = () => {
    deleted += 1;
    return { data: [{ id: 'doc-1' }], error: null };
  };
  return {
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: { from: () => query },
  };
};

vi.mock('@/lib/auth/account', () => ({
  requireRole: () => account(),
  requireWriteRole: () => account(),
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (key: string) => {
          signed.push([bucket, key]);
          return {
            data: { signedUrl: `https://cdn.test/${key}` },
            error: null,
          };
        },
        remove: async (keys: string[]) => {
          removed.push(keys);
          return { error: null };
        },
      }),
    },
  }),
}));

import { DELETE, GET } from './route';

const params = Promise.resolve({ id: 'deal-1', docId: 'doc-1' });
const get = (query = '') =>
  GET(new Request(`http://test/api/deals/deal-1/documents/doc-1${query}`), {
    params,
  });
const remove = () =>
  DELETE(new Request('http://test/api/deals/deal-1/documents/doc-1'), {
    params,
  });

const own = 'deal-documents/acc-1/deal-1/1-deed.pdf';
const row = (storage_path: string) => ({
  id: 'doc-1',
  storage_path,
  status: null,
  superseded_by: null,
});

const foreign = [
  ...foreignStoragePaths('deal-documents', 'acc-1/deal-1'),
  ['in another deal', 'deal-documents/acc-1/deal-2/1-deed.pdf'],
];

beforeEach(() => {
  doc = row(own);
  deleted = 0;
  signed = [];
  removed = [];
});

describe('GET /api/deals/[id]/documents/[docId]', () => {
  it('[INV-005] redirects the browser to a signed link', async () => {
    const res = await get();
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'https://cdn.test/acc-1/deal-1/1-deed.pdf'
    );
    expect(signed).toEqual([['deal-documents', 'acc-1/deal-1/1-deed.pdf']]);
  });

  it('[INV-005] hands the mobile app the same link as JSON', async () => {
    const res = await get('?format=json');
    expect(await res.json()).toEqual({
      data: { url: 'https://cdn.test/acc-1/deal-1/1-deed.pdf' },
    });
  });

  it('answers a missing document as not found', async () => {
    doc = null;
    expect((await get()).status).toBe(404);
    expect(signed).toEqual([]);
  });

  it.each(foreign)('[ACC-044] signs nothing for a file %s', async (_, path) => {
    doc = row(path);
    expect((await get()).status).toBe(404);
    expect((await get('?format=json')).status).toBe(404);
    expect(signed).toEqual([]);
  });
});

describe('DELETE /api/deals/[id]/documents/[docId]', () => {
  it('[INV-005] removes the row and its file', async () => {
    expect((await remove()).status).toBe(200);
    expect(deleted).toBe(1);
    expect(removed).toEqual([['acc-1/deal-1/1-deed.pdf']]);
  });

  it.each(foreign)(
    '[ACC-044] removes the row but not a file %s',
    async (_, path) => {
      doc = row(path);
      expect((await remove()).status).toBe(200);
      expect(deleted).toBe(1);
      expect(removed).toEqual([]);
    }
  );
});
