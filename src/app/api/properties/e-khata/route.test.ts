import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let documents: string[];
let updates: Record<string, unknown>[];
let burns: number;
let downloads: string[];

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    let updating = false;
    const query = {
      select: () =>
        updating
          ? Promise.resolve({ data: [{ id: 'prop-1' }], error: null })
          : query,
      eq: () => query,
      update: (row: Record<string, unknown>) => {
        updating = true;
        updates.push(row);
        return query;
      },
      maybeSingle: async () => ({
        data: { id: 'prop-1', documents },
        error: null,
      }),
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

vi.mock('@/lib/inventory/e-khata', () => ({
  extractEKhata: async () => ({ epid: '1234567890' }),
}));

vi.mock('@/lib/inventory/e-khata-fields', async (load) => ({
  ...(await load<object>()),
  isReadableEKhata: () => true,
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

const read = (path: unknown) =>
  POST(
    new Request('http://test/api/properties/e-khata', {
      method: 'POST',
      body: JSON.stringify({
        path,
        mime_type: 'application/pdf',
        property_id: 'prop-1',
      }),
    })
  );

beforeEach(() => {
  documents = [];
  updates = [];
  burns = 0;
  downloads = [];
});

describe('POST /api/properties/e-khata', () => {
  it("reads the caller's own upload and files it on the listing", async () => {
    const path = 'property-documents/acc-1/e-khata.pdf';
    expect((await read(path)).status).toBe(200);
    expect(downloads).toEqual(['acc-1/e-khata.pdf']);
    expect(burns).toBe(1);
    expect(updates).toEqual([
      { documents: [JSON.stringify({ url: path, title: 'e-Khata' })] },
    ]);
  });

  it.each([
    ...foreignStoragePaths('property-documents', 'acc-1'),
    ['that is not text', 42],
  ])(
    '[ACC-044] neither reads, charges for nor files a document %s',
    async (_, path) => {
      expect((await read(path)).status).toBe(400);
      expect(downloads).toEqual([]);
      expect(burns).toBe(0);
      expect(updates).toEqual([]);
    }
  );
});
