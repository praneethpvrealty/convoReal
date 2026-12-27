import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

const state = vi.hoisted(() => ({
  role: 'owner' as 'owner' | 'admin',
  existing: null as Record<string, unknown> | null,
  savedNumber: null as Record<string, unknown> | null,
  claimed: false,
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
  profiles: [] as Record<string, unknown>[],
  steps: [] as string[],
  failOutcomeWrite: false,
  failProfileSave: false,
  failProfileSaveAfter: null as number | null,
  authCalls: 0,
}));

function savedRow(): Record<string, unknown> {
  return Object.assign({}, ...state.inserted, ...state.updated);
}

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => {
    state.authCalls += 1;
    if (state.role !== 'owner') throw new Error('forbidden');
    return {
      accountId: 'acct-1',
      userId: 'user-1',
      supabase: {
        from: (table: string) => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: state.existing, error: null }),
              eq: (column: string, value: string) => ({
                maybeSingle: async () => ({
                  data:
                    table === 'whatsapp_number_profiles' &&
                    column === 'phone_number_id' &&
                    state.savedNumber?.phone_number_id === value
                      ? state.savedNumber
                      : null,
                  error: null,
                }),
              }),
            }),
          }),
          update: (row: Record<string, unknown>) => {
            const outcome = 'last_registration_error' in row && 'status' in row;
            const failed =
              state.failOutcomeWrite && outcome && !('access_token' in row);
            if (!failed) state.updated.push(row);
            state.steps.push('save');
            return {
              eq: () => ({
                select: async () =>
                  failed
                    ? { data: null, error: { message: 'db down' } }
                    : { data: [{ id: 'cfg-1' }], error: null },
              }),
            };
          },
          insert: async (row: Record<string, unknown>) => {
            state.inserted.push(row);
            state.steps.push('save');
            return { error: null };
          },
        }),
      },
    };
  },
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

vi.mock('@/lib/whatsapp/number-profiles', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/number-profiles')>()),
  isPhoneNumberClaimedElsewhere: async () => state.claimed,
  upsertNumberProfile: async (
    _db: unknown,
    args: { snapshot: Record<string, unknown> }
  ) => {
    if (
      state.failProfileSave ||
      (state.failProfileSaveAfter !== null &&
        state.profiles.length >= state.failProfileSaveAfter)
    ) {
      throw new Error('profile save failed');
    }
    state.steps.push('profile');
    state.profiles.push(args.snapshot);
  },
}));

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const PHONE = '1029384756';
const WABA = '5647382910';
const BODY = {
  code: 'signup-code',
  phone_number_id: PHONE,
  waba_id: WABA,
  business_id: '777',
  waba_ids: ['888'],
};

