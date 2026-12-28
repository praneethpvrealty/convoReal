import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let settings: Record<string, unknown>;
let updates: Record<string, unknown>[];
let signed: [string, number][];
let removed: string[][];

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      update: (row: Record<string, unknown>) => {
        updates.push(row);
        return query;
      },
      maybeSingle: async () => ({ data: settings, error: null }),
      single: async () => ({ data: { account_id: 'acc-1' }, error: null }),
    };
    return {
      accountId: 'acc-1',
      userId: 'user-1',
      supabase: { from: () => query },
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async (key: string, ttl: number) => {
          signed.push([key, ttl]);
          return {
            data: { signedUrl: `https://cdn.test/${key}` },
            error: null,
          };
        },
        remove: async (keys: string[]) => {
          removed.push(keys);
          return { error: null };
        },
      }),
    },
  }),
}));

import { DELETE, GET } from './route';

beforeEach(() => {
  settings = { signature_image_path: 'signatures/acc-1/signature.png' };
  updates = [];
  signed = [];
  removed = [];
});

describe('/api/invoice-settings/signature', () => {
  it('previews the stored signature through a short-lived link', async () => {
    expect(await (await GET()).json()).toEqual({
      data: { url: 'https://cdn.test/acc-1/signature.png' },
    });
    expect(signed).toEqual([['acc-1/signature.png', 300]]);
  });

  it('answers no link when there is no signature', async () => {
    settings = { signature_image_path: null };
    expect(await (await GET()).json()).toEqual({ data: { url: null } });
    expect(signed).toEqual([]);
  });

  it('clears the signature and removes its file', async () => {
    expect((await DELETE()).status).toBe(200);
    expect(updates).toEqual([
      { signature_image_path: null, signature_mode: 'none' },
    ]);
    expect(removed).toEqual([['acc-1/signature.png']]);
  });

  it.each(foreignStoragePaths('signatures', 'acc-1'))(
    '[ACC-044] neither previews nor removes a file %s',
    async (_, path) => {
      settings = { signature_image_path: path };
      expect(await (await GET()).json()).toEqual({ data: { url: null } });
      expect((await DELETE()).status).toBe(200);
      expect(updates).toEqual([
        { signature_image_path: null, signature_mode: 'none' },
      ]);
      expect(signed).toEqual([]);
      expect(removed).toEqual([]);
    }
  );
});
