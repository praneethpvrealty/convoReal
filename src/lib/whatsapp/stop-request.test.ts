import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
const PROPERTY = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

let tables: Record<string, Row[]>;
const send = vi.hoisted(() =>
  vi.fn<(args: Record<string, unknown>) => Promise<{ success: boolean }>>()
);
const notify = vi.hoisted(() => vi.fn(async () => ({})));
const owns = vi.hoisted(() => ({ listing: false }));
const failing = vi.hoisted(() => ({ table: '' }));

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: send,
}));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));
vi.mock('@/lib/whatsapp/inbound/broadcast-reply', () => ({
  flagBroadcastReplyIfAny: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(tables);
    if (!failing.table) return db;
    const from = db.from.bind(db);
    const refuse = () => {
      const refused: unknown = new Proxy(() => refused, {
        get: (_target, key) =>
          key === 'then'
            ? (done: (v: unknown) => unknown) =>
                Promise.resolve({
                  data: null,
                  error: { message: 'down' },
                }).then(done)
            : () => refused,
      });
      return refused;
    };
    db.from = ((table: string) =>
      table === failing.table
        ? Object.assign(from(table), { update: refuse, upsert: refuse })
        : from(table)) as typeof db.from;
    return db;
  },
}));
vi.mock('@/lib/owners/owner-digest', async (original) => ({
  ...(await original<typeof import('@/lib/owners/owner-digest')>()),
  receivesUpdateDigest: async () => owns.listing,
}));

import { releaseStopHold } from '@/lib/whatsapp/inbound/chain/steps/release-stop-hold';
import { stopRequest } from '@/lib/whatsapp/inbound/chain/steps/stop-request';
import { STEPS_WHILE_BOT_PAUSED } from '@/lib/whatsapp/inbound/chain/steps';
import type { InboundChainContext } from '@/lib/whatsapp/inbound/chain/context';
import { STOP_ALL_ACK, readStopIntent } from './stop-request';

const contact = () => tables.contacts[0];

/** One inbound message through both steps, as the chain runs them. */
async function receive(
  text: string | null,
  replyId: string | null = null,
  isOwner = false
) {
  const ctx = {
    accountId: 'acc',
    configOwnerUserId: 'owner',
    assignedAgentUserId: 'agent',
    ownerCheck: { isOwner },
    message: {},
    contentText: text,
    interactiveReplyId: replyId,
    contactRecord: { ...contact() },
    conversation: { id: 'conv' },
  } as unknown as InboundChainContext;
  await releaseStopHold(ctx);
  return stopRequest(ctx);
}

beforeEach(() => {
  send.mockReset().mockResolvedValue({ success: true });
  notify.mockClear();
  owns.listing = false;
  failing.table = '';
  tables = {
    contacts: [
      {
        id: 'c',
        account_id: 'acc',
        name: 'Meera',
        last_inquired_property_id: PROPERTY,
        buyer_alerts_consent: 'pending',
        is_dead: false,
        stop_asked_at: null,
      },
    ],
    properties: [
      { id: PROPERTY, account_id: 'acc', title: 'Duo South plot' },
      { id: OTHER, account_id: 'other-account', title: 'Not ours' },
    ],
    messages: [],
    listing_feedback: [],
    journey_items: [],
    journey_events: [],
    contact_notes: [],
    deals: [],
  };
});

