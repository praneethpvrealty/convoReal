import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  encrypted_password text,
  is_sso_user boolean NOT NULL DEFAULT false,
  deleted_at timestamptz
);
INSERT INTO auth.users (id, email, encrypted_password)
  SELECT md5('user' || n)::uuid, 'user' || n || '@example.com', 'hash' || n
    FROM generate_series(1, 200) n;
INSERT INTO auth.users VALUES
  (${key('phone only')}, NULL, NULL, false, NULL),
  (${key('no password')}, 'google@example.com', NULL, false, NULL),
  (${key('sso')}, 'sso@example.com', NULL, true, NULL),
  (${key('deleted')}, 'gone@example.com', 'x', false, now());
${readMigration('20261229171000_password_reset_login.sql')}
`;

describe.skipIf(!canRunPostgres)('[ACC-047] password_reset_login', () => {
  const db = scratchPostgres('password-reset-login');
  const ask = (args: string, role = 'service_role') =>
    db.sql(
      'postgres',
      `SET ROLE ${role}; SELECT user_id || ' ' || state FROM public.password_reset_login(${args});`
    );
  const idOf = (name: string) => db.sql('postgres', `SELECT ${key(name)};`);

  beforeAll(() => {
    db.start();
    db.sql('postgres', SCHEMA);
  }, 60_000);
  afterAll(() => db.stop());

  it('finds a login however many there are, and in any letter case', () => {
    expect(ask("p_email => ' User200@Example.com '")).toContain(
      idOf('user200')
    );
    expect(ask("p_email => 'google@example.com'")).toContain(
      idOf('no password')
    );
  });

  it.each([
    "p_email => 'nobody@example.com'",
    "p_email => ''",
    "p_email => 'sso@example.com'",
    "p_email => 'gone@example.com'",
    '',
  ])('finds nobody for: %s', (args) => {
    expect(ask(args)).toBe('');
  });

  it('gives a new state when the password or the email changes, and only then', () => {
    const args = `p_user_id => ${key('user7')}`;
    const change = (set: string) =>
      db.sql(
        'postgres',
        `UPDATE auth.users SET ${set} WHERE id = ${key('user7')};`
      );
    const first = ask(args);
    expect(ask("p_email => 'user7@example.com'")).toBe(first);
    expect(first).not.toContain('hash7');
    change("encrypted_password = 'other'");
    const second = ask(args);
    expect(second).not.toBe(first);
    change("email = 'moved@example.com'");
    expect(ask(args)).not.toBe(second);
  });

  it.each(['anon', 'authenticated'])('is closed to %s', (role) => {
    expect(() => ask("p_email => 'user1@example.com'", role)).toThrow(
      'permission denied for function'
    );
  });
});
