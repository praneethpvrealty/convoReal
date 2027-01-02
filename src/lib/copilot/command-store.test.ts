import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tables, parseEventsFromInput, getAccountPlan, hasGeminiKey } =
  vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    parseEventsFromInput: vi.fn(),
    getAccountPlan: vi.fn(),
    hasGeminiKey: vi.fn(),
  }));

type Row = Record<string, unknown>;

function client(failInsert?: { table: string; code: string }) {
  return {
    rpc(_name: string, args: Record<string, unknown>) {
      const rows = (tables.copilot_commands ??= []);
      const used = rows.filter(
        (row) =>
          row.account_id === args.p_account_id &&
          row.metered === true &&
          String(row.created_at) >= String(args.p_since)
      ).length;
      if (used >= Number(args.p_limit)) {
        return Promise.resolve({
          data: [{ reservation_id: null, used }],
          error: null,
        });
      }
      const id = globalThis.crypto.randomUUID();
      rows.push({
        id,
        account_id: args.p_account_id,
        user_id: args.p_user_id,
        group_id: id,
        metered: true,
        command_type: args.p_command_type,
        platform: args.p_platform,
        via_voice: args.p_via_voice,
        status: 'empty',
        payload: {},
        entity_id: null,
        confirmed_at: null,
        created_at: new Date().toISOString(),
        updated_at: 't0',
      });
      return Promise.resolve({
        data: [{ reservation_id: id, used: used + 1 }],
        error: null,
      });
    },
    from(table: string) {
      const rows = (tables[table] ??= []);
      const filters: ((row: Row) => boolean)[] = [];
      let patch: Row | null = null;
      let head = false;
      const run = () => {
        const hit = rows.filter((row) => filters.every((f) => f(row)));
        if (patch) {
          for (const row of hit) {
            Object.assign(row, patch, {
              updated_at: `${String(row.updated_at)}+`,
            });
          }
        }
        return hit;
      };
      const query = {
        select(_columns?: string, options?: { head?: boolean }) {
          head = Boolean(options?.head);
          return query;
        },
        insert(value: Row | Row[]) {
          if (failInsert?.table === table) {
            return Promise.resolve({
              error: { code: failInsert.code, message: 'denied' },
            });
          }
          for (const row of Array.isArray(value) ? value : [value]) {
            rows.push({
              status: 'proposed',
              metered: false,
              entity_id: null,
              confirmed_at: null,
              created_at: new Date().toISOString(),
              updated_at: 't0',
              ...row,
            });
          }
          return Promise.resolve({ error: null });
        },
        update(value: Row) {
          patch = value;
          return query;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return query;
        },
        gte(column: string, value: string) {
          filters.push((row) => String(row[column]) >= value);
          return query;
        },
        maybeSingle() {
          return Promise.resolve({ data: run()[0] ?? null, error: null });
        },
        then(resolve: (value: unknown) => void) {
          const hit = run();
          resolve(
            head
              ? { count: hit.length, error: null }
              : { data: hit, error: null }
          );
        },
      };
      return query;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => client() }));
vi.mock('@/lib/ai/gemini-keys', () => ({ hasGeminiKey }));
vi.mock('@/lib/billing/gates', () => ({ getAccountPlan }));
vi.mock('@/lib/calendar/event-parse', async (original) => ({
  ...(await original<typeof import('@/lib/calendar/event-parse')>()),
  parseEventsFromInput,
}));

import type { AccountContext } from '@/lib/auth/account';
import {
  cancelCopilotCommand,
  CommandError,
  confirmCopilotCommand,
  editCopilotCommand,
  runCopilotCommand,
  runCopilotCommandReplacing,
} from './command-store';

function ctx(
  overrides: Partial<AccountContext> = {},
  failInsert?: { table: string; code: string }
): AccountContext {
  return {
    userId: 'user-1',
    accountId: 'account-1',
    supabase: client(failInsert),
    ...overrides,
  } as unknown as AccountContext;
}

const visit = {
  intent: 'schedule',
  title: 'Site visit with Ramesh',
  event_type: 'site_visit',
  start_time: '2026-12-19T17:00',
  end_time: null,
  duration_minutes: null,
  contact_name: 'Ramesh',
  counterparty_name: null,
  service_provider_role: null,
  property_hint: null,
  assignee_name: null,
  recipient_name: null,
  location: null,
  priority: 'medium',
  notes: null,
  transcript: null,
  day_of_week: null,
};

