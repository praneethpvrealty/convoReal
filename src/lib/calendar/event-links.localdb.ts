import {
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from 'vitest';
import { runSql } from '@/test/local-db/cluster';
import { localClient } from '@/test/local-db/client';

// The reminder job and every service-role reader of calendar links, run
// against the real tables, triggers and constraints. Every id, name and
// number is made up, sends are recorded instead of sent, and nothing may
// leave the machine.
const socketDir = inject('localDbSocketDir');
const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  template: vi.fn(),
  text: vi.fn(),
  notify: vi.fn(),
  call: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => localClient(socketDir, null),
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: mocks.send,
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: mocks.template,
  sendTextMessage: mocks.text,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'test-token' }));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: mocks.notify,
}));
vi.mock('@/lib/voice/reminder-call', () => ({
  placeReminderCall: mocks.call,
}));
vi.mock('@/lib/voice/config', () => ({ getVoiceConfig: async () => null }));
vi.mock('@/lib/auth/api-keys', () => ({
  withApiKeyAuth:
    (_scope: string, handler: (ctx: object, req: Request) => unknown) =>
    (req: Request) =>
      handler({ db: localClient(socketDir, null), accountId: HOME }, req),
}));

import { GET as agendaApi } from '@/app/api/v1/agenda/route';
import { checkAndSendAppointmentReminders } from '@/lib/appointments/reminder';
import { sendPortalExpiryReminders } from '@/lib/portals/expiry-reminders';
import { calendarQuery } from '@/lib/whatsapp/inbound/chain/steps/calendar-query';
import { loadDailyAgenda } from './daily-agenda';
import {
  activeMemberAccountName,
  loadMemberCalendarEvents,
} from './member-events';
import { sendDueTodoReminders } from './todo-reminders';
import { tryHandleOwnerScheduling } from './whatsapp-scheduler';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOME = id(1);
const AWAY = id(2);
const AGENT = id(11);
const OUTSIDER = id(12);
const OWN = { contact: id(21), property: id(31), liaison: id(41) };
const FOREIGN = { contact: id(22), property: id(32), liaison: id(42) };
const EVENT = id(51);
const TODO = id(61);

const sql = (text: string) => runSql(socketDir, text);
const rows = async (query: string) =>
  JSON.parse(await sql(`SELECT COALESCE(json_agg(q), '[]') FROM (${query}) q`));
const service = () => localClient(socketDir, null);

