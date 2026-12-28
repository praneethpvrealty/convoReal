import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

let call: { recording_url: string | null } | null;
let signed: [string, number][];

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: call, error: null }),
    };
    return { accountId: 'acc-1', supabase: { from: () => query } };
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
      }),
    },
  }),
}));

import { GET } from './route';

const play = () =>
  GET(new Request('http://test/recording') as NextRequest, {
    params: Promise.resolve({ id: 'contact-1', callId: 'call-1' }),
  });

beforeEach(() => {
  call = { recording_url: 'call-recordings/acc-1/call-1.mp3' };
  signed = [];
});

describe('GET /api/contacts/[id]/calls/[callId]/recording', () => {
  it('redirects to a link that lasts an hour', async () => {
    const res = await play();
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'https://cdn.test/acc-1/call-1.mp3'
    );
    expect(signed).toEqual([['acc-1/call-1.mp3', 3600]]);
  });

  it('answers a call without a recording as not found', async () => {
    for (const none of [null, { recording_url: null }]) {
      call = none;
      expect((await play()).status).toBe(404);
    }
    expect(signed).toEqual([]);
  });

  it.each(foreignStoragePaths('call-recordings', 'acc-1'))(
    '[ACC-044] signs nothing for a recording %s',
    async (_, path) => {
      call = { recording_url: path };
      expect((await play()).status).toBe(404);
      expect(signed).toEqual([]);
    }
  );
});
