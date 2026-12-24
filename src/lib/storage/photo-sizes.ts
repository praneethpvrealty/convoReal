import { isCurrentStoragePublicUrl } from '@/lib/storage/url';
import {
  LISTING_PHOTO_PATH,
  LISTING_PHOTO_QUALITY,
  LISTING_PHOTO_WIDTHS,
} from '@/lib/storage/photo-config';

/**
 * Smaller copies of a public listing photo, resized by Vercel. Anything
 * else (a guarded photo behind a share token, an external URL) answers
 * undefined and is shown from its own address: a resized copy is cached
 * outside the checks those addresses make.
 */
export function listingPhotoSrcSet(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (
    !isCurrentStoragePublicUrl(parsed) ||
    !parsed.pathname.startsWith(LISTING_PHOTO_PATH) ||
    parsed.search
  ) {
    return undefined;
  }
  return LISTING_PHOTO_WIDTHS.map(
    (width) =>
      `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=${LISTING_PHOTO_QUALITY} ${width}w`
  ).join(', ');
}

/**
 * `sizes` for a photo that fills a phone's width. A very dense screen
 * asks for about two pixels per point, not three: the extra detail is
 * hard to see and nearly doubles the download. Every common phone lands
 * on the 828px copy. `wider` covers screens from 768px.
 */
export function fullWidthPhotoSizes(wider: string): string {
  return `(max-width: 767px) and (min-resolution: 2.5dppx) 64vw, (max-width: 767px) 100vw, ${wider}`;
}
