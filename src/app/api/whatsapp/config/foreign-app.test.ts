import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  writes: [] as { table: string; row: Record<string, unknown> }[],
  config: null as Record<string, unknown> | null,
}));

function client() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
    },
    from: (table: string) => {
      const row = table === 'profiles' ? { account_id: 'acct-1' } : db.config;
      const read = async () => ({ data: row, error: null });
      const write = (values: Record<string, unknown>) => {
        db.writes.push({ table, row: values });
        const done = { data: [{ id: 'cfg-1' }], error: null };
        return Object.assign(Promise.resolve(done), {
          eq: () =>
            Object.assign(Promise.resolve(done), { select: async () => done }),
        });
      };
      const filter = {
        eq: () => filter,
        maybeSingle: read,
        single: read,
      };
      return { select: () => filter, update: write, insert: write };
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => client(),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => client() }));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    accountId: 'acct-1',
    userId: 'user-1',
    supabase: client(),
  }),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));
vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'admin-1' }),
}));
vi.mock('@/lib/whatsapp/number-profiles', () => ({
  isPhoneNumberClaimedElsewhere: async () => false,
  upsertNumberProfile: async (_db: unknown, args: { snapshot: object }) => {
    db.writes.push({
      table: 'whatsapp_number_profiles',
      row: { ...args.snapshot },
    });
  },
}));

import { POST as save } from './route';
import { POST as upgrade } from '../migrate/route';
import { POST as adminUpgrade } from '../../admin/sandbox-tenants/route';
import { FOREIGN_APP_ERROR, UNKNOWN_APP_ERROR } from '@/lib/whatsapp/token-app';

const BODY = {
  tenant_account_ids: ['acct-1'],
  phone_number_id: '1029384756',
  waba_id: '5647382910',
  access_token: 'tok',
  pin: '123456',
};

type AppAnswer = 'ours' | 'foreign' | 'down';
let calls: string[] = [];

function stubMeta(answer: AppAnswer) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname.replace(/^\/v[\d.]+/, '');
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/app') {
        if (answer === 'ours') return Response.json({ id: '777' });
        return answer === 'foreign'
          ? Response.json(
              {
                error: {
                  message: 'Invalid appsecret_proof provided',
                  code: 100,
                },
              },
              { status: 400 }
            )
          : Response.json({ error: { message: 'Oops' } }, { status: 500 });
      }
      return Response.json({
        id: '1029384756',
        display_phone_number: '+91 98765 43210',
        verified_name: 'Sharma Realty',
        success: true,
      });
    })
  );
}

function post(handler: (request: Request) => Promise<Response>) {
  return handler(
    new Request('http://test/', { method: 'POST', body: JSON.stringify(BODY) })
  );
}

describe('[WAN-010] saving an access token from another Meta app', () => {
  beforeEach(() => {
    db.writes = [];
    db.config = { id: 'cfg-1', integration_type: 'sandbox' };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const routes = [
    ['the settings save', save],
    ['the sandbox upgrade', upgrade],
    ['the admin sandbox upgrade', adminUpgrade],
  ] as const;

  it.each(routes)(
    '%s refuses it and changes nothing',
    async (_name, handler) => {
      stubMeta('foreign');
      const res = await post(handler);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(FOREIGN_APP_ERROR);
      expect(db.writes).toEqual([]);
      expect(calls.filter((call) => call.startsWith('POST'))).toEqual([]);
    }
  );

  it.each(routes)(
    '%s saves nothing when Meta gives no answer',
    async (_name, handler) => {
      stubMeta('down');
      const res = await post(handler);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe(UNKNOWN_APP_ERROR);
      expect(db.writes).toEqual([]);
    }
  );

  it.each(routes)(
    '%s accepts a token issued by our own app',
    async (_name, handler) => {
      stubMeta('ours');
      const res = await post(handler);
      expect(res.status).toBe(200);
      expect(
        db.writes.find((write) => write.table === 'whatsapp_config')?.row
      ).toMatchObject({
        integration_type: 'official_api',
        phone_number_id: '1029384756',
        status: 'connected',
      });
    }
  );
});