function post(body: unknown) {
  return POST(
    new Request('http://test/api/whatsapp/embedded-signup/complete', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

describe('[WAN-008] POST /api/whatsapp/embedded-signup/complete', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let meta: {
    exchange: () => Response;
    register: () => Response;
    subscribe: () => Response;
  };
  let calls: string[];
  let registerPins: string[];

  beforeEach(() => {
    __resetRateLimitForTests();
    vi.stubEnv('WHATSAPP_ESU_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', '123456');
    vi.stubEnv('META_APP_SECRET', 'app-secret');
    Object.assign(state, {
      role: 'owner',
      existing: null,
      savedNumber: null,
      claimed: false,
      inserted: [],
      updated: [],
      profiles: [],
      steps: [],
      failOutcomeWrite: false,
      failProfileSave: false,
      failProfileSaveAfter: null,
      authCalls: 0,
    });
    calls = [];
    registerPins = [];
    meta = {
      exchange: () => Response.json({ access_token: 'biz-token' }),
      register: () => Response.json({ success: true }),
      subscribe: () => Response.json({ success: true }),
    };
    fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/oauth/access_token')) {
        calls.push('exchange');
        return meta.exchange();
      }
      if (url.pathname.endsWith(`/${WABA}/subscribed_apps`)) {
        calls.push('subscribe');
        return meta.subscribe();
      }
      if (url.pathname.endsWith(`/${PHONE}/register`)) {
        calls.push('register');
        state.steps.push('register');
        registerPins.push(JSON.parse(String(init?.body)).pin);
        return meta.register();
      }
      if (url.pathname.endsWith(`/${PHONE}`)) {
        calls.push('verify');
        return Response.json({
          id: PHONE,
          display_phone_number: '+91 98765 43210',
          verified_name: 'Acme Realty',
        });
      }
      throw new Error(`unexpected Meta call: ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('answers 404 while the flag is off, before resolving the caller', async () => {
    vi.stubEnv('WHATSAPP_ESU_ENABLED', '');
    const res = await post(BODY);
    expect(res.status).toBe(404);
    expect(state.authCalls).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses anyone below owner', async () => {
    state.role = 'admin';
    const res = await post(BODY);
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.inserted).toEqual([]);
  });

  it.each([
    [{ ...BODY, code: '' }],
    [{ ...BODY, phone_number_id: '123/../456' }],
    [{ ...BODY, waba_id: 'waba-1' }],
    [{ ...BODY, business_id: 'biz?x=1' }],
    [{ ...BODY, waba_ids: ['888', '9/9'] }],
    [{ ...BODY, waba_ids: 'not-a-list' }],
  ])('answers 400 for a malformed body without calling Meta', async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.inserted).toEqual([]);
  });

  it('answers 409 for a number another account holds, without spending the code', async () => {
    state.claimed = true;
    const res = await post(BODY);
    expect(res.status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves nothing when Meta refuses the code', async () => {
    meta.exchange = () =>
      Response.json({ error: { message: 'Code expired' } }, { status: 400 });
    const res = await post(BODY);
    expect(res.status).toBe(400);
    expect(calls).toEqual(['exchange']);
    expect(state.inserted).toEqual([]);
    expect(state.profiles).toEqual([]);
  });

  it('connects a new number: exchange, verify, save, subscribe, register, then record the outcome', async () => {
    const res = await post(BODY);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      success: true,
      saved: true,
      registered: true,
    });
    expect(calls).toEqual([
      'exchange',
      'verify',
      'verify',
      'subscribe',
      'register',
    ]);

    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({
      status: 'disconnected',
      registered_at: null,
    });
    expect(state.steps).toEqual([
      'profile',
      'save',
      'register',
      'save',
      'profile',
    ]);
    const row = savedRow();
    expect(row).toMatchObject({
      account_id: 'acct-1',
      user_id: 'user-1',
      integration_type: 'official_api',
      onboarded_via: 'embedded_signup',
      phone_number_id: PHONE,
      waba_id: WABA,
      business_id: '777',
      additional_waba_ids: ['888'],
      display_phone_number: '+91 98765 43210',
      status: 'connected',
      last_registration_error: null,
      token_expires_at: null,
    });
    expect(row.registered_at).toBeTruthy();
    expect(row.subscribed_apps_at).toBeTruthy();
    expect(row.access_token).not.toBe('biz-token');
    expect(decrypt(row.access_token as string)).toBe('biz-token');
    expect(registerPins[0]).toMatch(/^\d{6}$/);
    expect(decrypt(row.two_step_pin as string)).toBe(
      `${PHONE}:${registerPins[0]}`
    );

    expect(state.profiles[0]).toMatchObject({
      phone_number_id: PHONE,
      verified_name: 'Acme Realty',
      access_token: row.access_token,
    });

    const sent = JSON.stringify(json);
    expect(sent).not.toContain('biz-token');
    expect(sent).not.toContain(registerPins[0]);
    expect(sent).not.toContain('signup-code');
  });

  it('registers the same number again with the PIN it set before, and keeps its catalog', async () => {
    const stored = encrypt(`${PHONE}:482913`);
    state.existing = {
      id: 'cfg-1',
      phone_number_id: PHONE,
      display_phone_number: '+91 98765 43210',
      integration_type: 'official_api',
      two_step_pin: stored,
      catalog_id: 'cat-1',
      auto_sync_catalog: true,
    };
    const res = await post(BODY);
    expect((await res.json()).success).toBe(true);
    expect(registerPins).toEqual(['482913']);
    expect(state.inserted).toEqual([]);
    expect(state.updated[0]).not.toHaveProperty('status');
    expect(savedRow()).toMatchObject({
      two_step_pin: stored,
      catalog_id: 'cat-1',
      auto_sync_catalog: true,
      status: 'connected',
    });
    expect(savedRow()).not.toHaveProperty('number_changed_at');
  });

  it('never reuses a PIN stored for a different number', async () => {
    state.existing = {
      id: 'cfg-1',
      phone_number_id: '5550001111',
      display_phone_number: '+91 90000 00000',
      integration_type: 'official_api',
      two_step_pin: encrypt('5550001111:482913'),
      catalog_id: 'cat-1',
      auto_sync_catalog: true,
    };
    await post(BODY);
    expect(registerPins[0]).not.toBe('482913');
    expect(savedRow()).toMatchObject({
      phone_number_id: PHONE,
      catalog_id: null,
      auto_sync_catalog: false,
      flows_key_registered_at: null,
      previous_display_phone_number: '+91 90000 00000',
    });
    expect(savedRow().number_changed_at).toBeTruthy();
  });

  it('connects an earlier number again with the PIN kept on its saved number', async () => {
    const stored = encrypt(`${PHONE}:482913`);
    state.existing = {
      id: 'cfg-1',
      phone_number_id: '5550001111',
      display_phone_number: '+91 90000 00000',
      integration_type: 'official_api',
      two_step_pin: encrypt('5550001111:771204'),
      catalog_id: null,
      auto_sync_catalog: false,
    };
    state.savedNumber = { phone_number_id: PHONE, two_step_pin: stored };
    const res = await post(BODY);
    expect((await res.json()).success).toBe(true);
    expect(registerPins).toEqual(['482913']);
    expect(savedRow()).toMatchObject({
      phone_number_id: PHONE,
      two_step_pin: stored,
    });
    expect(state.profiles[0]).toMatchObject({ two_step_pin: stored });
  });

  it('saves the outgoing number with its PIN before another number replaces it', async () => {
    const outgoingPin = encrypt('5550001111:771204');
    state.existing = {
      id: 'cfg-1',
      phone_number_id: '5550001111',
      display_phone_number: '+91 90000 00000',
      integration_type: 'official_api',
      access_token: encrypt('old-token'),
      onboarded_via: 'embedded_signup',
      two_step_pin: outgoingPin,
    };
    await post(BODY);
    expect(state.steps.slice(0, 3)).toEqual(['profile', 'profile', 'save']);
    expect(state.profiles[0]).toMatchObject({
      phone_number_id: '5550001111',
      onboarded_via: 'embedded_signup',
      two_step_pin: outgoingPin,
    });
    expect(state.profiles[1]).toMatchObject({ phone_number_id: PHONE });
  });

  it('replaces nothing when the outgoing number cannot be saved first', async () => {
    state.existing = {
      id: 'cfg-1',
      phone_number_id: '5550001111',
      display_phone_number: '+91 90000 00000',
      integration_type: 'official_api',
      access_token: encrypt('old-token'),
      two_step_pin: encrypt('5550001111:771204'),
    };
    state.failProfileSave = true;
    const res = await post(BODY);
    expect(res.status).toBe(500);
    expect(state.updated).toEqual([]);
    expect(calls).not.toContain('register');
  });

  it('does not ask Meta to register when the saved copy of the number cannot be written', async () => {
    state.failProfileSave = true;
    const res = await post(BODY);
    expect(res.status).toBe(500);
    expect(state.inserted).toEqual([]);
    expect(calls).not.toContain('register');
  });

  it('still connects when only the outcome cannot be recorded on the saved number, whose PIN is already kept', async () => {
    state.failProfileSaveAfter = 1;
    const res = await post(BODY);
    expect((await res.json()).success).toBe(true);
    expect(state.profiles).toHaveLength(1);
    expect(decrypt(state.profiles[0].two_step_pin as string)).toBe(
      `${PHONE}:${registerPins[0]}`
    );
  });

  it('keeps a newly generated PIN on the saved number as well', async () => {
    await post(BODY);
    const saved = state.profiles[0].two_step_pin as string;
    expect(decrypt(saved)).toBe(`${PHONE}:${registerPins[0]}`);
    expect(saved).toBe(state.inserted[0].two_step_pin);
  });

  it('ignores a saved PIN that belongs to a different number', async () => {
    state.savedNumber = {
      phone_number_id: PHONE,
      two_step_pin: encrypt('5550001111:482913'),
    };
    await post(BODY);
    expect(registerPins[0]).not.toBe('482913');
  });

  it('saves the number as not live when Meta refuses to register it', async () => {
    meta.register = () =>
      Response.json(
        { error: { message: 'Number is registered to another app' } },
        { status: 400 }
      );
    const res = await post(BODY);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: false,
      saved: true,
      registered: false,
      registration_error: 'Number is registered to another app',
    });
    expect(savedRow()).toMatchObject({
      status: 'disconnected',
      connected_at: null,
      registered_at: null,
      last_registration_error: 'Number is registered to another app',
    });
  });

  it('has the PIN saved before Meta is asked to register, so a failed write afterwards cannot lose it', async () => {
    state.failOutcomeWrite = true;
    const res = await post(BODY);
    expect(res.status).toBe(500);
    expect(state.steps.slice(0, 3)).toEqual(['profile', 'save', 'register']);
    const kept = state.inserted[0].two_step_pin as string;
    expect(decrypt(kept)).toBe(`${PHONE}:${registerPins[0]}`);

    state.failOutcomeWrite = false;
    state.existing = { id: 'cfg-1', ...state.inserted[0] };
    registerPins = [];
    __resetRateLimitForTests();
    const retry = await post(BODY);
    expect((await retry.json()).success).toBe(true);
    expect(registerPins).toEqual([decrypt(kept).split(':')[1]]);
  });

  it('reports a number that registered but could not be subscribed to incoming messages', async () => {
    meta.subscribe = () =>
      Response.json(
        { error: { message: 'Missing permission' } },
        { status: 403 }
      );
    const res = await post(BODY);
    const json = await res.json();
    expect(json.registered).toBe(false);
    expect(json.registration_error).toContain('Missing permission');
    expect(savedRow()).toMatchObject({
      status: 'disconnected',
      subscribed_apps_at: null,
    });
    expect(savedRow().registered_at).toBeTruthy();
  });
});
