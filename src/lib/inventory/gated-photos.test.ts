import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  applyGatingCustody,
  planLock,
  planUnlock,
  retargetPath,
  PUBLIC_BUCKET,
  PRIVATE_BUCKET,
  type PhotoCustodyRow,
} from '@/lib/inventory/gated-photos';

const steps = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/storage/purge-resized-photos', () => ({
  purgeResizedPhotos: async (paths: string[]) => {
    steps.push(`purge ${paths.join()}`);
  },
}));

const A = 'acct-1';
const pub = (n: string) => `${PUBLIC_BUCKET}/${A}/${n}`;
const priv = (n: string) => `${PRIVATE_BUCKET}/${A}/${n}`;

describe('retargetPath', () => {
  it('maps a public photo to the private bucket under the same key', () => {
    expect(retargetPath(pub('a.jpg'), 'lock', A, 'p1')).toMatchObject({
      key: `${A}/a.jpg`,
      target: priv('a.jpg'),
    });
  });

  it('maps back on unlock', () => {
    expect(retargetPath(priv('a.jpg'), 'unlock', A, 'p1')?.target).toBe(
      pub('a.jpg')
    );
  });

  it('refuses a photo already on the far side rather than double-moving', () => {
    expect(retargetPath(priv('a.jpg'), 'lock', A, 'p1')).toBeNull();
    expect(retargetPath(pub('a.jpg'), 'unlock', A, 'p1')).toBeNull();
  });
});

describe('planLock', () => {
  it('moves every public photo out of reach and records what it moved', () => {
    const { update, moved } = planLock(A, {
      id: 'p1',
      images: [pub('a.jpg'), pub('b.jpg')],
      private_images: [],
      gated_locked_images: [],
    });
    expect(update.images).toEqual([]);
    expect(update.private_images).toEqual([priv('a.jpg'), priv('b.jpg')]);
    expect(update.gated_locked_images).toEqual([priv('a.jpg'), priv('b.jpg')]);
    expect(moved).toHaveLength(2);
  });

  it('leaves hand-locked photos alone and does not claim them', () => {
    const { update } = planLock(A, {
      id: 'p1',
      images: [pub('a.jpg')],
      private_images: [priv('facade.jpg')],
      gated_locked_images: [],
    });
    expect(update.private_images).toEqual([priv('facade.jpg'), priv('a.jpg')]);
    // Only the gate's own photo is tracked, so un-gating cannot publish
    // the facade shot the agent locked deliberately.
    expect(update.gated_locked_images).toEqual([priv('a.jpg')]);
  });

  it('is re-runnable after a partial move without forgetting the first pass', () => {
    const { update } = planLock(A, {
      id: 'p1',
      images: [pub('b.jpg')],
      private_images: [priv('a.jpg')],
      gated_locked_images: [priv('a.jpg')],
    });
    expect(update.gated_locked_images).toEqual([priv('a.jpg'), priv('b.jpg')]);
    expect(update.images).toEqual([]);
  });

  it('does nothing for a listing with no photos', () => {
    const { update, moved } = planLock(A, {
      id: 'p1',
      images: [],
      private_images: [],
    });
    expect(moved).toEqual([]);
    expect(update.images).toEqual([]);
  });
});

describe('planUnlock', () => {
  it('restores exactly what the gate locked', () => {
    const { update, moved } = planUnlock(A, {
      id: 'p1',
      images: [],
      private_images: [priv('a.jpg'), priv('b.jpg')],
      gated_locked_images: [priv('a.jpg'), priv('b.jpg')],
    });
    expect(update.images).toEqual([pub('a.jpg'), pub('b.jpg')]);
    expect(update.private_images).toEqual([]);
    expect(update.gated_locked_images).toEqual([]);
    expect(moved).toHaveLength(2);
  });

  it('never publishes a photo the agent locked by hand', () => {
    const { update } = planUnlock(A, {
      id: 'p1',
      images: [],
      private_images: [priv('facade.jpg'), priv('a.jpg')],
      gated_locked_images: [priv('a.jpg')],
    });
    expect(update.images).toEqual([pub('a.jpg')]);
    expect(update.private_images).toEqual([priv('facade.jpg')]);
  });

  it('ignores a tracked photo that has since been deleted', () => {
    const { update, moved } = planUnlock(A, {
      id: 'p1',
      images: [],
      private_images: [],
      gated_locked_images: [priv('gone.jpg')],
    });
    expect(moved).toEqual([]);
    expect(update.images).toEqual([]);
    expect(update.gated_locked_images).toEqual([]);
  });

  it('keeps photos added while gated', () => {
    const { update } = planUnlock(A, {
      id: 'p1',
      images: [pub('new.jpg')],
      private_images: [priv('a.jpg')],
      gated_locked_images: [priv('a.jpg')],
    });
    expect(update.images).toEqual([pub('new.jpg'), pub('a.jpg')]);
  });
});

