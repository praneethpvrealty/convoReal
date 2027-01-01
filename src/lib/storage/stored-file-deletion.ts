import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { purgeResizedPhotos } from './purge-resized-photos';
import { ownObjectKey, storageObjectPath } from './url';

/**
 * Deletes stored files once the record they belonged to is gone.
 *
 * Work arrives as rows in storage_deletion_jobs: 'account' and 'user'
 * jobs are queued by database triggers inside the deletion itself, and
 * 'files' jobs by queueFileDeletion(). /api/cron/storage-deletions runs
 * them, and a job stays open until every file is gone.
 *
 * An imported listing shows the original workspace's photos and video by
 * path, and so do the chats, adverts and templates made from it. A file
 * another workspace still shows is copied into that workspace's folder
 * and its records are pointed at the copy before the original is
 * deleted; if either step fails the original stays for the next run.
 *
 * Only the two public listing buckets are ever copied. Sharing a listing
 * never shares its private photos, so a workspace that names the path of
 * one has no claim to a copy.
 *
 * Flow media is never copied either. A flow published to the marketplace
 * puts the author's file address into every workspace's copy, so one file
 * serves them all: it stays where it is for as long as a marketplace item,
 * a flow or a chat uses it, and the job completes without it.
 */

const SHARED_BUCKETS = ['property-images', 'property-videos'];
const FLOW_BUCKET = 'flow-media';
export const HELD_BUCKET = 'moderation-held';

export const ACCOUNT_BUCKETS = [
  ...SHARED_BUCKETS,
  'property-images-private',
  'property-documents',
  HELD_BUCKET,
  'chat-media',
  'contact-photos',
  FLOW_BUCKET,
  'greetings',
  'announcements',
  'call-recordings',
  'deal-documents',
  'deal-invoices',
  'generated-invoices',
  'signatures',
  'agency-documents',
];

export const USER_BUCKETS = ['avatars'];

const FILE_JOB_BUCKETS = [
  ...SHARED_BUCKETS,
  'property-images-private',
  'property-documents',
  HELD_BUCKET,
];
const PAGE = 100;
const MAX_JOBS = 50;
const TIME_BUDGET_MS = 240_000;
export const STUCK_JOB_ATTEMPTS = 10;

interface StorageDeletionJob {
  id: string;
  kind: 'account' | 'user' | 'files';
  owner_id: string;
  paths: string[];
  attempts: number;
  files_deleted: number;
  files_copied: number;
}

interface Run {
  db: SupabaseClient;
  deadline: number;
  deleted: number;
  copied: number;
  kept: number;
  problems: string[];
}

interface StorageFailure {
  message: string;
  status?: number;
  statusCode?: string;
}

const outOfTime = (run: Run) => Date.now() >= run.deadline;

const failedWith = (error: StorageFailure, code: number, text: RegExp) =>
  error.status === code ||
  error.statusCode === String(code) ||
  text.test(error.message);

function accountFolder(bucket: string, accountId: string): string {
  return bucket === FLOW_BUCKET ? `account-${accountId}` : accountId;
}

const inOwnFolder = (path: string, bucket: string, accountId: string) =>
  ownObjectKey(bucket, accountId, path) !== null;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += PAGE) {
    out.push(items.slice(i, i + PAGE));
  }
  return out;
}

/** Where a file of a hidden listing is kept: the workspace's folder comes
 *  first, so deleting the workspace empties it like any other bucket. */
export function heldPath(path: string): string {
  const [bucket, accountId, ...rest] = path.split('/');
  return [HELD_BUCKET, accountId, bucket, ...rest].join('/');
}

function publicPath(path: string): string {
  if (!path.startsWith(`${HELD_BUCKET}/`)) return path;
  const [, accountId, bucket, ...rest] = path.split('/');
  return [bucket, accountId, ...rest].join('/');
}

