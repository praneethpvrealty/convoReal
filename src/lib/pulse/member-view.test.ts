import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMemberView, mintMemberViewToken } from './member-view';

afterEach(() => vi.useRealTimers());

describe('[INB-075] member view token', () => {
  it('refuses a bare marker, a forged token and an expired one', () => {
    vi.useFakeTimers();
    const token = mintMemberViewToken('account-1');
    expect(isMemberView('account-1', token)).toBe(true);
    expect(isMemberView('account-1', '1')).toBe(false);
    expect(isMemberView('account-1', undefined)).toBe(false);
    const later = `${Number(token.slice(0, 13)) + 1}${token.slice(13)}`;
    expect(isMemberView('account-1', later)).toBe(false);
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(isMemberView('account-1', token)).toBe(false);
  });
});
