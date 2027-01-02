import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  db: null as unknown,
  tables: {} as Record<string, Record<string, unknown>[]>,
  broken: new Set<string>(),
  failedChecks: 0,
  send: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: h.send,
}));
vi.mock('@/lib/contacts/inquired-intent', () => ({
  attachInquiredListingTypes: async (_d: unknown, _a: unknown, c: unknown) => c,
}));
vi.mock('@/lib/matching', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/matching')>()),
  getMatchingContacts: (_p: unknown, contacts: unknown[]) =>
    contacts.map((contact) => ({ contact, score: 90, details: {} })),
}));

import { drainHeldBuyerAlerts } from './held-alerts-drain';
import { notifyBidderOfOutcome } from '@/lib/den/bids';
import { runDealModeSweep } from '@/lib/den/matching-sweep';
import { notifyBuyersOfPropertyStatus } from '@/lib/whatsapp/sold-notification';

const KEY = ['contact_id', 'kind', 'subject_id', 'variant', 'due_at'];

function makeDb(): SupabaseClient {
  let nextId = 0;
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let inserted: Row[] | null = null;
    const rows = () => (h.tables[table] ??= []);
    const run = () => {
      if (h.broken.has(table))
        return { data: null, count: null, error: { message: 'down' } };
      const hit = inserted ?? rows().filter((r) => filters.every((f) => f(r)));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      const data = hit.map((r) => ({ ...r }));
      return { data, count: data.length, error: null };
    };
    const where = (f: (row: Row) => boolean) => (filters.push(f), b);
    const add = (row: Row) => {
      const full = {
        id: `${table}-${nextId++}`,
        status: 'pending',
        attempt_count: 0,
        claimed_at: null,
        created_at: new Date().toISOString(),
        ...row,
      };
      rows().push(full);
      inserted = [full];
    };
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      limit: () => b,
      not: () => b,
      update: (values: Row) => ((patch = values), b),
      insert: (row: Row) => (add(row), b),
      upsert: (row: Row) => {
        if (!h.broken.has(table)) {
          const twin = rows().some((r) => KEY.every((k) => r[k] === row[k]));
          if (twin) inserted = [];
          else add(row);
        }
        return b;
      },
      eq: (c: string, v: unknown) =>
        c.includes('.') ? b : where((r) => r[c] === v),
      neq: (c: string, v: unknown) => where((r) => r[c] !== v),
      is: (c: string, v: unknown) => where((r) => (r[c] ?? null) === v),
      in: (c: string, v: unknown[]) => where((r) => v.includes(r[c])),
      gte: (c: string, v: string) => where((r) => String(r[c]) >= v),
      lte: (c: string, v: string) => where((r) => String(r[c]) <= v),
      lt: (c: string, v: string) =>
        where((r) => r[c] != null && String(r[c]) < v),
      or: (expression: string) => {
        const before = expression.match(/claimed_at\.lt\.(.+)$/)?.[1];
        return before
          ? where((r) => r.claimed_at == null || String(r.claimed_at) < before)
          : b;
      },
      maybeSingle: async () => {
        if (table === 'properties' && h.failedChecks > 0) {
          h.failedChecks -= 1;
          return { data: null, error: { message: 'down' } };
        }
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
    };
    return b;
  };
  return { from } as unknown as SupabaseClient;
}

const ist = (value: string) => new Date(`${value}+05:30`);
const at = (value: string) => vi.setSystemTime(ist(value));
const held = () => (h.tables.held_buyer_alerts ??= []);
const sentTo = () => h.send.mock.calls.map(([args]) => args.contactId);
let db: SupabaseClient;

function contact(id: string, overrides: Row = {}): Row {
  return {
    id,
    account_id: 'acc-1',
    name: id,
    phone: '+919999999999',
    status: 'active',
    classification: 'Buyer',
    last_inquired_property_id: 'p-1',
    ...overrides,
  };
}

