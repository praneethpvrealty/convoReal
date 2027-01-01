import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, Property } from '@/types';
import type { MatchingResult } from '@/lib/matching';
import {
  deliverRealtimeBuyerAlerts,
  enqueueRealtimeBuyerAlerts,
  realtimeAlertRetryAt,
} from './realtime-alerts';

const h = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  send: vi.fn(),
  beforeSend: null as (() => void) | null,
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
vi.mock('@/lib/den/notify', () => ({ sendDenNotification: h.send }));
vi.mock('@/lib/contacts/inquired-intent', () => ({
  attachInquiredListingTypes: async (_d: unknown, _a: unknown, c: unknown) => c,
}));
vi.mock('@/lib/matching', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/matching')>()),
  getMatchingContacts: (_p: unknown, contacts: { id: string }[]) =>
    contacts.map((contact) => ({
      contact,
      score: 90,
      details: { type: 'match', location: 'match', budget: 'match' },
    })),
}));
vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountBrandName: async () => {
    h.beforeSend?.();
    return 'Acme Realty';
  },
  accountBrandImage: async () => null,
  accountPropertyShowcaseUrl: async () => 'https://example.test/p',
}));
vi.mock('@/lib/whatsapp/message-sender', () => ({
  resolveMessageSender: async () => null,
  messageSenderLabel: () => 'Acme Realty',
}));
vi.mock('@/lib/whatsapp/share-property-send', () => ({
  logListingsSent: async () => undefined,
}));
vi.mock('./digest', () => ({ buildMatchDigestMessage: () => 'A match' }));

function chain(result: unknown) {
  const current: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'upsert']) {
    current[method] = vi.fn(() => current);
  }
  current.then = (
    resolve: (value: unknown) => unknown,
    reject: (error: unknown) => unknown
  ) => Promise.resolve(result).then(resolve, reject);
  return current;
}

function match(
  contact: Contact,
  details: Partial<MatchingResult['details']> = {}
): MatchingResult {
  return {
    contact,
    score: 80,
    details: {
      type: 'match',
      location: 'match',
      budget: 'match',
      bhk: 'match',
      roi: 'unknown',
      ...details,
    },
    matchedFields: { budget: true, area: true, interest: true },
  };
}

