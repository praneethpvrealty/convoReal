import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendWhatsAppMessageAndPersist = vi.fn();
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (...args: unknown[]) =>
    sendWhatsAppMessageAndPersist(...args),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendInteractiveButtons: vi.fn(async () => ({ messageId: 'wamid.1' })),
}));
const createNotification = vi.fn();
vi.mock('@/lib/notifications/create', () => ({
  createNotification: (...args: unknown[]) => createNotification(...args),
}));
const syncContactPreferences = vi.fn(async () => ({ status: 'updated' }));
vi.mock('@/lib/contacts/preference-sync', () => ({
  syncContactPreferences: (...args: unknown[]) =>
    syncContactPreferences(...(args as [])),
}));
const ensureJourneyItem = vi.fn();
vi.mock('@/lib/journey/capture-server', () => ({
  ensureJourneyItem: (...args: unknown[]) => ensureJourneyItem(...args),
  loadJourneyStages: vi.fn(async () => [
    { id: 'stage-new', name: 'New Inquiry', position: 0 },
  ]),
}));

const quiet = vi.fn();
vi.mock('@/lib/notifications/quiet-hours', () => ({
  resolveQuietPeriod: () => quiet(),
}));

const handleSoldReport = vi.fn();
const handleEnquiryClose = vi.fn();
vi.mock('@/lib/whatsapp/enquiry-close', () => ({
  handleSoldReport: (...args: unknown[]) => handleSoldReport(...args),
  handleEnquiryClose: (...args: unknown[]) => handleEnquiryClose(...args),
}));

const {
  CHECKBACK_ALT_PROMPT,
  buildCheckBackConfirmBody,
  buildCheckBackConfirmButtons,
  captureTypedCheckBack,
  handleCheckBackConfirmReply,
  handleInboxCheckinReply,
  offerFollowUpCall,
  parseCheckBackConfirmReplyId,
  statesNewRequirement,
} = await import('./client-response');

const NOW = new Date(2026, 8, 29, 18, 28);
const PROPERTY_TITLE =
  '2450 Sqft South facing residential plot for sale in Vijaya Bank Layout';

const CHECKIN_TEMPLATE_TEXT =
  'Hi Ramanathan, this is a check-in on your property enquiry with Aryavarta Ventures:\n\n' +
  `Property: #493, ${PROPERTY_TITLE}, bannerghatta Road, Bilekahalli, Bengaluru\n\n` +
  'We have had no update from you on this listing, so your enquiry is still open against it.';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let writes: Array<{ table: string; op: string; row: Row }>;

function makeDb() {
  return {
    from(table: string) {
      const result = () => ({ data: tables[table] ?? [], error: null });
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of [
        'select',
        'eq',
        'in',
        'is',
        'not',
        'order',
        'limit',
        'gte',
      ])
        builder[m] = chain;
      builder.insert = (row: Row) => {
        writes.push({ table, op: 'insert', row });
        return builder;
      };
      builder.update = (row: Row) => {
        writes.push({ table, op: 'update', row });
        return builder;
      };
      builder.or = (expr: string) => {
        orFilters.push({ table, expr });
        return builder;
      };
      builder.maybeSingle = async () => ({
        data: (tables[table] ?? [])[0] ?? null,
        error: null,
      });
      builder.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(result()).then(resolve);
      return builder;
    },
  } as never;
}

const contact = { id: 'c-1', name: 'Ramanathan' };
let orFilters: Array<{ table: string; expr: string }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  writes = [];
  orFilters = [];
  tables = {
    journey_items: [
      {
        id: 'item-1',
        contact_id: 'c-1',
        property_id: 'p-1',
        stage_id: 'stage-new',
        status: 'active',
      },
    ],
    properties: [
      { id: 'p-1', title: PROPERTY_TITLE, property_code: 'PROP-1000' },
    ],
    journey_stages: [
      { id: 'stage-new', name: 'New Inquiry', position: 0 },
      { id: 'stage-qualified', name: 'Qualified', position: 1 },
    ],
    todos: [],
  };
  sendWhatsAppMessageAndPersist.mockReset();
  sendWhatsAppMessageAndPersist.mockResolvedValue({ success: true });
  quiet.mockReset();
  quiet.mockResolvedValue({ isQuiet: false, deliverAt: null });
  createNotification.mockReset();
  handleSoldReport.mockReset();
  handleEnquiryClose.mockReset();
  ensureJourneyItem.mockReset();
  ensureJourneyItem.mockResolvedValue({
    id: 'item-1',
    stage_id: 'stage-new',
    status: 'active',
  });
});

