import { beforeEach, describe, expect, it, vi } from 'vitest';

// Staff reminders name the people and property on an event or to-do. A link
// into another workspace must not put that workspace's details in them.
type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
const send = vi.fn();
const notify = vi.fn();

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (...args: unknown[]) => send(...args),
}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: (...args: unknown[]) => notify(...args),
}));
vi.mock('@/lib/whatsapp/bot-message-target', () => ({
  recordBotTarget: async () => undefined,
}));
vi.mock('@/lib/notifications/quiet-hours', () => ({
  resolveQuietPeriod: async () => ({ isQuiet: false, deliverAt: null }),
}));
vi.mock('@/lib/calendar/agenda-pdf-link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/calendar/agenda-pdf-link')>()),
  agendaPdfLinkFor: () => null,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const result = { data: tables[table] ?? [], error: null };
      const query: Row = {
        insert: async () => ({ error: null }),
        maybeSingle: async () => ({ data: result.data[0], error: null }),
        then: (resolve: (value: typeof result) => unknown) => resolve(result),
      };
      for (const step of ['select', 'update', 'eq', 'gt', 'gte', 'lt', 'lte']) {
        query[step] = () => query;
      }
      for (const step of ['in', 'is', 'not', 'order'])
        query[step] = () => query;
      return query;
    },
  }),
}));

import {
  sendAgentEventReminders,
  sendDailyScheduleDigests,
  sendOverdueNudges,
} from './agent-reminders';
import { sendDueTodoReminders } from './todo-reminders';

const NOW = new Date('2026-10-11T04:00:00Z');

function links(owner: string) {
  return {
    contact_ids: ['c-1', 'c-2'],
    contact: {
      id: 'c-1',
      account_id: owner,
      name: 'Linked Client',
      phone: '+919876543201',
    },
    liaison: {
      id: 'l-1',
      account_id: owner,
      name: 'Linked Liaison',
      phone: '+919876543203',
    },
    property: {
      id: 'p-1',
      account_id: owner,
      title: 'Linked Villa',
      property_code: 'LINKED-CODE',
      location: 'Linked Street',
    },
  };
}

function seed(owner: string) {
  const shared = { account_id: 'acc', user_id: 'agent-1', assigned_to: null };
  tables = {
    profiles: [
      {
        user_id: 'agent-1',
        account_id: 'acc',
        phone: '+919876543210',
        full_name: 'Test Agent',
      },
    ],
    contacts: [
      {
        id: 'c-2',
        account_id: owner,
        name: 'Linked Partner',
        phone: '+919876543202',
      },
    ],
    appointments: [
      {
        ...shared,
        ...links(owner),
        id: 'a-1',
        title: 'Own meeting',
        event_type: 'meeting',
        start_time: '2026-10-11T04:30:00Z',
        end_time: '2026-10-11T05:30:00Z',
        status: 'scheduled',
        location: null,
      },
    ],
    todos: [
      {
        ...shared,
        ...links(owner),
        id: 't-1',
        title: 'Own task',
        due_date: '2026-10-11T03:30:00Z',
        priority: 'medium',
        description: null,
      },
    ],
  };
}

beforeEach(() => {
  send
    .mockReset()
    .mockResolvedValue({ success: true, whatsappMessageId: 'wamid.1' });
  notify.mockReset().mockResolvedValue({ inAppId: 'n-1', pushCount: 0 });
});

describe.each([
  ['event reminder', sendAgentEventReminders, 'Own meeting'],
  ['morning digest', sendDailyScheduleDigests, 'Own meeting'],
  ['overdue nudge', sendOverdueNudges, 'Own meeting'],
  ['to-do reminder', sendDueTodoReminders, 'Own task'],
])('[CAL-028] %s', (_name, run, title) => {
  const messages = () => JSON.stringify([send.mock.calls, notify.mock.calls]);

  it('names the contact of its own workspace', async () => {
    seed('acc');
    await run(NOW);
    expect(messages()).toContain(title);
    expect(messages()).toContain('Linked Client');
  });

  it('still goes out, with nothing from another workspace in it', async () => {
    seed('other');
    await run(NOW);
    expect(messages()).toContain(title);
    expect(messages()).not.toMatch(/linked|98765432(01|02|03)|c-1|c-2/i);
  });
});
