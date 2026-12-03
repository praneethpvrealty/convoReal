import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ParsedEventDraft } from './event-parse';
import {
  formatInboundConfirmation,
  isAvailabilityConditionedRequest,
  isLeadScheduleQuery,
  isVisitAnnouncement,
  istDayWindow,
  relativeArrivalTime,
  statedVisitDay,
  tryHandleInboundScheduling,
} from './whatsapp-scheduler';

const parseEventFromInput = vi.fn();
const parseEventUpdate = vi.fn();
const burnCredits = vi.fn();
const sendTextMessage = vi.fn();
const createNotification = vi.fn();
const recordBotTarget = vi.fn();
const clearBotTarget = vi.fn();
const latestBotTargetForPrompt = vi.fn();
const inserts: { table: string; row: Record<string, unknown> }[] = [];
const updates: { table: string; patch: Record<string, unknown> }[] = [];
let appointmentRow: Record<string, unknown> | null = null;
let listRows: Record<string, unknown[]> = {};

vi.mock('@/lib/calendar/event-parse', async () => {
  const actual =
    await vi.importActual<typeof import('./event-parse')>('./event-parse');
  return {
    ...actual,
    parseEventFromInput: (...a: unknown[]) => parseEventFromInput(...a),
    parseEventUpdate: (...a: unknown[]) => parseEventUpdate(...a),
  };
});
vi.mock('@/lib/credits/burn', () => ({
  burnCredits: (...a: unknown[]) => burnCredits(...a),
}));
vi.mock('@/lib/whatsapp/bot-message-target', () => ({
  recordBotTarget: (...a: unknown[]) => recordBotTarget(...a),
  clearBotTarget: (...a: unknown[]) => clearBotTarget(...a),
  latestBotTargetForPrompt: (...a: unknown[]) => latestBotTargetForPrompt(...a),
}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: (...a: unknown[]) => createNotification(...a),
}));
vi.mock('@/lib/journey/visit-capture', () => ({
  recordSiteVisitBooked: vi.fn(),
  recordVisitRequestOnJourney: vi.fn(),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTextMessage: (...a: unknown[]) => sendTextMessage(...a),
  getMediaUrl: vi.fn(),
  downloadMedia: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        gte: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({
          data:
            table === 'appointments'
              ? appointmentRow
              : table === 'messages'
                ? { content_text: PROMPT_TEXT }
                : null,
          error: null,
        }),
        insert: (row: Record<string, unknown>) => {
          inserts.push({ table, row });
          return {
            select: () => ({
              single: async () => ({ data: { id: 'appt-new' }, error: null }),
            }),
            then: (resolve: (v: { error: null }) => unknown) =>
              resolve({ error: null }),
          };
        },
        update: (patch: Record<string, unknown>) => {
          updates.push({ table, patch });
          return builder;
        },
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({ data: listRows[table] ?? [], error: null }),
      };
      return builder;
    },
  }),
}));

const RECORDED_REQUEST =
  'Hi Praneeth,\nI am looking properties in prestige meridian park. 3.5bhk in tower 5 only. If u have any unit in that tower then message me if we can have a visit tomorrow morning';
const RECORDED_CORRECTION = 'Not 10 am exactly but between 10-11 am';
const PROMPT_TEXT =
  '🗓 *Visit time needed*\n\nWhat time would suit you for the visit?\n\n_Request noted: can we have a site visit at Meridian Park tomorrow morning_';

function draft(overrides: Partial<ParsedEventDraft>): ParsedEventDraft {
  return {
    intent: 'schedule',
    title: 'Site visit at Prestige Meridian Park',
    event_type: 'site_visit',
    start_time: '2099-11-25T10:00',
    end_time: null,
    duration_minutes: 60,
    contact_name: null,
    property_hint: null,
    assignee_name: null,
    location: 'Prestige Meridian Park',
    priority: 'medium',
    notes: null,
    transcript: null,
    ...overrides,
  } as ParsedEventDraft;
}

