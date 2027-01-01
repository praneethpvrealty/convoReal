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
import { literal, localClient, type Hooks } from '@/test/local-db/client';

// The real card code against the real tables, policies, triggers and
// constraints, in a private database this run creates and deletes. Every id
// and name is made up, and nothing may leave the machine.
const admin = vi.hoisted(() => ({ hooks: {} as Hooks }));
const socketDir = inject('localDbSocketDir');
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => localClient(socketDir, null, admin.hooks),
}));

import type { AccountContext } from '@/lib/auth/account';
import { COMMAND_CONFIRM_WINDOW_MS } from './commands';
import {
  cancelCopilotCommand,
  confirmCopilotCommand,
  editCopilotCommand,
} from './command-store';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOME = id(1);
const AWAY = id(2);
const AGENT = id(11);
const COLLEAGUE = id(12);
const READ_ONLY = id(13);
const OUTSIDER = id(14);
const CONTACT = id(21);
const OTHER_CONTACT = id(22);
const MERGED_CONTACT = id(23);
const AWAY_CONTACT = id(24);
const HIDDEN_CONTACT = id(25);

const sql = (text: string) => runSql(socketDir, text);
const json = async (query: string) =>
  JSON.parse(await sql(`SELECT COALESCE(json_agg(q), '[]') FROM (${query}) q`));

function member(userId: string, accountId = HOME, hooks: Hooks = {}) {
  return {
    userId,
    accountId,
    supabase: localClient(socketDir, userId, hooks),
  } as unknown as AccountContext;
}

