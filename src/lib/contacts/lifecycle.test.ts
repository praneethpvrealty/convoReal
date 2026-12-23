import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memorySupabase } from '@/test/memory-supabase';
import {
  isContactReachable,
  isReopenedByNewEnquiry,
  markContactDead,
  reviveContact,
} from './lifecycle';

/**
 * Closing an enquiry has to do more than mute alerts. Before migration
 * 228 "Close my enquiry" wrote only `buyer_alerts_consent = 'declined'`,
 * which excludes a contact from broadcast audiences and nothing else —
 * automations, digests, Radar, shares and the matching engine all
 * carried on messaging a lead who had said they were done.
 */

interface Write {
  table: string;
  patch: Record<string, unknown>;
  filters: Array<[string, unknown]>;
}

function fakeDb() {
  const writes: Write[] = [];
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let patch: Record<string, unknown> = {};
      const builder = {
        update: (p: Record<string, unknown>) => {
          patch = p;
          return builder;
        },
        insert: (p: Record<string, unknown>) => {
          writes.push({ table, patch: p, filters: [] });
          return Promise.resolve({ data: null, error: null });
        },
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return builder;
        },
        or: () => builder,
        select: () => builder,
        then: (resolve: (v: unknown) => unknown) => {
          writes.push({ table, patch, filters });
          return Promise.resolve({
            data: [{ id: 'contact-1' }],
            error: null,
          }).then(resolve);
        },
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, writes };
}

const ARGS = { accountId: 'acc-1', contactId: 'contact-1' };

describe('markContactDead', () => {
  it('parks the requirement and stops alerts, not just alerts', async () => {
    const { db, writes } = fakeDb();

    await markContactDead({ ...ARGS, db, reason: 'closed_enquiry' });

    const update = writes.find((w) => w.table === 'contacts');
    expect(update?.patch).toMatchObject({
      is_dead: true,
      dead_reason: 'closed_enquiry',
      // The matcher already reads this to park a brief, so closing an
      // enquiry reuses it rather than adding a second way to say it.
      requirement_active: false,
      buyer_alerts_consent: 'declined',
    });
  });

  it('scopes the write to the account, never to the id alone', async () => {
    const { db, writes } = fakeDb();

    await markContactDead({ ...ARGS, db, reason: 'manual' });

    const update = writes.find((w) => w.table === 'contacts');
    expect(update?.filters).toEqual([
      ['id', 'contact-1'],
      ['account_id', 'acc-1'],
    ]);
  });

  it('records why, so the agent can see what happened', async () => {
    const { db, writes } = fakeDb();

    await markContactDead({
      ...ARGS,
      db,
      reason: 'closed_enquiry',
      note: 'Lead closed their enquiry from WhatsApp',
    });

    const note = writes.find((w) => w.table === 'contact_notes');
    expect(note?.patch).toMatchObject({
      contact_id: 'contact-1',
      account_id: 'acc-1',
      note_text: 'Lead closed their enquiry from WhatsApp',
    });
  });
});

describe('reviveContact', () => {
  it('restores the lead without restoring consent to message them', async () => {
    const { db, writes } = fakeDb();

    await reviveContact({ ...ARGS, db });

    const update = writes.find((w) => w.table === 'contacts');
    expect(update?.patch).toMatchObject({
      is_dead: false,
      dead_at: null,
      requirement_active: true,
    });
    // The lead opted out in their own words; an agent restoring the
    // record is not them changing their mind.
    expect(update?.patch).not.toHaveProperty('buyer_alerts_consent');
    expect(update?.patch).not.toHaveProperty('last_inquired_property_id');
    expect(writes.find((w) => w.table === 'contact_notes')).toBeUndefined();
  });

  it('[INB-049] follows a new enquiry: repoints or drops the anchor and records why', async () => {
    const { db, writes } = fakeDb();

    await reviveContact({
      ...ARGS,
      db,
      lastInquiredPropertyId: null,
      note: 'Lead enquired again on 99acres — revived from closed enquiry',
    });

    const update = writes.find((w) => w.table === 'contacts');
    expect(update?.patch).toMatchObject({
      is_dead: false,
      dead_reason: null,
      requirement_active: true,
      last_inquired_property_id: null,
    });
    expect(update?.patch).not.toHaveProperty('buyer_alerts_consent');
    expect(
      writes.find((w) => w.table === 'contact_notes')?.patch
    ).toMatchObject({
      contact_id: 'contact-1',
      account_id: 'acc-1',
      note_text: 'Lead enquired again on 99acres — revived from closed enquiry',
    });

    const { db: db2, writes: writes2 } = fakeDb();
    await reviveContact({ ...ARGS, db: db2, lastInquiredPropertyId: 'prop-2' });
    expect(writes2.find((w) => w.table === 'contacts')?.patch).toMatchObject({
      last_inquired_property_id: 'prop-2',
    });
  });
});

describe('[INB-049] which closes a lead may undo by enquiring again', () => {
  it("is only a closed search, never a STOP to all messages or an agent's cleanup", () => {
    expect(isReopenedByNewEnquiry('closed_enquiry')).toBe(true);
    expect(isReopenedByNewEnquiry('stop_alerts')).toBe(false);
    expect(isReopenedByNewEnquiry('manual')).toBe(false);
    expect(isReopenedByNewEnquiry('bulk_cleanup')).toBe(false);
    expect(isReopenedByNewEnquiry(null)).toBe(false);
  });
});

describe('[CNV-018] a STOP to all messages', () => {
  const stopped = () => ({
    contacts: [
      {
        id: 'contact-1',
        account_id: 'acc-1',
        is_dead: true,
        dead_reason: 'stop_alerts',
      },
    ],
    contact_notes: [],
  });

  it('is not downgraded by closing an enquiry afterwards', async () => {
    const tables = stopped();
    const db = memorySupabase(tables) as unknown as SupabaseClient;
    expect(
      await markContactDead({ ...ARGS, db, reason: 'closed_enquiry' })
    ).toBe(true);
    expect(tables.contacts[0].dead_reason).toBe('stop_alerts');
  });

  it('is not undone by a revival that read the contact before it landed', async () => {
    const tables = stopped();
    const db = memorySupabase(tables) as unknown as SupabaseClient;
    expect(await reviveContact({ ...ARGS, db, note: 'revived' })).toBe(false);
    expect(tables.contacts[0].is_dead).toBe(true);
    expect(tables.contact_notes).toEqual([]);
  });
});

describe('[INB-049] a note the Engine writes has no author', () => {
  it('is accepted by contact_notes, which required one until this migration', () => {
    const sql = readFileSync(
      join(
        process.cwd(),
        'supabase/migrations/20261108073500_contact_notes_system_author.sql'
      ),
      'utf8'
    );
    expect(sql).toMatch(
      /ALTER TABLE contact_notes ALTER COLUMN user_id DROP NOT NULL;/
    );
  });
});

describe('isContactReachable', () => {
  it('excludes dead and archived contacts', () => {
    expect(isContactReachable({})).toBe(true);
    expect(isContactReachable({ is_dead: false, is_archived: false })).toBe(
      true
    );
    expect(isContactReachable({ is_dead: true })).toBe(false);
    expect(isContactReachable({ is_archived: true })).toBe(false);
  });
});
