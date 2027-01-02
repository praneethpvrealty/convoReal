import type { SupabaseClient } from '@supabase/supabase-js';

import { purgeResizedPhotos } from '@/lib/storage/purge-resized-photos';
import {
  accountsShowing,
  giveCopy,
  heldPath,
  listingFiles,
  queueFileDeletion,
} from '@/lib/storage/stored-file-deletion';
import { ownObjectKey, storageObjectPath } from '@/lib/storage/url';

export const HELD_FILES_MESSAGE =
  'ConvoReal has hidden this listing after a report, so its photos cannot be moved. Contact support to ask for a review.';

const SHARED_BUCKETS = ['property-images', 'property-videos'];
const PUBLIC_BUCKETS = [...SHARED_BUCKETS, 'property-documents'];

export const HELD_FILE_COLUMNS =
  'id, account_id, images, private_images, gated_locked_images, video_url, documents, floor_plans, floor_tenancies, moderation_hold_at, moderation_held_files';

export type HeldListing = Parameters<typeof listingFiles>[0] & {
  id: string;
  account_id: string;
  moderation_hold_at?: string | null;
};

/** The listing's own files that anyone with the address can still open. */
export function openFiles(listing: HeldListing): string[] {
  const held = new Set(listing.moderation_held_files ?? []);
  return [
    ...new Set(
      listingFiles(listing)
        .map(storageObjectPath)
        .filter(
          (path): path is string =>
            !!path &&
            !held.has(path) &&
            PUBLIC_BUCKETS.some(
              (bucket) =>
                ownObjectKey(bucket, listing.account_id, path) !== null
            )
        )
    ),
  ];
}

const bucketOf = (path: string) => path.slice(0, path.indexOf('/'));
const keyOf = (path: string) => path.slice(path.indexOf('/') + 1);

async function moveFile(
  db: SupabaseClient,
  from: string,
  to: string
): Promise<boolean> {
  const { error } = await db.storage
    .from(bucketOf(from))
    .move(keyOf(from), keyOf(to), { destinationBucket: bucketOf(to) });
  if (!error) return true;
  const failure = error as {
    message: string;
    status?: number;
    statusCode?: string;
  };
  if (
    failure.status === 404 ||
    failure.statusCode === '404' ||
    /object not found/i.test(failure.message)
  ) {
    return true;
  }
  console.error('[held-files] move failed:', from, failure.message);
  return false;
}

async function saveHeldFiles(
  db: SupabaseClient,
  listing: HeldListing,
  paths: string[]
): Promise<void> {
  const { error } = await db
    .from('properties')
    .update({ moderation_held_files: paths })
    .eq('id', listing.id)
    .eq('account_id', listing.account_id);
  if (error) throw error;
}

async function copyForOtherWorkspaces(
  db: SupabaseClient,
  accountId: string,
  paths: string[]
): Promise<Set<string>> {
  const failed = new Set<string>();
  const shared = paths.filter((p) => SHARED_BUCKETS.includes(bucketOf(p)));
  if (shared.length === 0) return failed;
  const showing = await accountsShowing(db, shared);
  for (const path of shared) {
    for (const other of showing.get(path) ?? []) {
      if (other === accountId) continue;
      try {
        await giveCopy(db, bucketOf(path), keyOf(path), other);
      } catch (err) {
        console.error('[held-files] copy failed:', path, err);
        failed.add(path);
      }
    }
  }
  return failed;
}

/**
 * Moves a hidden listing's files out of the public buckets. The row keeps
 * their addresses, which stop working until the hold is lifted. A listing
 * another workspace imported keeps its own copy: it has its own hold.
 * Returns how many files are still public.
 */
export async function closeListingFiles(
  db: SupabaseClient,
  listing: HeldListing
): Promise<number> {
  const open = openFiles(listing);
  if (open.length === 0) return 0;
  const failed = await copyForOtherWorkspaces(db, listing.account_id, open);
  const closed: string[] = [];
  for (const path of open) {
    if (failed.has(path)) continue;
    if (await moveFile(db, path, heldPath(path))) closed.push(path);
    else failed.add(path);
  }
  await saveHeldFiles(db, listing, [
    ...(listing.moderation_held_files ?? []),
    ...closed,
  ]);
  await purgeResizedPhotos(
    closed.filter((path) => bucketOf(path) === 'property-images')
  );
  return failed.size;
}

/**
 * Puts the files back before the hold is lifted. One that another hidden
 * listing of the workspace also uses stays closed, and one the listing no
 * longer uses is deleted. Returns how many could not be put back.
 */
export async function reopenListingFiles(
  db: SupabaseClient,
  listing: HeldListing
): Promise<number> {
  const held = [
    ...(listing.moderation_held_files ?? []),
    ...openFiles(listing),
  ];
  if (held.length === 0) return 0;
  const { data, error } = await db
    .from('properties')
    .select('moderation_held_files')
    .eq('account_id', listing.account_id)
    .neq('id', listing.id)
    .not('moderation_hold_at', 'is', null);
  if (error) throw error;
  const elsewhere = new Set(
    (data ?? []).flatMap((row) => row.moderation_held_files ?? [])
  );
  const failed: string[] = [];
  for (const path of held) {
    if (elsewhere.has(path)) continue;
    if (!(await moveFile(db, heldPath(path), path))) failed.push(path);
  }
  await saveHeldFiles(db, listing, failed);
  if (failed.length > 0) return failed.length;
  const used = new Set(openFiles({ ...listing, moderation_held_files: [] }));
  await queueFileDeletion(
    db,
    listing.account_id,
    held.filter((path) => !used.has(path) && !elsewhere.has(path))
  );
  return 0;
}
