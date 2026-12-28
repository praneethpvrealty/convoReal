import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  canRunPostgres,
  functionIn,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION =
  '20261228122139_property_household_delete_clears_invoices.sql';
const PREVIOUS = '20261228114212_contact_delete_clears_deal_papers.sql';
const GUARD = 'enforce_invoice_immutability';

const LINKS = {
  property: { column: 'property_id', table: 'properties', alias: 'p' },
  household: { column: 'party_id', table: 'contact_parties', alias: 'h' },
} as const;
type Link = keyof typeof LINKS;
const links = Object.keys(LINKS) as Link[];

const INVOICES = ['draft', 'issued', 'sent', 'paid', 'cancelled'] as const;
const FROZEN = INVOICES.filter((status) => status !== 'draft');

const flat = (sql: string) =>
  sql
    .replace(/--[^\n]*/g, '')
    .split(/\s+/)
    .join(' ');
const exception = (link: Link) => {
  const { column, table, alias } = LINKS[link];
  return flat(
    `IF OLD.${column} IS NOT NULL AND NEW.${column} IS NULL
       AND to_jsonb(NEW) - '${column}' = to_jsonb(OLD) - '${column}'
       AND NOT EXISTS (SELECT 1 FROM ${table} ${alias} WHERE ${alias}.id = OLD.${column}) THEN
      RETURN NEW;
    END IF; `
  );
};

describe('[INV-009] the guard on issued invoices, as written', () => {
  it('gains the two exceptions and changes nothing else', () => {
    const body = flat(functionIn(MIGRATION, GUARD)!);
    for (const link of links) {
      expect(body.split(exception(link))).toHaveLength(2);
    }
    expect(
      links.reduce((rest, link) => rest.replace(exception(link), ''), body)
    ).toBe(flat(functionIn(PREVIOUS, GUARD)!));
  });

  it.each(links)('keeps the %s exception in the latest version', (link) => {
    const body = flat(latestFunction(GUARD));
    expect(body).toContain(exception(link));
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
  });

  it('can be applied by the Supabase connector, which holds some statements', () => {
    expect(readMigration(MIGRATION)).not.toMatch(/\bdrop\b/i);
  });
});

const frozen = (status: string) =>
  `Invoice INV-${status} is ${status} and its contents can no longer change. Cancel it and raise a new one.`;

const schema = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE profiles (id uuid PRIMARY KEY);
CREATE TABLE contacts (id uuid PRIMARY KEY);
CREATE TABLE deals (id uuid PRIMARY KEY);
CREATE TABLE properties (id uuid PRIMARY KEY);
CREATE TABLE contact_parties (id uuid PRIMARY KEY);
CREATE TABLE invoices (
  id uuid PRIMARY KEY, status text, invoice_number text,
  deal_id uuid REFERENCES deals ON DELETE SET NULL,
  property_id uuid REFERENCES properties ON DELETE SET NULL,
  contact_id uuid REFERENCES contacts ON DELETE SET NULL,
  party_id uuid REFERENCES contact_parties ON DELETE SET NULL,
  account_id uuid, financial_year text, sequence_number int,
  invoice_date date, side text, share_percent numeric, issuer jsonb,
  bill_to jsonb, line_items jsonb, place_of_supply text,
  place_of_supply_code text, gst_mode text, gst_rate numeric,
  taxable_total numeric, cgst numeric, sgst numeric, igst numeric,
  grand_total numeric, amount_in_words text, currency text, notes text,
  created_by uuid, created_at timestamptz, issued_at timestamptz
);
INSERT INTO deals VALUES (${key('deal')});
INSERT INTO properties VALUES (${key('property')}), (${key('other')});
INSERT INTO contact_parties VALUES (${key('household')}), (${key('other')});
INSERT INTO invoices (id, status, invoice_number, deal_id, property_id, party_id, bill_to, grand_total)
SELECT md5(status)::uuid, status, 'INV-' || status, ${key('deal')},
  ${key('property')}, ${key('household')}, '{"name": "Buyer"}', 500
