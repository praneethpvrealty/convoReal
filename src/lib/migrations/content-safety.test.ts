import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const TABLES = 'content_safety';
const GUARDS = '20261229150100_content_safety_guards.sql';
const db = scratchPostgres(TABLES);

const text = (...columns: string[]) =>
  columns.map((column) => `${column} text`).join(', ');

const SCHEMA = `
${AUTH_SCHEMA}
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
CREATE FUNCTION update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE contacts (id uuid PRIMARY KEY, account_id uuid);
CREATE TABLE properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_published boolean DEFAULT false,
  price numeric, nearby_highlights jsonb, ${text('title', 'description', 'project', 'location')}
);
CREATE TABLE projects (
  is_published boolean, highlights text[], ${text('name', 'description')}
);
CREATE TABLE showcase_settings (
  public_areas_served text[], public_property_expertise text[],
  public_business_description text
);
CREATE TABLE agency_services (is_active boolean, ${text('title', 'description', 'content')});
CREATE TABLE agency_articles (is_active boolean, ${text('title', 'excerpt', 'content')});
CREATE TABLE property_bids (${text('message', 'counter_message')});
CREATE TABLE requirement_account_shares (brief jsonb);
CREATE TABLE requirement_account_share_responses (note text);
CREATE TABLE property_share_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), property_id uuid, revoked_at timestamptz
);
INSERT INTO accounts VALUES (${key('ours')}, 'ours'), (${key('theirs')}, 'theirs');
INSERT INTO contacts VALUES (${key('owner')}, ${key('ours')});
${readMigration('20261229150000_content_safety.sql')}
${readMigration(GUARDS)}
GRANT SELECT, INSERT, UPDATE ON properties TO authenticated;
INSERT INTO properties (id, title) VALUES (${key('listing')}, 'Corner plot');
`;

const attempt = (sql: string): string => {
  try {
    db.sql('postgres', `BEGIN;\n${sql}\nROLLBACK;`);
    return 'saved';
  } catch (err) {
    const { stderr } = err as { stderr?: Buffer | string };
    return String(stderr ?? err);
  }
};

const REFUSED = 'words that are not allowed on ConvoReal';

