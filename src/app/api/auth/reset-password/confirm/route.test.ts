import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  login: null as { user_id: string; state: string } | null,
  failing: null as string | null,
  holder: null as string | null,
  passwords: [] as string[],
  update: null as null | (() => Promise<{ status?: number } | null>),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (name: string, args: Record<string, string>) => {
      if (state.failing === name) return { data: null, error: { code: 'X' } };
      const login =
        state.login?.user_id === args.p_user_id ? state.login : null;
      if (name === 'password_reset_login') {
        return { data: login ? [{ ...login }] : [], error: null };
      }
      if (name === 'claim_password_reset') {
        if (state.holder || login?.state !== args.p_state) {
          return { data: null, error: null };
        }
        state.holder = 'holder-1';
        return { data: state.holder, error: null };
      }
      if (state.holder === args.p_holder) state.holder = null;
      return { data: null, error: null };
    },
    auth: {
      admin: {
        updateUserById: async (
          _id: string,
          { password }: { password: string }
        ) => {
          const error = (await state.update?.()) ?? null;
          if (error) return { error };
          state.passwords.push(password);
          state.login!.state = `after-${password}`;
          return { error: null };
        },
      },
    },
  }),
}));

import { createResetToken } from '@/lib/auth/password-reset';
import { maxDuration, POST } from './route';

const token = () => createResetToken({ userId: USER, state: 'before' });
const confirm = async (link: string, password = 'new-password') =>
  (
    await POST(
      new Request('http://localhost/api/auth/reset-password/confirm', {
        method: 'POST',
        body: JSON.stringify({ token: link, password }),
      })
    )
  ).status;

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
  state.login = { user_id: USER, state: 'before' };
  state.failing = null;
  state.holder = null;
  state.update = null;
  state.passwords = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[ACC-047] POST /api/auth/reset-password/confirm', () => {
  it('sets the password once, and ends every other link sent before', async () => {
    const link = token();
    const earlier = token();
    expect(await confirm(link)).toBe(200);
    expect(await confirm(link, 'second-try')).toBe(400);
    expect(await confirm(earlier, 'third-try')).toBe(400);
    expect(state.passwords).toEqual(['new-password']);
  });

  it('refuses a link after an hour', async () => {
    vi.useFakeTimers();
    const link = token();
    vi.advanceTimersByTime(3_600_001);
    expect(await confirm(link)).toBe(400);
  });

  it('refuses a changed, forged or meaningless link', async () => {
    const [user, expires, signature] = Buffer.from(token(), 'base64url')
      .toString()
      .split('.');
    const encode = (...parts: string[]) =>
      Buffer.from(parts.join('.')).toString('base64url');
    for (const link of [
      encode(user, `${Number(expires) + 1000}`, signature),
      encode(user.replace('1', '2'), expires, signature),
      encode(user, expires, 'x'),
      encode(user, 'never', signature),
      encode('someone', expires, signature),
      'nonsense',
    ]) {
      expect(await confirm(link)).toBe(400);
    }
    expect(state.passwords).toEqual([]);
  });

  it('refuses a deleted login, and changes nothing when the lookup fails', async () => {
    const link = token();
    for (const step of ['password_reset_login', 'claim_password_reset']) {
      state.failing = step;
      expect(await confirm(link)).toBe(500);
    }
    state.failing = null;
    state.login = null;
    expect(await confirm(link)).toBe(400);
    expect(state.passwords).toEqual([]);
  });
});

describe('[ACC-047] several confirmations at once', () => {
  it('lets one of them change the password, with the same link or another', async () => {
    let finish = () => {};
    const held = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    state.update = () => held;

    const links = [token(), token(), token()];
    const attempts = [...links, links[0], links[1]].map((link, index) =>
      confirm(link, `password-${index}`)
    );
    await vi.waitFor(() => expect(state.holder).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 5));
    finish();

    const statuses = await Promise.all(attempts);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);
    expect(state.passwords).toHaveLength(1);
    expect(state.holder).toBeNull();
  });

  it('frees the link at once when the new password is refused', async () => {
    const link = token();
    state.update = async () => ({ status: 422 });
    expect(await confirm(link)).toBe(400);
    state.update = null;
    expect(await confirm(link, 'better-password')).toBe(200);
  });

  it.each([
    ['times out', async () => ({ status: 504 })],
    ['has no status', async () => ({})],
    [
      'throws',
      async () => {
        throw new Error('socket closed');
      },
    ],
  ])('keeps the link closed when the change %s', async (_, update) => {
    const link = token();
    state.update = update;
    expect(await confirm(link)).toBe(500);
    state.update = null;
    expect(await confirm(link)).toBe(409);
    expect(state.passwords).toEqual([]);
  });

  it('still succeeds when the claim cannot be released', async () => {
    state.failing = 'release_password_reset';
    expect(await confirm(token())).toBe(200);
  });

  it('runs for less time than a claim lasts', () => {
    expect(maxDuration).toBeLessThan(120);
  });
});
