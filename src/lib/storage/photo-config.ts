export const LISTING_PHOTO_PATH = '/storage/v1/object/public/property-images/';
export const LISTING_PHOTO_WIDTHS = [256, 640, 828, 1200];
export const LISTING_PHOTO_QUALITY = 75;

/**
 * Every width is a separately billed copy, so the list stays short.
 * localPatterns is empty on purpose: the optimizer must never cache a
 * same-site address such as a guarded photo behind a share token.
 */
export function listingPhotoImageConfig(supabaseUrl: string | undefined) {
  return {
    deviceSizes: LISTING_PHOTO_WIDTHS.filter((width) => width >= 640),
    imageSizes: LISTING_PHOTO_WIDTHS.filter((width) => width < 640),
    qualities: [LISTING_PHOTO_QUALITY],
    minimumCacheTTL: 86400,
    maximumRedirects: 0,
    localPatterns: [],
    remotePatterns: supabaseUrl
      ? [
          {
            protocol: 'https' as const,
            hostname: new URL(supabaseUrl).hostname,
            pathname: `${LISTING_PHOTO_PATH}**`,
            search: '',
          },
        ]
      : [],
  };
}