function todoWrite() {
  return writes.find((w) => w.table === 'todos' && w.op === 'insert')?.row;
}

describe('[JRN-015] confirming a typed check-back date', () => {
  it('asks to check back in a week, naming the date, with two buttons', () => {
    const due = new Date(2026, 9, 6, 23, 59);
    expect(
      buildCheckBackConfirmBody({ contactName: 'Ramanathan K', due, now: NOW })
    ).toBe(
      '👍 Noted, Ramanathan — shall I check back with you in a week, on *Tuesday, 6 October*?'
    );
    const buttons = buildCheckBackConfirmButtons(due);
    expect(buttons).toEqual([
      { id: 'jcd_ok:2026-10-06', title: 'Yes, 6 Oct' },
      { id: 'jcd_alt', title: 'Another date' },
    ]);
    for (const b of buttons) expect(b.title.length).toBeLessThanOrEqual(20);
  });

  it('round-trips the confirm ids and rejects foreign ones', () => {
    const parsed = parseCheckBackConfirmReplyId('jcd_ok:2026-10-06');
    expect(parsed).toMatchObject({ confirmed: true });
    expect(parsed && parsed.confirmed && parsed.due.getDate()).toBe(6);
    expect(parseCheckBackConfirmReplyId('jcd_alt')).toEqual({
      confirmed: false,
    });
    expect(parseCheckBackConfirmReplyId('jcd_ok:2026-02-31')).toBeNull();
    expect(parseCheckBackConfirmReplyId('jfu_2d:item-1')).toBeNull();
  });
});

describe('[JRN-015] captureTypedCheckBack', () => {
  it('files the reminder for "wait for a week" and asks the client to confirm', async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'You need to wait for a week',
      previousBotText:
        'Hi Ramanathan, noted your update.\n\nWhen should we check back with you?',
      now: NOW,
    });

    expect(reply?.text).toContain('in a week, on *Tuesday, 6 October*');
    expect(reply?.buttons?.[0].id).toBe('jcd_ok:2026-10-06');

    const todo = todoWrite();
    expect(todo).toMatchObject({
      account_id: 'acc-1',
      contact_id: 'c-1',
      property_id: 'p-1',
      source: 'system',
      completed: false,
    });
    expect(new Date(todo!.due_date as string).getDate()).toBe(6);
    expect(
      writes.find((w) => w.table === 'journey_items' && w.op === 'update')?.row
    ).toMatchObject({
      planned_at: '2026-10-06',
      planned_stage_id: 'stage-qualified',
    });
    expect(
      writes.find((w) => w.table === 'contacts' && w.op === 'update')?.row
    ).toHaveProperty('pitch_quiet_until');
    expect(
      writes.find((w) => w.table === 'journey_events')?.row.reason
    ).toContain('6 Oct 2026');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'owner-1', entityId: 'c-1' })
    );
  });

  it("[JRN-026] picks the item behind a bare timeline answer by the client's own reply, never by a lead-interest tap", async () => {
    tables.journey_items = [
      ...tables.journey_items,
      {
        id: 'item-2',
        contact_id: 'c-1',
        property_id: 'p-2',
        stage_id: 'stage-new',
        status: 'active',
        hidden: true,
      },
    ];
    tables.journey_events = [{ item_id: 'item-1', created_at: NOW }];
    await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'in 10 days',
      previousBotText: 'When should we check back with you?',
      now: NOW,
    });
    expect(orFilters).toContainEqual({
      table: 'journey_events',
      expr: 'dedupe_key.is.null,dedupe_key.not.like.lead_interest:*',
    });
    expect(todoWrite()).toMatchObject({ property_id: 'p-1' });
  });

  it('moves the open reminder instead of adding a second one', async () => {
    tables.todos = [{ id: 'todo-1' }];
    await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'in 10 days',
      previousBotText: 'When should we check back with you?',
      now: NOW,
    });
    expect(todoWrite()).toBeUndefined();
    expect(writes.some((w) => w.table === 'todos' && w.op === 'update')).toBe(
      true
    );
  });

  it('acknowledges a replacement date without asking again', async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: '15 October',
      previousBotText: CHECKBACK_ALT_PROMPT,
      now: NOW,
    });
    expect(reply).toEqual({
      text: "📅 Done — we'll check back with you on 15 October.",
    });
    expect(todoWrite()).toBeDefined();
  });

  it('files no reminder when no date was named', async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'will let you know',
      previousBotText: 'When should we check back with you?',
      now: NOW,
    });
    expect(reply?.buttons).toBeUndefined();
    expect(todoWrite()).toBeUndefined();
  });

  it('leaves a callback request to the handover', async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'Please call me',
      previousBotText: 'When should we check back with you?',
      now: NOW,
    });
    expect(reply).toBeNull();
    expect(writes).toEqual([
      {
        table: 'journey_events',
        op: 'insert',
        row: {
          account_id: 'acc-1',
          item_id: 'item-1',
          event_type: 'client_response',
          reason: 'Please call me',
        },
      },
    ]);
    expect(todoWrite()).toBeUndefined();
  });

  it("still dates a reply where the client says they'll call back", async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: "I'll call back in a week",
      previousBotText: 'When should we check back with you?',
      now: NOW,
    });
    expect(reply?.buttons?.[0].id).toBe('jcd_ok:2026-10-06');
  });

  it('ignores replies to anything but the timeline question', async () => {
    const reply = await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact,
      text: 'in a week',
      previousBotText: 'Here are three new listings',
      now: NOW,
    });
    expect(reply).toBeNull();
    expect(writes).toEqual([]);
  });
});

