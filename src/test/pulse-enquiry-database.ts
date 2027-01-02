import {
  AUTH_SCHEMA,
  latestFunction,
  readMigration,
  scratchPostgres,
} from '@/lib/migrations/scratch-postgres';

const MIGRATION = '20261230141715_pulse_enquiry_archive.sql';
const NAME = 'pulse_enquiries';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ACCOUNT = uuid(1);
export const OTHER_ACCOUNT = uuid(2);

export const PEOPLE = {
  manager: uuid(11),
  agent: uuid(12),
  readOnly: uuid(13),
  outsider: uuid(14),
} as const;
export type Person = keyof typeof PEOPLE;

export const ENQUIRIES = {
  freshLead: uuid(101),
  oldLead: uuid(102),
  oldEnquiry: uuid(103),
  pendingLocation: uuid(104),
  approvedLocation: uuid(105),
  pendingDocument: uuid(106),
  rejectedDocument: uuid(107),
  oldRating: uuid(108),
  oldShortlist: uuid(109),
  oldWhatsappTap: uuid(110),
  oldCheckIn: uuid(111),
  answeredCheckIn: uuid(112),
  otherAccountLead: uuid(201),
} as const;
export type Enquiry = keyof typeof ENQUIRIES;

const NAMES = Object.fromEntries(
  Object.entries(ENQUIRIES).map(([name, id]) => [id, name])
) as Record<string, Enquiry>;

const SCHEMA = `
${AUTH_SCHEMA}
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active');
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  org_role org_role_enum NOT NULL,
  team_id uuid,
  is_read_only boolean NOT NULL DEFAULT false
);
CREATE TABLE contacts (
  id uuid PRIMARY KEY, account_id uuid, name text, phone text,
  assigned_agent_id uuid, assigned_team_id uuid
);
CREATE TABLE properties (
  id uuid PRIMARY KEY, account_id uuid, title text, property_code text
);
CREATE TABLE contact_property_inquiries (
  id uuid PRIMARY KEY, account_id uuid, contact_id uuid, property_id uuid,
  inquiry_source text, via_portal_link boolean,
  inquiry_date timestamptz, created_at timestamptz
);
CREATE TABLE property_location_requests (
  id uuid PRIMARY KEY, account_id uuid, contact_id uuid, property_id uuid,
  status text, scope text, requester_name text, requester_phone text,
  via_contact_id uuid, via_share_id uuid, created_at timestamptz
);
CREATE TABLE property_document_requests (
  id uuid PRIMARY KEY, account_id uuid, property_id uuid, status text,
  requester_name text, requester_phone text, created_at timestamptz
);
CREATE TABLE property_ratings (
  id uuid PRIMARY KEY, account_id uuid, contact_id uuid, property_id uuid,
  rating int, miss_reasons text[], session_key text,
  created_at timestamptz, updated_at timestamptz
);
CREATE TABLE showcase_events (
  id uuid PRIMARY KEY, account_id uuid, contact_id uuid, property_id uuid,
  event_type text, metadata jsonb, session_key text, created_at timestamptz
);
CREATE TABLE showcase_view_nudges (
  id uuid PRIMARY KEY, account_id uuid, contact_id uuid, property_id uuid,
  status text, channel text, response text, dwell_ms int,
  sent_at timestamptz, responded_at timestamptz, created_at timestamptz
);
CREATE TABLE showcase_gate_events (
  account_id uuid, surface text, session_key text, step text,
  updated_at timestamptz
);
GRANT USAGE ON SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated;
`;

