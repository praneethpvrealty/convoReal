import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  canRunPostgres,
  functionIn,
  key,
  latestFunction,
  list,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION = '20261228114212_contact_delete_clears_deal_papers.sql';
const PREVIOUS = {
  enforce_deal_document_lifecycle:
    '20261228105000_deal_guards_allow_workspace_delete.sql',
  enforce_invoice_immutability:
    '20261227100200_login_delete_keeps_workspace_rows.sql',
} as const;
type Guard = keyof typeof PREVIOUS;
const guards = Object.keys(PREVIOUS) as Guard[];

const words = (sql: string) => sql.replace(/--[^\n]*/g, '').split(/\s+/);
const LOSES_A_DELETED_CONTACT = words(
  `IF OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL
     AND to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id'
     AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = OLD.contact_id) THEN
    RETURN NEW;
  END IF; `
).join(' ');

describe('[CTM-029] the guards on deal papers, as written', () => {
  it.each(guards)(
    'lets %s lose a deleted contact, and changes nothing else in it',
    (name) => {
      const body = words(functionIn(MIGRATION, name)!).join(' ');
      expect(body.split(LOSES_A_DELETED_CONTACT)).toHaveLength(2);
      expect(body.replace(LOSES_A_DELETED_CONTACT, '')).toBe(
        words(functionIn(PREVIOUS[name], name)!).join(' ')
      );
    }
  );

  it.each(guards)('keeps the exception in the latest %s', (name) => {
    const body = words(latestFunction(name)).join(' ');
    expect(body).toContain(LOSES_A_DELETED_CONTACT);
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
  });

  it('can be applied by the Supabase connector, which holds some statements', () => {
    expect(readMigration(MIGRATION)).not.toMatch(/\bdrop\b/i);
  });
});

const DOCUMENTS = {
  'draft document': ['draft', null],
  'approved document': ['approved', null],
  'executed document': ['executed', null],
  'superseded document': ['approved', 'approved document'],
} as const;
const INVOICES = ['draft', 'issued', 'sent', 'paid', 'cancelled'] as const;

const SUPERSEDED = 'A superseded document cannot change';
const frozen = (status: string) =>
  `Invoice INV-${status} is ${status} and its contents can no longer change. Cancel it and raise a new one.`;

const schema = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE accounts (id uuid PRIMARY KEY);
CREATE TABLE profiles (id uuid PRIMARY KEY);
CREATE TABLE deals (id uuid PRIMARY KEY);
CREATE TABLE contacts (id uuid PRIMARY KEY, name text);
CREATE TABLE properties (id uuid PRIMARY KEY);
CREATE TABLE contact_parties (id uuid PRIMARY KEY);
CREATE TABLE deal_documents (
  id uuid PRIMARY KEY, name text, account_id uuid, deal_id uuid, status text,
  contact_id uuid REFERENCES contacts ON DELETE SET NULL,
  superseded_by uuid, uploaded_by uuid
);
CREATE TABLE invoices (
  id uuid PRIMARY KEY, status text, invoice_number text,
  contact_id uuid REFERENCES contacts ON DELETE SET NULL,
  account_id uuid, deal_id uuid, property_id uuid, party_id uuid,
  financial_year text, sequence_number int, invoice_date date, side text,
  share_percent numeric, issuer jsonb, bill_to jsonb, line_items jsonb,
  place_of_supply text, place_of_supply_code text, gst_mode text,
  gst_rate numeric, taxable_total numeric, cgst numeric, sgst numeric,
  igst numeric, grand_total numeric, amount_in_words text, currency text,
  notes text, created_by uuid, created_at timestamptz, issued_at timestamptz
);
INSERT INTO accounts VALUES (${key('account')});
INSERT INTO deals VALUES (${key('deal')});
INSERT INTO contacts VALUES (${key('buyer')}, 'buyer'), (${key('other')}, 'other');
INSERT INTO deal_documents (id, name, account_id, deal_id, status, contact_id, superseded_by)
VALUES ${list(
  DOCUMENTS,
  (name, [status, newer]) =>
    `${key(name)}, ${quote(name)}, ${key('account')}, ${key('deal')}, '${status}', ${key('buyer')}, ${key(newer)}`
)};
INSERT INTO invoices (id, status, invoice_number, contact_id, bill_to, grand_total)
SELECT md5(status)::uuid, status, 'INV-' || status, ${key('buyer')}, '{"name": "Buyer"}', 500
FROM unnest(ARRAY[${INVOICES.map(quote).join(', ')}]) AS status;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
`;

const triggers = `
CREATE TRIGGER enforce_deal_document_lifecycle_trigger
  BEFORE UPDATE OR DELETE ON deal_documents
  FOR EACH ROW EXECUTE FUNCTION enforce_deal_document_lifecycle();