describe('[JRN-015] the confirm taps', () => {
  const args = {
    db: makeDb(),
    accountId: 'acc-1',
    ownerUserId: 'owner-1',
    contact: { ...contact, phone: '919800000000' },
    conversationId: 'conv-1',
  };

  it('acknowledges the date on yes', async () => {
    expect(
      await handleCheckBackConfirmReply({
        ...args,
        replyId: 'jcd_ok:2026-10-06',
      })
    ).toBe(true);
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "📅 Done — we'll check back with you on 6 October.",
      })
    );
  });

  it('asks for another date', async () => {
    expect(
      await handleCheckBackConfirmReply({ ...args, replyId: 'jcd_alt' })
    ).toBe(true);
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({ text: CHECKBACK_ALT_PROMPT })
    );
    expect(CHECKBACK_ALT_PROMPT).toMatch(/when should we check back with you/i);
  });

  it('leaves other ids alone', async () => {
    expect(
      await handleCheckBackConfirmReply({ ...args, replyId: 'jfu_2d:item-1' })
    ).toBe(false);
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });
});

describe('[JRN-015] a typed reply to the check-in template', () => {
  it('is logged on the journey, files the reminder and asks to confirm the date', async () => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];

    const outcome = await handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText: 'You need to wait for a week',
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

    expect(outcome).toBe('logged_and_asked');
    expect(
      writes.some(
        (w) =>
          w.table === 'journey_events' &&
          w.row.reason === 'You need to wait for a week'
      )
    ).toBe(true);
    expect(todoWrite()).toMatchObject({
      contact_id: 'c-1',
      property_id: 'p-1',
    });
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'interactive',
        interactiveType: 'buttons',
        interactiveBody: expect.stringContaining(
          'in a week, on *Tuesday, 6 October*'
        ),
        interactiveButtons: buildCheckBackConfirmButtons(new Date(2026, 9, 6)),
      })
    );
  });

  it('leaves a callback request to the handover instead of asking when to check back', async () => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];

    const outcome = await handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText: 'Please call me',
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

    expect(outcome).toBe('logged');
    expect(
      writes.some(
        (w) => w.table === 'journey_events' && w.row.reason === 'Please call me'
      )
    ).toBe(true);
    expect(todoWrite()).toBeUndefined();
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('spots a callback request past the stored note limit', async () => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];

    const outcome = await handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText: `${'We are still discussing it at home. '.repeat(9)}Please call me`,
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

    expect(outcome).toBe('logged');
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('still recognises an unrelated last message as not a check-in', async () => {
    tables.messages = [
      {
        content_text: 'Here are three new listings',
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: null,
      },
    ];
    const outcome = await handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText: 'Out of town',
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });
    expect(outcome).toBe('not_checkin');
  });
});