describe('[CNV-018] a buyer who sends only STOP', () => {
  it('is asked what they mean, and held until they write again', async () => {
    expect(await receive('STOP')).toBe('handled');
    expect(contact()).toMatchObject({ is_dead: false });
    expect(contact().stop_asked_at).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      allowDeadContact: true,
      bypassBotPause: true,
      interactiveBody: expect.stringContaining('Duo South plot'),
      interactiveButtons: [
        { id: `stopask_property_${PROPERTY}`, title: 'This property' },
        { id: 'stopask_all', title: 'All messages' },
      ],
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'agent' })
    );

    expect(await receive('What is the price?')).toBe('continue');
    expect(contact().stop_asked_at).toBeNull();
  });

  it('stays held when the question could not be sent', async () => {
    send.mockResolvedValue({ success: false });
    expect(await receive('stop')).toBe('handled');
    expect(contact().stop_asked_at).toBeTruthy();
  });

  it.each([
    [null, `stopask_property_${PROPERTY}`],
    ['this property', null],
  ])('closes only the listing on %s / %s', async (text, replyId) => {
    await receive('STOP');
    send.mockClear();
    expect(await receive(text, replyId)).toBe('handled');
    expect(contact()).toMatchObject({
      is_dead: false,
      buyer_alerts_consent: 'pending',
      stop_asked_at: null,
    });
    expect(tables.listing_feedback).toEqual([
      expect.objectContaining({ property_id: PROPERTY, verdict: 'rejected' }),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    [null, 'stopask_all'],
    ['All messages', null],
    ['STOP', null],
  ])('stops everything on %s / %s', async (text, replyId) => {
    await receive('STOP');
    send.mockClear();
    expect(await receive(text, replyId)).toBe('handled');
    expect(contact()).toMatchObject({
      is_dead: true,
      dead_reason: 'stop_alerts',
      buyer_alerts_consent: 'declined',
      stop_asked_at: null,
    });
    expect(send.mock.calls.map(([a]) => a.text)).toEqual([STOP_ALL_ACK]);
  });

  it.each([
    ['all messages', 'contacts', 'stop all messages'],
    ['this property', 'listing_feedback', 'stop updates on'],
  ])(
    'keeps the hold and tells the agent when "%s" cannot be saved',
    async (text, table, choice) => {
      await receive('STOP');
      send.mockClear();
      notify.mockClear();
      failing.table = table;
      await expect(receive(text)).rejects.toThrow('could not stop');
      expect(contact().stop_asked_at).toBeTruthy();
      expect(contact().is_dead).toBe(false);
      expect(send).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringContaining(choice) })
      );
    }
  );

  it('stops everything at once when no listing is in question', async () => {
    contact().last_inquired_property_id = null;
    await receive('STOP');
    expect(contact().is_dead).toBe(true);
  });

  it.each(['closed_enquiry', 'manual'])(
    'records STOP over an earlier %s, so a portal enquiry cannot undo it',
    async (reason) => {
      Object.assign(contact(), { is_dead: true, dead_reason: reason });
      expect(await receive('STOP')).toBe('handled');
      expect(contact()).toMatchObject({
        is_dead: true,
        dead_reason: 'stop_alerts',
      });
    }
  );

  it('never closes a listing from another account', async () => {
    await receive(null, `stopask_property_${OTHER}`);
    expect(tables.listing_feedback).toEqual([]);
  });

  it('leaves listing owners and the account owner to their own handling', async () => {
    owns.listing = true;
    expect(await receive('STOP')).toBe('continue');
    owns.listing = false;
    expect(await receive('STOP', null, true)).toBe('continue');
    expect(send).not.toHaveBeenCalled();
  });

  it('runs while an agent has the bot paused', () => {
    expect(STEPS_WHILE_BOT_PAUSED.has('releaseStopHold')).toBe(true);
    expect(STEPS_WHILE_BOT_PAUSED.has('stopRequest')).toBe(true);
  });

  it('reads no stop into ordinary sentences or other commands', () => {
    const read = (text: string, pending = false) =>
      readStopIntent({ text, replyId: null, pending });
    expect(read('stop calling me after 6pm')).toBeNull();
    expect(read('stop alerts')).toBeNull();
    expect(read('all')).toBeNull();
    expect(read('this property')).toBeNull();
    expect(read('is this property still available', true)).toBeNull();
    expect(read('Unsubscribe.')).toEqual({ kind: 'all' });
  });
});
