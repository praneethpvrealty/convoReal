import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables),
}));

import { POST as like } from './property-likes/route';
import { POST as rate } from './property-ratings/route';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACCOUNT = id(1);
const OTHER_ACCOUNT = id(2);
const PROPERTY = id(3);
const KEPT = id(10);
const DUPLICATE = id(11);
const OLDER_DUPLICATE = id(12);
const FOREIGN = id(13);
const MERGED_ABROAD = id(14);

const contact = (
  contactId: string,
  mergedInto: string | null = null,
  accountId = ACCOUNT
): Row => ({
  id: contactId,
  account_id: accountId,
  is_merged: mergedInto !== null,
  merged_into_id: mergedInto,
});

const post = (handler: typeof like, body: Row) =>
  handler(
    new Request('http://localhost/api/public', {
      method: 'POST',
      body: JSON.stringify({
        account_id: ACCOUNT,
        property_id: PROPERTY,
        session_key: 'phone-1',
        ...body,
      }),
    })
  );

beforeEach(() => {
  tables = {
    properties: [{ id: PROPERTY, account_id: ACCOUNT }],
    contacts: [
      contact(KEPT),
      contact(DUPLICATE, KEPT),
      contact(OLDER_DUPLICATE, DUPLICATE),
      contact(FOREIGN, null, OTHER_ACCOUNT),
      contact(MERGED_ABROAD, FOREIGN),
    ],
    property_likes: [],
    property_ratings: [],
  };
});

describe('[PRP-111] a link sent to a contact who was merged since', () => {
  it.each([
    ['the kept contact', KEPT, KEPT],
    ['a merged contact', DUPLICATE, KEPT],
    ['a contact merged twice over', OLDER_DUPLICATE, KEPT],
    ['a contact of another account', FOREIGN, null],
    ['a merge that points outside the account', MERGED_ABROAD, null],
    ['an unknown contact', id(99), null],
  ])('credits the right contact for %s', async (_name, ref, expected) => {
    expect((await post(like, { liked: true, ref })).status).toBe(200);
    expect(tables.property_likes).toMatchObject([{ contact_id: expected }]);

    tables.property_likes = [];
    expect((await post(rate, { rating: 9, ref })).status).toBe(200);
    expect(tables.property_ratings).toMatchObject([
      { contact_id: expected, rating: 9 },
    ]);
    expect(tables.property_likes).toMatchObject([{ contact_id: expected }]);
  });

  it('records a like without a contact when the link names none', async () => {
    expect((await post(like, { liked: true })).status).toBe(200);
    expect(tables.property_likes).toMatchObject([{ contact_id: null }]);
  });
});