export function listingFiles(row: {
  images?: string[] | null;
  private_images?: string[] | null;
  gated_locked_images?: string[] | null;
  video_url?: string | null;
  documents?: string[] | null;
  floor_plans?: unknown;
  floor_tenancies?: unknown;
  moderation_held_files?: string[] | null;
}): string[] {
  const documents = (row.documents ?? []).map((doc) => {
    if (!doc?.trim().startsWith('{')) return doc;
    try {
      return (JSON.parse(doc) as { url?: unknown }).url;
    } catch {
      return null;
    }
  });
  const fieldOf = (rows: unknown, key: string) =>
    Array.isArray(rows)
      ? rows.map((r) => (r as Record<string, unknown> | null)?.[key])
      : [];
  return [
    ...(row.images ?? []),
    ...(row.private_images ?? []),
    ...(row.gated_locked_images ?? []),
    row.video_url,
    ...documents,
    ...fieldOf(row.floor_plans, 'image'),
    ...fieldOf(row.floor_tenancies, 'floor_plan'),
    ...(row.moderation_held_files ?? []).map(heldPath),
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

const QUEUE_ATTEMPTS = 3;
const QUEUE_RETRY_MS = 200;

/**
 * Queues files a workspace has let go of. Anything outside that
 * workspace's own folder is ignored: an imported listing's photos belong
 * to the workspace that shared it. The caller's row may already be gone,
 * so a failed write is retried, and the paths are logged if it keeps
 * failing. Returns false if nothing was queued for that reason.
 */
export async function queueFileDeletion(
  db: SupabaseClient,
  accountId: string,
  files: (string | null | undefined)[]
): Promise<boolean> {
  const paths = [
    ...new Set(
      files
        .map(storageObjectPath)
        .filter(
          (path): path is string =>
            !!path &&
            FILE_JOB_BUCKETS.some((b) => inOwnFolder(path, b, accountId))
        )
    ),
  ];
  if (paths.length === 0) return true;
  for (let attempt = 1; ; attempt++) {
    const { error } = await db
      .from('storage_deletion_jobs')
      .insert({ kind: 'files', owner_id: accountId, paths });
    if (!error) return true;
    if (attempt === QUEUE_ATTEMPTS) {
      console.error(
        `[storage-deletions] files of account ${accountId} could not be queued for deletion:`,
        error.message,
        paths
      );
      return false;
    }
    await new Promise((resolve) =>
      setTimeout(resolve, attempt * QUEUE_RETRY_MS)
    );
  }
}

export async function accountsShowing(
  db: SupabaseClient,
  paths: string[]
): Promise<Map<string, string[]>> {
  const { data, error } = await db.rpc('listing_file_accounts', {
    p_paths: paths,
  });
  if (error) throw new Error(`listing_file_accounts: ${error.message}`);
  return new Map(
    (data as { object_path: string; account_ids: string[] }[]).map((row) => [
      row.object_path,
      row.account_ids,
    ])
  );
}

export async function giveCopy(
  db: SupabaseClient,
  bucket: string,
  name: string,
  accountId: string
): Promise<void> {
  const from = `${bucket}/${name}`;
  const digest = createHash('sha256').update(from).digest('hex').slice(0, 16);
  const copy = `${accountId}/shared-${digest}-${name.split('/').pop()}`;
  const { error } = await db.storage.from(bucket).copy(name, copy);
  if (error && !failedWith(error, 409, /already exists/i)) {
    throw new Error(`copy: ${error.message}`);
  }
  const { error: repointError } = await db.rpc('repoint_listing_file', {
    p_account_id: accountId,
    p_from: from,
    p_to: `${bucket}/${copy}`,
  });
  if (repointError) {
    throw new Error(`repoint_listing_file: ${repointError.message}`);
  }
}

/** The files safe to delete, after other workspaces have their copies. */
async function releaseShared(
  run: Run,
  ownerId: string,
  bucket: string,
  names: string[]
): Promise<string[]> {
  const paths = names.map((name) => `${bucket}/${name}`);
  const showing = await accountsShowing(run.db, paths);
  if (showing.size === 0) return names;

  for (const name of names) {
    for (const accountId of showing.get(`${bucket}/${name}`) ?? []) {
      if (accountId === ownerId) continue;
      try {
        await giveCopy(run.db, bucket, name, accountId);
        run.copied++;
      } catch (err) {
        run.problems.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  const stillShowing = await accountsShowing(run.db, paths);
  if (stillShowing.size > 0) {
    run.problems.push(`${stillShowing.size} shared file(s) still in use`);
  }
  return names.filter((name) => !stillShowing.has(`${bucket}/${name}`));
}

/**
 * The flow files nothing uses. A saved flow holds the public URL, where a
 * name with a space in it is percent-encoded, so both spellings are asked.
 */
async function releaseFlowMedia(run: Run, names: string[]): Promise<string[]> {
  const spellings = (name: string) =>
    [name, encodeURI(name)].map((n) => `${FLOW_BUCKET}/${n}`);
  const { data, error } = await run.db.rpc('flow_media_in_use', {
    p_paths: [...new Set(names.flatMap(spellings))],
  });
  if (error) throw new Error(`flow_media_in_use: ${error.message}`);
  const inUse = new Set(
    (data as { object_path: string }[]).map((row) => row.object_path)
  );
  const free = names.filter(
    (name) => !spellings(name).some((path) => inUse.has(path))
  );
  run.kept += names.length - free.length;
  return free;
}

function release(
  run: Run,
  ownerId: string,
  bucket: string,
  names: string[]
): string[] | Promise<string[]> {
  if (SHARED_BUCKETS.includes(bucket)) {
    return releaseShared(run, ownerId, bucket, names);
  }
  return bucket === FLOW_BUCKET ? releaseFlowMedia(run, names) : names;
}

async function removeFiles(
  run: Run,
  bucket: string,
  names: string[]
): Promise<number> {
  if (names.length === 0) return 0;
  const { data, error } = await run.db.storage.from(bucket).remove(names);
  if (error) {
    run.problems.push(`remove from ${bucket}: ${error.message}`);
    return 0;
  }
  if (bucket === 'property-images') {
    await purgeResizedPhotos(names.map((name) => `${bucket}/${name}`));
  }
  run.deleted += data.length;
  return data.length;
}

/** Empties a folder and those inside it. Returns how many entries are left. */
async function emptyFolder(
  run: Run,
  ownerId: string,
  bucket: string,
  folder: string
): Promise<number> {
  let left = 0;
  while (!outOfTime(run)) {
    const { data, error } = await run.db.storage.from(bucket).list(folder, {
      limit: PAGE,
      offset: left,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) {
      if (failedWith(error, 404, /bucket not found/i)) return left;
      throw new Error(`list ${bucket}: ${error.message}`);
    }
    if (data.length === 0) return left;

    const inFolder = (entry: { name: string }) => `${folder}/${entry.name}`;
    const files = data.filter((entry) => entry.id !== null).map(inFolder);
    const folders = data.filter((entry) => entry.id === null).map(inFolder);

    if (files.length > 0) {
      const free = await release(run, ownerId, bucket, files);
      const removed = await removeFiles(run, bucket, free);
      if (removed < free.length) {
        run.problems.push('Some files are still stored');
      }
      left += files.length - removed;
    }
    for (const inner of folders) {
      if ((await emptyFolder(run, ownerId, bucket, inner)) > 0) left++;
    }
  }
  run.problems.push('Out of time; continues on the next run');
  return left + 1;
}

async function rowExists(
  db: SupabaseClient,
  table: 'accounts' | 'profiles',
  column: 'id' | 'user_id',
  id: string
): Promise<boolean> {
  const { data, error } = await db
    .from(table)
    .select(column)
    .eq(column, id)
    .limit(1);
  if (error) throw new Error(`${table} lookup: ${error.message}`);
  return data.length > 0;
}

async function deleteOwnerFiles(
  run: Run,
  ownerId: string,
  folders: { bucket: string; folder: string }[]
): Promise<void> {
  for (const { bucket, folder } of folders) {
    try {
      await emptyFolder(run, ownerId, bucket, folder);
    } catch (err) {
      run.problems.push(err instanceof Error ? err.message : String(err));
    }
  }
}

async function deleteListedFiles(
  run: Run,
  accountId: string,
  paths: string[]
): Promise<void> {
  for (const bucket of FILE_JOB_BUCKETS) {
    const own = paths.filter((p) => inOwnFolder(p, bucket, accountId));
    for (const batch of chunks(own)) {
      const { data, error } = await run.db.rpc('workspace_files_in_use', {
        p_account_id: accountId,
        p_paths: batch.map(publicPath),
      });
      if (error) throw new Error(`workspace_files_in_use: ${error.message}`);
      const inUse = new Set(
        (data as { object_path: string }[]).map((row) => row.object_path)
      );
      const names = batch
        .filter((path) => !inUse.has(publicPath(path)))
        .map((path) => path.slice(bucket.length + 1));
      const free = SHARED_BUCKETS.includes(bucket)
        ? await releaseShared(run, accountId, bucket, names)
        : names;
      await removeFiles(run, bucket, free);
    }
  }
}

async function runJob(run: Run, job: StorageDeletionJob): Promise<void> {
  if (job.kind === 'files') {
    return deleteListedFiles(run, job.owner_id, job.paths);
  }
  if (job.kind === 'account') {
    if (await rowExists(run.db, 'accounts', 'id', job.owner_id)) return;
    return deleteOwnerFiles(
      run,
      job.owner_id,
      ACCOUNT_BUCKETS.map((bucket) => ({
        bucket,
        folder: accountFolder(bucket, job.owner_id),
      }))
    );
  }
  if (await rowExists(run.db, 'profiles', 'user_id', job.owner_id)) return;
  return deleteOwnerFiles(
    run,
    job.owner_id,
    USER_BUCKETS.map((bucket) => ({ bucket, folder: job.owner_id }))
  );
}

export async function runStorageDeletionJobs(
  budgetMs = TIME_BUDGET_MS
): Promise<{
  completed: number;
  open: number;
  deleted: number;
  copied: number;
  kept: number;
}> {
  const db = supabaseAdmin();
  const deadline = Date.now() + budgetMs;
  const { data, error } = await db
    .from('storage_deletion_jobs')
    .select('id, kind, owner_id, paths, attempts, files_deleted, files_copied')
    .is('completed_at', null)
    .order('attempts', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(MAX_JOBS);
  if (error) throw new Error(`[storage-deletions] ${error.message}`);

  const total = { completed: 0, open: 0, deleted: 0, copied: 0, kept: 0 };
  for (const job of data as StorageDeletionJob[]) {
    if (Date.now() >= deadline) break;
    const run: Run = {
      db,
      deadline,
      deleted: 0,
      copied: 0,
      kept: 0,
      problems: [],
    };
    try {
      await runJob(run, job);
    } catch (err) {
      run.problems.push(err instanceof Error ? err.message : String(err));
    }

    const done = run.problems.length === 0;
    const attempts = job.attempts + 1;
    const lastError = [...new Set(run.problems)].join('; ').slice(0, 500);
    const { error: saveError } = await db
      .from('storage_deletion_jobs')
      .update({
        attempts,
        files_deleted: job.files_deleted + run.deleted,
        files_copied: job.files_copied + run.copied,
        files_kept: run.kept,
        last_error: done ? null : lastError,
        ...(done ? { completed_at: new Date().toISOString(), paths: [] } : {}),
      })
      .eq('id', job.id);
    if (saveError) {
      console.error(
        `[storage-deletions] job ${job.id} ran but was not saved; it runs again:`,
        saveError.message
      );
    }
    if (!done && attempts >= STUCK_JOB_ATTEMPTS) {
      console.error(
        `[storage-deletions] job ${job.id} has not finished after ${attempts} runs: ${lastError}`
      );
    }
    total.deleted += run.deleted;
    total.copied += run.copied;
    total.kept += run.kept;
    if (done) total.completed++;
    else total.open++;
  }
  return total;
}
