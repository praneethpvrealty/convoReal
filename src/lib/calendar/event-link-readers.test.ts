import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

// These read with the service role, which skips RLS, so a link into another
// workspace would show that workspace's client or listing. The same checks
// run against a real database in event-links.localdb.ts.
type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
const sendText = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
const parse = vi.hoisted(() => vi.fn());

/** Linked rows carry only the columns asked for, as from PostgREST. */
function database() {
  const db = memorySupabase(tables);
  return {
    from(table: string) {
      const query = db.from(table);
      const select = query.select;
      query.select = ((columns = '*', options?: { head?: boolean }) => {
        for (const row of tables[table] ?? []) {
          for (const [, alias, list] of columns.matchAll(
            /(\w+):\w+\(([^)]*)\)/g
          )) {
            const wanted = list.split(',').map((column) => column.trim());
            row[alias] =
              row[alias] &&
              Object.fromEntries(
                Object.entries(row[alias]).filter(([key]) =>
                  wanted.includes(key)
                )
              );
          }
        }
        return select(columns, options);
      }) as typeof select;
      return query;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => database() }));
vi.mock('@/lib/auth/api-keys', () => ({
  withApiKeyAuth:
    (_scope: string, handler: (ctx: object, req: Request) => unknown) =>
    (req: Request) =>
      handler({ db: database(), accountId: 'acc' }, req),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTextMessage: sendText }));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));
vi.mock('@/lib/credits/burn', () => ({
  burnCredits: async () => ({ success: true }),
}));
vi.mock('./event-parse', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./event-parse')>()),
  parseEventsFromInput: parse,
}));

import { GET as agendaApi } from '@/app/api/v1/agenda/route';
import { sendPortalExpiryReminders } from '@/lib/portals/expiry-reminders';
import { calendarQuery } from '@/lib/whatsapp/inbound/chain/steps/calendar-query';
import { loadDailyAgenda } from './daily-agenda';
import { loadMemberCalendarEvents } from './member-events';
import { tryHandleOwnerScheduling } from './whatsapp-scheduler';

const SOON = new Date(Date.now() + 60_000);
const contactRecord = { id: 'c-1', account_id: 'acc', phone: '+919000000009' };

function seed(owner: string) {
  const linked = () => ({
    account_id: 'acc',
    user_id: 'agent-1',
    assigned_to: null,
    contact_id: 'c-1',
    contact: {
      id: 'c-1',
      account_id: owner,
      name: 'Linked Client',
      phone: '+919000000001',
    },
    property: {
      id: 'p-1',
      account_id: owner,
      title: 'Linked Villa',
      location: 'Linked Street',
    },
  });
  tables = {
    appointments: [
      {
        ...linked(),
        id: 'a-1',
        title: 'Own meeting',
        event_type: 'meeting',
        status: 'scheduled',
        start_time: SOON.toISOString(),
        end_time: SOON.toISOString(),
      },
    ],
    todos: [
      {
        ...linked(),
        id: 't-1',
        title: 'Own task',
        priority: 'medium',
        completed: false,
        due_date: SOON.toISOString(),
      },
    ],
    property_portal_listings: [
      {
        ...linked(),
        id: 'l-1',
        portal: 'housing',
        status: 'active',
        posted_at: new Date(Date.now() - 86_400_000).toISOString(),
        expires_on: new Date().toISOString().slice(0, 10),
      },
    ],
  };
}

async function whatsapp(text: string) {
  await tryHandleOwnerScheduling({
    contactRecord,
    conversation: { id: 'conv-1' },
    accountId: 'acc',
    userId: 'agent-1',
    accessToken: 'token',
    phoneNumberId: 'number-1',
    message: { id: 'm-1', type: 'text', text: { body: text } },
    contentText: text,
  } as never);
}

const istDate = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(SOON);

const readers: [string, string, string[], () => Promise<unknown>][] = [
  [
    'agenda PDF',
    'Own meeting',
    ['Linked Client'],
    () => loadDailyAgenda(database() as never, 'acc', 'agent-1', istDate()),
  ],
  [
    'calendar feed and Google sync',
    'Own meeting',
    ['Linked Client', 'Linked Villa'],
    () =>
      loadMemberCalendarEvents(
        database() as never,
        'acc',
        'agent-1',
        'https://example.invalid',
        new Date()
      ),
  ],
  [
    'agenda API',
    'Own meeting',
    ['Linked Client', 'Linked Villa', 'Linked Street'],
    async () =>
      (
        await (agendaApi as unknown as (req: Request) => Promise<Response>)(
          new Request('https://example.invalid/api/v1/agenda')
        )
      ).json(),
  ],
  [
    'WhatsApp "today" reply',
    'Own task',
    ['Linked Client', 'Linked Villa'],
    async () => {
      // No due date, so it is listed whatever the time of day.
      tables.todos[0].due_date = null;
      await whatsapp('today');
      return sendText.mock.calls;
    },
  ],
  [
    'event matching for a WhatsApp instruction',
    'Own meeting',
    ['Linked Client'],
    async () => {
      await whatsapp('Reschedule the meeting to tomorrow 5 pm');
      return parse.mock.calls;
    },
  ],
  [
    'schedule reply to a client',
    'Own meeting',
    ['Linked Villa', 'Linked Street'],
    async () => {
      await calendarQuery({
        accountId: 'acc',
        contactRecord,
        contentText: 'my schedule',
        conversation: { id: 'conv-1' },
      } as never);
      return sendText.mock.calls;
    },
  ],
  [
    'portal expiry reminder',
    'expires today',
    ['Linked Villa', 'p-1'],
    async () => {
      await sendPortalExpiryReminders();
      return notify.mock.calls;
    },
  ],
];

beforeEach(() => {
  sendText.mockReset().mockResolvedValue({ messageId: 'wamid.1' });
  notify.mockReset().mockResolvedValue({ inAppId: 'n-1', pushCount: 0 });
  parse.mockReset().mockResolvedValue([]);
});

describe.each(readers)('[CAL-029] %s', (_name, item, linked, read) => {
  it('shows the links of its own workspace', async () => {
    seed('acc');
    const shown = JSON.stringify(await read());
    for (const text of [item, ...linked]) expect(shown).toContain(text);
  });

  it('still lists the item, without anything of another workspace', async () => {
    seed('other');
    const shown = JSON.stringify(await read());
    expect(shown).toContain(item);
    for (const text of ['Linked', '9000000001']) {
      expect(shown).not.toContain(text);
    }
  });
});

it("[CAL-029] the schedule reply leaves out another workspace's event about the contact", async () => {
  seed('acc');
  tables.appointments[0].account_id = 'other';
  await readers[5][3]();
  expect(JSON.stringify(sendText.mock.calls)).not.toContain('Own meeting');
});

it('[CAL-029] the agenda API returns the same fields as before', async () => {
  seed('acc');
  const { appointments, todos } = (await readers[2][3]()) as {
    appointments: Row[];
    todos: Row[];
  };
  for (const row of [appointments[0], todos[0]]) {
    expect(Object.keys(row.contact as Row)).toEqual(['id', 'name', 'phone']);
    expect(row.property).not.toHaveProperty('account_id');
    expect(row).not.toHaveProperty('account_id');
  }
});
