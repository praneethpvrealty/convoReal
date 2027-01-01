import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The availability note on a property broadcast: a template cannot carry
 * it, so when the agent asked for it the route sends it as free text
 * after the template to every recipient whose 24-hour window is open,
 * reports a closed window instead of attempting one, and never adds it
 * for a listing that is still Available. Meta I/O (dispatcher) and the
 * Supabase client are stubbed; the template helpers run for real.
 */

interface QueuedResponse {
  data?: unknown;
  error?: unknown;
  count?: number;
}

let queues: Record<string, QueuedResponse[]>;
let dispatcherCalls: Array<Record<string, unknown>>;
let readListing: () => QueuedResponse;
let listingReads: number;

function makeDb() {
  return {
    from(table: string) {
      if (table === 'properties') listingReads += 1;
      const response = (table === 'properties'
        ? readListing()
        : (queues[table] ?? []).shift()) ?? {
        data: null,
        error: null,
        count: 0,
      };
      const builder: {
        [k: string]: (...args: unknown[]) => unknown;
      } = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        gte: () => builder,
        like: () => builder,
        order: () => builder,
        limit: () => builder,
        update: () => builder,
        maybeSingle: () => Promise.resolve(response),
        single: () => Promise.resolve(response),
        then: (resolve: unknown, reject: unknown) =>
          Promise.resolve(response).then(
            resolve as (v: unknown) => unknown,
            reject as (v: unknown) => unknown
          ),
      };
      return builder;
    },
  };
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: makeDb(),
    accountId: 'acc-1',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'rate' }, { status: 429 }),
  RATE_LIMITS: { broadcast: { limit: 10, windowMs: 60_000 } },
}));

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async (args: Record<string, unknown>) => {
    dispatcherCalls.push(args);
    return {
      success: true,
      whatsappMessageId: `wamid-${dispatcherCalls.length}`,
    };
  },
}));

vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountPropertyShowcaseUrl: async () => 'https://acme.convoreal.com/?p=1',
  ensureTrackedPropertyShowcaseLink: (text: string) => text,
  trackedPropertyButtonParam: () => 'tracked',
}));

import { POST } from './route';

const template = {
  id: 'tpl-1',
  user_id: 'user-1',
  account_id: 'acc-1',
  name: 'property_share',
  language: 'en_US',
  status: 'APPROVED',
  body_text: 'Hi {{1}}, have a look at {{2}}.',
  header_type: 'none',
  buttons: [
    { type: 'URL', text: 'View', url: 'https://acme.convoreal.com/{{1}}' },
  ],
};

function property(status: string) {
  return {
    id: 'prop-1',
    title: '3 BHK in Koramangala',
    property_code: 'KOR-1',
    status,
  };
}

function queue(opts: {
  status: string;
  windowOpen: boolean;
  lookupError?: boolean;
}) {
  readListing = () => ({ data: property(opts.status) });
  queues = {
    profiles: [{ data: { full_name: 'Praneeth' } }],
    whatsapp_config: [{ data: { id: 'cfg-1', catalog_id: null } }],
    message_templates: [{ data: [template] }],
    contacts: [{ data: { id: 'c-1', name: 'Yusuf' } }],
    conversations: [{ data: { id: 'conv-1' } }],
    messages: [
      opts.lookupError
        ? { data: null, error: { message: 'refused' } }
        : { data: opts.windowOpen ? { id: 'm-1' } : null },
    ],
  };
}

async function broadcast(
  availabilityNote: boolean,
  overrides: Record<string, unknown> = {}
) {
  const request = new Request('http://localhost/api/whatsapp/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      broadcast_type: 'template',
      template_name: 'property_share',
      template_language: 'en_US',
      property_id: 'prop-1',
      availability_note: availabilityNote,
      recipients: [
        { phone: '919800000001', contact_id: 'c-1', params: ['Yusuf', 'it'] },
      ],
      ...overrides,
    }),
  });
  const response = await POST(request);
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  dispatcherCalls = [];
  listingReads = 0;
});

