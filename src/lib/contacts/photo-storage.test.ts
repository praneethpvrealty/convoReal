import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bucket = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  createSignedUrls: vi.fn(),
}));
const from = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ storage: { from } }),
}));

import {
  removeAccountContactPhotos,
  removeContactPhotos,
  renderContactPhoto,
  signContactPhotos,
  storeContactPhoto,
} from './photo-storage';

beforeEach(() => {
  vi.clearAllMocks();
  from.mockReturnValue(bucket);
  bucket.upload.mockResolvedValue({ error: null });
  bucket.remove.mockResolvedValue({ error: null });
});

describe('[CTM-027] contact photo storage', () => {
  it('shrinks any picture to a small square JPEG with no metadata', async () => {
    const source = await sharp({
      create: { width: 900, height: 600, channels: 4, background: '#336699' },
    })
      .withExif({ IFD0: { Copyright: 'someone' } })
      .png()
      .toBuffer();
    const photo = await renderContactPhoto(source);
    const meta = await sharp(photo!).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 320, height: 320 });
    expect(meta.exif).toBeUndefined();
  });

  it('refuses a file that is not a picture', async () => {
    expect(await renderContactPhoto(Buffer.from('not a photo'))).toBeNull();
  });

  it('stores each upload under its own name in the account folder', async () => {
    const first = await storeContactPhoto('acc', 'c1', Buffer.from('x'));
    const second = await storeContactPhoto('acc', 'c1', Buffer.from('x'));
    expect(from).toHaveBeenCalledWith('contact-photos');
    expect(first).toMatch(/^contact-photos\/acc\/c1-[0-9a-f-]{36}\.jpg$/);
    expect(second).not.toBe(first);
  });

  it("never removes or signs another account's file", async () => {
    await removeContactPhotos('acc', ['contact-photos/other/c.jpg', null]);
    expect(bucket.remove).not.toHaveBeenCalled();
    expect(
      await signContactPhotos('acc', [
        { id: 'c1', avatar_url: 'contact-photos/other/c.jpg' },
      ])
    ).toEqual({});
    expect(bucket.createSignedUrls).not.toHaveBeenCalled();
  });

  it('signs a batch in one call, keyed by contact', async () => {
    bucket.createSignedUrls.mockResolvedValue({
      data: [
        { path: 'acc/1.jpg', signedUrl: 'https://s/1', error: null },
        { path: 'acc/2.jpg', signedUrl: null, error: 'gone' },
      ],
      error: null,
    });
    expect(
      await signContactPhotos('acc', [
        { id: 'c1', avatar_url: 'contact-photos/acc/1.jpg' },
        { id: 'c2', avatar_url: 'contact-photos/acc/2.jpg' },
        { id: 'c3', avatar_url: null },
      ])
    ).toEqual({ c1: 'https://s/1' });
    expect(bucket.createSignedUrls).toHaveBeenCalledExactlyOnceWith(
      ['acc/1.jpg', 'acc/2.jpg'],
      3600
    );
  });

  it('does not fail the caller when a file cannot be removed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    bucket.remove.mockResolvedValue({ error: new Error('down') });
    await expect(
      removeContactPhotos('acc', ['contact-photos/acc/1.jpg'])
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('removes a large bulk delete in batches storage accepts, past a failed one', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    bucket.remove.mockResolvedValueOnce({ error: new Error('down') });
    await removeContactPhotos(
      'acc',
      Array.from({ length: 2000 }, (_, i) => `contact-photos/acc/${i}.jpg`)
    );
    expect(bucket.remove.mock.calls.map(([keys]) => keys.length)).toEqual([
      1000, 1000,
    ]);
    expect(bucket.remove.mock.calls[1][0][0]).toBe('acc/1000.jpg');
    log.mockRestore();
  });

  it('empties the folder of a deleted account', async () => {
    bucket.list
      .mockResolvedValueOnce({ data: [{ name: '1.jpg' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    await removeAccountContactPhotos('acc');
    expect(bucket.remove).toHaveBeenCalledExactlyOnceWith(['acc/1.jpg']);
  });
});