const run = (context = ctx(), viaVoice = false) =>
  runCopilotCommand(context, {
    kind: 'schedule',
    message: 'Site visit with Ramesh tomorrow 5 pm',
    platform: 'mobile',
    viaVoice,
  });

beforeEach(() => {
  for (const key of Object.keys(tables)) delete tables[key];
  tables.profiles = [
    { account_id: 'account-1', user_id: 'user-1', full_name: 'Asha' },
  ];
  tables.contacts = [
    {
      account_id: 'account-1',
      id: 'contact-1',
      name: 'Ramesh',
      phone: '919812345610',
      last_inquired_property_id: null,
      name_tag: null,
      is_merged: false,
    },
  ];
  tables.properties = [];
  parseEventsFromInput.mockReset().mockResolvedValue([visit]);
  getAccountPlan.mockReset().mockResolvedValue('starter');
  hasGeminiKey.mockReset().mockResolvedValue(true);
});

describe('runCopilotCommandReplacing', () => {
  const correct = (replacedId: string, context = ctx()) =>
    runCopilotCommandReplacing(
      context,
      {
        kind: 'schedule',
        message: 'Site visit with Ramesh tomorrow 5 pm. Correction: make it 6',
        platform: 'mobile',
        viaVoice: true,
      },
      replacedId
    );
  const row = (id: string) =>
    tables.copilot_commands.find((entry) => entry.id === id);

  it('[CPL-058] replaces the waiting draft without a second command', async () => {
    const first = await run();
    const second = await correct(first.actions[0].id);
    expect(second.actions).toHaveLength(1);
    expect(second.meter).toMatchObject({ used: 1, remaining: 19 });
    expect(row(first.actions[0].id)).toMatchObject({
      status: 'cancelled',
      metered: false,
    });
    expect(row(second.actions[0].id)).toMatchObject({
      status: 'proposed',
      metered: true,
    });
  });

  it('[CPL-058] corrects a draft made with the last command of the month', async () => {
    tables.copilot_commands = Array.from({ length: 19 }, (_, index) => ({
      id: `used-${index}`,
      account_id: 'account-1',
      metered: true,
      created_at: new Date().toISOString(),
    }));
    const first = await run();
    expect(first.meter?.remaining).toBe(0);
    const second = await correct(first.actions[0].id);
    expect(second.actions).toHaveLength(1);
    expect(second.meter).toMatchObject({ used: 20, remaining: 0 });
  });

  it('[CPL-058] keeps the waiting draft when the correction makes no new one', async () => {
    const first = await run();
    parseEventsFromInput.mockResolvedValue([{ ...visit, intent: 'none' }]);
    expect((await correct(first.actions[0].id)).actions).toEqual([]);
    expect(row(first.actions[0].id)).toMatchObject({
      status: 'proposed',
      metered: true,
    });

    parseEventsFromInput.mockRejectedValue(new Error('down'));
    await correct(first.actions[0].id);
    expect(row(first.actions[0].id)).toMatchObject({
      status: 'proposed',
      metered: true,
    });
  });

  it('[CPL-058] counts a draft the member saved while its correction was being read', async () => {
    const first = await run();
    const waiting = row(first.actions[0].id)!;
    parseEventsFromInput.mockImplementationOnce(async () => {
      expect(waiting.metered).toBe(false);
      waiting.status = 'confirmed';
      return [visit];
    });
    const second = await correct(first.actions[0].id);
    expect(second.actions).toHaveLength(1);
    expect(waiting).toMatchObject({ status: 'confirmed', metered: true });
    expect(row(second.actions[0].id)).toMatchObject({ metered: true });
    expect(
      tables.copilot_commands.filter((entry) => entry.metered === true)
    ).toHaveLength(2);
  });

  it('[CPL-058] leaves a saved draft and another member’s draft alone, and counts the new one', async () => {
    const first = await run();
    const saved = row(first.actions[0].id)!;
    saved.status = 'confirmed';
    const second = await correct(first.actions[0].id);
    expect(second.meter?.used).toBe(2);
    expect(saved).toMatchObject({ status: 'confirmed', metered: true });

    const theirs = await run(ctx({ userId: 'user-2' }));
    const third = await correct(theirs.actions[0].id);
    expect(third.meter?.used).toBe(4);
    expect(row(theirs.actions[0].id)).toMatchObject({
      status: 'proposed',
      metered: true,
    });
  });
});