CREATE TRIGGER enforce_invoice_immutability_trigger
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION enforce_invoice_immutability();`;

const PAPERS = `
SELECT json_agg(paper ORDER BY paper->>'id') FROM (
  SELECT to_jsonb(d) FROM deal_documents d UNION ALL SELECT to_jsonb(i) FROM invoices i
) papers (paper)`;

type Paper = Record<string, unknown>;

describe.skipIf(!canRunPostgres)(
  '[CTM-029] deleting a contact named on deal papers',
  () => {
    const { start, stop, sql } = scratchPostgres('contact-delete');
    let papers: Paper[] = [];

    const attempt = (
      statement: string,
      { database = 'postgres', role = 'postgres' } = {}
    ) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
          CREATE TEMP TABLE refusal (reason text) ON COMMIT DROP;
          GRANT INSERT ON refusal TO authenticated;
          SET LOCAL ROLE ${role};
          DO $attempt$ BEGIN
            ${statement};
          EXCEPTION WHEN integrity_constraint_violation OR check_violation THEN
            INSERT INTO refusal VALUES (SQLERRM);
          END $attempt$;
          RESET ROLE;
          SELECT json_build_object(
            'refusal', (SELECT reason FROM refusal),
            'contacts', (SELECT json_agg(name ORDER BY name) FROM contacts),
            'papers', (${PAPERS})
          );
          ROLLBACK;`
        )
      ) as { refusal: string | null; contacts: string[]; papers: Paper[] };

    const refused = (refusal: string) => ({
      refusal,
      contacts: ['buyer', 'other'],
      papers,
    });
    const deleteBuyer = `DELETE FROM contacts WHERE name = 'buyer'`;
    const withoutLinks = (table: string) =>
      `ALTER TABLE ${table} DISABLE TRIGGER USER;
       UPDATE ${table} SET contact_id = NULL;
       ALTER TABLE ${table} ENABLE TRIGGER USER;`;

    beforeAll(() => {
      start();
      sql('postgres', schema);
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql(
        'previous',
        guards.map((name) => functionIn(PREVIOUS[name], name)).join('\n') +
          triggers
      );
      sql('postgres', guards.map(latestFunction).join('\n') + triggers);
      papers = JSON.parse(sql('postgres', PAPERS)) as Paper[];
    }, 60_000);

    afterAll(stop);

    it('was refused before, by a superseded document and by an issued invoice alike', () => {
      const previous = { database: 'previous' };
      expect(
        attempt(`${withoutLinks('invoices')} ${deleteBuyer}`, previous).refusal
      ).toBe(SUPERSEDED);
      expect(
        attempt(`${withoutLinks('deal_documents')} ${deleteBuyer}`, previous)
          .refusal
      ).toMatch(/its contents can no longer change/);
    });

    it('deletes the contact and keeps every paper, less the link to them', () => {
      expect(papers).toHaveLength(
        Object.keys(DOCUMENTS).length + INVOICES.length
      );
      expect(papers.every((paper) => paper.contact_id !== null)).toBe(true);
      expect(attempt(deleteBuyer)).toEqual({
        refusal: null,
        contacts: ['other'],
        papers: papers.map((paper) => ({ ...paper, contact_id: null })),
      });
    });

    describe.each(['postgres', 'authenticated'])(
      'while the contact exists, for %s, who may not see them',
      (role) => {
        const LINKS = { unlinked: 'NULL', 'given to another': key('other') };
        const cases = Object.entries(LINKS).flatMap(([change, value]) => [
          {
            change,
            paper: 'superseded document',
            update: `UPDATE deal_documents SET contact_id = ${value} WHERE name = 'superseded document'`,
            refusal: SUPERSEDED,
          },
          ...INVOICES.filter((status) => status !== 'draft').map((status) => ({
            change,
            paper: `${status} invoice`,
            update: `UPDATE invoices SET contact_id = ${value} WHERE status = '${status}'`,
            refusal: frozen(status),
          })),
        ]);

        it.each(cases)(
          'still refuses a $paper being $change',
          ({ update, refusal }) => {
            expect(attempt(update, { role })).toEqual(refused(refusal));
          }
        );
      }
    );

    it('still refuses any other change to a paper whose contact is gone', () => {
      const gone = `${deleteBuyer};`;
      expect(
        attempt(
          `${gone} UPDATE deal_documents SET status = 'executed' WHERE name = 'superseded document'`
        )
      ).toEqual(refused(SUPERSEDED));
      expect(
        attempt(
          `${gone} UPDATE invoices SET grand_total = 1 WHERE status = 'issued'`
        )
      ).toEqual(refused(frozen('issued')));
    });
  }
);
