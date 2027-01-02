import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUser, upsert } = vi.hoisted(() => ({
  getUser: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  getCurrentAccount: async () => ({
    accountId: 'account-1',
    userId: 'user-1',
    supabase: { auth: { getUser }, from: () => ({ upsert }) },
  }),
}));

import { POST } from './route';

const register = async (token = 'ExponentPushToken[abc]') =>
  (
    await POST(
      new NextRequest('http://localhost/api/notifications/register-device', {
        method: 'POST',
        body: JSON.stringify({ token, platform: 'ios' }),
      })
    )
  ).status;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getUser.mockReset();
  upsert.mockReset().mockResolvedValue({ error: null });
});

describe('[ACC-047] POST /api/notifications/register-device', () => {
  it('registers a phone whose session is live', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    expect(await register()).toBe(200);
    expect(upsert.mock.calls[0][0]).toMatchObject({
      account_id: 'account-1',
      user_id: 'user-1',
      expo_push_token: 'ExponentPushToken[abc]',
    });
  });

  it.each([
    ['ended', { name: 'AuthApiError', status: 403 }, 401],
    ['missing', { name: 'AuthSessionMissingError', status: 400 }, 401],
    ['unknown, the auth server being down', { status: 503 }, 500],
    ['unknown, the network failing', { name: 'AuthRetryableFetchError' }, 500],
  ])('registers nothing when the session is %s', async (_, error, expected) => {
    getUser.mockResolvedValue({ data: { user: null }, error });
    expect(await register()).toBe(expected);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not ask about the session for a token it would refuse', async () => {
    expect(await register('nonsense')).toBe(400);
    expect(getUser).not.toHaveBeenCalled();
  });
});
