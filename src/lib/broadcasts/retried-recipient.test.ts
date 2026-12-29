import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ rpc, from }),
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: send,
}));
vi.mock('@/lib/notifications/create', () => ({ createNotification: vi.fn() }));

import { sendBroadcastRecipients } from './sender';

const BODY = 'Hi {{1}}, an update from {{2}}: {{3}}';
let consent: string | null;
let headerMedia: string | null;
let saved: Record<string, unknown>[];

function table(name: string) {
  const rows: Record<string, unknown[]> = {
    contacts: [
      {
        id: 'c1',
        name: 'Asha Rao',
        phone: '+919800000001',
        buyer_alerts_consent: consent,
      },
    ],
    message_templates: [
      {
        name: 'agency_update_notice',
        language: 'en_US',
        status: 'APPROVED',
        body_text: BODY,
      },
    ],
  };
  const chain: Record<string, unknown> = {
    update: (value: Record<string, unknown>) => {
      if (name === 'broadcast_recipients') saved.push(value);
      return chain;
    },
    single: async () => ({
      data: {
        id: 'b1',
        status: 'sending',
        template_name: 'agency_update_notice',
        template_language: 'en_US',
        template_variables: {
          '1': { type: 'field', value: 'name' },
          '2': { type: 'static', value: 'Aryavarta Ventures' },
          '3': { type: 'static', value: 'A corner plot is available.' },
        },
        header_media_url: headerMedia,
      },
      error: null,
    }),
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows[name] ?? [], error: null }).then(resolve),
  };
  for (const step of ['select', 'eq', 'in', 'limit']) {
    chain[step] = () => chain;
  }
  return chain;
}

describe('[BRC-007] a recipient put back in the queue by Retry failed', () => {
  beforeEach(() => {
    consent = null;
    headerMedia = null;
    saved = [];
    send
      .mockReset()
      .mockResolvedValue({ success: true, whatsappMessageId: 'wamid.2' });
    from.mockImplementation(table);
    rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'claim_broadcast_dispatch'
          ? true
          : name === 'claim_broadcast_recipients'
            ? [{ id: 'r1', contact_id: 'c1', retry_count: 1 }]
            : null,
      error: null,
    }));
  });

  it("is sent the broadcast's saved values", async () => {
    await sendBroadcastRecipients('b1', 'a1', 'u1');
    const params = [
      'Asha Rao',
      'Aryavarta Ventures',
      'A corner plot is available.',
    ];
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      toPhone: '+919800000001',
      templateParams: params,
      text: 'Hi Asha Rao, an update from Aryavarta Ventures: A corner plot is available.',
    });
    expect(saved.at(-1)).toMatchObject({ status: 'sent', retry_count: 2 });
  });

  it('is sent the header image as well', async () => {
    headerMedia = 'https://cdn.test/plot.jpg';
    await sendBroadcastRecipients('b1', 'a1', 'u1');
    expect(send.mock.calls[0][0].messageParams).toMatchObject({
      headerMediaUrl: headerMedia,
    });
  });

  it('is not messaged once they have sent STOP', async () => {
    consent = 'declined';
    await sendBroadcastRecipients('b1', 'a1', 'u1');
    expect(send).not.toHaveBeenCalled();
    expect(saved).toEqual([
      expect.objectContaining({
        status: 'failed',
        error_message: expect.stringContaining('opted out'),
      }),
    ]);
  });
});
