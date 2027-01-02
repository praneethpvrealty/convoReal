import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageTemplate } from '@/types';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
interface Notice {
  contactId: string;
  text: string;
  headerMediaUrl?: string | null;
  buildParams: (template: MessageTemplate) => string[];
  buildButtonParams: (template: MessageTemplate) => Record<number, string>;
}

interface Ask {
  contactId: string;
  interactiveBody: string;
}

const h = vi.hoisted(() => ({
  db: null as unknown,
  sends: [] as Notice[],
  asks: [] as Ask[],
  afterSend: null as null | ((count: number) => void),
  unreadChecks: 0,
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/den/notify', () => ({
  SESSION_WINDOW_MS: 24 * 60 * 60 * 1000,
  sendDenNotification: async (_db: unknown, args: Notice) => {
    h.sends.push(args);
    h.afterSend?.(h.sends.length);
    return true;
  },
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async (args: Ask) => {
    h.asks.push(args);
    return { success: true };
  },
}));
vi.mock('./matches-ranking', () => ({
  hasBuyerBrief: () => true,
  isAlertWorthyMatch: () => true,
  curateForBuyer: (pool: Row[]) =>
    pool.map((property) => ({ property, score: 90, details: {}, reasons: [] })),
}));

import { sendBuyerMatchDigests } from './digest-sender';

const ACCOUNT = 'acc-1';
const NOON = new Date('2026-12-30T12:00:00+05:30');
const TEMPLATE = {
  name: 'new_property_alert',
  language: 'en_US',
  buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}' }],
} as unknown as MessageTemplate;

const property = (id: string, title: string, day: number): Row => ({
  id,
  account_id: ACCOUNT,
  title,
  type: 'Villa',
  listing_type: 'Sale',
  status: 'Available',
  price: 45000000,
  city: 'Bengaluru',
  images: [`https://img.example/${id}.jpg`],
  is_published: true,
  moderation_hold_at: null,
  created_at: `2026-12-0${day}T05:00:00.000Z`,
});

function seed(properties: Row[]) {
  const store: Record<string, Row[]> = {
    accounts: [{ id: ACCOUNT, name: 'Acme Homes' }],
    contacts: ['b-1', 'b-2', 'b-3'].map((id) => ({
      id,
      account_id: ACCOUNT,
      name: 'Asha Rao',
      phone: '+919811111111',
      status: 'active',
      is_merged: false,
      do_not_contact: false,
      classification: 'Buyer',
      buyer_alerts_consent: 'granted',
    })),
    properties,
    buyer_match_digest_log: [],
    property_shares: [],
  };
  const client = memorySupabase(store);
  const db = {
    ...client,
    from: (table: string) => {
      const query = client.from(table);
      if (table !== 'properties') return query;
      const { then } = query;
      query.then = ((resolve: (value: unknown) => unknown, reject?: never) => {
        if (h.unreadChecks > 0) {
          h.unreadChecks -= 1;
          return Promise.resolve(
            resolve({ data: null, error: { message: 'invented outage' } })
          );
        }
        return then(resolve, reject);
      }) as unknown as typeof then;
      return query;
    },
  } as unknown as SupabaseClient;
  h.db = db;
  return { db, store };
}

const run = async (db: SupabaseClient) =>
  (await sendBuyerMatchDigests({ db, now: NOON, accountId: ACCOUNT }))
    .accounts[0];
const reached = () => h.sends.map((send) => send.contactId);
const claimed = (store: Record<string, Row[]>) =>
  store.buyer_match_digest_log.map((row) => [
    row.buyer_contact_id,
    row.property_ids,
  ]);
const sharedWith = (store: Record<string, Row[]>, contactId: string) =>
  store.property_shares
    .filter((row) => row.contact_id === contactId)
    .map((row) => row.property_id);
const everythingIn = (send: Notice) =>
  JSON.stringify([
    send,
    send.buildParams(TEMPLATE),
    send.buildButtonParams(TEMPLATE),
  ]);

const changes = {
  hidden: (store: Record<string, Row[]>) => {
    Object.assign(store.properties[0], {
      is_published: false,
      moderation_hold_at: '2026-12-30T06:30:00.000Z',
    });
  },
  deleted: (store: Record<string, Row[]>) => {
    store.properties = store.properties.slice(1);
  },
};
const afterMessage = (count: number, act: () => void) => {
  h.afterSend = (sent) => {
    if (sent === count) act();
  };
};

