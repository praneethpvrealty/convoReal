import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mintForwardToken,
  readForwardToken,
  resolveForwardTokens,
} from './forward-token';

const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONTACT = '9c7c5a9b-500d-4f42-9db5-846acfb385ec';
const FIRST = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('showcase forward token', () => {
  it('[PLS-022] seals the contact id and reads it back for the same account', () => {
    const token = mintForwardToken(ACCOUNT, CONTACT);

    expect(token).toMatch(/^[A-Za-z0-9_-]{59}$/);
    expect(token).not.toContain(CONTACT);
    expect(Buffer.from(token, 'base64url').toString('hex')).not.toContain(
      CONTACT.replaceAll('-', '')
    );
    expect(readForwardToken(ACCOUNT, token)).toBe(CONTACT);
  });

  it('[PLS-022] refuses another account, a tampered token and a bare contact id', () => {
    const token = mintForwardToken(ACCOUNT, CONTACT);
    const tampered = `${token[0] === 'A' ? 'B' : 'A'}${token.slice(1)}`;

    expect(readForwardToken(OTHER, token)).toBeNull();
    expect(readForwardToken(ACCOUNT, tampered)).toBeNull();
    expect(readForwardToken(ACCOUNT, CONTACT)).toBeNull();
    expect(readForwardToken(ACCOUNT, undefined)).toBeNull();
    expect(readForwardToken(ACCOUNT, ['x'])).toBeNull();
  });

  it('[PLS-022] credits the contact on a personalized link, and passes a forwarded link on unchanged', () => {
    const personal = resolveForwardTokens(ACCOUNT, { visitorRef: CONTACT });
    expect(personal.arrivedVia).toBeUndefined();
    expect(readForwardToken(ACCOUNT, personal.shareVia)).toBe(CONTACT);

    const via = mintForwardToken(ACCOUNT, FIRST);
    expect(resolveForwardTokens(ACCOUNT, { via })).toEqual({
      arrivedVia: via,
      shareVia: via,
    });
  });

  it('gives an ordinary or forged link no token', () => {
    const none = { arrivedVia: undefined, shareVia: undefined };
    expect(resolveForwardTokens(ACCOUNT, {})).toEqual(none);
    expect(
      resolveForwardTokens(ACCOUNT, { visitorRef: 'nope', via: 'forged' })
    ).toEqual(none);
  });

  it('shares a plain link rather than failing the page without a key', () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      resolveForwardTokens(ACCOUNT, { visitorRef: CONTACT }).shareVia
    ).toBeUndefined();
  });
});
