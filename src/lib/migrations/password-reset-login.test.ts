import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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
CREATE TABLE notification_devices (user_id uuid NOT NULL, expo_push_token text NOT NULL);
INSERT INTO auth.users (id, email, encrypted_password)
  SELECT md5('user' || n)::uuid, 'user' || n || '@example.com', 'hash' || n
    FROM generate_series(1, 200) n;
INSERT INTO auth.users VALUES
  (${key('mark')}, 'mark@example.com', 'x', false, NULL),
  (${key('mia')}, 'mia@example.com', 'x', false, NULL),
  (${key('james')}, 'james@example.com', 'x', false, NULL),
  (${key('phone only')}, NULL, NULL, false, NULL),
  (${key('no password')}, 'google@example.com', NULL, false, NULL),
  (${key('sso')}, 'sso@example.com', NULL, true, NULL),
  (${key('deleted')}, 'gone@example.com', 'x', false, now());
${readMigration('20261229171000_password_reset_login.sql')}
`;

// ICU rules fold the Kelvin sign to k; the scratch default does not.
const DB = 'icu';

describe.skipIf(!canRunPostgres)('[ACC-047] password_reset_login', () => {
  const db = scratchPostgres('password-reset-login');
  const ask = (args: string, role = 'service_role') =>
    db.sql(
      DB,
      `SET ROLE ${role}; SELECT user_id || ' ' || state FROM public.password_reset_login(${args});`
    );
  const idOf = (name: string) => db.sql(DB, `SELECT ${key(name)};`);

  beforeAll(() => {
    db.start();
    db.sql(
      'postgres',
      `CREATE DATABASE ${DB} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE 'en-US' LOCALE 'C';`
    );
    db.sql(DB, SCHEMA);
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

  it('runs where the Kelvin sign folds to k', () => {
    expect(db.sql(DB, "SELECT lower('\u212a') = 'k';")).toBe('t');
  });

  it.each([
    ['the Kelvin sign for k', 'mar\u212a@example.com'],
    ['a dotted capital I for i', 'm\u0130a@example.com'],
    ['a long s for s', 'jame\u017f@example.com'],
    ['a Cyrillic a for a', 'm\u0430rk@example.com'],
  ])('does not take %s', (_, address) => {
    expect(ask(`p_email => '${address}'`)).toBe('');
  });

  it('returns the address stored on the login', () => {
    expect(
      db.sql(
        DB,
        "SELECT email FROM public.password_reset_login(p_email => 'MARK@EXAMPLE.COM');"
      )
    ).toBe('mark@example.com');
  });

  it('gives a new state when the password or the email changes, and only then', () => {
    const args = `p_user_id => ${key('user7')}`;
    const change = (set: string) =>
      db.sql(DB, `UPDATE auth.users SET ${set} WHERE id = ${key('user7')};`);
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

describe.skipIf(!canRunPostgres)('[ACC-047] claim_password_reset', () => {
  const db = scratchPostgres('password-reset-claim');
  const user = key('user1');
  const current = `(SELECT state FROM public.password_reset_login(p_user_id => ${user}))`;
  const claim = `SELECT public.claim_password_reset(${user}, ${current})`;
  const sql = (input: string) => db.sql('postgres', input);
  const change = "UPDATE auth.users SET encrypted_password = 'new'";

  beforeAll(() => {
    db.start();
    sql(SCHEMA);
  }, 60_000);
  afterAll(() => db.stop());
  beforeEach(() => {
    sql(
      `DELETE FROM password_reset_claims; UPDATE auth.users SET encrypted_password = 'old' WHERE id = ${user};`
    );
  });

  it('gives one claim to many callers at the same moment', async () => {
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => db.session('postgres', `${claim};`))
    );
    expect(answers.filter((answer) => answer !== '')).toHaveLength(1);
  });

  it('refuses a caller that waited for another to finish its claim', async () => {
    const first = db.session(
      'postgres',
      `BEGIN; ${claim}; SELECT pg_sleep(0.6); COMMIT;`
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await db.session('postgres', `${claim};`)).toBe('');
    expect(await first).not.toBe('');
  });

  it('refuses a caller whose link was overtaken by a change still being saved', async () => {
    const state = sql(`SELECT ${current};`);
    const saving = db.session(
      'postgres',
      `BEGIN; ${change} WHERE id = ${user}; SELECT pg_sleep(0.6); COMMIT;`
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(
      await db.session(
        'postgres',
        `SELECT public.claim_password_reset(${user}, '${state}');`
      )
    ).toBe('');
    await saving;
  });

  it('opens again on release by its holder, or after two minutes', () => {
    const holder = sql(`${claim};`);
    sql(`SELECT public.release_password_reset(${user}, gen_random_uuid());`);
    expect(sql(`${claim};`)).toBe('');
    sql(`SELECT public.release_password_reset(${user}, '${holder}');`);
    expect(sql(`${claim};`)).not.toBe('');
    sql(
      "UPDATE password_reset_claims SET claimed_at = now() - INTERVAL '100 seconds';"
    );
    expect(sql(`${claim};`)).toBe('');
    sql(
      "UPDATE password_reset_claims SET claimed_at = now() - INTERVAL '130 seconds';"
    );
    expect(sql(`${claim};`)).not.toBe('');
  });

  describe('push registrations', () => {
    const phones = () =>
      sql(
        "SELECT string_agg(expo_push_token, ',' ORDER BY expo_push_token) FROM notification_devices;"
      );
    const claimedFor = (age: string) =>
      sql(
        `${claim}; UPDATE password_reset_claims SET claimed_at = now() - INTERVAL '${age}';`
      );
    beforeEach(() => {
      sql(`DELETE FROM notification_devices;
