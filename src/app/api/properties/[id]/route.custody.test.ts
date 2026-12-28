import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = 'account-importer';
const SOURCE = 'account-source';

let row: Record<string, unknown>;
let store: Map<string, string>;
let removed: string[];

function properties() {
  let patch: Record<string, unknown> | null = null;
  const settle = () => {
    if (patch) row = { ...row, ...patch };
    patch = null;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query: any = {
    select: () => query,
    eq: () => query,
    update: (next: Record<string, unknown>) => {
      patch = next;
      return query;
    },
    maybeSingle: async () => ({ data: row, error: null }),
    single: async () => ({ data: row, error: null }),
    then: (done: (value: unknown) => unknown) => {
      settle();
      return Promise.resolve({ data: [{ id: row.id }], error: null }).then(
        done
      );
    },
  };
  return query;
}

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {},
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: ACCOUNT,
    role: 'owner',
    userId: 'user-1',
    supabase: { from: properties },
  }),
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        download: async (key: string) => {
          const body = store.get(`${bucket}/${key}`);
          return body === undefined
            ? { data: null, error: { message: 'Object not found' } }
            : { data: new Blob([body]), error: null };
        },
        upload: async (key: string, file: Blob) => {
          store.set(`${bucket}/${key}`, await file.text());
          return { error: null };
        },
        remove: async (keys: string[]) => {
          for (const key of keys) {
            removed.push(`${bucket}/${key}`);
            store.delete(`${bucket}/${key}`);
          }
          return { error: null };
        },
      }),
    },
  }),
}));

vi.mock('@/lib/storage/purge-resized-photos', () => ({
  purgeResizedPhotos: async () => {},
}));

vi.mock('@/lib/maps/google-places', () => ({
  hasGoogleMapsKey: () => false,
  geocodeAddress: vi.fn(),
}));

vi.mock('@/lib/whatsapp/catalog-sync-helper', () => ({
  autoSyncPropertyCatalogIfNeeded: vi.fn(),
  catalogSyncPendingFields: async () => ({}),
}));

import { buildSharedPropertyCopy } from '@/lib/inventory/shared-property-copy';
import { PUT } from './route';

const setVisibility = (
  showcase_visibility: string | null,
  images: unknown = row.images
) =>
  PUT(
    new Request('http://localhost/api/properties/p1', {
      method: 'PUT',
      body: JSON.stringify({ images, showcase_visibility }),
    }),
    { params: Promise.resolve({ id: 'p1' }) }
  );

const original = `property-images/${SOURCE}/a.jpg`;

beforeEach(() => {
  store = new Map([[original, 'photo a']]);
  removed = [];
  row = {
    ...buildSharedPropertyCopy(
      {
        id: 'source-listing',
        account_id: SOURCE,
        type: 'Apartment',
        images: [original],
      },
      { accountId: ACCOUNT, userId: 'user-1', ownerContactId: null }
    ),
    id: 'p1',
    private_images: [],
    gated_locked_images: [],
  };
});

describe('[MED-008] PUT /api/properties/[id] confidential switch on an imported listing', () => {
  it('leaves the original workspace its photo when the copy is gated and un-gated', async () => {
    expect((await setVisibility('teaser')).status).toBe(200);
    expect(row.showcase_visibility).toBe('teaser');
    expect(row.images).toEqual([]);
    const [copy] = row.private_images as string[];
    expect(copy.startsWith(`property-images-private/${ACCOUNT}/`)).toBe(true);
    expect(row.gated_locked_images).toEqual([copy]);
    expect(store.get(copy)).toBe('photo a');
    expect(store.get(original)).toBe('photo a');
    expect(removed).toEqual([]);

    expect((await setVisibility(null)).status).toBe(200);
    const [open] = row.images as string[];
    expect(open.startsWith(`property-images/${ACCOUNT}/`)).toBe(true);
    expect(row.private_images).toEqual([]);
    expect(store.get(open)).toBe('photo a');
    expect(store.get(original)).toBe('photo a');
    expect(removed).toEqual([copy]);
  });

  it("moves a photo in the workspace's own folder as before", async () => {
    const own = `property-images/${ACCOUNT}/own.jpg`;
    store.set(own, 'own photo');
    row.images = [own];

    expect((await setVisibility('teaser')).status).toBe(200);
    expect(row.images).toEqual([]);
    expect(row.private_images).toEqual([
      `property-images-private/${ACCOUNT}/own.jpg`,
    ]);
    expect(removed).toEqual([own]);
  });
});

describe('[MED-009] PUT /api/properties/[id] photos changed in the same save as the confidential switch', () => {
  const open = (name: string) => `property-images/${ACCOUNT}/${name}`;
  const locked = (name: string) => `property-images-private/${ACCOUNT}/${name}`;

  beforeEach(() => {
    store = new Map([
      [open('a.jpg'), 'photo a'],
      [open('b.jpg'), 'photo b'],
      [open('new.jpg'), 'new photo'],
    ]);
    row.images = [open('a.jpg'), open('b.jpg')];
  });

  it('keeps a photo added while turning it on, and makes it private too', async () => {
    const sent = [open('new.jpg'), open('a.jpg'), open('b.jpg')];
    expect((await setVisibility('teaser', sent)).status).toBe(200);

    expect(row.images).toEqual([]);
    expect(row.private_images).toEqual([
      locked('new.jpg'),
      locked('a.jpg'),
      locked('b.jpg'),
    ]);
    expect(row.gated_locked_images).toEqual(row.private_images);
    expect(store.get(locked('new.jpg'))).toBe('new photo');
    expect(store.has(open('new.jpg'))).toBe(false);
  });

  it('makes the first photo of a listing private when it arrives with the switch', async () => {
    row.images = [];
    await setVisibility('teaser', [open('new.jpg')]);
    expect(row.images).toEqual([]);
    expect(row.private_images).toEqual([locked('new.jpg')]);
    expect(store.has(open('new.jpg'))).toBe(false);
  });

  it('does not bring back a photo removed while turning it on', async () => {
    await setVisibility('teaser', [open('a.jpg')]);
    expect(row.images).toEqual([]);
    expect(row.private_images).toEqual([locked('a.jpg')]);
  });

  it('keeps a photo added while turning it off, beside the ones restored', async () => {
    await setVisibility('teaser', [open('a.jpg'), open('b.jpg')]);
    await setVisibility(null, [open('new.jpg')]);
    expect(row.images).toEqual([open('new.jpg'), open('a.jpg'), open('b.jpg')]);
    expect(row.private_images).toEqual([]);
    expect(row.gated_locked_images).toEqual([]);
    expect(store.get(open('new.jpg'))).toBe('new photo');
  });

  it('moves the stored photos when the save sends no photo list', async () => {
    const res = await PUT(
      new Request('http://localhost/api/properties/p1', {
        method: 'PUT',
        body: JSON.stringify({ showcase_visibility: 'teaser' }),
      }),
      { params: Promise.resolve({ id: 'p1' }) }
    );
    expect(res.status).toBe(200);
    expect(row.images).toEqual([]);
    expect(row.private_images).toEqual([locked('a.jpg'), locked('b.jpg')]);
  });
});