// 11:00 AM in India, outside everyone's quiet hours.
const NOW = new Date('2031-03-05T05:30:00Z');
const START = '2031-03-05T06:00:00Z';
const at = (ms: number) => new Date(NOW.getTime() + ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Links saved before the database refused them: triggers are off. */
const asOldRow = (statement: string) =>
  sql(`SET session_replication_role = replica; ${statement}`);

async function addEvent(links: typeof OWN) {
  await asOldRow(`
    INSERT INTO appointments (id, account_id, user_id, title, event_type, start_time, end_time, status, contact_id, contact_ids, property_id, liaison_id, remind_liaison)
    VALUES ('${EVENT}', '${HOME}', '${AGENT}', 'Sample plan', 'site_visit', '${START}', '${START}', 'scheduled',
      '${links.contact}', ARRAY['${links.contact}']::uuid[], '${links.property}', '${links.liaison}', TRUE)`);
}
async function addTodo(links: typeof OWN) {
  await asOldRow(`
    INSERT INTO todos (id, account_id, user_id, title, due_date, completed, contact_id, property_id)
    VALUES ('${TODO}', '${HOME}', '${AGENT}', 'Sample task', '${START}', FALSE, '${links.contact}', '${links.property}')`);
}

beforeEach(async () => {
  vi.stubGlobal('fetch', () => {
    throw new Error('These tests may not use the network');
  });
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.send.mockResolvedValue({ success: true, whatsappMessageId: 'wamid.1' });
  mocks.text.mockResolvedValue({ messageId: 'wamid.2' });
  mocks.notify.mockResolvedValue({ inAppId: 'n-1', pushCount: 0 });
  await asOldRow(`
    TRUNCATE auth.users, accounts CASCADE;
    INSERT INTO auth.users (id, email) VALUES ('${AGENT}', 'a@example.invalid'), ('${OUTSIDER}', 'b@example.invalid');
    INSERT INTO accounts (id, name, owner_user_id) VALUES ('${HOME}', 'Home', '${AGENT}'), ('${AWAY}', 'Away', '${OUTSIDER}');
    INSERT INTO profiles (user_id, full_name, email, account_id, account_role, org_role) VALUES
      ('${AGENT}', 'Test Agent', 'a@example.invalid', '${HOME}', 'owner', 'org_manager'),
      ('${OUTSIDER}', 'Test Outsider', 'b@example.invalid', '${AWAY}', 'owner', 'org_manager');
    INSERT INTO contacts (id, account_id, user_id, name, phone) VALUES
      ('${OWN.contact}', '${HOME}', '${AGENT}', 'Own Client', '+919000000001'),
      ('${FOREIGN.contact}', '${AWAY}', '${OUTSIDER}', 'Foreign Client', '+919000000002');
    INSERT INTO properties (id, account_id, user_id, title, location, price, type, listing_type, status) VALUES
      ('${OWN.property}', '${HOME}', '${AGENT}', 'Own Villa', 'Own Street', 100, 'Villa', 'Sale', 'Available'),
      ('${FOREIGN.property}', '${AWAY}', '${OUTSIDER}', 'Foreign Villa', 'Foreign Street', 100, 'Villa', 'Sale', 'Available');
    INSERT INTO liaisons (id, account_id, user_id, name, phone) VALUES
      ('${OWN.liaison}', '${HOME}', '${AGENT}', 'Own Surveyor', '+919000000003'),
      ('${FOREIGN.liaison}', '${AWAY}', '${OUTSIDER}', 'Foreign Surveyor', '+919000000004');
    INSERT INTO whatsapp_config (account_id, user_id, phone_number_id, access_token, integration_type)
    VALUES ('${HOME}', '${AGENT}', 'number-1', 'unused', 'official_api');
  `);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const contactRecord = {
  id: OWN.contact,
  account_id: HOME,
  name: 'Own Client',
  phone: '+919000000001',
};
const readers: [string, string[], () => Promise<unknown>][] = [
  [
    'agenda PDF',
    ['Own Client', '9000000001'],
    () => loadDailyAgenda(service() as never, HOME, AGENT, '2031-03-05'),
  ],
  [
    'calendar feed and Google sync',
    ['Own Client', '9000000001', 'Own Villa'],
    () =>
      loadMemberCalendarEvents(
        service() as never,
        HOME,
        AGENT,
        'https://example.invalid',
        NOW
      ),
  ],
  [
    'agenda API',
    ['Own Client', '9000000001', 'Own Villa', 'Own Street'],
    async () =>
      (
        await (agendaApi as unknown as (req: Request) => Promise<Response>)(
          new Request('https://example.invalid/api/v1/agenda')
        )
      ).json(),
  ],
  [
    'WhatsApp "today" reply',
    ['Own Client', '9000000001', 'Own Villa'],
    async () => {
      await tryHandleOwnerScheduling({
        contactRecord,
        conversation: { id: id(71) },
        accountId: HOME,
        userId: AGENT,
        accessToken: 'unused',
        phoneNumberId: 'number-1',
        message: { id: 'm-1', type: 'text', text: { body: 'today' } },
        contentText: 'today',
      } as never);
      return mocks.text.mock.calls;
    },
  ],
];

describe.each(readers)('[CAL-029] %s', (_name, own, read) => {
  it('shows the links of its own workspace', async () => {
    await addEvent(OWN);
    await addTodo(OWN);
    const shown = JSON.stringify(await read());
    for (const text of ['Sample plan', 'Sample task', ...own]) {
      expect(shown).toContain(text);
    }
  });

  it('shows the event but nothing of another workspace', async () => {
    await addEvent(FOREIGN);
    await addTodo(FOREIGN);
    const shown = JSON.stringify(await read());
    expect(shown).toContain('Sample plan');
    expect(shown).toContain('Sample task');
    expect(shown).not.toMatch(/Foreign|9000000002/);
  });
});

describe('[CAL-029] schedule reply to a client', () => {
  const ask = async () => {
    await calendarQuery({
      accountId: HOME,
      accessToken: 'unused',
      phoneNumberId: 'number-1',
      senderPhone: contactRecord.phone,
      contentText: 'my schedule',
      contactRecord,
      conversation: { id: id(71) },
    } as never);
    return JSON.stringify(mocks.text.mock.calls);
  };

  it('names the property of its own workspace', async () => {
    await addEvent(OWN);
    expect(await ask()).toContain('Own Villa');
  });

  it('leaves out a property of another workspace', async () => {
    await addEvent({ ...OWN, property: FOREIGN.property });
    const reply = await ask();
    expect(reply).toContain('Sample plan');
    expect(reply).not.toContain('Foreign');
  });

  it("leaves out another workspace's event about the same contact", async () => {
    await addEvent(OWN);
    await asOldRow(
      `UPDATE appointments SET account_id = '${AWAY}', title = 'Foreign plan'`
    );
    expect(await ask()).not.toContain('Foreign plan');
  });
});

describe('[CPL-063] the database refuses links to another workspace', () => {
  const member = () => localClient(socketDir, AGENT);
  const cases: ['appointments' | 'todos', object, object][] = [
    [
      'appointments',
      { contact_id: OWN.contact },
      { contact_id: FOREIGN.contact },
    ],
    [
      'appointments',
      { contact_ids: [OWN.contact] },
      { contact_ids: [OWN.contact, FOREIGN.contact] },
    ],
    [
      'appointments',
      { property_id: OWN.property },
      { property_id: FOREIGN.property },
    ],
    [
      'appointments',
      { liaison_id: OWN.liaison },
      { liaison_id: FOREIGN.liaison },
    ],
    ['todos', { contact_id: OWN.contact }, { contact_id: FOREIGN.contact }],
    ['todos', { property_id: OWN.property }, { property_id: FOREIGN.property }],
  ];
  const base = (table: string) => ({
    account_id: HOME,
    user_id: AGENT,
    title: 'Direct',
    ...(table === 'appointments'
      ? { event_type: 'meeting', start_time: START, end_time: START }
      : {}),
  });

  it.each(cases)(
    'on %s, allowing %j and not %j',
    async (table, own, foreign) => {
      for (const client of [member(), service()]) {
        const insert = (link: object) =>
          client.from(table).insert({ ...base(table), ...link });
        expect((await insert(foreign)).error?.code).toBe('23514');
        expect((await insert(own)).error).toBeNull();
        const update = await client
          .from(table)
          .update({ ...foreign })
          .eq('account_id', HOME);
        expect(update.error?.code).toBe('23514');
        await sql(`DELETE FROM ${table}`);
      }
    }
  );

  it.each(['appointments', 'todos'] as const)(
    'on %s, still lets a row with old bad links be edited, kept or cleared',
    async (table) => {
      await (table === 'appointments' ? addEvent : addTodo)(FOREIGN);
      const change = (values: object) =>
        member()
          .from(table)
          .update({ ...values })
          .eq('account_id', HOME);
      const kept = {
        contact_id: FOREIGN.contact,
        property_id: FOREIGN.property,
      };
      expect((await change({ title: 'Renamed', ...kept })).error).toBeNull();
      expect(
        (await change({ contact_id: null, property_id: null })).error
      ).toBeNull();
      expect((await change(kept)).error?.code).toBe('23514');
    }
  );

  it('when an event with its own links is moved to another workspace', async () => {
    await addEvent(OWN);
    await expect(
      sql(`UPDATE appointments SET account_id = '${AWAY}'`)
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('appointment reminders', () => {
  const reminded = () => mocks.send.mock.calls.map(([args]) => args.contactId);
  const log = () =>
    rows(
      'SELECT contact_id, liaison_id, reminder_type, sent_at IS NOT NULL AS sent FROM appointment_reminder_log ORDER BY liaison_id NULLS FIRST'
    );

  it('[CAL-028] reach the own client and liaison once, however often the job runs', async () => {
    await addEvent(OWN);
    await checkAndSendAppointmentReminders(NOW);
    await checkAndSendAppointmentReminders(at(5 * MINUTE));
    expect(reminded()).toEqual([OWN.contact]);
    expect(mocks.template).toHaveBeenCalledOnce();
    expect(mocks.template.mock.calls[0][0].to).toContain('9000000003');
    expect(await log()).toEqual([
      expect.objectContaining({ contact_id: OWN.contact, sent: true }),
      expect.objectContaining({ liaison_id: OWN.liaison, sent: true }),
    ]);
  });

  it('[CAL-028] reach nobody of another workspace, and the event is not retried', async () => {
    await addEvent(FOREIGN);
    await checkAndSendAppointmentReminders(NOW);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.template).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
    expect(await log()).toEqual([]);
    expect(await rows('SELECT reminder_1h_sent FROM appointments')).toEqual([
      { reminder_1h_sent: true },
    ]);
  });

  it.each([
    ['a minute before the start', -1, 1],
    ['at the start', 0, 0],
    ['after the start', 60, 0],
  ])(
    '[CAL-030] a first run %s (%i min) sends %i',
    async (_when, late, sent) => {
      await addEvent(OWN);
      await checkAndSendAppointmentReminders(
        new Date(new Date(START).getTime() + late * MINUTE)
      );
      expect(reminded()).toHaveLength(sent);
      expect(mocks.template).toHaveBeenCalledTimes(sent);
      expect(await log()).toHaveLength(sent * 2);
    }
  );

  it('[CAL-031] an early visit is reminded the evening before, and again once moved', async () => {
    await addEvent(OWN);
    const evening = new Date('2031-03-05T12:30:00Z');
    await sql(`UPDATE appointments SET start_time = '2031-03-06T01:30:00Z'`);
    await checkAndSendAppointmentReminders(evening);
    await checkAndSendAppointmentReminders(
      new Date(evening.getTime() + 15 * MINUTE)
    );
    expect(reminded()).toEqual([OWN.contact]);
    expect(mocks.template).toHaveBeenCalledOnce();

    await sql(`UPDATE appointments SET start_time = '2031-03-06T08:30:00Z'`);
    await checkAndSendAppointmentReminders(
      new Date(evening.getTime() + 30 * MINUTE)
    );
    expect(reminded()).toHaveLength(1);
    await checkAndSendAppointmentReminders(new Date('2031-03-06T02:00:00Z'));
    expect(reminded()).toHaveLength(2);
  });

  it('[CAL-030] a failed send is not tried again after the start', async () => {
    await addEvent(OWN);
    mocks.send.mockResolvedValue({ success: false, error: 'refused' });
    await checkAndSendAppointmentReminders(NOW);
    await checkAndSendAppointmentReminders(at(31 * MINUTE));
    expect(reminded()).toEqual([OWN.contact]);
  });

  it('two runs at once send one reminder', async () => {
    vi.setSystemTime((await rows('SELECT now() AS t'))[0].t);
    await addEvent(OWN);
    await Promise.all([
      checkAndSendAppointmentReminders(NOW),
      checkAndSendAppointmentReminders(NOW),
    ]);
    expect(reminded()).toEqual([OWN.contact]);
    expect(mocks.template).toHaveBeenCalledOnce();
  });

  it('a failed send is tried again on the next run', async () => {
    await addEvent(OWN);
    mocks.send.mockResolvedValueOnce({ success: false, error: 'refused' });
    await checkAndSendAppointmentReminders(NOW);
    await checkAndSendAppointmentReminders(at(5 * MINUTE));
    expect(reminded()).toEqual([OWN.contact, OWN.contact]);
    expect(mocks.template).toHaveBeenCalledOnce();
  });

  // The database stamps its own clock, so these leave created_at to SQL.
  it.each([
    ['19 minutes', 0],
    ['21 minutes', 1],
  ])('a claim left unsent for %s is retried %i times', async (age, sends) => {
    vi.setSystemTime((await rows('SELECT now() AS t'))[0].t);
    await addEvent({ ...OWN, liaison: FOREIGN.liaison });
    await sql(`INSERT INTO appointment_reminder_log (account_id, appointment_id, contact_id, reminder_type, generation_known, created_at)
      VALUES ('${HOME}', '${EVENT}', '${OWN.contact}', '1h', TRUE, now() - INTERVAL '${age}')`);
    await checkAndSendAppointmentReminders(NOW);
    expect(reminded()).toHaveLength(sends);
  });

  it('moving the event, by any client, sends the reminder again for the new time', async () => {
    await addEvent(OWN);
    await checkAndSendAppointmentReminders(NOW);
    await sql(
      `UPDATE appointments SET start_time = '${at(40 * MINUTE).toISOString()}'`
    );
    expect(
      await rows(
        'SELECT reminder_1h_sent, reminder_morning_sent FROM appointments'
      )
    ).toEqual([{ reminder_1h_sent: false, reminder_morning_sent: false }]);
    await checkAndSendAppointmentReminders(at(5 * MINUTE));
    expect(reminded()).toEqual([OWN.contact, OWN.contact]);
  });

  it('a changed title, a cancelled event and a past time send nothing more', async () => {
    await addEvent(OWN);
    await checkAndSendAppointmentReminders(NOW);
    await sql(`UPDATE appointments SET title = 'Renamed'`);
    await checkAndSendAppointmentReminders(NOW);
    await sql(`UPDATE appointments SET status = 'cancelled'`);
    await checkAndSendAppointmentReminders(NOW);
    await sql(
      `UPDATE appointments SET status = 'scheduled', start_time = now() - INTERVAL '1 hour'`
    );
    expect(await rows('SELECT reminder_1h_sent FROM appointments')).toEqual([
      { reminder_1h_sent: true },
    ]);
    expect(reminded()).toEqual([OWN.contact]);
  });
});

describe('to-do reminders', () => {
  it('[CAL-028] go out once, and again after a new due time or a reopen', async () => {
    await addTodo(OWN);
    const due = new Date(START);
    await sendDueTodoReminders(at(0));
    expect(mocks.notify).not.toHaveBeenCalled();
    await sendDueTodoReminders(due);
    await sendDueTodoReminders(due);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    await sql(`UPDATE todos SET due_date = due_date + INTERVAL '5 minutes'`);
    await sendDueTodoReminders(at(35 * MINUTE));
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    await sql(`UPDATE todos SET completed = TRUE`);
    await sendDueTodoReminders(at(36 * MINUTE));
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    await sql(`UPDATE todos SET completed = FALSE`);
    await sendDueTodoReminders(at(37 * MINUTE));
    expect(mocks.notify).toHaveBeenCalledTimes(3);
  });

  it.each([
    [-1, 1],
    [1, 0],
  ])('%i minute past a day late sends %i', async (late, sends) => {
    await addTodo(OWN);
    await sendDueTodoReminders(
      new Date(new Date(START).getTime() + DAY + late * MINUTE)
    );
    expect(mocks.notify).toHaveBeenCalledTimes(sends);
  });

  it('[CAL-028] name nobody of another workspace', async () => {
    await addTodo(FOREIGN);
    await sendDueTodoReminders(new Date(START));
    expect(mocks.notify).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.notify.mock.calls)).not.toContain('Foreign');
  });
});

describe('portal listing expiry reminders', () => {
  const addListing = (property: string) =>
    asOldRow(`
      INSERT INTO property_portal_listings (account_id, property_id, user_id, portal, posted_at, expires_on)
      VALUES ('${HOME}', '${property}', '${AGENT}', 'housing', '2031-02-01', '2031-03-12')`);

  it('[CAL-029] go out once at 7, 3 and 1 days, on the day, then weekly', async () => {
    await addListing(OWN.property);
    const sentOn: number[] = [];
    for (let day = -1; day <= 22; day += 1) {
      for (const hour of [0, 1]) {
        const before = mocks.notify.mock.calls.length;
        await sendPortalExpiryReminders(at(day * DAY + hour * 60 * MINUTE));
        if (mocks.notify.mock.calls.length > before) sentOn.push(7 - day);
      }
    }
    expect(sentOn).toEqual([7, 3, 1, 0, -7, -14]);
    expect(JSON.stringify(mocks.notify.mock.calls[0])).toContain('Own Villa');
    expect(
      await rows(
        'SELECT count(*)::int AS done FROM portal_listing_expiry_reminder_log WHERE completed_at IS NOT NULL'
      )
    ).toEqual([{ done: 6 }]);
  });

  it('[CAL-029] do not name or open a property of another workspace', async () => {
    await addListing(FOREIGN.property);
    await sendPortalExpiryReminders(NOW);
    expect(mocks.notify).toHaveBeenCalledOnce();
    const [message] = mocks.notify.mock.calls[0];
    expect(JSON.stringify(message)).not.toContain('Foreign');
    expect(JSON.stringify(message)).not.toContain(FOREIGN.property);
  });
});

it('a member who left the workspace can no longer open the agenda or feed', async () => {
  const open = () => activeMemberAccountName(service() as never, HOME, AGENT);
  expect(await open()).toBe('Home');
  await asOldRow(
    `UPDATE profiles SET account_id = '${AWAY}' WHERE user_id = '${AGENT}'`
  );
  expect(await open()).toBeNull();
});
