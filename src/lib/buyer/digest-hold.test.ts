import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const h = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  notify: vi.fn(),
  ask: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: h.workspace, error: null }),
        }),
      }),
    }),
  }),
}));
vi.mock('@/lib/den/notify', () => ({
  SESSION_WINDOW_MS: 24 * 60 * 60 * 1000,
  sendDenNotification: h.notify,
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: h.ask,
}));
vi.mock('@/lib/contacts/parties', () => ({
  loadContactParties: async () => [],
  collapseToParties: (rows: unknown[]) => rows.map((row) => ({ row })),
}));
vi.mock('@/lib/contacts/inquired-intent', () => ({
  attachInquiredListingTypes: async (_d: unknown, _a: unknown, c: unknown) => c,
}));
vi.mock('./matches-ranking', () => ({
  hasBuyerBrief: () => true,
  isAlertWorthyMatch: () => true,
  curateForBuyer: () => [
    { property: { id: 'p-1', images: [] }, score: 90, details: {} },
  ],
}));
vi.mock('./digest', () => ({
  REPEAT_SUPPRESSION_DAYS: 30,
  buildConsentRequestMessage: () => 'May we?',
  buildMatchDigestMessage: () => 'Matches',
  selectUnsentMatches: (matches: unknown[]) => matches,
}));
vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountBrandName: async () => 'Acme Realty',
  accountBrandImage: async () => null,
  accountPropertiesShowcaseUrl: async () => 'https://example.test',
}));
vi.mock('@/lib/whatsapp/message-sender', () => ({
  resolveMessageSender: async () => null,
  messageSenderLabel: () => 'Acme Realty',
}));
vi.mock('@/lib/whatsapp/share-property-send', () => ({
  logListingsSent: async () => undefined,
}));

import { sendBuyerMatchDigests } from './digest-sender';

function fakeDb(contacts: Record<string, unknown>[]) {
  const claims = new Set<string>();
  const stamped: unknown[] = [];
  const from = (table: string) => {
    let claim: string | null = null;
    const list = () => {
      if (table === 'contacts') return contacts;
      if (table === 'properties') return [{ id: 'p-1' }];
      if (table === 'conversations')
        return contacts.map((c) => ({ id: `conv-${c.id}`, contact_id: c.id }));
      if (table === 'messages')
        return contacts.map((c) => ({ conversation_id: `conv-${c.id}` }));
      return [];
    };
    const b: Record<string, unknown> = {
      insert: (row: Record<string, unknown>) => {
        claim = `${row.buyer_contact_id}:${row.digest_date}`;
        return b;
      },
      update: (row: unknown) => (stamped.push(row), b),
      maybeSingle: async () => ({ data: { name: 'Acme' }, error: null }),
      single: async () => {
        if (claims.has(claim!)) return { data: null, error: { code: '23505' } };
        claims.add(claim!);
        return { data: { id: claim }, error: null };
      },
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: list(), error: null }).then(resolve),
    };
    for (const m of ['select', 'eq', 'in', 'not', 'limit', 'order', 'gte'])
      b[m] = () => b;
    return b;
  };
  return { db: { from } as unknown as SupabaseClient, claims, stamped };
}

const buyer = (id: string, classification = 'Buyer', consent = 'granted') => ({
  id,
  classification,
  name: id,
  phone: '+919999999999',
  buyer_alerts_consent: consent,
});

describe('[RDR-005] the buyer digest keeps to the sending hours', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    h.workspace = {};
    h.notify.mockReset().mockResolvedValue(true);
    h.ask.mockReset().mockResolvedValue({ success: true });
  });
  afterEach(() => vi.useRealTimers());

  const runAt = async (db: SupabaseClient, ist: string) => {
    const now = new Date(`${ist}+05:30`);
    vi.setSystemTime(now);
    const { accounts } = await sendBuyerMatchDigests({
      db,
      now,
      accountId: 'acc-1',
    });
    return accounts[0];
  };

  it('claims, sends and asks nothing while held, then sends once', async () => {
    const { db, claims, stamped } = fakeDb([
      buyer('b-1'),
      buyer('b-2', 'Buyer', 'pending'),
    ]);

    for (const held of ['2026-12-15T21:00:00', '2026-12-16T07:29:59']) {
      expect(await runAt(db, held)).toMatchObject({
        heldQuietHours: 2,
        sent: 0,
        consentRequested: 0,
      });
    }
    expect(claims.size).toBe(0);
    expect(stamped).toEqual([]);
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.ask).not.toHaveBeenCalled();

    expect(await runAt(db, '2026-12-16T07:30:00')).toMatchObject({
      heldQuietHours: 0,
      sent: 1,
      consentRequested: 1,
    });
    expect((await runAt(db, '2026-12-16T11:15:00')).skippedAlreadySent).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it('holds buyers but not a fellow agent on the same digest', async () => {
    const { db } = fakeDb([
      buyer('b-1'),
      buyer('b-2', 'Agent'),
      buyer('b-3', 'Owner & Buyer'),
    ]);
    expect(await runAt(db, '2026-12-15T22:00:00')).toMatchObject({
      heldQuietHours: 2,
      sent: 1,
    });
    expect(await runAt(db, '2026-12-16T11:15:00')).toMatchObject({
      heldQuietHours: 0,
      sent: 3,
    });
  });

  it('holds nothing where client quiet hours are switched off', async () => {
    h.workspace = { client_quiet_hours_enabled: false };
    const { db } = fakeDb([buyer('b-1')]);
    expect((await runAt(db, '2026-12-15T22:00:00')).sent).toBe(1);
  });

  it('stops part-way when 9 PM passes and leaves the rest unclaimed', async () => {
    const { db, claims } = fakeDb([buyer('b-1'), buyer('b-2'), buyer('b-3')]);
    h.notify.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-12-15T21:00:00+05:30'));
      return true;
    });
    expect(await runAt(db, '2026-12-15T20:59:00')).toMatchObject({
      sent: 1,
      heldQuietHours: 2,
    });
    expect([...claims]).toEqual(['b-1:2026-12-15']);
  });

  it('keeps a stricter workspace setting', async () => {
    h.workspace = {
      client_quiet_hours_start: '21:00',
      client_quiet_hours_end: '08:00',
    };
    const { db } = fakeDb([buyer('b-1')]);
    expect((await runAt(db, '2026-12-16T07:45:00')).heldQuietHours).toBe(1);
    expect((await runAt(db, '2026-12-16T08:00:00')).sent).toBe(1);
  });
});
