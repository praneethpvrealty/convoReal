import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { foreignStoragePaths } from '@/test/foreign-storage-paths';

const OWNER = 'acc-owner';
const OTHER = 'acc-other';
const THIRD = 'acc-third';

interface Job {
  id: string;
  kind: string;
  owner_id: string;
  paths: string[];
  attempts: number;
  files_deleted: number;
  files_copied: number;
  files_kept: number;
  last_error: string | null;
  completed_at: string | null;
}

interface Listing {
  account_id: string;
  images: string[];
  video_url?: string | null;
}

const { state, purge } = vi.hoisted(() => ({
  purge: vi.fn(async () => undefined),
  state: {
    files: new Set<string>(),
    jobs: [] as unknown[],
    listings: [] as unknown[],
    accounts: new Set<string>(),
    profiles: new Set<string>(),
    chats: [] as { account_id: string; media_url: string }[],
    flows: [] as string[],
    asked: [] as string[][],
    missingBuckets: new Set<string>(),
    fail: {} as Record<string, string | undefined>,
    failInserts: 0,
    beforeRepoint: undefined as (() => void) | undefined,
  },
}));

const jobs = () => state.jobs as Job[];
const listings = () => state.listings as Listing[];
const objectPath = (value: string) =>
  value.replace(/^https?:.*\/object\/public\//, '').split('?')[0];

const values = (row: Listing) => [
  ...row.images,
  ...(row.video_url ? [row.video_url] : []),
];

function rpc(name: string, args: Record<string, unknown>) {
  if (state.fail[name]) {
    return { data: null, error: { message: state.fail[name] } };
  }
  if (name === 'listing_file_accounts') {
    const data = (args.p_paths as string[]).flatMap((path) => {
      const ids = [
        ...listings().filter((row) =>
          values(row).some((v) => objectPath(v) === path)
        ),
        ...state.chats.filter((row) => objectPath(row.media_url) === path),
      ].map((row) => row.account_id);
      return ids.length
        ? [{ object_path: path, account_ids: [...new Set(ids)] }]
        : [];
    });
    return { data, error: null };
  }
  if (name === 'flow_media_in_use') {
    const paths = args.p_paths as string[];
    state.asked.push(paths);
    const refs = [...state.flows, ...state.chats.map((row) => row.media_url)];
    return {
      data: paths
        .filter((path) => refs.some((ref) => ref.includes(path)))
        .map((path) => ({ object_path: path })),
      error: null,
    };
  }
  if (name === 'workspace_files_in_use') {
    const used = [
      ...listings()
        .filter((row) => row.account_id === args.p_account_id)
        .flatMap(values),
      ...state.chats
        .filter((row) => row.account_id === args.p_account_id)
        .map((row) => row.media_url),
    ];
    return {
      data: (args.p_paths as string[])
        .filter((path) => used.some((v) => v.includes(path)))
        .map((path) => ({ object_path: path })),
      error: null,
    };
  }
  state.beforeRepoint?.();
  const from = args.p_from as string;
  const swap = (v: string) =>
    objectPath(v) === from ? v.replace(from, args.p_to as string) : v;
  for (const row of listings()) {
    if (row.account_id !== args.p_account_id) continue;
    row.images = row.images.map(swap);
    if (row.video_url) row.video_url = swap(row.video_url);
  }
  for (const row of state.chats) {
    if (row.account_id === args.p_account_id) {
      row.media_url = swap(row.media_url);
    }
  }
  return { data: 1, error: null };
}

function bucketApi(bucket: string) {
  return {
    list: async (
      folder: string,
      { limit, offset }: { limit: number; offset: number }
    ) => {
      if (state.missingBuckets.has(bucket)) {
        return {
          data: null,
          error: { message: 'Bucket not found', statusCode: '404' },
        };
      }
      if (state.fail[`list:${bucket}`]) {
        return { data: null, error: { message: state.fail[`list:${bucket}`] } };
      }
      const prefix = `${bucket}/${folder}/`;
      const entries = new Map<string, string | null>();
      for (const path of state.files) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split('/');
        entries.set(name, rest.length ? null : path);
      }
      return {
        data: [...entries]
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(offset, offset + limit)
          .map(([name, id]) => ({ name, id })),
        error: null,
      };
    },
    copy: async (from: string, to: string) => {
      if (state.fail.copy) {
        return { data: null, error: { message: state.fail.copy } };
      }
      if (state.files.has(`${bucket}/${to}`)) {
        return {
          data: null,
          error: {
            message: 'The resource already exists',
            status: 400,
            statusCode: '409',
          },
        };
      }
      state.files.add(`${bucket}/${to}`);
      return { data: { path: to }, error: null };
    },
    remove: async (names: string[]) => {
      if (state.fail[`remove:${bucket}`]) {
        return {
          data: null,
          error: { message: state.fail[`remove:${bucket}`] },
        };
      }
      const gone = names.filter((name) =>
        state.files.delete(`${bucket}/${name}`)
      );
      return { data: gone.map((name) => ({ name })), error: null };
    },
  };
}

