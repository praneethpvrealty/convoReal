import { beforeEach, describe, expect, it, vi } from 'vitest';

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  type: 'application/pdf',
  reads: [] as string[],
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    ...memorySupabase(state.tables),
    storage: {
      from: (bucket: string) => ({
        download: async (key: string) => {
          state.reads.push(`${bucket}/${key}`);
          return {
            data: new Blob(['deed'], { type: state.type }),
            error: null,
          };
        },
      }),
    },
  }),
}));

vi.mock('@/lib/documents/track-view', () => ({
  trackDocumentView: async () => {},
}));

import { POST as verify } from '../../verify/route';
import { GET } from './route';

const TOKEN = 'k'.repeat(48);
const request = () => state.tables.property_document_requests[0];
const property = () => request().property as Record<string, unknown>;
const open = (url = `/api/public/documents/${TOKEN}/0`) => {
  const { pathname } = new URL(url, 'http://localhost');
  const [index, token] = pathname.split('/').reverse();
  return GET(new Request(new URL(url, 'http://localhost')), {
    params: Promise.resolve({ token, index }),
  });
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  state.reads = [];
  state.type = 'application/pdf';
  state.tables = {
    accounts: [{ id: 'acc-1', status: 'active' }],
    property_document_requests: [
      {
        id: 'req-1',
        account_id: 'acc-1',
        status: 'approved',
        share_token: TOKEN,
        access_password: null,
        share_token_expires_at: new Date(Date.now() + 60_000).toISOString(),
        property: {
          account_id: 'acc-1',
          type: 'Villa',
          documents: ['property-documents/acc-1/deed.pdf'],
        },
      },
    ],
  };
});

describe('[SAF-005] opening a shared document', () => {
  it('streams the workspace’s own file while the link is good', async () => {
    const res = await open();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('deed');
    expect(res.headers.get('content-disposition')).toMatch(/^inline/);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each([
    ['hold', () => (property().moderation_hold_at = '2026-12-29'), 404],
    ['archive', () => (state.tables.accounts[0].status = 'archived'), 404],
    ['refusal', () => (request().status = 'rejected'), 404],
    [
      'expiry',
      () => (request().share_token_expires_at = '2020-01-01T00:00:00Z'),
      410,
    ],
    ['other workspace', () => (property().account_id = 'acc-2'), 404],
    ['missing file', () => (property().documents = []), 404],
  ])('stops on the next click after: %s', async (_, change, status) => {
    change();
    expect((await open()).status).toBe(status);
    expect(state.reads).toEqual([]);
  });

  describe('behind a password', () => {
    const NEW_TOKEN = 'm'.repeat(48);
    const unlock = async (password: string, token = TOKEN) => {
      const res = await verify(
        new Request('http://localhost/api/public/documents/verify', {
          method: 'POST',
          body: JSON.stringify({ token, password }),
        })
      );
      return { status: res.status, body: await res.json() };
    };

    beforeEach(() => {
      vi.stubEnv('REDIS_URL', '');
      __resetRateLimitForTests();
      request().access_password = ' 483926 ';
    });

    it('needs the address the password earned', async () => {
      const wrong = await unlock('483927');
      expect(wrong.status).toBe(401);
      expect(JSON.stringify(wrong.body)).not.toContain('/api/public/documents');

      const { status, body } = await unlock('483926');
      expect(status).toBe(200);
      const { url } = body.documents[0];
      expect(url).not.toContain('483926');

      expect((await open()).status).toBe(401);
      expect((await open(`${url}x`)).status).toBe(401);
      expect((await open(url.replace(/k=.*/, 'k=483926'))).status).toBe(401);
      expect(state.reads).toEqual([]);
      expect((await open(url)).status).toBe(200);
      expect(state.reads).toEqual(['property-documents/acc-1/deed.pdf']);
    });

    it('ends every address given out when the link is replaced', async () => {
      const { url } = (await unlock('483926')).body.documents[0];
      request().share_token = NEW_TOKEN;

      expect((await open(url)).status).toBe(404);
      expect((await open(url.replace(TOKEN, NEW_TOKEN))).status).toBe(401);
      const renewed = (await unlock('483926', NEW_TOKEN)).body.documents[0].url;
      expect((await open(renewed)).status).toBe(200);
    });

    it('stops an unlocked address when the link expires', async () => {
      const { url } = (await unlock('483926')).body.documents[0];
      request().share_token_expires_at = '2020-01-01T00:00:00Z';
      expect((await open(url)).status).toBe(410);
      expect(state.reads).toEqual([]);
    });
  });

  it('never runs an uploaded page on our own address', async () => {
    state.type = 'text/html';
    const res = await open();
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('reads no file of another workspace with the service role', async () => {
    property().documents = ['property-documents/acc-2/theirs.pdf'];
    await open();
    expect(state.reads).toEqual([]);
  });
});
