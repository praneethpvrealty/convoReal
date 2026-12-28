import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let doc: Record<string, unknown>;
let events: string[];
let downloads: string[];
let signed: [string, number][];

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { publicDealShare: {} },
}));

vi.mock('@/lib/deals/share-server', () => ({
  clientIp: () => '127.0.0.1',
  unlockFromRequest: () => null,
  resolveShareLink: async () => ({
    state: 'live',
    link: {
      id: 'link-1',
      account_id: 'acc-1',
      deal_id: 'deal-1',
      otp_required: false,
    },
    stakeholder: { id: 'st-1', name: 'Asha' },
  }),
  loadShareSources: async () => ({ siblings: [{ id: 'deal-2' }] }),
  logShareAccess: async (_db: unknown, _link: unknown, event: string) => {
    events.push(event);
  },
}));

vi.mock('@/lib/deals/external-view', () => ({
  canStakeholderOpenDocument: () => true,
  stakeholderTwinOn: () => true,
}));

vi.mock('@/lib/storage/watermark', () => ({
  watermarkLabel: () => 'Asha',
  watermarkImage: async (buffer: Buffer) => ({
    buffer,
    contentType: 'image/jpeg',
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: doc, error: null }),
    };
    return {
      from: () => query,
      storage: {
        from: () => ({
          download: async (key: string) => {
            downloads.push(key);
            return { data: new Blob(['x']), error: null };
          },
          createSignedUrl: async (key: string, ttl: number) => {
            signed.push([key, ttl]);
            return {
              data: { signedUrl: `https://cdn.test/${key}` },
              error: null,
            };
          },
        }),
      },
    };
  },
}));

import { GET } from './route';

const open = () =>
  GET(new Request('http://test/api/public/deal-share/token/documents/doc-1'), {
    params: Promise.resolve({ token: 'token', docId: 'doc-1' }),
  });

const row = (
  storage_path: string,
  mime_type = 'application/pdf',
  deal_id = 'deal-1'
) => ({
  id: 'doc-1',
  deal_id,
  title: 'Deed',
  storage_path,
  mime_type,
  visibility: 'all_parties',
  superseded_by: null,
});

beforeEach(() => {
  events = [];
  downloads = [];
  signed = [];
});

describe('GET /api/public/deal-share/[token]/documents/[docId]', () => {
  it('hands over a PDF through a link that lasts a minute', async () => {
    doc = row('deal-documents/acc-1/deal-1/1-deed.pdf');
    expect((await open()).status).toBe(307);
    expect(signed).toEqual([['acc-1/deal-1/1-deed.pdf', 60]]);
    expect(events).toEqual(['document_view']);
  });

  it('streams a photo through the watermark', async () => {
    doc = row('deal-documents/acc-1/deal-1/1-deed.jpg', 'image/jpeg');
    expect((await open()).status).toBe(200);
    expect(downloads).toEqual(['acc-1/deal-1/1-deed.jpg']);
    expect(signed).toEqual([]);
  });

  it("opens a sibling deal's document from that deal's folder", async () => {
    doc = row(
      'deal-documents/acc-1/deal-2/1-deed.pdf',
      'application/pdf',
      'deal-2'
    );
    expect((await open()).status).toBe(307);
    expect(signed).toEqual([['acc-1/deal-2/1-deed.pdf', 60]]);
  });

  it.each([
    ...foreignStoragePaths('deal-documents', 'acc-1/deal-1'),
    ['in another deal', 'deal-documents/acc-1/deal-3/1-deed.pdf'],
  ])('[ACC-044] serves nothing for a file %s', async (_, path) => {
    for (const mime of ['application/pdf', 'image/jpeg']) {
      doc = row(path, mime);
      expect((await open()).status).toBe(404);
    }
    expect(downloads).toEqual([]);
    expect(signed).toEqual([]);
    expect(events).toEqual([]);
  });
});
