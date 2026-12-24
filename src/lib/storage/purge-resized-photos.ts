import { dangerouslyDeleteBySrcImage } from '@vercel/functions';
import { LISTING_PHOTO_PATH } from './photo-config';
import { storagePublicUrl } from './url';

/**
 * Drops the resized copies of photos that were just deleted or made
 * private. Call it after the original is gone, or the next visitor
 * would only have the copy made again. Never throws: the photo has
 * already moved, and the copies also expire within a day.
 */
export async function purgeResizedPhotos(paths: string[]): Promise<void> {
  const urls = paths
    .map(storagePublicUrl)
    .filter((url) => url.includes(LISTING_PHOTO_PATH));
  try {
    for (let i = 0; i < urls.length; i += 16) {
      await dangerouslyDeleteBySrcImage(urls.slice(i, i + 16));
    }
  } catch (err) {
    console.error('[resized-photos] purge failed:', err);
  }
}