FROM unnest(ARRAY[${INVOICES.map(quote).join(', ')}]) AS status;
ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_parties ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
`;

const trigger = `
CREATE TRIGGER enforce_invoice_immutability_trigger
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION enforce_invoice_immutability();`;

type Row = Record<string, unknown>;

describe.skipIf(!canRunPostgres)(
  '[INV-009] deleting what an issued invoice names',
  () => {
    const { start, stop, sql } = scratchPostgres('invoice-links');
    let invoices: Row[] = [];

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
          EXCEPTION WHEN check_violation THEN
            INSERT INTO refusal VALUES (SQLERRM);
          END $attempt$;
          RESET ROLE;
          SELECT json_build_object(
            'refusal', (SELECT reason FROM refusal),
            'left', (SELECT count(*) FROM (
              SELECT id FROM deals UNION ALL SELECT id FROM properties
              UNION ALL SELECT id FROM contact_parties) named),
            'invoices', (SELECT json_agg(to_jsonb(i) ORDER BY id) FROM invoices i)
          );
          ROLLBACK;`
        )
      ) as { refusal: string | null; left: number; invoices: Row[] };

    const refused = (refusal: string) => ({ refusal, left: 5, invoices });
    const remove = (link: Link) =>
      `DELETE FROM ${LINKS[link].table} WHERE id = ${key(link)}`;

    beforeAll(() => {
      start();
      sql('postgres', schema);
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('previous', functionIn(PREVIOUS, GUARD) + trigger);
      sql('postgres', latestFunction(GUARD) + trigger);
      invoices = attempt('NULL').invoices;
    }, 60_000);

    afterAll(stop);

    it.each(links)('was refused before, for a %s', (link) => {
      expect(attempt(remove(link), { database: 'previous' }).refusal).toMatch(
        /its contents can no longer change/
      );
    });

    it.each(links)(
      'deletes the %s and keeps every invoice on its deal, less that link',
      (link) => {
        const { column } = LINKS[link];
        expect(invoices).toHaveLength(INVOICES.length);
        expect(invoices.every((row) => row[column] && row.deal_id)).toBe(true);
        expect(attempt(remove(link))).toEqual({
          refusal: null,
          left: 4,
          invoices: invoices.map((row) => ({ ...row, [column]: null })),
        });
      }
    );

    describe.each(['postgres', 'authenticated'])(
      'while it exists, for %s, who may not see it',
      (role) => {
        const cases = links.flatMap((link) =>
          FROZEN.flatMap((status) =>
            Object.entries({
              unlinked: 'NULL',
              'moved to another': key('other'),
            }).map(([change, value]) => ({ link, status, change, value }))
          )
        );

        it.each(cases)(
          'still refuses the $link of a $status invoice being $change',
          ({ link, status, value }) => {
            expect(
              attempt(
                `UPDATE invoices SET ${LINKS[link].column} = ${value} WHERE status = '${status}'`,
                { role }
              )
            ).toEqual(refused(frozen(status)));
          }
        );
      }
    );

    it.each(links)(
      'still refuses any other change once the %s is gone',
      (link) => {
        expect(
          attempt(
            `${remove(link)}; UPDATE invoices SET grand_total = 1 WHERE status = 'issued'`
          )
        ).toEqual(refused(frozen('issued')));
      }
    );

    it.each(links)(
      'still refuses another change made along with clearing a gone %s',
      (link) => {
        expect(
          attempt(
            `SET LOCAL session_replication_role = replica;
             ${remove(link)};
             SET LOCAL session_replication_role = origin;
             UPDATE invoices SET ${LINKS[link].column} = NULL, grand_total = 1 WHERE status = 'issued'`
          )
        ).toEqual(refused(frozen('issued')));
      }
    );

    it('still refuses to delete the deal, the only place that lists the invoice', () => {
      expect(attempt('DELETE FROM deals').refusal).toMatch(
        /its contents can no longer change/
      );
    });
  }
);
