import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CONFIG = {
  account_id: 'acct-1',
  phone_number_id: '1029384756',
  waba_id: '5647382910',
  access_token: 'tok',
  status: 'connected',
  registered_at: '2026-12-01T00:00:00Z',
  connected_at: '2026-12-01T00:00:00Z',
  last_registration_error: null,
};

vi.mock('@/lib/auth/account', () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  getCurrentAccount: async () => ({
    accountId: 'acct-1',
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: CONFIG }) }),
        }),
      }),
    },
  }),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => value,
}));

import { GET } from './route';
import { FOREIGN_APP_ERROR, UNKNOWN_APP_ERROR } from '@/lib/whatsapp/token-app';

function stubMeta(app: () => Response, subscribed: string[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = new URL(input).pathname;
      if (path.endsWith('/app')) return app();
      if (path.endsWith('/subscribed_apps')) {
        return Response.json({
          data: subscribed.map((id) => ({
            whatsapp_business_api_data: { id, name: `App ${id}` },
          })),
        });
      }
      return Response.json({
        id: CONFIG.phone_number_id,
        display_phone_number: '+91 98765 43210',
        verified_name: 'Sharma Realty',
        platform_type: 'CLOUD_API',
        name_status: 'APPROVED',
      });
    })
  );
}

const ours = () => Response.json({ id: '777' });
const foreign = () =>
  Response.json(
    { error: { message: 'Invalid appsecret_proof provided', code: 100 } },
    { status: 400 }
  );
const down = () =>
  Response.json({ error: { message: 'Oops' } }, { status: 500 });

describe('[WAN-010] GET /api/whatsapp/config/verify-registration', () => {
  beforeEach(() => vi.stubEnv('META_APP_SECRET', 'our-secret'));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('says live when our own app is subscribed, among others or alone', async () => {
    stubMeta(ours, ['999', '777']);
    const body = await (await GET()).json();
    expect(body.errors).toEqual([]);
    expect(body.live).toBe(true);
    expect(body.checks).toMatchObject({
      token_from_convoreal_app: true,
      waba_subscribed_to_app: true,
    });
  });

  it('is not live when only another app is subscribed', async () => {
    stubMeta(ours, ['999']);
    const body = await (await GET()).json();
    expect(body.live).toBe(false);
    expect(body.checks.waba_subscribed_to_app).toBe(false);
    expect(body.errors.join(' ')).toContain('replies will not arrive');
  });

  it("is not live when the token comes from the customer's own app", async () => {
    stubMeta(foreign, ['999']);
    const body = await (await GET()).json();
    expect(body.live).toBe(false);
    expect(body.checks.token_from_convoreal_app).toBe(false);
    expect(body.errors).toContain(FOREIGN_APP_ERROR);
  });

  it('is not live, and accuses nobody, when Meta gives no answer', async () => {
    stubMeta(down, ['777']);
    const body = await (await GET()).json();
    expect(body.live).toBe(false);
    expect(body.checks.token_from_convoreal_app).toBeNull();
    expect(body.errors).toEqual([UNKNOWN_APP_ERROR]);
  });
});