describe('enqueueRealtimeBuyerAlerts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('queues only consented reachable buyers and uses the quiet-hours due time', async () => {
    h.workspace = {};
    const deliverAt = new Date('2026-09-15T02:00:00.000Z');
    const shares = chain({ data: [], error: null });
    const deliveries = chain({ data: [{ id: 'delivery-1' }], error: null });
    const from = vi.fn((table: string) =>
      table === 'property_shares' ? shares : deliveries
    );
    const db = { from } as unknown as SupabaseClient;
    const property = {
      id: 'property-1',
      account_id: 'account-1',
      status: 'Available',
      is_published: true,
    } as Property;
    const consented = {
      id: 'contact-1',
      phone: '+919999999999',
      status: 'active',
      requirement_active: true,
      buyer_alerts_consent: 'granted',
    } as Contact;
    const pending = {
      id: 'contact-2',
      phone: '+918888888888',
      status: 'active',
      requirement_active: true,
      buyer_alerts_consent: 'pending',
    } as Contact;

    await expect(
      enqueueRealtimeBuyerAlerts(
        db,
        'account-1',
        property,
        [match(consented), match(pending)],
        new Date('2026-09-14T17:00:00.000Z')
      )
    ).resolves.toBe(1);

    expect(deliveries.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          account_id: 'account-1',
          property_id: 'property-1',
          contact_id: 'contact-1',
          due_at: deliverAt.toISOString(),
        }),
      ],
      expect.objectContaining({ ignoreDuplicates: true })
    );
  });

  it('[RDR-004] does not queue a buyer the listing fits on type and size alone', async () => {
    const from = vi.fn();
    const db = { from } as unknown as SupabaseClient;
    const property = {
      id: 'property-1',
      status: 'Available',
      is_published: true,
    } as Property;
    const buyer = {
      id: 'contact-1',
      phone: '+919999999999',
      status: 'active',
      requirement_active: true,
      buyer_alerts_consent: 'granted',
    } as Contact;

    await expect(
      enqueueRealtimeBuyerAlerts(db, 'account-1', property, [
        match(buyer, { location: 'unknown', budget: 'unknown', size: 'match' }),
      ])
    ).resolves.toBe(0);
    expect(from).not.toHaveBeenCalled();
  });

  it('does not queue a draft listing', async () => {
    const from = vi.fn();
    const db = { from } as unknown as SupabaseClient;
    const property = {
      id: 'property-1',
      status: 'Pending Review',
      is_published: false,
    } as Property;

    await expect(
      enqueueRealtimeBuyerAlerts(db, 'account-1', property, [])
    ).resolves.toBe(0);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('realtimeAlertRetryAt', () => {
  it('backs off repeated WhatsApp delivery attempts', () => {
    const now = new Date('2026-09-14T10:00:00.000Z');
    expect(realtimeAlertRetryAt(now, 2).toISOString()).toBe(
      '2026-09-14T12:00:00.000Z'
    );
  });
});

describe('[RDR-005] queued buyer alerts are held at delivery', () => {
  type Row = Record<string, unknown>;

  const classification: Record<string, string> = { 'agent-1': 'Agent' };

  function queue(...contactIds: string[]) {
    const rows: Row[] = contactIds.map((id) => ({
      id: `delivery-${id}`,
      account_id: 'account-1',
      property_id: 'property-1',
      contact_id: id,
      status: 'pending',
      attempt_count: 2,
      claimed_at: null,
      due_at: '2026-09-14T10:00:00.000Z',
    }));
    const from = (table: string) => {
      const filters: ((row: Row) => boolean)[] = [];
      let id = '';
      let patch: Row | null = null;
      const run = () => {
        const hit = rows.filter((row) => filters.every((f) => f(row)));
        if (patch) hit.forEach((row) => Object.assign(row, patch));
        return hit.map((row) => ({ ...row }));
      };
      const b: Record<string, unknown> = {
        select: () => b,
        order: () => b,
        limit: () => b,
        update: (values: Row) => ((patch = values), b),
        eq: (c: string, v: unknown) => {
          if (c === 'id') id = String(v);
          filters.push((row) => row[c] === v);
          return b;
        },
        lt: (c: string, v: string) => (
          filters.push((row) => row[c] != null && String(row[c]) < v),
          b
        ),
        lte: (c: string, v: string) => (
          filters.push((row) => String(row[c]) <= v),
          b
        ),
        maybeSingle: async () => {
          if (table === 'buyer_alert_deliveries')
            return { data: run()[0] ?? null, error: null };
          if (table === 'properties')
            return {
              data: {
                id,
                title: 'Plot',
                is_published: true,
                status: 'Available',
                images: [],
              },
            };
          if (table === 'contacts')
            return {
              data: {
                id,
                name: 'Asha',
                classification: classification[id] ?? 'Buyer',
                phone: '+919999999999',
                status: 'active',
                requirement_active: true,
                buyer_alerts_consent: 'granted',
              },
            };
          return { data: null, error: null };
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: run(), error: null }).then(resolve),
      };
      return b;
    };
    return { db: { from } as unknown as SupabaseClient, rows };
  }

  const runAt = (db: SupabaseClient, iso: string) => {
    vi.setSystemTime(new Date(iso));
    return deliverRealtimeBuyerAlerts(db, 'account-1', { now: new Date(iso) });
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    h.workspace = {};
    h.beforeSend = null;
    h.send.mockReset().mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it('returns a retry due at 9 PM to the queue, spending no attempt, and sends it once at 7:30 AM', async () => {
    const { db, rows } = queue('contact-1');

    expect(await runAt(db, '2026-09-14T15:30:00.000Z')).toMatchObject({
      deferred: 1,
      delivered: 0,
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({
      status: 'pending',
      claimed_at: null,
      attempt_count: 2,
      due_at: '2026-09-15T02:00:00.000Z',
    });

    expect((await runAt(db, '2026-09-15T01:59:59.000Z')).queued).toBe(0);
    expect((await runAt(db, '2026-09-15T02:00:00.000Z')).delivered).toBe(1);
    expect((await runAt(db, '2026-09-15T02:05:00.000Z')).queued).toBe(0);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('sends at 8:59:59 PM', async () => {
    const { db } = queue('contact-1');
    expect((await runAt(db, '2026-09-14T15:29:59.000Z')).delivered).toBe(1);
  });

  it('keeps a stricter workspace setting', async () => {
    h.workspace = {
      client_quiet_hours_enabled: true,
      client_quiet_hours_start: '20:00',
      client_quiet_hours_end: '09:00',
    };
    const { db, rows } = queue('contact-1');
    expect((await runAt(db, '2026-09-14T14:30:00.000Z')).deferred).toBe(1);
    expect(rows[0].due_at).toBe('2026-09-15T03:30:00.000Z');
  });

  it('holds nothing where client quiet hours are switched off', async () => {
    h.workspace = { client_quiet_hours_enabled: false };
    const { db } = queue('contact-1');
    expect((await runAt(db, '2026-09-14T17:00:00.000Z')).delivered).toBe(1);
  });

  it('does not hold a fellow agent, only the buyers beside them', async () => {
    const { db, rows } = queue('contact-1', 'agent-1');
    expect(await runAt(db, '2026-09-14T17:00:00.000Z')).toMatchObject({
      delivered: 1,
      deferred: 1,
    });
    expect(rows.map((row) => row.status)).toEqual(['pending', 'delivered']);
  });

  it('stops when 9 PM passes during a run that started before it', async () => {
    const { db, rows } = queue('contact-1', 'contact-2');
    h.send.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-09-14T15:30:00.000Z'));
      return true;
    });
    expect(await runAt(db, '2026-09-14T15:29:30.000Z')).toMatchObject({
      delivered: 1,
      deferred: 1,
    });
    expect(rows.map((row) => row.status)).toEqual(['delivered', 'pending']);
  });

  it('asks the clock after the message is prepared, not before', async () => {
    const { db } = queue('contact-1');
    h.beforeSend = () => vi.setSystemTime(new Date('2026-09-14T15:30:00.000Z'));
    expect((await runAt(db, '2026-09-14T15:29:59.000Z')).deferred).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
  });
});
