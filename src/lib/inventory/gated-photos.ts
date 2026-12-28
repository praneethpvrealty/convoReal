// ============================================================
// Photo custody for confidential listings (migration 255).
//
// A photo in the public `property-images` bucket resolves to a direct
// CDN URL. Nothing of ours sits in that request path, so such a photo
// cannot be watermarked, cannot expire, and cannot be recalled — which
// makes it the wrong home for a listing the owner asked us to keep
// quiet. The non-public bucket is the right home: the only way out of
// it is the token proxy, which stamps the viewer's masked number on
// every frame it serves and re-checks the grant on every request.
//
// So the confidential switch moves custody rather than merely hiding a
// field. Turning it on locks the listing's photos; turning it off
// restores exactly the ones it locked, leaving hand-locked photos
// alone (that is what `gated_locked_images` is for).
//
// The move mirrors the per-photo lock in
// /api/properties/[id]/private-images: download, upload under the same
// key, then rewrite the arrays. The key is preserved so a half-finished
// move is re-runnable rather than corrupting.
//
// Only a file in the workspace's own folder is ever moved. An imported
// listing shows the original workspace's photos by path, so gating it
// takes a private copy into the importing workspace's folder and leaves
// the original where it is. The other way round is deliberate: a
// workspace gating its own listing takes the photos away from everyone,
// importers included, because a copy left public would undo the switch.
// ============================================================

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { storageObjectPath } from '@/lib/storage/url';
import { purgeResizedPhotos } from '@/lib/storage/purge-resized-photos';

export const PUBLIC_BUCKET = 'property-images';
export const PRIVATE_BUCKET = 'property-images-private';

export interface PhotoCustodyRow {
  id: string;
  images?: string[] | null;
  private_images?: string[] | null;
  gated_locked_images?: string[] | null;
}

/** The arrays a custody change writes back. */
export interface PhotoCustodyUpdate {
  images: string[];
  private_images: string[];
  gated_locked_images: string[];
}

interface PhotoMove {
  from: string;
  to: string;
  own: boolean;
}

const list = (v: string[] | null | undefined): string[] =>
  Array.isArray(v) ? v.filter((p) => typeof p === 'string' && p.trim()) : [];

/** Bucket-relative form, or '' when the value is not a usable path.
 *  Comparing on '' would make two unusable paths look equal, so every
 *  caller filters those out before comparing. */
const objPath = (v: string | null | undefined): string =>
  storageObjectPath(v) ?? '';

const has = (arr: string[], path: string): boolean => {
  const target = objPath(path);
  return target !== '' && arr.some((v) => objPath(v) === target);
};

/** The object a request for this path reaches. The storage client puts
 *  the path in a URL unescaped, where `..` climbs into another folder
 *  or bucket. */
const requestedObject = (path: string): string =>
  new URL(`https://storage/${path}`).pathname.slice(1);

/**
 * The key of a photo in this workspace's own folder of `bucket`, or null
 * for any other path. Every service-role read of a stored photo path goes
 * through it: a path on the row is not proof of whose photo it names.
 */
export function ownPhotoKey(
  accountId: string | null | undefined,
  bucket: string,
  path: string | null | undefined
): string | null {
  const objectPath = objPath(path);
  const folder = `${bucket}/${accountId}/`;
  if (
    !accountId ||
    !objectPath.startsWith(folder) ||
    !requestedObject(objectPath).startsWith(folder)
  ) {
    return null;
  }
  return objectPath.slice(bucket.length + 1);
}

/** Named after the listing as well as the photo, so two listings showing
 *  the same photo never share a copy, and a retry overwrites its own. */
function copyKey(accountId: string, listingId: string, path: string): string {
  const digest = createHash('sha256')
    .update(`${listingId}:${path}`)
    .digest('hex')
    .slice(0, 32);
  return `${accountId}/shared-${digest}${path.match(/\.[a-z0-9]+$/i)?.[0] ?? ''}`;
}

/**
 * Where a photo ends up after a lock/unlock, given its current path.
 * Returns null when the path does not live in the bucket the direction
 * expects — a photo already on the far side is not an error, it is
 * simply nothing to do.
 *
 * A public photo in another workspace's folder is targeted at a copy in
 * this one's. A private one is never touched: sharing a listing does not
 * share its private photos, so naming the path of one earns no copy.
 */
export function retargetPath(
  path: string,
  direction: 'lock' | 'unlock',
  accountId: string,
  listingId: string
): {
  key: string;
  from: string;
  to: string;
  target: string;
  own: boolean;
} | null {
  const objectPath = objPath(path);
  const from = direction === 'lock' ? PUBLIC_BUCKET : PRIVATE_BUCKET;
  const to = direction === 'lock' ? PRIVATE_BUCKET : PUBLIC_BUCKET;
  if (!objectPath || !objectPath.startsWith(`${from}/`)) return null;
  const key = objectPath.slice(from.length + 1);
  if (!key) return null;
  const own = key.startsWith(`${accountId}/`);
  if (!own && direction === 'unlock') return null;
  const folder = own ? `${from}/${accountId}/` : `${from}/`;
  if (!requestedObject(objectPath).startsWith(folder)) return null;
  const targetKey = own ? key : copyKey(accountId, listingId, objectPath);
  return { key, from, to, target: `${to}/${targetKey}`, own };
}

/**
 * The arrays after gating locks every public photo. Pure, so the
 * bookkeeping is testable without touching storage — the caller moves
 * the bytes for each path in `moved` and then writes this back.
 */
