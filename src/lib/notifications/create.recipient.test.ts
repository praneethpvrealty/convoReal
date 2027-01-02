import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let failing: string | null;
const inserted: Array<{ table: string; row: Row }> = [];
const updated: Array<{ table: string; row: Row }> = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const filters: Row = {};
      const answer = () =>
        table === failing
          ? { data: null, error: { message: 'connection lost' } }
          : {
              data: (tables[table] ?? []).filter((row) =>
                Object.entries(filters).every(([key, value]) =>
                  key in row ? row[key] === value : true
                )
              ),
              error: null,
            };
      const first = async () => {
        const { data, error } = answer();
        return { data: data?.[0] ?? null, error };
      };
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      Object.assign(builder, {
        select: chain,
        is: chain,
        or: chain,
        lte: chain,
        order: chain,
        limit: chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        update: (row: Row) => {
          updated.push({ table, row });
          return builder;
        },
        insert: (row: Row) => {
          inserted.push({ table, row });
          return {
            select: () => ({
              single: async () => ({ data: { id: 'n-1' }, error: null }),
            }),
            then: (resolve: (value: { error: null }) => void) =>
              resolve({ error: null }),
          };
        },
        maybeSingle: first,
        then: (resolve: (value: unknown) => void) => resolve(answer()),
      });
      return builder;
    },
  }),
}));

const send = vi.fn();
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (args: Row) => send(args),
}));
const push = vi.fn();
vi.mock('@/lib/notifications/push', () => ({
  sendExpoPush: (userId: string) => push(userId),
}));
vi.mock('@/lib/notifications/preferences', () => ({
  resolveChannels: async () => ({ inApp: true, whatsapp: true, push: true }),
}));
const bridge = vi.fn();
vi.mock('@/lib/whatsapp/reply-bridge', () => ({
  registerReplyBridge: (args: Row) => bridge(args),
}));
const quiet = vi.fn();
vi.mock('@/lib/notifications/quiet-hours', () => ({
  resolveQuietPeriod: () => quiet(),
}));
vi.mock('@/lib/whatsapp/bot-message-target', () => ({
  recordBotTarget: async () => {},
}));

const { createNotification, deliverDeferredNotifications } =
  await import('./create');

const OWNER = { userId: 'owner', phone: '919845000001' };
const AGENT = { userId: 'agent', phone: '919845000002' };

const alert = {
  accountId: 'acc',
  userId: 'departed',
  type: 'new_message' as const,
  title: 'Asha wrote',
  body: 'Is the villa still available?',
  entityType: 'conversation',
  entityId: 'conv-1',
};

const reached = () => ({
  inApp: inserted
    .filter((entry) => entry.table === 'notifications')
    .map((entry) => entry.row.user_id),
  whatsapp: send.mock.calls.map(([args]) => ({
    userId: args.userId,
    phone: args.toPhone,
  })),
  push: push.mock.calls.map(([userId]) => userId),
  bridge: bridge.mock.calls.map(([args]) => args.agentUserId),
});

const NOBODY = { inApp: [], whatsapp: [], push: [], bridge: [] };
const only = ({ userId, phone }: typeof OWNER) => ({
  inApp: [userId],
  whatsapp: [{ userId, phone }],
  push: [userId],
  bridge: [userId],
});

beforeEach(() => {
  inserted.length = 0;
  updated.length = 0;
  failing = null;
  send.mockReset().mockResolvedValue({
    success: true,
    whatsappMessageId: 'wamid.1',
  });
  push.mockReset().mockResolvedValue(1);
  bridge.mockReset().mockResolvedValue(undefined);
  quiet.mockReset().mockResolvedValue({ isQuiet: false, deliverAt: null });
  tables = {
    accounts: [{ id: 'acc', owner_user_id: 'owner' }],
    profiles: [
      { user_id: 'owner', account_id: 'acc', phone: `+${OWNER.phone}` },
      { user_id: 'agent', account_id: 'acc', phone: `+${AGENT.phone}` },
      { user_id: 'departed', account_id: 'own', phone: '+919845000003' },
    ],
  };
});