function table(name: string) {
  let patch: Partial<Job> | null = null;
  let wanted = '';
  const run = async () => {
    if (name === 'accounts' || name === 'profiles') {
      if (state.fail[name]) {
        return { data: null, error: { message: state.fail[name] } };
      }
      return { data: state[name].has(wanted) ? [{}] : [], error: null };
    }
    if (patch) {
      Object.assign(
        jobs().find((job) => job.id === wanted)!,
        patch
      );
      return { data: null, error: null };
    }
    return {
      data: jobs()
        .filter((job) => !job.completed_at)
        .map((job) => ({ ...job })),
      error: null,
    };
  };
  const chain = {
    select: () => chain,
    is: () => chain,
    order: () => chain,
    limit: () => chain,
    update: (value: Partial<Job>) => {
      patch = value;
      return chain;
    },
    insert: async (row: Partial<Job>) => {
      if (state.failInserts > 0) {
        state.failInserts--;
        return { error: { message: 'down' } };
      }
      queue(row.kind!, row.owner_id!, row.paths);
      return { error: null };
    },
    eq: (_column: string, value: string) => {
      wanted = value;
      return chain;
    },
    then: <T>(resolve: (value: Awaited<ReturnType<typeof run>>) => T) =>
      run().then(resolve),
  };
  return chain;
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: table,
    rpc: async (name: string, args: Record<string, unknown>) => rpc(name, args),
    storage: { from: bucketApi },
  }),
}));
vi.mock('./purge-resized-photos', () => ({ purgeResizedPhotos: purge }));

import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  ACCOUNT_BUCKETS,
  USER_BUCKETS,
  listingFiles,
  queueFileDeletion,
  runStorageDeletionJobs,
} from './stored-file-deletion';

function queue(kind: string, ownerId: string, paths: string[] = []) {
  state.jobs.push({
    id: `job-${state.jobs.length + 1}`,
    kind,
    owner_id: ownerId,
    paths,
    attempts: 0,
    files_deleted: 0,
    files_copied: 0,
    files_kept: 0,
    last_error: null,
    completed_at: null,
  } satisfies Job);
}

const store = (...paths: string[]) => paths.forEach((p) => state.files.add(p));
const stored = () => [...state.files].sort();

