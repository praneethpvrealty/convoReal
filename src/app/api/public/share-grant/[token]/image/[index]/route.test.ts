import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 'k'.repeat(48);
const state: { row: Record<string, unknown>; downloads: string[] } = {
  row: {},
  downloads: [],
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: state.row, error: null }),
    };
    return {
      from: () => query,
      storage: {
        from: (bucket: string) => ({
          download: async (key: string) => {
            state.downloads.push(`${bucket}/${key}`);
            return { data: new Blob(['x']), error: null };
          },
        }),
      },
    };
  },
}));

vi.mock('@/lib/storage/watermark', () => ({
  watermarkLabel: () => 'label',
  watermarkImage: async (buffer: Buffer) => ({
    buffer,
    contentType: 'image/jpeg',
  }),
}));

import { GET } from './route';

const listing = (account_id: string, path: string) => ({
  account_id,
  private_images: [path],
});

const open = () =>
  GET(new Request('http://test/share-grant'), {
    params: Promise.resolve({ token: TOKEN, index: '0' }),
  });

beforeEach(() => {
  state.downloads = [];
  state.row = {
    id: 'row-1',
    account_id: 'account-1',
    token: TOKEN,
    reveal_private_images: true,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    revoked_at: null,
    contact: null,
    property: listing('account-1', 'property-images-private/account-1/a.jpg'),
  };
});

describe('[MED-010] GET /api/public/share-grant/[token]/image/[index]', () => {
  it('serves the photo of the listing it was made for', async () => {
    const res = await open();
    expect(res.status).toBe(200);
    expect(state.downloads).toEqual([
      'property-images-private/account-1/a.jpg',
    ]);
  });

  it('serves nothing when the listing belongs to another workspace', async () => {
    state.row.property = listing(
      'account-2',
      'property-images-private/account-2/a.jpg'
    );
    expect((await open()).status).toBe(404);
    expect(state.downloads).toEqual([]);
  });

  it.each([
    'property-images-private/account-2/a.jpg',
    'property-images-private/account-1/../account-2/a.jpg',
    'property-images-private/account-1/%2e%2e/account-2/a.jpg',
  ])('serves nothing for %s', async (path) => {
    state.row.property = listing('account-1', path);
    expect((await open()).status).toBe(404);
    expect(state.downloads).toEqual([]);
  });

  it('answers an expired link to another workspace as not found', async () => {
    state.row.property = listing(
      'account-2',
      'property-images-private/account-2/a.jpg'
    );
    state.row.expires_at = '2020-01-01T00:00:00Z';
    expect((await open()).status).toBe(404);
  });
});