describe('[PRP-048] availability note on a property broadcast', () => {
  it('follows the template with the note as free text inside the 24-hour window', async () => {
    queue({ status: 'Under Contract', windowOpen: true });
    const { status, body } = await broadcast(true);
    expect(status).toBe(200);
    expect(body.sent).toBe(1);
    expect(body.results[0]).toMatchObject({ status: 'sent', note: 'sent' });
    expect(dispatcherCalls.map((c) => c.kind)).toEqual(['template', 'text']);
    expect(dispatcherCalls[1]).toMatchObject({
      contactId: 'c-1',
      conversationId: 'conv-1',
      senderType: 'agent',
    });
    expect(String(dispatcherCalls[1].text)).toBe(
      'Please note: this property is currently under contract with another buyer, but the deal is not closed yet. Our team will check the latest status with the owner and update you here.'
    );
  });

  it('sends the template alone and says so when the window is closed', async () => {
    queue({ status: 'Off Market', windowOpen: false });
    const { body } = await broadcast(true);
    expect(body.results[0]).toMatchObject({
      status: 'sent',
      note: 'window_closed',
    });
    expect(dispatcherCalls.map((c) => c.kind)).toEqual(['template']);
  });

  it('reports a failed note, not a closed window, when the reply lookup errors', async () => {
    queue({ status: 'Under Contract', windowOpen: true, lookupError: true });
    const { body } = await broadcast(true);
    expect(body.results[0]).toMatchObject({ status: 'sent', note: 'failed' });
    expect(dispatcherCalls.map((c) => c.kind)).toEqual(['template']);
  });

  it('adds nothing when the agent left the note out', async () => {
    queue({ status: 'Under Contract', windowOpen: true });
    const { body } = await broadcast(false);
    expect(body.results[0].note).toBeUndefined();
    expect(dispatcherCalls.map((c) => c.kind)).toEqual(['template']);
  });

  it('adds nothing for a listing that is still Available', async () => {
    queue({ status: 'Available', windowOpen: true });
    const { body } = await broadcast(true);
    expect(body.results[0].note).toBeUndefined();
    expect(dispatcherCalls.map((c) => c.kind)).toEqual(['template']);
  });
});

const PHONES = [1, 2, 3, 4].map((n) => `91980000000${n}`);

function held(listing: object): QueuedResponse {
  return {
    data: { ...listing, moderation_hold_at: '2026-12-30T05:00:00.000Z' },
  };
}

function toFour(opts: { status: string } = { status: 'Available' }) {
  queue({ ...opts, windowOpen: true });
  queues.contacts = PHONES.map((_, i) => ({
    data: { id: `c-${i + 1}`, name: 'Yusuf' },
  }));
  return {
    recipients: PHONES.map((phone, i) => ({
      phone,
      contact_id: `c-${i + 1}`,
      params: ['Yusuf', 'it'],
    })),
  };
}

const sentTo = () => dispatcherCalls.map((call) => call.toPhone);

