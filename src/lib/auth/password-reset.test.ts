import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'member@example.com';
const SECRET = 'server-only-secret';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const stateOf = (passwordHash: string) => sha256(`${passwordHash}:${EMAIL}`);

const login = vi.hoisted(() => ({ state: '' }));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async () => ({
      data: [{ user_id: USER, state: login.state, email: EMAIL }],
      error: null,
    }),
  }),
}));

import { createResetToken, resolveResetToken } from './password-reset';

const open = (token: string) =>
  Buffer.from(token, 'base64url').toString('utf8').split('.');
const forge = (signature: (signed: string) => string) => {
  const payload = `${USER}.${Date.now() + 60_000}`;
  return Buffer.from(
    `${payload}.${signature(`${payload}.${login.state}`)}`
  ).toString('base64url');
};

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SECRET);
  login.state = stateOf('$2a$10$synthetic-hash');
});
afterEach(() => vi.unstubAllEnvs());

describe('[ACC-047] what a reset link gives away', () => {
  it('holds the login, the expiry and a signature, and nothing of the password', () => {
    const token = createResetToken({ userId: USER, state: login.state });
    const parts = open(token);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe(USER);
    expect(Number(parts[1])).toBeGreaterThan(Date.now());
    expect(parts[2]).toMatch(/^[\da-f]{64}$/);
    expect(parts.join('.')).not.toContain(login.state);
    expect(parts.join('.')).not.toContain(EMAIL);
  });

  it('cannot be used to check a guess of the password hash without the server key', () => {
    const [user, expires, signature] = open(
      createResetToken({ userId: USER, state: login.state })
    );
    const signed = `${user}.${expires}.${login.state}`;
    for (const guess of [
      sha256(signed),
      ...['', USER, EMAIL, login.state].map((key) =>
        createHmac('sha256', key).update(signed).digest('hex')
      ),
    ]) {
      expect(guess).not.toBe(signature);
    }
    expect(createHmac('sha256', SECRET).update(signed).digest('hex')).toBe(
      signature
    );
  });
});

describe('[ACC-047] forging a reset link', () => {
  describe.each([
    ['a login with a password', '$2a$10$synthetic-hash'],
    ['a login with none, whose state follows from its email', ''],
  ])('for %s', (_, passwordHash) => {
    beforeEach(() => {
      login.state = stateOf(passwordHash);
    });

    it.each<[string, (signed: string) => string]>([
      ['no key', sha256],
      ['an empty key', (s) => createHmac('sha256', '').update(s).digest('hex')],
      [
        'the state as the key',
        (s) => createHmac('sha256', login.state).update(s).digest('hex'),
      ],
      [
        'another key',
        (s) => createHmac('sha256', 'guess').update(s).digest('hex'),
      ],
      ['no signature', () => ''],
      [
        'a cut signature',
        (s) =>
          createHmac('sha256', SECRET).update(s).digest('hex').slice(0, 63),
      ],
    ])('fails with %s, even when the state is known', async (_name, sign) => {
      expect(await resolveResetToken(forge(sign))).toBeNull();
    });

    it('needs the server key', async () => {
      const token = forge((s) =>
        createHmac('sha256', SECRET).update(s).digest('hex')
      );
      expect(await resolveResetToken(token)).toMatchObject({ userId: USER });
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'rotated');
      expect(await resolveResetToken(token)).toBeNull();
    });
  });

  it('does not work with a link in the format sent before, signed without the state', async () => {
    const payload = `${USER}.${Date.now() + 60_000}`;
    const before = Buffer.from(
      `${payload}.${createHmac('sha256', SECRET).update(payload).digest('hex')}`
    ).toString('base64url');
    expect(await resolveResetToken(before)).toBeNull();
  });

  it('makes and accepts nothing when the server has no key', async () => {
    const token = createResetToken({ userId: USER, state: login.state });
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    expect(() =>
      createResetToken({ userId: USER, state: login.state })
    ).toThrow('SUPABASE_SERVICE_ROLE_KEY');
    await expect(resolveResetToken(token)).rejects.toThrow(
      'SUPABASE_SERVICE_ROLE_KEY'
    );
  });
});
