import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  list,
  migrations,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const NAME = 'clear_departed_listing_creator';
const migration = readMigration(
  migrations.find((file) => file.endsWith(`_${NAME}.sql`))!
);

const code = (sql: string) =>
  sql.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ');

describe('[ACC-035] a departed member is not the creator of a listing, as written', () => {
  it('runs when a profile moves to another account', () => {
    expect(code(migration)).toContain(
      `CREATE OR REPLACE TRIGGER ${NAME} AFTER UPDATE OF account_id ON public.profiles FOR EACH ROW WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)`
    );
  });

  it('clears the creator in the account they left, and nothing else', () => {
    const body = code(latestFunction(NAME));
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
    expect(body.match(/\bUPDATE \w+ SET [^;]*;/g)).toEqual([
      'UPDATE properties SET user_id = NULL WHERE account_id = OLD.account_id AND user_id = OLD.user_id;',
    ]);
  });

  it('is not taken off the profiles table by any migration', () => {
    const removes = new RegExp(
      `(?:DROP|DISABLE) (?:TRIGGER|FUNCTION) (?:IF EXISTS )?(?:public\\.)?${NAME}\\b`,
      'i'
    );
    expect(
      migrations.filter((file) => removes.test(code(readMigration(file))))
    ).toEqual([]);
  });

  it('leaves the deleted login to the foreign key', () => {
    expect(code(readMigration('021_real_estate_inventory.sql'))).toContain(
      'user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL'
    );
  });
});

const PEOPLE = {
  owner: ['ours', 'owner', 'org_manager'],
  agent: ['ours', 'agent', 'org_agent'],
  teammate: ['ours', 'agent', 'org_agent'],
  'left before': ['theirs', 'owner', 'org_manager'],
} as const;

const LISTINGS = {
  "agent's": ['ours', 'agent'],
  "teammate's": ['ours', 'teammate'],
  'from the owner portal': ['ours', null],
  'by somebody who left': ['ours', 'left before'],
  'in another workspace': ['theirs', 'left before'],
} as const;

const EDITED = '2026-01-01';

const schema = () => `
${AUTH_SCHEMA}CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, owner_user_id uuid,
  status text NOT NULL DEFAULT 'active'
);
CREATE TABLE teams (id uuid PRIMARY KEY);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text, email text, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  account_role account_role_enum, org_role org_role_enum,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  is_read_only boolean NOT NULL DEFAULT false
);
CREATE TABLE properties (
  title text PRIMARY KEY, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz
);
INSERT INTO accounts VALUES
  (${key('ours')}, 'ours', ${key('owner')}),
  (${key('theirs')}, 'theirs', ${key('left before')});
INSERT INTO auth.users VALUES ${list(PEOPLE, (name) => key(name))};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, orgRole]) =>
    `${key(name)}, ${quote(name)}, '', ${key(account)}, '${role}', '${orgRole}'`
)};
INSERT INTO properties VALUES ${list(
  LISTINGS,
  (title, [account, creator]) =>
    `${quote(title)}, ${key(account)}, ${key(creator)}, '${EDITED}'`
)};
${['update_updated_at_column', 'is_account_member', 'is_account_writer', 'remove_account_member'].map(latestFunction).join('\n')}
CREATE TRIGGER set_properties_updated_at BEFORE UPDATE ON properties
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
`;

const REMOVED = `
  SELECT set_config('request.jwt.claim.sub', ${key('owner')}::text, true) \\g /dev/null
  SET LOCAL ROLE authenticated;
  SELECT remove_account_member(${key('agent')}) \\g /dev/null
  RESET ROLE;`;

const MOVED = `
  UPDATE profiles SET account_id = ${key('theirs')}
  WHERE user_id = ${key('agent')};`;

describe.skipIf(!canRunPostgres)(
  '[ACC-035] a departed member is not the creator of a listing, in Postgres',
  () => {
    const { start, stop, sql } = scratchPostgres('listing-creator');

    const listings = (database: string, change: string) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
           ${change}
           SELECT json_object_agg(l.title, json_build_array(
             CASE WHEN l.user_id IS NULL THEN NULL
               WHEN p.account_id IS DISTINCT FROM l.account_id THEN 'not a member'
               ELSE p.full_name END,
             l.updated_at <> '${EDITED}'
           )) FROM properties l
           LEFT JOIN profiles p ON p.user_id = l.user_id;
           ROLLBACK;`
        )
      ) as Record<string, [creator: string | null, edited: boolean]>;

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('postgres', migration);
      sql('postgres', latestFunction(NAME));
    }, 60_000);

    afterAll(stop);

    it('repairs a listing that already names somebody outside the account', () => {
      expect(listings('previous', '')['by somebody who left']).toEqual([
        'not a member',
        false,
      ]);
      expect(listings('postgres', '')).toEqual({
        "agent's": ['agent', false],
        "teammate's": ['teammate', false],
        'from the owner portal': [null, false],
        'by somebody who left': [null, false],
        'in another workspace': ['left before', false],
      });
    });

    it.each([
      ['is removed from the team', REMOVED],
      ['moves to another workspace', MOVED],
    ])(
      'clears them, and does not date the listing as edited, when an agent %s',
      (_how, leave) => {
        expect(listings('previous', leave)["agent's"]).toEqual([
          'not a member',
          false,
        ]);
        expect(listings('postgres', leave)).toEqual({
          "agent's": [null, false],
          "teammate's": ['teammate', false],
          'from the owner portal': [null, false],
          'by somebody who left': [null, false],
          'in another workspace': ['left before', false],
        });
      }
    );

    it('is cleared when an agent deletes their login', () => {
      expect(
        listings(
          'postgres',
          `DELETE FROM auth.users WHERE id = ${key('agent')};`
        )["agent's"][0]
      ).toBeNull();
    });

    it('dates a listing edited later in the same transaction', () => {
      expect(
        listings(
          'postgres',
          `${REMOVED} UPDATE properties SET title = title WHERE title = 'teammate''s';`
        )["teammate's"]
      ).toEqual(['teammate', true]);
    });

    it('keeps the listings of a member whose role or name changes', () => {
      expect(
        listings(
          'postgres',
          `UPDATE profiles
           SET account_id = account_id, account_role = 'admin',
             org_role = 'org_leader', full_name = 'agent'
           WHERE user_id = ${key('agent')};`
        )["agent's"]
      ).toEqual(['agent', false]);
    });

    it('does not stop a workspace being deleted with its members in it', () => {
      expect(
        sql(
          'postgres',
          `BEGIN;
           DELETE FROM accounts WHERE id = ${key('ours')};
           SELECT count(*) FROM properties;
           ROLLBACK;`
        )
      ).toBe('1');
    });
  }
);
