import { beforeEach, describe, expect, it, vi } from 'vitest';

const state: {
  property: Record<string, unknown>;
  storage: string[];
  updates: Record<string, unknown>[];
} = { property: {}, storage: [], updates: [] };

vi.mock('@/lib/auth/account', () => ({
  ForbiddenError: class extends Error {},
  requireRole: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      update: (values: Record<string, unknown>) => {
        state.updates.push(values);
        return query;
      },
      maybeSingle: async () => ({ data: state.property, error: null }),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: [{ id: 'prop-1' }], error: null }),
    };
    return {
      accountId: 'account-1',
      role: 'admin',
      userId: 'user-1',
      supabase: { from: () => query },
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        download: async (key: string) => {
          state.storage.push(`download ${bucket}/${key}`);
          return { data: new Blob(['x'], { type: 'image/jpeg' }), error: null };
        },
        upload: async (key: string) => {
          state.storage.push(`upload ${bucket}/${key}`);
          return { error: null };
        },
        remove: async ([key]: string[]) => {
          state.storage.push(`remove ${bucket}/${key}`);
          return { error: null };
        },
      }),
    },
  }),
}));

vi.mock('@/lib/storage/purge-resized-photos', () => ({
  purgeResizedPhotos: async () => {},
}));

import { POST } from './route';

const move = (action: string, path: string) =>
  POST(
    new Request('http://test/api/properties/prop-1/private-images', {
      method: 'POST',
      body: JSON.stringify({ action, path }),
    }),
    { params: Promise.resolve({ id: 'prop-1' }) }
  );

beforeEach(() => {
  state.storage = [];
  state.updates = [];
  state.property = {
    id: 'prop-1',
    user_id: 'user-1',
    type: 'Villa',
    location_privacy: null,
    images: ['property-images/account-1/a.jpg'],
    private_images: ['property-images-private/account-1/b.jpg'],
  };
});

describe('[MED-010] POST /api/properties/[id]/private-images', () => {
  it('locks and unlocks the workspace own photos', async () => {
    const locked = await move('lock', 'property-images/account-1/a.jpg');
    expect(locked.status).toBe(200);
    expect(state.updates[0]).toMatchObject({
      images: [],
      private_images: [
        'property-images-private/account-1/b.jpg',
        'property-images-private/account-1/a.jpg',
      ],
    });

    const unlocked = await move(
      'unlock',
      'property-images-private/account-1/b.jpg'
    );
    expect(unlocked.status).toBe(200);
    expect(state.storage).toEqual([
      'download property-images/account-1/a.jpg',
      'upload property-images-private/account-1/a.jpg',
      'remove property-images/account-1/a.jpg',
      'download property-images-private/account-1/b.jpg',
      'upload property-images/account-1/b.jpg',
      'remove property-images-private/account-1/b.jpg',
    ]);
  });

  it.each([
    'property-images-private/account-2/b.jpg',
    'property-images-private/account-1/../account-2/b.jpg',
    'property-images-private/account-1/%2e%2e/account-2/b.jpg',
  ])('refuses to publish %s', async (path) => {
    state.property.private_images = [path];
    expect((await move('unlock', path)).status).toBe(403);
    expect(state.storage).toEqual([]);
    expect(state.updates).toEqual([]);
  });

  it('[SAF-005] moves nothing while ConvoReal has hidden the listing', async () => {
    state.property.moderation_hold_at = '2026-12-29';
    const path = 'property-images-private/account-1/b.jpg';
    expect((await move('unlock', path)).status).toBe(409);
    expect(state.storage).toEqual([]);
  });

  it('refuses to lock a photo in another workspace', async () => {
    const path = 'property-images/account-1/../account-2/a.jpg';
    state.property.images = [path];
    expect((await move('lock', path)).status).toBe(403);
    expect(state.storage).toEqual([]);
  });
});
