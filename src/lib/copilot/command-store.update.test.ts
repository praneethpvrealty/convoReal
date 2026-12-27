import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tables, parseRecordUpdate, getAccountPlan, hasGeminiKey, clock } =
  vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    parseRecordUpdate: vi.fn(),
    getAccountPlan: vi.fn(),
    hasGeminiKey: vi.fn(),
    clock: { tick: 0 },
  }));

type Row = Record<string, unknown>;

function stamp() {
  clock.tick += 1;
  return `2026-12-18T05:00:${String(clock.tick).padStart(2, '0')}.000000+00:00`;
}

function client(options: { readOnlyTables?: string[] } = {}) {
  return {
    rpc(_name: string, args: Record<string, unknown>) {
      const rows = (tables.copilot_commands ??= []);
      const used = rows.filter(
        (row) => row.account_id === args.p_account_id && row.metered === true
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
        status: 'empty',
        payload: {},
        entity_id: null,
        confirmed_at: null,
        undone_at: null,
        created_at: new Date().toISOString(),
        updated_at: stamp(),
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
      const run = () => {
        const hit = rows.filter((row) => filters.every((f) => f(row)));
        if (!patch) return hit;
        if (options.readOnlyTables?.includes(table)) return [];
        for (const row of hit)
          Object.assign(row, patch, { updated_at: stamp() });
        return hit;
      };
      const query = {
        select() {
          return query;
        },
        update(value: Row) {
          patch = value;
          return query;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return query;
        },
        order() {
          return query;
        },
        limit() {
          return query;
        },
        or() {
          return query;
        },
        is(column: string, value: unknown) {
          filters.push((row) => (row[column] ?? null) === value);
          return query;
        },
        maybeSingle() {
          const hit = run()[0];
          return Promise.resolve({
            data: hit ? { ...hit } : null,
            error: null,
          });
        },
        then(resolve: (value: unknown) => void) {
          resolve({ data: run().map((row) => ({ ...row })), error: null });
        },
      };
      return query;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => client() }));
vi.mock('@/lib/ai/gemini-keys', () => ({ hasGeminiKey }));
vi.mock('@/lib/billing/gates', () => ({ getAccountPlan }));
vi.mock('@/lib/ai/record-edit', async (original) => ({
  ...(await original<typeof import('@/lib/ai/record-edit')>()),
  parseRecordUpdate,
}));

import type { AccountContext } from '@/lib/auth/account';
import {
  CommandError,
  confirmCopilotCommand,
  runCopilotCommand,
  undoCopilotCommand,
} from './command-store';
import type { EntityReference } from './entities';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const CONTACT_ID = '22222222-2222-4222-8222-222222222222';

function ctx(options: { readOnlyTables?: string[] } = {}): AccountContext {
  return {
    userId: 'user-1',
    accountId: 'account-1',
    supabase: client(options),
  } as unknown as AccountContext;
}

const listing: EntityReference = {
  kind: 'property',
  id: PROPERTY_ID,
  label: 'PROP-1018 — HSR 3 BHK',
};
const contact: EntityReference = {
  kind: 'contact',
  id: CONTACT_ID,
  label: 'Suresh',
};

const propose = (
  entities: EntityReference[] = [listing],
  message = 'Change PROP-1018 price to 1.75 crore and mark it east facing',
  context = ctx()
) =>
  runCopilotCommand(context, {
    kind: 'update',
    message,
    platform: 'web',
    viaVoice: true,
    entities,
  });

const decide = (actionId: string, context = ctx()) =>
  confirmCopilotCommand(context, {
    actionId,
    type: 'update_property',
    platform: 'web',
    decision: 'confirm',
  });

const undo = (actionId: string, context = ctx()) =>
  undoCopilotCommand(context, {
    actionId,
    type: 'update_property',
    platform: 'web',
  });

beforeEach(() => {
  for (const key of Object.keys(tables)) delete tables[key];
  clock.tick = 0;
  tables.properties = [
    {
      id: PROPERTY_ID,
      account_id: 'account-1',
      title: 'HSR 3 BHK',
      sublocality: 'HSR Layout',
      type: 'Flat/ Apartment',
      bedrooms: 3,
      tags: [],
      price: 16500000,
      facing_direction: 'North',
      listing_type: 'Sale',
      rental_income: null,
      is_published: true,
      updated_at: stamp(),
    },
  ];
  tables.contacts = [
    {
      id: CONTACT_ID,
      account_id: 'account-1',
      name: 'Suresh',
      phone: '919812345610',
      classification: 'Others',
      updated_at: stamp(),
    },
  ];
  parseRecordUpdate.mockReset().mockResolvedValue({
    title: 'HSR 3 BHK',
    price: 17500000,
    facing_direction: 'East',
    account_id: 'account-2',
    is_published: false,
  });
  getAccountPlan.mockReset().mockResolvedValue('starter');
  hasGeminiKey.mockReset().mockResolvedValue(true);
});

describe('update commands', () => {
  it('[CPL-013] proposes a before and after card for whitelisted fields only, writing nothing', async () => {
    const outcome = await propose();
    expect(outcome.actions).toHaveLength(1);
    const card = outcome.actions[0];
    expect(card.type).toBe('update_property');
    expect('fields' in card && card.fields).toEqual([
      { label: 'Price', value: '₹1.75 Cr', previous: '₹1.65 Cr' },
      { label: 'Facing', value: 'East', previous: 'North' },
    ]);
    expect(tables.properties[0]).toMatchObject({
      price: 16500000,
      account_id: 'account-1',
      is_published: true,
    });
    const stored = tables.copilot_commands[0];
    expect(stored).toMatchObject({
      status: 'proposed',
      metered: true,
      command_type: 'update_property',
      entity_id: PROPERTY_ID,
    });
    expect(Object.keys((stored.payload as Row).write as Row).sort()).toEqual([
      'facing_direction',
      'price',
      'roi',
    ]);
    expect(outcome.meter?.used).toBe(1);
  });

  it('[CPL-013] asks for one named record before any model call or charge', async () => {
    const none = await propose([]);
    expect(none.reply).toContain('PROP-1018');
    const two = await propose([listing, contact]);
    expect(two.reply).toContain('one record at a time');
    expect(parseRecordUpdate).not.toHaveBeenCalled();
    expect(tables.copilot_commands ?? []).toHaveLength(0);
  });

  it('[CPL-013] refunds an instruction that changes nothing', async () => {
    parseRecordUpdate.mockResolvedValue({
      price: 16500000,
      facing_direction: 'North',
    });
    const outcome = await propose();
    expect(outcome.actions).toEqual([]);
    expect(outcome.reply).toContain('did not use a command');
    expect(tables.copilot_commands[0].metered).toBe(false);
  });

  it('[CPL-013] drops a contact classification outside the allowed list', async () => {
    parseRecordUpdate.mockResolvedValue({
      name: 'Suresh',
      classification: 'VIP',
      notes: 'Wants Whitefield',
    });
    const outcome = await runCopilotCommand(ctx(), {
      kind: 'update',
      message: 'Update @Suresh notes: wants Whitefield, he is a VIP',
      platform: 'mobile',
      viaVoice: false,
      entities: [contact],
    });
    const card = outcome.actions[0];
    expect(card.type).toBe('update_contact');
    expect('fields' in card && card.fields.map((f) => f.label)).toEqual([
      'Notes',
    ]);
    expect(JSON.stringify(outcome)).not.toContain('919812345610');
  });

  it('[CPL-013] confirm writes the stored change once and replays without a second write', async () => {
    const [card] = (await propose()).actions;
    const result = await decide(card.id);
    expect(result).toMatchObject({
      status: 'updated',
      entityId: PROPERTY_ID,
      undoable: true,
      navigateTo: `/inventory?propertyId=${PROPERTY_ID}`,
    });
    expect(tables.properties[0]).toMatchObject({
      price: 17500000,
      facing_direction: 'East',
      account_id: 'account-1',
      is_published: true,
    });
    const writtenAt = tables.properties[0].updated_at;
    const replay = await decide(card.id);
    expect(replay.replayed).toBe(true);
    expect(tables.properties[0].updated_at).toBe(writtenAt);
  });

  it('[CPL-013] confirm refuses when the record changed after the card was made', async () => {
    const [card] = (await propose()).actions;
    tables.properties[0].updated_at = stamp();
    tables.properties[0].price = 18000000;
    await expect(decide(card.id)).rejects.toMatchObject({ status: 409 });
    expect(tables.properties[0].price).toBe(18000000);
    expect(tables.copilot_commands[0].status).toBe('proposed');
  });

  it('[CPL-013] confirm reports a refused edit as forbidden, not as a change', async () => {
    const [card] = (await propose()).actions;
    const error = await decide(
      card.id,
      ctx({ readOnlyTables: ['properties'] })
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({ status: 403 });
    expect(tables.properties[0].price).toBe(16500000);
  });

  it('[CPL-013] undo restores the earlier values once and replays after', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    const result = await undo(card.id);
    expect(result).toMatchObject({ status: 'undone', replayed: false });
    expect(tables.properties[0]).toMatchObject({
      price: 16500000,
      facing_direction: 'North',
    });
    expect(tables.copilot_commands[0].undone_at).toBeTruthy();
    const restoredAt = tables.properties[0].updated_at;
    expect((await undo(card.id)).replayed).toBe(true);
    expect(tables.properties[0].updated_at).toBe(restoredAt);
  });

  it('[CPL-013] undo leaves a record edited since the change untouched', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    tables.properties[0].updated_at = stamp();
    tables.properties[0].price = 19000000;
    await expect(undo(card.id)).rejects.toMatchObject({ status: 409 });
    expect(tables.properties[0].price).toBe(19000000);
    expect(tables.copilot_commands[0].undone_at).toBeNull();
  });

  it('[CPL-013] undo refuses a card that was never saved', async () => {
    const [card] = (await propose()).actions;
    await expect(undo(card.id)).rejects.toMatchObject({ status: 409 });
    expect(tables.properties[0].price).toBe(16500000);
  });

  it('[CPL-013] undo expires after the confirm window', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
    await expect(
      undoCopilotCommand(
        ctx(),
        { actionId: card.id, type: 'update_property', platform: 'web' },
        later
      )
    ).rejects.toMatchObject({ status: 410 });
    expect(tables.properties[0].price).toBe(17500000);
  });

  it('[CPL-013] a losing undo reports the finished one, never one in flight', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    await undo(card.id);
    tables.copilot_commands[0].undone_at = null;
    const restoredAt = tables.properties[0].updated_at;
    const pending = undo(card.id);
    tables.copilot_commands[0].undone_at = '2026-12-18T05:30:00.000Z';
    await expect(pending).resolves.toMatchObject({ replayed: true });
    expect(tables.properties[0].updated_at).toBe(restoredAt);
  });

  it('[CPL-013] undo leaves no mark when the restore is refused', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    await expect(
      undo(card.id, ctx({ readOnlyTables: ['properties'] }))
    ).rejects.toMatchObject({ status: 403 });
    expect(tables.copilot_commands[0].undone_at).toBeNull();
    expect(tables.properties[0].price).toBe(17500000);
  });

  it('[CPL-013] a losing undo that finds the earlier values back reports the undo, not a conflict', async () => {
    const [card] = (await propose()).actions;
    await decide(card.id);
    await undo(card.id);
    tables.copilot_commands[0].undone_at = null;
    const result = await undo(card.id);
    expect(result.replayed).toBe(true);
    expect(tables.copilot_commands[0].undone_at).toBeTruthy();
    expect(tables.properties[0].price).toBe(16500000);
  });
});