describe.skipIf(!canRunPostgres)(
  'content safety migrations, in Postgres',
  () => {
    beforeAll(() => {
      db.start();
      db.sql('postgres', SCHEMA);
    }, 60_000);
    afterAll(() => db.stop());

    it('[SAF-001] flags abusive and sexual wording and leaves property wording alone', () => {
      const refused = [
        'you fucking liar',
        'Escort service available',
        'call girls near MG Road',
        'I will kill you',
        'bhen chod',
        'चूतिया',
      ];
      const allowed = [
        '',
        'Sussex Residency, Scunthorpe',
        'Dickenson Road, Bangalore',
        'Essex Heights with cockpit-style balcony',
        'Security escort to the car park',
        'Rapeseed farm, 4 acres',
        'Ranchi, Randheer Nagar',
        'Chutney kitchen and pantry',
        'Adults only gym; massage room in the clubhouse',
        'Kill two birds with one stone: home and office',
        'Nudge the price and it is yours',
      ];
      const flags = db
        .sql(
          'postgres',
          `SELECT has_objectionable_text(t) FROM unnest(ARRAY[${[...refused, ...allowed].map(quote).join(',')}]) WITH ORDINALITY u(t, n) ORDER BY n;`
        )
        .split('\n');
      expect(flags).toEqual([
        ...refused.map(() => 't'),
        ...allowed.map(() => 'f'),
      ]);
      expect(db.sql('postgres', 'SELECT has_objectionable_text(NULL);')).toBe(
        'f'
      );
    });

    it('[SAF-001] refuses the text on every surface other people can read', () => {
      const bad = `'call girls'`;
      const writes = [
        `INSERT INTO properties (is_published, title) VALUES (true, ${bad});`,
        `INSERT INTO properties (is_published, nearby_highlights) VALUES (true, '["call girls"]');`,
        `INSERT INTO projects (is_published, highlights) VALUES (true, ARRAY[${bad}]);`,
        `INSERT INTO showcase_settings (public_business_description) VALUES (${bad});`,
        `INSERT INTO showcase_settings (public_areas_served) VALUES (ARRAY[${bad}]);`,
        `INSERT INTO agency_services (is_active, content) VALUES (true, ${bad});`,
        `INSERT INTO agency_articles (is_active, excerpt) VALUES (true, ${bad});`,
        `INSERT INTO property_bids (message) VALUES (${bad});`,
        `INSERT INTO property_bids (counter_message) VALUES (${bad});`,
        `INSERT INTO requirement_account_shares VALUES ('{"requirements": "call girls"}');`,
        `INSERT INTO requirement_account_share_responses VALUES (${bad});`,
      ];
      for (const write of writes) {
        expect(attempt(write), write).toContain(REFUSED);
        expect(attempt(write.replaceAll('call girls', 'garden')), write).toBe(
          'saved'
        );
      }
    });

    it('[SAF-001] checks a draft when it is published, not while it is private', () => {
      const draft = `INSERT INTO properties (id, title) VALUES (${key('draft')}, 'call girls');`;
      expect(attempt(draft)).toBe('saved');
      expect(
        attempt(
          `${draft} UPDATE properties SET is_published = true WHERE id = ${key('draft')};`
        )
      ).toContain(REFUSED);
    });

    it('[SAF-001] lets other fields of an already published listing be edited', () => {
      const old = `ALTER TABLE properties DISABLE TRIGGER properties_text_filter;
        INSERT INTO properties (id, is_published, title) VALUES (${key('old')}, true, 'call girls');
        ALTER TABLE properties ENABLE TRIGGER properties_text_filter;`;
      expect(
        attempt(
          `${old} UPDATE properties SET price = 5, title = title, description = 'Two rooms' WHERE id = ${key('old')};`
        )
      ).toBe('saved');
      expect(
        attempt(
          `${old} UPDATE properties SET description = 'call girls' WHERE id = ${key('old')};`
        )
      ).toContain(REFUSED);
    });

    const hold = `UPDATE properties SET moderation_hold_at = now(), is_published = false WHERE id = ${key('listing')};`;

    it('[SAF-005] keeps a held listing from being published or shared again', () => {
      expect(
        attempt(
          `${hold} UPDATE properties SET is_published = true WHERE id = ${key('listing')};`
        )
      ).toContain('ConvoReal has hidden this listing');
      expect(
        attempt(
          `${hold} INSERT INTO property_share_grants (property_id) VALUES (${key('listing')});`
        )
      ).toContain('ConvoReal has hidden this listing');
      const grant = `INSERT INTO property_share_grants (property_id, revoked_at) VALUES (${key('listing')}, now());`;
      expect(attempt(`${hold} ${grant}`)).toBe('saved');
      expect(
        attempt(
          `${hold} ${grant} UPDATE property_share_grants SET revoked_at = NULL;`
        )
      ).toContain('ConvoReal has hidden this listing');
      expect(
        attempt(
          `${hold} UPDATE properties SET moderation_hold_at = NULL WHERE id = ${key('listing')};
           UPDATE properties SET is_published = true WHERE id = ${key('listing')};`
        )
      ).toBe('saved');
    });

    it('[SAF-005] keeps the files of a hidden listing in a private bucket', () => {
      expect(
        db.sql(
          'postgres',
          "SELECT public FROM storage.buckets WHERE id = 'moderation-held';"
        )
      ).toBe('f');
    });

    it('[SAF-005] lets no signed-in person set or lift a hold', () => {
      const refusal = 'Only ConvoReal can change a moderation hold';
      expect(
        attempt(
          `SET ROLE authenticated; UPDATE properties SET moderation_held_files = '{x}';`
        )
      ).toContain(refusal);
      expect(
        attempt(
          `SET ROLE authenticated; INSERT INTO properties (moderation_held_files) VALUES ('{x}');`
        )
      ).toContain(refusal);
      expect(attempt(`SET ROLE authenticated; ${hold}`)).toContain(refusal);
      expect(
        attempt(
          `${hold} SET ROLE authenticated; UPDATE properties SET moderation_hold_at = NULL;`
        )
      ).toContain(refusal);
      expect(
        attempt(
          `SET ROLE authenticated; INSERT INTO properties (moderation_hold_at) VALUES (now());`
        )
      ).toContain(refusal);
      expect(
        attempt(
          `${hold} SET ROLE authenticated; UPDATE properties SET price = 9;`
        )
      ).toBe('saved');
    });

    it('[SAF-002] keeps reports and blocks out of reach of signed-in people', () => {
      for (const table of ['content_reports', 'account_blocks']) {
        for (const role of ['anon', 'authenticated']) {
          expect(
            attempt(`SET ROLE ${role}; SELECT * FROM ${table};`)
          ).toContain('permission denied');
        }
      }
    });

    it('[SAF-004] stores one block per workspace pair, with or without an owner', () => {
      const block = (owner: string) =>
        `INSERT INTO account_blocks (account_id, blocked_account_id, owner_contact_id) VALUES (${key('ours')}, ${key('theirs')}, ${owner});`;
      expect(attempt(block('NULL') + block(key('owner')))).toBe('saved');
      expect(attempt(block('NULL') + block('NULL'))).toContain('duplicate key');
      expect(attempt(block(key('owner')) + block(key('owner')))).toContain(
        'duplicate key'
      );
    });

    it('defines each guard once', () => {
      expect(readMigration(GUARDS)).toContain(
        latestFunction('reject_objectionable_text')
      );
    });
  }
);
