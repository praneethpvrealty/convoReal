import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
const send = vi.fn<(args: Row) => Promise<Row>>(async () => ({
  success: true,
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (args: Row) => send(args),
}));
const ask = vi.fn<
  (admin: unknown, request: Row, id: string) => Promise<boolean>
>(async () => true);
const queue = vi.fn(async () => undefined);
vi.mock('@/lib/inventory/location-requests', async (original) => ({
  ...(await original<object>()),
  requestConsentFromContact: (admin: unknown, request: Row, id: string) =>
    ask(admin, request, id),
  notifyOwnerQueue: () => queue(),
}));
vi.mock('@/lib/conversations/resolve', () => ({
  resolveConversation: async () => ({ conversation: null }),
}));
const fileInquiry = vi.fn<(admin: unknown, input: Row) => Promise<Row>>(
  async () => ({
    contactId: 'lead-1',
    gateLead: null,
  })
);
vi.mock('@/lib/showcase/file-inquiry', () => ({
  InquiryContactError: class extends Error {},
  fileShowcaseInquiry: (admin: unknown, input: Row) =>
    fileInquiry(admin, input),
}));

import { handleLocationConsentReply } from '@/lib/inventory/location-requests';
import { mintForwardToken } from '@/lib/showcase/forward-token';
import { POST as enquire } from './inquiry/route';
import { POST as requestLocation } from './properties/[id]/location-request/route';
import { POST as reshare } from './properties/[id]/reshare-link/route';
import { POST as requireListing } from './requirements/route';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACCOUNT = id(1);
const OTHER_ACCOUNT = id(2);
const PROPERTY = id(3);
const KEPT = id(10);
const DUPLICATE = id(11);
const FOREIGN = id(12);
const MERGED_ABROAD = id(13);
const PLAIN = id(14);
const KEPT_PHONE = '+919000000010';
const DUPLICATE_PHONE = '+919000000011';
const GUEST_PHONE = '+919845077813';

const contact = (contactId: string, phone: string, more: Row = {}): Row => ({
  id: contactId,
  account_id: ACCOUNT,
  name: contactId,
  phone,
  classification: 'Buyer',
  is_merged: false,
  merged_into_id: null,
  chain_only: false,
  ...more,
});
const by = (contactId: string) =>
  tables.contacts.find((row) => row.id === contactId)!;

beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    accounts: [{ id: ACCOUNT, owner_user_id: 'user-1', status: 'active' }],
    profiles: [],
    properties: [
      {
        id: PROPERTY,
        account_id: ACCOUNT,
        title: 'Guarded Plot',
        property_code: 'PROP-1',
        user_id: 'user-1',
        is_published: true,
        showcase_visibility: 'public',
      },
    ],
    contacts: [
      contact(KEPT, KEPT_PHONE),
      contact(DUPLICATE, DUPLICATE_PHONE, {
        classification: 'Agent',
        is_merged: true,
        merged_into_id: KEPT,
      }),
      contact(FOREIGN, '+919000000012', {
        account_id: OTHER_ACCOUNT,
        classification: 'Agent',
      }),
      contact(MERGED_ABROAD, '+919000000013', {
        classification: 'Agent',
        is_merged: true,
        merged_into_id: FOREIGN,
      }),
      contact(PLAIN, '+919000000014'),
    ],
    property_location_requests: [],
    property_reshare_links: [],
    showcase_events: [],
    contact_notes: [],
    contact_property_inquiries: [],
  };
});

