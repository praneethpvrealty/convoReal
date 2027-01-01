import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let eventRow: Row;
let tables: Record<string, Row[]>;
let db: ReturnType<typeof memorySupabase>;
const loadEligibleRadarContacts = vi.fn();
const sendWhatsAppMessageAndPersist = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: db,
    accountId: 'account-1',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => db,
}));

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (...args: unknown[]) =>
    sendWhatsAppMessageAndPersist(...args),
}));

const logPropertyShare = vi.fn();
vi.mock('@/lib/whatsapp/share-property-send', () => ({
  logPropertyShare: (...args: unknown[]) => logPropertyShare(...args),
}));

const sendListingFeedbackPrompt = vi.fn();
vi.mock('@/lib/whatsapp/listing-feedback', () => ({
  sendListingFeedbackPrompt: (...args: unknown[]) =>
    sendListingFeedbackPrompt(...args),
}));

vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountBrandImage: async () => null,
  accountBrandName: async () => null,
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () =>
    Response.json({ error: 'rate limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

vi.mock('@/lib/radar/manual-contacts', () => ({
  loadEligibleRadarContacts: (...args: unknown[]) =>
    loadEligibleRadarContacts(...args),
}));

const { POST } = await import('./route');

function request(body: unknown) {
  return new Request('http://localhost/api/radar/send', {
    method: 'POST',
    body: JSON.stringify(body),
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  sendWhatsAppMessageAndPersist.mockResolvedValue({ success: true });
  const recentReply = new Date().toISOString();
  eventRow = {
    id: 'event-1',
    account_id: 'account-1',
    kind: 'new_property',
    property_id: 'property-1',
    contact_id: null,
    matches: [
      { id: 'matched-1', name: 'Matched', score: 90, chips: [] },
      { id: 'matched-2', name: 'Second', score: 85, chips: [] },
    ],
    source: 'internal',
    status: 'new',
    sent_count: 0,
    sent_at: null,
    send_claimed_at: null,
    sent_target_ids: null,
  };
  tables = {
    match_events: [eventRow],
    properties: [
      {
        id: 'property-1',
        account_id: 'account-1',
        title: 'Lake View Plot',
        status: 'Available',
        is_published: true,
        price: 5_000_000,
        images: [],
      },
    ],
    contacts: [
      { id: 'matched-1', account_id: 'account-1', name: 'Matched' },
      { id: 'matched-2', account_id: 'account-1', name: 'Second' },
    ],
    conversations: [
      { id: 'conv-1', account_id: 'account-1', contact_id: 'matched-1' },
      { id: 'conv-2', account_id: 'account-1', contact_id: 'matched-2' },
    ],
    messages: [
      {
        conversation_id: 'conv-1',
        sender_type: 'customer',
        created_at: recentReply,
      },
      {
        conversation_id: 'conv-2',
        sender_type: 'customer',
        created_at: recentReply,
      },
    ],
    message_templates: [],
  };
  db = memorySupabase(tables);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function recipients() {
  return sendWhatsAppMessageAndPersist.mock.calls.map(
    ([args]) => (args as { contactId: string }).contactId
  );
}

describe('POST /api/radar/send manual recipients', () => {
  it('rejects a widened target unless the client identifies it as manually added', async () => {
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'extra-1'] })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'One or more selected targets are not part of this alert',
    });
    expect(loadEligibleRadarContacts).not.toHaveBeenCalled();
  });

  it('rejects manually added recipients for buyer-update events', async () => {
    Object.assign(eventRow, {
      kind: 'buyer_updated',
      property_id: null,
      contact_id: 'contact-1',
    });
    const response = await POST(
      request({
        eventId: 'event-1',
        targetIds: ['extra-1'],
        manualContactIds: ['extra-1'],
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'Contacts can only be added to new listing alerts',
    });
  });

  it('revalidates lifecycle and consent eligibility at send time', async () => {
    loadEligibleRadarContacts.mockResolvedValue([]);
    const response = await POST(
      request({
        eventId: 'event-1',
        targetIds: ['extra-1'],
        manualContactIds: ['extra-1'],
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'One or more added contacts are no longer eligible for alerts',
    });
    expect(loadEligibleRadarContacts).toHaveBeenCalledWith(
      expect.anything(),
      'account-1',
      { ids: ['extra-1'], limit: 1 }
    );
  });
});

describe('[RDR-002] POST /api/radar/send on a listing that is not live', () => {
  it.each([
    ['under contract', { status: 'Under Contract' }],
    ['sold', { status: 'Sold' }],
    ['unpublished', { is_published: false }],
  ])(
    'refuses to alert anyone about a listing that is %s',
    async (_label, patch) => {
      Object.assign(tables.properties[0] as Record<string, unknown>, patch);
      const res = await POST(
        request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
      );
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('LISTING_UNAVAILABLE');
      expect(recipients()).toEqual([]);
      expect(eventRow.sent_count).toBe(0);
    }
  );
});

describe('[RDR-002] POST /api/radar/send for a buyer update', () => {
  beforeEach(() => {
    Object.assign(eventRow, {
      kind: 'buyer_updated',
      property_id: null,
      contact_id: 'matched-1',
      matches: [
        { id: 'property-1', name: 'Lake View Plot', score: 90, chips: [] },
        { id: 'property-2', name: 'Sold Plot', score: 85, chips: [] },
      ],
    });
    tables.properties.push({
      id: 'property-2',
      account_id: 'account-1',
      title: 'Sold Plot',
      status: 'Sold',
      is_published: true,
      price: 7_000_000,
      images: [],
    });
  });

  it('sends only the listings that are still live', async () => {
    const res = await POST(
      request({ eventId: 'event-1', targetIds: ['property-1', 'property-2'] })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results.map((r: { id: string }) => r.id)).toEqual([
      'property-1',
    ]);
    expect(recipients()).toEqual(['matched-1']);
  });

  it('refuses when every selected listing has left the market', async () => {
    const res = await POST(
      request({ eventId: 'event-1', targetIds: ['property-2'] })
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('LISTING_UNAVAILABLE');
    expect(recipients()).toEqual([]);
  });
});

describe('[SAF-005] POST /api/radar/send on a listing hidden while it goes out', () => {
  const HIDDEN =
    'ConvoReal has hidden this listing after a report, so it cannot be sent. Contact support to ask for a review.';
  const GONE = 'This listing has been deleted, so it was not sent.';
  const UNREAD =
    'This listing could not be checked, so it was not sent. Try again.';
  const TEMPLATE = {
    id: 'tpl-1',
    account_id: 'account-1',
    name: 'new_property_alert',
    status: 'APPROVED',
    category: 'UTILITY',
    language: 'en_US',
    body_text: 'Hi {{1}}! New listing: {{2}} — {{3}} at {{4}}.',
    buttons: [],
  };
  const IDS = ['matched-1', 'matched-2', 'matched-3'];
  const hide = (row = tables.properties[0]) => {
    row.moderation_hold_at = '2026-12-30T05:00:00.000Z';
  };
  const kinds = () =>
    sendWhatsAppMessageAndPersist.mock.calls.map(
      ([args]) => (args as { kind: string }).kind
    );
  const afterSend = (count: number, act: () => void) => {
    sendWhatsAppMessageAndPersist.mockImplementation(async () => {
      if (sendWhatsAppMessageAndPersist.mock.calls.length === count) act();
      return { success: true };
    });
  };
  const failReads = (times: number) => {
    const from = db.from;
    let left = times;
    db.from = ((table: string) => {
      const query = from(table);
      if (table !== 'properties') return query;
      const { select } = query;
      query.select = (columns, options) => {
        const asked = select(columns, options);
        if (columns === 'moderation_hold_at' && left > 0) {
          left -= 1;
          asked.maybeSingle = (async () => ({
            data: null,
            error: { message: 'invented outage' },
          })) as unknown as typeof asked.maybeSingle;
        }
        return asked;
      };
      return query;
    }) as typeof from;
  };
  const alert = async (targetIds = IDS) => {
    const res = await POST(request({ eventId: 'event-1', targetIds }));
    return { status: res.status, body: await res.json() };
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    tables.properties[0].images = ['https://cdn.example.com/plot.jpg'];
    (eventRow.matches as Row[]).push({
      id: 'matched-3',
      name: 'Third',
      score: 80,
      chips: [],
    });
    tables.contacts.push({
      id: 'matched-3',
      account_id: 'account-1',
      name: 'Third',
    });
    tables.conversations.push({
      id: 'conv-3',
      account_id: 'account-1',
      contact_id: 'matched-3',
    });
    tables.messages.push({
      conversation_id: 'conv-3',
      sender_type: 'customer',
      created_at: new Date().toISOString(),
    });
  });

  it('sends everyone the photo, the details and the prompt when nothing changes', async () => {
    const { status, body } = await alert();
    expect(status).toBe(200);
    expect(body).toMatchObject({ sent: 3, failed: 0 });
    expect(kinds()).toEqual([
      'media',
      'text',
      'media',
      'text',
      'media',
      'text',
    ]);
    expect(sendListingFeedbackPrompt).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['hidden', () => hide(), HIDDEN],
    [
      'deleted',
      () => {
        tables.properties.length = 0;
      },
      GONE,
    ],
  ])(
    'sends nobody else the alert once the listing is %s, and leaves them unrecorded',
    async (_how, act, reason) => {
      afterSend(2, act);
      const { status, body } = await alert();
      expect(status).toBe(200);
      expect(body.results).toEqual([
        { id: 'matched-1', status: 'sent', channel: 'freeform' },
        { id: 'matched-2', status: 'failed', error: reason },
        { id: 'matched-3', status: 'failed', error: reason },
      ]);
      expect(recipients()).toEqual(['matched-1', 'matched-1']);
      expect(sendListingFeedbackPrompt).not.toHaveBeenCalled();
      expect(logPropertyShare).toHaveBeenCalledTimes(1);
      expect(eventRow).toMatchObject({
        sent_count: 1,
        send_claimed_at: null,
        sent_target_ids: ['matched-1'],
      });
    }
  );

  it('gives the reason to everyone left, even one who would need the template', async () => {
    tables.messages.pop();
    afterSend(2, () => hide());
    const { body } = await alert();
    expect(body).toMatchObject({ sent: 1, templateMissing: 0, failed: 2 });
    expect(body.results[2]).toEqual({
      id: 'matched-3',
      status: 'failed',
      error: HIDDEN,
    });
  });

  it('stops after the photo, and keeps that person recorded', async () => {
    afterSend(3, () => hide());
    const { body } = await alert();
    expect(body.results.map((r: Row) => [r.id, r.status])).toEqual([
      ['matched-1', 'sent'],
      ['matched-2', 'failed'],
      ['matched-3', 'failed'],
    ]);
    expect(kinds()).toEqual(['media', 'text', 'media']);
    expect(eventRow.sent_target_ids).toEqual(['matched-1', 'matched-2']);
  });

  it('reports the one photo that went rather than claiming nothing was sent', async () => {
    afterSend(1, () => hide());
    const { status, body } = await alert(['matched-1']);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      sent: 0,
      failed: 1,
      results: [{ id: 'matched-1', status: 'failed', error: HIDDEN }],
    });
    expect(kinds()).toEqual(['media']);
    expect(logPropertyShare).not.toHaveBeenCalled();
  });

  it('refuses the whole alert when the hold lands before the first message', async () => {
    const from = db.from;
    db.from = ((table: string) => {
      if (table === 'conversations') hide();
      return from(table);
    }) as typeof from;
    const { status, body } = await alert();
    expect(status).toBe(409);
    expect(body.code).toBe('LISTING_UNAVAILABLE');
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(eventRow).toMatchObject({
      status: 'new',
      sent_count: 0,
      send_claimed_at: null,
    });
    expect(eventRow.sent_target_ids ?? []).toEqual([]);
  });

  it('checks the hold before the approved template too', async () => {
    tables.messages.length = 0;
    tables.message_templates.push({ ...TEMPLATE });
    const open = await alert(['matched-1']);
    expect(open.body).toMatchObject({ sent: 1, sentViaTemplate: 1 });

    afterSend(2, () => hide());
    const { body } = await alert(['matched-2', 'matched-3']);
    expect(body.results).toEqual([
      { id: 'matched-2', status: 'sent', channel: 'template' },
      { id: 'matched-3', status: 'failed', error: HIDDEN },
    ]);
    expect(kinds()).toEqual(['template', 'template']);
  });

  it('skips only the person whose check could not be read', async () => {
    failReads(1);
    const { body } = await alert();
    expect(body.results.map((r: Row) => [r.id, r.status, r.error])).toEqual([
      ['matched-1', 'failed', UNREAD],
      ['matched-2', 'sent', undefined],
      ['matched-3', 'sent', undefined],
    ]);
    expect(recipients()).not.toContain('matched-1');
    expect(eventRow.sent_target_ids).toEqual(['matched-2', 'matched-3']);
  });

  it('reports failures, not an unavailable listing, when no check could be read', async () => {
    failReads(9);
    const { status, body } = await alert();
    expect(status).toBe(200);
    expect(body).toMatchObject({ sent: 0, failed: 3 });
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('keeps sending a buyer the other listings when one of them is hidden', async () => {
    Object.assign(eventRow, {
      kind: 'buyer_updated',
      property_id: null,
      contact_id: 'matched-1',
      matches: ['property-1', 'property-2', 'property-3'].map((id) => ({
        id,
        name: id,
        score: 90,
        chips: [],
      })),
    });
    for (const id of ['property-2', 'property-3'])
      tables.properties.push({
        ...tables.properties[0],
        id,
        title: id === 'property-2' ? 'Hidden Plot' : 'Hill View Plot',
      });
    afterSend(2, () => hide(tables.properties[1]));
    const { body } = await alert(['property-1', 'property-2', 'property-3']);
    expect(body.results.map((r: Row) => [r.id, r.status, r.error])).toEqual([
      ['property-1', 'sent', undefined],
      ['property-2', 'failed', HIDDEN],
      ['property-3', 'sent', undefined],
    ]);
    expect(
      JSON.stringify(sendWhatsAppMessageAndPersist.mock.calls)
    ).not.toContain('Hidden Plot');
  });
});

describe('POST /api/radar/send claim', () => {
  it('[RDR-001] claims the event, sends, then marks it sent and releases the claim', async () => {
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 1, failed: 0 });
    expect(recipients()).toEqual(['matched-1']);
    expect(eventRow).toMatchObject({
      status: 'sent',
      sent_count: 1,
      send_claimed_at: null,
      sent_target_ids: ['matched-1'],
    });
  });

  it('[RDR-001] refuses a second send while the first is still going out and sends nothing', async () => {
    const meta = deferred<{ success: boolean }>();
    sendWhatsAppMessageAndPersist.mockReturnValueOnce(meta.promise);

    const first = POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );
    await vi.waitFor(() =>
      expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledTimes(1)
    );
    expect(eventRow.send_claimed_at).toEqual(expect.any(String));

    const second = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({
      error: 'This alert is already being sent.',
      code: 'SEND_IN_PROGRESS',
    });
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledTimes(1);

    meta.resolve({ success: true });
    expect((await first).status).toBe(200);
    expect(recipients()).toEqual(['matched-1']);
    expect(eventRow.status).toBe('sent');
  });

  it('[RDR-001] refuses to send an event that already went out', async () => {
    await POST(request({ eventId: 'event-1', targetIds: ['matched-1'] }));
    const again = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'ALREADY_SENT' });
    expect(recipients()).toEqual(['matched-1']);
    expect(eventRow.sent_count).toBe(1);
  });

  it('[RDR-001] sends a later batch only to recipients who do not have the alert yet', async () => {
    await POST(request({ eventId: 'event-1', targetIds: ['matched-1'] }));
    const later = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );

    expect(later.status).toBe(200);
    expect(await later.json()).toMatchObject({ sent: 1 });
    expect(recipients()).toEqual(['matched-1', 'matched-2']);
    expect(eventRow).toMatchObject({
      status: 'sent',
      sent_count: 2,
      sent_target_ids: ['matched-1', 'matched-2'],
    });
  });

  it('[RDR-001] refuses an event sent before recipients were recorded', async () => {
    Object.assign(eventRow, { status: 'sent', sent_count: 1 });
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'ALREADY_SENT' });
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(eventRow.send_claimed_at).toBeNull();
  });

  it('[RDR-001] releases the claim when nothing was delivered so the card can be retried', async () => {
    sendWhatsAppMessageAndPersist.mockResolvedValueOnce({
      success: false,
      error: 'Meta rejected the message',
    });
    const failed = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(failed.status).toBe(200);
    expect(await failed.json()).toMatchObject({ sent: 0, failed: 1 });
    expect(eventRow).toMatchObject({ status: 'new', send_claimed_at: null });

    const retry = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );
    expect(retry.status).toBe(200);
    expect(recipients()).toEqual(['matched-1', 'matched-1']);
    expect(eventRow.status).toBe('sent');
  });

  it('[RDR-001] records each recipient before its alert goes out', async () => {
    const seen: unknown[] = [];
    sendWhatsAppMessageAndPersist.mockImplementation(async () => {
      seen.push([...((eventRow.sent_target_ids as string[]) ?? [])]);
      return { success: true };
    });
    await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );

    expect(seen).toEqual([['matched-1'], ['matched-1', 'matched-2']]);
  });

  it('[RDR-001] never resends to a recipient whose send died mid-flight', async () => {
    sendWhatsAppMessageAndPersist.mockRejectedValueOnce(new Error('boom'));
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(response.status).toBe(500);
    expect(eventRow).toMatchObject({
      send_claimed_at: null,
      sent_target_ids: ['matched-1'],
    });
    sendWhatsAppMessageAndPersist.mockClear();
    const retry = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );
    expect(retry.status).toBe(409);
    expect(recipients()).toEqual([]);
  });

  it('[RDR-001] keeps a recipient recorded when a failed send may have reached Meta', async () => {
    sendWhatsAppMessageAndPersist.mockResolvedValueOnce({
      success: false,
      error: 'Sent to Meta but DB insert failed',
      reachedMeta: true,
    });
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(await response.json()).toMatchObject({
      sent: 0,
      failed: 1,
      results: [{ id: 'matched-1', status: 'failed' }],
    });
    expect(eventRow).toMatchObject({
      send_claimed_at: null,
      sent_target_ids: ['matched-1'],
    });
    sendWhatsAppMessageAndPersist.mockClear();
    const retry = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );
    expect(retry.status).toBe(409);
    expect(recipients()).toEqual([]);
  });

  it('[RDR-001] keeps a recipient recorded when the photo went out but the details failed', async () => {
    (tables.properties[0] as { images: string[] }).images = [
      'https://cdn.example.com/plot.jpg',
    ];
    sendWhatsAppMessageAndPersist
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, error: 'Meta refused' });
    await POST(request({ eventId: 'event-1', targetIds: ['matched-1'] }));

    expect(eventRow.sent_target_ids).toEqual(['matched-1']);
    sendWhatsAppMessageAndPersist.mockClear();
    const retry = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );
    expect(retry.status).toBe(409);
    expect(recipients()).toEqual([]);
  });

  it('[RDR-001] keeps what was delivered when a later target throws', async () => {
    sendWhatsAppMessageAndPersist
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(new Error('boom'));
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );

    expect(response.status).toBe(500);
    expect(eventRow).toMatchObject({
      status: 'sent',
      sent_count: 1,
      send_claimed_at: null,
      sent_target_ids: ['matched-1', 'matched-2'],
    });
  });

  it('[RDR-001] counts on from the total current at the claim', async () => {
    Object.assign(eventRow, {
      status: 'sent',
      sent_count: 2,
      sent_target_ids: ['matched-1'],
    });
    await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );

    expect(eventRow).toMatchObject({ sent_count: 3 });
  });

  it('[RDR-001] skips recipients who already have the alert when a stale claim is retried', async () => {
    Object.assign(eventRow, {
      send_claimed_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      sent_target_ids: ['matched-1'],
    });
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1', 'matched-2'] })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 1 });
    expect(recipients()).toEqual(['matched-2']);
    expect(eventRow).toMatchObject({
      status: 'sent',
      sent_count: 1,
      send_claimed_at: null,
      sent_target_ids: ['matched-1', 'matched-2'],
    });
  });

  it('[RDR-001] answers already sent when a stale claim had reached every selected recipient', async () => {
    Object.assign(eventRow, {
      send_claimed_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      sent_target_ids: ['matched-1'],
    });
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'ALREADY_SENT' });
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(eventRow).toMatchObject({ status: 'sent', send_claimed_at: null });
  });

  it('[RDR-001] refuses while another send holds a live claim', async () => {
    eventRow.send_claimed_at = new Date(Date.now() - 60_000).toISOString();
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'] })
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'SEND_IN_PROGRESS' });
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('[RDR-001] lets Send again resend an event that already went out', async () => {
    Object.assign(eventRow, {
      status: 'sent',
      sent_count: 1,
      sent_target_ids: ['matched-1'],
    });
    const response = await POST(
      request({ eventId: 'event-1', targetIds: ['matched-1'], resend: true })
    );

    expect(response.status).toBe(200);
    expect(recipients()).toEqual(['matched-1']);
    expect(eventRow).toMatchObject({
      status: 'sent',
      sent_count: 2,
      send_claimed_at: null,
    });
  });
});