describe('[JRN-019] a requirement typed in reply to the check-in', () => {
  beforeEach(() => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];
    tables.whatsapp_config = [{ auto_qualify_leads: true }];
    tables.contacts = [{ requirement_active: true, classification: 'Buyer' }];
  });

  const reply = (responseText: string) =>
    handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText,
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

  it('is left for requirement matching, not logged against the checked-in listing', async () => {
    const outcome = await reply('Hsr layout 30x40 north and east facing only');

    expect(outcome).toBe('not_checkin');
    expect(writes).toEqual([]);
    expect(ensureJourneyItem).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it.each([
    'Hsr layout 30x40 north and east facing only',
    'I need a villa available next week',
    '2 BHK in Whitefield under 90 lakh',
    "I can't wait; I need a 2 BHK next week",
    'Can you show me a 2 BHK in Whitefield?',
    'Any villa under 2 crore?',
    'Would it be possible to find a villa under 2 crore?',
    'Can you find a villa that is under 2 crore?',
    'No need to check back; I need a villa next week',
    "Don't call me back next week, just send 30x40 plots in HSR",
    'Not interested in this plot; I need a villa under 2 crore',
  ])('reads %j as a new requirement', (text) => {
    expect(statesNewRequirement(text)).toBe(true);
  });

  it.each([
    'not interested in this plot',
    'Not interested, the plot is too far',
    'Does this villa have clear title?',
    'Check back in a week, need a 30x40 plot',
    'You need to wait for a week',
    'Wait for 2 weeks, then share 30x40 plots',
    'Is the plot east facing?',
    'Is it a corner plot?',
    'Does this office have parking?',
    'Can it be used as an office?',
    'Is the warehouse on the main road?',
    'Call me after a week, I need a 30x40 plot',
    'Ping me next week about 2 BHK flats',
    'Ok thanks',
  ])('does not read %j as a new requirement', (text) => {
    expect(statesNewRequirement(text)).toBe(false);
  });

  it('still logs a question about the listing on its journey', async () => {
    const outcome = await reply('Does this plot have clear title?');

    expect(outcome).not.toBe('not_checkin');
    expect(
      writes.some(
        (w) =>
          w.table === 'journey_events' &&
          w.row.reason === 'Does this plot have clear title?'
      )
    ).toBe(true);
  });

  it('files the requirement itself when qualification will not take it', async () => {
    tables.whatsapp_config = [{ auto_qualify_leads: false }];
    const outcome = await reply('Hsr layout 30x40 north and east facing only');

    expect(outcome).toBe('not_checkin');
    expect(
      writes.find((w) => w.table === 'contacts' && w.op === 'update')?.row
    ).toEqual({ requirements: 'Hsr layout 30x40 north and east facing only' });
    expect(syncContactPreferences).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'c-1'
    );
    expect(writes.some((w) => w.table === 'journey_events')).toBe(false);
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('still files the check-back when the reply also names a date', async () => {
    const outcome = await reply('Check back in a week, need a 30x40 plot');

    expect(outcome).toBe('logged_and_asked');
    expect(todoWrite()).toMatchObject({
      contact_id: 'c-1',
      property_id: 'p-1',
    });
  });
});

describe('[JRN-023] a typed answer that ends, rejects or puzzles the check-in', () => {
  beforeEach(() => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];
    tables.contacts = [
      {
        assigned_agent_id: 'agent-7',
        buyer_alerts_consent: 'pending',
        last_inquired_property_id: 'p-1',
      },
    ];
    tables.properties = [
      {
        id: 'p-1',
        title: PROPERTY_TITLE,
        property_code: 'PROP-1306',
        status: 'Available',
        is_published: true,
        user_id: 'lister-1',
      },
    ];
  });

  const reply = (responseText: string) =>
    handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText,
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

  const loggedOnJourney = (text: string) =>
    writes.some((w) => w.table === 'journey_events' && w.row.reason === text);

  it('closes the enquiry on "You said its already sold" instead of asking when to check back', async () => {
    const outcome = await reply('You said its already sold');

    expect(outcome).toBe('handled');
    expect(loggedOnJourney('You said its already sold')).toBe(true);
    expect(handleSoldReport).toHaveBeenCalledWith(
      expect.objectContaining({
        contact: expect.objectContaining({
          id: 'c-1',
          assigned_agent_id: 'agent-7',
        }),
        conversationId: 'conv-1',
        property: expect.objectContaining({ id: 'p-1', status: 'Available' }),
        reportText: 'You said its already sold',
      })
    );
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(todoWrite()).toBeUndefined();
  });

  it('closes the checked-in listing when the client types that they want it closed', async () => {
    const outcome = await reply('Please close my enquiry');

    expect(outcome).toBe('handled');
    expect(handleEnquiryClose).toHaveBeenCalledWith(
      expect.objectContaining({
        contact: expect.objectContaining({
          id: 'c-1',
          buyer_alerts_consent: 'pending',
        }),
        property: expect.objectContaining({ id: 'p-1' }),
      })
    );
    expect(handleSoldReport).not.toHaveBeenCalled();
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it.each([
    'Can you close my enquiry?',
    'We already bought a flat in Whitefield',
  ])(
    'closes on %j rather than treating it as a question or a new requirement',
    async (text) => {
      tables.whatsapp_config = [{ auto_qualify_leads: true }];
      const outcome = await reply(text);

      expect(outcome).toBe('handled');
      expect(handleEnquiryClose).toHaveBeenCalledWith(
        expect.objectContaining({
          property: expect.objectContaining({ id: 'p-1' }),
        })
      );
      expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    }
  );

  it('reads "Plot already sold" as the listing gone, not a new requirement', async () => {
    tables.whatsapp_config = [{ auto_qualify_leads: true }];
    const outcome = await reply('Plot already sold');

    expect(outcome).toBe('handled');
    expect(handleSoldReport).toHaveBeenCalledWith(
      expect.objectContaining({
        property: expect.objectContaining({ id: 'p-1' }),
      })
    );
  });

  it('leaves a sold report to the agent when the check-in matches more than one listing', async () => {
    tables.properties = [
      ...tables.properties,
      {
        id: 'p-2',
        title: PROPERTY_TITLE,
        property_code: 'PROP-1307',
        status: 'Available',
        is_published: true,
        user_id: 'lister-1',
      },
    ];
    const outcome = await reply('You said its already sold');

    expect(outcome).toBe('handled');
    expect(handleSoldReport).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('needs a reply'),
      })
    );
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('answers "It is not already sold" as a reply, never as the listing gone', async () => {
    const outcome = await reply('It is not already sold');
    expect(outcome).not.toBe('not_checkin');
    expect(handleSoldReport).not.toHaveBeenCalled();
    expect(handleEnquiryClose).not.toHaveBeenCalled();
  });

  it('leaves a rejection of the listing to the factor prompt rather than asking for a date', async () => {
    const outcome = await reply('Not interested in this plot');

    expect(outcome).toBe('logged');
    expect(loggedOnJourney('Not interested in this plot')).toBe(true);
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(handleEnquiryClose).not.toHaveBeenCalled();
  });

  it('alerts the assigned agent and sends nothing when the bot cannot read the reply', async () => {
    const outcome = await reply('Price is too much compared to the other one');

    expect(outcome).toBe('handled');
    expect(loggedOnJourney('Price is too much compared to the other one')).toBe(
      true
    );
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'agent-7',
        title: expect.stringContaining('needs a reply'),
      })
    );
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
    expect(handleSoldReport).not.toHaveBeenCalled();
    expect(handleEnquiryClose).not.toHaveBeenCalled();
  });
});

