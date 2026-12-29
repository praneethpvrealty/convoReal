import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  login: null as { user_id: string; state: string } | null,
  lookupError: null as { message: string } | null,
  passwords: [] as string[],
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (_name: string, args: { p_user_id: string }) => ({
      data: state.login?.user_id === args.p_user_id ? [{ ...state.login }] : [],
      error: state.lookupError,
    }),
    auth: {
      admin: {
        updateUserById: async (
          _id: string,
          { password }: { password: string }
        ) => {
          state.passwords.push(password);
          state.login!.state = `after-${password}`;
          return { error: null };
        },
      },
    },
  }),
}));

import { createResetToken } from '@/lib/auth/password-reset';
import { POST } from './route';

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
  state.lookupError = null;
  state.passwords = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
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
    state.lookupError = { message: 'db down' };
    expect(await confirm(link)).toBe(500);
    state.lookupError = null;
    state.login = null;
    expect(await confirm(link)).toBe(400);
    expect(state.passwords).toEqual([]);
  });
});