beforeEach(() => {
  state.files.clear();
  state.jobs.length = 0;
  state.listings.length = 0;
  state.chats.length = 0;
  state.flows.length = 0;
  state.asked.length = 0;
  state.accounts.clear();
  state.profiles.clear();
  state.missingBuckets.clear();
  state.fail = {};
  state.beforeRepoint = undefined;
  purge.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[ACC-024] deleting a workspace’s stored files', () => {
  it('empties the workspace’s folder in every bucket, nested folders included, and touches no other folder', async () => {
    for (const bucket of ACCOUNT_BUCKETS) {
      const own = bucket === 'flow-media' ? `account-${OWNER}` : OWNER;
      const other = bucket === 'flow-media' ? `account-${OTHER}` : OTHER;
      store(
        `${bucket}/${own}/a.bin`,
        `${bucket}/${own}/deal-1/deep/b.bin`,
        `${bucket}/${other}/keep.bin`,
        `${bucket}/${own}-2/keep.bin`
      );
    }
    queue('account', OWNER);

    const result = await runStorageDeletionJobs();

    expect(result).toEqual({
      completed: 1,
      open: 0,
      deleted: ACCOUNT_BUCKETS.length * 2,
      copied: 0,
      kept: 0,
    });
    expect(stored()).toHaveLength(ACCOUNT_BUCKETS.length * 2);
    expect(stored().every((path) => path.endsWith('keep.bin'))).toBe(true);
    expect(jobs()[0]).toMatchObject({
      files_deleted: ACCOUNT_BUCKETS.length * 2,
      last_error: null,
    });
    expect(jobs()[0].completed_at).toBeTruthy();
  });

  it('pages through more files than one listing returns', async () => {
    for (let i = 0; i < 257; i++) store(`chat-media/${OWNER}/chat-${i}.jpg`);
    queue('account', OWNER);
    const result = await runStorageDeletionJobs();
    expect(result).toMatchObject({ completed: 1, deleted: 257 });
    expect(stored()).toEqual([]);
  });

  it('gives each workspace showing a photo or video its own copy, then deletes the original', async () => {
    store(
      `property-images/${OWNER}/1.jpg`,
      `property-images/${OWNER}/2.jpg`,
      `property-videos/${OWNER}/v.mp4`
    );
    const legacy = `https://old.supabase.co/storage/v1/object/public/property-images/${OWNER}/1.jpg`;
    state.listings.push(
      {
        account_id: OTHER,
        images: [`property-images/${OTHER}/own.jpg`, legacy],
        video_url: `property-videos/${OWNER}/v.mp4`,
      },
      { account_id: THIRD, images: [`property-images/${OWNER}/1.jpg`] }
    );
    queue('account', OWNER);

    const result = await runStorageDeletionJobs();

    expect(result).toEqual({
      completed: 1,
      open: 0,
      deleted: 3,
      copied: 3,
      kept: 0,
    });
    expect(stored().some((path) => path.includes(`/${OWNER}/`))).toBe(false);
    const [other, third] = listings();
    expect(other.images[0]).toBe(`property-images/${OTHER}/own.jpg`);
    expect(other.images[1]).toMatch(
      new RegExp(
        `^https://old\\.supabase\\.co/storage/v1/object/public/property-images/${OTHER}/shared-[0-9a-f]{16}-1\\.jpg$`
      )
    );
    for (const value of [other.images[1], other.video_url!, third.images[0]]) {
      expect(state.files.has(objectPath(value))).toBe(true);
    }
    expect(objectPath(third.images[0])).toContain(`/${THIRD}/shared-`);
    expect(purge).toHaveBeenCalledWith([
      `property-images/${OWNER}/1.jpg`,
      `property-images/${OWNER}/2.jpg`,
    ]);
  });

  it.each([
    ['the copy fails', 'copy'],
    ['the listing cannot be pointed at the copy', 'repoint_listing_file'],
  ])(
    'keeps the original when %s, deletes the rest, and finishes on a later run',
    async (_label, step) => {
      store(
        `property-images/${OWNER}/shared.jpg`,
        `property-images/${OWNER}/unused.jpg`,
        `signatures/${OWNER}/sign.png`
      );
      state.listings.push({
        account_id: OTHER,
        images: [`property-images/${OWNER}/shared.jpg`],
      });
      queue('account', OWNER);
      state.fail[step] = 'storage is down';

      expect(await runStorageDeletionJobs()).toMatchObject({
        completed: 0,
        open: 1,
      });
      expect(state.files.has(`property-images/${OWNER}/shared.jpg`)).toBe(true);
      expect(state.files.has(`property-images/${OWNER}/unused.jpg`)).toBe(
        false
      );
      expect(state.files.has(`signatures/${OWNER}/sign.png`)).toBe(false);
      expect(jobs()[0]).toMatchObject({ attempts: 1, completed_at: null });
      expect(jobs()[0].last_error).toContain('storage is down');

      state.fail = {};
      expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
      expect(stored()).toEqual([objectPath(listings()[0].images[0])]);
      expect(jobs()[0]).toMatchObject({ attempts: 2, files_deleted: 3 });
    }
  );

  it('keeps an original that another workspace starts showing while it is being copied', async () => {
    store(`property-images/${OWNER}/1.jpg`);
    state.listings.push({
      account_id: OTHER,
      images: [`property-images/${OWNER}/1.jpg`],
    });
    state.beforeRepoint = () => {
      state.beforeRepoint = undefined;
      state.listings.push({
        account_id: THIRD,
        images: [`property-images/${OWNER}/1.jpg`],
      });
    };
    queue('account', OWNER);

    expect(await runStorageDeletionJobs()).toMatchObject({ open: 1 });
    expect(state.files.has(`property-images/${OWNER}/1.jpg`)).toBe(true);

    expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
    for (const row of listings()) {
      expect(state.files.has(objectPath(row.images[0]))).toBe(true);
    }
    expect(state.files.has(`property-images/${OWNER}/1.jpg`)).toBe(false);
  });

  it('deletes no listing photo when it cannot check who shows it', async () => {
    store(`property-images/${OWNER}/1.jpg`, `greetings/${OWNER}/card.jpg`);
    queue('account', OWNER);
    state.fail.listing_file_accounts = 'timeout';
    expect(await runStorageDeletionJobs()).toMatchObject({ open: 1 });
    expect(stored()).toEqual([`property-images/${OWNER}/1.jpg`]);
  });

  it('copies a photo another workspace sent in a chat after deleting its imported listing', async () => {
    store(`property-images/${OWNER}/1.jpg`);
    state.chats.push({
      account_id: OTHER,
      media_url: `https://x.supabase.co/storage/v1/object/public/property-images/${OWNER}/1.jpg`,
    });
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      copied: 1,
    });
    expect(objectPath(state.chats[0].media_url)).toContain(`/${OTHER}/shared-`);
    expect(stored()).toEqual([objectPath(state.chats[0].media_url)]);
  });

  it.each(['account', 'files'])(
    'never copies a private photo to a workspace that names its path (%s job)',
    async (kind) => {
      const secret = `property-images-private/${OWNER}/secret.jpg`;
      store(secret);
      state.listings.push({ account_id: OTHER, images: [secret] });
      queue(kind, OWNER, kind === 'files' ? [secret] : []);
      expect(await runStorageDeletionJobs()).toMatchObject({
        completed: 1,
        deleted: 1,
        copied: 0,
      });
      expect(stored()).toEqual([]);
      expect(listings()[0].images).toEqual([secret]);
    }
  );

  it('copies nothing but public listing photos and videos', async () => {
    store(`property-documents/${OWNER}/deed.pdf`);
    state.listings.push({
      account_id: OTHER,
      images: [`property-documents/${OWNER}/deed.pdf`],
    });
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      copied: 0,
    });
    expect(stored()).toEqual([]);
  });

  it('leaves flow media where it is while a marketplace flow or a chat uses it, and finishes without it', async () => {
    const folder = `flow-media/account-${OWNER}`;
    const url = 'https://x.supabase.co/storage/v1/object/public';
    store(
      `${folder}/1-item.jpg`,
      `${folder}/2-chat.pdf`,
      `${folder}/3-unused.mp4`,
      `chat-media/${OWNER}/a.jpg`
    );
    state.flows.push(
      JSON.stringify({
        media_type: 'image',
        media_url: `${url}/${folder}/1-item.jpg`,
      })
    );
    state.chats.push({
      account_id: OTHER,
      media_url: `${url}/${folder}/2-chat.pdf`,
    });
    queue('account', OWNER);

    expect(await runStorageDeletionJobs()).toEqual({
      completed: 1,
      open: 0,
      deleted: 2,
      copied: 0,
      kept: 2,
    });
    expect(stored()).toEqual([`${folder}/1-item.jpg`, `${folder}/2-chat.pdf`]);
    expect(state.flows[0]).toContain(`${folder}/1-item.jpg`);
    expect(jobs()[0]).toMatchObject({ files_kept: 2, last_error: null });
  });

  it('finds flow media whose name is percent-encoded in the flow', async () => {
    const name = `flow-media/account-${OWNER}/1-price_list.price list`;
    store(name);
    state.flows.push(
      `{"media_url":"https://x.supabase.co/storage/v1/object/public/${encodeURI(name)}"}`
    );
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      kept: 1,
    });
    expect(stored()).toEqual([name]);
  });

  it('keeps every flow file, and the job open, when it cannot check who uses them', async () => {
    store(`flow-media/account-${OWNER}/1.jpg`, `signatures/${OWNER}/s.png`);
    state.fail.flow_media_in_use = 'statement timeout';
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      open: 1,
      deleted: 1,
    });
    expect(stored()).toEqual([`flow-media/account-${OWNER}/1.jpg`]);
    expect(jobs()[0].last_error).toContain('flow_media_in_use');
  });

  it('reads past the flow files it keeps, a page at a time', async () => {
    const folder = `flow-media/account-${OWNER}`;
    for (let i = 100; i < 350; i++) {
      store(`${folder}/${i}.jpg`);
      if (i % 5 === 0) state.flows.push(`${folder}/${i}.jpg`);
    }
    store(`${folder}/older/9.jpg`);
    state.flows.push(`${folder}/older/9.jpg`);
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      deleted: 200,
      kept: 51,
    });
    expect(stored()).toHaveLength(51);
    expect(Math.max(...state.asked.map((paths) => paths.length))).toBe(100);
  });

  it('deletes nothing while the workspace still exists, or when that cannot be checked', async () => {
    store(`chat-media/${OWNER}/a.jpg`);
    queue('account', OWNER);
    state.fail.accounts = 'timeout';
    expect(await runStorageDeletionJobs()).toMatchObject({ open: 1 });
    state.fail = {};
    state.accounts.add(OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      deleted: 0,
    });
    expect(stored()).toEqual([`chat-media/${OWNER}/a.jpg`]);
  });

  it('carries on past a failing or missing bucket, and stays open only for the failing one', async () => {
    store(`chat-media/${OWNER}/a.jpg`, `signatures/${OWNER}/s.png`);
    state.missingBuckets.add('deal-invoices');
    state.fail['list:chat-media'] = 'gateway timeout';
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({ open: 1 });
    expect(stored()).toEqual([`chat-media/${OWNER}/a.jpg`]);
    state.fail = {};
    expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
    expect(stored()).toEqual([]);
  });

  it('ends its pass over a folder whose files cannot be removed', async () => {
    for (let i = 0; i < 150; i++) store(`chat-media/${OWNER}/c-${i}.jpg`);
    state.fail['remove:chat-media'] = 'denied';
    queue('account', OWNER);
    expect(await runStorageDeletionJobs()).toMatchObject({
      open: 1,
      deleted: 0,
    });
    expect(jobs()[0].last_error).toContain('Some files are still stored');
  });

  it('leaves the job open when the run is out of time', async () => {
    store(`chat-media/${OWNER}/a.jpg`);
    queue('account', OWNER);
    const now = vi.spyOn(Date, 'now');
    let tick = 0;
    now.mockImplementation(() => (tick += 10));
    const result = await runStorageDeletionJobs(25);
    now.mockRestore();
    expect(result).toMatchObject({ completed: 0, open: 1 });
    expect(jobs()[0].last_error).toContain('Out of time');
  });

  it('covers every bucket the migrations create', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const created = new Set<string>();
    for (const file of readdirSync(dir)) {
      const sql = readFileSync(join(dir, file), 'utf8');
      for (const insert of sql.matchAll(
        /INSERT INTO storage\.buckets[\s\S]*?;/gi
      )) {
        for (const row of insert[0].matchAll(
          /(?:VALUES|SELECT|\),)\s*\(?\s*'([a-z0-9-]+)'/gi
        )) {
          created.add(row[1]);
        }
      }
    }
    expect(created.size).toBeGreaterThanOrEqual(15);
    const platformOwned = ['guidance-value-sources'];
    expect(
      [...created].filter(
        (bucket) =>
          ![...ACCOUNT_BUCKETS, ...USER_BUCKETS, ...platformOwned].includes(
            bucket
          )
      )
    ).toEqual([]);
  });
});