describe('runCopilotCommand', () => {
  it('[CPL-008] stores the proposal and returns a card, writing no record', async () => {
    const outcome = await run(ctx(), true);
    expect(outcome.actions).toHaveLength(1);
    expect(outcome.actions[0].type).toBe('create_event');
    expect(outcome.meter).toMatchObject({ used: 1, limit: 20, remaining: 19 });
    expect(outcome.reply).toContain('19 of 20');
    expect(tables.copilot_commands).toHaveLength(1);
    expect(tables.copilot_commands[0]).toMatchObject({
      id: outcome.actions[0].id,
      account_id: 'account-1',
      user_id: 'user-1',
      status: 'proposed',
      metered: true,
      via_voice: true,
      platform: 'mobile',
    });
    expect(tables.appointments ?? []).toHaveLength(0);
  });

  it('[CPL-010] counts one instruction once however many cards it makes', async () => {
    parseEventsFromInput.mockResolvedValue([
      visit,
      { ...visit, intent: 'task', title: 'Carry the keys' },
    ]);
    const outcome = await run();
    expect(outcome.actions.map((action) => action.type)).toEqual([
      'create_event',
      'create_task',
    ]);
    expect(
      tables.copilot_commands.filter((row) => row.metered === true)
    ).toHaveLength(1);
    expect(outcome.meter?.used).toBe(1);
  });

  it('[CPL-010] stops at the allowance without a model call or a charge', async () => {
    tables.copilot_commands = Array.from({ length: 20 }, (_, index) => ({
      id: `used-${index}`,
      account_id: 'account-1',
      metered: true,
      created_at: new Date().toISOString(),
    }));
    const outcome = await run();
    expect(outcome.actions).toEqual([]);
    expect(outcome.reply).toContain('all 20');
    expect(parseEventsFromInput).not.toHaveBeenCalled();
    expect(tables.copilot_commands).toHaveLength(20);
  });

  it('[CPL-010] ignores another account and last month when counting', async () => {
    tables.copilot_commands = [
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `other-${index}`,
        account_id: 'account-2',
        metered: true,
        created_at: new Date().toISOString(),
      })),
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `old-${index}`,
        account_id: 'account-1',
        metered: true,
        created_at: '2020-01-01T00:00:00.000Z',
      })),
    ];
    const outcome = await run();
    expect(outcome.meter?.used).toBe(1);
    expect(outcome.actions).toHaveLength(1);
  });

  it('[CPL-010] does not count an instruction that produced nothing', async () => {
    parseEventsFromInput.mockResolvedValue([{ ...visit, intent: 'none' }]);
    const outcome = await run();
    expect(outcome.actions).toEqual([]);
    expect(outcome.meter?.used).toBe(0);
    expect(tables.copilot_commands[0]).toMatchObject({
      status: 'empty',
      metered: false,
    });
  });

  it('does not count a failed read', async () => {
    parseEventsFromInput.mockRejectedValue(new Error('down'));
    const outcome = await run();
    expect(outcome.actions).toEqual([]);
    expect(tables.copilot_commands).toHaveLength(1);
    expect(tables.copilot_commands[0]).toMatchObject({
      status: 'empty',
      metered: false,
    });
  });

  it('[CPL-010] lets only one of two simultaneous instructions take the last command', async () => {
    tables.copilot_commands = Array.from({ length: 19 }, (_, index) => ({
      id: `used-${index}`,
      account_id: 'account-1',
      metered: true,
      created_at: new Date().toISOString(),
    }));
    const outcomes = await Promise.all([run(), run(ctx({ userId: 'user-2' }))]);
    expect(
      outcomes.filter((outcome) => outcome.actions.length === 1)
    ).toHaveLength(1);
    expect(parseEventsFromInput).toHaveBeenCalledTimes(1);
    expect(
      tables.copilot_commands.filter((row) => row.metered === true)
    ).toHaveLength(20);
  });

  it('[CPL-008] never swaps in another contact for a name it could not find', async () => {
    tables.properties = [
      {
        account_id: 'account-1',
        id: 'property-1',
        title: 'JP Nagar Plot',
        property_code: 'PROP-1',
        location: 'JP Nagar',
        sublocality: null,
      },
    ];
    tables.contacts = [
      {
        account_id: 'account-1',
        id: 'contact-9',
        name: 'Existing Buyer',
        phone: '919812345611',
        last_inquired_property_id: 'property-1',
        name_tag: null,
      },
    ];
    parseEventsFromInput.mockResolvedValue([
      { ...visit, contact_name: 'New Buyer', property_hint: 'JP Nagar Plot' },
    ]);
    const outcome = await run();
    const card = outcome.actions[0];
    const withField =
      'fields' in card
        ? card.fields.find((field) => field.label === 'With')?.value
        : undefined;
    expect(withField).toContain('New Buyer');
    expect(withField).toContain('not found');
    expect(tables.copilot_commands[0].payload).toMatchObject({
      contact_id: null,
      property_id: 'property-1',
    });
  });
});