const post = (body: Row) =>
  new Request('http://localhost/api/public', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const atProperty = { params: Promise.resolve({ id: PROPERTY }) };

describe('[PLS-025] a location request through a link sent before a merge', () => {
  const request = async (link: Row, phone = GUEST_PHONE) => {
    const res = await requestLocation(
      post({
        requester_name: 'Guest',
        requester_phone: phone,
        account_id: ACCOUNT,
        ...link,
      }),
      atProperty
    );
    expect(res.status).toBe(200);
    return tables.property_location_requests.at(-1)!;
  };

  it.each([
    ['the personal link', () => ({ via_contact_id: DUPLICATE })],
    [
      'the Share button link',
      () => ({ via_token: mintForwardToken(ACCOUNT, DUPLICATE) }),
    ],
    ['the kept contact’s own link', () => ({ via_contact_id: KEPT })],
  ])('asks the kept contact for %s', async (_name, link) => {
    expect((await request(link())).via_contact_id).toBe(KEPT);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][2]).toBe(KEPT);
    expect(queue).not.toHaveBeenCalled();
  });

  it('asks the kept contact when only the duplicate re-shared the listing', async () => {
    by(DUPLICATE).classification = 'Buyer';
    tables.property_reshare_links = [
      {
        id: 'r1',
        account_id: ACCOUNT,
        property_id: PROPERTY,
        contact_id: DUPLICATE,
      },
    ];
    expect((await request({ via_contact_id: DUPLICATE })).via_contact_id).toBe(
      KEPT
    );
  });

  it('goes to the listing side when neither contact is a co-broker', async () => {
    by(DUPLICATE).classification = 'Buyer';
    expect(
      (await request({ via_contact_id: DUPLICATE })).via_contact_id
    ).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([KEPT_PHONE, DUPLICATE_PHONE])(
    'is their own request from %s',
    async (phone) => {
      const row = await request({ via_contact_id: DUPLICATE }, phone);
      expect(row.via_contact_id).toBeNull();
      expect(row.contact_id).toBe(KEPT);
      expect(ask).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['another account’s contact', () => ({ via_contact_id: FOREIGN })],
    ['a merge leading outside', () => ({ via_contact_id: MERGED_ABROAD })],
    [
      'another account’s token',
      () => ({ via_token: mintForwardToken(OTHER_ACCOUNT, DUPLICATE) }),
    ],
    ['an unknown contact', () => ({ via_contact_id: id(99) })],
  ])('asks nobody for %s', async (_name, link) => {
    expect((await request(link())).via_contact_id).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([
    ['the number asked before the merge', DUPLICATE_PHONE, 'rejected'],
    ['the kept number', KEPT_PHONE, 'rejected'],
    ['anyone else', GUEST_PHONE, 'pending'],
  ])('takes a consent answer from %s', async (_who, senderPhone, status) => {
    tables.property_location_requests = [
      {
        id: id(50),
        account_id: ACCOUNT,
        property_id: PROPERTY,
        requester_name: 'Guest',
        requester_phone: GUEST_PHONE,
        status: 'pending',
        via_contact_id: KEPT,
        pending_consent_contact_id: KEPT,
        consent_chain: [],
      },
    ];
    await handleLocationConsentReply({
      admin: memorySupabase(tables) as never,
      accountId: ACCOUNT,
      replyId: `locreq_decline:${id(50)}`,
      senderPhone,
    });
    expect(tables.property_location_requests[0].status).toBe(status);
  });
});

describe('[PLS-025] re-sharing a link sent before a merge', () => {
  const share = (viaContactId: string, phone: string) =>
    reshare(
      post({
        name: 'Next broker',
        phone,
        account_id: ACCOUNT,
        via_contact_id: viaContactId,
      }),
      atProperty
    );

  it('records the kept contact as the one who shared it on', async () => {
    expect((await share(DUPLICATE, GUEST_PHONE)).status).toBe(200);
    expect(tables.property_reshare_links).toMatchObject([
      { parent_contact_id: KEPT },
    ]);
  });

  it.each([KEPT_PHONE, DUPLICATE_PHONE])(
    'hands %s their own link and records no hop',
    async (phone) => {
      const res = await share(DUPLICATE, phone);
      expect((await res.json()).link).toContain(`v=${KEPT}`);
      expect(tables.property_reshare_links).toEqual([]);
    }
  );

  it.each([FOREIGN, MERGED_ABROAD, id(99)])(
    'refuses a link that resolves to nobody here (%s)',
    async (viaContactId) => {
      expect((await share(viaContactId, GUEST_PHONE)).status).toBe(403);
      expect(tables.property_reshare_links).toEqual([]);
    }
  );
});

describe('[PLS-025] the referrer of an enquiry or requirement', () => {
  const links: Array<[string, string, string | null]> = [
    ['a merged contact', DUPLICATE, KEPT],
    ['the kept contact', KEPT, KEPT],
    ['a contact never merged', PLAIN, PLAIN],
    ['another account’s contact', FOREIGN, null],
    ['a merge leading outside', MERGED_ABROAD, null],
  ];

  it.each(links)('enquiry through %s', async (_name, ref, expected) => {
    const res = await enquire(
      post({
        accountId: ACCOUNT,
        phone: GUEST_PHONE,
        name: 'Guest',
        referrerContactId: ref,
      })
    );
    expect(res.status).toBe(200);
    expect(fileInquiry.mock.calls[0][1].referrerContactId).toBe(expected);
  });

  it.each(links)('requirement through %s', async (_name, ref, expected) => {
    const res = await requireListing(
      post({
        accountId: ACCOUNT,
        phone: GUEST_PHONE,
        name: 'Guest',
        referrerContactId: ref,
      })
    );
    expect(res.status).toBe(200);
    expect(
      tables.contacts.find((row) => row.phone === GUEST_PHONE)
    ).toMatchObject({ referrer_contact_id: expected });
  });

  it('credits the kept contact for the duplicate’s seller page', async () => {
    by(DUPLICATE).seller_page_slug = 'bcdfghjkmn';
    await enquire(
      post({
        accountId: ACCOUNT,
        phone: GUEST_PHONE,
        name: 'Guest',
        sellerPage: 'bcdfghjkmn',
      })
    );
    expect(fileInquiry.mock.calls[0][1].referrerContactId).toBe(KEPT);
  });
});