describe('round trip', () => {
  it('returns a listing to its starting state', () => {
    const start = {
      id: 'p1',
      images: [pub('a.jpg'), pub('b.jpg')],
      private_images: [priv('facade.jpg')],
      gated_locked_images: [] as string[],
    };
    const locked = planLock(A, start).update;
    const restored = planUnlock(A, { id: 'p1', ...locked }).update;
    expect(restored.images.sort()).toEqual(start.images.sort());
    expect(restored.private_images).toEqual(start.private_images);
    expect(restored.gated_locked_images).toEqual([]);
  });
});

describe('applyGatingCustody', () => {
  it('[PRP-101] purges resized copies once the public photo is gone', async () => {
    const admin = {
      storage: {
        from: (bucket: string) => ({
          download: async () => ({ data: new Blob(['x']), error: null }),
          upload: async () => ({ error: null }),
          remove: async ([key]: string[]) => {
            steps.push(`remove ${bucket}/${key}`);
            return { error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
    await applyGatingCustody(
      admin,
      A,
      { id: 'p1', images: [pub('a.jpg')] },
      'lock'
    );
    expect(steps).toEqual([`remove ${pub('a.jpg')}`, `purge ${pub('a.jpg')}`]);
  });
});

describe("[MED-008] photos in another workspace's folder", () => {
  const SOURCE = 'acct-source';
  const theirs = (n: string) => `${PUBLIC_BUCKET}/${SOURCE}/${n}`;
  const theirsPrivate = (n: string) => `${PRIVATE_BUCKET}/${SOURCE}/${n}`;

  let store: Map<string, string>;
  let removed: string[];

  const requested = (bucket: string, key: string) =>
    new URL(`https://storage/${bucket}/${key}`).pathname.slice(1);

  const admin = {
    storage: {
      from: (bucket: string) => ({
        download: async (key: string) => {
          const body = store.get(requested(bucket, key));
          return body === undefined
            ? { data: null, error: { message: 'Object not found' } }
            : { data: new Blob([body]), error: null };
        },
        upload: async (key: string, file: Blob) => {
          store.set(requested(bucket, key), await file.text());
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
  } as unknown as SupabaseClient;

  async function flip(row: PhotoCustodyRow, direction: 'lock' | 'unlock') {
    const update = await applyGatingCustody(admin, A, row, direction);
    return { ...row, ...update } as Required<PhotoCustodyRow>;
  }

  beforeEach(() => {
    store = new Map([
      [theirs('a.jpg'), 'photo a'],
      [theirs('b.jpg'), 'photo b'],
      [theirsPrivate('secret.jpg'), 'their secret'],
      [pub('own.jpg'), 'own photo'],
    ]);
    removed = [];
    steps.length = 0;
  });

  it('gates an imported listing with private copies and leaves the originals public', async () => {
    const before = new Map(store);
    const gated = await flip(
      { id: 'p1', images: [theirs('a.jpg'), theirs('b.jpg')] },
      'lock'
    );

    expect(gated.images).toEqual([]);
    expect(gated.private_images).toHaveLength(2);
    expect(gated.gated_locked_images).toEqual(gated.private_images);
    for (const path of gated.private_images!) {
      expect(path.startsWith(`${PRIVATE_BUCKET}/${A}/`)).toBe(true);
      expect(path.endsWith('.jpg')).toBe(true);
    }
    expect(gated.private_images!.map((p) => store.get(p))).toEqual([
      'photo a',
      'photo b',
    ]);
    for (const [path, body] of before) expect(store.get(path)).toBe(body);
    expect(removed).toEqual([]);
    expect(steps).toEqual([]);
  });

  it('un-gates onto its own public copies, and never removes a file from the other folder', async () => {
    const gated = await flip(
      {
        id: 'p1',
        images: [theirs('a.jpg'), pub('own.jpg'), theirs('b.jpg')],
      },
      'lock'
    );
    const open = await flip(gated, 'unlock');

    expect(open.images!.map((p) => store.get(p))).toEqual([
      'photo a',
      'own photo',
      'photo b',
    ]);
    for (const path of open.images!) {
      expect(path.startsWith(`${PUBLIC_BUCKET}/${A}/`)).toBe(true);
    }
    expect(open.private_images).toEqual([]);
    expect(open.gated_locked_images).toEqual([]);
    expect([...store.keys()].filter((p) => p.includes(`/${SOURCE}/`))).toEqual([
      theirs('a.jpg'),
      theirs('b.jpg'),
      theirsPrivate('secret.jpg'),
    ]);
    expect(removed).toHaveLength(4);
    for (const path of removed) expect(path.split('/')[1]).toBe(A);

    await flip(await flip(open, 'lock'), 'unlock');
    for (const path of removed) expect(path.split('/')[1]).toBe(A);
  });

  it('copies a photo stored as an absolute URL', async () => {
    const gated = await flip(
      {
        id: 'p1',
        images: [
          `https://old.supabase.co/storage/v1/object/public/${theirs('a.jpg')}`,
        ],
      },
      'lock'
    );
    expect(gated.images).toEqual([]);
    expect(store.get(gated.private_images![0])).toBe('photo a');
    expect(store.has(theirs('a.jpg'))).toBe(true);
  });

  it('gives each listing its own copy of a photo two of them show', async () => {
    const first = await flip({ id: 'p1', images: [theirs('a.jpg')] }, 'lock');
    const second = await flip({ id: 'p2', images: [theirs('a.jpg')] }, 'lock');
    await flip(first, 'unlock');
    expect(store.get(second.private_images![0])).toBe('photo a');
  });

  it('does not claim a photo it could not copy', async () => {
    store.delete(theirs('a.jpg'));
    const gated = await flip(
      { id: 'p1', images: [theirs('a.jpg'), theirs('b.jpg')] },
      'lock'
    );
    expect(gated.images).toEqual([theirs('a.jpg')]);
    expect(gated.private_images).toHaveLength(1);
    expect(gated.gated_locked_images).toEqual(gated.private_images);
    expect(removed).toEqual([]);
  });

  it('never publishes a private photo of another workspace', async () => {
    const secret = theirsPrivate('secret.jpg');
    const before = new Map(store);
    const open = await flip(
      {
        id: 'p1',
        images: [],
        private_images: [secret],
        gated_locked_images: [secret],
      },
      'unlock'
    );
    expect(open.images).toEqual([]);
    expect(store).toEqual(before);
  });

  it.each([
    `${PUBLIC_BUCKET}/../${PRIVATE_BUCKET}/${SOURCE}/secret.jpg`,
    `${PUBLIC_BUCKET}/x/%2e%2e/%2E./${PRIVATE_BUCKET}/${SOURCE}/secret.jpg`,
    `${PUBLIC_BUCKET}/${A}/..\\..\\${PRIVATE_BUCKET}/${SOURCE}/secret.jpg`,
    `${PUBLIC_BUCKET}/${A}/../${SOURCE}/a.jpg`,
  ])('refuses a path that climbs out of its folder: %s', async (path) => {
    const before = new Map(store);
    expect(retargetPath(path, 'lock', A, 'p1')).toBeNull();
    expect(
      await applyGatingCustody(admin, A, { id: 'p1', images: [path] }, 'lock')
    ).toBeNull();
    expect(store).toEqual(before);
    expect(removed).toEqual([]);
  });

  it('still moves its own photos, taking them from whoever imported the listing', async () => {
    const gated = await flip({ id: 'p1', images: [pub('own.jpg')] }, 'lock');
    expect(gated.private_images).toEqual([priv('own.jpg')]);
    expect(store.has(pub('own.jpg'))).toBe(false);
    expect(removed).toEqual([pub('own.jpg')]);

    const open = await flip(gated, 'unlock');
    expect(open.images).toEqual([pub('own.jpg')]);
    expect(store.get(pub('own.jpg'))).toBe('own photo');
    expect(store.has(priv('own.jpg'))).toBe(false);
  });
});
