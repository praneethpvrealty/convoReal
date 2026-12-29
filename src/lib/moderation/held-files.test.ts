import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

vi.mock('@/lib/storage/purge-resized-photos', () => ({
  purgeResizedPhotos: async () => {},
}));

import {
  closeListingFiles,
  type HeldListing,
  openFiles,
  reopenListingFiles,
} from './held-files';
import { listingFiles } from '@/lib/storage/stored-file-deletion';

const PHOTO = 'property-images/acc-1/a.jpg';
const VIDEO = 'property-videos/acc-1/tour.mp4';
const DEED = 'property-documents/acc-1/deed.pdf';
const PLAN = 'property-images/acc-1/plan.jpg';
const PRIVATE = 'property-images-private/acc-1/facade.jpg';
const IMPORTED = 'property-images/acc-2/theirs.jpg';
const held = (path: string) => {
  const [bucket, account, name] = path.split('/');
  return `moderation-held/${account}/${bucket}/${name}`;
};

let stored: Set<string>;
let broken: Set<string>;
let showing: Record<string, string[]>;
let repointed: Record<string, unknown>[];
let tables: Record<string, Record<string, unknown>[]>;

const client = () => ({
  ...memorySupabase(tables, {
    listing_file_accounts: ({ p_paths }) =>
      (p_paths as string[])
        .filter((path) => showing[path])
        .map((path) => ({ object_path: path, account_ids: showing[path] })),
    repoint_listing_file: (args) => {
      repointed.push(args);
      return 1;
    },
  }),
  storage: {
    from: (bucket: string) => ({
      move: async (
        from: string,
        to: string,
        options: { destinationBucket: string }
      ) => {
        const source = `${bucket}/${from}`;
        if (broken.has(source)) {
          return { error: { message: 'storage down', status: 500 } };
        }
        if (!stored.delete(source)) {
          return { error: { message: 'Object not found', statusCode: '404' } };
        }
        stored.add(`${options.destinationBucket}/${to}`);
        return { error: null };
      },
      copy: async (from: string, to: string) => {
        if (broken.has(`copy ${bucket}/${from}`)) {
          return { error: { message: 'storage down', status: 500 } };
        }
        stored.add(`${bucket}/${to}`);
        return { error: null };
      },
    }),
  },
});

const listing = () => tables.properties[0] as unknown as HeldListing;
const close = () => closeListingFiles(client() as never, listing());
const reopen = () => reopenListingFiles(client() as never, listing());

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  stored = new Set([PHOTO, VIDEO, DEED, PLAN, PRIVATE, IMPORTED]);
  broken = new Set();
  showing = {};
  repointed = [];
  tables = {
    properties: [
      {
        id: 'p1',
        account_id: 'acc-1',
        images: [
          `https://x.supabase.co/storage/v1/object/public/${PHOTO}`,
          IMPORTED,
        ],
        private_images: [PRIVATE],
        video_url: VIDEO,
        documents: [JSON.stringify({ url: DEED, title: 'Deed' })],
        floor_plans: [{ image: PLAN }],
        moderation_hold_at: '2026-12-29T00:00:00Z',
        moderation_held_files: [],
      },
    ],
  };
});

describe('[SAF-005] the files of a hidden listing', () => {
  it('leave the public buckets and come back when the hold is lifted', async () => {
    const own = [PHOTO, VIDEO, DEED, PLAN];
    expect(await close()).toBe(0);
    expect([...stored].sort()).toEqual(
      [...own.map(held), PRIVATE, IMPORTED].sort()
    );
    expect(openFiles(listing())).toEqual([]);
    expect(listingFiles(listing())).toEqual(
      expect.arrayContaining(own.map(held))
    );

    expect(await reopen()).toBe(0);
    expect([...stored].sort()).toEqual([...own, PRIVATE, IMPORTED].sort());
    expect(listing().moderation_held_files).toEqual([]);
    expect(tables.storage_deletion_jobs ?? []).toEqual([]);
  });

  it('are counted as still open when one cannot be moved, and closed on the next try', async () => {
    broken.add(DEED);
    expect(await close()).toBe(1);
    expect(openFiles(listing())).toEqual([DEED]);
    broken.clear();
    expect(await close()).toBe(0);
    expect(openFiles(listing())).toEqual([]);
    expect(stored.has(DEED)).toBe(false);
  });

  it('go first to a workspace that imported the listing, and stay put if that copy fails', async () => {
    showing = { [PHOTO]: ['acc-1', 'acc-9'] };
    broken.add(`copy ${PHOTO}`);
    expect(await close()).toBe(1);
    expect(stored.has(PHOTO)).toBe(true);

    broken.clear();
    expect(await close()).toBe(0);
    expect(stored.has(PHOTO)).toBe(false);
    expect(repointed).toEqual([
      expect.objectContaining({ p_account_id: 'acc-9', p_from: PHOTO }),
    ]);
  });

  it('stay closed while another hidden listing of the workspace uses them', async () => {
    await close();
    tables.properties.push({
      id: 'p2',
      account_id: 'acc-1',
      moderation_hold_at: '2026-12-29T00:00:00Z',
      moderation_held_files: [PHOTO],
    });
    expect(await reopen()).toBe(0);
    expect(stored.has(PHOTO)).toBe(false);
    expect(stored.has(DEED)).toBe(true);
  });

  it('are queued for deletion if the listing let go of them meanwhile', async () => {
    await close();
    tables.properties[0].video_url = null;
    expect(await reopen()).toBe(0);
    expect(tables.storage_deletion_jobs).toEqual([
      expect.objectContaining({ owner_id: 'acc-1', paths: [VIDEO] }),
    ]);
  });

  it('are remembered when they cannot be put back', async () => {
    await close();
    broken.add(held(DEED));
    expect(await reopen()).toBe(1);
    expect(listing().moderation_held_files).toEqual([DEED]);
  });
});