describe('[ACC-024] deleting a login’s stored files', () => {
  it('deletes the profile photos of a login that is gone', async () => {
    store('avatars/user-1/avatar-1.png', 'avatars/user-2/avatar-1.png');
    queue('user', 'user-1');
    expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
    expect(stored()).toEqual(['avatars/user-2/avatar-1.png']);
  });

  it('keeps them for a person who has a profile again', async () => {
    store('avatars/user-1/avatar-1.png');
    state.profiles.add('user-1');
    queue('user', 'user-1');
    expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
    expect(stored()).toEqual(['avatars/user-1/avatar-1.png']);
  });
});

describe('[MED-007] deleting the files a listing leaves behind', () => {
  it('queues only files in the workspace’s own folder, once each, and forgets their names when done', async () => {
    const queued = await queueFileDeletion(supabaseAdmin(), OWNER, [
      `property-images/${OWNER}/1.jpg`,
      `https://x.supabase.co/storage/v1/object/public/property-images/${OWNER}/1.jpg`,
      `property-images/${OTHER}/theirs.jpg`,
      `chat-media/${OWNER}/chat.jpg`,
      'https://cdn.example.com/x.jpg',
      null,
    ]);
    expect(queued).toBe(true);
    expect(jobs().map((job) => job.paths)).toEqual([
      [`property-images/${OWNER}/1.jpg`],
    ]);
    store(`property-images/${OWNER}/1.jpg`);
    await runStorageDeletionJobs();
    expect(stored()).toEqual([]);
    expect(jobs()[0].paths).toEqual([]);
  });

  it('queues nothing when the workspace owns none of the files', async () => {
    expect(
      await queueFileDeletion(supabaseAdmin(), OWNER, [
        `property-images/${OTHER}/theirs.jpg`,
      ])
    ).toBe(true);
    expect(jobs()).toEqual([]);
  });

  it('never queues or deletes a path that steps out of the workspace’s folder', async () => {
    const outside = `property-images/${OWNER}/../${OTHER}/theirs.jpg`;
    const dotted = `property-images/${OWNER}/plan..final.jpg`;
    await queueFileDeletion(supabaseAdmin(), OWNER, [outside, dotted]);
    expect(jobs().map((job) => job.paths)).toEqual([[dotted]]);

    queue('files', OWNER, [outside]);
    store(outside, dotted);
    await runStorageDeletionJobs();
    expect(stored()).toEqual([outside]);
  });

  it.each(foreignStoragePaths('property-images', OWNER))(
    'never queues or deletes a path %s',
    async (_, path) => {
      await queueFileDeletion(supabaseAdmin(), OWNER, [path]);
      expect(jobs()).toEqual([]);

      queue('files', OWNER, [path]);
      store(path);
      await runStorageDeletionJobs();
      expect(stored()).toEqual([path]);
    }
  );

  it('[MED-007] tries again when the job could not be saved', async () => {
    state.failInserts = 2;
    expect(
      await queueFileDeletion(supabaseAdmin(), OWNER, [
        `property-images/${OWNER}/1.jpg`,
      ])
    ).toBe(true);
    expect(jobs()).toHaveLength(1);
  });

  it('says so when the job could not be saved', async () => {
    state.failInserts = 3;
    expect(
      await queueFileDeletion(supabaseAdmin(), OWNER, [
        `property-images/${OWNER}/1.jpg`,
      ])
    ).toBe(false);
  });

  it('keeps a file the workspace still uses in another listing or a chat', async () => {
    store(
      `property-images/${OWNER}/listing.jpg`,
      `property-images/${OWNER}/chat.jpg`,
      `property-images/${OWNER}/free.jpg`
    );
    state.listings.push({
      account_id: OWNER,
      images: [`property-images/${OWNER}/listing.jpg`],
    });
    state.chats.push({
      account_id: OWNER,
      media_url: `https://x.supabase.co/storage/v1/object/public/property-images/${OWNER}/chat.jpg`,
    });
    queue('files', OWNER, stored());
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      deleted: 1,
    });
    expect(stored()).toEqual([
      `property-images/${OWNER}/chat.jpg`,
      `property-images/${OWNER}/listing.jpg`,
    ]);
  });

  it('copies a replaced video to the workspace that imported the listing', async () => {
    store(`property-videos/${OWNER}/old.mp4`);
    state.listings.push({
      account_id: OTHER,
      images: [],
      video_url: `property-videos/${OWNER}/old.mp4`,
    });
    queue('files', OWNER, [`property-videos/${OWNER}/old.mp4`]);
    expect(await runStorageDeletionJobs()).toMatchObject({
      completed: 1,
      copied: 1,
    });
    expect(stored()).toEqual([listings()[0].video_url]);
  });

  it('finishes when the file is already gone', async () => {
    queue('files', OWNER, [`property-images/${OWNER}/gone.jpg`]);
    expect(await runStorageDeletionJobs()).toMatchObject({ completed: 1 });
  });

  it('reads every file a listing holds', () => {
    expect(
      listingFiles({
        images: ['a', ''],
        private_images: ['b'],
        gated_locked_images: null,
        video_url: 'c',
        documents: ['d', '{"url":"e","title":"Deed"}', '{broken'],
        floor_plans: [{ floor: '1', image: 'f' }, { image: null }],
        floor_tenancies: [{ floor_plan: 'g' }, null],
      })
    ).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });
});