/** Every contact has written in within the day, so sends go as text. */
function seed(contacts: Row[], accounts: Row[] = [{ id: 'acc-1' }]) {
  h.tables = {
    accounts,
    contacts,
    whatsapp_config: accounts.map((a) => ({
      account_id: a.id,
      status: 'connected',
    })),
    conversations: contacts.map((c) => ({
      id: `conv-${c.id}`,
      account_id: c.account_id,
      contact_id: c.id,
    })),
    messages: contacts.map((c) => ({
      conversation_id: `conv-${c.id}`,
      sender_type: 'customer',
      created_at: '2027-01-09T00:00:00.000Z',
    })),
    properties: [
      {
        id: 'p-1',
        account_id: 'owner-acc',
        title: 'Plot',
        type: 'Plot',
        status: 'Available',
        is_published: true,
        deal_mode: 'aggressive',
        won: [],
        open: [],
      },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  h.broken.clear();
  h.failedChecks = 0;
  h.send.mockReset().mockResolvedValue({ success: true, reachedMeta: true });
  db = makeDb();
  h.db = db;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('[RDR-006] listing status updates', () => {
  const sell = () => {
    Object.assign(h.tables.properties[0], {
      account_id: 'acc-1',
      status: 'Sold',
    });
    return notifyBuyersOfPropertyStatus('acc-1', 'p-1', 'Sold');
  };

  it('holds from 9 PM, sends once from 7:30 AM and keeps one row for repeated news', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T21:00:00');
    expect(await sell()).toMatchObject({ held: 1, notified: 0 });
    at('2027-01-01T23:00:00');
    await sell();
    expect(held()).toHaveLength(1);
    expect(held()[0].due_at).toBe(ist('2027-01-02T07:30:00').toISOString());

    at('2027-01-02T07:29:59');
    await drainHeldBuyerAlerts(db);
    expect(h.send).not.toHaveBeenCalled();

    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
    at('2027-01-02T07:45:00');
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(0);
    expect(sentTo()).toEqual(['b-1']);
  });

  it('sends at once at 8:59:59 PM, and at night where quiet hours are off', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T20:59:59');
    expect((await sell()).notified).toBe(1);

    h.tables.accounts[0].client_quiet_hours_enabled = false;
    at('2027-01-01T23:00:00');
    expect((await sell()).notified).toBe(1);
    expect(held()).toEqual([]);
  });

  it('sends a fellow agent theirs at night and repeats nothing in the morning', async () => {
    seed([contact('b-1'), contact('a-1', { classification: 'Agent' })]);
    at('2027-01-01T22:00:00');
    expect(await sell()).toMatchObject({ held: 1, notified: 1 });
    at('2027-01-02T07:30:00');
    await drainHeldBuyerAlerts(db);
    expect(sentTo()).toEqual(['a-1', 'b-1']);
  });

  it('holds only the rest when 9 PM passes part-way', async () => {
    seed([contact('b-1'), contact('b-2')]);
    at('2027-01-01T20:59:59');
    h.send.mockImplementationOnce(async () => {
      at('2027-01-01T21:00:00');
      return { success: true, reachedMeta: true };
    });
    expect(await sell()).toMatchObject({ notified: 1, held: 1 });
    at('2027-01-02T07:30:00');
    await drainHeldBuyerAlerts(db);
    expect(sentTo()).toEqual(['b-1', 'b-2']);
  });

  it('drops news the listing has moved on from', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T22:00:00');
    await sell();
    h.tables.properties[0].status = 'Under Contract';
    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).skipped).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('retries hourly a send that never reached Meta, and gives up after three', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T22:00:00');
    await sell();
    h.send.mockResolvedValue({ success: false, reachedMeta: false });
    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).retrying).toBe(1);
    at('2027-01-02T07:45:00');
    await drainHeldBuyerAlerts(db);
    expect(h.send).toHaveBeenCalledTimes(1);
    at('2027-01-02T08:31:00');
    await drainHeldBuyerAlerts(db);
    at('2027-01-02T09:32:00');
    expect((await drainHeldBuyerAlerts(db)).failed).toBe(1);
    at('2027-01-02T10:33:00');
    await drainHeldBuyerAlerts(db);
    expect(h.send).toHaveBeenCalledTimes(3);
  });

  it('never repeats a send Meta accepted but we could not save', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T22:00:00');
    await sell();
    h.send.mockResolvedValue({ success: false, reachedMeta: true });
    for (const time of ['07:30', '08:45', '10:00']) {
      at(`2027-01-02T${time}:00`);
      await drainHeldBuyerAlerts(db);
    }
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('keeps the alert when the audience cannot be read in the morning', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T22:00:00');
    await sell();
    h.broken.add('property_shares');
    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).retrying).toBe(1);
    h.broken.clear();
    at('2027-01-02T08:31:00');
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
  });
});

