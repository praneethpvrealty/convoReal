import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const sends: Row[] = [];
let textResult: Row;
let templateRow: Row | null;
const inserted: Array<{ table: string; row: Row }> = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (row: Row) => {
          inserted.push({ table, row });
          return {
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: 'n-1' }, error: null }),
            }),
            then: (resolve: (value: { error: null }) => void) =>
              resolve({ error: null }),
          };
        },
        maybeSingle: () =>
          Promise.resolve({
            data:
              table === 'profiles'
                ? { phone: '+919845000001' }
                : table === 'message_templates'
                  ? templateRow
                  : null,
            error: null,
          }),
      };
      return builder;
    },
  }),
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async (args: Row) => {
    sends.push(args);
    return args.kind === 'text'
      ? textResult
      : { success: true, whatsappMessageId: 'wamid.template' };
  },
}));
vi.mock('@/lib/notifications/push', () => ({ sendExpoPush: async () => 0 }));
vi.mock('@/lib/notifications/preferences', () => ({
  resolveChannels: async () => ({ inApp: true, whatsapp: true, push: false }),
}));
vi.mock('@/lib/whatsapp/reply-bridge', () => ({
  registerReplyBridge: async () => {},
}));
const quiet = vi.fn();
vi.mock('@/lib/notifications/quiet-hours', () => ({
  resolveQuietPeriod: () => quiet(),
}));
vi.mock('@/lib/whatsapp/bot-message-target', () => ({
  recordBotTarget: async () => {},
}));

const { createNotification } = await import('./create');

const WINDOW_CLOSED = {
  success: false,
  error:
    'WhatsApp session has expired (over 24 hours). Re-engagement message must be sent via template.',
};
const APPROVED = {
  name: 'agent_new_lead_alert',
  status: 'APPROVED',
  category: 'Utility',
  language: 'en_US',
  body_text: 'New lead: {{1}} ({{2}}) for {{3}}.',
};
const input = {
  accountId: 'acc-1',
  userId: 'user-1',
  type: 'listing_interest' as const,
  eventKey: 'showcase_gate_lead',
  title: 'Showcase lead',
  body: 'Asha',
  whatsappTemplate: {
    name: 'agent_new_lead_alert',
    params: ['Asha', '+919845012345', 'Villa'],
  },
};

beforeEach(() => {
  sends.length = 0;
  inserted.length = 0;
  textResult = { success: true, whatsappMessageId: 'wamid.text' };
  templateRow = APPROVED;
  quiet.mockResolvedValue({ isQuiet: false, deliverAt: null });
});

describe('[PLS-016] the template fallback for an agent alert', () => {
  it('sends only the text while the agent’s window is open', async () => {
    const result = await createNotification(input);
    expect(sends.map((send) => send.kind)).toEqual(['text']);
    expect(result.whatsapp?.success).toBe(true);
  });

  it('sends the approved Utility template when the window is closed', async () => {
    textResult = WINDOW_CLOSED;
    const result = await createNotification(input);
    expect(sends.map((send) => send.kind)).toEqual(['text', 'template']);
    expect(sends[1]).toMatchObject({
      toPhone: '919845000001',
      templateName: 'agent_new_lead_alert',
      templateParams: ['Asha', '+919845012345', 'Villa'],
      text: 'New lead: Asha (+919845012345) for Villa.',
    });
    expect(result.whatsapp?.success).toBe(true);
  });

  it('sends no template that is pending, filed as Marketing, or after another kind of failure', async () => {
    textResult = WINDOW_CLOSED;
    templateRow = { ...APPROVED, status: 'PENDING' };
    await createNotification(input);
    templateRow = { ...APPROVED, category: 'Marketing' };
    await createNotification(input);
    templateRow = APPROVED;
    textResult = { success: false, error: 'Recipient phone is invalid' };
    await createNotification(input);
    expect(sends.map((send) => send.kind)).toEqual(['text', 'text', 'text']);
  });

  it('keeps the fallback with an alert held for quiet hours', async () => {
    quiet.mockResolvedValue({ isQuiet: true, deliverAt: new Date() });
    await createNotification({ ...input, quietAudience: 'agent' });
    expect(sends).toEqual([]);
    expect(
      inserted.find(
        (entry) => entry.table === 'deferred_notification_deliveries'
      )?.row.whatsapp_template
    ).toEqual(input.whatsappTemplate);
  });
});