describe('confirmCopilotCommand', () => {
  async function proposed(context = ctx()) {
    const outcome = await run(context);
    return {
      actionId: outcome.actions[0].id,
      type: 'create_event' as const,
      platform: 'web' as const,
      decision: 'confirm' as const,
    };
  }

  it('[CPL-009] saves the stored fields once and replays a retry', async () => {
    const request = await proposed();
    const first = await confirmCopilotCommand(ctx(), request);
    expect(first).toMatchObject({
      status: 'created',
      replayed: false,
      navigateTo: '/calendar',
    });
    expect(tables.appointments).toHaveLength(1);
    expect(tables.appointments[0]).toMatchObject({
      id: first.entityId,
      account_id: 'account-1',
      user_id: 'user-1',
      assigned_to: 'user-1',
      title: 'Site visit with Ramesh',
      contact_id: 'contact-1',
      status: 'scheduled',
      source: 'web',
    });
    const again = await confirmCopilotCommand(ctx(), request);
    expect(again).toMatchObject({ entityId: first.entityId, replayed: true });
    expect(tables.appointments).toHaveLength(1);
  });

  it("[CPL-009] refuses another member's or another account's card", async () => {
    const request = await proposed();
    await expect(
      confirmCopilotCommand(ctx({ userId: 'user-2' }), request)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      confirmCopilotCommand(ctx({ accountId: 'account-2' }), request)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      confirmCopilotCommand(ctx(), { ...request, type: 'create_task' })
    ).rejects.toMatchObject({ status: 404 });
    expect(tables.appointments ?? []).toHaveLength(0);
  });

  it('[CPL-009] refuses a cancelled or expired card', async () => {
    const cancelled = await proposed();
    await cancelCopilotCommand(ctx(), { ...cancelled, decision: 'cancel' });
    await expect(confirmCopilotCommand(ctx(), cancelled)).rejects.toMatchObject(
      { status: 409 }
    );

    const expired = await proposed();
    await expect(
      confirmCopilotCommand(
        ctx(),
        expired,
        new Date(Date.now() + 25 * 60 * 60 * 1000)
      )
    ).rejects.toMatchObject({ status: 410 });
    expect(tables.appointments ?? []).toHaveLength(0);
  });

  it('[CPL-009] refuses a second confirm while the first is saving', async () => {
    const request = await proposed();
    tables.copilot_commands[0].status = 'confirming';
    tables.copilot_commands[0].updated_at = new Date().toISOString();
    await expect(confirmCopilotCommand(ctx(), request)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('[CPL-011] leaves the card confirmable when the database refuses the write', async () => {
    const request = await proposed();
    const refused = ctx({}, { table: 'appointments', code: '42501' });
    const error = await confirmCopilotCommand(refused, request).catch(
      (caught) => caught
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(error.status).toBe(403);
    expect(tables.copilot_commands[0].status).toBe('proposed');
    const saved = await confirmCopilotCommand(ctx(), request);
    expect(saved.replayed).toBe(false);
    expect(tables.appointments).toHaveLength(1);
  });

  it.each([
    ['merged', { is_merged: true }],
    ['moved out of reach', { account_id: 'account-2' }],
  ])(
    '[CPL-063] asks for another person when the contact was %s since',
    async (_what, change) => {
      const request = await proposed();
      Object.assign(tables.contacts[0], change);
      await expect(confirmCopilotCommand(ctx(), request)).rejects.toMatchObject(
        {
          status: 409,
          message: expect.stringContaining('Change the person'),
        }
      );
      expect(tables.appointments ?? []).toHaveLength(0);
      expect(tables.copilot_commands[0].status).toBe('proposed');
    }
  );

  it('refuses to cancel what was already saved', async () => {
    const request = await proposed();
    await confirmCopilotCommand(ctx(), request);
    await expect(
      cancelCopilotCommand(ctx(), { ...request, decision: 'cancel' })
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('editCopilotCommand', () => {
  async function card(changes: Record<string, unknown>) {
    const outcome = await run();
    return {
      actionId: outcome.actions[0].id,
      type: 'create_event' as const,
      platform: 'web' as const,
      changes,
    };
  }
  const second = '22222222-2222-4222-8222-222222222222';
  beforeEach(() => {
    tables.contacts.push(
      {
        id: second,
        account_id: 'account-1',
        name: 'Suresh Rao',
        is_merged: false,
      },
      {
        id: 'elsewhere',
        account_id: 'account-2',
        name: 'Other',
        is_merged: false,
      },
      { id: 'merged', account_id: 'account-1', name: 'Old', is_merged: true }
    );
  });

  it('[CPL-057] changes the stored card, writes no record, and confirm saves the change', async () => {
    const request = await card({
      title: 'Meet Suresh',
      date: '2026-12-21',
      time: '15:00',
      contactId: second,
      location: 'MG Road',
    });
    const changed = await editCopilotCommand(ctx(), request);
    expect(changed).toMatchObject({
      id: request.actionId,
      event: { date: '2026-12-21', time: '15:00', contactId: second },
    });
    expect(tables.appointments ?? []).toHaveLength(0);

    await confirmCopilotCommand(ctx(), { ...request, decision: 'confirm' });
    expect(tables.appointments[0]).toMatchObject({
      title: 'Meet Suresh',
      start_time: '2026-12-21T09:30:00.000Z',
      end_time: '2026-12-21T10:30:00.000Z',
      contact_id: second,
      contact_ids: [second],
      location: 'MG Road',
    });
    await expect(editCopilotCommand(ctx(), request)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('[CPL-057] can remove the person', async () => {
    const request = await card({ contactId: null });
    await editCopilotCommand(ctx(), request);
    expect(tables.copilot_commands[0].payload).toMatchObject({
      contact_id: null,
      contact_name: null,
      unmatched_name: null,
    });
  });

  it('[CPL-057] links only a live contact of the same workspace', async () => {
    for (const contactId of ['elsewhere', 'merged']) {
      const request = await card({ contactId });
      await expect(editCopilotCommand(ctx(), request)).rejects.toMatchObject({
        status: 404,
      });
    }
  });

  it("[CPL-057] refuses another member's, a cancelled and an expired card", async () => {
    const request = await card({ time: '15:00' });
    await expect(
      editCopilotCommand(ctx({ userId: 'user-2' }), request)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      editCopilotCommand(ctx(), request, new Date(Date.now() + 25 * 3600_000))
    ).rejects.toMatchObject({ status: 410 });
    await cancelCopilotCommand(ctx(), { ...request, decision: 'cancel' });
    await expect(editCopilotCommand(ctx(), request)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('[CPL-057] never saves the old card when a change lands during confirm', async () => {
    const request = await card({ time: '15:00' });
    const context = ctx();
    const confirming = confirmCopilotCommand(context, {
      ...request,
      decision: 'confirm',
    });
    tables.copilot_commands[0] = {
      ...tables.copilot_commands[0],
      updated_at: 'changed',
    };
    await expect(confirming).rejects.toMatchObject({ status: 409 });
    expect(tables.appointments ?? []).toHaveLength(0);
  });
});
