import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn(async () => ({ error: null })));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ upload }) } }),
}));

import { isEntityTooLarge, uploadPropertyImage } from './upload';

describe('isEntityTooLarge', () => {
  // The shape Supabase storage actually returns — measured against the
  // live project, where 51 MB is refused even though the bucket is set
  // to 100 MB, because the project-wide limit is lower.
  const real = {
    statusCode: '413',
    error: 'Payload too large',
    message: 'The object exceeded the maximum allowed size',
  };

  it('recognises the real storage refusal', () => {
    expect(isEntityTooLarge(real)).toBe(true);
  });

  it('recognises it by status alone', () => {
    expect(isEntityTooLarge({ statusCode: '413' })).toBe(true);
  });

  it('recognises it by message alone, if the status is missing', () => {
    expect(
      isEntityTooLarge({
        message: 'The object exceeded the maximum allowed size',
      })
    ).toBe(true);
  });

  it('does not swallow an unrelated storage failure', () => {
    expect(
      isEntityTooLarge({ statusCode: '404', message: 'Bucket not found' })
    ).toBe(false);
    expect(isEntityTooLarge(new Error('network unreachable'))).toBe(false);
  });

  it('tolerates junk rather than throwing', () => {
    expect(isEntityTooLarge(null)).toBe(false);
    expect(isEntityTooLarge(undefined)).toBe(false);
    expect(isEntityTooLarge('too large')).toBe(false);
  });
});

describe('[PRP-099] uploadPropertyImage', () => {
  beforeEach(() => upload.mockClear());

  const stored = async () => {
    const [path, buffer, options] = upload.mock.calls[0] as unknown as [
      string,
      Buffer,
      { contentType: string },
    ];
    return { path, options, meta: await sharp(buffer).metadata(), buffer };
  };

  const noise = (width: number, height: number) =>
    sharp(randomBytes(width * height * 3), {
      raw: { width, height, channels: 3 },
    });

  it('keeps a portrait phone photo upright', async () => {
    const photo = await noise(800, 600)
      .jpeg({ quality: 100 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    await uploadPropertyImage('acct-1', photo, 'image/jpeg');
    const { meta } = await stored();
    expect([meta.width, meta.height]).toEqual([600, 800]);
    expect(meta.orientation ?? 1).toBe(1);
  });

  it('caps a wide photo at 1200px and never enlarges a small one', async () => {
    const wide = await noise(1600, 800).jpeg({ quality: 100 }).toBuffer();
    await uploadPropertyImage('acct-1', wide, 'image/jpeg');
    const first = await stored();
    expect([first.meta.width, first.meta.height]).toEqual([1200, 600]);
    expect(first.path).toMatch(/^acct-1\/img-.*\.jpeg$/);

    upload.mockClear();
    const small = await noise(400, 300).jpeg({ quality: 100 }).toBuffer();
    await uploadPropertyImage('acct-1', small, 'image/jpeg');
    expect((await stored()).meta.width).toBe(400);
  });

  it('leaves a photo that is already well compressed untouched', async () => {
    const lean = await noise(400, 300).jpeg({ quality: 30 }).toBuffer();
    await uploadPropertyImage('acct-1', lean, 'image/jpeg');
    expect((await stored()).buffer.equals(lean)).toBe(true);
  });
});
