import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  uploads: [] as { path: string; body: Buffer; contentType: string }[],
  updated: null as { images: string[] } | null,
  flyer: null as Buffer | null,
}));

const row = {
  id: 'prop-1',
  title: 'Plot',
  images: ['property-images/acct-1/img-1.jpg'],
};

const table = (name: string) => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    update: (value: { images: string[] }) => {
      state.updated = value;
      return chain;
    },
    maybeSingle: async () => ({
      data: name === 'properties' ? row : { currency: 'INR' },
      error: null,
    }),
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: [{ id: 'prop-1' }], error: null }),
  };
  return chain;
};

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    userId: 'user-1',
    accountId: 'acct-1',
    supabase: {
      from: table,
      storage: {
        from: () => ({
          upload: async (
            path: string,
            body: Buffer,
            options: { contentType: string }
          ) => {
            state.uploads.push({
              path,
              body,
              contentType: options.contentType,
            });
            return { error: null };
          },
        }),
      },
    },
  }),
  toErrorResponse: (err: unknown) => {
    throw err;
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
  RATE_LIMITS: { flyerRender: {} },
}));
vi.mock('@/lib/inventory/flyer-render', () => ({
  renderFlyer: async () => new Response(new Uint8Array(state.flyer!)),
}));

import { isFlyerImage } from '@/lib/showcase/deal-floor';
import { POST } from './route';

const call = async (save: boolean) => {
  const response = await POST(
    new Request('http://localhost/api/properties/prop-1/flyer', {
      method: 'POST',
      body: JSON.stringify({ template: 'minimalist', save }),
    }),
    { params: Promise.resolve({ id: 'prop-1' }) }
  );
  expect(response.status).toBe(200);
  return response.json();
};

beforeEach(async () => {
  state.uploads = [];
  state.updated = null;
  state.flyer = await sharp({
    create: {
      width: 1080,
      height: 1080,
      channels: 4,
      background: '#1f7a4d',
      noise: { type: 'gaussian', mean: 128, sigma: 20 },
    },
  })
    .png()
    .toBuffer();
});

describe('[PRP-099] POST /api/properties/[id]/flyer', () => {
  it('stores the saved flyer as a full-size, full-colour JPEG cover', async () => {
    await call(true);
    const [saved] = state.uploads;
    const meta = await sharp(saved.body).metadata();
    expect(meta).toMatchObject({
      format: 'jpeg',
      width: 1080,
      height: 1080,
      chromaSubsampling: '4:4:4',
    });
    expect(saved.contentType).toBe('image/jpeg');
    expect(saved.body.length).toBeLessThan(state.flyer!.length / 2);
    expect(saved.path).toMatch(/^acct-1\/flyer-.*\.jpg$/);
    expect(isFlyerImage(saved.path)).toBe(true);
    expect(state.updated?.images).toEqual([
      `property-images/${saved.path}`,
      ...row.images,
    ]);
  });

  it('previews without storing anything', async () => {
    const body = await call(false);
    expect(body.data.image).toMatch(/^data:image\/png;base64,/);
    expect(state.uploads).toHaveLength(0);
  });

  it('has the web dialog save a JPEG too, keeping its download a PNG', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/inventory/flyer-creator-dialog.tsx'),
      'utf8'
    );
    const save = source.slice(
      source.indexOf('const uploadFlyerToProperty'),
      source.indexOf('const handleDownload')
    );
    expect(save).toContain("contentType: 'image/jpeg'");
    expect(save).not.toMatch(/image\/png|\.png/);
    expect(source.slice(source.indexOf('const handleDownload'))).toContain(
      "toDataURL('image/png')"
    );
  });
});
