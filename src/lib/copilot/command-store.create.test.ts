import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  tables,
  parseListing,
  parseContact,
  createProperty,
  createContact,
  findContactByPhone,
  getAccountPlan,
  hasGeminiKey,
} = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  parseListing: vi.fn(),
  parseContact: vi.fn(),
  createProperty: vi.fn(),
  createContact: vi.fn(),
  findContactByPhone: vi.fn(),
  getAccountPlan: vi.fn(),
  hasGeminiKey: vi.fn(),
}));

type Row = Record<string, unknown>;

function client() {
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
        metered: true,
        command_type: args.p_command_type,
        status: 'empty',
        via_voice: args.p_via_voice,
        payload: {},
        entity_id: null,
        confirmed_at: null,
        undone_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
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
        if (patch) for (const row of hit) Object.assign(row, patch);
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
vi.mock('@/lib/ai/gemini', async (original) => ({
  ...(await original<typeof import('@/lib/ai/gemini')>()),
  parseListingFromImageOrText: parseListing,
  parseContactFromImageOrText: parseContact,
}));
vi.mock('@/lib/inventory/create-property', () => ({ createProperty }));
vi.mock('@/lib/contacts/create-contact', () => ({ createContact }));
vi.mock('@/lib/contacts/phone-duplicate', async (original) => ({
  ...(await original<typeof import('@/lib/contacts/phone-duplicate')>()),
  findContactByPhone,
}));

import type { AccountContext } from '@/lib/auth/account';
import type { CopilotActionProposal } from './actions';
import {
  CommandError,
  confirmCopilotCommand,
  runCopilotCommand,
} from './command-store';

type CopilotCommandProposal = Extract<
  CopilotActionProposal,
  { fields: unknown }
>;

function ctx(): AccountContext {
  return {
    userId: 'user-1',
    accountId: 'account-1',
    supabase: client(),
  } as unknown as AccountContext;
}

const LISTING = {
  title: '3 BHK Apartment in HSR Layout',
  price: 12000000,
  location: 'HSR Layout, Bengaluru',
  sublocality: 'HSR Layout',
  type: 'Apartment',
  bedrooms: 3,
  listing_type: 'Sale',
  account_id: 'account-2',
  features: ['Gym', 7],
};

const propose = (message: string) =>
  runCopilotCommand(ctx(), {
    kind: 'create',
    message,
    platform: 'mobile',
    viaVoice: true,
    entities: [],
  });

const confirm = (
  actionId: string,
  type: 'create_property' | 'create_contact'
) =>
  confirmCopilotCommand(ctx(), {
    actionId,
    type,
    platform: 'mobile',
    decision: 'confirm',
  });

const metered = () =>
  (tables.copilot_commands ?? []).filter((row) => row.metered === true).length;

beforeEach(() => {
  for (const key of Object.keys(tables)) delete tables[key];
  tables.properties = [];
  tables.contacts = [];
  parseListing.mockReset().mockResolvedValue(LISTING);
  parseContact.mockReset().mockResolvedValue({
    contacts: [
      {
        name: 'Ramesh Kumar',
        phone: '98450 12345',
        classification: 'buyer',
        requirements: '3 BHK in HSR under 1.5 crore',
      },
    ],
  });
  createProperty
    .mockReset()
    .mockImplementation(async (_ctx, body: Row, options: { id: string }) => {
      tables.properties.push({
        ...body,
        id: options.id,
        account_id: 'account-1',
      });
      return Response.json({ data: { id: options.id } }, { status: 201 });
    });
  createContact
    .mockReset()
    .mockImplementation(async (_ctx, body: Row, options: { id: string }) => {
      tables.contacts.push({
        ...body,
        id: options.id,
        account_id: 'account-1',
      });
      return Response.json({ data: { id: options.id } }, { status: 201 });
    });
  findContactByPhone.mockReset().mockResolvedValue(null);
  getAccountPlan.mockReset().mockResolvedValue('starter');
  hasGeminiKey.mockReset().mockResolvedValue(true);
});

describe('Helper add-record commands (CPL-016)', () => {
  it('[CPL-016] proposes a listing card from what was said and saves it unpublished on confirm', async () => {
    const outcome = await propose(
      'Add a 3 BHK flat in HSR Layout for 1.2 crore'
    );
    expect(parseListing).toHaveBeenCalledWith(
      'Add a 3 BHK flat in HSR Layout for 1.2 crore'
    );
    expect(outcome.actions).toHaveLength(1);
    const card = outcome.actions[0] as CopilotCommandProposal;
    expect(card.type).toBe('create_property');
    expect(card.title).toBe('Add this listing?');
    expect(card.fields).toEqual(
      expect.arrayContaining([
        { label: 'Title', value: '3 BHK Apartment in HSR Layout' },
        { label: 'Price', value: expect.stringContaining('1.2') },
      ])
    );
    expect(tables.properties).toHaveLength(0);
    expect(outcome.meter?.used).toBe(1);

    const result = await confirm(card.id, 'create_property');
    expect(createProperty).toHaveBeenCalledTimes(1);
    const body = createProperty.mock.calls[0][1] as Row;
    expect(body).toMatchObject({
      title: '3 BHK Apartment in HSR Layout',
      price: 12000000,
      status: 'Available',
      is_published: false,
      features: ['Gym'],
    });
    expect(body).not.toHaveProperty('account_id');
    expect(result).toMatchObject({
      status: 'created',
      entityId: createProperty.mock.calls[0][2].id,
      navigateTo: `/inventory?propertyId=${createProperty.mock.calls[0][2].id}`,
      undoable: false,
    });
  });

  it('[CPL-016] adds the listing only once when confirm is retried', async () => {
    const outcome = await propose('Add a 3 BHK flat in HSR for 1.2 crore');
    const id = outcome.actions[0].id;
    const first = await confirm(id, 'create_property');
    const second = await confirm(id, 'create_property');
    expect(createProperty).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ entityId: first.entityId, replayed: true });
  });

  it('[CPL-016] asks for what is missing and refunds the command', async () => {
    parseListing.mockResolvedValue({ ...LISTING, price: null, location: null });
    const outcome = await propose('Add a 3 BHK flat');
    expect(outcome.actions).toEqual([]);
    expect(outcome.reply).toContain('Price');
    expect(outcome.reply).toContain('Location');
    expect(outcome.reply).toContain('did not use a command');
    expect(metered()).toBe(0);
  });

  it('[CPL-016] proposes a contact with a normalised number and the requirement as a note', async () => {
    const outcome = await propose(
      'Add contact Ramesh Kumar 98450 12345, buyer looking for 3 BHK in HSR'
    );
    expect(parseContact).toHaveBeenCalled();
    expect(parseListing).not.toHaveBeenCalled();
    const card = outcome.actions[0] as CopilotCommandProposal;
    expect(card.type).toBe('create_contact');
    expect(card.fields).toEqual(
      expect.arrayContaining([
        { label: 'Name', value: 'Ramesh Kumar' },
        { label: 'Phone', value: '+919845012345' },
        { label: 'Classification', value: 'Buyer' },
      ])
    );

    const result = await confirm(card.id, 'create_contact');
    expect(createContact.mock.calls[0][1]).toMatchObject({
      name: 'Ramesh Kumar',
      phone: '+919845012345',
      note_text: '3 BHK in HSR under 1.5 crore',
      source: 'Helper',
    });
    expect(result.navigateTo).toBe(
      `/contacts?contactId=${createContact.mock.calls[0][2].id}`
    );
  });

  it('[CPL-016] refuses a number that is already saved before spending a command', async () => {
    findContactByPhone.mockResolvedValue({
      id: 'c-1',
      name: 'Ramesh',
      second_name: null,
      visible: true,
    });
    const outcome = await propose('Add contact Ramesh 98450 12345');
    expect(outcome.actions).toEqual([]);
    expect(outcome.reply).toContain('already saved');
    expect(metered()).toBe(0);
  });

  it('[CPL-016] refunds the command when the duplicate-number check fails', async () => {
    findContactByPhone.mockRejectedValue(new Error('rpc down'));
    const outcome = await propose('Add contact Ramesh 98450 12345');
    expect(outcome.actions).toEqual([]);
    expect(outcome.reply).toContain('could not check that number');
    expect(metered()).toBe(0);
  });

  it('[CPL-016] leaves the card confirmable when the save throws', async () => {
    const outcome = await propose('Add a 3 BHK flat in HSR for 1.2 crore');
    const id = outcome.actions[0].id;
    createProperty.mockRejectedValueOnce(new Error('lookup failed'));
    await expect(confirm(id, 'create_property')).rejects.toThrow(
      'lookup failed'
    );
    expect(tables.copilot_commands.find((row) => row.id === id)?.status).toBe(
      'proposed'
    );
    await confirm(id, 'create_property');
    expect(tables.properties).toHaveLength(1);
  });

  it('[CPL-016] passes the save error back and lets the card be confirmed again', async () => {
    const outcome = await propose('Add a 3 BHK flat in HSR for 1.2 crore');
    const id = outcome.actions[0].id;
    createProperty.mockResolvedValueOnce(
      Response.json(
        { error: 'You have reached the listing limit on your plan.' },
        { status: 403 }
      )
    );
    const failed = await confirm(id, 'create_property').catch((e) => e);
    expect(failed).toBeInstanceOf(CommandError);
    expect(failed).toMatchObject({
      message: 'You have reached the listing limit on your plan.',
      status: 403,
    });
    expect(tables.copilot_commands.find((row) => row.id === id)?.status).toBe(
      'proposed'
    );
    await confirm(id, 'create_property');
    expect(tables.properties).toHaveLength(1);
  });
});