describe('[JRN-025] the timeline question after a still-considering reply', () => {
  it('thanks the client without quoting them or naming the property code', async () => {
    tables.messages = [
      {
        content_text: CHECKIN_TEMPLATE_TEXT,
        created_at: new Date(NOW.getTime() - 60_000).toISOString(),
        template_name: 'enquiry_checkin_notice',
      },
    ];
    tables.properties = [
      { id: 'p-1', title: PROPERTY_TITLE, property_code: 'PROP-1306' },
    ];
    const sendInteractiveButtons = vi.mocked(
      (await import('@/lib/whatsapp/meta-api')).sendInteractiveButtons
    );
    sendInteractiveButtons.mockClear();
    tables.conversations = [{ id: 'conv-1' }];

    const outcome = await handleInboxCheckinReply({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner-1',
      contact: { ...contact, phone: '919800000000' },
      conversationId: 'conv-1',
      responseText: 'Yes still interested',
      accessToken: 'token',
      phoneNumberId: 'pn-1',
    });

    expect(outcome).toBe('logged_and_asked');
    expect(handleSoldReport).not.toHaveBeenCalled();
    const body = sendInteractiveButtons.mock.calls[0]?.[0]?.bodyText as string;
    expect(body).toBe(
      `Hi Ramanathan, thanks for the update on ${PROPERTY_TITLE}.\n\nWhen should we check back with you?`
    );
    expect(body).not.toContain('PROP-1306');
    expect(body).not.toContain('"');
  });
});