export function planLock(
  accountId: string,
  row: PhotoCustodyRow
): {
  update: PhotoCustodyUpdate;
  moved: PhotoMove[];
} {
  const images = list(row.images);
  const priv = list(row.private_images);
  const moved: PhotoMove[] = [];
  const nextPrivate = [...priv];
  const locked: string[] = [];

  for (const path of images) {
    const t = retargetPath(path, 'lock', accountId, row.id);
    if (!t) continue;
    moved.push({ from: path, to: t.target, own: t.own });
    locked.push(t.target);
    if (!has(nextPrivate, t.target)) nextPrivate.push(t.target);
  }

  return {
    update: {
      images: [],
      private_images: nextPrivate,
      // Union with anything already recorded: re-running a partly
      // applied lock must not forget the first pass.
      gated_locked_images: Array.from(
        new Set([...list(row.gated_locked_images), ...locked])
      ),
    },
    moved,
  };
}

/**
 * The arrays after un-gating restores what the gate locked. Photos the
 * agent locked by hand are absent from `gated_locked_images` and stay
 * private — un-gating must never publish a facade shot someone
 * deliberately withheld.
 */
export function planUnlock(
  accountId: string,
  row: PhotoCustodyRow
): {
  update: PhotoCustodyUpdate;
  moved: PhotoMove[];
} {
  const images = list(row.images);
  const priv = list(row.private_images);
  const gated = list(row.gated_locked_images);
  const moved: PhotoMove[] = [];
  const nextImages = [...images];
  let nextPrivate = [...priv];

  for (const path of gated) {
    if (!has(priv, path)) continue;
    const t = retargetPath(path, 'unlock', accountId, row.id);
    if (!t) continue;
    moved.push({ from: path, to: t.target, own: t.own });
    nextPrivate = nextPrivate.filter((v) => objPath(v) !== objPath(path));
    if (!has(nextImages, t.target)) nextImages.push(t.target);
  }

  return {
    update: {
      images: nextImages,
      private_images: nextPrivate,
      gated_locked_images: [],
    },
    moved,
  };
}

/**
 * Moves one object between buckets. Copy-then-delete rather than a
 * rename so a failure leaves the original readable: a listing with a
 * photo in both buckets is recoverable, one with the photo in neither
 * is not. A photo in another workspace's folder is only copied.
 */
async function moveObject(
  admin: SupabaseClient,
  move: PhotoMove
): Promise<boolean> {
  const from = objPath(move.from);
  const to = objPath(move.to);
  if (!from || !to) return false;
  const fromBucket = from.split('/')[0];
  const toBucket = to.split('/')[0];
  const fromKey = from.slice(fromBucket.length + 1);
  const toKey = to.slice(toBucket.length + 1);

  const { data: file, error: dlErr } = await admin.storage
    .from(fromBucket)
    .download(fromKey);
  if (dlErr || !file) {
    console.error('[gated-photos] download failed:', from, dlErr);
    return false;
  }
  const { error: upErr } = await admin.storage
    .from(toBucket)
    .upload(toKey, file, { upsert: true, contentType: file.type || undefined });
  if (upErr) {
    console.error('[gated-photos] upload failed:', to, upErr);
    return false;
  }
  if (!move.own) return true;
  const { error: rmErr } = await admin.storage
    .from(fromBucket)
    .remove([fromKey]);
  if (rmErr) {
    // The photo is readable at its destination and the arrays will
    // point there; a stale public copy is a leak, so this is loud.
    console.error('[gated-photos] source delete failed:', from, rmErr);
  }
  await purgeResizedPhotos([from]);
  return true;
}

/**
 * Applies a confidential-switch transition to a listing's photos.
 * Returns the arrays to persist, or null when nothing needs to change.
 *
 * Only photos that actually moved are recorded, so a storage failure
 * leaves the listing consistent: the ones that made it are private and
 * tracked, the ones that did not stay public and un-tracked, and
 * re-saving retries them.
 */
export async function applyGatingCustody(
  admin: SupabaseClient,
  accountId: string,
  row: PhotoCustodyRow,
  direction: 'lock' | 'unlock'
): Promise<PhotoCustodyUpdate | null> {
  const plan =
    direction === 'lock'
      ? planLock(accountId, row)
      : planUnlock(accountId, row);
  if (plan.moved.length === 0) {
    // Still persist an unlock's cleared tracking list, so a listing
    // whose photos were all removed does not keep stale entries.
    if (direction === 'unlock' && list(row.gated_locked_images).length > 0) {
      return plan.update;
    }
    return null;
  }

  const failed = new Set<string>();
  for (const m of plan.moved) {
    const ok = await moveObject(admin, m);
    if (!ok) failed.add(objPath(m.to));
  }
  if (failed.size === 0) return plan.update;

  // Re-plan against only what moved, so the arrays never claim a photo
  // is somewhere it is not.
  const movedOk = plan.moved.filter((m) => !failed.has(objPath(m.to)));
  if (direction === 'lock') {
    const stayedPublic = list(row.images).filter(
      (p) => !movedOk.some((m) => objPath(m.from) === objPath(p))
    );
    return {
      images: stayedPublic,
      private_images: Array.from(
        new Set([...list(row.private_images), ...movedOk.map((m) => m.to)])
      ),
      gated_locked_images: Array.from(
        new Set([...list(row.gated_locked_images), ...movedOk.map((m) => m.to)])
      ),
    };
  }
  const restored = movedOk.map((m) => m.to);
  return {
    images: Array.from(new Set([...list(row.images), ...restored])),
    private_images: list(row.private_images).filter(
      (p) => !movedOk.some((m) => objPath(m.from) === objPath(p))
    ),
    // Keep tracking only what failed to come back, so a retry knows
    // there is still work rather than declaring the listing restored.
    gated_locked_images: list(row.gated_locked_images).filter((p) => {
      const t = retargetPath(p, 'unlock', accountId, row.id);
      return t ? failed.has(objPath(t.target)) : false;
    }),
  };
}