function send(text: string) {
  return tryHandleInboundScheduling({
    message: { type: 'text' },
    contentText: text,
    contactRecord: { id: 'contact-1', phone: '919999999999', name: 'Gaurav' },
    conversation: { id: 'conv-1' },
    accountId: 'acct-1',
    ownerUserId: 'owner-1',
    assignedAgentUserId: 'agent-1',
    accessToken: 'token',
    phoneNumberId: 'phone-1',
  });
}

function sentTexts(): string[] {
  return sendTextMessage.mock.calls.map((c) => (c[0] as { text: string }).text);
}

beforeEach(() => {
  vi.clearAllMocks();
  inserts.length = 0;
  updates.length = 0;
  appointmentRow = null;
  listRows = {};
  burnCredits.mockResolvedValue({ success: true });
  sendTextMessage.mockResolvedValue({ messageId: 'wamid.reply' });
  latestBotTargetForPrompt.mockResolvedValue(null);
  parseEventFromInput.mockResolvedValue(draft({}));
});

describe('[CAL-022] a lead booking is made only on what the lead actually said', () => {
  it('reads a search brief or an "if you have one" condition as not yet a booking', () => {
    expect(isAvailabilityConditionedRequest(RECORDED_REQUEST)).toBe(true);
    expect(
      isAvailabilityConditionedRequest(
        'If available can we visit tomorrow at 4pm'
      )
    ).toBe(true);
    expect(
      isAvailabilityConditionedRequest('Let me know if we can visit Sunday')
    ).toBe(true);
    expect(
      isAvailabilityConditionedRequest('Site visit tomorrow at 4pm please')
    ).toBe(false);
    expect(
      isAvailabilityConditionedRequest(
        'Looking forward to the visit tomorrow at 4pm'
      )
    ).toBe(false);
    expect(
      isAvailabilityConditionedRequest(
        "I'm looking for a site visit on Saturday at 3pm"
      )
    ).toBe(false);
    expect(
      isAvailabilityConditionedRequest('Looking for 3pm tomorrow for the visit')
    ).toBe(false);
    expect(
      isAvailabilityConditionedRequest('Looking for 3 bhk, visit tomorrow 3pm')
    ).toBe(true);
  });

  it('takes noon as a stated time', async () => {
    expect(await send('Site visit tomorrow at noon please')).toBe(true);
    expect(parseEventFromInput).toHaveBeenCalled();
    expect(sentTexts()[0]).toContain("I've noted your request");
  });

  it('does not ask for a time when no day was named either', async () => {
    expect(await send('Remind me about the visit')).toBe(false);
    expect(sendTextMessage).not.toHaveBeenCalled();
    expect(recordBotTarget).not.toHaveBeenCalled();
  });

  it('books nothing and spends nothing on the recorded conditional request', async () => {
    expect(await send(RECORDED_REQUEST)).toBe(false);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(burnCredits).not.toHaveBeenCalled();
    expect(sendTextMessage).not.toHaveBeenCalled();
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
  });

  it('asks for the time instead of guessing one for "tomorrow morning"', async () => {
    expect(
      await send('We can have a site visit at Meridian Park tomorrow morning')
    ).toBe(true);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('What time would suit you');
    expect(recordBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'contact',
        entityId: 'contact-1',
        waMessageId: 'wamid.reply',
      })
    );
  });

  it('leaves a meeting with no time to the agent rather than inventing one', async () => {
    expect(await send('Let us meet tomorrow')).toBe(false);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(sendTextMessage).not.toHaveBeenCalled();
  });

  it('books once the lead answers the time question', async () => {
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'contact'
          ? {
              entityType: 'contact',
              entityId: 'contact-1',
              waMessageId: 'wamid.prompt',
            }
          : null
    );
    expect(await send('between 10-11 am')).toBe(true);
    expect(
      (parseEventFromInput.mock.calls[0][0] as { text: string }).text
    ).toContain('tomorrow morning');
    const booked = inserts.find((i) => i.table === 'appointments');
    expect(booked?.row.event_type).toBe('site_visit');
    expect(clearBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({ waMessageId: 'wamid.prompt' })
    );
    expect(recordBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'appointment',
        entityId: 'appt-new',
      })
    );
  });

  it('does not book a conditional answer to the time question', async () => {
    latestBotTargetForPrompt.mockResolvedValue({
      entityType: 'contact',
      entityId: 'contact-1',
      waMessageId: 'wamid.prompt',
    });
    expect(await send('If available tomorrow at 4pm')).toBe(false);
    expect(burnCredits).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it("ignores a time question addressed to another lead's thread", async () => {
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'contact'
          ? {
              entityType: 'contact',
              entityId: 'someone-else',
              waMessageId: 'wamid.prompt',
            }
          : null
    );
    expect(await send('10 am')).toBe(false);
    expect(inserts).toEqual([]);
  });

  it('registers the confirmation so a reply can change the booking', async () => {
    expect(await send('Site visit tomorrow at 4pm please')).toBe(true);
    expect(recordBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'appointment',
        entityId: 'appt-new',
        waMessageId: 'wamid.reply',
      })
    );
  });

  function standingConfirmation() {
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'appointment'
          ? {
              entityType: 'appointment',
              entityId: 'appt-1',
              waMessageId: 'wamid.confirmation',
            }
          : null
    );
    appointmentRow = {
      id: 'appt-1',
      title: 'Site visit at Prestige Meridian Park - Tower 5',
      event_type: 'site_visit',
      start_time: '2099-11-25T04:30:00+00:00',
      end_time: '2099-11-25T05:30:00+00:00',
      location: 'Prestige Meridian Park',
      description: 'Client is looking for a 3.5bhk in Tower 5 only.',
      transcript: null,
      status: 'scheduled',
      assigned_to: 'agent-1',
    };
  }

  it('acknowledges the recorded "between 10-11 am" reply and tells the agent', async () => {
    standingConfirmation();
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2099-11-25T10:00', end_time: '2099-11-25T11:00' })
    );
    expect(await send(RECORDED_CORRECTION)).toBe(true);
    const patch = updates.find((u) => u.table === 'appointments')?.patch;
    expect(patch?.description).toContain(`Lead: ${RECORDED_CORRECTION}`);
    expect(patch).not.toHaveProperty('reminder_1h_sent');
    expect(sentTexts()[0]).toContain("I've updated your request");
    expect(sentTexts()[0]).toContain(RECORDED_CORRECTION);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', entityId: 'appt-1' })
    );
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
  });

  it('moves the visit and re-arms reminders when the lead names a new time', async () => {
    standingConfirmation();
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2099-11-25T16:00', end_time: null })
    );
    expect(await send('Make it 4 pm')).toBe(true);
    const patch = updates.find((u) => u.table === 'appointments')?.patch;
    expect(patch?.start_time).toBe('2099-11-25T10:30:00.000Z');
    expect(patch?.end_time).toBe('2099-11-25T11:30:00.000Z');
    expect(patch?.reminder_1h_sent).toBe(false);
    expect(clearBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({ waMessageId: 'wamid.confirmation' })
    );
  });

  it('keeps the visit length when the model carries the old end time through', async () => {
    standingConfirmation();
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2099-11-24T09:00', end_time: '2099-11-25T11:00' })
    );
    expect(await send('Make it 9 am the day before')).toBe(true);
    const patch = updates.find((u) => u.table === 'appointments')?.patch;
    expect(patch?.start_time).toBe('2099-11-24T03:30:00.000Z');
    expect(patch?.end_time).toBe('2099-11-24T04:30:00.000Z');
  });

  it('moves the visit on "postpone to next week"', async () => {
    standingConfirmation();
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2099-12-02T10:00', end_time: null })
    );
    expect(await send('Postpone to next week')).toBe(true);
    const patch = updates.find((u) => u.table === 'appointments')?.patch;
    expect(patch?.start_time).toBe('2099-12-02T04:30:00.000Z');
    expect(patch?.reminder_morning_sent).toBe(false);
  });

  it('does not treat a passing mention of the day as a change', async () => {
    standingConfirmation();
    expect(await send('Ok see you tomorrow')).toBe(false);
    expect(parseEventUpdate).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('never moves a visit into the past', async () => {
    standingConfirmation();
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2020-01-01T10:00' })
    );
    expect(await send('Make it 10 am')).toBe(false);
    expect(updates).toEqual([]);
  });

  it('does not repeat the place the title already names', () => {
    const msg = formatInboundConfirmation({
      contactName: 'Gaurav Bhagwat',
      title: 'Site visit at Prestige Meridian Park - Tower 5',
      eventType: 'site_visit',
      startIso: '2026-11-25T04:30:00.000Z',
      propertyTitle: null,
      location: 'Prestige Meridian Park',
    });
    expect(msg).not.toContain('📌');
    expect(msg).toContain('10:00 am');
  });
});