describe('[ACC-037] an alert only reaches a member of its workspace', () => {
  it('reaches the person it names while they are a member', async () => {
    await createNotification({ ...alert, userId: 'agent' });
    expect(reached()).toEqual(only(AGENT));
  });

  it('goes to the owner on every channel when it names somebody who left', async () => {
    const result = await createNotification(alert);
    expect(reached()).toEqual(only(OWNER));
    expect(result).toMatchObject({ inAppId: 'n-1', pushCount: 1 });
  });

  it("does not send the owner somebody else's daily digest", async () => {
    await createNotification({ ...alert, type: 'daily_digest' });
    expect(reached()).toEqual(NOBODY);
  });

  it('reaches nobody when the owner is not a member either', async () => {
    tables.profiles = tables.profiles.filter((row) => row.user_id !== 'owner');
    await createNotification(alert);
    expect(reached()).toEqual(NOBODY);

    tables.accounts[0].owner_user_id = 'departed';
    await createNotification(alert);
    expect(reached()).toEqual(NOBODY);
  });

  it.each(['profiles', 'accounts'])(
    'reaches nobody, and does not throw, when %s cannot be read',
    async (table) => {
      failing = table;
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      await expect(createNotification(alert)).resolves.toEqual({
        inAppId: null,
        whatsapp: null,
        pushCount: 0,
      });
      expect(reached()).toEqual(NOBODY);
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    }
  );

  it('holds a quiet-hours alert for the owner, not for the person who left', async () => {
    quiet.mockResolvedValue({ isQuiet: true, deliverAt: new Date() });
    await createNotification({ ...alert, quietAudience: 'agent' });
    expect(
      inserted.map(({ table, row }) => [table, row.account_id, row.user_id])
    ).toEqual([
      ['notifications', 'acc', 'owner'],
      ['deferred_notification_deliveries', 'acc', 'owner'],
    ]);
    expect(send).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('[ACC-037] an alert held for quiet hours is checked again when it is sent', () => {
  const held = (row: Row = {}) => {
    tables.deferred_notification_deliveries = [
      {
        id: 'held-1',
        account_id: 'acc',
        user_id: 'departed',
        send_whatsapp: true,
        send_push: true,
        notification_type: 'new_message',
        title: 'Asha wrote',
        body: 'Is the villa still available?',
        whatsapp_text: null,
        whatsapp_template: null,
        entity_type: 'conversation',
        entity_id: 'conv-1',
        link: null,
        ...row,
      },
    ];
  };
  const finished = () => updated.some(({ row }) => 'processed_at' in row);

  it('goes to the person it was queued for while they are a member', async () => {
    held({ user_id: 'agent' });
    expect(await deliverDeferredNotifications()).toBe(1);
    expect(reached()).toEqual({ ...only(AGENT), inApp: [] });
  });

  it('goes to the owner when that person left in the meantime', async () => {
    held();
    expect(await deliverDeferredNotifications()).toBe(1);
    expect(reached()).toEqual({ ...only(OWNER), inApp: [] });
  });

  it('finishes a digest for somebody who left without sending it', async () => {
    held({ notification_type: 'daily_digest' });
    expect(await deliverDeferredNotifications()).toBe(1);
    expect(reached()).toEqual(NOBODY);
    expect(finished()).toBe(true);
  });

  describe('[CAL-030] about a meeting', () => {
    const NOW = new Date('2026-08-02T02:00:00Z');
    const meeting = (start_time: string, notification_type: string) => {
      held({
        user_id: 'agent',
        notification_type,
        entity_type: 'appointment',
        entity_id: 'a-1',
      });
      tables.appointments = [{ id: 'a-1', account_id: 'acc', start_time }];
    };

    it.each([
      ['a reminder before it starts', '02:01', 'appointment_reminder', 1],
      ['a reminder once it starts', '02:00', 'appointment_reminder', 0],
      ['an overdue nudge after it', '01:00', 'appointment_overdue', 1],
      ['a booking alert after it', '01:00', 'appointment_booked', 1],
    ])('%s (%s, %s) is sent %i times', async (_name, time, type, sent) => {
      meeting(`2026-08-02T${time}:00Z`, type);
      expect(await deliverDeferredNotifications(NOW)).toBe(1);
      expect(send).toHaveBeenCalledTimes(sent);
      expect(push).toHaveBeenCalledTimes(sent);
      expect(finished()).toBe(true);
    });

    it('a reminder waits for a later run when the start cannot be read', async () => {
      meeting('2026-08-02T03:00:00Z', 'appointment_reminder');
      failing = 'appointments';
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(await deliverDeferredNotifications(NOW)).toBe(0);
      expect(reached()).toEqual(NOBODY);
      expect(finished()).toBe(false);
      logged.mockRestore();
    });
  });

  it('keeps the alert for a later run when the recipient cannot be read', async () => {
    held();
    failing = 'profiles';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await deliverDeferredNotifications()).toBe(0);
    expect(reached()).toEqual(NOBODY);
    expect(finished()).toBe(false);
    logged.mockRestore();
  });
});
