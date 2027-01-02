import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      state.cookies[name] ? { value: state.cookies[name] } : undefined,
  }),
}));

import { isGrantOpenedByMember } from './grant-member';
import {
  grantMemberCookie,
  mintGrantMemberSession,
  mintMemberViewToken,
} from './member-view';

const grant = { id: 'grant-1', account_id: 'account-1' };

beforeEach(() => {
  state.cookies = {};
});
afterEach(() => vi.useRealTimers());

describe('[INB-075] who opened a share grant', () => {
  it('counts an open with no marker, a bare one or another workspace token', async () => {
    expect(await isGrantOpenedByMember(grant, undefined)).toBe(false);
    expect(await isGrantOpenedByMember(grant, '1')).toBe(false);
    expect(
      await isGrantOpenedByMember(grant, mintMemberViewToken('account-2'))
    ).toBe(false);
  });

  it('knows a member by the token, then by the session for twelve hours', async () => {
    vi.useFakeTimers();
    expect(
      await isGrantOpenedByMember(grant, mintMemberViewToken('account-1'))
    ).toBe(true);
    state.cookies[grantMemberCookie('grant-1')] =
      mintGrantMemberSession('grant-1');
    vi.advanceTimersByTime(11 * 60 * 60 * 1000);
    expect(await isGrantOpenedByMember(grant, undefined)).toBe(true);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(await isGrantOpenedByMember(grant, undefined)).toBe(false);
  });

  it('refuses a forged session and one made for another grant', async () => {
    const name = grantMemberCookie('grant-1');
    for (const value of [
      '1',
      mintGrantMemberSession('grant-2'),
      mintMemberViewToken('account-1'),
    ]) {
      state.cookies[name] = value;
      expect(await isGrantOpenedByMember(grant, undefined)).toBe(false);
    }
  });
});
