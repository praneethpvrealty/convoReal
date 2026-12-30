import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables),
}));
vi.mock('next/server', async (original) => ({
  ...(await original<object>()),
  after: () => undefined,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
const assignTags = vi.fn<(...args: unknown[]) => Promise<void>>(
  async () => undefined
);
vi.mock('@/app/api/leads/email-webhook/db-utils', () => ({
  assignTagsToContact: (...args: unknown[]) => assignTags(...args),
}));

import { POST } from './route';

const ACCOUNT = 'acc-1';
const DUPLICATE_PHONE = '+919000000011';

const contact = (id: string, phone: string, more: Row = {}): Row => ({
  id,
  account_id: ACCOUNT,
  name: id,
  email: null,
  phone,
  buyer_alerts_consent: 'pending',
  is_merged: false,
  merged_into_id: null,
  referrer_contact_id: null,
  ...more,
});
const by = (id: string) => tables.contacts.find((row) => row.id === id)!;

async function submit(body: Row = {}) {
  return POST(
    new Request('http://localhost/api/public/requirements', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT,
        phone: DUPLICATE_PHONE,
        name: 'Typed name',
        locations: ['Hebbal'],
        notes: 'Corner plot',
        ...body,
      }),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    accounts: [{ id: ACCOUNT, owner_user_id: 'user-1' }],
    profiles: [],
    contacts: [
      contact('older', '+919000000012', {
        is_merged: true,
        merged_into_id: 'duplicate',
      }),
      contact('duplicate', DUPLICATE_PHONE, {
        is_merged: true,
        merged_into_id: 'kept',
      }),
      contact('kept', '+919000000010'),
      contact('friend', '+919000000013'),
    ],
    contact_notes: [],
    todos: [],
    conversations: [],
    messages: [],
  };
});

describe('[CTM-030] requirements sent from the number of a merged contact', () => {
  it.each([DUPLICATE_PHONE, '+919000000012'])(
    'go to the kept contact with the note, task, tags and thread (%s)',
    async (phone) => {
      const hidden = structuredClone([by('older'), by('duplicate')]);
      expect((await submit({ phone })).status).toBe(200);
      expect(by('kept')).toMatchObject({
        name: 'kept',
        phone: '+919000000010',
        requirements: 'Corner plot',
      });
      expect([by('older'), by('duplicate')]).toEqual(hidden);
      expect(tables.contacts).toHaveLength(4);
      for (const table of ['contact_notes', 'todos', 'conversations'])
        expect(tables[table]).toMatchObject([{ contact_id: 'kept' }]);
      expect(assignTags.mock.calls[0][3]).toBe('kept');
    }
  );

  it('go to a visible contact that has the number itself', async () => {
    tables.contacts.push(contact('live', DUPLICATE_PHONE));
    await submit();
    expect(by('live').requirements).toBe('Corner plot');
    expect(by('kept').requirements).toBeUndefined();
  });

  it.each([
    ['declined', 'declined'],
    ['pending', 'granted'],
  ])('respect the kept contact’s consent (%s)', async (before, after) => {
    by('kept').buyer_alerts_consent = before;
    by('duplicate').buyer_alerts_consent = 'pending';
    await submit({ alertsConsent: true });
    expect(by('kept').buyer_alerts_consent).toBe(after);
  });

  it('never make the kept contact their own referrer', async () => {
    by('kept').referrer_contact_id = 'friend';
    await submit({ referrerContactId: 'duplicate' });
    expect(by('kept').referrer_contact_id).toBe('friend');
  });

  it('are refused, not filed out of sight, when the merge leads outside the account', async () => {
    by('kept').account_id = 'acc-2';
    const before = structuredClone(tables.contacts);
    expect((await submit()).status).toBe(500);
    expect(tables.contacts).toEqual(before);
    expect(tables.contact_notes).toEqual([]);
  });

  it('start a new contact when the kept one was deleted', async () => {
    tables.contacts = [
      contact('duplicate', DUPLICATE_PHONE, { is_merged: true }),
    ];
    expect((await submit()).status).toBe(200);
    expect(by('duplicate').requirements).toBeUndefined();
    expect(tables.contacts[1]).toMatchObject({
      phone: DUPLICATE_PHONE,
      requirements: 'Corner plot',
    });
  });

  it('still create a contact for a number nobody has', async () => {
    await submit({ phone: '+919000000099' });
    expect(tables.contacts).toHaveLength(5);
    expect(by('kept').requirements).toBeUndefined();
  });
});

describe('[CTM-031] the contact type after the requirements form', () => {
  const KEPT_PHONE = '+919000000010';

  it.each([
    ['Agent', 'Agent'],
    ['Developer', 'Developer'],
    ['Buyer', 'Buyer'],
    ['Owner & Buyer', 'Owner & Buyer'],
    ['Owner', 'Owner & Buyer'],
    ['Seller', 'Owner & Buyer'],
    ['Others', 'Buyer'],
    [null, 'Buyer'],
  ])('%s becomes %s', async (before, after) => {
    for (const phone of [KEPT_PHONE, DUPLICATE_PHONE]) {
      by('kept').classification = before;
      by('kept').requirements = null;
      expect((await submit({ phone })).status).toBe(200);
      expect(by('kept')).toMatchObject({
        classification: after,
        requirements: 'Corner plot',
      });
    }
  });

  it('is Buyer for a new contact', async () => {
    await submit({ phone: '+919000000099' });
    expect(tables.contacts.at(-1)).toMatchObject({ classification: 'Buyer' });
  });
});

describe.each([
  ['their own number', '+919000000010'],
  ['the number of a contact merged into them', DUPLICATE_PHONE],
])('[CTM-032] an existing contact submitting from %s', (_name, phone) => {
  beforeEach(() => {
    by('kept').referrer_contact_id = 'friend';
    by('kept').status = 'active';
    tables.contacts.push(
      contact('new-friend', '+919000000014'),
      contact('merged-friend', '+919000000015', {
        is_merged: true,
        merged_into_id: 'new-friend',
      }),
      contact('foreign', '+919000000016', {
        account_id: 'acc-2',
        seller_page_slug: 'pqrstvwxyz',
      })
    );
  });

  it.each([
    ['no link', {}],
    ['an empty referral', { referrerContactId: '' }],
    ['a link of another account', { referrerContactId: 'foreign' }],
    ['another account’s seller page', { sellerPage: 'pqrstvwxyz' }],
    ['an unknown contact', { referrerContactId: 'nobody' }],
    ['their own link', { referrerContactId: 'kept' }],
    ['the merged contact’s link', { referrerContactId: 'duplicate' }],
  ])('keeps their referrer with %s', async (_link, body) => {
    expect((await submit({ phone, ...body })).status).toBe(200);
    expect(by('kept')).toMatchObject({
      referrer_contact_id: 'friend',
      requirements: 'Corner plot',
    });
  });

  it.each(['new-friend', 'merged-friend'])(
    'takes the referrer of a valid link (%s)',
    async (referrerContactId) => {
      await submit({ phone, referrerContactId });
      expect(by('kept').referrer_contact_id).toBe('new-friend');
    }
  );

  it('gains no referrer from a form without a link', async () => {
    by('kept').referrer_contact_id = null;
    await submit({ phone });
    expect(by('kept').referrer_contact_id).toBeNull();
  });

  it.each(['active', 'pending_review'])(
    'keeps their review status (%s) and is still put in front of the team',
    async (status) => {
      by('kept').status = status;
      await submit({ phone });
      expect(by('kept').status).toBe(status);
      expect(tables.todos).toMatchObject([
        { contact_id: 'kept', priority: 'high' },
      ]);
      expect(tables.contact_notes).toMatchObject([{ contact_id: 'kept' }]);
      expect(tables.conversations).toMatchObject([{ contact_id: 'kept' }]);
    }
  );

  it.each([
    ['declined', true, 'declined'],
    ['declined', undefined, 'declined'],
    ['granted', undefined, 'granted'],
    ['pending', undefined, 'pending'],
    ['pending', true, 'granted'],
  ])(
    'has alert consent %s, opt-in %s: ends %s',
    async (before, alertsConsent, after) => {
      Object.assign(by('kept'), {
        buyer_alerts_consent: before,
        do_not_contact: true,
      });
      await submit({ phone, alertsConsent });
      expect(by('kept')).toMatchObject({
        buyer_alerts_consent: after,
        do_not_contact: true,
      });
    }
  );
});

describe('[CTM-032] a new contact from the requirements form', () => {
  it.each([
    [{}, null],
    [{ referrerContactId: 'duplicate' }, 'kept'],
  ])(
    'goes to Needs Review with the link’s referrer',
    async (body, referrer) => {
      await submit({ phone: '+919000000099', ...body });
      expect(tables.contacts.at(-1)).toMatchObject({
        status: 'pending_review',
        referrer_contact_id: referrer,
      });
    }
  );
});
