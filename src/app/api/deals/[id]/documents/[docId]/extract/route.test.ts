import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let doc: Record<string, unknown>;
let burns: number;
let downloads: string[];

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    const query = {
      select: () => query,
      update: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: doc, error: null }),
      single: async () => ({ data: { id: 'doc-1' }, error: null }),
    };
    return {
      accountId: 'acc-1',
      userId: 'user-1',
      supabase: { from: () => query },
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

vi.mock('@/lib/credits/burn', () => ({
  burnCredits: async () => {
    burns += 1;
    return { success: true };
  },
}));

vi.mock('@/lib/invoices/document-extract', () => ({
  isExtractableMimeType: () => true,
  extractDocumentFields: async () => ({ name: 'Asha' }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        download: async (key: string) => {
          downloads.push(key);
          return { data: new Blob(['x']), error: null };
        },
      }),
    },
  }),
}));

import { POST } from './route';

const read = () =>
  POST(new Request('http://test/extract', { method: 'POST' }), {
    params: Promise.resolve({ id: 'deal-1', docId: 'doc-1' }),
  });

const row = (storage_path: string) => ({
  id: 'doc-1',
  storage_path,
  mime_type: 'application/pdf',
  category: 'aadhaar',
});

beforeEach(() => {
  doc = row('deal-documents/acc-1/deal-1/1-id.pdf');
  burns = 0;
  downloads = [];
});

describe('POST /api/deals/[id]/documents/[docId]/extract', () => {
  it("reads the deal's own document", async () => {
    expect((await read()).status).toBe(200);
    expect(burns).toBe(1);
    expect(downloads).toEqual(['acc-1/deal-1/1-id.pdf']);
  });

  it.each([
    ...foreignStoragePaths('deal-documents', 'acc-1/deal-1'),
    ['in another deal', 'deal-documents/acc-1/deal-2/1-id.pdf'],
  ])(
    '[ACC-043] neither reads a file %s nor charges for it',
    async (_, path) => {
      doc = row(path);
      expect((await read()).status).toBe(404);
      expect(burns).toBe(0);
      expect(downloads).toEqual([]);
    }
  );
});