beforeEach(async () => {
  admin.hooks = {};
  vi.stubGlobal('fetch', () => {
    throw new Error('These tests may not use the network');
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const people = [
    [AGENT, HOME, false],
    [COLLEAGUE, HOME, false],
    [READ_ONLY, HOME, true],
    [OUTSIDER, AWAY, false],
  ] as const;
  // Sign-up triggers are not under test, so people are placed directly.
  await sql(`
    TRUNCATE auth.users, accounts CASCADE;
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES
      ${people.map(([user]) => `('${user}', '${user}@example.invalid')`).join(', ')};
    INSERT INTO accounts (id, name, owner_user_id) VALUES
      ('${HOME}', 'Home', '${AGENT}'), ('${AWAY}', 'Away', '${OUTSIDER}');
    INSERT INTO profiles (user_id, full_name, email, account_id, account_role, org_role, is_read_only)
    VALUES ${people
      .map(
        ([user, account, readOnly]) =>
          `('${user}', 'Test Person', '${user}@example.invalid', '${account}', 'agent', 'org_agent', ${readOnly})`
      )
      .join(', ')};
    SET session_replication_role = origin;
    INSERT INTO contacts (id, account_id, user_id, assigned_agent_id, name, phone, is_merged) VALUES
      ('${CONTACT}', '${HOME}', '${AGENT}', '${AGENT}', 'Sample One', '+910000000001', FALSE),
      ('${OTHER_CONTACT}', '${HOME}', '${AGENT}', '${AGENT}', 'Sample Two', '+910000000002', FALSE),
      ('${MERGED_CONTACT}', '${HOME}', '${AGENT}', '${AGENT}', 'Sample Old', '+910000000003', TRUE),
      ('${AWAY_CONTACT}', '${AWAY}', '${OUTSIDER}', '${OUTSIDER}', 'Sample Away', '+910000000004', FALSE),
      ('${HIDDEN_CONTACT}', '${HOME}', '${COLLEAGUE}', '${COLLEAGUE}', 'Sample Hidden', '+910000000005', FALSE);
  `);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const START = '2030-01-08T04:30:00+00:00';
async function propose({
  kind = 'appointment',
  userId = AGENT,
  contactId = CONTACT as string | null,
  age = '0 seconds',
} = {}) {
  const payload = {
    kind,
    title: 'Sample meeting',
    event_type: 'meeting',
    start_time: START,
    end_time: '2030-01-08T05:30:00+00:00',
    contact_id: contactId,
    contact_name: contactId && 'Sample One',
    priority: 'medium',
    transcript: 'Sample request',
  };
  const type = kind === 'appointment' ? 'create_event' : 'create_task';
  const actionId = await sql(`
    INSERT INTO copilot_commands (account_id, user_id, group_id, command_type, payload, created_at)
    VALUES ('${HOME}', '${userId}', gen_random_uuid(), '${type}', ${literal(JSON.stringify(payload))}, NOW() - INTERVAL '${age}')
    RETURNING id`);
  const request = { actionId, type, platform: 'web' as const };
  return {
    edit: (changes: object) => ({ ...request, changes }) as never,
    confirm: { ...request, decision: 'confirm' } as never,
    cancel: { ...request, decision: 'cancel' } as never,
  };
}
const command = async () =>
  (
    await json(
      'SELECT status, entity_id, payload, updated_at FROM copilot_commands'
    )
  )[0];
const meetings = () =>
  json(
    'SELECT id, title, contact_id, contact_ids, account_id, user_id, start_time FROM appointments'
  );

/** Holds callers until `size` of them have arrived, then frees them all. */
function barrier(size: number) {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  let waiting = 0;
  return () => {
    waiting += 1;
    if (waiting >= size) open();
    return opened;
  };
}
const outcomes = async (calls: Promise<unknown>[]) =>
  (await Promise.allSettled(calls)).map((result) =>
    result.status === 'fulfilled' ? 'ok' : result.reason.status
  );

describe('who may use a card', () => {
  it('lets the member who asked edit and confirm it', async () => {
    const card = await propose();
    await editCopilotCommand(
      member(AGENT),
      card.edit({ title: 'Changed', time: '17:00', contactId: OTHER_CONTACT })
    );
    expect(await meetings()).toEqual([]);
    await confirmCopilotCommand(member(AGENT), card.confirm);
    expect(await meetings()).toEqual([
      expect.objectContaining({
        title: 'Changed',
        start_time: '2030-01-08T11:30:00+00:00',
        contact_id: OTHER_CONTACT,
        contact_ids: [OTHER_CONTACT],
        account_id: HOME,
        user_id: AGENT,
      }),
    ]);
  });

  it.each([
    ['a colleague', COLLEAGUE, HOME],
    ['another workspace', OUTSIDER, AWAY],
    ['the same person acting in another workspace', AGENT, AWAY],
  ])('hides it from %s', async (_who, userId, accountId) => {
    const card = await propose();
    const before = await command();
    for (const call of [
      () =>
        editCopilotCommand(
          member(userId, accountId),
          card.edit({ title: 'X' })
        ),
      () => confirmCopilotCommand(member(userId, accountId), card.confirm),
      () => cancelCopilotCommand(member(userId, accountId), card.cancel),
    ]) {
      await expect(call()).rejects.toMatchObject({ status: 404 });
    }
    expect(await command()).toEqual(before);
    expect(await meetings()).toEqual([]);
  });

  it('lets no signed-in member write the stored card directly, and shows it only inside its workspace', async () => {
    await propose();
    const change = { payload: { title: 'Forged' } };
    for (const userId of [AGENT, READ_ONLY, OUTSIDER]) {
      const { error } = await localClient(socketDir, userId)
        .from('copilot_commands')
        .update(change)
        .eq('account_id', HOME);
      expect(error?.code).toBe('42501');
    }
    const visible = async (userId: string) =>
      (
        await localClient(socketDir, userId)
          .from('copilot_commands')
          .select('id')
      ).data;
    expect(await visible(AGENT)).toHaveLength(1);
    expect(await visible(OUTSIDER)).toHaveLength(0);
  });
});

describe('read-only members', () => {
  it.each(['appointment', 'todo'])(
    'the database refuses to save their %s, and the card stays unsaved',
    async (kind) => {
      const card = await propose({ kind, userId: READ_ONLY, contactId: null });
      await expect(
        confirmCopilotCommand(member(READ_ONLY), card.confirm)
      ).rejects.toMatchObject({ status: 403 });
      expect(await json('SELECT id FROM appointments')).toEqual([]);
      expect(await json('SELECT id FROM todos')).toEqual([]);
      expect((await command()).status).toBe('proposed');
    }
  );

  it('cannot add, change or delete a meeting directly, and can still read it', async () => {
    const card = await propose();
    await confirmCopilotCommand(member(AGENT), card.confirm);
    const reader = localClient(socketDir, READ_ONLY);
    const insert = await reader.from('appointments').insert({
      account_id: HOME,
      user_id: READ_ONLY,
      title: 'Direct',
      event_type: 'meeting',
      start_time: START,
      end_time: START,
    });
    expect(insert.error?.code).toBe('42501');
    const update = await reader
      .from('appointments')
      .update({ title: 'Direct' })
      .eq('account_id', HOME)
      .select('id');
    expect(update.data).toEqual([]);
    const claims = JSON.stringify({ sub: READ_ONLY, role: 'authenticated' });
    await sql(`BEGIN; SET LOCAL ROLE authenticated;
      SET LOCAL request.jwt.claims = ${literal(claims)};
      DELETE FROM appointments; COMMIT;`);
    expect((await reader.from('appointments').select('title')).data).toEqual([
      { title: 'Sample meeting' },
    ]);
  });
});

describe('the contact on a card', () => {
  it.each([
    ['of another workspace', AWAY_CONTACT],
    ['that was merged', MERGED_CONTACT],
    ['assigned to a colleague', HIDDEN_CONTACT],
  ])('cannot be set to one %s', async (_which, contactId) => {
    const card = await propose();
    await expect(
      editCopilotCommand(member(AGENT), card.edit({ contactId }))
    ).rejects.toMatchObject({ status: 404 });
    expect((await command()).payload.contact_id).toBe(CONTACT);
  });

  it.each(['appointment', 'todo'])(
    'is checked again when a %s is confirmed',
    async (kind) => {
      const card = await propose({ kind });
      await sql(
        `UPDATE contacts SET is_merged = TRUE, merged_into_id = '${OTHER_CONTACT}' WHERE id = '${CONTACT}'`
      );
      await expect(
        confirmCopilotCommand(member(AGENT), card.confirm)
      ).rejects.toMatchObject({ status: 409 });
      expect((await command()).status).toBe('proposed');

      await editCopilotCommand(
        member(AGENT),
        card.edit({ contactId: OTHER_CONTACT })
      );
      await confirmCopilotCommand(member(AGENT), card.confirm);
      const table = kind === 'appointment' ? 'appointments' : 'todos';
      expect(await json(`SELECT contact_id FROM ${table}`)).toEqual([
        { contact_id: OTHER_CONTACT },
      ]);
    }
  );

  it('is refused on confirm when the stored card names another workspace', async () => {
    const card = await propose({ contactId: AWAY_CONTACT });
    await expect(
      confirmCopilotCommand(member(AGENT), card.confirm)
    ).rejects.toMatchObject({ status: 409 });
    expect(await meetings()).toEqual([]);
  });

  it.each([
    ['appointments', { contact_id: AWAY_CONTACT }],
    ['appointments', { contact_ids: [CONTACT, AWAY_CONTACT] }],
    ['todos', { contact_id: AWAY_CONTACT }],
  ])(
    'the database itself refuses another workspace on %s %j',
    async (table, link) => {
      const times = {
        event_type: 'meeting',
        start_time: START,
        end_time: START,
      };
      const base = {
        account_id: HOME,
        user_id: AGENT,
        title: 'Direct',
        ...(table === 'appointments' ? times : {}),
      };
      // A member's own client, and the service role that skips RLS.
      for (const userId of [AGENT, null]) {
        const client = localClient(socketDir, userId);
        const insert = await client.from(table).insert({ ...base, ...link });
        expect(insert.error?.code).toBe('23514');
        await sql(`DELETE FROM ${table}`);
        expect(
          (await client.from(table).insert({ ...base, contact_id: CONTACT }))
            .error
        ).toBeNull();
        const update = await client
          .from(table)
          .update(link)
          .eq('account_id', HOME);
        expect(update.error?.code).toBe('23514');
        await sql(`DELETE FROM ${table}`);
      }
    }
  );

  it('an old bad link does not block other changes to the meeting', async () => {
    await sql(`SET session_replication_role = replica;
      INSERT INTO appointments (account_id, user_id, title, event_type, start_time, end_time, contact_id, contact_ids)
      VALUES ('${HOME}', '${AGENT}', 'Old', 'meeting', '${START}', '${START}', '${AWAY_CONTACT}', ARRAY['${AWAY_CONTACT}']::uuid[])`);
    const { error } = await localClient(socketDir, AGENT)
      .from('appointments')
      .update({
        title: 'Renamed',
        contact_id: AWAY_CONTACT,
        contact_ids: [AWAY_CONTACT],
      })
      .eq('account_id', HOME);
    expect(error).toBeNull();
  });
});

describe('expiry', () => {
  it('follows the time the database stored', async () => {
    const card = await propose({ age: '24 hours 1 minute' });
    await expect(
      editCopilotCommand(member(AGENT), card.edit({ title: 'X' }))
    ).rejects.toMatchObject({ status: 410 });
    await expect(
      confirmCopilotCommand(member(AGENT), card.confirm)
    ).rejects.toMatchObject({ status: 410 });
    expect(await meetings()).toEqual([]);
  });

  it('an edit does not extend it, and the last moment still works', async () => {
    const card = await propose({ age: '23 hours' });
    await editCopilotCommand(member(AGENT), card.edit({ title: 'Kept' }));
    const [{ created_at }] = await json(
      'SELECT created_at FROM copilot_commands'
    );
    const end = Date.parse(created_at) + COMMAND_CONFIRM_WINDOW_MS;
    await expect(
      confirmCopilotCommand(member(AGENT), card.confirm, new Date(end + 1))
    ).rejects.toMatchObject({ status: 410 });
    await confirmCopilotCommand(member(AGENT), card.confirm, new Date(end));
    expect(await meetings()).toHaveLength(1);
  });
});

describe('an edit and a confirm at the same time', () => {
  it('the edit lands first: confirm is refused, then saves the edited card', async () => {
    const card = await propose();
    let edited = false;
    admin.hooks = {
      before: async ({ action, values }) => {
        if (edited || action !== 'update' || values?.status !== 'confirming') {
          return;
        }
        edited = true;
        await editCopilotCommand(member(AGENT), card.edit({ title: 'Edited' }));
      },
    };
    await expect(
      confirmCopilotCommand(member(AGENT), card.confirm)
    ).rejects.toMatchObject({ status: 409 });
    expect(await meetings()).toEqual([]);
    await confirmCopilotCommand(member(AGENT), card.confirm);
    expect(await meetings()).toEqual([
      expect.objectContaining({ title: 'Edited' }),
    ]);
  });

  it('the confirm lands first: the edit is refused and the saved meeting is the confirmed one', async () => {
    const card = await propose();
    let confirmed = false;
    admin.hooks = {
      before: async ({ action, values }) => {
        if (confirmed || action !== 'update' || !values?.payload) return;
        confirmed = true;
        await confirmCopilotCommand(member(AGENT), card.confirm);
      },
    };
    await expect(
      editCopilotCommand(member(AGENT), card.edit({ title: 'Edited' }))
    ).rejects.toMatchObject({ status: 409 });
    expect(await meetings()).toEqual([
      expect.objectContaining({ title: 'Sample meeting' }),
    ]);
  });

  it('released together on separate connections, exactly one wins every time', async () => {
    for (let round = 0; round < 15; round += 1) {
      await sql('DELETE FROM appointments; DELETE FROM copilot_commands;');
      const card = await propose();
      const meet = barrier(2);
      admin.hooks = {
        before: ({ action, values }) =>
          action === 'update' &&
          (values?.payload || values?.status === 'confirming')
            ? meet()
            : undefined,
      };
      const [edit, confirm] = await outcomes([
        editCopilotCommand(member(AGENT), card.edit({ title: 'Edited' })),
        confirmCopilotCommand(member(AGENT), card.confirm),
      ]);
      expect([edit, confirm].sort()).toEqual([409, 'ok']);
      const titles = (await meetings()).map((m: { title: string }) => m.title);
      expect(titles).toEqual(confirm === 'ok' ? ['Sample meeting'] : []);
      expect((await command()).payload.title).toBe(
        confirm === 'ok' ? 'Sample meeting' : 'Edited'
      );
    }
  });

  it('a second writer waiting on the row lock sees the first one commit and loses', async () => {
    const card = await propose();
    // Another connection changes the row and holds its lock for a moment.
    const holder = sql(`BEGIN;
      UPDATE copilot_commands SET payload = jsonb_set(payload, '{title}', '"Held"');
      SELECT pg_advisory_lock(1);
      SELECT pg_sleep(0.6);
      COMMIT;`);
    await vi.waitFor(async () =>
      expect(
        await sql(`SELECT count(*) FROM pg_locks WHERE locktype = 'advisory'`)
      ).toBe('1')
    );
    await expect(
      confirmCopilotCommand(member(AGENT), card.confirm)
    ).rejects.toMatchObject({ status: 409 });
    await holder;
    expect(await meetings()).toEqual([]);
    expect((await command()).payload.title).toBe('Held');
  });
});

describe('retries', () => {
  it('two confirms released together save one meeting', async () => {
    for (let round = 0; round < 10; round += 1) {
      await sql('DELETE FROM appointments; DELETE FROM copilot_commands;');
      const card = await propose();
      const meet = barrier(2);
      admin.hooks = {
        before: ({ values }) =>
          values?.status === 'confirming' ? meet() : undefined,
      };
      const results = await outcomes([
        confirmCopilotCommand(member(AGENT), card.confirm),
        confirmCopilotCommand(member(AGENT), card.confirm),
      ]);
      expect(results.sort()).toEqual([409, 'ok']);
      expect(await meetings()).toHaveLength(1);
    }
  });

  it('a repeat after success returns the same meeting', async () => {
    const card = await propose();
    const first = await confirmCopilotCommand(member(AGENT), card.confirm);
    const again = await confirmCopilotCommand(member(AGENT), card.confirm);
    expect(again).toMatchObject({ replayed: true, entityId: first.entityId });
    expect(await meetings()).toHaveLength(1);
  });

  it.each([
    ['before the meeting was written', 'before'],
    ['after the meeting was written', 'after'],
  ] as const)(
    'a crash %s is finished by a later retry, once',
    async (_when, moment) => {
      const card = await propose();
      const crash: Hooks = {
        [moment]: ({ action }: { action: string }) => {
          if (action === 'insert') throw new Error('process died');
        },
      };
      await expect(
        confirmCopilotCommand(member(AGENT, HOME, crash), card.confirm)
      ).rejects.toThrow('process died');
      expect((await command()).status).toBe('confirming');
      await expect(
        confirmCopilotCommand(member(AGENT), card.confirm)
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        editCopilotCommand(member(AGENT), card.edit({ title: 'X' }))
      ).rejects.toMatchObject({ status: 409 });

      const later = new Date(Date.now() + 3 * 60_000);
      await confirmCopilotCommand(member(AGENT), card.confirm, later);
      const { status, entity_id } = await command();
      expect(status).toBe('confirmed');
      expect((await meetings()).map((m: { id: string }) => m.id)).toEqual([
        entity_id,
      ]);
    }
  );
});