const SEED = `
TRUNCATE auth.users, accounts, contacts, properties,
  contact_property_inquiries, property_location_requests,
  property_document_requests, property_ratings, showcase_events,
  showcase_view_nudges, showcase_gate_events CASCADE;
INSERT INTO auth.users VALUES
  ('${PEOPLE.manager}'), ('${PEOPLE.agent}'),
  ('${PEOPLE.readOnly}'), ('${PEOPLE.outsider}');
INSERT INTO accounts VALUES ('${ACCOUNT}'), ('${OTHER_ACCOUNT}');
INSERT INTO profiles (user_id, account_id, org_role, is_read_only) VALUES
  ('${PEOPLE.manager}', '${ACCOUNT}', 'org_manager', false),
  ('${PEOPLE.agent}', '${ACCOUNT}', 'org_agent', false),
  ('${PEOPLE.readOnly}', '${ACCOUNT}', 'org_agent', true),
  ('${PEOPLE.outsider}', '${OTHER_ACCOUNT}', 'org_manager', false);
INSERT INTO contacts VALUES
  ('${uuid(21)}', '${ACCOUNT}', 'Fixture Fresh', '+910000000001', NULL, NULL),
  ('${uuid(22)}', '${ACCOUNT}', 'Fixture Old', '+910000000002', NULL, NULL),
  ('${uuid(23)}', '${OTHER_ACCOUNT}', 'Fixture Other', '+910000000003', NULL, NULL);
INSERT INTO properties VALUES
  ('${uuid(31)}', '${ACCOUNT}', 'Fixture Plot', 'FIX-1'),
  ('${uuid(32)}', '${OTHER_ACCOUNT}', 'Fixture Villa', 'FIX-2');
INSERT INTO contact_property_inquiries VALUES
  ('${ENQUIRIES.freshLead}', '${ACCOUNT}', '${uuid(21)}', '${uuid(31)}', 'Showcase gate', false, NULL, now() - interval '1 day'),
  ('${ENQUIRIES.oldLead}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'Showcase gate', false, NULL, now() - interval '40 days'),
  ('${ENQUIRIES.oldEnquiry}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'Website', false, now() - interval '41 days', now() - interval '41 days'),
  ('${ENQUIRIES.otherAccountLead}', '${OTHER_ACCOUNT}', '${uuid(23)}', '${uuid(32)}', 'Showcase gate', false, NULL, now() - interval '50 days');
INSERT INTO property_location_requests VALUES
  ('${ENQUIRIES.pendingLocation}', '${ACCOUNT}', NULL, '${uuid(31)}', 'pending', 'location', 'Fixture Pending', '+910000000004', NULL, NULL, now() - interval '42 days'),
  ('${ENQUIRIES.approvedLocation}', '${ACCOUNT}', NULL, '${uuid(31)}', 'approved', 'location', 'Fixture Approved', '+910000000005', NULL, NULL, now() - interval '43 days');
INSERT INTO property_document_requests VALUES
  ('${ENQUIRIES.pendingDocument}', '${ACCOUNT}', '${uuid(31)}', 'pending', 'Fixture Papers', '+910000000006', now() - interval '44 days'),
  ('${ENQUIRIES.rejectedDocument}', '${ACCOUNT}', '${uuid(31)}', 'rejected', 'Fixture Declined', '+910000000007', now() - interval '45 days');
INSERT INTO property_ratings VALUES
  ('${ENQUIRIES.oldRating}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 4, '{}', 'fixture-session', now() - interval '46 days', now() - interval '46 days');
INSERT INTO showcase_events VALUES
  ('${ENQUIRIES.oldShortlist}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'shortlist', '{"action":"add"}', 'fixture-session', now() - interval '47 days'),
  ('${ENQUIRIES.oldWhatsappTap}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'whatsapp_click', '{}', 'fixture-session', now() - interval '48 days');
INSERT INTO showcase_view_nudges VALUES
  ('${ENQUIRIES.oldCheckIn}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'sent', 'whatsapp', NULL, 60000, now() - interval '49 days', NULL, now() - interval '49 days'),
  ('${ENQUIRIES.answeredCheckIn}', '${ACCOUNT}', '${uuid(22)}', '${uuid(31)}', 'sent', 'whatsapp', 'yes', 60000, now() - interval '50 days', now() - interval '2 days', now() - interval '50 days');
INSERT INTO showcase_gate_events VALUES
  ('${ACCOUNT}', 'viewing', 'fixture-session', 'submitted', now() - interval '1 day');
`;

export function pulseEnquiryDatabase() {
  const db = scratchPostgres('pulse-enquiries');
  const admin = (sql: string) => db.sql(NAME, sql);
  const as = (person: Person, sql: string) =>
    admin(`BEGIN;
      SET LOCAL ROLE authenticated;
      SET LOCAL "request.jwt.claim.sub" = '${PEOPLE[person]}';
      ${sql};
      COMMIT;`);

  return {
    start() {
      db.start();
      db.sql('postgres', `CREATE DATABASE ${NAME};`);
      admin(
        [
          SCHEMA,
          latestFunction('update_updated_at_column'),
          latestFunction('is_account_member'),
          latestFunction('is_account_writer'),
          latestFunction('member_account_ids'),
          latestFunction('pulse_enquiry_counts'),
          latestFunction('pulse_gate_funnel'),
          readMigration(MIGRATION),
          readMigration(MIGRATION),
        ].join('\n')
      );
    },
    stop: () => db.stop(),
    seed: () => void admin(SEED),
    admin,
    as,
    feed(person: Person, archived: boolean, account: string = ACCOUNT) {
      const ids = as(
        person,
        `SELECT id FROM pulse_enquiry_feed('${account}', NULL, NULL, 100, NULL, ${archived})`
      );
      return ids ? ids.split('\n').map((id) => NAMES[id]) : [];
    },
    archive(
      person: Person,
      kind: string,
      enquiry: Enquiry,
      archived = true,
      account: string = ACCOUNT
    ) {
      return (
        as(
          person,
          `SELECT set_pulse_enquiry_archived('${account}', '${kind}', '${ENQUIRIES[enquiry]}', ${archived})`
        ) === 't'
      );
    },
    archiveOld(
      person: Person,
      kind: string | null = null,
      account: string = ACCOUNT
    ) {
      return Number(
        as(
          person,
          `SELECT archive_old_pulse_enquiries('${account}', now() - interval '30 days', ${kind ? `'${kind}'` : 'NULL'})`
        )
      );
    },
  };
}