describe('[CAL-026] a lead announcing a visit is booked or handed to the agent, never read back an empty schedule', () => {
  const RECORDED_ANNOUNCEMENT = 'I am coming to site visit in another 1hr';
  const RECORDED_FOLLOW_UP = 'I am coming to visit for this property';
  const PLOT = {
    id: 'prop-1',
    title: 'Prime Corner Commercial Plot for Sale',
    property_code: 'PROP-1001',
    location: 'Banashankari 6th Stage',
    sublocality: null,
  };

  function plotWasShared() {
    listRows.properties = [PLOT];
    listRows.messages = [
      {
        content_text: `I've flagged your interest in ${PLOT.title} (${PLOT.property_code})`,
        created_at: new Date().toISOString(),
      },
    ];
  }

  it('reads an arrival statement as an announcement and a schedule question as a query', () => {
    for (const text of [
      RECORDED_ANNOUNCEMENT,
      RECORDED_FOLLOW_UP,
      "I'm on my way",
      'Reaching in 30 mins',
      "Don't worry, I am coming in 1 hr",
      "Can't wait, coming in 1 hr",
      'dont worry i am coming in 1 hr',
      "don't worry I'm coming in 10 mins",
      'Ok sir, will reach in 20 mins',
      'Hi, I am coming in 1 hr',
      "I'll be there in 15 minutes",
      'Sir coming in 10 mins',
      'We are heading there now',
      'I have reached the site',
      'Sir coming for site visit tomorrow',
      'coming in 2 days for visit',
      'I will visit the site in 1 hr',
    ]) {
      expect(isVisitAnnouncement(text), text).toBe(true);
      expect(isLeadScheduleQuery(text), text).toBe(false);
    }
    for (const text of [
      'I am not coming today',
      'I will come back to you tomorrow',
      'Is your agent coming to the site?',
      'Your agent is coming to the site in 1 hr',
      'The owner will come tomorrow at 4pm',
      'I will come to your office tomorrow at 11am',
      "I'll come for the meeting in 1 hr",
      "I'll be there for the meeting in 1 hr",
      'my payment is coming in 1 hr',
      'The price will come down for this plot',
      'EMI will come to around 30k for this flat',
      'documents coming in 2 hours',
      'my wife is coming in 30 mins',
      'it will be there in 1 hr',
      'I will be there at the bank by 5pm',
      'I will visit your office tomorrow at 11am',
      "I'll visit the bank in 1 hr",
      "I'll visit my parents in 1 hr",
      'I reached out to the owner',
      'I have reached the office',
      'We reached home',
      'Final price coming to 1.2 cr for this flat',
      'Rent coming in at 25k for this flat',
      "Sorry, I'm on my way home, will call tomorrow",
      'Prices are coming down in that location',
      'I am coming from Chennai, looking for 2bhk',
      'I visited yesterday, liked it',
      'We reached the site yesterday, plot looks good',
      'I reached the property last week',
    ]) {
      expect(isVisitAnnouncement(text), text).toBe(false);
    }
    for (const text of [
      'When is my visit?',
      'my visits',
      'Do I have any appointments?',
      'Is my site visit confirmed',
      'show my upcoming visits please',
      'Any upcoming visits?',
      'what visits do I have?',
      'which appointments do I have tomorrow?',
      'what appointments are scheduled for me?',
      'what is my schedule',
      "what's my schedule today",
    ]) {
      expect(isLeadScheduleQuery(text), text).toBe(true);
    }
    for (const text of [
      'What is the payment schedule?',
      'Any visit charges?',
      'Can we see inside when we visit tomorrow?',
      'Can I visit tomorrow at 5?',
      'At above location',
      'Please cancel my scheduled visit',
      "I can't make the scheduled visit tomorrow",
      'Thanks for arranging the scheduled visit',
    ]) {
      expect(isLeadScheduleQuery(text), text).toBe(false);
    }
  });

  it('resolves a stated arrival offset and never a vague one', () => {
    const now = new Date('2026-12-03T08:16:00Z');
    expect(relativeArrivalTime(RECORDED_ANNOUNCEMENT, now)?.toISOString()).toBe(
      '2026-12-03T09:16:00.000Z'
    );
    expect(
      relativeArrivalTime('reaching in half an hour', now)?.toISOString()
    ).toBe('2026-12-03T08:46:00.000Z');
    expect(relativeArrivalTime('coming in 2 days', now)).toBeNull();
    expect(
      relativeArrivalTime("I'll reach in 1 hr 30 mins", now)?.toISOString()
    ).toBe('2026-12-03T09:46:00.000Z');
    expect(
      relativeArrivalTime('in an hour and a half', now)?.toISOString()
    ).toBe('2026-12-03T09:46:00.000Z');
    expect(relativeArrivalTime('in 1 hr 2 hrs', now)).toBeNull();
    expect(relativeArrivalTime('coming in a few hours', now)).toBeNull();
    expect(relativeArrivalTime("I'm on my way", now)).toBeNull();
  });

  it('books the recorded "in another 1hr" visit without a model call and tells the agent', async () => {
    plotWasShared();
    const before = Date.now();
    expect(await send(RECORDED_ANNOUNCEMENT)).toBe(true);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(burnCredits).not.toHaveBeenCalled();
    const booked = inserts.find((i) => i.table === 'appointments');
    expect(booked?.row).toMatchObject({
      event_type: 'site_visit',
      property_id: 'prop-1',
      contact_id: 'contact-1',
      assigned_to: 'agent-1',
      title: `Site visit — ${PLOT.title}`,
    });
    const start = new Date(booked?.row.start_time as string).getTime();
    expect(start - before).toBeGreaterThan(58 * 60_000);
    expect(start - before).toBeLessThan(62 * 60_000);
    expect(sentTexts()[0]).toContain("I've noted your request");
    expect(sentTexts()[0]).not.toContain('no upcoming');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'agent-1',
        title: 'Gaurav is coming for a visit',
        entityId: 'appt-new',
      })
    );
  });

  it('confirms the visit already on the calendar instead of asking for a time again', async () => {
    plotWasShared();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: new Date(Date.now() + 55 * 60_000).toISOString(),
        property_id: 'prop-1',
      },
    ];
    expect(await send(RECORDED_FOLLOW_UP)).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(burnCredits).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toContain('is on our calendar for');
    expect(sentTexts()[0]).toContain(PLOT.title);
    expect(sentTexts()[0]).not.toContain('What date and time');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'agent-1',
        type: 'new_message',
        entityType: 'conversation',
        entityId: 'conv-1',
      })
    );
  });

  it('does not book a second visit when the lead repeats an arrival near the standing one', async () => {
    plotWasShared();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: new Date(Date.now() + 20 * 60_000).toISOString(),
        property_id: 'prop-1',
      },
    ];
    expect(await send('Reaching in 10 mins')).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('is on our calendar for');
  });

  it('hands a lead who is on the way with nothing booked to the agent and guesses no time', async () => {
    plotWasShared();
    expect(await send("I'm on my way")).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toContain("I've told our team about your visit");
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', type: 'new_message' })
    );
    expect(
      updates.find((u) => u.table === 'conversations' && u.patch.status)?.patch
        .status
    ).toBe('pending');
  });

  it('hands over a lead who is on the way even while a visit-time question is open', async () => {
    plotWasShared();
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'property'
          ? {
              entityType: 'property',
              entityId: 'prop-1',
              waMessageId: 'wamid.prompt',
            }
          : null
    );
    expect(await send('I have reached the site')).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain("I've told our team about your visit");
    expect(sentTexts()[0]).not.toContain('would suit you');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', type: 'new_message' })
    );
    expect(clearBotTarget).toHaveBeenCalledWith(
      expect.objectContaining({ waMessageId: 'wamid.prompt' })
    );
  });

  it('confirms the standing visit rather than booking again when a time question is still open', async () => {
    plotWasShared();
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'property'
          ? {
              entityType: 'property',
              entityId: 'prop-1',
              waMessageId: 'wamid.prompt',
            }
          : null
    );
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: new Date(Date.now() + 70 * 60_000).toISOString(),
        property_id: 'prop-1',
      },
    ];
    expect(await send(RECORDED_ANNOUNCEMENT)).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('is on our calendar for');
  });

  it('hands a timed arrival with no property on the thread to the agent instead of booking a blank visit', async () => {
    expect(await send('Reaching in 30 mins')).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(
      (createNotification.mock.calls[0][0] as { body: string }).body
    ).toContain('Expected');
    expect(sentTexts()[0]).toContain("I've told our team about your visit");
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', type: 'new_message' })
    );
  });

  it('hands a timed arrival to the agent when the last message listed several properties', async () => {
    const other = {
      ...PLOT,
      id: 'prop-2',
      title: 'Garden Villa Whitefield Road',
      property_code: 'PVR-9002',
    };
    const sentAt = new Date().toISOString();
    listRows.properties = [PLOT, other];
    listRows.messages = [
      {
        content_text: `Options for you: ${PLOT.title} (${PLOT.property_code}) and ${other.title} (${other.property_code})`,
        created_at: sentAt,
      },
    ];
    expect(await send('Reaching in 30 mins')).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', type: 'new_message' })
    );
  });

  it('acknowledges a lead already on site without booking a later arrival', async () => {
    plotWasShared();
    expect(
      await send(
        'I have reached the site, your agent said he will be here in 10 minutes'
      )
    ).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(
      (createNotification.mock.calls[0][0] as { body: string }).body
    ).toContain('Arriving now');
  });

  it('still alerts the agent when the acknowledgement to the lead cannot be sent', async () => {
    plotWasShared();
    sendTextMessage.mockRejectedValueOnce(new Error('Meta 500'));
    expect(await send("I'm on my way")).toBe(true);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent-1', type: 'new_message' })
    );
    expect(
      updates.find((u) => u.table === 'conversations' && u.patch.status)?.patch
        .status
    ).toBe('pending');
  });

  it('matches a lead running late to the visit that already started instead of booking another', async () => {
    plotWasShared();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: new Date(Date.now() - 20 * 60_000).toISOString(),
        property_id: 'prop-1',
      },
    ];
    expect(await send('Reaching in 30 mins')).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('is on our calendar for');
  });

  it('books the day and time the lead stated, not an unrelated duration in the same message', async () => {
    plotWasShared();
    expect(
      await send(
        'I will come to the site on Saturday at 4pm, will confirm within 2 hrs'
      )
    ).toBe(true);
    expect(parseEventFromInput).toHaveBeenCalled();
    const booked = inserts.find((i) => i.table === 'appointments');
    expect(booked?.row.start_time).toBe('2099-11-25T04:30:00.000Z');
  });

  it('does not book a second visit when the parsed time lands on one already standing', async () => {
    plotWasShared();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: '2099-11-25T04:30:00.000Z',
        property_id: 'prop-1',
      },
    ];
    parseEventFromInput.mockResolvedValue(
      draft({ start_time: '2099-11-25T10:00' })
    );
    expect(await send('I will come to the site on 25th Nov at 10am')).toBe(
      true
    );
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('is on our calendar for');
  });

  it('books "today in 1 hr" at the stated offset', async () => {
    plotWasShared();
    expect(await send('I am coming to the site today in 1 hr')).toBe(true);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    expect(inserts.filter((i) => i.table === 'appointments')).toHaveLength(1);
  });

  it('books a dashed arrival range at its first figure without asking for a time', async () => {
    plotWasShared();
    expect(await send('I am coming to site visit in 1-2 hrs')).toBe(true);
    expect(parseEventFromInput).not.toHaveBeenCalled();
    const booked = inserts.find((i) => i.table === 'appointments');
    expect(booked?.row.event_type).toBe('site_visit');
    const minutesOut =
      (new Date(booked?.row.start_time as string).getTime() - Date.now()) /
      60_000;
    expect(minutesOut).toBeGreaterThan(55);
    expect(minutesOut).toBeLessThan(65);
  });

  it('asks for the time of the day the lead named instead of confirming a visit on another day', async () => {
    plotWasShared();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        property_id: 'prop-1',
      },
    ];
    expect(await send('I am coming to the site tomorrow')).toBe(true);
    expect(sentTexts()[0]).not.toContain('is on our calendar for');
    expect(sentTexts()[0]).toContain('What time would suit you');
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
  });

  it('confirms the visit standing on the day the lead named instead of asking for a time', async () => {
    plotWasShared();
    const tomorrowIst = new Date(
      new Date(
        istDayWindow(new Date(Date.now() + 86_400_000)).startIso
      ).getTime() +
        11 * 3_600_000
    ).toISOString();
    listRows.appointments = [
      {
        id: 'appt-1',
        title: `Site visit — ${PLOT.title}`,
        start_time: tomorrowIst,
        property_id: 'prop-1',
      },
    ];
    expect(await send('I am coming to the site tomorrow')).toBe(true);
    expect(sentTexts()[0]).toContain('is on our calendar for');
    expect(sentTexts()[0]).not.toContain('What time would suit you');
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(burnCredits).not.toHaveBeenCalled();
  });

  it('resolves a stated day in IST and leaves explicit dates unresolved', () => {
    const wed = new Date('2026-12-02T06:00:00Z');
    expect(statedVisitDay('coming today', wed)?.startIso).toBe(
      '2026-12-01T18:30:00.000Z'
    );
    expect(statedVisitDay('coming tomorrow', wed)?.startIso).toBe(
      '2026-12-02T18:30:00.000Z'
    );
    expect(statedVisitDay('day after tomorrow', wed)?.startIso).toBe(
      '2026-12-03T18:30:00.000Z'
    );
    expect(statedVisitDay('will come on Saturday', wed)?.startIso).toBe(
      '2026-12-04T18:30:00.000Z'
    );
    expect(statedVisitDay('will come next Saturday', wed)).toBeNull();
    expect(statedVisitDay('will come on 12th Dec', wed)).toBeNull();
  });

  it('moves the standing visit when an announcement changes its time', async () => {
    latestBotTargetForPrompt.mockImplementation(
      async (p: { entityType: string }) =>
        p.entityType === 'appointment'
          ? {
              entityType: 'appointment',
              entityId: 'appt-1',
              waMessageId: 'wamid.confirmation',
            }
          : null
    );
    appointmentRow = {
      id: 'appt-1',
      title: `Site visit — ${PLOT.title}`,
      event_type: 'site_visit',
      start_time: '2099-11-25T04:30:00+00:00',
      end_time: '2099-11-25T05:30:00+00:00',
      location: null,
      description: null,
      transcript: null,
      status: 'scheduled',
      assigned_to: 'agent-1',
    };
    parseEventUpdate.mockResolvedValue(
      draft({ start_time: '2099-11-25T17:00', end_time: null })
    );
    expect(await send("I'll come to the site at 5pm instead")).toBe(true);
    const patch = updates.find((u) => u.table === 'appointments')?.patch;
    expect(patch?.start_time).toBe('2099-11-25T11:30:00.000Z');
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(parseEventFromInput).not.toHaveBeenCalled();
  });

  it('asks for the day and time when an announcement names neither and nothing is booked', async () => {
    plotWasShared();
    expect(await send(RECORDED_FOLLOW_UP)).toBe(true);
    expect(inserts.filter((i) => i.table === 'appointments')).toEqual([]);
    expect(sentTexts()[0]).toContain('What date and time would suit you');
    expect(sentTexts()[0]).toContain(PLOT.title);
  });
});