describe('[RDR-006] offer outcomes', () => {
  const answer = (outcome: 'accepted' | 'countered') =>
    notifyBidderOfOutcome(db, {
      bidId: 'bid-1',
      propertyId: 'p-1',
      bidderAccountId: 'acc-1',
      bidderContactId: 'b-1',
      propertyTitle: 'Plot',
      outcome,
    });

  it('tells the buyer in the morning only what still holds', async () => {
    seed([contact('b-1')]);
    h.tables.property_bids = [
      {
        id: 'bid-1',
        property_id: 'p-1',
        bidder_account_id: 'acc-1',
        status: 'countered',
      },
    ];
    at('2027-01-01T22:00:00');
    await answer('countered');
    h.tables.property_bids[0].status = 'accepted';
    at('2027-01-02T06:00:00');
    await answer('accepted');
    expect(h.send).not.toHaveBeenCalled();

    at('2027-01-02T07:30:00');
    expect(await drainHeldBuyerAlerts(db)).toMatchObject({
      sent: 1,
      skipped: 1,
    });
    expect(h.send.mock.calls[0][0].text).toContain('Offer accepted');
  });

  it('tells a fellow agent at once, and holds when the contact cannot be read', async () => {
    seed([contact('b-1', { classification: 'Agent' })]);
    at('2027-01-01T22:00:00');
    expect(await answer('accepted')).toBe(true);
    expect(held()).toEqual([]);

    h.broken.add('contacts');
    expect(await answer('countered')).toBe(false);
    expect(held()).toHaveLength(1);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('goes at once inside the hours', async () => {
    seed([contact('b-1')]);
    at('2027-01-01T12:00:00');
    expect(await answer('accepted')).toBe(true);
    expect(held()).toEqual([]);
  });
});

describe('[RDR-006] Deal Mode alerts', () => {
  it('holds buyers, not agents, and a later sweep adds no second alert', async () => {
    seed([contact('b-1'), contact('a-1', { classification: 'Agent' })]);
    at('2027-01-01T22:00:00');
    expect(await runDealModeSweep(db, { propertyId: 'p-1' })).toMatchObject({
      held: 1,
      notified: 1,
    });
    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
    at('2027-01-02T10:30:00');
    await runDealModeSweep(db);
    expect(sentTo()).toEqual(['a-1', 'b-1']);
  });

  it('holds no more than one sweep may send', async () => {
    const accounts = Array.from({ length: 9 }, (_, i) => ({ id: `acc-${i}` }));
    seed(
      accounts.flatMap(({ id }) =>
        Array.from({ length: 12 }, (_, i) =>
          contact(`${id}-b-${i}`, { account_id: id })
        )
      ),
      accounts
    );
    at('2027-01-01T22:00:00');
    expect((await runDealModeSweep(db, { propertyId: 'p-1' })).held).toBe(100);
    expect(held()).toHaveLength(100);
  });

  it.each([
    ['Deal Mode was turned down', 'properties', { deal_mode: 'passive' }],
    ['the listing sold', 'properties', { status: 'Sold' }],
    ['the contact was deactivated', 'contacts', { status: 'inactive' }],
  ])('drops the alert when %s overnight', async (_why, table, change) => {
    seed([contact('b-1')]);
    at('2027-01-01T22:00:00');
    await runDealModeSweep(db, { propertyId: 'p-1' });
    Object.assign(h.tables[table][0], change);
    at('2027-01-02T07:30:00');
    expect((await drainHeldBuyerAlerts(db)).skipped).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe('[SAF-005] a listing ConvoReal staff have hidden', () => {
  const hide = () =>
    Object.assign(h.tables.properties[0], {
      moderation_hold_at: new Date().toISOString(),
      is_published: false,
    });
  const lift = () =>
    Object.assign(h.tables.properties[0], { moderation_hold_at: null });

  describe('listing status updates', () => {
    const sell = () => {
      Object.assign(h.tables.properties[0], {
        account_id: 'acc-1',
        status: 'Sold',
      });
      return notifyBuyersOfPropertyStatus('acc-1', 'p-1', 'Sold');
    };

    it.each(['12:00', '22:00'])(
      'sends and queues nothing at %s',
      async (time) => {
        seed([contact('b-1'), contact('a-1', { classification: 'Agent' })]);
        at(`2027-01-01T${time}:00`);
        hide();
        expect(await sell()).toMatchObject({
          notified: 0,
          held: 0,
          retryable: 0,
          audience: 0,
        });
        expect(held()).toEqual([]);
        expect(h.send).not.toHaveBeenCalled();
      }
    );

    it('stops the rest of a run when it is hidden part-way', async () => {
      seed([contact('b-1'), contact('b-2'), contact('b-3')]);
      at('2027-01-01T12:00:00');
      h.send.mockImplementationOnce(async () => {
        hide();
        return { success: true, reachedMeta: true };
      });
      expect((await sell()).notified).toBe(1);
      expect(sentTo()).toEqual(['b-1']);
    });

    it('drops an update that was waiting when it is hidden overnight', async () => {
      seed([contact('b-1')]);
      at('2027-01-01T22:00:00');
      expect((await sell()).held).toBe(1);
      hide();
      at('2027-01-02T07:30:00');
      expect(await drainHeldBuyerAlerts(db)).toMatchObject({
        sent: 0,
        skipped: 1,
      });
      lift();
      at('2027-01-02T09:00:00');
      await drainHeldBuyerAlerts(db);
      expect(h.send).not.toHaveBeenCalled();
    });

    it('sends a waiting update when it is shown again before morning', async () => {
      seed([contact('b-1')]);
      at('2027-01-01T22:00:00');
      await sell();
      hide();
      at('2027-01-02T01:00:00');
      lift();
      at('2027-01-02T07:30:00');
      expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
      expect(sentTo()).toEqual(['b-1']);
    });
  });

  describe('direct owner property alerts', () => {
    const buyers = [
      contact('b-1'),
      contact('b-2'),
      contact('b-3'),
      contact('c-1', { account_id: 'acc-2' }),
    ];
    const sweep = () => runDealModeSweep(db);
    const cards = () =>
      (h.tables.match_events ?? []).map((event) => event.account_id);
    const remove = () => {
      h.tables.properties = [];
    };
    const afterPoolRead = (act: () => void) => {
      const { from } = db;
      db.from = ((table: string) => {
        if (table === 'contacts') {
          act();
          db.from = from;
        }
        return from(table);
      }) as typeof from;
    };

    beforeEach(() => {
      seed(
        buyers.map((buyer) => ({ ...buyer })),
        [{ id: 'acc-1' }, { id: 'acc-2' }]
      );
      at('2027-01-01T12:00:00');
    });

    it('reach every matched buyer when nothing changes', async () => {
      expect(await sweep()).toMatchObject({ eventsCreated: 2, notified: 4 });
      expect(sentTo()).toEqual(['b-1', 'b-2', 'b-3', 'c-1']);
      expect(cards()).toEqual(['acc-1', 'acc-2']);
    });

    it.each([
      ['hidden', hide],
      ['deleted', remove],
    ])(
      'stop for everyone not reached yet when it is %s part-way',
      async (_how, act) => {
        h.send.mockImplementationOnce(async () => {
          act();
          return { success: true, reachedMeta: true };
        });
        expect(await sweep()).toMatchObject({ eventsCreated: 1, notified: 1 });
        expect(sentTo()).toEqual(['b-1']);
        expect(cards()).toEqual(['acc-1']);
      }
    );

    it('record nothing when it is hidden before the first one, so a later sweep still sends them', async () => {
      afterPoolRead(hide);
      expect(await sweep()).toMatchObject({ eventsCreated: 0, notified: 0 });
      expect(cards()).toEqual([]);
      expect(h.send).not.toHaveBeenCalled();

      lift();
      Object.assign(h.tables.properties[0], { is_published: true });
      expect((await sweep()).notified).toBe(4);
    });

    it('skip only the person the check failed for', async () => {
      h.send.mockImplementationOnce(async () => {
        h.failedChecks = 1;
        return { success: true, reachedMeta: true };
      });
      expect((await sweep()).notified).toBe(3);
      expect(sentTo()).toEqual(['b-1', 'b-3', 'c-1']);
    });

    it('leave a workspace unrecorded when the check before its card fails', async () => {
      h.failedChecks = 1;
      expect((await sweep()).notified).toBe(1);
      expect(cards()).toEqual(['acc-2']);
      expect((await sweep()).notified).toBe(3);
      expect(sentTo()).toEqual(['c-1', 'b-1', 'b-2', 'b-3']);
    });
  });

  describe('offer outcomes', () => {
    type Outcome = 'accepted' | 'rejected' | 'countered';
    const answer = (outcome: Outcome) =>
      notifyBidderOfOutcome(db, {
        bidId: 'bid-1',
        propertyId: 'p-1',
        bidderAccountId: 'acc-1',
        bidderContactId: 'b-1',
        propertyTitle: 'Plot',
        outcome,
      });
    const seedBid = (status: Outcome) => {
      seed([contact('b-1')]);
      h.tables.property_bids = [
        {
          id: 'bid-1',
          property_id: 'p-1',
          bidder_account_id: 'acc-1',
          status,
        },
      ];
    };

    it.each<Outcome>(['accepted', 'rejected', 'countered'])(
      'sends no %s message by day, and sends it for a listing that is not hidden',
      async (outcome) => {
        seedBid(outcome);
        at('2027-01-01T12:00:00');
        hide();
        expect(await answer(outcome)).toBe(false);
        expect(h.send).not.toHaveBeenCalled();
        lift();
        expect(await answer(outcome)).toBe(true);
        expect(sentTo()).toEqual(['b-1']);
      }
    );

    it.each<Outcome>(['accepted', 'rejected', 'countered'])(
      'drops a waiting %s message when it is hidden overnight',
      async (outcome) => {
        seedBid(outcome);
        at('2027-01-01T22:00:00');
        await answer(outcome);
        expect(held()).toHaveLength(1);
        hide();
        at('2027-01-02T07:30:00');
        expect(await drainHeldBuyerAlerts(db)).toMatchObject({
          sent: 0,
          skipped: 1,
          retrying: 0,
        });
        expect(held()[0]).toMatchObject({
          status: 'skipped',
          last_error: 'The listing is hidden',
        });
        expect(h.send).not.toHaveBeenCalled();
      }
    );

    it('checks the listing the offer is on, not another hidden one', async () => {
      seedBid('accepted');
      h.tables.properties.push({
        id: 'p-2',
        account_id: 'owner-acc',
        moderation_hold_at: '2027-01-01T00:00:00.000Z',
      });
      at('2027-01-01T12:00:00');
      expect(await answer('accepted')).toBe(true);
    });

    it('sends nothing while the listing cannot be read, and tries a waiting one again', async () => {
      seedBid('accepted');
      h.broken.add('properties');
      at('2027-01-01T12:00:00');
      expect(await answer('accepted')).toBe(false);

      at('2027-01-01T22:00:00');
      await answer('accepted');
      at('2027-01-02T07:30:00');
      expect((await drainHeldBuyerAlerts(db)).retrying).toBe(1);
      expect(h.send).not.toHaveBeenCalled();

      h.broken.clear();
      at('2027-01-02T08:31:00');
      expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
      expect(sentTo()).toEqual(['b-1']);
    });
  });
});

describe('[RDR-006] the queue', () => {
  const row = (overrides: Row = {}): Row => ({
    id: 'row-1',
    account_id: 'acc-1',
    contact_id: 'b-1',
    kind: 'deal_mode',
    subject_id: 'p-1',
    variant: 'match',
    payload: { score: 90, snapshot: { type: 'Plot' } },
    due_at: ist('2027-01-02T07:30:00').toISOString(),
    status: 'pending',
    attempt_count: 0,
    claimed_at: null,
    ...overrides,
  });

  it('two runs at once send one message', async () => {
    seed([contact('b-1')]);
    held().push(row());
    at('2027-01-02T07:30:00');
    await Promise.all([drainHeldBuyerAlerts(db), drainHeldBuyerAlerts(db)]);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['deal_mode', {}],
    [
      'bid_outcome',
      { kind: 'bid_outcome', subject_id: 'bid-1', variant: 'accepted' },
    ],
  ])(
    'never repeats a %s send Meta accepted but we could not save',
    async (_kind, overrides) => {
      seed([contact('b-1')]);
      h.tables.property_bids = [
        {
          id: 'bid-1',
          property_id: 'p-1',
          bidder_account_id: 'acc-1',
          status: 'accepted',
        },
      ];
      held().push(row(overrides));
      h.send.mockResolvedValue({ success: false, reachedMeta: true });
      for (const time of ['07:30', '08:45']) {
        at(`2027-01-02T${time}:00`);
        await drainHeldBuyerAlerts(db);
      }
      expect(h.send).toHaveBeenCalledTimes(1);
      expect(held()[0].status).toBe('sent');
    }
  );

  it('claims nothing once its caller is out of time', async () => {
    seed([contact('b-1')]);
    held().push(row());
    at('2027-01-02T07:30:00');
    await drainHeldBuyerAlerts(db, Date.now() - 1);
    expect(held()[0]).toMatchObject({ status: 'pending', attempt_count: 0 });
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
  });

  it('records a run that died mid-send as failed instead of repeating it', async () => {
    seed([contact('b-1')]);
    held().push(
      row({
        status: 'sending',
        claimed_at: ist('2027-01-02T07:30:00').toISOString(),
      })
    );
    at('2027-01-02T08:30:00');
    expect((await drainHeldBuyerAlerts(db)).failed).toBe(1);
    expect(held()[0].status).toBe('failed');
    expect(h.send).not.toHaveBeenCalled();
  });

  it('drops an alert more than a day late', async () => {
    seed([contact('b-1')]);
    held().push(row());
    at('2027-01-03T07:31:00');
    expect((await drainHeldBuyerAlerts(db)).skipped).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('keeps waiting in a workspace with stricter hours while another sends', async () => {
    seed(
      [contact('b-1'), contact('b-2', { account_id: 'acc-2' })],
      [{ id: 'acc-1', client_quiet_hours_end: '09:00' }, { id: 'acc-2' }]
    );
    held().push(
      row(),
      row({ id: 'row-2', account_id: 'acc-2', contact_id: 'b-2' })
    );
    at('2027-01-02T07:30:00');
    expect(await drainHeldBuyerAlerts(db)).toMatchObject({
      sent: 1,
      deferred: 1,
    });
    expect(held()[0]).toMatchObject({ status: 'pending', attempt_count: 0 });
    at('2027-01-02T09:00:00');
    expect((await drainHeldBuyerAlerts(db)).sent).toBe(1);
  });

  it('is closed to signed-in users, and moves only the old default hours', () => {
    const sql = (name: string) =>
      readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
    const table = sql('20270101040000_held_buyer_alerts');
    expect(table).toContain('ENABLE ROW LEVEL SECURITY');
    expect(table).toMatch(/REVOKE ALL .* FROM PUBLIC, anon, authenticated/);
    expect(sql('20270101040100_client_quiet_hours_end_0730')).toMatch(
      /WHERE client_quiet_hours_start = '21:00'\s+AND client_quiet_hours_end = '08:00'/
    );
  });
});