describe('natural references [CPL-014]', () => {
  const OTHER_ID = '33333333-3333-4333-8333-333333333333';
  const say = (message: string) => propose([], message);

  it('[CPL-014] finds the listing a locality names and proposes the change', async () => {
    const outcome = await say('Change the HSR property price to 1.75 crore');
    expect(outcome.actions).toHaveLength(1);
    expect(tables.copilot_commands[0]).toMatchObject({
      command_type: 'update_property',
      entity_id: PROPERTY_ID,
    });
  });

  it('[CPL-014] offers choices for listings that match equally, before any model call or charge', async () => {
    tables.properties.push({
      id: OTHER_ID,
      account_id: 'account-1',
      title: 'Office in HSR',
      sublocality: 'HSR Layout',
      type: 'Commercial Office Space',
      tags: [],
      updated_at: stamp(),
    });
    const outcome = await say('Change the HSR property price to 1.75 crore');
    expect(outcome.actions).toHaveLength(0);
    expect(outcome.choices?.map((choice) => choice.id).sort()).toEqual(
      [PROPERTY_ID, OTHER_ID].sort()
    );
    expect(outcome.reply).toContain('did not use a command');
    expect(parseRecordUpdate).not.toHaveBeenCalled();
    expect(tables.copilot_commands ?? []).toHaveLength(0);
  });

  it('[CPL-014] a qualifier separates two listings in one locality', async () => {
    tables.properties.push({
      id: OTHER_ID,
      account_id: 'account-1',
      title: 'Office in HSR',
      sublocality: 'HSR Layout',
      type: 'Commercial Office Space',
      tags: [],
      updated_at: stamp(),
    });
    const outcome = await say(
      'Change the HSR residential property price to 1.75 crore'
    );
    expect(outcome.actions).toHaveLength(1);
    expect(tables.copilot_commands[0].entity_id).toBe(PROPERTY_ID);
  });

  it('[CPL-014] a tag works as the listing nickname', async () => {
    tables.properties[0].tags = ['Lake view'];
    tables.properties.push({
      id: OTHER_ID,
      account_id: 'account-1',
      title: 'Another HSR flat',
      sublocality: 'HSR Layout',
      type: 'Flat/ Apartment',
      tags: [],
      updated_at: stamp(),
    });
    const outcome = await say('Lake view price is now 1.75 crore');
    expect(outcome.actions).toHaveLength(1);
    expect(tables.copilot_commands[0].entity_id).toBe(PROPERTY_ID);
  });

  it('[CPL-014] finds a contact by spoken name', async () => {
    parseRecordUpdate.mockResolvedValue({ classification: 'Buyer' });
    const outcome = await say("Change Suresh's classification to buyer");
    expect(outcome.actions).toHaveLength(1);
    expect(tables.copilot_commands[0]).toMatchObject({
      command_type: 'update_contact',
      entity_id: CONTACT_ID,
    });
  });

  it('[CPL-014] says so when a named listing is not found, without a charge', async () => {
    const outcome = await say('Change the Whitefield villa price to 2 crore');
    expect(outcome.reply).toContain('could not find');
    expect(outcome.passThrough).toBeUndefined();
    expect(tables.copilot_commands ?? []).toHaveLength(0);
  });

  it('[CPL-014] hands a message that names no record back to the normal answer', async () => {
    const outcome = await say('Set price alerts for buyers in Whitefield');
    expect(outcome.passThrough).toBe(true);
    expect(parseRecordUpdate).not.toHaveBeenCalled();
    expect(tables.copilot_commands ?? []).toHaveLength(0);
  });
});
