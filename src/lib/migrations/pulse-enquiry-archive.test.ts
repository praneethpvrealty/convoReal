import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canRunPostgres } from './scratch-postgres';
import {
  ACCOUNT,
  ENQUIRIES,
  OTHER_ACCOUNT,
  PEOPLE,
  pulseEnquiryDatabase,
  type Enquiry,
} from '@/test/pulse-enquiry-database';

const KINDS: [string, Enquiry][] = [
  ['gate_lead', 'freshLead'],
  ['enquiry', 'oldEnquiry'],
  ['location_request', 'approvedLocation'],
  ['document_request', 'rejectedDocument'],
  ['rating', 'oldRating'],
  ['shortlist', 'oldShortlist'],
  ['whatsapp_tap', 'oldWhatsappTap'],
  ['check_in', 'answeredCheckIn'],
];
const KEPT_BY_BULK: Enquiry[] = [
  'freshLead',
  'pendingLocation',
  'pendingDocument',
  'answeredCheckIn',
];
const EVERYTHING = Object.keys(ENQUIRIES).filter(
  (name) => name !== 'otherAccountLead'
);

describe.skipIf(!canRunPostgres)(
  '[PLS-023] archived enquiries, run on Postgres',
  () => {
    const db = pulseEnquiryDatabase();
    beforeAll(() => db.start(), 60_000);
    afterAll(() => db.stop());
    beforeEach(() => db.seed());

    it.each(KINDS)('moves one %s to Archived and back', (kind, enquiry) => {
      expect(db.archive('agent', kind, enquiry)).toBe(true);
      expect(db.feed('manager', true)).toEqual([enquiry]);
      expect(db.feed('manager', false)).not.toContain(enquiry);
      expect(db.archive('manager', kind, enquiry, false)).toBe(true);
      expect(db.feed('agent', true)).toEqual([]);
      expect(db.feed('agent', false).sort()).toEqual([...EVERYTHING].sort());
    });

    it('is safe to repeat, and reports a row that is not there', () => {
      expect(db.archive('agent', 'gate_lead', 'freshLead')).toBe(true);
      expect(db.archive('manager', 'gate_lead', 'freshLead')).toBe(true);
      expect(
        db.admin(
          `SELECT count(*), min(archived_by::text) FROM pulse_enquiry_archives`
        )
      ).toBe(`1|${PEOPLE.manager}`);
      expect(db.archive('agent', 'gate_lead', 'freshLead', false)).toBe(true);
      expect(db.archive('agent', 'gate_lead', 'freshLead', false)).toBe(false);
      expect(db.archive('agent', 'rating', 'freshLead')).toBe(false);
      expect(db.archive('agent', 'gate_lead', 'otherAccountLead')).toBe(false);
      expect(db.feed('agent', true)).toEqual([]);
    });

    it('archives in bulk only what is quiet for 30 days and not awaiting approval', () => {
      expect(db.archiveOld('agent')).toBe(
        EVERYTHING.length - KEPT_BY_BULK.length
      );
      expect(db.feed('agent', false).sort()).toEqual([...KEPT_BY_BULK].sort());
      expect(db.archiveOld('agent')).toBe(0);
      expect(db.feed('outsider', false, OTHER_ACCOUNT)).toEqual([
        'otherAccountLead',
      ]);
    });

    it('keeps the bulk step to the chosen kind', () => {
      expect(db.archiveOld('agent', 'gate_lead')).toBe(1);
      expect(db.feed('agent', true)).toEqual(['oldLead']);
    });

    it.each([
      [
        'a changed rating',
        'rating',
        'oldRating',
        `UPDATE property_ratings SET rating = 9, updated_at = now()`,
      ],
      [
        'a reply to a check-in',
        'check_in',
        'oldCheckIn',
        `UPDATE showcase_view_nudges SET response = 'yes', responded_at = now()`,
      ],
      [
        'a re-dated enquiry',
        'enquiry',
        'oldEnquiry',
        `UPDATE contact_property_inquiries SET inquiry_date = now()`,
      ],
    ] as [string, string, Enquiry, string][])(
      '%s returns an archived row to Active, and it can be archived again',
      (_label, kind, enquiry, activity) => {
        db.archiveOld('agent');
        expect(db.feed('agent', true)).toContain(enquiry);
        db.admin(`${activity} WHERE id = '${ENQUIRIES[enquiry]}'`);
        expect(db.feed('agent', false)).toContain(enquiry);
        expect(db.feed('agent', true)).not.toContain(enquiry);
        expect(db.archiveOld('agent')).toBe(0);
        expect(db.archive('agent', kind, enquiry)).toBe(true);
        expect(db.feed('agent', true)).toContain(enquiry);
      }
    );

    it('archives only the marker: the enquiry, contact, tiles and funnel stay', () => {
      const snapshot = () =>
        db.admin(`
          SELECT count(*) FROM contact_property_inquiries;
          SELECT count(*) FROM contacts;`) +
        db.as(
          'agent',
          `SELECT * FROM pulse_enquiry_counts('${ACCOUNT}', now() - interval '60 days') ORDER BY 1;
           SELECT * FROM pulse_gate_funnel('${ACCOUNT}', now() - interval '60 days')`
        );
      const before = snapshot();
      db.archiveOld('agent');
      db.archive('agent', 'gate_lead', 'freshLead');
      expect(snapshot()).toBe(before);
    });

    it('lets a read-only member read both lists and change neither', () => {
      db.archive('agent', 'gate_lead', 'oldLead');
      expect(db.feed('readOnly', true)).toEqual(['oldLead']);
      for (const attempt of [
        () => db.archive('readOnly', 'gate_lead', 'freshLead'),
        () => db.archive('readOnly', 'gate_lead', 'oldLead', false),
        () => db.archiveOld('readOnly'),
      ])
        expect(attempt).toThrow('Not allowed to archive enquiries');
      expect(db.feed('agent', true)).toEqual(['oldLead']);
    });

    it('shows another account nothing and refuses its changes', () => {
      db.archive('agent', 'gate_lead', 'oldLead');
      expect(db.feed('outsider', false)).toEqual([]);
      expect(db.feed('outsider', true)).toEqual([]);
      expect(
        db.as('outsider', 'SELECT count(*) FROM pulse_enquiry_archives')
      ).toBe('0');
      for (const attempt of [
        () => db.archive('outsider', 'gate_lead', 'freshLead'),
        () => db.archive('outsider', 'gate_lead', 'oldLead', false),
        () => db.archiveOld('outsider'),
      ])
        expect(attempt).toThrow('Not allowed to archive enquiries');
      expect(db.feed('agent', true)).toEqual(['oldLead']);
    });

    it('takes no change to the archive except through its functions', () => {
      db.archive('agent', 'gate_lead', 'oldLead');
      expect(() =>
        db.as(
          'agent',
          `INSERT INTO pulse_enquiry_archives (account_id, kind, enquiry_id, activity_at)
           VALUES ('${ACCOUNT}', 'gate_lead', '${ENQUIRIES.freshLead}', now())`
        )
      ).toThrow('row-level security');
      db.as('agent', 'DELETE FROM pulse_enquiry_archives');
      db.as('agent', `UPDATE pulse_enquiry_archives SET kind = 'rating'`);
      expect(db.feed('agent', true)).toEqual(['oldLead']);
      expect(() =>
        db.as('agent', `SELECT * FROM pulse_enquiry_rows('${ACCOUNT}')`)
      ).toThrow('permission denied');
    });

    it('is closed to a signed-out visitor', () => {
      for (const call of [
        `pulse_enquiry_feed('${ACCOUNT}')`,
        `set_pulse_enquiry_archived('${ACCOUNT}', 'gate_lead', '${ENQUIRIES.freshLead}', true)`,
        `archive_old_pulse_enquiries('${ACCOUNT}', now())`,
      ])
        expect(() => db.admin(`SET ROLE anon; SELECT * FROM ${call}`)).toThrow(
          'permission denied'
        );
    });

    it('withholds an unassigned contact from an agent in both lists', () => {
      const names = (person: 'manager' | 'agent', archived: boolean) =>
        db.as(
          person,
          `SELECT DISTINCT contact_name FROM pulse_enquiry_feed('${ACCOUNT}', NULL, NULL, 100, 'gate_lead', ${archived}) WHERE contact_name IS NOT NULL`
        );
      db.archive('agent', 'gate_lead', 'oldLead');
      expect(names('manager', false)).toBe('Fixture Fresh');
      expect(names('manager', true)).toBe('Fixture Old');
      expect(names('agent', false)).toBe('');
      expect(names('agent', true)).toBe('');
    });

    it('pages each list without repeating or skipping a row', () => {
      db.archiveOld('agent');
      const expected = db.feed('agent', true);
      const seen: string[] = [];
      let cursor = 'NULL, NULL';
      for (let page = 0; page <= expected.length; page += 1) {
        const row = db.as(
          'agent',
          `SELECT occurred_at, id FROM pulse_enquiry_feed('${ACCOUNT}', ${cursor}, 1, NULL, true)`
        );
        if (!row) break;
        const [at, id] = row.split('|');
        seen.push(id);
        cursor = `'${at}', '${id}'`;
      }
      expect(seen).toEqual(expected.map((name) => ENQUIRIES[name as Enquiry]));
    });
  }
);