describe('[SAF-005] a broadcast naming a hidden listing', () => {
  it('is refused with the reason, and reaches nobody', async () => {
    queue({ status: 'Available', windowOpen: true });
    readListing = () => held(property('Available'));
    const { status, body } = await broadcast(false);
    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'LISTING_HIDDEN',
      error: expect.stringContaining('ConvoReal has hidden this listing'),
    });
    expect(dispatcherCalls).toEqual([]);
  });

  const KINDS: [string, Record<string, unknown>, QueuedResponse[]?][] = [
    ['a template', {}],
    [
      'a product card',
      { broadcast_type: 'product', product_retailer_id: 'KOR-1' },
    ],
    ['a greeting', { broadcast_type: 'greeting' }],
    ['a greeting with buttons', { broadcast_type: 'greeting' }, []],
    [
      'a template from the matches list',
      { property_id: undefined, about_property_id: 'prop-1' },
    ],
  ];

  it.each(KINDS)(
    'stops when the hold is placed partway through: %s',
    async (_, kind, templates) => {
      const list = toFour();
      if (templates) queues.message_templates = templates;
      readListing = () =>
        dispatcherCalls.length < 2
          ? { data: property('Available') }
          : held(property('Available'));
      const { status, body } = await broadcast(false, { ...list, ...kind });
      expect(status).toBe(200);
      expect(sentTo()).toEqual(PHONES.slice(0, 2));
      expect(dispatcherCalls[0].kind).toBe(
        templates
          ? 'interactive'
          : kind.broadcast_type === 'product'
            ? 'product'
            : 'template'
      );
      expect(body).toMatchObject({ total: 4, sent: 2, failed: 2 });
      expect(body.results.slice(2)).toEqual(
        PHONES.slice(2).map((phone) => ({
          phone,
          status: 'failed',
          error: expect.stringContaining('ConvoReal has hidden this listing'),
          ...(phone === PHONES[2] ? { isRateLimited: false } : {}),
        }))
      );
    }
  );

  it.each(KINDS)('reaches everyone when there is no hold: %s', async (_, k) => {
    const { body } = await broadcast(false, { ...toFour(), ...k });
    expect(body).toMatchObject({ sent: 4, failed: 0 });
    expect(sentTo()).toEqual(PHONES);
  });

  it('stops asking about the listing once it is hidden', async () => {
    const list = toFour();
    readListing = () =>
      listingReads === 1
        ? { data: property('Available') }
        : held(property('Available'));
    const { body } = await broadcast(false, list);
    expect(body).toMatchObject({ sent: 0, failed: 4 });
    expect(listingReads).toBe(2);
  });

  it('skips one person when the listing cannot be read, and goes on', async () => {
    const list = toFour();
    readListing = () =>
      listingReads === 3
        ? { data: null, error: { message: 'timeout' } }
        : { data: property('Available') };
    const { body } = await broadcast(false, list);
    expect(sentTo()).toEqual([PHONES[0], PHONES[2], PHONES[3]]);
    expect(body.results[1]).toMatchObject({
      status: 'failed',
      error:
        'This listing could not be checked, so it was not sent. Try again.',
    });
  });

  it('stops when the listing is deleted partway through', async () => {
    const list = toFour();
    readListing = () =>
      dispatcherCalls.length === 0
        ? { data: property('Available') }
        : { data: null };
    const { body } = await broadcast(false, list);
    expect(sentTo()).toEqual([PHONES[0]]);
    expect(body.results[3].error).toBe(
      'This listing has been deleted, so it was not sent.'
    );
  });

  it('leaves out the availability note when the hold lands after the card', async () => {
    const list = toFour({ status: 'Under Contract' });
    readListing = () =>
      dispatcherCalls.length === 0
        ? { data: property('Under Contract') }
        : held(property('Under Contract'));
    const { body } = await broadcast(true, list);
    expect(dispatcherCalls.map((call) => call.kind)).toEqual(['template']);
    expect(body.results[0]).toMatchObject({ status: 'sent', note: 'failed' });
    expect(body).toMatchObject({ sent: 1, failed: 3 });
  });

  it.each([
    ['hidden', () => held(property('Available')), 409, 'LISTING_HIDDEN'],
    ['deleted', () => ({ data: null }), 400, undefined],
    ['unreadable', () => ({ error: { message: 'timeout' } }), 503, undefined],
  ])(
    'refuses a matches list send when the listing is %s',
    async (_, read, expected, code) => {
      const list = toFour();
      readListing = read;
      const { status, body } = await broadcast(false, {
        ...list,
        property_id: undefined,
        about_property_id: 'prop-1',
      });
      expect(status).toBe(expected);
      expect(body.code).toBe(code);
      expect(dispatcherCalls).toEqual([]);
    }
  );

  it('does not need a showcase button on a matches list send', async () => {
    const list = toFour();
    queues.message_templates = [{ data: [{ ...template, buttons: null }] }];
    const { status, body } = await broadcast(false, {
      ...list,
      property_id: undefined,
      about_property_id: 'prop-1',
    });
    expect(status).toBe(200);
    expect(body.sent).toBe(4);
  });

  it('checks nothing for a broadcast that names no listing', async () => {
    const list = toFour();
    const { body } = await broadcast(false, {
      ...list,
      property_id: undefined,
    });
    expect(body.sent).toBe(4);
    expect(listingReads).toBe(0);
  });

  it('is told the listing by the matches list', () => {
    const tab = readFileSync(
      'src/components/inventory/property-matches-tab.tsx',
      'utf8'
    );
    const request = tab.slice(tab.indexOf("fetch('/api/whatsapp/broadcast'"));
    expect(request.slice(0, 600)).toContain('about_property_id: property?.id');
  });
});
