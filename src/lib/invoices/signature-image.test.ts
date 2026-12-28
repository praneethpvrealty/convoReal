import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let downloads: string[];
let stored: Buffer;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        download: async (key: string) => {
          downloads.push(key);
          return { data: new Blob([new Uint8Array(stored)]), error: null };
        },
      }),
    },
  }),
}));

import { resolveSignatureImage } from './server';
import type { Invoice } from './types';

const invoice = (image_path: string | null, mode = 'image') =>
  ({ account_id: 'acc-1', signature: { mode, image_path } }) as Invoice;

beforeEach(async () => {
  downloads = [];
  stored = await sharp({
    create: { width: 40, height: 20, channels: 3, background: '#000' },
  })
    .png()
    .toBuffer();
});

describe('resolveSignatureImage', () => {
  it("draws the account's own signature", async () => {
    const image = await resolveSignatureImage(
      invoice('signatures/acc-1/signature.png')
    );
    expect(image).toMatchObject({ width: 40, height: 20 });
    expect(downloads).toEqual(['acc-1/signature.png']);
  });

  it('reads nothing for an invoice that is not in image mode', async () => {
    expect(
      await resolveSignatureImage(
        invoice('signatures/acc-1/signature.png', 'none')
      )
    ).toBeNull();
    expect(downloads).toEqual([]);
  });

  it.each(foreignStoragePaths('signatures', 'acc-1'))(
    '[ACC-044] leaves the invoice unsigned for an image %s',
    async (_, path) => {
      expect(await resolveSignatureImage(invoice(path))).toBeNull();
      expect(downloads).toEqual([]);
    }
  );
});