beforeEach(() => {
  h.sends = [];
  h.asks = [];
  h.afterSend = null;
  h.unreadChecks = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('[SAF-005] a listing hidden while the buyer digest is going out', () => {
  const both = () =>
    seed([
      property('p-1', 'Lotus Court Villa', 9),
      property('p-2', 'Cedar Row House', 8),
    ]);

  it('sends both listings to every buyer when nothing changes', async () => {
    const { db, store } = both();
    expect(await run(db)).toMatchObject({ sent: 3, skippedNoMatches: 0 });
    for (const send of h.sends) {
      expect(send.text).toContain('Lotus Court Villa');
      expect(send.text).toContain('Cedar Row House');
      expect(send.headerMediaUrl).toContain('p-1.jpg');
    }
    expect(claimed(store)).toEqual([
      ['b-1', ['p-1', 'p-2']],
      ['b-2', ['p-1', 'p-2']],
      ['b-3', ['p-1', 'p-2']],
    ]);
  });

  it.each(['hidden', 'deleted'] as const)(
    'sends the buyers after that only the other listing when the top one is %s',
    async (how) => {
      const { db, store } = both();
      afterMessage(1, () => changes[how](store));
      expect(await run(db)).toMatchObject({ sent: 3 });

      expect(h.sends[0].text).toContain('Lotus Court Villa');
      for (const send of h.sends.slice(1)) {
        expect(everythingIn(send)).not.toMatch(/Lotus Court|p-1/);
        expect(send.text).toContain('One new listing matches');
        expect(send.headerMediaUrl).toContain('p-2.jpg');
        expect(send.buildParams(TEMPLATE).join(' ')).toContain(
          'Cedar Row House'
        );
        expect(send.buildButtonParams(TEMPLATE)[0]).toContain(
          'property_id=p-2'
        );
      }
      expect(claimed(store).slice(1)).toEqual([
        ['b-2', ['p-2']],
        ['b-3', ['p-2']],
      ]);
      expect(sharedWith(store, 'b-1')).toEqual(['p-1', 'p-2']);
      expect(sharedWith(store, 'b-2')).toEqual(['p-2']);
    }
  );

  it('messages nobody else when it was their only match, and reaches them once it is restored', async () => {
    const { db, store } = seed([property('p-1', 'Lotus Court Villa', 9)]);
    afterMessage(1, () => changes.hidden(store));
    expect(await run(db)).toMatchObject({ sent: 1, skippedNoMatches: 2 });
    expect(reached()).toEqual(['b-1']);
    expect(claimed(store)).toEqual([['b-1', ['p-1']]]);

    Object.assign(store.properties[0], {
      is_published: true,
      moderation_hold_at: null,
    });
    h.sends = [];
    h.afterSend = null;
    expect(await run(db)).toMatchObject({ sent: 2 });
    expect(reached()).toEqual(['b-2', 'b-3']);
  });

  it('skips only the buyer whose listings cannot be checked, and claims nothing for them', async () => {
    const { db, store } = both();
    afterMessage(1, () => {
      h.unreadChecks = 1;
    });
    expect(await run(db)).toMatchObject({ sent: 2, skippedNoMatches: 1 });
    expect(reached()).toEqual(['b-1', 'b-3']);
    expect(claimed(store).map(([buyer]) => buyer)).toEqual(['b-1', 'b-3']);
  });
});

describe('[SAF-005] the alert consent question after a listing is hidden mid-run', () => {
  const titles = ['Lotus Court Villa', 'Cedar Row House', 'Hoodi Plot'];
  const start = (count: number) => {
    const seeded = seed(
      titles
        .slice(0, count)
        .map((title, i) => property(`p-${i + 1}`, title, 9 - i))
    );
    const { store } = seeded;
    store.contacts = store.contacts.slice(0, 2);
    Object.assign(store.contacts[1], {
      buyer_alerts_consent: 'pending',
      buyer_alerts_consent_requested_at: null,
    });
    store.conversations = [
      { id: 'c-2', account_id: ACCOUNT, contact_id: 'b-2' },
    ];
    store.messages = [
      {
        conversation_id: 'c-2',
        sender_type: 'customer',
        created_at: new Date().toISOString(),
      },
    ];
    return seeded;
  };
  const question = () => {
    expect(h.asks.map((ask) => ask.contactId)).toEqual(['b-2']);
    return h.asks[0].interactiveBody;
  };
  const SAVED = 'Acme Homes has saved your requirement.';

  it('counts every match when nothing changes', async () => {
    const { db, store } = start(3);
    expect(await run(db)).toMatchObject({ sent: 1, consentRequested: 1 });
    expect(question()).toContain('has 3 listings that match');
    expect(store.contacts[1].buyer_alerts_consent_requested_at).toBeTruthy();
  });

  it.each(['hidden', 'deleted'] as const)(
    'leaves out a match that is %s before the question is sent',
    async (how) => {
      const { db, store } = start(3);
      afterMessage(1, () => changes[how](store));
      expect(await run(db)).toMatchObject({ sent: 1, consentRequested: 1 });
      expect(question()).toContain('has 2 listings that match');
    }
  );

  it('speaks of one listing when one is left', async () => {
    const { db, store } = start(2);
    afterMessage(1, () => changes.hidden(store));
    await run(db);
    expect(question()).toContain('has a listing that matches');
  });

  it('promises no listing when the only match is hidden, and still asks once', async () => {
    const { db, store } = start(1);
    afterMessage(1, () => changes.hidden(store));
    expect(await run(db)).toMatchObject({ consentRequested: 1 });
    expect(question()).toContain(SAVED);
    expect(question()).not.toMatch(/listings? that match/);

    h.sends = [];
    h.asks = [];
    h.afterSend = null;
    expect(await run(db)).toMatchObject({
      consentRequested: 0,
      skippedAwaitingConsent: 1,
    });
    expect(h.asks).toEqual([]);
  });

  it('promises no listing when the matches cannot be checked', async () => {
    const { db } = start(3);
    afterMessage(1, () => {
      h.unreadChecks = 1;
    });
    expect(await run(db)).toMatchObject({ consentRequested: 1, failed: 0 });
    expect(question()).toContain(SAVED);
  });

  it('records no digest and no share for the buyer who is only asked', async () => {
    const { db, store } = start(3);
    await run(db);
    expect(claimed(store).map(([buyer]) => buyer)).toEqual(['b-1']);
    expect(sharedWith(store, 'b-2')).toEqual([]);
  });
});
