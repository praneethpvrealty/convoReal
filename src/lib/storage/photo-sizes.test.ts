import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasLocalMatch } from 'next/dist/shared/lib/match-local-pattern';
import { hasRemoteMatch } from 'next/dist/shared/lib/match-remote-pattern';
import { listingPhotoImageConfig } from './photo-config';
import { listingPhotoSrcSet } from './photo-sizes';
import { purgeResizedPhotos } from './purge-resized-photos';

const purge = vi.hoisted(() => vi.fn());
vi.mock('@vercel/functions', () => ({ dangerouslyDeleteBySrcImage: purge }));

const HOST = 'https://proj.supabase.co';
const PHOTO = `${HOST}/storage/v1/object/public/property-images/acct/img-1.jpg`;
const GUARDED = '/api/public/share-grant/token/image/0';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', HOST);
  purge.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[PRP-101] resized listing photos', () => {
  it('offers only widths and a quality the optimizer accepts', () => {
    const config = listingPhotoImageConfig(HOST);
    const allowed = [...config.imageSizes, ...config.deviceSizes];
    const entries = listingPhotoSrcSet(PHOTO)!.split(', ');
    expect(entries).toHaveLength(allowed.length);
    for (const entry of entries) {
      const [address, width] = entry.split(' ');
      const query = new URL(address, 'https://www.convoreal.com').searchParams;
      expect(query.get('url')).toBe(PHOTO);
      expect(allowed).toContain(Number(query.get('w')));
      expect(width).toBe(`${query.get('w')}w`);
      expect(config.qualities).toContain(Number(query.get('q')));
    }
  });

  it('leaves guarded, private and external photos at their own address', () => {
    for (const url of [
      GUARDED,
      PHOTO.replace('property-images', 'property-images-private'),
      `${PHOTO}?token=abc`,
      PHOTO.replace('proj', 'other'),
      'https://cdn.example.com/photo.jpg',
    ]) {
      expect(listingPhotoSrcSet(url)).toBeUndefined();
    }
  });

  it('lets the optimizer read public listing photos and nothing else', () => {
    const { localPatterns, remotePatterns } = listingPhotoImageConfig(HOST);
    const remote = (url: string) =>
      hasRemoteMatch([], remotePatterns, new URL(url));
    expect(remote(PHOTO)).toBe(true);
    expect(
      remote(PHOTO.replace('property-images', 'property-images-private'))
    ).toBe(false);
    expect(remote(PHOTO.replace('proj', 'other'))).toBe(false);
    expect(hasLocalMatch(localPatterns, GUARDED)).toBe(false);
  });

  it('purges the exact address the page asked for, public photos only', async () => {
    await purgeResizedPhotos([
      'property-images/acct/img-1.jpg',
      'property-images-private/acct/img-2.jpg',
    ]);
    expect(purge.mock.calls).toEqual([[[PHOTO]]]);
  });

  it('never fails the change that hid the photo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    purge.mockRejectedValue(new Error('down'));
    await expect(
      purgeResizedPhotos(['property-images/acct/img-1.jpg'])
    ).resolves.toBeUndefined();
  });
});