INSERT INTO notification_devices VALUES
  (${user}, 'phone'), (${user}, 'tablet'), (${key('user2')}, 'theirs');`);
    });

    it('stay while the change has not been saved', () => {
      expect(sql(`${claim};`)).not.toBe('');
      expect(phones()).toBe('phone,tablet,theirs');
    });

    it('stay when the change is refused or fails', () => {
      const holder = sql(`${claim};`);
      sql(`BEGIN; ${change} WHERE id = ${user}; ROLLBACK;`);
      sql(`SELECT public.release_password_reset(${user}, '${holder}');`);
      expect(phones()).toBe('phone,tablet,theirs');
    });

    it('go with the change itself, for that login only', () => {
      sql(`${claim};`);
      sql(`${change} WHERE id = ${key('user2')};`);
      expect(phones()).toBe('phone,tablet,theirs');
      sql(`${change} WHERE id = ${user};`);
      expect(phones()).toBe('theirs');
    });

    it('go when the change lands after its answer was lost', () => {
      claimedFor('100 seconds');
      sql(`${change} WHERE id = ${user};`);
      expect(phones()).toBe('theirs');
    });

    it('go when a retry works after a failed attempt', () => {
      sql(`${claim};`);
      expect(sql(`${claim};`)).toBe('');
      claimedFor('130 seconds');
      expect(phones()).toBe('phone,tablet,theirs');
      expect(sql(`${claim};`)).not.toBe('');
      sql(`${change} WHERE id = ${user};`);
      expect(phones()).toBe('theirs');
    });

    it('stay when the password is changed without a reset', () => {
      sql(`${change} WHERE id = ${user};`);
      claimedFor('130 seconds');
      sql(`${change} || '2' WHERE id = ${user};`);
      expect(phones()).toBe('phone,tablet,theirs');
    });

    it('stay when something else about the login changes', () => {
      sql(`${claim};`);
      sql(
        `UPDATE auth.users SET encrypted_password = encrypted_password, email = email WHERE id = ${user};`
      );
      expect(phones()).toBe('phone,tablet,theirs');
    });
  });

  it('is closed to signed-in and signed-out visitors', () => {
    for (const role of ['anon', 'authenticated']) {
      for (const statement of [
        `SELECT public.claim_password_reset(${user}, 'x')`,
        `SELECT public.release_password_reset(${user}, ${user})`,
        'SELECT * FROM password_reset_claims',
      ]) {
        expect(() => sql(`SET ROLE ${role}; ${statement};`)).toThrow(
          'permission denied'
        );
      }
    }
    expect(
      sql(
        `SET ROLE service_role; SELECT public.claim_password_reset(${user}, 'x') IS NULL;`
      )
    ).toBe('t');
  });
});