describe('[INB-065] offering a follow-up call when the bot resumes', () => {
  const offer = (text = 'Next week I will contact you') =>
    offerFollowUpCall({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner',
      agentUserId: 'agent',
      contact: { id: 'c-1', name: 'Sridhar' },
      conversationId: 'conv-1',
      text,
      due: new Date(2026, 9, 6, 23, 59),
      now: NOW,
    });
  const event = (op: string) =>
    writes.find((w) => w.table === 'appointments' && w.op === op)?.row;

  it('puts the call on the agent’s calendar, then asks', async () => {
    expect(await offer()).toBe(true);
    expect(event('insert')).toMatchObject({
      user_id: 'agent',
      assigned_to: 'agent',
      contact_id: 'c-1',
      title: 'Call Sridhar',
      event_type: 'call',
      status: 'scheduled',
      start_time: '2026-10-06T05:30:00.000Z',
      end_time: '2026-10-06T06:00:00.000Z',
    });
    expect(todoWrite()).toBeUndefined();
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent', link: '/calendar' })
    );
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({
        senderType: 'bot',
        interactiveBody:
          '📞 Sridhar, shall I schedule a follow-up call in a week, on *Tuesday, 6 October*?',
        interactiveButtons: [
          { id: 'jcd_ok:2026-10-06', title: 'Yes, 6 Oct' },
          { id: 'jcd_alt', title: 'Another date' },
        ],
      })
    );
  });

  it('uses the time the client named', async () => {
    await offer('Call me next week at 5.30 pm');
    expect(event('insert')?.start_time).toBe('2026-10-06T12:00:00.000Z');
  });

  it('moves the same call when the client picks another date', async () => {
    tables.appointments = [{ id: 'call-1' }];
    await captureTypedCheckBack({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner',
      contact: { id: 'c-1', name: 'Sridhar' },
      text: '15 October',
      previousBotText: CHECKBACK_ALT_PROMPT,
      now: NOW,
    });
    expect(event('insert')).toBeUndefined();
    expect(event('update')).toMatchObject({
      start_time: '2026-10-15T05:30:00.000Z',
      agent_reminder_sent: false,
    });
    expect(todoWrite()).toBeUndefined();
  });

  it('never files the call at a time already gone', async () => {
    await offerFollowUpCall({
      db: makeDb(),
      accountId: 'acc-1',
      ownerUserId: 'owner',
      agentUserId: 'agent',
      contact: { id: 'c-1', name: 'Sridhar' },
      conversationId: 'conv-1',
      text: 'I will contact you today',
      due: new Date(2026, 9, 6, 23, 59),
      now: new Date('2026-10-06T09:00:00.000Z'),
    });
    expect(event('insert')?.start_time).toBe('2026-10-06T10:00:00.000Z');
  });

  it('adds the call but sends nothing in quiet hours', async () => {
    quiet.mockResolvedValue({ isQuiet: true, deliverAt: null });
    expect(await offer()).toBe(false);
    expect(event('insert')).toBeDefined();
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });
});
